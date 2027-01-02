import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { BatchError, QueryError } from "./Errors.ts";
import {
  BenchmarkCheckpointRateRow,
  BenchmarkCohortEntryRow,
  BenchmarkCohortRow,
  BenchmarkObservationRow,
  BenchmarkReportRow,
  ScanRow,
  WebsiteRow,
} from "./Rows.ts";
import { changed, makeDatabase, type DatabaseServices } from "./Sql.ts";

/** One selected website of a new cohort, in ordinal order. */
export interface CohortSelection {
  readonly websiteId: string;
  readonly frozenDomain: string;
  readonly frozenIndustry: string;
  readonly selectionHash: string;
}

/** The input of `createCohort`. The caller selects the strata. Port of `create_cohort/1`. */
export interface CohortInput {
  readonly version: string;
  readonly selectionCutoff: number;
  readonly cohortSeed: string;
  readonly selectionAlgorithmVersion: string;
  readonly definition: unknown;
  readonly frameCounts: unknown;
  readonly limitations: ReadonlyArray<string>;
  readonly entries: ReadonlyArray<CohortSelection>;
}

/** The input of `createReport`. Port of `create_report/1`. */
export interface ReportInput {
  readonly cohortId: string;
  readonly version: string;
  readonly methodologyVersion: string;
  readonly profile: string;
  readonly analysisVersion: string;
  readonly intendedRescanAt: number;
}

/**
 * A terminal observation state. Port of `terminalize_observation/2`.
 * `scanId` is the scan that the caller read for the analysis.
 */
export type ObservationUpdate = {
  readonly id: string;
  readonly scanId: string;
} & (
  | { readonly status: "completed"; readonly reasonCode: null }
  | { readonly status: "failed"; readonly reasonCode: "scan_failed" | "scan_canceled" }
  | { readonly status: "methodology_mismatch"; readonly reasonCode: "methodology_mismatch" }
  | { readonly status: "unavailable"; readonly reasonCode: "scan_document_missing" }
);

/**
 * How long the scan document of a completed observation may be missing
 * before the finalize leaves the observation out (`scan_document_missing`).
 */
export const documentMissingGraceMillis = 24 * 60 * 60 * 1000;

/** The finalize of a wave is due 2 hours after its rescan time, as the `FinalizeJob` was. */
export const finalizeDelayMillis = 2 * 60 * 60 * 1000;

/** One pending observation whose rescan is due. */
const DueRescan = Schema.Struct({ observation_id: Schema.String, report_id: Schema.String });

export type DueRescan = typeof DueRescan.Type;

/** An observation with its cohort entry and its scan, for the analysis. */
const ObservationDetail = Schema.Struct({
  ...BenchmarkObservationRow.fields,
  entry_cohort_id: Schema.String,
  entry_website_id: Schema.String,
  frozen_domain: Schema.String,
  frozen_industry: Schema.String,
  ordinal: Schema.Int,
  scan_website_id: Schema.NullOr(Schema.String),
  scan_status: Schema.NullOr(ScanRow.fields.status),
  scan_methodology_version: Schema.NullOr(Schema.String),
  scan_completed_at: Schema.NullOr(Schema.Int),
  scan_overall_score: Schema.NullOr(Schema.Int),
  scan_document_sha256: Schema.NullOr(ScanRow.fields.document_sha256),
});

export type ObservationDetail = typeof ObservationDetail.Type;

const RateView = Schema.Struct({
  benchmark_version: Schema.String,
  denominator: Schema.Int,
  pass_count: Schema.Int,
  partial_count: Schema.Int,
  fail_count: Schema.Int,
  skip_count: Schema.Int,
});

export type CheckpointRate = typeof RateView.Type;

const MissingSinceRow = Schema.Struct({
  id: Schema.String,
  document_missing_since: Schema.Int,
});

/** The fixed failure pairs of `fail_observation/3`. */
const FAILURES = [
  ["failed", "scan_initiation_failed"],
  ["unavailable", "frozen_target_mismatch"],
] as const;

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const random = yield* SecureRandom.SecureRandom;
  const { sql } = db;

  /**
   * The websites with a scan completed at or before the cutoff, by id.
   * Port of `eligible_websites/1`.
   */
  const eligibleWebsites = (cutoff: number): Effect.Effect<ReadonlyArray<WebsiteRow>, QueryError> =>
    db.all(
      "benchmarks.eligibleWebsites",
      WebsiteRow,
      sql`SELECT * FROM websites AS w WHERE EXISTS (SELECT 1 FROM scans AS s
            WHERE s.website_id = w.id AND s.status = 'completed' AND s.completed_at <= ${cutoff})
          ORDER BY w.id`,
    );

  /**
   * Creates and locks a cohort in one batch. The lock is the last statement,
   * so the lock trigger allows the entries. Port of `create_cohort/1`.
   */
  const createCohort = (input: CohortInput): Effect.Effect<BenchmarkCohortRow, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const id = yield* random.uuidV4();
      const entryIds = yield* Effect.forEach(input.entries, () => random.uuidV4());
      const entryChunks = yield* db.jsonChunks(
        Arr.map(Arr.zip(input.entries, entryIds), ([entry, entryId], index) => ({
          id: entryId,
          website_id: entry.websiteId,
          frozen_domain: entry.frozenDomain,
          frozen_industry: entry.frozenIndustry,
          ordinal: index + 1,
          selection_hash: entry.selectionHash,
        })),
      );
      const definition = yield* db.json(input.definition);
      const frameCounts = yield* db.json(input.frameCounts);
      const limitations = yield* db.json(input.limitations);
      const results = yield* db.batch("benchmarks.createCohort", [
        sql`INSERT INTO benchmark_cohorts (id, version, schema_version, selection_cutoff, cohort_seed,
              selection_algorithm_version, definition, frame_counts, limitations, total_entries,
              inserted_at, updated_at)
            VALUES (${id}, ${input.version}, '1', ${input.selectionCutoff}, ${input.cohortSeed},
              ${input.selectionAlgorithmVersion}, ${definition}, ${frameCounts}, ${limitations},
              ${input.entries.length}, ${now}, ${now})`,
        ...Arr.map(
          entryChunks,
          (chunk) =>
            sql`INSERT INTO benchmark_cohort_entries (id, cohort_id, website_id, frozen_domain,
                  frozen_industry, ordinal, selection_hash, inserted_at, updated_at)
                SELECT j.value ->> 'id', ${id}, j.value ->> 'website_id', j.value ->> 'frozen_domain',
                  j.value ->> 'frozen_industry', j.value ->> 'ordinal', j.value ->> 'selection_hash',
                  ${now}, ${now}
                FROM json_each(${chunk}) AS j`,
        ),
        sql`UPDATE benchmark_cohorts SET locked_at = ${now}, updated_at = ${now} WHERE id = ${id}
            RETURNING *`,
      ]);
      return yield* db.decodeOne(
        "benchmarks.createCohort",
        BenchmarkCohortRow,
        Arr.last(results).pipe(Option.getOrUndefined),
      );
    });

  /** The cohort with a version. */
  const getCohortByVersion = (
    version: string,
  ): Effect.Effect<Option.Option<BenchmarkCohortRow>, QueryError> =>
    db.first(
      "benchmarks.getCohortByVersion",
      BenchmarkCohortRow,
      sql`SELECT * FROM benchmark_cohorts WHERE version = ${version}`,
    );

  /** The cohort with an id. A wave knows its cohort by id. */
  const getCohort = (id: string): Effect.Effect<Option.Option<BenchmarkCohortRow>, QueryError> =>
    db.first(
      "benchmarks.getCohort",
      BenchmarkCohortRow,
      sql`SELECT * FROM benchmark_cohorts WHERE id = ${id}`,
    );

  /** The entries of a cohort in ordinal order. */
  const cohortEntries = (
    cohortId: string,
  ): Effect.Effect<ReadonlyArray<BenchmarkCohortEntryRow>, QueryError> =>
    db.all(
      "benchmarks.cohortEntries",
      BenchmarkCohortEntryRow,
      sql`SELECT * FROM benchmark_cohort_entries WHERE cohort_id = ${cohortId} ORDER BY ordinal`,
    );

  /**
   * Creates the report and one pending observation per entry of the locked
   * cohort, in one batch. The caller sends one Queue message per observation
   * after the batch. `None` means the cohort is missing or not locked.
   * Port of `new_report_multi/3`.
   */
  const createReport = (
    input: ReportInput,
  ): Effect.Effect<
    Option.Option<{
      readonly report: BenchmarkReportRow;
      readonly observations: ReadonlyArray<BenchmarkObservationRow>;
    }>,
    QueryError
  > =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const id = yield* random.uuidV4();
      // The entries of a locked cohort never change, so this read stays valid.
      const entries = yield* cohortEntries(input.cohortId);
      const observationChunks = yield* db.jsonChunks(
        yield* Effect.forEach(entries, (entry) =>
          Effect.map(random.uuidV4(), (observationId) => ({
            id: observationId,
            entry_id: entry.id,
          })),
        ),
      );
      const results = yield* db.batch("benchmarks.createReport", [
        sql`INSERT INTO benchmark_reports (id, cohort_id, version, methodology_version, profile,
              analysis_version, intended_rescan_at, status, inserted_at, updated_at)
            SELECT ${id}, id, ${input.version}, ${input.methodologyVersion}, ${input.profile},
              ${input.analysisVersion}, ${input.intendedRescanAt}, 'collecting', ${now}, ${now}
            FROM benchmark_cohorts WHERE id = ${input.cohortId} AND locked_at IS NOT NULL`,
        ...Arr.map(
          observationChunks,
          (chunk) =>
            sql`INSERT INTO benchmark_observations (id, report_id, cohort_entry_id, status, inserted_at, updated_at)
                SELECT j.value ->> 'id', ${id}, j.value ->> 'entry_id', 'pending', ${now}, ${now}
                FROM json_each(${chunk}) AS j
                WHERE EXISTS (SELECT 1 FROM benchmark_reports WHERE id = ${id})`,
        ),
        sql`SELECT * FROM benchmark_reports WHERE id = ${id}`,
        sql`SELECT o.* FROM benchmark_observations AS o
            JOIN benchmark_cohort_entries AS e ON e.id = o.cohort_entry_id
            WHERE o.report_id = ${id} ORDER BY e.ordinal`,
      ]);
      const reportRows = results[results.length - 2];
      const observationRows = results[results.length - 1];
      if (changed(reportRows) === 0) {
        return Option.none();
      }
      return Option.some({
        report: yield* db.decodeOne("benchmarks.createReport", BenchmarkReportRow, reportRows),
        observations: yield* db.decodeAll(
          "benchmarks.createReport",
          BenchmarkObservationRow,
          observationRows,
        ),
      });
    });

  /** Port of `latest_published_report/0`. */
  const latestPublishedReport: Effect.Effect<
    Option.Option<BenchmarkReportRow>,
    QueryError
  > = db.first(
    "benchmarks.latestPublishedReport",
    BenchmarkReportRow,
    sql`SELECT * FROM benchmark_reports WHERE status = 'published'
        ORDER BY published_at DESC, id DESC LIMIT 1`,
  );

  /** A report by version, with an optional status. Port of `get_published_report/1`. */
  const getReportByVersion = (
    version: string,
    status?: BenchmarkReportRow["status"],
  ): Effect.Effect<Option.Option<BenchmarkReportRow>, QueryError> =>
    db.first(
      "benchmarks.getReportByVersion",
      BenchmarkReportRow,
      sql`SELECT * FROM benchmark_reports WHERE version = ${version}
            AND (${status ?? null} IS NULL OR status = ${status ?? null})`,
    );

  /**
   * Links the scan of a pending observation, when the scan belongs to the
   * frozen website. Port of `link_observation_scan/2`.
   */
  const linkObservationScan = (
    observationId: string,
    scan: { readonly id: string; readonly websiteId: string },
  ): Effect.Effect<"linked" | "website_mismatch" | "not_pending", QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.batch("benchmarks.linkObservationScan", [
        sql`UPDATE benchmark_observations SET scan_id = ${scan.id}, updated_at = ${now}
            WHERE id = ${observationId} AND status = 'pending' AND EXISTS (
              SELECT 1 FROM benchmark_cohort_entries AS e
              WHERE e.id = benchmark_observations.cohort_entry_id AND e.website_id = ${scan.websiteId})
            RETURNING id`,
        sql`SELECT id FROM benchmark_observations WHERE id = ${observationId} AND status = 'pending'`,
      ]);
      if (changed(results[0]) === 1) {
        return "linked";
      }
      return changed(results[1]) === 1 ? "website_mismatch" : "not_pending";
    });

  /**
   * Fails a pending observation without a scan. Only the two fixed pairs are
   * valid. Port of `fail_observation/3`.
   */
  const failObservation = (
    observationId: string,
    status: "failed" | "unavailable",
    reasonCode: "scan_initiation_failed" | "frozen_target_mismatch",
  ): Effect.Effect<"failed" | "invalid_terminal_reason", QueryError> =>
    Effect.gen(function* () {
      if (!Arr.some(FAILURES, ([s, r]) => s === status && r === reasonCode)) {
        return "invalid_terminal_reason";
      }
      const now = yield* Clock.currentTimeMillis;
      yield* db.run(
        "benchmarks.failObservation",
        sql`UPDATE benchmark_observations SET status = ${status}, reason_code = ${reasonCode},
              updated_at = ${now}
            WHERE id = ${observationId} AND status = 'pending' AND scan_id IS NULL`,
      );
      return "failed";
    });

  const detailSelect = sql`SELECT o.*, e.cohort_id AS entry_cohort_id, e.website_id AS entry_website_id,
            e.frozen_domain, e.frozen_industry, e.ordinal,
            s.website_id AS scan_website_id, s.status AS scan_status,
            s.methodology_version AS scan_methodology_version, s.completed_at AS scan_completed_at,
            s.overall_score AS scan_overall_score, s.document_sha256 AS scan_document_sha256
          FROM benchmark_observations AS o
          JOIN benchmark_cohort_entries AS e ON e.id = o.cohort_entry_id
          LEFT JOIN scans AS s ON s.id = o.scan_id`;

  /** The observations of a report with their entries and scans. Port of `load_observations/1`. */
  const observations = (
    reportId: string,
  ): Effect.Effect<ReadonlyArray<ObservationDetail>, QueryError> =>
    db.all(
      "benchmarks.observations",
      ObservationDetail,
      sql`${detailSelect} WHERE o.report_id = ${reportId} ORDER BY e.ordinal`,
    );

  /** One observation with its entry and scan, as the `RescanJob` read it by id. */
  const getObservation = (
    observationId: string,
  ): Effect.Effect<Option.Option<ObservationDetail>, QueryError> =>
    db.first(
      "benchmarks.getObservation",
      ObservationDetail,
      sql`${detailSelect} WHERE o.id = ${observationId}`,
    );

  /**
   * Pending observations without a scan of collecting waves whose rescan time
   * has come, oldest wave first. A Cron Trigger sends one message for each.
   */
  const dueRescans = (
    now: number,
    limit: number,
  ): Effect.Effect<ReadonlyArray<DueRescan>, QueryError> =>
    db.all(
      "benchmarks.dueRescans",
      DueRescan,
      sql`SELECT o.id AS observation_id, o.report_id
          FROM benchmark_observations AS o
          JOIN benchmark_reports AS r ON r.id = o.report_id
          WHERE r.status = 'collecting' AND r.intended_rescan_at <= ${now}
            AND o.status = 'pending' AND o.scan_id IS NULL
          ORDER BY r.intended_rescan_at, r.id, o.id
          LIMIT ${limit}`,
    );

  /** The versions of collecting waves whose finalize time (rescan time plus 2 hours) has come. */
  const dueFinalizations = (now: number): Effect.Effect<ReadonlyArray<string>, QueryError> =>
    Effect.map(
      db.all(
        "benchmarks.dueFinalizations",
        Schema.Struct({ version: Schema.String }),
        sql`SELECT version FROM benchmark_reports
            WHERE status = 'collecting' AND intended_rescan_at <= ${now - finalizeDelayMillis}
            ORDER BY intended_rescan_at, id`,
      ),
      (rows) => Arr.map(rows, (row) => row.version),
    );

  /**
   * Records the first read that found no scan document for a pending
   * observation. A later call keeps the first time.
   */
  const markDocumentMissing = (
    observationId: string,
  ): Effect.Effect<Option.Option<ObservationDetail>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.batch("benchmarks.markDocumentMissing", [
        sql`UPDATE benchmark_observations SET document_missing_since = ${now}, updated_at = ${now}
            WHERE id = ${observationId} AND status = 'pending' AND document_missing_since IS NULL`,
        sql`${detailSelect} WHERE o.id = ${observationId}`,
      ]);
      return Arr.head(
        yield* db.decodeAll("benchmarks.markDocumentMissing", ObservationDetail, results[1]),
      );
    });

  /**
   * Records the first missing-document read for many pending observations in
   * one batch, and returns the stored timestamp for each marked row.
   */
  const markDocumentsMissing = (
    observationIds: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyMap<string, number>, QueryError> =>
    Effect.gen(function* () {
      if (Arr.isReadonlyArrayEmpty(observationIds)) {
        return new Map();
      }
      const now = yield* Clock.currentTimeMillis;
      const chunks = yield* db.jsonChunks(Arr.dedupe(observationIds));
      const results = yield* db.batch("benchmarks.markDocumentsMissing", [
        ...Arr.map(
          chunks,
          (chunk) =>
            sql`UPDATE benchmark_observations SET document_missing_since = ${now}, updated_at = ${now}
                WHERE id IN (SELECT value FROM json_each(${chunk}))
                  AND status = 'pending' AND document_missing_since IS NULL`,
        ),
        ...Arr.map(
          chunks,
          (chunk) =>
            sql`SELECT id, document_missing_since FROM benchmark_observations
                WHERE id IN (SELECT value FROM json_each(${chunk}))
                  AND document_missing_since IS NOT NULL`,
        ),
      ]);
      const rows = yield* Effect.forEach(results.slice(chunks.length), (chunkRows) =>
        db.decodeAll("benchmarks.markDocumentsMissing", MissingSinceRow, chunkRows),
      );
      return new Map(
        Arr.flatMap(rows, (chunkRows) =>
          Arr.map(chunkRows, (row) => [row.id, row.document_missing_since] as const),
        ),
      );
    });

  /**
   * Clears the first failed read of a pending observation whose scan
   * document was readable again, so a later miss starts a new 24 hours.
   */
  const clearDocumentMissing = (observationId: string): Effect.Effect<void, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* db.run(
        "benchmarks.clearDocumentMissing",
        sql`UPDATE benchmark_observations SET document_missing_since = NULL, updated_at = ${now}
            WHERE id = ${observationId} AND status = 'pending' AND document_missing_since IS NOT NULL`,
      );
    });

  /**
   * Clears the first failed read for many pending observations whose scan
   * documents became readable again, in one batch.
   */
  const clearDocumentsMissing = (
    observationIds: ReadonlyArray<string>,
  ): Effect.Effect<void, QueryError> =>
    Effect.gen(function* () {
      if (Arr.isReadonlyArrayEmpty(observationIds)) {
        return;
      }
      const now = yield* Clock.currentTimeMillis;
      const chunks = yield* db.jsonChunks(Arr.dedupe(observationIds));
      yield* db.batch(
        "benchmarks.clearDocumentsMissing",
        Arr.map(
          chunks,
          (chunk) =>
            sql`UPDATE benchmark_observations SET document_missing_since = NULL, updated_at = ${now}
                WHERE id IN (SELECT value FROM json_each(${chunk}))
                  AND status = 'pending' AND document_missing_since IS NOT NULL`,
        ),
      );
    });

  /**
   * Writes the terminal observation states and moves the report to `ready`
   * with its snapshot. Port of the writes of `finalize_report/1`.
   *
   * The batch fails with `BatchConflict` when the report is not `collecting`,
   * when an observation no longer has the scan that the caller read, when a
   * state does not follow from its scan (`terminalize_observation/2`), or when
   * an observation of the report stays pending.
   */
  const finalizeReport = (
    reportId: string,
    input: {
      readonly updates: ReadonlyArray<ObservationUpdate>;
      readonly snapshot: unknown;
      readonly actualWindowStart: number | null;
      readonly actualWindowEnd: number | null;
    },
  ): Effect.Effect<BenchmarkReportRow, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const updates = yield* db.json(
        Arr.map(input.updates, (update) => ({
          id: update.id,
          scan_id: update.scanId,
          status: update.status,
          reason_code: update.reasonCode,
        })),
      );
      const snapshot = yield* db.json(input.snapshot);
      const results = yield* db.checkedBatch("benchmarks.finalizeReport", [
        sql`UPDATE benchmark_reports SET status = 'ready', aggregate_snapshot = ${snapshot},
              actual_window_start = ${input.actualWindowStart},
              actual_window_end = ${input.actualWindowEnd}, updated_at = ${now}
            WHERE id = ${reportId} AND status = 'collecting'`,
        db.assertChanged,
        sql`UPDATE benchmark_observations SET status = j.value ->> 'status',
              reason_code = j.value ->> 'reason_code', updated_at = ${now}
            FROM json_each(${updates}) AS j
            WHERE benchmark_observations.id = j.value ->> 'id'
              AND benchmark_observations.report_id = ${reportId}
              AND benchmark_observations.status = 'pending'
              AND benchmark_observations.scan_id = j.value ->> 'scan_id'
              AND EXISTS (
                SELECT 1 FROM scans AS s JOIN benchmark_reports AS r ON r.id = ${reportId}
                WHERE s.id = benchmark_observations.scan_id AND (
                  (j.value ->> 'status' = 'completed' AND s.status = 'completed'
                    AND s.methodology_version = r.methodology_version)
                  OR (j.value ->> 'status' = 'methodology_mismatch' AND s.status = 'completed'
                    AND s.methodology_version IS NOT r.methodology_version)
                  OR (j.value ->> 'status' = 'failed' AND s.status = 'failed'
                    AND j.value ->> 'reason_code' = 'scan_failed')
                  OR (j.value ->> 'status' = 'failed' AND s.status = 'canceled'
                    AND j.value ->> 'reason_code' = 'scan_canceled')
                  OR (j.value ->> 'status' = 'unavailable'
                    AND j.value ->> 'reason_code' = 'scan_document_missing'
                    AND s.status = 'completed' AND s.methodology_version = r.methodology_version
                    AND benchmark_observations.document_missing_since
                      <= ${now - documentMissingGraceMillis})))`,
        db.assertChanges(input.updates.length),
        sql`UPDATE batch_assertions SET ok = NOT EXISTS (
              SELECT 1 FROM benchmark_observations WHERE report_id = ${reportId} AND status = 'pending')
            WHERE id = 1`,
        sql`SELECT * FROM benchmark_reports WHERE id = ${reportId}`,
      ]);
      return yield* db.decodeOne("benchmarks.finalizeReport", BenchmarkReportRow, results[5]);
    });

  /**
   * Publishes a ready report: the checkpoint rate projection, then the status
   * change, in one batch. Experimental checkpoints do not count. The stored
   * snapshot gets `published_at` as ISO 8601 text, and nothing else changes.
   * The triggers keep the published data fixed. Port of the writes of
   * `publish_report/2`. The caller first runs the checks of
   * `validate_publication/1` on `observations` and the cohort.
   */
  const publishReport = (reportId: string): Effect.Effect<BenchmarkReportRow, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const publishedAt = DateTime.formatIso(DateTime.makeUnsafe(now));
      const results = yield* db.checkedBatch("benchmarks.publishReport", [
        sql`INSERT INTO benchmark_checkpoint_rates (report_id, checkpoint_id, denominator, pass_count,
              partial_count, fail_count, skip_count)
            SELECT o.report_id, c.checkpoint_id, count(*), sum(c.status = 'pass'),
              sum(c.status = 'partial'), sum(c.status = 'fail'), sum(c.status = 'skip')
            FROM benchmark_observations AS o
            JOIN scan_checkpoints AS c ON c.scan_id = o.scan_id
            WHERE o.report_id = ${reportId} AND o.status = 'completed'
              AND (c.evidence_tier IS NULL OR c.evidence_tier <> 'experimental')
              AND EXISTS (SELECT 1 FROM benchmark_reports WHERE id = ${reportId} AND status = 'ready')
            GROUP BY o.report_id, c.checkpoint_id`,
        sql`UPDATE benchmark_reports SET status = 'published', published_at = ${now},
              aggregate_snapshot = json_set(aggregate_snapshot, '$.published_at', ${publishedAt}),
              updated_at = ${now}
            WHERE id = ${reportId} AND status = 'ready'`,
        db.assertChanged,
        sql`SELECT * FROM benchmark_reports WHERE id = ${reportId}`,
      ]);
      return yield* db.decodeOne("benchmarks.publishReport", BenchmarkReportRow, results[3]);
    });

  /**
   * The rate of a checkpoint in the latest published report
   * (`09_checkpoint_catalog.sql`). Port of `CheckpointCatalog.Aggregate`.
   */
  const checkpointRate = (
    checkpointId: string,
  ): Effect.Effect<Option.Option<CheckpointRate>, QueryError> =>
    db.first(
      "benchmarks.checkpointRate",
      RateView,
      sql`SELECT r.version AS benchmark_version, x.denominator, x.pass_count, x.partial_count,
            x.fail_count, x.skip_count
          FROM (SELECT id, version FROM benchmark_reports WHERE status = 'published'
            ORDER BY published_at DESC, id DESC LIMIT 1) AS r
          JOIN benchmark_checkpoint_rates AS x ON x.report_id = r.id AND x.checkpoint_id = ${checkpointId}`,
    );

  /** All rates of a report. */
  const checkpointRates = (
    reportId: string,
  ): Effect.Effect<ReadonlyArray<BenchmarkCheckpointRateRow>, QueryError> =>
    db.all(
      "benchmarks.checkpointRates",
      BenchmarkCheckpointRateRow,
      sql`SELECT * FROM benchmark_checkpoint_rates WHERE report_id = ${reportId} ORDER BY checkpoint_id`,
    );

  return {
    eligibleWebsites,
    createCohort,
    getCohortByVersion,
    getCohort,
    cohortEntries,
    createReport,
    latestPublishedReport,
    getReportByVersion,
    linkObservationScan,
    failObservation,
    observations,
    getObservation,
    markDocumentMissing,
    markDocumentsMissing,
    clearDocumentMissing,
    clearDocumentsMissing,
    dueRescans,
    dueFinalizations,
    finalizeReport,
    publishReport,
    checkpointRate,
    checkpointRates,
  } as const;
});

/** Benchmark cohorts, reports and checkpoint rates. Port of `Isagentready.Benchmarks`. */
export class Benchmarks extends Context.Service<Benchmarks, Effect.Success<typeof make>>()(
  "@isagentready/db/Benchmarks",
) {
  static readonly layer: Layer.Layer<Benchmarks, never, DatabaseServices> = Layer.effect(
    Benchmarks,
    make,
  );
}
