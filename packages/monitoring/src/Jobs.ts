/**
 * The background work of monitoring, as functions that a Durable Object
 * alarm, a queue consumer or a Cron Trigger calls. Port of the Oban jobs
 * under `Isagentready.Monitoring.Jobs`.
 *
 * | Elixir job | New trigger | Function |
 * | --- | --- | --- |
 * | `ScheduleJob` (each minute, every due site) | One alarm per site Durable Object at `Schedule.nextAlarmAt` | `runSiteAlarm` |
 * | `ScheduleJob` (ownership rechecks) | The same alarm, then a queue message | `runSiteAlarm`, `OwnershipChecks.recheckOwnership` |
 * | `OwnershipVerificationJob` | Queue message `{ siteId }` | `OwnershipChecks.recheckOwnership` |
 * | `EvaluateJob` | Queue message `{ siteId, runId }`; Cron Trigger for waiting runs | `Evaluation.evaluateRun`, `waitingRunMessages` |
 * | `EmailDeliveryJob` | Queue message `{ deliveryId }` | `Deliveries.deliverEmail` |
 * | `WebhookDeliveryJob` | Queue message `{ deliveryId }` | `Deliveries.deliverWebhook` |
 * | `EventsDeliveryJob` | Queue message `{ deliveryId }` with the attempt count | `Deliveries.deliverMcpEvent` |
 * | `ChannelEmailJob` | Queue message `ChannelEmailMessage` | `Channels.deliverChannelEmail` |
 * | `AccessRetentionJob` (hourly) | Cron Trigger, hourly | `applyAccessRetention` |
 */
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { QueryError } from "@isagentready/db/Errors";
import { Monitoring, type NewDelivery } from "@isagentready/db/Monitoring";
import { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import type { MonitoredSiteRow, MonitoringRunRow, ScanRow } from "@isagentready/db/Rows";
import { SCAN_COOLDOWN_MS, Scanning } from "@isagentready/db/Scanning";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import {
  advancedSlot,
  ALARM_JITTER_MS,
  FAILURE_DEFERRAL_MS,
  failureRetryAt,
  isDue,
  nextAlarmAt,
  OWNERSHIP_EXPIRY_GRACE_MS,
  OWNERSHIP_RECHECK_WINDOW_MS,
  ownershipEndAt,
  ownershipRecheckAt,
  quotaRetryAt,
  RECHECK_INTERVAL_MS,
} from "./Schedule.ts";
import type { ChannelEmailMessage } from "./Channels.ts";
import { endExpiredOwnership } from "./OwnershipChecks.ts";
import { OUTBOX_RESEND_AFTER_MS, outboxItem, sendOnce } from "./Outbox.ts";
import { MCP_MAX_ATTEMPTS, RESEND_WINDOW_MS } from "./Deliveries.ts";
import { type QuotaReservation, ScanQuota } from "./Services.ts";
import { EMAIL_MAX_ATTEMPTS, MAX_RETRY_AFTER_SECONDS, WEBHOOK_MAX_ATTEMPTS } from "./Webhook.ts";

/** The outcome of the slot part of an alarm. */
export type SlotOutcome =
  | { readonly kind: "not_due" }
  | { readonly kind: "deferred"; readonly reason: "quota" | "scan_active" | "failure" }
  | {
      readonly kind: "scheduled";
      readonly run: MonitoringRunRow;
      /** True when the run needs a new scan: the caller starts the scan workflow. */
      readonly scanCreated: boolean;
      /**
       * The outbox row of the scan start, when `scanCreated`. The caller
       * starts the workflow through `startScan`.
       */
      readonly outboxId: string | null;
    };

/** The outcome of an alarm of the site Durable Object. */
export interface AlarmOutcome {
  readonly slot: SlotOutcome;
  /** True when the caller sends the recheck message `{ siteId }`. */
  readonly recheck: boolean;
  /** The alert deliveries of an ownership that expired. The caller sends one message for each. */
  readonly deliveries: ReadonlyArray<NewDelivery>;
  /** The next alarm, or `null` when the site needs none. */
  readonly nextAlarmAt: number | null;
}

/**
 * The handler of one alarm of the site Durable Object.
 *
 * Contract:
 *
 * 1. A site that is not due gets no run.
 * 2. A due site whose earlier run still waits for an active scan is
 *    deferred, so two runs never share one scan and policy.
 * 3. A completed scan inside the scan cooldown is reused; an active scan is
 *    reused by the batch. Only a new scan takes a quota unit.
 * 4. A quota denial defers the slot by the quota answer (1 s to 1 h) and
 *    keeps the logical slot.
 * 5. A failed batch defers the slot with a growing delay (5 min to 1 h).
 * 6. A second alarm for the same slot loses the compare-and-set on
 *    `next_run_at` and changes nothing.
 * 7. An ownership that expired without a new proof ends, with one event and
 *    one alert (`endExpiredOwnership`). A paused site also has an expiry.
 *
 * After `scheduled`, the caller sends `{ siteId, runId }` for the
 * evaluation and starts the scan workflow when `scanCreated` is true. The
 * caller sets the next alarm to `nextAlarmAt`. A retry of the alarm runs
 * the same steps; step 6 makes it safe.
 */
export const runSiteAlarm = (
  siteId: string,
): Effect.Effect<AlarmOutcome, QueryError, Monitoring | Scanning | ScanQuota> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const stored = Option.getOrNull(yield* monitoring.getSite(siteId));
    if (stored === null) {
      return { slot: { kind: "not_due" }, recheck: false, deliveries: [], nextAlarmAt: null };
    }
    const now = yield* Clock.currentTimeMillis;
    const { site: before, deliveries } = yield* endExpiredOwnership(stored, now);
    const recheckAt = ownershipRecheckAt(before, now);
    const slot = isDue(before, now)
      ? yield* scheduleSlot(before, now)
      : ({ kind: "not_due" } as const);
    const after = Option.getOrElse(yield* monitoring.getSite(siteId), () => before);
    const recheck = recheckAt !== null && recheckAt <= now;
    // Other writes can stop the end of the ownership on each try. The next try then waits.
    const endAt = ownershipEndAt(after);
    const stopped = endAt !== null && endAt <= now;
    return {
      slot,
      recheck,
      deliveries,
      nextAlarmAt: stopped ? now + FAILURE_DEFERRAL_MS : nextAlarmAt(after, now, recheck),
    };
  });

/** The scan of a due slot: wait for the active scan of a waiting run, reuse a recent scan, or start one. */
export type ScanPlan =
  | { readonly kind: "wait" }
  | { readonly kind: "reuse"; readonly scanId: string | undefined }
  | { readonly kind: "new" };

/**
 * Port of the plan of `prepare_website_scan/2` for a monitored site, with
 * the skip rule: a site whose latest run still waits for the active scan
 * waits, so two runs of one site never share a scan.
 */
export const scanPlan = (
  latest: Pick<MonitoringRunRow, "status" | "scan_id"> | null,
  recent: Pick<ScanRow, "id" | "status"> | null,
): ScanPlan => {
  if (recent === null) {
    return { kind: "new" };
  }
  const active = recent.status === "pending" || recent.status === "running";
  if (active && latest?.status === "awaiting_scan" && latest.scan_id === recent.id) {
    return { kind: "wait" };
  }
  // An active scan is reused by the batch; a completed scan of the cooldown by id.
  return { kind: "reuse", scanId: recent.status === "completed" ? recent.id : undefined };
};

const defer = (
  site: MonitoredSiteRow,
  retryAt: number,
  reason: "quota" | "scan_active" | "failure",
): Effect.Effect<SlotOutcome, QueryError, Monitoring> =>
  Effect.gen(function* () {
    yield* (yield* Monitoring).deferDueSite(site.id, site.next_run_at ?? retryAt, retryAt);
    return { kind: "deferred", reason } as const;
  });

/** Runs `scheduleSite` and settles the quota reservation. */
const scheduleWithQuota = (
  site: MonitoredSiteRow,
  plan: ScanPlan,
  reservation: QuotaReservation | null,
  now: number,
): Effect.Effect<SlotOutcome, QueryError, Monitoring | ScanQuota> =>
  Effect.gen(function* () {
    const quota = yield* ScanQuota;
    const release = reservation === null ? Effect.void : quota.release(reservation);
    const scheduled = yield* Effect.result(
      (yield* Monitoring).scheduleSite({
        site,
        methodologyVersion: currentMethodologyVersion,
        nextRunAt: advancedSlot(site) ?? now,
        reuseScanId: plan.kind === "reuse" ? plan.scanId : undefined,
        // A plan without a quota unit never creates a scan.
        attachActiveScan: plan.kind === "reuse" && plan.scanId === undefined,
      }),
    );
    if (scheduled._tag === "Failure") {
      yield* release;
      return yield* afterScheduleFailure(site, scheduled.failure._tag, now);
    }
    const { run, scanCreated, outboxId } = scheduled.success;
    yield* reservation !== null && scanCreated ? quota.confirm(reservation) : release;
    return { kind: "scheduled", run, scanCreated, outboxId } as const;
  });

/**
 * The outcome of a failed `scheduleSite`. A conflict because another alarm
 * took the slot leaves a site that is not due. A conflict of a site that is
 * still due (no current policy, or the planned scan ended) and every other
 * failure defer the slot. Port of the `missing_policy` deferral of
 * `schedule_due_sites/1`.
 */
const afterScheduleFailure = (
  site: MonitoredSiteRow,
  failure: string,
  now: number,
): Effect.Effect<SlotOutcome, QueryError, Monitoring> =>
  Effect.gen(function* () {
    if (failure !== "@isagentready/db/BatchConflict") {
      return yield* defer(site, failureRetryAt(site, now), "failure");
    }
    const current = Option.getOrNull(yield* (yield* Monitoring).getSite(site.id));
    return current !== null && isDue(current, now)
      ? yield* defer(current, failureRetryAt(current, now), "failure")
      : ({ kind: "not_due" } as const);
  });

const scheduleSlot = (
  site: MonitoredSiteRow,
  now: number,
): Effect.Effect<SlotOutcome, QueryError, Monitoring | Scanning | ScanQuota> =>
  Effect.gen(function* () {
    const latest = Option.getOrNull(yield* (yield* Monitoring).latestRun(site.id));
    const recent = Option.getOrNull(
      yield* (yield* Scanning).activeOrRecentScan(site.website_id, SCAN_COOLDOWN_MS),
    );
    const plan = scanPlan(latest, recent);
    if (plan.kind === "wait") {
      return yield* defer(site, failureRetryAt(site, now), "scan_active");
    }
    if (plan.kind === "reuse") {
      return yield* scheduleWithQuota(site, plan, null, now);
    }
    const reservation = yield* Effect.result((yield* ScanQuota).reserve(site.id));
    return reservation._tag === "Failure"
      ? yield* defer(site, quotaRetryAt(now, reservation.failure.retryAfterSeconds), "quota")
      : yield* scheduleWithQuota(site, plan, reservation.success, now);
  });

/**
 * The evaluation messages of runs whose scan ended but whose evaluation did
 * not run (a lost message). Trigger: a Cron Trigger every 5 minutes. Each
 * message is safe to repeat (`evaluateRun` is idempotent).
 */
export const waitingRunMessages = (
  limit = 100,
): Effect.Effect<
  ReadonlyArray<{ readonly siteId: string; readonly runId: string }>,
  QueryError,
  Monitoring
> =>
  Effect.gen(function* () {
    const runs = yield* (yield* Monitoring).awaitingRuns(limit);
    return Arr.map(runs, (run) => ({ siteId: run.siteId, runId: run.id }));
  });

/**
 * Deletes up to 500 expired access requests and 500 expired setups.
 * Trigger: a Cron Trigger each hour. A retry or a second run deletes what
 * is left. Port of `AccessRetentionJob`.
 */
export const applyAccessRetention: Effect.Effect<
  { readonly requests: number; readonly setups: number },
  QueryError,
  MonitoringAccess
> = Effect.gen(function* () {
  return yield* (yield* MonitoringAccess).applyRetention;
});

/**
 * Starts the scan workflow of a scheduled run once. `start` must use the
 * scan id as the workflow instance id, so a second start of the same scan
 * is a no-op. A failed start leaves the outbox row for `outboxMessages`.
 */
export const startScan = <E, R>(
  outboxId: string,
  start: Effect.Effect<void, E, R>,
): Effect.Effect<"sent" | "skipped", E | QueryError, R | Monitoring> =>
  sendOnce(outboxId, Effect.as(start, "sent" as const));

/**
 * The sends of the outbox rows that are still unsent 10 minutes after their
 * batch: a confirmation e-mail (send `deliverChannelEmail`) or a scan start
 * (run `startScan`). Trigger: a Cron Trigger every 5 minutes. Two sweeps
 * that list the same row are safe: `sendOnce` sends it once.
 */
export const outboxMessages = (
  limit = 100,
): Effect.Effect<
  ReadonlyArray<
    | { readonly kind: "channel_email"; readonly message: ChannelEmailMessage }
    | {
        readonly kind: "scan_start";
        readonly outboxId: string;
        readonly siteId: string;
        readonly scanId: string;
      }
  >,
  QueryError,
  Monitoring
> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* (yield* Monitoring).unsentOutbox(now - OUTBOX_RESEND_AFTER_MS, limit);
    return Arr.filterMap(rows, (row) => {
      const item = outboxItem(row);
      if (item === null) {
        return Result.failVoid;
      }
      return Result.succeed(
        item.kind === "channel_email"
          ? {
              kind: "channel_email" as const,
              message: {
                purpose: "verification" as const,
                siteId: item.siteId,
                channelId: item.channelId,
                channelUpdatedAt: item.channelUpdatedAt,
                ownershipTokenVersion: item.ownershipTokenVersion,
                outboxId: item.outboxId,
              },
            }
          : {
              kind: "scan_start" as const,
              outboxId: item.outboxId,
              siteId: item.siteId,
              scanId: item.scanId,
            },
      );
    });
  });

/**
 * A claim without an end is stranded after this time, ten leases. The queue
 * delivers the message of a stopped worker again long before, so the sweep
 * does not compete with the queue. A late alert is better than a second one.
 */
const STRANDED_CLAIM_MS = 1_200_000;

/** A planned attempt is lost 10 minutes after the longest wait that a delivery can ask for. */
const LOST_ATTEMPT_MS = MAX_RETRY_AFTER_SECONDS * 1000 + OUTBOX_RESEND_AFTER_MS;

/**
 * The pending alert deliveries that no queue message serves any more: without
 * a claim 10 minutes after their batch, or claimed and never finished (see
 * `Monitoring.unsentDeliveries`). Trigger: a Cron Trigger every 5 minutes.
 *
 * A claimed delivery has the state that the sweep saw (`attempts` or
 * `updatedAt`). The claim of the consumer needs the same state. So two sweeps
 * give one attempt, and a late message does not disturb a planned attempt.
 *
 * An MCP delivery stores no attempt count, so a claimed one gets only the last
 * attempt.
 */
export const unsentDeliveryMessages = (
  limit = 100,
): Effect.Effect<
  {
    readonly deliveries: ReadonlyArray<NewDelivery & { readonly attempts?: number }>;
    readonly mcpDeliveries: ReadonlyArray<{
      readonly id: string;
      readonly attempt: number;
      readonly updatedAt?: number;
    }>;
  },
  QueryError,
  Monitoring
> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const { deliveries, mcpDeliveries } = yield* (yield* Monitoring).unsentDeliveries(
      {
        insertedBefore: now - OUTBOX_RESEND_AFTER_MS,
        claimedBefore: now - STRANDED_CLAIM_MS,
        attemptedBefore: now - LOST_ATTEMPT_MS,
        insertedAfter: now - RESEND_WINDOW_MS,
        maxAttempts: { email: EMAIL_MAX_ATTEMPTS, webhook: WEBHOOK_MAX_ATTEMPTS },
      },
      limit,
    );
    return {
      deliveries: Arr.map(deliveries, ({ id, kind, attempts }) =>
        attempts === 0 ? { id, kind } : { id, kind, attempts },
      ),
      mcpDeliveries: Arr.map(mcpDeliveries, ({ id, claimed, updated_at: updatedAt }) =>
        claimed === 0 ? { id, attempt: 1 } : { id, attempt: MCP_MAX_ATTEMPTS, updatedAt },
      ),
    };
  });

/**
 * The sites whose Durable Object alarm is 10 minutes late: a call that set
 * the alarm after an activation, a resume or a schedule change was lost, or
 * the ownership expired and no alarm was set for its end.
 * The caller calls the Durable Object of each site, which runs
 * `runSiteAlarm`. Trigger: a Cron Trigger every 5 minutes.
 */
export const lateSiteAlarms = (
  limit = 100,
): Effect.Effect<ReadonlyArray<string>, QueryError, Monitoring> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const before = now - OUTBOX_RESEND_AFTER_MS;
    const sites = yield* (yield* Monitoring).lateSites(
      before,
      {
        recheckWindowMs: OWNERSHIP_RECHECK_WINDOW_MS,
        recheckIntervalMs: RECHECK_INTERVAL_MS,
        expiryGraceMs: OWNERSHIP_EXPIRY_GRACE_MS,
        slotJitterMs: ALARM_JITTER_MS,
      },
      limit,
    );
    return Arr.filterMap(sites, (site) => {
      const due = nextAlarmAt(site, now);
      return due !== null && due <= before ? Result.succeed(site.id) : Result.failVoid;
    });
  });
