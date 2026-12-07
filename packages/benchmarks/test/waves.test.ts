/** The wave flows: create, rescan, finalize and the full path to publication. */
import {
  Benchmarks,
  documentMissingGraceMillis,
  type ObservationDetail,
} from "@isagentready/db/Benchmarks";
import { ScanDocumentError } from "@isagentready/db/Errors";
import type { BenchmarkReportRow } from "@isagentready/db/Rows";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { defaultCategories, pendingScan, rankedWebsite } from "../../db/test/support/fixtures.ts";
import { FinalizeRefused, WaveRefused } from "../src/Errors.ts";
import {
  createCohort,
  createWave,
  dueWaveWork,
  evidenceRefusal,
  finalizeWave,
  publishWave,
  requiredLimitations,
  rescanObservation,
  type ScanStart,
} from "../src/Waves.ts";
import { completeScan, dataLayer, scanStarter } from "./support/layers.ts";

const waveInput = {
  version: "2026-q4-r1",
  cohortVersion: "2026-q4",
  methodologyVersion: "2026-10-30",
  profile: "ai_search_visibility",
  analysisVersion: "1",
  intendedRescanAt: 10_000,
};

/** A locked cohort of two websites (news, retail) and a collecting wave. */
const collectingWith = (methodologyVersion: string) =>
  Effect.gen(function* () {
    const a = yield* rankedWebsite("a.example", 50, 1_000, { category: "News" });
    const b = yield* rankedWebsite("b.example", 60, 1_000, { category: "Retail" });
    yield* createCohort({
      version: "2026-q4",
      selectionCutoff: 5_000,
      cohortSeed: "seed",
      requestedPerStratum: { news: 1, retail: 1 },
    });
    const wave = yield* createWave({ ...waveInput, methodologyVersion });
    return { a, b, ...wave };
  });

const collecting = Effect.gen(function* () {
  const a = yield* rankedWebsite("a.example", 50, 1_000, { category: "News" });
  const b = yield* rankedWebsite("b.example", 60, 1_000, { category: "Retail" });
  yield* createCohort({
    version: "2026-q4",
    selectionCutoff: 5_000,
    cohortSeed: "seed",
    requestedPerStratum: { news: 1, retail: 1 },
  });
  const wave = yield* createWave(waveInput);
  return { a, b, ...wave };
});

const isRefusal = Schema.is(Schema.Union([FinalizeRefused, WaveRefused]));

const finalizeReason = <R>(
  effect: Effect.Effect<unknown, unknown, R>,
): Effect.Effect<unknown, never, R> =>
  Effect.match(effect, {
    onFailure: (error) => (isRefusal(error) ? error.reason : error),
    onSuccess: () => "succeeded",
  });

const withStarter = (answers: ReadonlyArray<ScanStart>, calls: Array<readonly [string, string]>) =>
  Layer.merge(dataLayer, scanStarter(answers, calls));

describe("createWave", () => {
  it.effect("refuses an unsupported pin or a missing cohort, in the Elixir order", () =>
    Effect.gen(function* () {
      expect(yield* finalizeReason(createWave({ ...waveInput, profile: "other" }))).toBe(
        "unsupported_profile",
      );
      expect(yield* finalizeReason(createWave({ ...waveInput, analysisVersion: "2" }))).toBe(
        "unsupported_analysis_version",
      );
      expect(
        yield* finalizeReason(createWave({ ...waveInput, methodologyVersion: "1999-01-01" })),
      ).toBe("unsupported_methodology_version");
      expect(yield* finalizeReason(createWave(waveInput))).toBe("cohort_not_found");
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("creates one pending observation per frozen entry", () =>
    Effect.gen(function* () {
      const { report, observations } = yield* collecting;
      expect(report.status).toBe("collecting");
      expect(Arr.map(observations, (row) => [row.status, row.scan_id])).toEqual([
        ["pending", null],
        ["pending", null],
      ]);
    }).pipe(Effect.provide(dataLayer)),
  );
});

describe("rescanObservation", () => {
  it.effect("links a created scan, and does nothing for an observation with a scan", () => {
    const calls: Array<readonly [string, string]> = [];
    return Effect.gen(function* () {
      const { a, report, observations } = yield* collecting;
      const first = observations[0]?.id ?? "";
      const scan = yield* pendingScan(a.website.id);
      const outcome = yield* Effect.provide(
        rescanObservation(first),
        scanStarter([{ kind: "created", scanId: scan.id, websiteId: a.website.id }], calls),
      );
      expect(outcome).toEqual({ kind: "done" });
      expect(calls).toEqual([["https://a.example/", report.id]]);
      const again = yield* Effect.provide(rescanObservation(first), scanStarter([], calls));
      expect(again).toEqual({ kind: "done" });
      expect(calls).toHaveLength(1);
      const [linked] = yield* (yield* Benchmarks).observations(report.id);
      expect(linked?.scan_id).toBe(scan.id);
    }).pipe(Effect.provide(dataLayer));
  });

  it.effect("marks a scan of another website as a frozen target mismatch", () => {
    const calls: Array<readonly [string, string]> = [];
    return Effect.gen(function* () {
      const { b, report, observations } = yield* collecting;
      const first = observations[0]?.id ?? "";
      yield* rescanObservation(first).pipe(
        Effect.provide(
          scanStarter([{ kind: "created", scanId: b.scan.id, websiteId: b.website.id }], calls),
        ),
      );
      const [row] = yield* (yield* Benchmarks).observations(report.id);
      expect([row?.status, row?.reason_code, row?.scan_id]).toEqual([
        "unavailable",
        "frozen_target_mismatch",
        null,
      ]);
    }).pipe(Effect.provide(dataLayer));
  });

  it.effect("retries a busy or rate limited start, and fails a start that fails", () => {
    const calls: Array<readonly [string, string]> = [];
    return Effect.gen(function* () {
      const { report, observations } = yield* collecting;
      const first = observations[0]?.id ?? "";
      expect(yield* rescanObservation(first)).toEqual({
        kind: "retry",
        afterSeconds: 60,
      });
      expect(yield* rescanObservation(first)).toEqual({
        kind: "retry",
        afterSeconds: 1,
      });
      expect(yield* rescanObservation(first)).toEqual({
        kind: "retry",
        afterSeconds: 30,
      });
      expect(yield* rescanObservation(first)).toEqual({ kind: "done" });
      const [row] = yield* (yield* Benchmarks).observations(report.id);
      expect([row?.status, row?.reason_code]).toEqual(["failed", "scan_initiation_failed"]);
      expect(yield* rescanObservation("missing")).toEqual({ kind: "done" });
      expect(calls).toHaveLength(4);
    }).pipe(
      Effect.provide(
        withStarter(
          [
            { kind: "busy" },
            { kind: "rate_limited", retryAfterSeconds: 0 },
            { kind: "rate_limited", retryAfterSeconds: 30 },
            { kind: "failed" },
          ],
          calls,
        ),
      ),
    );
  });
});

/** Links each observation of the wave to a new scan of its website. */
const linkScans = (
  reportId: string,
  websites: ReadonlyArray<string>,
  finish: (
    scanId: string,
    index: number,
  ) => Effect.Effect<unknown, unknown, Scanning | SqlClient.SqlClient | ScanDocumentStore>,
) =>
  Effect.gen(function* () {
    const benchmarks = yield* Benchmarks;
    const rows = yield* benchmarks.observations(reportId);
    return yield* Effect.forEach(rows, (row, index) =>
      Effect.gen(function* () {
        const websiteId = websites[index] ?? "";
        const scan = yield* pendingScan(websiteId);
        yield* benchmarks.linkObservationScan(row.id, { id: scan.id, websiteId });
        yield* finish(scan.id, index);
        return scan.id;
      }),
    );
  });

describe("finalizeWave", () => {
  it.effect("waits for pending scans", () =>
    Effect.gen(function* () {
      const { a, b, report } = yield* collecting;
      expect(yield* finalizeReason(finalizeWave("missing"))).toBe("report_not_found");
      expect(yield* finalizeReason(finalizeWave(report.version))).toBe("observations_incomplete");
      const scanIds = yield* linkScans(report.id, [a.website.id, b.website.id], () => Effect.void);
      expect(yield* finalizeReason(finalizeWave(report.version))).toBe("observations_incomplete");
      const scanning = yield* Scanning;
      yield* TestClock.setTime(20_000);
      yield* Effect.forEach(scanIds, (scanId) =>
        Effect.flatMap(scanning.markRunning(scanId), () => scanning.failScan(scanId, "error")),
      );
      // The wave is ready with full attrition.
      const ready = yield* finalizeWave(report.version);
      expect(ready.status).toBe("ready");
      expect(ready.aggregate_snapshot).toMatchObject({
        attrition: { failed: 2, completed: 0, reasons: { scan_failed: 2 } },
      });
      expect(yield* finalizeReason(finalizeWave(report.version))).toBe("report_not_collecting");
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("finalizes a completed scan without browser evidence", () =>
    Effect.gen(function* () {
      const { a, b, report } = yield* collecting;
      const scanIds = yield* linkScans(report.id, [a.website.id, b.website.id], (scanId, index) =>
        Effect.gen(function* () {
          const scanning = yield* Scanning;
          yield* TestClock.setTime(20_000 + index);
          if (index === 0) {
            yield* scanning.markRunning(scanId);
            yield* scanning.cancelScan(scanId);
          } else {
            yield* completeScan(scanId, 70, 64);
          }
        }),
      );
      expect(scanIds).toHaveLength(2);
      const ready = yield* finalizeWave(report.version);
      expect(ready.actual_window_start).toBe(20_000);
      expect(ready.actual_window_end).toBe(20_001);
      expect(ready.aggregate_snapshot).toMatchObject({
        attrition: { failed: 1, completed: 1, reasons: { scan_canceled: 1 } },
        profile_scores: { count: 1, median: 64 },
        actual_window_start: "1970-01-01T00:00:20.000Z",
        actual_window_end: "1970-01-01T00:00:20.001Z",
        selection_cutoff: "1970-01-01T00:00:05.000Z",
        intended_rescan_at: "1970-01-01T00:00:10.000Z",
      });
      expect(ready.aggregate_snapshot).not.toHaveProperty("browser_tasks");
      const states = yield* (yield* Benchmarks).observations(report.id);
      expect(Arr.map(states, (row) => [row.status, row.reason_code])).toEqual([
        ["failed", "scan_canceled"],
        ["completed", null],
      ]);
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("fails, and does not guess a score, when a scan document is missing", () =>
    Effect.gen(function* () {
      const { a, b, report } = yield* collecting;
      yield* linkScans(report.id, [a.website.id, b.website.id], (scanId) =>
        completeScan(scanId, 70, null),
      );
      const error = yield* Effect.flip(finalizeWave(report.version));
      expect(error._tag).toBe("@isagentready/db/ScanDocumentError");
      const unchanged = yield* (yield* Benchmarks).getReportByVersion(report.version);
      expect(Option.map(unchanged, (row) => row.status)).toEqual(Option.some("collecting"));
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("records a scan of another methodology as attrition that blocks publication", () =>
    Effect.gen(function* () {
      const { a, b, report } = yield* collecting;
      yield* linkScans(report.id, [a.website.id, b.website.id], (scanId, index) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* completeScan(scanId, 70, 50 + index);
          if (index === 0) {
            yield* sql`UPDATE scans SET methodology_version = '2026-08-12' WHERE id = ${scanId}`;
          }
        }),
      );
      const ready = yield* finalizeWave(report.version);
      expect(ready.aggregate_snapshot).toMatchObject({
        attrition: { methodology_mismatch: 1, completed: 1 },
      });
      const refused = yield* Effect.flip(publishWave(report.version, true));
      expect(refused).toMatchObject({ reason: "incomplete_observations" });
    }).pipe(Effect.provide(dataLayer)),
  );
});

describe("finalizeWave with a scan document that is missing", () => {
  /** A wave whose first scan has no document and whose second scan has one. */
  const oneMissing = Effect.gen(function* () {
    const { a, b, report } = yield* collecting;
    yield* TestClock.setTime(20_000);
    yield* linkScans(report.id, [a.website.id, b.website.id], (scanId, index) =>
      completeScan(scanId, 70, index === 0 ? null : 64),
    );
    return report;
  });

  it.effect("waits 24 hours after the first failed read, then leaves the observation out", () =>
    Effect.gen(function* () {
      const report = yield* oneMissing;
      const benchmarks = yield* Benchmarks;
      yield* TestClock.setTime(1_000_000);
      expect((yield* Effect.flip(finalizeWave(report.version)))._tag).toBe(
        "@isagentready/db/ScanDocumentError",
      );
      const marked = yield* benchmarks.observations(report.id);
      expect(Arr.map(marked, (row) => row.document_missing_since)).toEqual([1_000_000, null]);
      yield* TestClock.setTime(1_000_000 + documentMissingGraceMillis - 1);
      expect((yield* Effect.flip(finalizeWave(report.version)))._tag).toBe(
        "@isagentready/db/ScanDocumentError",
      );
      yield* TestClock.setTime(1_000_000 + documentMissingGraceMillis);
      const ready = yield* finalizeWave(report.version);
      expect(ready.aggregate_snapshot).toMatchObject({
        denominators: { completed: 1 },
        attrition: { unavailable: 1, completed: 1, reasons: { scan_document_missing: 1 } },
        profile_scores: { count: 1, median: 64 },
      });
      const rows = yield* benchmarks.observations(report.id);
      expect(Arr.map(rows, (row) => [row.status, row.reason_code])).toEqual([
        ["unavailable", "scan_document_missing"],
        ["completed", null],
      ]);
      const published = yield* publishWave(report.version, true);
      expect(published.status).toBe("published");
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("finalizes normally when the document is readable again within 24 hours", () => {
    let unreadable = true;
    const flakyStore = Layer.effect(
      ScanDocumentStore,
      Effect.map(Effect.service(ScanDocumentStore), (store) => ({
        ...store,
        get: (scanId: string, sha256: Uint8Array) =>
          unreadable
            ? Effect.fail(new ScanDocumentError({ scanId, reason: "missing", message: "missing" }))
            : store.get(scanId, sha256),
      })),
    ).pipe(Layer.provideMerge(dataLayer));
    return Effect.gen(function* () {
      const { a, b, report } = yield* collecting;
      yield* TestClock.setTime(20_000);
      yield* linkScans(report.id, [a.website.id, b.website.id], (scanId, index) =>
        completeScan(scanId, 70, 60 + index),
      );
      yield* TestClock.setTime(1_000_000);
      expect((yield* Effect.flip(finalizeWave(report.version)))._tag).toBe(
        "@isagentready/db/ScanDocumentError",
      );
      unreadable = false;
      yield* TestClock.setTime(1_000_000 + 60_000);
      const ready = yield* finalizeWave(report.version);
      expect(ready.aggregate_snapshot).toMatchObject({
        denominators: { completed: 2 },
        profile_scores: { count: 2 },
      });
    }).pipe(Effect.provide(flakyStore));
  });

  it.effect("never leaves out an observation whose document is damaged", () =>
    Effect.gen(function* () {
      const report = yield* oneMissing;
      const benchmarks = yield* Benchmarks;
      const [first] = yield* benchmarks.observations(report.id);
      const store = yield* ScanDocumentStore;
      yield* store.put(first?.scan_id ?? "", { other: true });
      yield* TestClock.setTime(10 * documentMissingGraceMillis);
      const error = yield* Effect.flip(finalizeWave(report.version));
      expect(error).toMatchObject({ reason: "checksum_mismatch" });
      const rows = yield* benchmarks.observations(report.id);
      expect(Arr.map(rows, (row) => row.document_missing_since)).toEqual([null, null]);
    }).pipe(Effect.provide(dataLayer)),
  );
});

describe("finalizeWave evidence", () => {
  it.effect("refuses a scan of another website, also before the wave is complete", () =>
    Effect.gen(function* () {
      const { a, b, report } = yield* collecting;
      const sql = yield* SqlClient.SqlClient;
      const [first] = yield* linkScans(report.id, [a.website.id, b.website.id], () => Effect.void);
      yield* sql`UPDATE benchmark_observations SET scan_id = ${b.scan.id}
        WHERE scan_id = ${first ?? ""}`;
      expect(yield* finalizeReason(finalizeWave(report.version))).toBe("scan_website_mismatch");
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("leaves out the checkpoints of a 2027-01 scan without a headline", () =>
    Effect.gen(function* () {
      const { a, b, report } = yield* collectingWith("2027-01");
      yield* linkScans(report.id, [a.website.id, b.website.id], (scanId, index) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* completeScan(scanId, 70, 60, defaultCategories);
          yield* sql`UPDATE scans SET methodology_version = '2027-01' WHERE id = ${scanId}`;
          if (index === 0) {
            // A not measurable scan: completed, but without a headline.
            yield* sql`UPDATE scans SET overall_score = NULL, letter_grade = NULL WHERE id = ${scanId}`;
          }
        }),
      );
      const ready = yield* finalizeWave(report.version);
      expect(ready.aggregate_snapshot).toMatchObject({
        stable_checkpoints: { "discovery.1": { denominator: 1 } },
        attrition: { completed: 2 },
      });
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("leaves out experimental checkpoints and has no window without a scan", () =>
    Effect.gen(function* () {
      const { a, b, report, observations } = yield* collecting;
      const benchmarks = yield* Benchmarks;
      const experimental = Arr.map(defaultCategories, (category) =>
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
      const scan = yield* pendingScan(a.website.id);
      yield* benchmarks.linkObservationScan(observations[0]?.id ?? "", {
        id: scan.id,
        websiteId: a.website.id,
      });
      yield* completeScan(scan.id, 70, 60, experimental);
      yield* benchmarks.failObservation(
        observations[1]?.id ?? "",
        "failed",
        "scan_initiation_failed",
      );
      const ready = yield* finalizeWave(report.version);
      expect(ready.aggregate_snapshot).toMatchObject({
        stable_checkpoints: { "discovery.1": { denominator: 1 } },
        attrition: { failed: 1, completed: 1, reasons: { scan_initiation_failed: 1 } },
      });
      expect(ready.aggregate_snapshot).not.toHaveProperty(["stable_checkpoints", "security.1"]);
      void b;
    }).pipe(Effect.provide(dataLayer)),
  );

  it.effect("has no time window when no observation has a scan", () =>
    Effect.gen(function* () {
      const { report, observations } = yield* collecting;
      const benchmarks = yield* Benchmarks;
      yield* Effect.forEach(observations, (row) =>
        benchmarks.failObservation(row.id, "failed", "scan_initiation_failed"),
      );
      const ready = yield* finalizeWave(report.version);
      expect([ready.actual_window_start, ready.actual_window_end]).toEqual([null, null]);
      expect(ready.aggregate_snapshot).toMatchObject({
        actual_window_start: null,
        actual_window_end: null,
        limitations: requiredLimitations,
      });
    }).pipe(Effect.provide(dataLayer)),
  );
});

describe("dueWaveWork", () => {
  it.effect("lists the due rescans at the rescan time and the finalize 2 hours later", () =>
    Effect.gen(function* () {
      const { report, observations } = yield* collecting;
      expect(yield* dueWaveWork(9_999, 100)).toEqual({ rescans: [], finalizations: [] });
      const due = yield* dueWaveWork(10_000, 100);
      expect([...due.rescans].sort()).toEqual(Arr.map(observations, (row) => row.id).sort());
      expect(due.finalizations).toEqual([]);
      expect((yield* dueWaveWork(10_000 + 7_200_000, 1)).finalizations).toEqual([report.version]);
      expect((yield* dueWaveWork(10_000, 1)).rescans).toHaveLength(1);
    }).pipe(Effect.provide(dataLayer)),
  );
});

describe("a full wave", () => {
  it.effect("goes from a frozen cohort to one published snapshot", () => {
    const calls: Array<readonly [string, string]> = [];
    const answers: Array<ScanStart> = [];
    return Effect.gen(function* () {
      const { a, b, report, observations } = yield* collecting;
      const scans = [yield* pendingScan(a.website.id), yield* pendingScan(b.website.id)];
      answers.push(
        { kind: "created", scanId: scans[0]?.id ?? "", websiteId: a.website.id },
        { kind: "created", scanId: scans[1]?.id ?? "", websiteId: b.website.id },
      );
      yield* Effect.forEach(observations, (row) => rescanObservation(row.id));
      yield* Effect.forEach(scans, (scan, index) =>
        Effect.gen(function* () {
          yield* TestClock.setTime(30_000 + index);
          yield* completeScan(scan.id, 40 + index * 40, 30 + index * 40);
        }),
      );
      const ready = yield* finalizeWave(report.version);
      expect(ready.aggregate_snapshot).toMatchObject({
        schema_version: "1",
        cohort_version: "2026-q4",
        report_version: "2026-q4-r1",
        denominators: { scheduled: 2, cohort: 2, completed: 2, strata: { news: 1, retail: 1 } },
        profile_scores: { count: 2, median: 70, q1: 30, q3: 70 },
        compatibility_metrics: { grades: { C: 1, B: 1 } },
      });
      yield* TestClock.setTime(40_000);
      const published = yield* publishWave(report.version, true);
      expect(published.status).toBe("published");
      expect(published.aggregate_snapshot).toMatchObject({
        published_at: "1970-01-01T00:00:40.000Z",
      });
    }).pipe(Effect.provide(withStarter(answers, calls)));
  });
});

describe("evidenceRefusal", () => {
  const report: BenchmarkReportRow = {
    id: "report",
    cohort_id: "cohort",
    version: "v",
    methodology_version: "2026-10-30",
    profile: "ai_search_visibility",
    analysis_version: "1",
    intended_rescan_at: 0,
    actual_window_start: null,
    actual_window_end: null,
    status: "collecting",
    aggregate_snapshot: null,
    published_at: null,
    inserted_at: 0,
    updated_at: 0,
  };
  const row = (
    status: ObservationDetail["status"],
    reasonCode: ObservationDetail["reason_code"],
  ): ObservationDetail => ({
    id: "observation",
    report_id: "report",
    cohort_entry_id: "entry",
    scan_id: null,
    status,
    reason_code: reasonCode,
    document_missing_since: null,
    inserted_at: 0,
    updated_at: 0,
    entry_cohort_id: "cohort",
    entry_website_id: "website",
    frozen_domain: "a.example",
    frozen_industry: "news",
    ordinal: 1,
    scan_website_id: null,
    scan_status: null,
    scan_methodology_version: null,
    scan_completed_at: null,
    scan_overall_score: null,
    scan_document_sha256: null,
  });

  it("allows a row without a scan only while pending or with its own failure reason", () => {
    expect(evidenceRefusal(report, row("pending", null))).toBeNull();
    expect(evidenceRefusal(report, row("failed", "scan_initiation_failed"))).toBeNull();
    expect(evidenceRefusal(report, row("unavailable", "frozen_target_mismatch"))).toBeNull();
    expect(evidenceRefusal(report, row("failed", "scan_failed"))).toBe("scan_status_mismatch");
    expect(evidenceRefusal(report, row("unavailable", "scan_initiation_failed"))).toBe(
      "scan_status_mismatch",
    );
    expect(evidenceRefusal(report, row("completed", null))).toBe("scan_status_mismatch");
  });

  it("checks a row with a scan against the scan, in the Elixir order", () => {
    const scanned = (
      status: ObservationDetail["status"],
      reasonCode: ObservationDetail["reason_code"],
      scan: {
        readonly website?: string;
        readonly status: NonNullable<ObservationDetail["scan_status"]>;
        readonly methodology?: string;
      },
    ): ObservationDetail => ({
      ...row(status, reasonCode),
      scan_id: "scan",
      scan_website_id: scan.website ?? "website",
      scan_status: scan.status,
      scan_methodology_version: scan.methodology ?? "2026-10-30",
    });
    const cases: ReadonlyArray<readonly [ObservationDetail, string | null]> = [
      [
        scanned("completed", null, { status: "completed", website: "other" }),
        "scan_website_mismatch",
      ],
      [scanned("pending", null, { status: "running", website: "other" }), "scan_website_mismatch"],
      [scanned("completed", null, { status: "completed" }), null],
      [scanned("completed", null, { status: "failed" }), "scan_status_mismatch"],
      [
        scanned("completed", null, { status: "completed", methodology: "old" }),
        "methodology_version_mismatch",
      ],
      [
        scanned("methodology_mismatch", "methodology_mismatch", {
          status: "completed",
          methodology: "old",
        }),
        null,
      ],
      [
        scanned("methodology_mismatch", "methodology_mismatch", {
          status: "failed",
          methodology: "old",
        }),
        "scan_status_mismatch",
      ],
      [
        scanned("methodology_mismatch", "methodology_mismatch", { status: "completed" }),
        "methodology_version_mismatch",
      ],
      [scanned("failed", "scan_failed", { status: "failed" }), null],
      [scanned("failed", "scan_canceled", { status: "canceled" }), null],
      [scanned("failed", "scan_failed", { status: "canceled" }), "scan_status_mismatch"],
      [scanned("failed", "scan_canceled", { status: "failed" }), "scan_status_mismatch"],
      [scanned("failed", "scan_failed", { status: "completed" }), "scan_status_mismatch"],
      [
        scanned("unavailable", "frozen_target_mismatch", { status: "completed" }),
        "scan_status_mismatch",
      ],
      [scanned("pending", null, { status: "running" }), null],
    ];
    expect(Arr.map(cases, ([input]) => evidenceRefusal(report, input))).toEqual(
      Arr.map(cases, ([, expected]) => expected),
    );
  });
});
