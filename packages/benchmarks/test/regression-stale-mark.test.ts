/** Review: a recorded failed read stays after the document is readable again. */
import { Benchmarks, documentMissingGraceMillis } from "@isagentready/db/Benchmarks";
import { ScanDocumentError } from "@isagentready/db/Errors";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TestClock } from "effect/testing";
import { pendingScan, rankedWebsite } from "../../db/test/support/fixtures.ts";
import { createCohort, createWave, finalizeWave } from "../src/Waves.ts";
import { completeScan, dataLayer } from "./support/layers.ts";

describe("regression: a transient miss long after the first one", () => {
  it.effect(
    "does not leave out an observation whose document was missing for one read only",
    () => {
      // The first scan document is unreadable on the reads at t0 and at t0 + 24 h only.
      let firstUnreadable = true;
      let firstScanId = "";
      const store = Layer.effect(
        ScanDocumentStore,
        Effect.map(Effect.service(ScanDocumentStore), (inner) => ({
          ...inner,
          get: (scanId: string, sha256: Uint8Array) =>
            scanId === firstScanId && firstUnreadable
              ? Effect.fail(
                  new ScanDocumentError({ scanId, reason: "missing", message: "no object" }),
                )
              : inner.get(scanId, sha256),
        })),
      ).pipe(Layer.provideMerge(dataLayer));
      return Effect.gen(function* () {
        const a = yield* rankedWebsite("a.example", 50, 1_000, { category: "News" });
        const b = yield* rankedWebsite("b.example", 60, 1_000, { category: "Retail" });
        yield* createCohort({
          version: "2026-q4",
          selectionCutoff: 5_000,
          cohortSeed: "seed",
          requestedPerStratum: { news: 1, retail: 1 },
        });
        const { report } = yield* createWave({
          version: "2026-q4-r1",
          cohortVersion: "2026-q4",
          methodologyVersion: "2026-10-30",
          profile: "ai_search_visibility",
          analysisVersion: "1",
          intendedRescanAt: 10_000,
        });
        const benchmarks = yield* Benchmarks;
        yield* TestClock.setTime(20_000);
        const rows = yield* benchmarks.observations(report.id);
        const websites = [a.website.id, b.website.id];
        yield* Effect.forEach(rows, (row, index) =>
          Effect.gen(function* () {
            const scan = yield* pendingScan(websites[index] ?? "");
            if (index === 0) firstScanId = scan.id;
            yield* benchmarks.linkObservationScan(row.id, {
              id: scan.id,
              websiteId: websites[index] ?? "",
            });
            // The first scan has a document; the second has none, for good.
            yield* completeScan(scan.id, 70, index === 0 ? 64 : null);
          }),
        );
        const t0 = 1_000_000;
        yield* TestClock.setTime(t0);
        yield* Effect.flip(finalizeWave(report.version)); // marks the first row
        firstUnreadable = false;
        yield* TestClock.setTime(t0 + 60_000);
        yield* Effect.flip(finalizeWave(report.version)); // first row read; marks the second row
        firstUnreadable = true; // one transient miss, 24 hours later
        yield* TestClock.setTime(t0 + 60_000 + documentMissingGraceMillis);
        const outcome = yield* Effect.match(finalizeWave(report.version), {
          onFailure: (error) => error._tag,
          onSuccess: () => "ready",
        });
        const after = yield* benchmarks.observations(report.id);
        // Observed: "ready" with [unavailable, unavailable]: the first row is left out after one miss.
        expect([outcome, Arr.map(after, (row) => row.status)]).toEqual([
          "@isagentready/db/ScanDocumentError",
          ["pending", "pending"],
        ]);
      }).pipe(Effect.provide(store));
    },
  );
});
