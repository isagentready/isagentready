import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { BatchError, QueryError } from "./Errors.ts";
import { PageScanRow, PageTargetRow } from "./Rows.ts";
import { SCAN_COOLDOWN_MS, STALE_SCAN_TIMEOUT_MS } from "./Scanning.ts";
import { changed, makeDatabase, type DatabaseServices } from "./Sql.ts";

/**
 * The cooldown of a page target after a completed page scan. It has the value
 * of the site cooldown, but its key is the target, not the website.
 */
export const PAGE_SCAN_COOLDOWN_MS = SCAN_COOLDOWN_MS;

const REPLACED_MESSAGE = "Scan had no executable background job and was replaced.";
const STALE_MESSAGE = "Scan was stuck, timed out, and its background job was cancelled. Try again.";

const HISTORY_DEFAULT_LIMIT = 20;
const HISTORY_MAX_LIMIT = 100;

/** A page, in the form of the unique key of `page_targets`. */
export interface Page {
  readonly domain: string;
  /** `https://` or `http://` plus the domain. */
  readonly origin: string;
  /** The normalized path. */
  readonly path: string;
}

/**
 * How a new page scan may start.
 *
 * - `new`: the target of the page has no active page scan and no page scan
 *   completed inside the cooldown. The batch creates a missing target, so a
 *   failed batch leaves no target.
 * - `replace`: fail the orphan active page scan first, then start. `orphan`
 *   is the row that the caller read. The plan fails when the orphan changed
 *   after the read, for example when its workflow marked it running.
 */
export type PageScanPlan = {
  /**
   * The id of the new page scan. Default: a random UUID. A caller that reads
   * the page scan after a lost answer gives it.
   */
  readonly id?: string | undefined;
} & (
  | { readonly kind: "new"; readonly page: Page }
  | {
      readonly kind: "replace";
      readonly targetId: string;
      readonly orphan: Pick<PageScanRow, "id" | "status" | "updated_at">;
    }
);

/**
 * The result of a completed page scan. Only a scored page scan has a page
 * score. The schema rejects a score with another outcome.
 */
export type PageScanResult =
  | { readonly outcome: "scored"; readonly pageScore: number }
  | { readonly outcome: "not_measurable" | "incomplete"; readonly pageScore: null };

/** The input of `completeScan`. The workflow stores the document in R2 first. */
export interface PageScanCompletion {
  readonly scanId: string;
  readonly result: PageScanResult;
  readonly documentSha256: Uint8Array;
  /**
   * The completion time of the stored document. D1 then keeps the same
   * `completed_at` and `scan_duration_ms` as the document. Default: now.
   */
  readonly completedAt?: number | undefined;
}

/** A page scan with its target. */
export interface PageScanDetail {
  readonly scan: PageScanRow;
  readonly target: PageTargetRow;
}

const active = "status IN ('pending', 'running')";

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const random = yield* SecureRandom.SecureRandom;
  const { sql } = db;
  const isActive = sql.literal(active);

  // ── Targets ────────────────────────────────────────────────────────────

  const insertTarget = (id: string, page: Page, now: number) =>
    sql`INSERT INTO page_targets (id, domain, origin, path, inserted_at)
        VALUES (${id}, ${page.domain}, ${page.origin}, ${page.path}, ${now})
        ON CONFLICT DO NOTHING`;

  /**
   * Finds the target of an origin and a path, or creates it. The caller gives
   * the domain and the origin of the website rule (`https://` or `http://`
   * plus the domain) and the normalized path. The unique index on
   * `(origin, path)` decides a race, so two requests for one page get one row.
   * A target creates no `websites` row.
   */
  const findOrCreateTarget = (page: Page): Effect.Effect<PageTargetRow, QueryError> =>
    Effect.gen(function* () {
      const id = yield* random.uuidV4();
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.batch("pageScanning.findOrCreateTarget", [
        insertTarget(id, page, now),
        sql`SELECT * FROM page_targets WHERE origin = ${page.origin} AND path = ${page.path}`,
      ]);
      return yield* db.decodeOne("pageScanning.findOrCreateTarget", PageTargetRow, results[1]);
    });

  /** A target by id. */
  const getTarget = (targetId: string): Effect.Effect<Option.Option<PageTargetRow>, QueryError> =>
    db.first(
      "pageScanning.getTarget",
      PageTargetRow,
      sql`SELECT * FROM page_targets WHERE id = ${targetId}`,
    );

  /**
   * The targets of a domain and a normalized path: at most one for `https://`
   * and one for `http://`. The newest scanned target comes first, then the
   * `https://` target. The caller normalizes the domain and the path.
   */
  const targetsByDomain = (
    domain: string,
    path: string,
  ): Effect.Effect<ReadonlyArray<PageTargetRow>, QueryError> =>
    db.all(
      "pageScanning.targetsByDomain",
      PageTargetRow,
      sql`SELECT * FROM page_targets
          WHERE origin IN (${`https://${domain}`}, ${`http://${domain}`}) AND path = ${path}
          ORDER BY coalesce(last_scanned_at, 0) DESC, origin DESC`,
    );

  // ── Page scan state ────────────────────────────────────────────────────

  /** A page scan by id. */
  const getScan = (scanId: string): Effect.Effect<Option.Option<PageScanRow>, QueryError> =>
    db.first(
      "pageScanning.getScan",
      PageScanRow,
      sql`SELECT * FROM page_scans WHERE id = ${scanId}`,
    );

  /** The page scan with its target. */
  const getScanDetail = (
    scanId: string,
  ): Effect.Effect<Option.Option<PageScanDetail>, QueryError> =>
    Effect.gen(function* () {
      const results = yield* db.batch("pageScanning.getScanDetail", [
        sql`SELECT * FROM page_scans WHERE id = ${scanId}`,
        sql`SELECT t.* FROM page_targets AS t JOIN page_scans AS s ON s.target_id = t.id
            WHERE s.id = ${scanId}`,
      ]);
      if (changed(results[0]) === 0) {
        return Option.none();
      }
      return Option.some({
        scan: yield* db.decodeOne("pageScanning.getScanDetail", PageScanRow, results[0]),
        target: yield* db.decodeOne("pageScanning.getScanDetail", PageTargetRow, results[1]),
      });
    });

  // The active and the recent page scans of a target are two separate
  // conditions. Each one reads a partial index in a bounded range: an active
  // index, and the completed index from `cooldownStart` on. With one condition
  // with OR, the planner can choose `page_scans_target_inserted_at_index`
  // and read the full history of the target.
  type Fragment = ReturnType<typeof sql.literal>;
  const activeOf = (targetId: string | Fragment) =>
    sql`SELECT * FROM page_scans WHERE target_id = ${targetId} AND ${isActive}`;
  const recentOf = (targetId: string | Fragment, cooldownStart: number) =>
    sql`SELECT * FROM page_scans WHERE target_id = ${targetId} AND status = 'completed'
      AND completed_at > ${cooldownStart}`;

  /**
   * The active page scan of a target, or else the newest page scan completed
   * inside the cooldown. Two single reads: a target has at most one active
   * page scan, and the recent read takes the newest completion from the
   * completed index.
   */
  const activeOrRecentScan = (
    targetId: string,
    cooldownMs: number = PAGE_SCAN_COOLDOWN_MS,
  ): Effect.Effect<Option.Option<PageScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const active = yield* db.first(
        "pageScanning.activeOrRecentScan",
        PageScanRow,
        sql`${activeOf(targetId)} LIMIT 1`,
      );
      if (Option.isSome(active)) {
        return active;
      }
      return yield* db.first(
        "pageScanning.activeOrRecentScan",
        PageScanRow,
        sql`${recentOf(targetId, now - cooldownMs)} ORDER BY completed_at DESC, id DESC LIMIT 1`,
      );
    });

  /** The target id of a plan, inside the batch that can create the target. */
  const targetIdOf = (plan: PageScanPlan) =>
    plan.kind === "replace"
      ? sql`${plan.targetId}`
      : sql`(SELECT id FROM page_targets WHERE origin = ${plan.page.origin} AND path = ${plan.page.path})`;

  /** The guard of a planned page scan insert. */
  const planGuard = (plan: PageScanPlan, cooldownStart: number) => {
    switch (plan.kind) {
      case "new":
        return sql`NOT EXISTS (${activeOf(targetIdOf(plan))})
          AND NOT EXISTS (${recentOf(targetIdOf(plan), cooldownStart)})`;
      case "replace":
        return sql`NOT EXISTS (${activeOf(plan.targetId)})`;
    }
  };

  /**
   * Creates one pending page scan per plan in one batch. Each insert checks
   * its plan inside the batch, and a batch assertion follows it. A plan that
   * lost a race fails the whole batch with `BatchConflict`: read again, plan
   * again. The caller reserves the quota before this call and starts one
   * Workflow per page scan id after it.
   *
   * D1 can commit the batch and still report a `DatabaseError`. A caller that
   * must know the result gives each plan an `id` and reads the page scan with
   * `getScanDetail`.
   */
  const createScans = (
    plans: ReadonlyArray<PageScanPlan>,
    options: {
      readonly methodologyVersion: string;
      readonly cooldownMs?: number | undefined;
    },
  ): Effect.Effect<ReadonlyArray<PageScanDetail>, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const cooldownStart = now - (options.cooldownMs ?? PAGE_SCAN_COOLDOWN_MS);
      const ids = yield* Effect.forEach(plans, (plan) =>
        plan.id === undefined ? random.uuidV4() : Effect.succeed(plan.id),
      );
      const targetIds = yield* Effect.forEach(plans, () => random.uuidV4());
      const statements = Arr.flatMap(
        Arr.zip(plans, Arr.zip(ids, targetIds)),
        ([plan, [id, targetId]]) => [
          ...(plan.kind === "replace"
            ? [
                sql`UPDATE page_scans SET status = 'failed', completed_at = ${now}, updated_at = ${now},
                    error_message = ${REPLACED_MESSAGE}
                  WHERE id = ${plan.orphan.id} AND target_id = ${plan.targetId} AND ${isActive}
                    AND status = ${plan.orphan.status} AND updated_at = ${plan.orphan.updated_at}`,
                db.assertChanged,
              ]
            : [insertTarget(targetId, plan.page, now)]),
          sql`INSERT INTO page_scans (id, target_id, status, methodology_version, inserted_at, updated_at)
            SELECT ${id}, ${targetIdOf(plan)}, 'pending', ${options.methodologyVersion}, ${now}, ${now}
            WHERE ${planGuard(plan, cooldownStart)}`,
          db.assertChanged,
        ],
      );
      const list = yield* db.json(ids);
      const results = yield* db.checkedBatch("pageScanning.createScans", [
        ...statements,
        sql`SELECT * FROM page_scans WHERE id IN (SELECT value FROM json_each(${list}))`,
        sql`SELECT * FROM page_targets WHERE id IN (SELECT target_id FROM page_scans
            WHERE id IN (SELECT value FROM json_each(${list})))`,
      ]);
      const scans = yield* db.decodeAll("pageScanning.createScans", PageScanRow, results.at(-2));
      const targets = yield* db.decodeAll(
        "pageScanning.createScans",
        PageTargetRow,
        results.at(-1),
      );
      return Arr.flatMap(ids, (id) =>
        Arr.flatMap(scans, (scan) =>
          scan.id === id
            ? Arr.map(
                Arr.filter(targets, (target) => target.id === scan.target_id),
                (target) => ({ scan, target }),
              )
            : [],
        ),
      );
    });

  /** Marks an active page scan as running. `None` means the page scan is not startable. */
  const markRunning = (scanId: string): Effect.Effect<Option.Option<PageScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "pageScanning.markRunning",
        PageScanRow,
        sql`UPDATE page_scans SET status = 'running', started_at = ${now}, updated_at = ${now}
            WHERE id = ${scanId} AND ${isActive} RETURNING *`,
      );
    });

  /** Whether the page scan is running. */
  const isRunning = (scanId: string): Effect.Effect<boolean, QueryError> =>
    Effect.map(
      db.run(
        "pageScanning.isRunning",
        sql`SELECT 1 FROM page_scans WHERE id = ${scanId} AND status = 'running'`,
      ),
      Arr.isReadonlyArrayNonEmpty,
    );

  /**
   * Completes an active page scan in one batch: the time of the target, then
   * the page scan row with its outcome, its page score and the document
   * checksum. Both statements check that the page scan is still active.
   * `None` means the page scan was not completable, and nothing changed.
   */
  const completeScan = (
    completion: PageScanCompletion,
  ): Effect.Effect<Option.Option<PageScanRow>, QueryError> =>
    Effect.gen(function* () {
      const updatedAt = yield* Clock.currentTimeMillis;
      const now = completion.completedAt ?? updatedAt;
      const { scanId, result } = completion;
      const results = yield* db.batch("pageScanning.completeScan", [
        sql`UPDATE page_targets SET last_scanned_at = max(coalesce(last_scanned_at, 0), ${now})
            WHERE id = (SELECT target_id FROM page_scans WHERE id = ${scanId} AND ${isActive})`,
        sql`UPDATE page_scans SET status = 'completed', completed_at = ${now}, updated_at = ${updatedAt},
              scan_duration_ms = CASE WHEN started_at IS NULL THEN NULL ELSE ${now} - started_at END,
              outcome = ${result.outcome}, page_score = ${result.pageScore},
              document_sha256 = ${completion.documentSha256}
            WHERE id = ${scanId} AND ${isActive} RETURNING *`,
      ]);
      return Arr.head(yield* db.decodeAll("pageScanning.completeScan", PageScanRow, results[1]));
    });

  /** A status change from an active page scan. `None` means the page scan was not active. */
  const finishActive = (
    operation: string,
    scanId: string,
    status: "failed" | "canceled",
    errorMessage: string | null,
  ): Effect.Effect<Option.Option<PageScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        operation,
        PageScanRow,
        sql`UPDATE page_scans SET status = ${status}, completed_at = ${now}, updated_at = ${now},
              error_message = coalesce(${errorMessage}, error_message),
              scan_duration_ms = CASE WHEN ${status} = 'failed' AND started_at IS NOT NULL
                THEN ${now} - started_at ELSE scan_duration_ms END
            WHERE id = ${scanId} AND ${isActive} RETURNING *`,
      );
    });

  /** Fails an active page scan. `None` means the page scan was not active. */
  const failScan = (
    scanId: string,
    errorMessage: string,
  ): Effect.Effect<Option.Option<PageScanRow>, QueryError> =>
    finishActive("pageScanning.failScan", scanId, "failed", errorMessage);

  /**
   * Cancels an active page scan. The caller then terminates the Workflow
   * instance with id = page scan id. `None` means the page scan was not active.
   */
  const cancelScan = (scanId: string): Effect.Effect<Option.Option<PageScanRow>, QueryError> =>
    finishActive("pageScanning.cancelScan", scanId, "canceled", null);

  // The status condition first lets the planner use the partial index
  // `page_scans_active_index`, so a sweep does not read the finished page scans.
  const staleCondition = (cutoff: number) =>
    sql`${isActive} AND ((status = 'pending' AND inserted_at < ${cutoff})
      OR (status = 'running' AND coalesce(started_at, updated_at) < ${cutoff}))`;

  /**
   * The candidates of the stale page scan cleanup, in the order `updated_at,
   * id`. The caller checks the Workflow status of each candidate.
   */
  const staleScans = (
    options: {
      readonly timeoutMs?: number | undefined;
      readonly limit?: number | undefined;
      /** Only rows after this one in the order `updated_at, id`: the next page. */
      readonly after?: { readonly updatedAt: number; readonly id: string } | undefined;
    } = {},
  ): Effect.Effect<ReadonlyArray<PageScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const cutoff = now - (options.timeoutMs ?? STALE_SCAN_TIMEOUT_MS);
      const after =
        options.after === undefined
          ? sql`1 = 1`
          : sql`(updated_at > ${options.after.updatedAt}
              OR (updated_at = ${options.after.updatedAt} AND id > ${options.after.id}))`;
      return yield* db.all(
        "pageScanning.staleScans",
        PageScanRow,
        sql`SELECT * FROM page_scans WHERE ${staleCondition(cutoff)} AND ${after}
            ORDER BY updated_at, id LIMIT ${options.limit ?? 100}`,
      );
    });

  /**
   * Fails one stale page scan when it is still stale. `scan` is the row that
   * the caller read. `None` means the page scan changed after the read.
   */
  const failStaleScan = (
    scan: Pick<PageScanRow, "id" | "status" | "updated_at">,
    timeoutMs: number = STALE_SCAN_TIMEOUT_MS,
  ): Effect.Effect<Option.Option<PageScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "pageScanning.failStaleScan",
        PageScanRow,
        sql`UPDATE page_scans SET status = 'failed', error_message = ${STALE_MESSAGE},
              completed_at = ${now}, updated_at = ${now}
            WHERE id = ${scan.id} AND ${staleCondition(now - timeoutMs)}
              AND status = ${scan.status} AND updated_at = ${scan.updated_at} RETURNING *`,
      );
    });

  /**
   * Claims a pending page scan before the sweep starts its lost workflow. The
   * new `updated_at` rejects a `replace` plan and a stale failure of an
   * earlier read, and it starts a new grace time for the workflow. `None`
   * means the page scan changed after the read: do not start its workflow.
   */
  const claimRepair = (
    scan: Pick<PageScanRow, "id" | "updated_at">,
  ): Effect.Effect<Option.Option<PageScanRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "pageScanning.claimRepair",
        PageScanRow,
        sql`UPDATE page_scans SET updated_at = max(${now}, updated_at + 1)
            WHERE id = ${scan.id} AND status = 'pending' AND updated_at = ${scan.updated_at}
            RETURNING *`,
      );
    });

  // ── Reads ──────────────────────────────────────────────────────────────

  /**
   * The completed page scans of a target, newest first. The first entry is
   * the newest result of the target. Default: 20 entries, at most 100.
   */
  const history = (
    targetId: string,
    limit?: number,
  ): Effect.Effect<ReadonlyArray<PageScanRow>, QueryError> =>
    db.all(
      "pageScanning.history",
      PageScanRow,
      sql`SELECT * FROM page_scans WHERE target_id = ${targetId} AND status = 'completed'
          ORDER BY completed_at DESC, id DESC
          LIMIT ${limit !== undefined && limit > 0 ? Math.min(limit, HISTORY_MAX_LIMIT) : HISTORY_DEFAULT_LIMIT}`,
    );

  return {
    findOrCreateTarget,
    getTarget,
    targetsByDomain,
    getScan,
    getScanDetail,
    activeOrRecentScan,
    createScans,
    markRunning,
    isRunning,
    completeScan,
    failScan,
    cancelScan,
    staleScans,
    failStaleScan,
    claimRepair,
    history,
  } as const;
});

/**
 * Page targets and page scans. A page scan is a separate scan stream: no
 * function here reads or writes `scans` or `websites`, so a page scan cannot
 * change a site result.
 */
export class PageScanning extends Context.Service<PageScanning, Effect.Success<typeof make>>()(
  "@isagentready/db/PageScanning",
) {
  static readonly layer: Layer.Layer<PageScanning, never, DatabaseServices> = Layer.effect(
    PageScanning,
    make,
  );
}
