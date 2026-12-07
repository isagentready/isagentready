/** Review: the 24-hour rule with more than one missing scan document. */
import { Benchmarks, documentMissingGraceMillis } from "@isagentready/db/Benchmarks";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { TestClock } from "effect/testing";
import { pendingScan, rankedWebsite } from "../../db/test/support/fixtures.ts";
import { createCohort, createWave, finalizeWave } from "../src/Waves.ts";
import { completeScan, dataLayer } from "./support/layers.ts";

const collecting = Effect.gen(function* () {
  const a = yield* rankedWebsite("a.example", 50, 1_000, { category: "News" });
  const b = yield* rankedWebsite("b.example", 60, 1_000, { category: "Retail" });
  yield* createCohort({
    version: "2026-q4",
    selectionCutoff: 5_000,
    cohortSeed: "seed",
    requestedPerStratum: { news: 1, retail: 1 },
  });
  const wave = yield* createWave({
    version: "2026-q4-r1",
    cohortVersion: "2026-q4",
    methodologyVersion: "2026-10-30",
    profile: "ai_search_visibility",
    analysisVersion: "1",
    intendedRescanAt: 10_000,
  });
  const benchmarks = yield* Benchmarks;
  yield* TestClock.setTime(20_000);
  const rows = yield* benchmarks.observations(wave.report.id);
  const websites = [a.website.id, b.website.id];
  yield* Effect.forEach(rows, (row, index) =>
    Effect.gen(function* () {
      const scan = yield* pendingScan(websites[index] ?? "");
      yield* benchmarks.linkObservationScan(row.id, {
        id: scan.id,
        websiteId: websites[index] ?? "",
      });
      // No document for either scan.
      yield* completeScan(scan.id, 70, null);
    }),
  );
  return wave.report;
});

describe("regression: two missing scan documents", () => {
  it.effect("records the first failed read of each observation in the same finalize run", () =>
    Effect.gen(function* () {
      const report = yield* collecting;
      const benchmarks = yield* Benchmarks;
      const t0 = 1_000_000;
      yield* TestClock.setTime(t0);
      yield* Effect.flip(finalizeWave(report.version));
      const marked = yield* benchmarks.observations(report.id);
      // Observed: [1000000, null]. The second row is not marked.
      expect(Arr.map(marked, (row) => row.document_missing_since)).toEqual([t0, t0]);
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("leaves both observations out 24 hours after the first failed read", () =>
    Effect.gen(function* () {
      const report = yield* collecting;
      const t0 = 1_000_000;
      yield* TestClock.setTime(t0);
      yield* Effect.flip(finalizeWave(report.version));
      yield* TestClock.setTime(t0 + 60_000);
      yield* Effect.flip(finalizeWave(report.version));
      yield* TestClock.setTime(t0 + documentMissingGraceMillis);
      const result = yield* Effect.match(finalizeWave(report.version), {
        onFailure: (error) => `failed: ${error._tag} ${"message" in error ? error.message : ""}`,
        onSuccess: (row) => row.status,
      });
      expect(result).toBe("ready");
    }).pipe(Effect.provide(dataLayer)),
  );
});
