import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { BatchError, QueryError } from "./Errors.ts";
import {
  Blob,
  ReportRequestRow,
  ReportRow,
  ScanCategoryRow,
  ScanCheckpointRow,
  ScanRow,
  WebsiteRow,
} from "./Rows.ts";
import { changed, makeDatabase, type DatabaseServices } from "./Sql.ts";

/** The default cooldown after a completed scan. Port of `scan_cooldown_seconds/0`. */
export const SCAN_COOLDOWN_MS = 3_600_000;

/** A failed scan stays visible for a monitoring starting point for one day. */
export const STARTING_SCAN_FAILURE_VISIBILITY_MS = 86_400_000;

/** The default age of a stale scan. Port of `@stale_scan_timeout_seconds`. */
export const STALE_SCAN_TIMEOUT_MS = 300_000;

const REPLACED_MESSAGE = "Scan had no executable background job and was replaced.";
const STALE_MESSAGE = "Scan was stuck, timed out, and its background job was cancelled. Try again.";

/** One checkpoint of a completed scan, as D1 stores it. The texts stay in R2. */
export interface CheckpointResult {
  readonly checkpointId: string;
  readonly status: ScanCheckpointRow["status"];
  readonly score: number;
  readonly maxScore: number;
  readonly reasonCode: string | null;
  readonly evidenceTier: ScanCheckpointRow["evidence_tier"];
  readonly scoreRole: ScanCheckpointRow["score_role"];
}

/** One category of a completed scan with its checkpoints. */
export interface CategoryResult {
  readonly category: ScanCategoryRow["category"];
  readonly score: number;
  readonly maxScore: number;
  /** The weight in percent. Elixir stores `round(weight * 100)`. */
  readonly weight: number;
  readonly checkpoints: ReadonlyArray<CheckpointResult>;
}

/** The canonical ranking projection that the completion batch writes. */
export interface RankingProjection {
  readonly headline?: {
    readonly status: "scored" | "not_measurable" | "incomplete";
    readonly reason: string | null;
    readonly categories: ReadonlyArray<{
      readonly id: string;
      readonly weight: number;
      readonly percentage: number | null;
    }>;
  };
  readonly overallScore: number | null;
  readonly letterGrade: string | null;
  readonly profileResults: unknown;
  readonly v1ProfileResults: unknown;
  readonly projectionVersion: number;
}

/** The input of `completeScan`. The workflow stores the document in R2 first. */
export interface ScanCompletion {
  readonly scanId: string;
  readonly overallScore: number | null;
  readonly letterGrade: ScanRow["letter_grade"];
  readonly stableCoreScore: number | null;
  readonly categories: ReadonlyArray<CategoryResult>;
  readonly ranking: RankingProjection;
  readonly documentSha256: Uint8Array;
  /**
   * The completion time of the stored document. D1 then keeps the same
   * `completed_at` and `scan_duration_ms` as the document. Default: now.
   */
  readonly completedAt?: number | undefined;
}

/**
 * How a new scan may start. Port of the initiation options of
 * `initiate_scans/3` and `start_website_scan/2`.
 *
 * - `new`: no active scan and no completed scan inside the cooldown.
 * - `fresh`: no active scan (`force_fresh`).
 * - `replace`: fail the orphan active scan first, then start (`replace_scan`).
 *   `orphan` is the row that the caller read. The plan fails when the orphan
 *   changed after the read, for example when its workflow marked it running.
 * - `starting`: the newest relevant scan is the expected completed scan, or
 *   there is none (`expected_completed_scan_id`).
 */
export type ScanPlan = {
  /**
   * The id of the new scan. Default: a random UUID. A caller that reads the
   * scan after a lost answer gives it.
   */
  readonly id?: string | undefined;
} & (
  | { readonly kind: "new"; readonly websiteId: string }
  | { readonly kind: "fresh"; readonly websiteId: string }
  | {
      readonly kind: "replace";
      readonly websiteId: string;
      readonly orphan: Pick<ScanRow, "id" | "status" | "updated_at">;
    }
  | {
      readonly kind: "starting";
      readonly websiteId: string;
      readonly expectedCompletedScanId: string;
    }
);

const ScanWithDomain = Schema.Struct({ ...ScanRow.fields, domain: Schema.String });

export type ScanWithDomain = typeof ScanWithDomain.Type;

/** A scan with its website, categories and checkpoints. */
export interface ScanDetail {
  readonly scan: ScanRow;
  readonly website: WebsiteRow;
  readonly categories: ReadonlyArray<ScanCategoryRow>;
  readonly checkpoints: ReadonlyArray<ScanCheckpointRow>;
}

const maxRankingBackfillBatch = 8;

const ProjectionCandidate = Schema.Struct({
  id: Schema.String,
  domain: Schema.String,
  document_sha256: Blob,
});
export type ProjectionCandidate = typeof ProjectionCandidate.Type;

const Headline = Schema.Struct({
  id: Schema.String,
  status: ScanRow.fields.status,
  ranking_overall_score: Schema.NullOr(Schema.Int),
  ranking_letter_grade: Schema.NullOr(Schema.String),
});

const SiteResult = Schema.Struct({
  domain: Schema.String,
  url: Schema.String,
  methodology_version: Schema.NullOr(Schema.String),
  completed_at: Schema.NullOr(Schema.Int),
  ranking_overall_score: Schema.NullOr(Schema.Int),
  ranking_letter_grade: Schema.NullOr(Schema.String),
});
/** The public result of a completed site scan, with the URL of the site. */
export type SiteResult = typeof SiteResult.Type;

const HistoryEntry = Schema.Struct({
  id: Schema.String,
  methodology_version: Schema.NullOr(Schema.String),
  completed_at: Schema.NullOr(Schema.Int),
  ranking_overall_score: Schema.NullOr(Schema.Int),
  ranking_letter_grade: Schema.NullOr(Schema.String),
});

export type HistoryEntry = typeof HistoryEntry.Type;

const SitemapEntry = Schema.Struct({ domain: Schema.String, completed_at: Schema.Int });

const Count = Schema.Struct({ n: Schema.Int });

const StatusCount = Schema.Struct({ status: ScanRow.fields.status, n: Schema.Int });

/** Progress of the bulk scan of the seeded websites. Port of `bulk_scan_progress/0`. */
export interface BulkScanProgress {
  readonly total: number;
  readonly completed: number;
  readonly pending: number;
  readonly running: number;
  readonly failed: number;
  readonly notStarted: number;
}

/** The options of the A2A task list. Port of `list_a2a_tasks/1`. */
export interface A2aTaskOptions {
  readonly pageSize: number;
  readonly cursor?: { readonly updatedAt: number; readonly id: string } | undefined;
  readonly contextId?: string | undefined;
  readonly status?: ScanRow["status"] | undefined;
  readonly statusTimestampAfter?: number | undefined;
}

const PUBLIC_HISTORY_DEFAULT_LIMIT = 20;
const PUBLIC_HISTORY_MAX_LIMIT = 100;

const inIdOrder = (
  ids: ReadonlyArray<string>,
  scans: ReadonlyArray<ScanRow>,
): ReadonlyArray<ScanRow> => Arr.flatMap(ids, (id) => Arr.filter(scans, (scan) => scan.id === id));

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const random = yield* SecureRandom.SecureRandom;
  const { sql } = db;

  // ── Websites ───────────────────────────────────────────────────────────

  /**
   * Finds the website by domain, or creates it. The caller normalizes the
   * URL and the domain (`Website.changeset`). The unique indexes on `domain`
   * and `url` decide a race. Port of `find_or_create_website/1`.
   */
  const findOrCreateWebsite = (input: {
    readonly url: string;
    readonly domain: string;
  }): Effect.Effect<WebsiteRow, QueryError> =>
    Effect.gen(function* () {
      const id = yield* random.uuidV4();
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.batch("scanning.findOrCreateWebsite", [
        sql`INSERT INTO websites (id, url, domain, inserted_at, updated_at)
            VALUES (${id}, ${input.url}, ${input.domain}, ${now}, ${now})
            ON CONFLICT DO NOTHING`,
        sql`SELECT * FROM websites WHERE domain = ${input.domain}`,
      ]);
      return yield* db.decodeOne("scanning.findOrCreateWebsite", WebsiteRow, results[1]);
    });

  /** Port of `get_website_by_domain/1`. */
  /** A website by id. */
  const getWebsite = (websiteId: string): Effect.Effect<Option.Option<WebsiteRow>, QueryError> =>
    db.first(
      "scanning.getWebsite",
      WebsiteRow,
      sql`SELECT * FROM websites WHERE id = ${websiteId}`,
    );

  const getWebsiteByDomain = (
    domain: string,
  ): Effect.Effect<Option.Option<WebsiteRow>, QueryError> =>
    db.first(
      "scanning.getWebsiteByDomain",
      WebsiteRow,
      sql`SELECT * FROM websites WHERE domain = ${domain}`,
    );

  const WebsiteDomainRow = Schema.Struct({ domain: Schema.String });

  /** Domains from `candidates` that exist in `websites`, in one query. */
  const existingWebsiteDomains = (
    candidates: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<string>, QueryError> =>
    Effect.gen(function* () {
      if (candidates.length === 0) {
        return [];
      }
      const list = yield* db.json(candidates);
      const rows = yield* db.all(
        "scanning.existingWebsiteDomains",
        WebsiteDomainRow,
        sql`SELECT domain FROM websites WHERE domain IN (SELECT value FROM json_each(${list}))`,
      );
      return Arr.map(rows, (row) => row.domain);
    });

  /** Port of `touch_website/1`. */
  const touchWebsite = (websiteId: string): Effect.Effect<void, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* db.run(
        "scanning.touchWebsite",
        sql`UPDATE websites SET last_scanned_at = ${now}, updated_at = ${now} WHERE id = ${websiteId}`,
      );
    });

  /** Port of `update_website_category/2`. */
  const updateWebsiteCategory = (
    websiteId: string,
    category: string,
  ): Effect.Effect<Option.Option<WebsiteRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "scanning.updateWebsiteCategory",
        WebsiteRow,
        sql`UPDATE websites SET category = ${category}, updated_at = ${now}
            WHERE id = ${websiteId} RETURNING *`,
      );
    });

  // ── Scan state ─────────────────────────────────────────────────────────

  /** Port of `get_scan/1` without associations. */
  const getScan = (scanId: string): Effect.Effect<Option.Option<ScanRow>, QueryError> =>
    db.first("scanning.getScan", ScanRow, sql`SELECT * FROM scans WHERE id = ${scanId}`);

  /** The existing scans of a list of ids, in the order of the ids, from one read. */
  const getScans = (
    scanIds: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<ScanRow>, QueryError> =>
    Effect.gen(function* () {
      const list = yield* db.json(scanIds);
      const scans = yield* db.all(
        "scanning.getScans",
        ScanRow,
        sql`SELECT * FROM scans WHERE id IN (SELECT value FROM json_each(${list}))`,
      );
      return inIdOrder(scanIds, scans);
    });

  /** The scan with its website, categories and checkpoints. Port of `get_scan/1`. */
  const getScanDetail = (scanId: string): Effect.Effect<Option.Option<ScanDetail>, QueryError> =>
    Effect.gen(function* () {
      const results = yield* db.batch("scanning.getScanDetail", [
        sql`SELECT * FROM scans WHERE id = ${scanId}`,
        sql`SELECT w.* FROM websites AS w JOIN scans AS s ON s.website_id = w.id WHERE s.id = ${scanId}`,
        sql`SELECT * FROM scan_categories WHERE scan_id = ${scanId} ORDER BY category`,
        sql`SELECT * FROM scan_checkpoints WHERE scan_id = ${scanId} ORDER BY category, checkpoint_id`,
      ]);
      if (changed(results[0]) === 0) {
        return Option.none();
      }
      return Option.some({
        scan: yield* db.decodeOne("scanning.getScanDetail", ScanRow, results[0]),
        website: yield* db.decodeOne("scanning.getScanDetail", WebsiteRow, results[1]),
        categories: yield* db.decodeAll("scanning.getScanDetail", ScanCategoryRow, results[2]),
        checkpoints: yield* db.decodeAll("scanning.getScanDetail", ScanCheckpointRow, results[3]),
      });
    });

  const recentCondition = (cooldownStart: number) =>
    sql`(status IN ('pending', 'running') OR (status = 'completed' AND completed_at > ${cooldownStart}))`;

  /**
   * The newest active scan, or the newest scan completed inside the cooldown.
   * Port of `get_active_or_recent_scan/2`.
   */
  const activeOrRecentScan = (
    websiteId: string,
    cooldownMs: number = SCAN_COOLDOWN_MS,
  ): Effect.Effect<Option.Option<ScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "scanning.activeOrRecentScan",
        ScanRow,
        sql`SELECT * FROM scans WHERE website_id = ${websiteId} AND ${recentCondition(now - cooldownMs)}
            ORDER BY inserted_at DESC, id DESC LIMIT 1`,
      );
    });

  /**
   * As `activeOrRecentScan`, plus a scan that failed in the last day.
   * Port of `get_active_or_recent_starting_scan/2`.
   */
  const activeOrRecentStartingScan = (
    websiteId: string,
    cooldownMs: number = SCAN_COOLDOWN_MS,
  ): Effect.Effect<Option.Option<ScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "scanning.activeOrRecentStartingScan",
        ScanRow,
        sql`SELECT * FROM scans WHERE website_id = ${websiteId}
              AND (${recentCondition(now - cooldownMs)}
                OR (status = 'failed' AND completed_at > ${now - STARTING_SCAN_FAILURE_VISIBILITY_MS}))
            ORDER BY inserted_at DESC, id DESC LIMIT 1`,
      );
    });

  /** The guard of a planned scan insert. */
  const planGuard = (plan: ScanPlan, cooldownStart: number) => {
    const noActive = sql`NOT EXISTS (SELECT 1 FROM scans
      WHERE website_id = ${plan.websiteId} AND status IN ('pending', 'running'))`;
    switch (plan.kind) {
      case "new":
        return sql`NOT EXISTS (SELECT 1 FROM scans
          WHERE website_id = ${plan.websiteId} AND ${recentCondition(cooldownStart)})`;
      case "fresh":
      case "replace":
        return noActive;
      case "starting":
        // An active scan always fails the plan (`:active_scan_changed`), also
        // when it has the same `inserted_at` as the expected scan.
        return sql`${noActive} AND ifnull((SELECT status = 'completed' AND id = ${plan.expectedCompletedScanId}
          FROM scans WHERE website_id = ${plan.websiteId} AND ${recentCondition(cooldownStart)}
          ORDER BY inserted_at DESC, id DESC LIMIT 1), 1)`;
    }
  };

  /**
   * Creates one pending scan per plan in one batch. Each insert checks its
   * plan inside the batch, and a batch assertion follows it. A plan that lost
   * a race fails the whole batch with `BatchConflict`: read again, plan again.
   * The quota Durable Object reserves units before this call and confirms them
   * after it. The caller then starts one Workflow per scan id.
   * Port of the scan writes of `initiation_multi/4` and `atomic_scan_multi/4`.
   *
   * D1 can commit the batch and still report a `DatabaseError`. A caller that
   * must know the result gives each plan an `id` and reads the scans with
   * `getScans`.
   */
  const createScans = (
    plans: ReadonlyArray<ScanPlan>,
    options: { readonly methodologyVersion: string; readonly cooldownMs?: number | undefined },
  ): Effect.Effect<ReadonlyArray<ScanRow>, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const cooldownStart = now - (options.cooldownMs ?? SCAN_COOLDOWN_MS);
      const ids = yield* Effect.forEach(plans, (plan) =>
        plan.id === undefined ? random.uuidV4() : Effect.succeed(plan.id),
      );
      const statements = Arr.flatMap(Arr.zip(plans, ids), ([plan, id]) => [
        ...(plan.kind === "replace"
          ? [
              sql`UPDATE scans SET status = 'failed', completed_at = ${now}, updated_at = ${now},
                    error_message = ${REPLACED_MESSAGE}
                  WHERE id = ${plan.orphan.id} AND website_id = ${plan.websiteId}
                    AND status IN ('pending', 'running')
                    AND status = ${plan.orphan.status} AND updated_at = ${plan.orphan.updated_at}`,
              db.assertChanged,
            ]
          : []),
        sql`INSERT INTO scans (id, website_id, status, methodology_version, inserted_at, updated_at)
            SELECT ${id}, ${plan.websiteId}, 'pending', ${options.methodologyVersion}, ${now}, ${now}
            WHERE ${planGuard(plan, cooldownStart)}`,
        db.assertChanged,
      ]);
      const list = yield* db.json(ids);
      const results = yield* db.checkedBatch("scanning.createScans", [
        ...statements,
        sql`SELECT * FROM scans WHERE id IN (SELECT value FROM json_each(${list}))`,
      ]);
      const created = yield* db.decodeAll(
        "scanning.createScans",
        ScanRow,
        Arr.last(results).pipe(Option.getOrUndefined),
      );
      return inIdOrder(ids, created);
    });

  /** Port of `mark_scan_running/1`. `None` means the scan is not startable. */
  const markRunning = (scanId: string): Effect.Effect<Option.Option<ScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "scanning.markRunning",
        ScanRow,
        sql`UPDATE scans SET status = 'running', started_at = ${now}, updated_at = ${now}
            WHERE id = ${scanId} AND status IN ('pending', 'running') RETURNING *`,
      );
    });

  /** Port of `scan_running?/1`. */
  const isRunning = (scanId: string): Effect.Effect<boolean, QueryError> =>
    Effect.map(
      db.run(
        "scanning.isRunning",
        sql`SELECT 1 FROM scans WHERE id = ${scanId} AND status = 'running'`,
      ),
      Arr.isReadonlyArrayNonEmpty,
    );

  /**
   * Completes the scan in one batch: the category rows, the checkpoint rows
   * and the scan row with the ranking projection and the document checksum.
   * Every statement checks that the scan is still active. `None` means the
   * scan was not completable (`:not_completable`), and nothing changed. The
   * triggers update the ranking projection of the website.
   * Port of `save_scan_results/2` and `complete_scan_transaction/4`.
   */
  const completeScan = (
    completion: ScanCompletion,
  ): Effect.Effect<Option.Option<ScanRow>, QueryError> =>
    Effect.gen(function* () {
      const updatedAt = yield* Clock.currentTimeMillis;
      const now = completion.completedAt ?? updatedAt;
      const { scanId, ranking } = completion;
      const active = sql`EXISTS (SELECT 1 FROM scans WHERE id = ${scanId} AND status IN ('pending', 'running'))`;
      const categories = yield* db.json(
        Arr.map(completion.categories, (category) => ({
          category: category.category,
          score: category.score,
          max_score: category.maxScore,
          weight: category.weight,
        })),
      );
      const checkpoints = yield* db.json(
        Arr.flatMap(completion.categories, (category) =>
          Arr.map(category.checkpoints, (checkpoint) => ({
            category: category.category,
            checkpoint_id: checkpoint.checkpointId,
            status: checkpoint.status,
            score: checkpoint.score,
            max_score: checkpoint.maxScore,
            reason_code: checkpoint.reasonCode,
            evidence_tier: checkpoint.evidenceTier,
            score_role: checkpoint.scoreRole,
          })),
        ),
      );
      const headline = ranking.headline === undefined ? null : yield* db.json(ranking.headline);
      const profileResults = yield* db.json(ranking.profileResults);
      const v1ProfileResults = yield* db.json(ranking.v1ProfileResults);
      const results = yield* db.batch("scanning.completeScan", [
        sql`INSERT INTO scan_categories (scan_id, category, score, max_score, weight)
            SELECT ${scanId}, j.value ->> 'category', j.value ->> 'score', j.value ->> 'max_score',
              j.value ->> 'weight'
            FROM json_each(${categories}) AS j WHERE ${active}`,
        sql`INSERT INTO scan_checkpoints (scan_id, category, checkpoint_id, status, score, max_score,
              reason_code, evidence_tier, score_role)
            SELECT ${scanId}, j.value ->> 'category', j.value ->> 'checkpoint_id', j.value ->> 'status',
              j.value ->> 'score', j.value ->> 'max_score', j.value ->> 'reason_code',
              j.value ->> 'evidence_tier', j.value ->> 'score_role'
            FROM json_each(${checkpoints}) AS j WHERE ${active}`,
        sql`UPDATE scans SET status = 'completed', completed_at = ${now}, updated_at = ${updatedAt},
              scan_duration_ms = CASE WHEN started_at IS NULL THEN NULL ELSE ${now} - started_at END,
              overall_score = ${completion.overallScore}, letter_grade = ${completion.letterGrade},
              stable_core_score = ${completion.stableCoreScore},
              ranking_overall_score = ${ranking.overallScore},
              ranking_letter_grade = ${ranking.letterGrade},
              ranking_profile_results = ${ranking.profileResults === null ? null : profileResults},
              ranking_v1_profile_results = ${ranking.v1ProfileResults === null ? null : v1ProfileResults},
              ranking_headline = ${headline},
              ranking_projection_version = ${ranking.projectionVersion},
              document_sha256 = ${completion.documentSha256}
            WHERE id = ${scanId} AND status IN ('pending', 'running') RETURNING *`,
      ]);
      return Arr.head(yield* db.decodeAll("scanning.completeScan", ScanRow, results[2]));
    });

  /** A status change from an active scan. `None` means the scan was not active. */
  const finishActive = (
    operation: string,
    scanId: string,
    status: "failed" | "canceled",
    errorMessage: string | null,
  ): Effect.Effect<Option.Option<ScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        operation,
        ScanRow,
        sql`UPDATE scans SET status = ${status}, completed_at = ${now}, updated_at = ${now},
              error_message = coalesce(${errorMessage}, error_message),
              scan_duration_ms = CASE WHEN ${status} = 'failed' AND started_at IS NOT NULL
                THEN ${now} - started_at ELSE scan_duration_ms END
            WHERE id = ${scanId} AND status IN ('pending', 'running') RETURNING *`,
      );
    });

  /** Port of `mark_scan_failed/2`. `None` is `:not_failable`. */
  const failScan = (
    scanId: string,
    errorMessage: string,
  ): Effect.Effect<Option.Option<ScanRow>, QueryError> =>
    finishActive("scanning.failScan", scanId, "failed", errorMessage);

  /**
   * Port of the scan write of `cancel_scan/1`. The caller then terminates the
   * Workflow instance with id = scan id. `None` is `:not_cancelable`.
   */
  const cancelScan = (scanId: string): Effect.Effect<Option.Option<ScanRow>, QueryError> =>
    finishActive("scanning.cancelScan", scanId, "canceled", null);

  /**
   * Port of `get_queue_position/1`. Without Oban, the position is the count
   * of pending scans that were created at or before this pending scan. A scan
   * that is not pending has position 0.
   */
  const queuePosition = (scanId: string): Effect.Effect<number, QueryError> =>
    Effect.map(
      db.first(
        "scanning.queuePosition",
        Count,
        sql`SELECT count(*) AS n FROM scans AS s, scans AS me
            WHERE me.id = ${scanId} AND me.status = 'pending' AND s.status = 'pending'
              AND s.inserted_at <= me.inserted_at`,
      ),
      Option.match({ onNone: () => 0, onSome: (row) => row.n }),
    );

  // The status condition first lets the planner use the partial index
  // `scans_active_index`, so a sweep does not read the finished scans.
  const staleCondition = (cutoff: number) =>
    sql`status IN ('pending', 'running') AND ((status = 'pending' AND inserted_at < ${cutoff})
      OR (status = 'running' AND coalesce(started_at, updated_at) < ${cutoff}))`;

  /**
   * The candidates of the stale scan cleanup, oldest first. The caller checks
   * the Workflow status of each candidate. Port of `stale_scan_query/1`
   * without the Oban part.
   */
  const staleScans = (
    options: {
      readonly timeoutMs?: number | undefined;
      readonly limit?: number | undefined;
      /** Only rows after this one in the order `updated_at, id`: the next page. */
      readonly after?: { readonly updatedAt: number; readonly id: string } | undefined;
    } = {},
  ): Effect.Effect<ReadonlyArray<ScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const cutoff = now - (options.timeoutMs ?? STALE_SCAN_TIMEOUT_MS);
      const after =
        options.after === undefined
          ? sql`1 = 1`
          : sql`(updated_at > ${options.after.updatedAt}
              OR (updated_at = ${options.after.updatedAt} AND id > ${options.after.id}))`;
      return yield* db.all(
        "scanning.staleScans",
        ScanRow,
        sql`SELECT * FROM scans WHERE ${staleCondition(cutoff)} AND ${after}
            ORDER BY updated_at, id LIMIT ${options.limit ?? 100}`,
      );
    });

  /**
   * Fails one stale scan when it is still stale. Port of `cleanup_stale_scan/2`.
   * `scan` is the row that the caller read. `None` means the scan changed
   * after the read.
   */
  const failStaleScan = (
    scan: Pick<ScanRow, "id" | "status" | "updated_at">,
    timeoutMs: number = STALE_SCAN_TIMEOUT_MS,
  ): Effect.Effect<Option.Option<ScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "scanning.failStaleScan",
        ScanRow,
        sql`UPDATE scans SET status = 'failed', error_message = ${STALE_MESSAGE},
              completed_at = ${now}, updated_at = ${now}
            WHERE id = ${scan.id} AND ${staleCondition(now - timeoutMs)}
              AND status = ${scan.status} AND updated_at = ${scan.updated_at} RETURNING *`,
      );
    });

  /**
   * Claims a pending scan before the sweep starts its lost workflow. The new
   * `updated_at` rejects a `replace` plan and a stale failure of an earlier
   * read, and it starts a new grace time for the workflow. `None` means the
   * scan changed after the read: do not start its workflow.
   */
  const claimRepair = (
    scan: Pick<ScanRow, "id" | "updated_at">,
  ): Effect.Effect<Option.Option<ScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "scanning.claimRepair",
        ScanRow,
        sql`UPDATE scans SET updated_at = max(${now}, updated_at + 1)
            WHERE id = ${scan.id} AND status = 'pending' AND updated_at = ${scan.updated_at}
            RETURNING *`,
      );
    });

  // Keep the predicate identical to the partial index in migration 0015.
  const staleHeadline = sql`status = 'completed' AND methodology_version = '2027-01'
    AND (ranking_projection_version IS NULL OR ranking_projection_version < 3)`;

  const dueRankingHeadlines = (
    limit = maxRankingBackfillBatch,
  ): Effect.Effect<ReadonlyArray<ProjectionCandidate>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.all(
        "scanning.dueRankingHeadlines",
        ProjectionCandidate,
        sql`SELECT s.id, w.domain, s.document_sha256 FROM scans AS s
            JOIN websites AS w ON w.id = s.website_id
            WHERE ${staleHeadline} AND coalesce(s.ranking_retry_at, 0) <= ${now}
            ORDER BY coalesce(s.ranking_retry_at, 0), s.id LIMIT ${Math.max(0, Math.min(maxRankingBackfillBatch, limit))}`,
      );
    });

  const deferRankingHeadline = (
    scan: ProjectionCandidate,
    retryAt: number,
  ): Effect.Effect<void, QueryError> =>
    Effect.asVoid(
      db.run(
        "scanning.deferRankingHeadline",
        sql`UPDATE scans SET ranking_retry_at = ${retryAt}
          WHERE id = ${scan.id} AND document_sha256 = ${scan.document_sha256} AND ${staleHeadline}`,
      ),
    );

  /** A concurrent completion or backfill takes precedence over this write. */
  const updateProjection = (
    scan: ProjectionCandidate,
    ranking: Omit<RankingProjection, "v1ProfileResults">,
  ): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const headline = ranking.headline === undefined ? null : yield* db.json(ranking.headline);
      const profileResults = yield* db.json(ranking.profileResults);
      const rows = yield* db.run(
        "scanning.updateProjection",
        sql`UPDATE scans SET ranking_overall_score = ${ranking.overallScore},
              ranking_letter_grade = ${ranking.letterGrade},
              ranking_profile_results = ${ranking.profileResults === null ? null : profileResults},
              ranking_headline = ${headline},
              ranking_projection_version = ${ranking.projectionVersion}, ranking_retry_at = NULL, updated_at = ${now}
            WHERE id = ${scan.id} AND document_sha256 = ${scan.document_sha256} AND ${staleHeadline}
            RETURNING id`,
      );
      return changed(rows) === 1;
    });

  // ── Reads ──────────────────────────────────────────────────────────────

  /**
   * One page of A2A tasks, newest change first, with the total and the next
   * cursor. Port of `list_a2a_tasks/1`.
   */
  const listA2aTasks = (
    options: A2aTaskOptions,
  ): Effect.Effect<
    {
      readonly tasks: ReadonlyArray<ScanWithDomain>;
      readonly totalSize: number;
      readonly nextCursor: Option.Option<{ readonly updatedAt: number; readonly id: string }>;
    },
    QueryError
  > =>
    Effect.gen(function* () {
      const filters = sql.and([
        sql`1 = 1`,
        ...(options.contextId === undefined ? [] : [sql`s.id = ${options.contextId}`]),
        ...(options.status === undefined ? [] : [sql`s.status = ${options.status}`]),
        ...(options.statusTimestampAfter === undefined
          ? []
          : [sql`s.updated_at >= ${options.statusTimestampAfter}`]),
      ]);
      const cursor =
        options.cursor === undefined
          ? sql`1 = 1`
          : sql`(s.updated_at < ${options.cursor.updatedAt}
              OR (s.updated_at = ${options.cursor.updatedAt} AND s.id < ${options.cursor.id}))`;
      const [total, rows] = yield* Effect.all([
        db.first(
          "scanning.listA2aTasks",
          Count,
          sql`SELECT count(*) AS n FROM scans AS s WHERE ${filters}`,
        ),
        db.all(
          "scanning.listA2aTasks",
          ScanWithDomain,
          sql`SELECT s.*, w.domain FROM scans AS s JOIN websites AS w ON w.id = s.website_id
              WHERE ${filters} AND ${cursor}
              ORDER BY s.updated_at DESC, s.id DESC LIMIT ${options.pageSize + 1}`,
        ),
      ]);
      const tasks = Arr.take(rows, options.pageSize);
      const last = Arr.last(tasks);
      return {
        tasks,
        totalSize: Option.match(total, { onNone: () => 0, onSome: (row) => row.n }),
        nextCursor:
          rows.length > options.pageSize
            ? Option.map(last, (scan) => ({ updatedAt: scan.updated_at, id: scan.id }))
            : Option.none(),
      };
    });

  /** Port of `scans_for_lead/1`. */
  const scansForLead = (leadId: string): Effect.Effect<ReadonlyArray<ScanRow>, QueryError> =>
    db.all(
      "scanning.scansForLead",
      ScanRow,
      sql`SELECT * FROM scans WHERE lead_id = ${leadId} AND status = 'completed'
          ORDER BY completed_at DESC LIMIT 100`,
    );

  /** The newest scan of each website. Port of `latest_scans_by_website/1`. */
  const latestScansByWebsite = (
    websiteIds: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyMap<string, ScanRow>, QueryError> =>
    Effect.gen(function* () {
      if (Arr.isReadonlyArrayEmpty(websiteIds)) {
        return new Map();
      }
      const list = yield* db.json(websiteIds);
      const rows = yield* db.all(
        "scanning.latestScansByWebsite",
        ScanRow,
        sql`SELECT s.* FROM json_each(${list}) AS j
            JOIN scans AS s ON s.id = (SELECT x.id FROM scans AS x WHERE x.website_id = j.value
              ORDER BY x.inserted_at DESC, x.id DESC LIMIT 1)`,
      );
      return new Map(Arr.map(rows, (scan) => [scan.website_id, scan]));
    });

  const latestByDomain = (domain: string) =>
    sql`SELECT s.*, w.domain FROM websites AS w
        JOIN scans AS s ON s.id = (SELECT x.id FROM scans AS x WHERE x.website_id = w.id
          ORDER BY x.inserted_at DESC, x.id DESC LIMIT 1)
        WHERE w.domain = ${domain}`;

  /**
   * The newest scan of a domain, in any state. The caller normalizes the
   * domain. Port of `latest_scan_id_by_domain/1` and the scan choice of
   * `get_latest_scan_by_domain/1`.
   */
  const latestScanByDomain = (
    domain: string,
  ): Effect.Effect<Option.Option<ScanWithDomain>, QueryError> =>
    db.first("scanning.latestScanByDomain", ScanWithDomain, latestByDomain(domain));

  /** Port of `latest_scan_headline_by_domain/1`. */
  const latestScanHeadlineByDomain = (
    domain: string,
  ): Effect.Effect<
    Option.Option<{
      readonly status: ScanRow["status"];
      readonly overallScore: number | null;
      readonly letterGrade: string | null;
    }>,
    QueryError
  > =>
    Effect.map(
      db.first("scanning.latestScanHeadlineByDomain", Headline, latestByDomain(domain)),
      Option.map((row) =>
        row.status === "completed"
          ? {
              status: row.status,
              overallScore: row.ranking_overall_score,
              letterGrade: row.ranking_letter_grade,
            }
          : { status: row.status, overallScore: null, letterGrade: null },
      ),
    );

  /**
   * The newest completed site scan of a domain, also when a newer scan is
   * active or failed. A page report shows it next to the result of the page.
   */
  const latestSiteResult = (domain: string): Effect.Effect<Option.Option<SiteResult>, QueryError> =>
    db.first(
      "scanning.latestSiteResult",
      SiteResult,
      sql`SELECT w.domain, w.url, s.methodology_version, s.completed_at, s.ranking_overall_score,
            s.ranking_letter_grade
          FROM websites AS w JOIN scans AS s ON s.website_id = w.id
          WHERE w.domain = ${domain} AND s.status = 'completed'
          ORDER BY s.completed_at DESC, s.inserted_at DESC, s.id DESC LIMIT 1`,
    );

  /** Port of `latest_completed_scan_id_by_domain/1`. */
  const latestCompletedScanIdByDomain = (
    domain: string,
  ): Effect.Effect<Option.Option<string>, QueryError> =>
    Effect.map(
      latestScanByDomain(domain),
      Option.flatMap((scan) =>
        scan.status === "completed" ? Option.some(scan.id) : Option.none(),
      ),
    );

  /**
   * A scan of the domain. With `completedOnly`, only a completed scan.
   * Port of `get_public_scan/2`, `public_scan_exists?/2` and `get_scan_for_domain/2`.
   */
  const scanForDomain = (
    domain: string,
    scanId: string,
    options: { readonly completedOnly: boolean },
  ): Effect.Effect<Option.Option<ScanWithDomain>, QueryError> =>
    db.first(
      "scanning.scanForDomain",
      ScanWithDomain,
      sql`SELECT s.*, w.domain FROM scans AS s JOIN websites AS w ON w.id = s.website_id
          WHERE w.domain = ${domain} AND s.id = ${scanId}
            AND (${options.completedOnly ? 1 : 0} = 0 OR s.status = 'completed')`,
    );

  /** Port of `list_public_scan_history/2`. */
  const publicScanHistory = (
    domain: string,
    limit?: number,
  ): Effect.Effect<ReadonlyArray<HistoryEntry>, QueryError> =>
    db.all(
      "scanning.publicScanHistory",
      HistoryEntry,
      sql`SELECT s.id, s.methodology_version, s.completed_at, s.ranking_overall_score,
            s.ranking_letter_grade
          FROM scans AS s JOIN websites AS w ON w.id = s.website_id
          WHERE w.domain = ${domain} AND s.status = 'completed'
          ORDER BY s.completed_at DESC, s.id DESC
          LIMIT ${limit !== undefined && limit > 0 ? Math.min(limit, PUBLIC_HISTORY_MAX_LIMIT) : PUBLIC_HISTORY_DEFAULT_LIMIT}`,
    );

  /** Port of `latest_scan_for_website/1`. */
  const latestScanForWebsite = (
    websiteId: string,
  ): Effect.Effect<Option.Option<ScanRow>, QueryError> =>
    db.first(
      "scanning.latestScanForWebsite",
      ScanRow,
      sql`SELECT * FROM scans WHERE website_id = ${websiteId} ORDER BY inserted_at DESC, id DESC LIMIT 1`,
    );

  /** Port of `bulk_scan_progress/0`. */
  const bulkScanProgress: Effect.Effect<BulkScanProgress, QueryError> = Effect.gen(function* () {
    const [total, counts] = yield* Effect.all([
      db.first(
        "scanning.bulkScanProgress",
        Count,
        sql`SELECT count(*) AS n FROM websites WHERE rank_nl IS NOT NULL`,
      ),
      db.all(
        "scanning.bulkScanProgress",
        StatusCount,
        sql`SELECT s.status, count(*) AS n FROM websites AS w
            JOIN scans AS s ON s.id = (SELECT x.id FROM scans AS x WHERE x.website_id = w.id
              ORDER BY x.inserted_at DESC, x.id DESC LIMIT 1)
            WHERE w.rank_nl IS NOT NULL GROUP BY s.status`,
      ),
    ]);
    const totalCount = Option.match(total, { onNone: () => 0, onSome: (row) => row.n });
    const of = (status: ScanRow["status"]) =>
      Option.match(
        Arr.findFirst(counts, (row) => row.status === status),
        { onNone: () => 0, onSome: (row) => row.n },
      );
    const scanned = Arr.reduce(counts, 0, (sum, row) => sum + row.n);
    return {
      total: totalCount,
      completed: of("completed"),
      pending: of("pending"),
      running: of("running"),
      failed: of("failed") + of("canceled"),
      notStarted: totalCount - scanned,
    };
  });

  /** Port of `list_scanned_domains_for_sitemap/0` (`11_sitemap_badge.sql`). */
  const sitemapDomains: Effect.Effect<
    ReadonlyArray<{ readonly domain: string; readonly completed_at: number }>,
    QueryError
  > = db.all(
    "scanning.sitemapDomains",
    SitemapEntry,
    sql`SELECT w.domain, s.completed_at FROM websites AS w
        JOIN scans AS s ON s.id = (SELECT x.id FROM scans AS x WHERE x.website_id = w.id
          ORDER BY x.inserted_at DESC, x.id DESC LIMIT 1)
        WHERE w.rank_nl IS NOT NULL AND w.latest_ranked_scan_id IS NOT NULL
          AND s.status = 'completed' AND s.ranking_overall_score IS NOT NULL
          AND s.ranking_letter_grade IS NOT NULL AND s.completed_at IS NOT NULL
        ORDER BY w.rank_nl`,
  );

  /** Links a scan to the lead that asked for its report. */
  const attachLead = (scanId: string, leadId: string): Effect.Effect<void, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* db.run(
        "scanning.attachLead",
        sql`UPDATE scans SET lead_id = ${leadId}, updated_at = ${now}
            WHERE id = ${scanId} AND lead_id IS NULL`,
      );
    });

  // ── Reports ────────────────────────────────────────────────────────────

  /**
   * Creates the report request, or returns the existing one. The unique index
   * on `(scan_id, lead_id)` decides a race. With `updatePendingLocale`, a
   * pending request takes the new locale (`resolve_legacy_report_request/3`).
   * Port of `request_report/3`.
   */
  const requestReport = (input: {
    readonly scanId: string;
    readonly leadId: string;
    readonly locale: string;
    readonly updatePendingLocale?: boolean | undefined;
    /** The site of a new request. An existing request keeps its site. Default: `isagentready`. */
    readonly site?: ReportRequestRow["site"] | undefined;
  }): Effect.Effect<ReportRequestRow, QueryError> =>
    Effect.gen(function* () {
      const id = yield* random.uuidV4();
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.batch("scanning.requestReport", [
        sql`INSERT INTO report_requests (id, scan_id, lead_id, locale, site, status, inserted_at, updated_at)
            VALUES (${id}, ${input.scanId}, ${input.leadId}, ${input.locale}, ${input.site ?? "isagentready"}, 'pending', ${now}, ${now})
            ON CONFLICT (scan_id, lead_id) DO NOTHING`,
        sql`UPDATE report_requests SET locale = ${input.locale}, updated_at = ${now}
            WHERE scan_id = ${input.scanId} AND lead_id = ${input.leadId} AND status = 'pending'
              AND ${input.updatePendingLocale === true ? 1 : 0} = 1 AND locale <> ${input.locale}`,
        sql`SELECT * FROM report_requests WHERE scan_id = ${input.scanId} AND lead_id = ${input.leadId}`,
      ]);
      return yield* db.decodeOne("scanning.requestReport", ReportRequestRow, results[2]);
    });

  /** Port of `get_report_request/1`. */
  const getReportRequest = (
    id: string,
  ): Effect.Effect<Option.Option<ReportRequestRow>, QueryError> =>
    db.first(
      "scanning.getReportRequest",
      ReportRequestRow,
      sql`SELECT * FROM report_requests WHERE id = ${id}`,
    );

  /** Port of `get_report_request_for_scan_and_lead/2`. */
  const getReportRequestForScanAndLead = (
    scanId: string,
    leadId: string,
  ): Effect.Effect<Option.Option<ReportRequestRow>, QueryError> =>
    db.first(
      "scanning.getReportRequestForScanAndLead",
      ReportRequestRow,
      sql`SELECT * FROM report_requests WHERE scan_id = ${scanId} AND lead_id = ${leadId}`,
    );

  /** The pending requests of a lead, oldest first. Port of `enqueue_pending_report_requests/1`. */
  const pendingReportRequests = (
    leadId: string,
  ): Effect.Effect<ReadonlyArray<ReportRequestRow>, QueryError> =>
    db.all(
      "scanning.pendingReportRequests",
      ReportRequestRow,
      sql`SELECT * FROM report_requests WHERE lead_id = ${leadId} AND status = 'pending'
          ORDER BY inserted_at, id`,
    );

  /**
   * Stores the report and completes its request in one batch. The unique
   * index makes a repeated step a no-op that returns the first report.
   * The e-mail step follows (`claimReportEmail`).
   * Port of `complete_report_request/2`. `None` means the request is unknown.
   */
  const completeReportRequest = (
    requestId: string,
    artifact: { readonly filePath: string; readonly fileSizeBytes: number | null },
  ): Effect.Effect<
    Option.Option<{ readonly request: ReportRequestRow; readonly report: ReportRow }>,
    QueryError
  > =>
    Effect.gen(function* () {
      const id = yield* random.uuidV4();
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.batch("scanning.completeReportRequest", [
        sql`INSERT INTO reports (id, scan_id, lead_id, file_path, file_size_bytes, download_count,
              inserted_at, updated_at)
            SELECT ${id}, scan_id, lead_id, ${artifact.filePath}, ${artifact.fileSizeBytes}, 0, ${now}, ${now}
            FROM report_requests WHERE id = ${requestId}
            ON CONFLICT (scan_id, lead_id) DO NOTHING`,
        sql`UPDATE report_requests SET status = 'completed', updated_at = ${now}
            WHERE id = ${requestId} AND status <> 'completed'`,
        sql`SELECT * FROM report_requests WHERE id = ${requestId}`,
        sql`SELECT r.* FROM reports AS r JOIN report_requests AS q
              ON q.scan_id = r.scan_id AND q.lead_id = r.lead_id
            WHERE q.id = ${requestId}`,
      ]);
      if (changed(results[2]) === 0) {
        return Option.none();
      }
      return Option.some({
        request: yield* db.decodeOne(
          "scanning.completeReportRequest",
          ReportRequestRow,
          results[2],
        ),
        report: yield* db.decodeOne("scanning.completeReportRequest", ReportRow, results[3]),
      });
    });

  /**
   * Reserve the report e-mail for an active lead. A caller without a delivery time wins once.
   * A workflow can replay its own reservation with the same provider idempotency key.
   * A later access request can reserve another delivery after the resend interval.
   */
  const claimReportEmail = (
    requestId: string,
    options: {
      readonly resendAfterMs?: number | undefined;
      readonly deliveryAt?: number | undefined;
    } = {},
  ): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const deliveryAt = options.deliveryAt ?? now;
      if (deliveryAt > now || deliveryAt < 0) return false;
      const rows = yield* db.run(
        "scanning.claimReportEmail",
        sql`UPDATE report_requests SET email_sent_at = ${deliveryAt}
            WHERE id = ${requestId} AND status = 'completed'
              AND EXISTS (SELECT 1 FROM leads WHERE id = report_requests.lead_id AND unsubscribed_at IS NULL)
              AND (email_sent_at IS NULL OR email_sent_at = ${options.deliveryAt ?? null}
                OR (${options.resendAfterMs ?? null} IS NOT NULL
                  AND email_sent_at <= ${deliveryAt - (options.resendAfterMs ?? 0)}))
            RETURNING id`,
      );
      return changed(rows) === 1;
    });

  /** Port of `get_report_for_download/1`. */
  const getReport = (id: string): Effect.Effect<Option.Option<ReportRow>, QueryError> =>
    db.first("scanning.getReport", ReportRow, sql`SELECT * FROM reports WHERE id = ${id}`);

  /** Port of `get_report_for_scan_and_lead/2`. */
  const getReportForScanAndLead = (
    scanId: string,
    leadId: string,
  ): Effect.Effect<Option.Option<ReportRow>, QueryError> =>
    db.first(
      "scanning.getReportForScanAndLead",
      ReportRow,
      sql`SELECT * FROM reports WHERE scan_id = ${scanId} AND lead_id = ${leadId}`,
    );

  /** Port of `increment_download_count/1`. */
  const incrementDownloadCount = (reportId: string): Effect.Effect<void, QueryError> =>
    Effect.asVoid(
      db.run(
        "scanning.incrementDownloadCount",
        sql`UPDATE reports SET download_count = download_count + 1 WHERE id = ${reportId}`,
      ),
    );

  return {
    findOrCreateWebsite,
    getWebsite,
    getWebsiteByDomain,
    existingWebsiteDomains,
    touchWebsite,
    updateWebsiteCategory,
    getScan,
    getScans,
    getScanDetail,
    activeOrRecentScan,
    activeOrRecentStartingScan,
    createScans,
    markRunning,
    isRunning,
    completeScan,
    failScan,
    cancelScan,
    queuePosition,
    staleScans,
    failStaleScan,
    claimRepair,
    dueRankingHeadlines,
    deferRankingHeadline,
    updateProjection,
    listA2aTasks,
    scansForLead,
    latestScansByWebsite,
    latestScanByDomain,
    latestScanHeadlineByDomain,
    latestCompletedScanIdByDomain,
    latestSiteResult,
    scanForDomain,
    publicScanHistory,
    latestScanForWebsite,
    bulkScanProgress,
    sitemapDomains,
    attachLead,
    requestReport,
    getReportRequest,
    getReportRequestForScanAndLead,
    pendingReportRequests,
    completeReportRequest,
    claimReportEmail,
    getReport,
    getReportForScanAndLead,
    incrementDownloadCount,
  } as const;
});

/** Websites, scans and reports. Port of the data functions of `Isagentready.Scanning`. */
export class Scanning extends Context.Service<Scanning, Effect.Success<typeof make>>()(
  "@isagentready/db/Scanning",
) {
  static readonly layer: Layer.Layer<Scanning, never, DatabaseServices> = Layer.effect(
    Scanning,
    make,
  );
}
