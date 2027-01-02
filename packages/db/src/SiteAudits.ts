import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { BatchError, QueryError } from "./Errors.ts";
import {
  SiteAuditOrderRow,
  SiteAuditPageRow,
  SiteAuditRescueRow,
  SiteAuditRunRow,
  SiteAuditUrlRow,
} from "./Rows.ts";
import { changed, makeDatabase, type DatabaseServices } from "./Sql.ts";

/** The recheck window after the first completed run. Port of `@recheck_seconds`. */
export const RECHECK_MS = 14 * 86_400_000;

/** The attempt limit of a run. Port of `@max_attempts`. */
export const MAX_ATTEMPTS = 3;

/** The most failed runs that one pass of the rescue looks at. */
export const MAX_FAILED_RUNS = 20;

/** A verified Stripe event, reduced to what the database needs. */
export type PaymentEvent =
  | {
      readonly kind: "paid";
      readonly eventId: string;
      readonly checkoutId: string;
      readonly paymentIntentId: string;
    }
  | { readonly kind: "expired"; readonly eventId: string; readonly checkoutId: string }
  | { readonly kind: "refunded"; readonly eventId: string; readonly paymentIntentId: string }
  | { readonly kind: "ignored"; readonly eventId: string };

/** The effect of an event. A repeated event id changes nothing. */
export interface EventResult {
  readonly duplicate: boolean;
  readonly order: Option.Option<SiteAuditOrderRow>;
  readonly run: Option.Option<SiteAuditRunRow>;
}

/** A run and the discovered URLs of its current generation. */
export interface CrawlRecord {
  readonly run: SiteAuditRunRow;
  readonly urls: ReadonlyArray<string>;
}

const CrawlUrlRow = SiteAuditUrlRow.mapFields((fields) => ({ url: fields.url }));
const CrawlPageRow = SiteAuditPageRow.mapFields((fields) => ({ page: fields.page }));

/** An order with its runs. */
export interface OrderWithRuns {
  readonly order: SiteAuditOrderRow;
  readonly runs: ReadonlyArray<SiteAuditRunRow>;
}

/** Why a recheck is refused. Port of the conditions of `request_recheck/2`. */
export const recheckRefusal = (
  { order, runs }: OrderWithRuns,
  now: number,
): Option.Option<"not_paid" | "initial_not_completed" | "recheck_expired" | "recheck_used"> => {
  if (order.status !== "paid") return Option.some("not_paid");
  if (order.recheck_deadline === null) return Option.some("initial_not_completed");
  if (order.recheck_deadline < now) return Option.some("recheck_expired");
  if (Arr.some(runs, (run) => run.sequence === 2)) return Option.some("recheck_used");
  return Option.none();
};

/** Why a retry is refused. Port of the conditions of `retry_run/2`. */
export const retryRefusal = ({
  order,
  runs,
}: OrderWithRuns): Option.Option<"not_paid" | "not_retryable" | "retry_limit"> => {
  const last = Arr.last(runs);
  if (order.status !== "paid") return Option.some("not_paid");
  if (Option.isNone(last) || last.value.status !== "failed") return Option.some("not_retryable");
  if (last.value.attempts >= MAX_ATTEMPTS) return Option.some("retry_limit");
  return Option.none();
};

/**
 * The attempt that works on a run. A rescue starts the next attempt in the same
 * generation, so a write checks both numbers: a late write of an earlier
 * attempt then changes nothing.
 */
export interface RunClaim {
  readonly generation: number;
  /** The number that the claim gave to the run (`attempts`). */
  readonly attempt: number;
}

/** Why a claim is refused. Port of the conditions of `claim_execution/3`. */
export const claimRefusal = (
  run: SiteAuditRunRow,
  order: SiteAuditOrderRow,
  jobAttempt: number,
  generation: number,
): Option.Option<
  | "stale_generation"
  | "not_paid"
  | "already_completed"
  | "already_failed"
  | "already_running"
  | "attempt_replaced"
  | "retry_limit"
> => {
  if (run.generation !== generation) return Option.some("stale_generation");
  if (order.status !== "paid") return Option.some("not_paid");
  if (run.status === "completed") return Option.some("already_completed");
  if (run.status === "failed") return Option.some("already_failed");
  if (run.status === "running" && jobAttempt === 1) return Option.some("already_running");
  if (run.attempts >= jobAttempt) return Option.some("attempt_replaced");
  if (run.attempts >= MAX_ATTEMPTS) return Option.some("retry_limit");
  return Option.none();
};

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const random = yield* SecureRandom.SecureRandom;
  const { sql } = db;

  const runsOf = (orderId: string) =>
    sql`SELECT * FROM site_audit_runs WHERE order_id = ${orderId} ORDER BY sequence`;

  /** Port of the order insert of `create_checkout/3`. */
  const createOrder = (input: {
    readonly url: string;
    readonly ownerHash: string;
    readonly plan: string;
    readonly amountCents: number;
    readonly currency: string;
    readonly maxPages: number;
  }): Effect.Effect<SiteAuditOrderRow, QueryError> =>
    Effect.gen(function* () {
      const id = yield* random.uuidV4();
      const now = yield* Clock.currentTimeMillis;
      const rows = yield* db.run(
        "siteAudits.createOrder",
        sql`INSERT INTO site_audit_orders (id, url, owner_hash, plan, amount_cents, currency, max_pages,
              status, inserted_at, updated_at)
            VALUES (${id}, ${input.url}, ${input.ownerHash}, ${input.plan}, ${input.amountCents},
              ${input.currency}, ${input.maxPages}, 'pending', ${now}, ${now})
            RETURNING *`,
      );
      return yield* db.decodeOne("siteAudits.createOrder", SiteAuditOrderRow, rows);
    });

  /** Stores the Stripe checkout of a pending order once. Port of the update of `create_checkout/3`. */
  const attachCheckout = (
    orderId: string,
    checkoutId: string,
    checkoutUrl: string,
  ): Effect.Effect<Option.Option<SiteAuditOrderRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "siteAudits.attachCheckout",
        SiteAuditOrderRow,
        sql`UPDATE site_audit_orders SET checkout_id = ${checkoutId}, checkout_url = ${checkoutUrl},
              updated_at = ${now}
            WHERE id = ${orderId} AND status = 'pending' AND checkout_id IS NULL RETURNING *`,
      );
    });

  /** The order of an owner with its runs. Port of `get_order/2` after the token check. */
  const getOwnedOrder = (
    orderId: string,
    ownerHash: string,
  ): Effect.Effect<Option.Option<OrderWithRuns>, QueryError> =>
    Effect.gen(function* () {
      const results = yield* db.batch("siteAudits.getOwnedOrder", [
        sql`SELECT * FROM site_audit_orders WHERE id = ${orderId} AND owner_hash = ${ownerHash}`,
        sql`SELECT r.* FROM site_audit_runs AS r JOIN site_audit_orders AS o ON o.id = r.order_id
            WHERE o.id = ${orderId} AND o.owner_hash = ${ownerHash} ORDER BY r.sequence`,
      ]);
      if (changed(results[0]) === 0) {
        return Option.none();
      }
      return Option.some({
        order: yield* db.decodeOne("siteAudits.getOwnedOrder", SiteAuditOrderRow, results[0]),
        runs: yield* db.decodeAll("siteAudits.getOwnedOrder", SiteAuditRunRow, results[1]),
      });
    });

  /** The order of a Stripe checkout session. Port of `session_order/1` without the lock. */
  const getOrderByCheckout = (
    checkoutId: string,
  ): Effect.Effect<Option.Option<SiteAuditOrderRow>, QueryError> =>
    db.first(
      "siteAudits.getOrderByCheckout",
      SiteAuditOrderRow,
      sql`SELECT * FROM site_audit_orders WHERE checkout_id = ${checkoutId}`,
    );

  const eventStatements = (event: PaymentEvent, now: number, runId: string) => {
    switch (event.kind) {
      case "paid":
        return [
          sql`UPDATE site_audit_orders SET
                status = CASE WHEN EXISTS (SELECT 1 FROM site_audit_events
                  WHERE id = ${`refunded-payment:${event.paymentIntentId}`}) THEN 'refunded' ELSE 'paid' END,
                paid_at = ${now}, payment_intent_id = ${event.paymentIntentId}, updated_at = ${now}
              WHERE checkout_id = ${event.checkoutId} AND status = 'pending'`,
          sql`INSERT INTO site_audit_runs (id, order_id, sequence, inserted_at, updated_at)
              SELECT ${runId}, id, 1, ${now}, ${now} FROM site_audit_orders
              WHERE checkout_id = ${event.checkoutId} AND status = 'paid' AND changes() = 1`,
          sql`SELECT * FROM site_audit_orders WHERE checkout_id = ${event.checkoutId}`,
        ];
      case "expired":
        return [
          sql`UPDATE site_audit_orders SET status = 'expired', updated_at = ${now}
              WHERE checkout_id = ${event.checkoutId} AND status = 'pending'`,
          sql`SELECT * FROM site_audit_orders WHERE checkout_id = ${event.checkoutId}`,
        ];
      case "refunded":
        return [
          sql`INSERT INTO site_audit_events (id, inserted_at)
              VALUES (${`refunded-payment:${event.paymentIntentId}`}, ${now}) ON CONFLICT DO NOTHING`,
          sql`UPDATE site_audit_orders SET status = 'refunded', updated_at = ${now}
              WHERE payment_intent_id = ${event.paymentIntentId}`,
          sql`SELECT * FROM site_audit_orders WHERE payment_intent_id = ${event.paymentIntentId}`,
        ];
      case "ignored":
        return [];
    }
  };

  /**
   * Applies a verified payment event in one batch. The event id insert and
   * its assertion come first, so a repeated event changes nothing. The caller
   * checks `payment_matches?/2` against the order before a `paid` event: the
   * amount and the currency of an order never change.
   * Port of `handle_webhook/2` and `apply_event/1`.
   */
  const applyEvent = (event: PaymentEvent): Effect.Effect<EventResult, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const runId = yield* random.uuidV4();
      const result = yield* db
        .checkedBatch("siteAudits.applyEvent", [
          sql`INSERT INTO site_audit_events (id, inserted_at) VALUES (${event.eventId}, ${now})
              ON CONFLICT DO NOTHING`,
          db.assertChanged,
          ...eventStatements(event, now, runId),
          sql`SELECT * FROM site_audit_runs WHERE id = ${runId}`,
        ])
        .pipe(
          Effect.asSome,
          Effect.catchTag("@isagentready/db/BatchConflict", () => Effect.succeedNone),
        );
      if (Option.isNone(result)) {
        return { duplicate: true, order: Option.none(), run: Option.none() };
      }
      const results = result.value;
      const orderRows = event.kind === "ignored" ? [] : results[results.length - 2];
      return {
        duplicate: false,
        order: Arr.head(yield* db.decodeAll("siteAudits.applyEvent", SiteAuditOrderRow, orderRows)),
        run: Arr.head(
          yield* db.decodeAll(
            "siteAudits.applyEvent",
            SiteAuditRunRow,
            Arr.last(results).pipe(Option.getOrUndefined),
          ),
        ),
      };
    });

  /**
   * Creates the recheck run of an owned, paid order inside its window, once.
   * `BatchConflict` means a condition failed: read the order and call
   * `recheckRefusal`. Port of `request_recheck/2`.
   */
  const requestRecheck = (
    orderId: string,
    ownerHash: string,
  ): Effect.Effect<SiteAuditRunRow, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const runId = yield* random.uuidV4();
      const results = yield* db.checkedBatch("siteAudits.requestRecheck", [
        sql`UPDATE site_audit_orders SET updated_at = ${now}
            WHERE id = ${orderId} AND owner_hash = ${ownerHash} AND status = 'paid'
              AND recheck_deadline IS NOT NULL AND recheck_deadline >= ${now}
              AND NOT EXISTS (SELECT 1 FROM site_audit_runs WHERE order_id = ${orderId} AND sequence = 2)`,
        db.assertChanged,
        sql`INSERT INTO site_audit_runs (id, order_id, sequence, inserted_at, updated_at)
            VALUES (${runId}, ${orderId}, 2, ${now}, ${now}) RETURNING *`,
      ]);
      return yield* db.decodeOne("siteAudits.requestRecheck", SiteAuditRunRow, results[2]);
    });

  /**
   * Queues the last failed run of an owned, paid order again, under the
   * attempt limit. `None` means a condition failed: read the order and call
   * `retryRefusal`. Port of `retry_run/2`.
   */
  const retryRun = (
    orderId: string,
    ownerHash: string,
  ): Effect.Effect<Option.Option<SiteAuditRunRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "siteAudits.retryRun",
        SiteAuditRunRow,
        sql`UPDATE site_audit_runs SET status = 'queued', error = NULL, generation = attempts,
              crawl_state = NULL, crawl_position = 0, updated_at = ${now}
            WHERE id = (SELECT id FROM site_audit_runs WHERE order_id = ${orderId}
                ORDER BY sequence DESC LIMIT 1)
              AND status = 'failed' AND attempts < ${MAX_ATTEMPTS}
              AND EXISTS (SELECT 1 FROM site_audit_orders WHERE id = ${orderId}
                AND owner_hash = ${ownerHash} AND status = 'paid')
            RETURNING *`,
      );
    });

  /** The condition of an attempt that no instance claimed yet, and that can start. */
  const unclaimed = (runId: string, jobAttempt: number, generation: number) =>
    sql`id = ${runId} AND generation = ${generation}
              AND (status = 'queued' OR (status = 'running' AND ${jobAttempt} > 1))
              AND attempts = ${jobAttempt - 1} AND attempts < ${MAX_ATTEMPTS}
              AND EXISTS (SELECT 1 FROM site_audit_orders
                WHERE id = site_audit_runs.order_id AND status = 'paid')`;

  /**
   * Starts one attempt of a run in one statement: the generation, the order
   * status, the run status, the attempt number and the attempt limit. The
   * number after the claim is `jobAttempt`. `None` means refused: read
   * the run and the order and call `claimRefusal`. Port of `claim_execution/3`.
   */
  const claimRun = (
    runId: string,
    jobAttempt: number,
    generation: number,
  ): Effect.Effect<Option.Option<SiteAuditRunRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "siteAudits.claimRun",
        SiteAuditRunRow,
        sql`UPDATE site_audit_runs SET status = 'running', started_at = ${now},
              attempts = attempts + 1, updated_at = ${now}
            WHERE ${unclaimed(runId, jobAttempt, generation)}
            RETURNING *`,
      );
    });

  /**
   * Counts an attempt that got no slot, and fails the run, in one statement.
   * `None` means that the attempt cannot start: an instance already claimed
   * it, the run ended, or the order is not paid. The run then stays as it is.
   */
  const failUnclaimed = (
    runId: string,
    { generation, attempt }: RunClaim,
    error: string,
  ): Effect.Effect<Option.Option<SiteAuditRunRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      return yield* db.first(
        "siteAudits.failUnclaimed",
        SiteAuditRunRow,
        sql`UPDATE site_audit_runs SET status = 'failed', error = ${error}, report_sha256 = NULL,
              attempts = attempts + 1, started_at = ${now}, completed_at = ${now},
              updated_at = ${now}
            WHERE ${unclaimed(runId, attempt, generation)}
            RETURNING *`,
      );
    });

  /** A run and its order, to explain a refused claim. */
  const getRunWithOrder = (
    runId: string,
  ): Effect.Effect<
    Option.Option<{ readonly run: SiteAuditRunRow; readonly order: SiteAuditOrderRow }>,
    QueryError
  > =>
    Effect.gen(function* () {
      const results = yield* db.batch("siteAudits.getRunWithOrder", [
        sql`SELECT * FROM site_audit_runs WHERE id = ${runId}`,
        sql`SELECT o.* FROM site_audit_orders AS o JOIN site_audit_runs AS r ON r.order_id = o.id
            WHERE r.id = ${runId}`,
      ]);
      if (changed(results[0]) === 0) {
        return Option.none();
      }
      return Option.some({
        run: yield* db.decodeOne("siteAudits.getRunWithOrder", SiteAuditRunRow, results[0]),
        order: yield* db.decodeOne("siteAudits.getRunWithOrder", SiteAuditOrderRow, results[1]),
      });
    });

  /** Port of `update_progress/2`. `None` means the run is not running or the claim is stale. */
  const updateProgress = (
    runId: string,
    progress: unknown,
    claim?: RunClaim,
  ): Effect.Effect<Option.Option<SiteAuditRunRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const text = yield* db.json(progress);
      return yield* db.first(
        "siteAudits.updateProgress",
        SiteAuditRunRow,
        sql`UPDATE site_audit_runs SET progress = ${text}, updated_at = ${now}
            WHERE id = ${runId} AND status = 'running' AND ${claimedBy(claim)} RETURNING *`,
      );
    });

  const claimedBy = (claim: RunClaim | undefined) =>
    claim === undefined
      ? sql`1 = 1`
      : sql`generation = ${claim.generation} AND attempts = ${claim.attempt}`;

  const crawlAt = (position: number | undefined) =>
    position === undefined ? sql`1 = 1` : sql`crawl_position = ${position}`;

  /** Opens the recheck window of the order when its first run is completed. An open window stays. */
  const openRecheck = (runId: string, now: number) =>
    sql`UPDATE site_audit_orders SET recheck_deadline = ${now + RECHECK_MS}, updated_at = ${now}
            WHERE id = (SELECT order_id FROM site_audit_runs WHERE id = ${runId}
                AND sequence = 1 AND status = 'completed')
              AND recheck_deadline IS NULL`;

  /**
   * Finishes a running run. The Workflow writes the report to R2 first. A
   * completed first run opens the recheck window once. A stale claim or a run
   * that is not running fails with `BatchConflict`. With a `position`, a run
   * whose crawl is at another position fails in the same way.
   * Port of `finish_run/3`, `complete_run/2` and `fail_run/3`.
   */
  const finishRun = (
    runId: string,
    outcome:
      | { readonly status: "completed"; readonly reportSha256: Uint8Array }
      | {
          readonly status: "failed";
          readonly error: string;
          readonly reportSha256: Uint8Array | null;
        },
    claim?: RunClaim,
    position?: number,
  ): Effect.Effect<SiteAuditRunRow, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const error = outcome.status === "failed" ? outcome.error : null;
      const results = yield* db.checkedBatch("siteAudits.finishRun", [
        sql`UPDATE site_audit_runs SET status = ${outcome.status}, report_sha256 = ${outcome.reportSha256},
              error = ${error}, completed_at = ${now}, updated_at = ${now}
            WHERE id = ${runId} AND status = 'running'
              AND ${claimedBy(claim)} AND ${crawlAt(position)}`,
        db.assertChanged,
        openRecheck(runId, now),
        sql`SELECT * FROM site_audit_runs WHERE id = ${runId}`,
      ]);
      return yield* db.decodeOne("siteAudits.finishRun", SiteAuditRunRow, results[3]);
    });

  /**
   * Completes a failed run with the report that its attempt stored. An instance
   * can store the report while another one fails the run. The conditions keep a
   * run without a change that has a report, that another attempt or a retry of
   * the owner took over, or whose order is not paid. `None` means no change. The
   * recheck window opens as in `finishRun`: one time.
   */
  const completeFailedRun = (
    runId: string,
    reportSha256: Uint8Array,
    claim: RunClaim,
  ): Effect.Effect<Option.Option<SiteAuditRunRow>, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const results = yield* db.checkedBatch("siteAudits.completeFailedRun", [
        sql`UPDATE site_audit_runs SET status = 'completed', report_sha256 = ${reportSha256},
              error = NULL, completed_at = ${now}, updated_at = ${now}
            WHERE id = ${runId} AND status = 'failed' AND report_sha256 IS NULL
              AND ${claimedBy(claim)}
              AND EXISTS (SELECT 1 FROM site_audit_orders
                WHERE id = site_audit_runs.order_id AND status = 'paid')`,
        db.assertChanged,
        openRecheck(runId, now),
        sql`SELECT * FROM site_audit_runs WHERE id = ${runId}`,
      ]);
      return Option.some(
        yield* db.decodeOne("siteAudits.completeFailedRun", SiteAuditRunRow, results[3]),
      );
    }).pipe(Effect.catchTag("@isagentready/db/BatchConflict", () => Effect.succeedNone));

  /**
   * The run and the discovered URLs of its current generation, in discovery
   * order. A workflow step reads them before it continues the crawl.
   */
  const loadCrawl = (runId: string): Effect.Effect<Option.Option<CrawlRecord>, QueryError> =>
    Effect.gen(function* () {
      const results = yield* db.batch("siteAudits.loadCrawl", [
        sql`SELECT * FROM site_audit_runs WHERE id = ${runId}`,
        sql`SELECT u.url FROM site_audit_urls AS u JOIN site_audit_runs AS r
              ON r.id = u.run_id AND r.generation = u.generation
            WHERE u.run_id = ${runId} ORDER BY u.seq`,
      ]);
      if (changed(results[0]) === 0) {
        return Option.none();
      }
      const run = yield* db.decodeOne("siteAudits.loadCrawl", SiteAuditRunRow, results[0]);
      const urls = yield* db.decodeAll("siteAudits.loadCrawl", CrawlUrlRow, results[1]);
      return Option.some({ run, urls: Arr.map(urls, (row) => row.url) });
    });

  /**
   * Stores one crawl step in one batch: the new state, the progress, the
   * page of the step and the newly discovered URLs. The step writes only
   * while `attempt` runs the run in `generation` at `position`; otherwise the
   * batch fails with `BatchConflict`, and the step reads the crawl again.
   * The first step (position 0) stores no page.
   */
  const saveCrawlStep = (input: {
    readonly runId: string;
    readonly generation: number;
    readonly attempt: number;
    readonly position: number;
    readonly state: unknown;
    readonly progress: unknown;
    readonly page: unknown;
    readonly newUrls: ReadonlyArray<{ readonly seq: number; readonly url: string }>;
  }): Effect.Effect<void, BatchError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const state = yield* db.json(input.state);
      const progress = yield* db.json(input.progress);
      const page = input.page === null ? null : yield* db.json(input.page);
      const chunks = yield* db.jsonChunks(input.newUrls);
      yield* db.checkedBatch("siteAudits.saveCrawlStep", [
        sql`UPDATE site_audit_runs SET crawl_state = ${state}, crawl_position = crawl_position + 1,
              progress = ${progress}, updated_at = ${now}
            WHERE id = ${input.runId} AND status = 'running' AND generation = ${input.generation}
              AND attempts = ${input.attempt} AND crawl_position = ${input.position}`,
        db.assertChanged,
        ...(page === null
          ? []
          : [
              sql`INSERT INTO site_audit_pages (run_id, generation, position, page, inserted_at)
                  VALUES (${input.runId}, ${input.generation}, ${input.position}, ${page}, ${now})`,
            ]),
        ...Arr.map(
          chunks,
          (chunk) =>
            sql`INSERT INTO site_audit_urls (run_id, generation, seq, url)
                SELECT ${input.runId}, ${input.generation}, j.value ->> 'seq', j.value ->> 'url'
                FROM json_each(${chunk}) AS j`,
        ),
      ]);
    });

  /** The stored pages of a generation, in crawl order. */
  const crawlPages = (
    runId: string,
    generation: number,
  ): Effect.Effect<ReadonlyArray<unknown>, QueryError> =>
    Effect.map(
      db.all(
        "siteAudits.crawlPages",
        CrawlPageRow,
        sql`SELECT page FROM site_audit_pages WHERE run_id = ${runId} AND generation = ${generation}
            ORDER BY position`,
      ),
      (rows) => Arr.map(rows, (row) => row.page),
    );

  /**
   * The runs that the rescue looks at, the oldest write first: each running or
   * queued run, and the runs that failed after `failedSince` without a report.
   * Of the failed runs, it gives one group of `MAX_FAILED_RUNS`. Each `pass`
   * takes the next group, so many failed runs do not hide one run. The partial
   * index `site_audit_runs_rescue_index` keeps completed runs out of the scan.
   */
  const rescueRuns = (
    failedSince: number,
    pass: number,
  ): Effect.Effect<ReadonlyArray<SiteAuditRescueRow>, QueryError> =>
    db.all(
      "siteAudits.rescueRuns",
      SiteAuditRescueRow,
      // D1 binds a number as REAL, so a division needs a cast.
      // A queued run of an order that is not paid (a refund before the claim) never starts, and a
      // failed run of such an order stays failed. `r.status <> 'completed'` matches the partial
      // index `site_audit_runs_rescue_index`.
      sql`SELECT * FROM (
            SELECT r.*, (r.attempts < ${MAX_ATTEMPTS} AND o.status = 'paid') AS can_start,
              row_number() OVER (PARTITION BY r.status ORDER BY r.updated_at, r.id) - 1 AS place,
              count(*) OVER (PARTITION BY r.status) AS total
            FROM site_audit_runs AS r JOIN site_audit_orders AS o ON o.id = r.order_id
            WHERE r.status <> 'completed' AND (r.status = 'running' OR (o.status = 'paid' AND (r.status = 'queued'
              OR (r.status = 'failed' AND r.report_sha256 IS NULL AND r.updated_at >= ${failedSince}))))
          ) WHERE status <> 'failed' OR CAST(place / ${MAX_FAILED_RUNS} AS INTEGER)
              = ${pass} % CAST((total + ${MAX_FAILED_RUNS - 1}) / ${MAX_FAILED_RUNS} AS INTEGER)
          ORDER BY updated_at, id`,
    );

  /**
   * Marks an access link as exchanged. The answer is `true` only for the
   * first exchange of the token: the row of its SHA-256 did not exist.
   */
  const consumeAccessLink = (
    tokenSha256: string,
    orderId: string,
  ): Effect.Effect<boolean, QueryError> =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const rows = yield* db.run(
        "siteAudits.consumeAccessLink",
        sql`INSERT INTO site_audit_access_links (token_sha256, order_id, redeemed_at)
            VALUES (${tokenSha256}, ${orderId}, ${now})
            ON CONFLICT DO NOTHING RETURNING token_sha256`,
      );
      return changed(rows) === 1;
    });

  /** The runs of an order. */
  const runs = (orderId: string): Effect.Effect<ReadonlyArray<SiteAuditRunRow>, QueryError> =>
    db.all("siteAudits.runs", SiteAuditRunRow, runsOf(orderId));

  return {
    createOrder,
    attachCheckout,
    getOwnedOrder,
    getOrderByCheckout,
    applyEvent,
    requestRecheck,
    retryRun,
    claimRun,
    failUnclaimed,
    getRunWithOrder,
    updateProgress,
    finishRun,
    completeFailedRun,
    rescueRuns,
    runs,
    loadCrawl,
    saveCrawlStep,
    crawlPages,
    consumeAccessLink,
  } as const;
});

/** Paid one-time site audits. Port of `Isagentready.SiteAudits`. */
export class SiteAudits extends Context.Service<SiteAudits, Effect.Success<typeof make>>()(
  "@isagentready/db/SiteAudits",
) {
  static readonly layer: Layer.Layer<SiteAudits, never, DatabaseServices> = Layer.effect(
    SiteAudits,
    make,
  );
}
