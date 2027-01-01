import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import {
  Benchmarks,
  type CohortSelection,
  documentMissingGraceMillis,
  type ObservationUpdate,
} from "../src/Benchmarks.ts";
import { Scanning } from "../src/Scanning.ts";
import {
  completedScan,
  defaultCategories,
  pendingScan,
  rankedWebsite,
  website,
} from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";

const layer = withDatabase(Layer.merge(Benchmarks.layer, Scanning.layer));

const cohortInput = (entries: ReadonlyArray<CohortSelection>) => ({
  version: "2026-q4",
  selectionCutoff: 5_000,
  cohortSeed: "seed",
  selectionAlgorithmVersion: "sha256-domain-seed-v1",
  definition: { frame: "eligible_previously_submitted_public_sites", exclusions: [] },
  frameCounts: { retail: entries.length },
  limitations: ["self_selected_frame"],
  entries,
});

const selection = (websiteId: string, domain: string): CohortSelection => ({
  websiteId,
  frozenDomain: domain,
  frozenIndustry: "retail",
  selectionHash: `hash-${domain}`,
});

const reportInput = (cohortId: string) => ({
  cohortId,
  version: "2026-q4-r1",
  methodologyVersion: "2026-10-30",
  profile: "ai_search_visibility",
  analysisVersion: "1",
  intendedRescanAt: 10_000,
});

/** A locked cohort of two websites and a collecting report. */
const collecting = Effect.gen(function* () {
  const benchmarks = yield* Benchmarks;
  const a = yield* rankedWebsite("a.example", 50, 1_000);
  const b = yield* rankedWebsite("b.example", 60, 1_000);
  const cohort = yield* benchmarks.createCohort(
    cohortInput([selection(a.website.id, "a.example"), selection(b.website.id, "b.example")]),
  );
  const created = Option.getOrThrow(yield* benchmarks.createReport(reportInput(cohort.id)));
  return { a, b, cohort, ...created };
});

describe("Benchmarks cohorts", () => {
  it.effect("lists eligible websites with a scan completed before the cutoff", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const early = yield* rankedWebsite("early.example", 50, 1_000);
      yield* rankedWebsite("late.example", 50, 9_000);
      yield* pendingScan((yield* website("pending.example")).id);
      const eligible = yield* benchmarks.eligibleWebsites(5_000);
      expect(Arr.map(eligible, (row) => row.id)).toEqual([early.website.id]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("creates a locked cohort with ordered entries, and the lock keeps it fixed", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const sql = yield* SqlClient.SqlClient;
      const a = yield* website("a.example");
      const b = yield* website("b.example");
      const cohort = yield* benchmarks.createCohort(
        cohortInput([selection(b.id, "b.example"), selection(a.id, "a.example")]),
      );
      expect(cohort.locked_at).not.toBeNull();
      expect(cohort.total_entries).toBe(2);
      expect(Option.getOrThrow(yield* benchmarks.getCohort(cohort.id)).version).toBe(
        cohort.version,
      );
      expect(
        Option.isNone(yield* benchmarks.getCohort("00000000-0000-4000-8000-000000000000")),
      ).toBe(true);
      const entries = yield* benchmarks.cohortEntries(cohort.id);
      expect(Arr.map(entries, (entry) => [entry.ordinal, entry.frozen_domain])).toEqual([
        [1, "b.example"],
        [2, "a.example"],
      ]);
      const update = yield* Effect.flip(
        sql`UPDATE benchmark_cohort_entries SET frozen_domain = 'x'`,
      );
      expect(update.message).toMatch(/immutable/);
      const remove = yield* Effect.flip(sql`DELETE FROM benchmark_cohorts WHERE id = ${cohort.id}`);
      expect(remove.message).toMatch(/immutable/);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Benchmarks reports", () => {
  it.effect("creates one pending observation per entry, only for a locked cohort", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const { report, observations } = yield* collecting;
      expect(report.status).toBe("collecting");
      expect(Arr.map(observations, (row) => row.status)).toEqual(["pending", "pending"]);
      const missing = yield* benchmarks.createReport({
        ...reportInput("00000000-0000-4000-8000-000000000000"),
        version: "other",
      });
      expect(Option.isNone(missing)).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("links a scan only from the frozen website, and only while pending", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const { a, b, report, observations } = yield* collecting;
      const first = observations[0]?.id ?? "";
      yield* TestClock.setTime(20_000);
      const scan = yield* completedScan(a.website.id, { score: 70, at: 20_000 });
      expect(
        yield* benchmarks.linkObservationScan(first, { id: b.scan.id, websiteId: b.website.id }),
      ).toBe("website_mismatch");
      expect(
        yield* benchmarks.linkObservationScan(first, { id: scan.id, websiteId: a.website.id }),
      ).toBe("linked");
      const second = observations[1]?.id ?? "";
      expect(yield* benchmarks.failObservation(second, "failed", "frozen_target_mismatch")).toBe(
        "invalid_terminal_reason",
      );
      expect(yield* benchmarks.failObservation(second, "failed", "scan_initiation_failed")).toBe(
        "failed",
      );
      expect(
        yield* benchmarks.linkObservationScan(second, { id: b.scan.id, websiteId: b.website.id }),
      ).toBe("not_pending");
      const details = yield* benchmarks.observations(report.id);
      expect(Arr.map(details, (row) => [row.status, row.reason_code])).toEqual([
        ["pending", null],
        ["failed", "scan_initiation_failed"],
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads back each terminal reason that the database allows", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const { report, observations } = yield* collecting;
      const second = observations[1]?.id ?? "";
      expect(
        yield* benchmarks.failObservation(second, "unavailable", "frozen_target_mismatch"),
      ).toBe("failed");
      const details = yield* benchmarks.observations(report.id);
      expect(Arr.map(details, (row) => row.reason_code)).toEqual([null, "frozen_target_mismatch"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "finalizes once, publishes the rates without experimental checkpoints, and freezes the report",
    () =>
      Effect.gen(function* () {
        const benchmarks = yield* Benchmarks;
        const sql = yield* SqlClient.SqlClient;
        const { a, b, report, observations } = yield* collecting;
        const experimentalSecurity = Arr.map(defaultCategories, (category) =>
          category.category === "security"
            ? {
                ...category,
                checkpoints: Arr.map(category.checkpoints, (checkpoint) => ({
                  ...checkpoint,
                  evidenceTier: "experimental" as const,
                })),
              }
            : category,
        );
        const scanA = yield* completedScan(a.website.id, { score: 70, at: 20_000 });
        const scanB = yield* completedScan(b.website.id, {
          score: 40,
          at: 21_000,
          categories: experimentalSecurity,
        });
        const [first, second] = observations;
        yield* benchmarks.linkObservationScan(first?.id ?? "", {
          id: scanA.id,
          websiteId: a.website.id,
        });
        yield* benchmarks.linkObservationScan(second?.id ?? "", {
          id: scanB.id,
          websiteId: b.website.id,
        });
        const details = yield* benchmarks.observations(report.id);
        expect(Arr.map(details, (row) => row.scan_status)).toEqual(["completed", "completed"]);
        const updates = Arr.map(details, (row) => ({
          id: row.id,
          scanId: row.scan_id ?? "",
          status: "completed" as const,
          reasonCode: null,
        }));
        const ready = yield* benchmarks.finalizeReport(report.id, {
          updates,
          snapshot: { report_version: "2026-q4-r1" },
          actualWindowStart: 20_000,
          actualWindowEnd: 21_000,
        });
        expect(ready.status).toBe("ready");
        const again = yield* Effect.flip(
          benchmarks.finalizeReport(report.id, {
            updates,
            snapshot: {},
            actualWindowStart: null,
            actualWindowEnd: null,
          }),
        );
        expect(again._tag).toBe("@isagentready/db/BatchConflict");

        yield* TestClock.setTime(30_000);
        const published = yield* benchmarks.publishReport(report.id);
        expect(published.status).toBe("published");
        expect(published.published_at).toBe(30_000);
        // Elixir publishes the stored snapshot and adds only `published_at`.
        expect(published.aggregate_snapshot).toEqual({
          report_version: "2026-q4-r1",
          published_at: "1970-01-01T00:00:30.000Z",
        });
        const rates = yield* benchmarks.checkpointRates(report.id);
        const security = Arr.findFirst(rates, (rate) => rate.checkpoint_id === "security.1");
        expect(Option.getOrThrow(security).denominator).toBe(1);
        expect(Option.getOrThrow(yield* benchmarks.checkpointRate("discovery.1"))).toEqual({
          benchmark_version: "2026-q4-r1",
          denominator: 2,
          pass_count: 0,
          partial_count: 2,
          fail_count: 0,
          skip_count: 0,
        });
        expect(Option.getOrThrow(yield* benchmarks.latestPublishedReport).id).toBe(report.id);
        const republish = yield* Effect.flip(benchmarks.publishReport(report.id));
        expect(republish._tag).toBe("@isagentready/db/BatchConflict");
        const tamper = yield* Effect.flip(
          sql`UPDATE benchmark_observations SET reason_code = NULL WHERE report_id = ${report.id}`,
        );
        expect(tamper.message).toMatch(/immutable/);
      }).pipe(Effect.provide(layer)),
  );

  // The analysis read scan A. A new link then replaced it with scan B, or a
  // state does not follow from the scan, or an observation stays pending.
  it.effect("refuses a finalize that does not match the observations in the database", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const { a, b, report, observations } = yield* collecting;
      const [first, second] = observations;
      const firstId = first?.id ?? "";
      const secondId = second?.id ?? "";
      const scanA = yield* completedScan(a.website.id, { score: 70, at: 20_000 });
      const scanA2 = yield* completedScan(a.website.id, { score: 71, at: 20_500 });
      const scanB = yield* completedScan(b.website.id, { score: 40, at: 21_000 });
      yield* benchmarks.linkObservationScan(firstId, { id: scanA.id, websiteId: a.website.id });
      yield* benchmarks.linkObservationScan(secondId, { id: scanB.id, websiteId: b.website.id });
      const finalize = (updates: ReadonlyArray<ObservationUpdate>) =>
        Effect.flip(
          benchmarks.finalizeReport(report.id, {
            updates,
            snapshot: {},
            actualWindowStart: null,
            actualWindowEnd: null,
          }),
        );
      const completed = (id: string, scanId: string): ObservationUpdate => ({
        id,
        scanId,
        status: "completed",
        reasonCode: null,
      });
      // The link changed after the read.
      yield* benchmarks.linkObservationScan(firstId, { id: scanA2.id, websiteId: a.website.id });
      const stale = yield* finalize([completed(firstId, scanA.id), completed(secondId, scanB.id)]);
      expect(stale._tag).toBe("@isagentready/db/BatchConflict");
      // A failed state for a completed scan.
      const wrong = yield* finalize([
        completed(firstId, scanA2.id),
        { id: secondId, scanId: scanB.id, status: "failed", reasonCode: "scan_failed" },
      ]);
      expect(wrong._tag).toBe("@isagentready/db/BatchConflict");
      // The second observation stays pending.
      const partial = yield* finalize([completed(firstId, scanA2.id)]);
      expect(partial._tag).toBe("@isagentready/db/BatchConflict");
      const ready = yield* benchmarks.finalizeReport(report.id, {
        updates: [completed(firstId, scanA2.id), completed(secondId, scanB.id)],
        snapshot: {},
        actualWindowStart: null,
        actualWindowEnd: null,
      });
      expect(ready.status).toBe("ready");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not publish a report that is not ready", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const { report } = yield* collecting;
      const error = yield* Effect.flip(benchmarks.publishReport(report.id));
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
      expect(yield* benchmarks.checkpointRates(report.id)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Benchmarks reads for the wave triggers", () => {
  it.effect("reads one observation by id", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const { observations } = yield* collecting;
      const second = observations[1]?.id ?? "";
      const row = yield* benchmarks.getObservation(second);
      expect(Option.map(row, (detail) => [detail.id, detail.frozen_domain])).toEqual(
        Option.some([second, "b.example"]),
      );
      expect(Option.isNone(yield* benchmarks.getObservation("missing"))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("lists due rescans and due finalizations by time", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const { a, report, observations } = yield* collecting;
      expect(yield* benchmarks.dueRescans(9_999, 10)).toEqual([]);
      expect(Arr.map(yield* benchmarks.dueRescans(10_000, 10), (row) => row.report_id)).toEqual([
        report.id,
        report.id,
      ]);
      expect(yield* benchmarks.dueRescans(10_000, 1)).toHaveLength(1);
      yield* TestClock.setTime(20_000);
      const scan = yield* completedScan(a.website.id, { score: 70, at: 20_000 });
      yield* benchmarks.linkObservationScan(observations[0]?.id ?? "", {
        id: scan.id,
        websiteId: a.website.id,
      });
      expect(
        Arr.map(yield* benchmarks.dueRescans(10_000, 10), (row) => row.observation_id),
      ).toEqual([observations[1]?.id]);
      expect(yield* benchmarks.dueFinalizations(10_000 + 7_199_999)).toEqual([]);
      expect(yield* benchmarks.dueFinalizations(10_000 + 7_200_000)).toEqual([report.version]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("finalizes a completed scan without a methodology version as a mismatch", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const sql = yield* SqlClient.SqlClient;
      const { a, b, report, observations } = yield* collecting;
      const scanA = yield* completedScan(a.website.id, { score: 70, at: 20_000 });
      const scanB = yield* completedScan(b.website.id, { score: 40, at: 21_000 });
      yield* sql`UPDATE scans SET methodology_version = NULL WHERE id = ${scanA.id}`;
      const [first, second] = observations;
      yield* benchmarks.linkObservationScan(first?.id ?? "", {
        id: scanA.id,
        websiteId: a.website.id,
      });
      yield* benchmarks.linkObservationScan(second?.id ?? "", {
        id: scanB.id,
        websiteId: b.website.id,
      });
      const ready = yield* benchmarks.finalizeReport(report.id, {
        updates: [
          {
            id: first?.id ?? "",
            scanId: scanA.id,
            status: "methodology_mismatch",
            reasonCode: "methodology_mismatch",
          },
          { id: second?.id ?? "", scanId: scanB.id, status: "completed", reasonCode: null },
        ],
        snapshot: {},
        actualWindowStart: null,
        actualWindowEnd: null,
      });
      expect(ready.status).toBe("ready");
    }).pipe(Effect.provide(layer)),
  );
});

describe("Benchmarks scan documents that are missing", () => {
  it.effect("records the first failed read once, and leaves the scan out only 24 hours later", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const { a, b, report, observations } = yield* collecting;
      const scanA = yield* completedScan(a.website.id, { score: 70, at: 20_000 });
      const scanB = yield* completedScan(b.website.id, { score: 40, at: 21_000 });
      const firstId = observations[0]?.id ?? "";
      const secondId = observations[1]?.id ?? "";
      yield* benchmarks.linkObservationScan(firstId, {
        id: scanA.id,
        websiteId: a.website.id,
      });
      yield* benchmarks.linkObservationScan(secondId, {
        id: scanB.id,
        websiteId: b.website.id,
      });
      yield* TestClock.setTime(100_000);
      const marked = yield* benchmarks.markDocumentMissing(firstId);
      expect(Option.map(marked, (row) => row.document_missing_since)).toEqual(Option.some(100_000));
      yield* TestClock.setTime(200_000);
      const again = yield* benchmarks.markDocumentMissing(firstId);
      expect(Option.map(again, (row) => row.document_missing_since)).toEqual(Option.some(100_000));
      const updates: ReadonlyArray<ObservationUpdate> = [
        {
          id: firstId,
          scanId: scanA.id,
          status: "unavailable",
          reasonCode: "scan_document_missing",
        },
        { id: secondId, scanId: scanB.id, status: "completed", reasonCode: null },
      ];
      const finalize = benchmarks.finalizeReport(report.id, {
        updates,
        snapshot: {},
        actualWindowStart: null,
        actualWindowEnd: null,
      });
      yield* TestClock.setTime(100_000 + documentMissingGraceMillis - 1);
      expect((yield* Effect.flip(finalize))._tag).toBe("@isagentready/db/BatchConflict");
      yield* TestClock.setTime(100_000 + documentMissingGraceMillis);
      expect((yield* finalize).status).toBe("ready");
      const rows = yield* benchmarks.observations(report.id);
      expect(Arr.map(rows, (row) => [row.status, row.reason_code])).toEqual([
        ["unavailable", "scan_document_missing"],
        ["completed", null],
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("clears the first failed read of a pending observation only", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const { observations } = yield* collecting;
      const firstId = observations[0]?.id ?? "";
      const secondId = observations[1]?.id ?? "";
      yield* TestClock.setTime(100_000);
      yield* benchmarks.markDocumentMissing(firstId);
      yield* benchmarks.clearDocumentMissing(firstId);
      const cleared = yield* benchmarks.getObservation(firstId);
      expect(Option.map(cleared, (row) => row.document_missing_since)).toEqual(Option.some(null));
      yield* benchmarks.markDocumentMissing(secondId);
      yield* benchmarks.failObservation(secondId, "failed", "scan_initiation_failed");
      yield* benchmarks.clearDocumentMissing(secondId);
      const kept = yield* benchmarks.getObservation(secondId);
      expect(Option.map(kept, (row) => row.document_missing_since)).toEqual(Option.some(100_000));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("marks and clears many missing observations in one batch", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const { observations } = yield* collecting;
      const firstId = observations[0]?.id ?? "";
      const secondId = observations[1]?.id ?? "";
      expect(yield* benchmarks.markDocumentsMissing([])).toEqual(new Map());
      yield* benchmarks.clearDocumentsMissing([]);
      yield* TestClock.setTime(100_000);
      const firstBatch = yield* benchmarks.markDocumentsMissing([firstId]);
      expect(firstBatch).toEqual(new Map([[firstId, 100_000]]));
      yield* TestClock.setTime(200_000);
      const secondBatch = yield* benchmarks.markDocumentsMissing([firstId, secondId, firstId]);
      expect(secondBatch).toEqual(
        new Map([
          [firstId, 100_000],
          [secondId, 200_000],
        ]),
      );
      yield* benchmarks.failObservation(secondId, "failed", "scan_initiation_failed");
      yield* benchmarks.clearDocumentsMissing([firstId, secondId]);
      expect(
        Option.map(yield* benchmarks.getObservation(firstId), (row) => row.document_missing_since),
      ).toEqual(Option.some(null));
      expect(
        Option.map(yield* benchmarks.getObservation(secondId), (row) => row.document_missing_since),
      ).toEqual(Option.some(200_000));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("never leaves out an observation without a recorded failed read", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const { a, b, report, observations } = yield* collecting;
      const scanA = yield* completedScan(a.website.id, { score: 70, at: 20_000 });
      const scanB = yield* completedScan(b.website.id, { score: 40, at: 21_000 });
      const [first, second] = observations;
      yield* benchmarks.linkObservationScan(first?.id ?? "", {
        id: scanA.id,
        websiteId: a.website.id,
      });
      yield* benchmarks.linkObservationScan(second?.id ?? "", {
        id: scanB.id,
        websiteId: b.website.id,
      });
      yield* TestClock.setTime(10 * documentMissingGraceMillis);
      const error = yield* Effect.flip(
        benchmarks.finalizeReport(report.id, {
          updates: [
            {
              id: first?.id ?? "",
              scanId: scanA.id,
              status: "unavailable",
              reasonCode: "scan_document_missing",
            },
            { id: second?.id ?? "", scanId: scanB.id, status: "completed", reasonCode: null },
          ],
          snapshot: {},
          actualWindowStart: null,
          actualWindowEnd: null,
        }),
      );
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );
});

/** Port of `Isagentready.Benchmarks.SchemaTest`: the database keeps frozen rows fixed. */
describe("Benchmarks schema rules", () => {
  const rejects = <R>(
    statement: Effect.Effect<unknown, unknown, R>,
    pattern: RegExp,
  ): Effect.Effect<void, never, R> =>
    Effect.match(statement, {
      onFailure: (error) =>
        expect(error instanceof Error ? error.message : String(error)).toMatch(pattern),
      onSuccess: () => expect.unreachable("the statement must fail"),
    });

  it.effect("keeps a locked cohort, also an empty one, and its entries fixed", () =>
    Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const sql = yield* SqlClient.SqlClient;
      const { cohort } = yield* collecting;
      const empty = yield* benchmarks.createCohort({ ...cohortInput([]), version: "empty" });
      yield* rejects(
        sql`UPDATE benchmark_cohorts SET cohort_seed = 'x' WHERE id = ${cohort.id}`,
        /locked benchmark cohorts are immutable/u,
      );
      yield* rejects(
        sql`DELETE FROM benchmark_cohorts WHERE id = ${empty.id}`,
        /locked benchmark cohorts are immutable/u,
      );
      yield* rejects(
        sql`DELETE FROM benchmark_cohort_entries WHERE cohort_id = ${cohort.id}`,
        /locked benchmark cohort entries are immutable/u,
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not move an entry of an open cohort into a locked cohort", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { a, cohort } = yield* collecting;
      yield* sql`INSERT INTO benchmark_cohorts (id, version, schema_version, selection_cutoff,
          cohort_seed, selection_algorithm_version, definition, frame_counts, limitations,
          total_entries, inserted_at, updated_at)
        VALUES ('open', 'open', '1', 0, 's', 'v', '{}', '{}', '[]', 1, 0, 0)`;
      yield* sql`INSERT INTO benchmark_cohort_entries (id, cohort_id, website_id, frozen_domain,
          frozen_industry, ordinal, selection_hash, inserted_at, updated_at)
        VALUES ('open-entry', 'open', ${a.website.id}, 'a.example', 'retail', 1, 'h', 0, 0)`;
      yield* rejects(
        sql`UPDATE benchmark_cohort_entries SET cohort_id = ${cohort.id} WHERE id = 'open-entry'`,
        /locked benchmark cohort entries are immutable/u,
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "keeps a published report and its observations fixed, and lets a ready one change",
    () =>
      Effect.gen(function* () {
        const benchmarks = yield* Benchmarks;
        const sql = yield* SqlClient.SqlClient;
        const { report, observations } = yield* collecting;
        const first = observations[0]?.id ?? "";
        const second = observations[1]?.id ?? "";
        yield* benchmarks.failObservation(first, "failed", "scan_initiation_failed");
        yield* benchmarks.failObservation(second, "failed", "scan_initiation_failed");
        yield* benchmarks.finalizeReport(report.id, {
          updates: [],
          snapshot: { draft: true },
          actualWindowStart: null,
          actualWindowEnd: null,
        });
        yield* sql`UPDATE benchmark_reports SET aggregate_snapshot = '{"fixed":true}'
        WHERE id = ${report.id}`;
        const ready = yield* benchmarks.getReportByVersion(report.version);
        expect(Option.map(ready, (row) => row.aggregate_snapshot)).toEqual(
          Option.some({ fixed: true }),
        );
        const other = Option.getOrThrow(
          yield* benchmarks.createReport({ ...reportInput(report.cohort_id), version: "other" }),
        );
        yield* benchmarks.publishReport(report.id);
        yield* rejects(
          sql`UPDATE benchmark_reports SET aggregate_snapshot = '{}' WHERE id = ${report.id}`,
          /published benchmark reports are immutable/u,
        );
        yield* rejects(
          sql`UPDATE benchmark_observations SET updated_at = 1 WHERE id = ${first}`,
          /published benchmark observations are immutable/u,
        );
        yield* rejects(
          sql`DELETE FROM benchmark_observations WHERE id = ${first}`,
          /published benchmark observations are immutable/u,
        );
        yield* rejects(
          sql`UPDATE benchmark_observations SET report_id = ${report.id}
          WHERE id = ${other.observations[0]?.id ?? ""}`,
          /published benchmark observations are immutable/u,
        );
        yield* rejects(
          sql`INSERT INTO benchmark_observations (id, report_id, cohort_entry_id, status,
            inserted_at, updated_at)
          VALUES ('late', ${report.id}, ${other.observations[0]?.cohort_entry_id ?? ""},
            'pending', 0, 0)`,
          /published benchmark observations are immutable/u,
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("allows a terminal reason code and a scan only for their status", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { b, observations } = yield* collecting;
      const first = observations[0]?.id ?? "";
      yield* rejects(
        sql`UPDATE benchmark_observations SET status = 'failed', reason_code = 'unknown'
          WHERE id = ${first}`,
        /CHECK constraint failed/u,
      );
      yield* rejects(
        sql`UPDATE benchmark_observations SET status = 'failed',
            reason_code = 'scan_initiation_failed', scan_id = ${b.scan.id}
          WHERE id = ${first}`,
        /CHECK constraint failed/u,
      );
      yield* rejects(
        sql`UPDATE benchmark_observations SET status = 'completed', reason_code = 'scan_failed',
            scan_id = ${b.scan.id}
          WHERE id = ${first}`,
        /CHECK constraint failed/u,
      );
    }).pipe(Effect.provide(layer)),
  );
});
