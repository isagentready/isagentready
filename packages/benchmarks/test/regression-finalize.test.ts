/**
 * Regression: finalize cases where Elixir writes a ready snapshot and the port
 * does not.
 */
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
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
  return { a, b, ...wave };
});

/** Links observation `index` to a new scan of `websiteId` and returns the scan id. */
const link = (reportId: string, index: number, websiteId: string) =>
  Effect.gen(function* () {
    const benchmarks = yield* Benchmarks;
    const rows = yield* benchmarks.observations(reportId);
    const scan = yield* pendingScan(websiteId);
    yield* benchmarks.linkObservationScan(rows[index]?.id ?? "", { id: scan.id, websiteId });
    return scan.id;
  });

describe("regression: finalizeWave", () => {
  // Elixir `analysis_observation/2` reads `scan.profile_results` for every
  // observation, but the analyzer uses the profile score only of a completed
  // observation. A methodology_mismatch observation never needs its document.
  it.effect("finalizes a wave whose methodology_mismatch scan has no readable document", () =>
    Effect.gen(function* () {
      const { a, b, report } = yield* collecting;
      const sql = yield* SqlClient.SqlClient;
      const first = yield* link(report.id, 0, a.website.id);
      yield* completeScan(first, 70, null);
      yield* sql`UPDATE scans SET methodology_version = '2026-08-12' WHERE id = ${first}`;
      const second = yield* link(report.id, 1, b.website.id);
      yield* completeScan(second, 70, 55);
      const outcome = yield* Effect.match(finalizeWave(report.version), {
        onFailure: (error) => error._tag,
        onSuccess: (row) => row.status,
      });
      expect(outcome).toBe("ready");
    }).pipe(Effect.provide(dataLayer)),
  );

  // Elixir `terminalize_observation/2`: `nil == "2026-10-30"` is false, so a
  // completed scan without a methodology version becomes methodology_mismatch.
  // The SQL guard `s.methodology_version <> r.methodology_version` is NULL for
  // such a scan, so the batch assertion fails on every retry.
  it.effect("finalizes a completed scan without a methodology version as a mismatch", () =>
    Effect.gen(function* () {
      const { a, b, report } = yield* collecting;
      const sql = yield* SqlClient.SqlClient;
      const scanIds = [
        yield* link(report.id, 0, a.website.id),
        yield* link(report.id, 1, b.website.id),
      ];
      yield* Effect.forEach(scanIds, (scanId) => completeScan(scanId, 70, 60));
      yield* sql`UPDATE scans SET methodology_version = NULL WHERE id = ${scanIds[0] ?? ""}`;
      const outcome = yield* Effect.match(finalizeWave(report.version), {
        onFailure: (error) => error._tag,
        onSuccess: (row) => row.status,
      });
      expect(outcome).toBe("ready");
      const rows = yield* (yield* Benchmarks).observations(report.id);
      expect(Arr.map(rows, (row) => row.status)).toEqual(["methodology_mismatch", "completed"]);
    }).pipe(Effect.provide(dataLayer)),
  );
});
