/**
 * The evaluation of a monitoring run after its scan ends. Port of
 * `evaluate_run/2`, `persist_evaluation/2`, `evaluate_locked_run/3` and
 * `maybe_create_alert/1` of `Isagentready.Monitoring`.
 *
 * Trigger: a queue message `{ siteId, runId }`. The scan workflow sends it
 * when the scan of the run ends, and the alarm handler sends it after a new
 * run (`Jobs.runScheduledSlot`). The cron sweeper `Jobs.sweepAwaitingRuns`
 * sends it again for runs that still wait.
 *
 * Retry: the function is idempotent. A run changes once, in one batch with
 * its alert and its deliveries, so a retry or a second worker cannot add a
 * second alert. `waiting` outcomes ask the caller to retry later.
 */
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import { Monitoring, type NewDelivery } from "@isagentready/db/Monitoring";
import type { MonitoringPolicyRow, MonitoringRunRow } from "@isagentready/db/Rows";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { alertKind, runAlert } from "./Alerts.ts";
import type { NotFound } from "./Errors.ts";
import { type EvaluatedScan, type Evaluation, evaluate } from "./Evaluator.ts";
import { loadScanEvidence } from "./ScanEvidence.ts";
import { arrayOf } from "./Values.ts";

/** The delay before the next attempt of a waiting run. Port of `{:snooze, 15}`. */
export const EVALUATION_RETRY_SECONDS = 15;

/** The outcome of `evaluateRun`. */
export type EvaluationOutcome =
  | { readonly kind: "missing" }
  | {
      /**
       * A repeated message. The deliveries that no worker claimed yet need
       * their queue messages again (the first message can be lost after the
       * batch); the claim makes a second message harmless.
       */
      readonly kind: "already_evaluated";
      readonly deliveries: ReadonlyArray<NewDelivery>;
      readonly mcpDeliveries: ReadonlyArray<{
        readonly id: string;
        readonly subscription_id: string;
      }>;
    }
  | { readonly kind: "waiting"; readonly reason: "scan_active" | "earlier_run_pending" | "changed" }
  | {
      readonly kind: "evaluated";
      readonly run: MonitoringRunRow;
      /** One queue message each: `deliverEmail` or `deliverWebhook` by kind. */
      readonly deliveries: ReadonlyArray<NewDelivery>;
      /** One queue message each: `deliverMcpEvent`. */
      readonly mcpDeliveries: ReadonlyArray<{
        readonly id: string;
        readonly subscription_id: string;
      }>;
    };

/** Why a run cannot be evaluated yet, or `null`. Port of the `{:snooze, 15}` cases. */
const waitingReason = (
  run: MonitoringRunRow,
): Effect.Effect<"scan_active" | "earlier_run_pending" | null, QueryError, Monitoring | Scanning> =>
  Effect.gen(function* () {
    const scan = yield* (yield* Scanning).getScan(run.scan_id);
    if (Option.exists(scan, (row) => row.status === "pending" || row.status === "running")) {
      return "scan_active";
    }
    return (yield* (yield* Monitoring).earlierRunPending(run)) ? "earlier_run_pending" : null;
  });

/** The evaluation of a run against the baseline of its policy. */
const evaluationOf = (
  policy: MonitoringPolicyRow,
  run: MonitoringRunRow,
  current: EvaluatedScan,
): Effect.Effect<
  Evaluation,
  QueryError | NotFound | ScanDocumentError,
  Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    const baseline = yield* loadScanEvidence(run.baseline_scan_id);
    return evaluate(
      {
        id: policy.id,
        monitoredSiteId: policy.monitored_site_id,
        version: policy.version,
        schemaVersion: policy.schema_version,
        profile: policy.profile,
        requiredChecks: arrayOf(policy.required_checks),
        exceptions: arrayOf(policy.exceptions),
      },
      baseline,
      current,
      yield* Clock.currentTimeMillis,
    );
  });

/** Evaluates a run whose scan has ended. */
export const evaluateRun = (input: {
  readonly siteId: string;
  readonly runId: string;
}): Effect.Effect<
  EvaluationOutcome,
  QueryError | NotFound | ScanDocumentError,
  Monitoring | Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const found = yield* monitoring.getRun(input.siteId, input.runId);
    if (Option.isNone(found)) {
      return { kind: "missing" } as const;
    }
    const run = found.value;
    if (run.status !== "awaiting_scan") {
      const unsent = yield* monitoring.unsentDeliveriesOfRun(run.id);
      return { kind: "already_evaluated", ...unsent } as const;
    }
    const waiting = yield* waitingReason(run);
    if (waiting !== null) {
      return { kind: "waiting", reason: waiting } as const;
    }
    const policy = yield* monitoring.getPolicy(run.monitored_site_id, run.policy_id);
    if (Option.isNone(policy)) {
      return { kind: "missing" } as const;
    }
    const current = yield* loadScanEvidence(run.scan_id);
    const evaluation = yield* evaluationOf(policy.value, run, current);
    const result = { ...evaluation.result, run_id: run.id };
    const previous = yield* monitoring.previousEvaluatedRun(run);
    const kind = alertKind(Option.getOrNull(previous), {
      id: run.id,
      conclusion: evaluation.conclusion,
      severity: evaluation.severity,
      methodology_changed: evaluation.methodologyChanged,
    });
    return yield* monitoring
      .persistEvaluation({
        run,
        status: current.status === "failed" ? "scan_failed" : "evaluated",
        conclusion: evaluation.conclusion,
        severity: evaluation.severity,
        methodologyChanged: evaluation.methodologyChanged,
        result,
        alert: kind === null ? null : runAlert(run.id, kind, result),
      })
      .pipe(
        Effect.map((persisted): EvaluationOutcome => ({
          kind: "evaluated",
          run: persisted.run,
          deliveries: persisted.deliveries,
          mcpDeliveries: persisted.mcpDeliveries,
        })),
        Effect.catchTag("@isagentready/db/BatchConflict", () =>
          // Another worker evaluated the run, or an earlier run appeared.
          Effect.succeed<EvaluationOutcome>({ kind: "waiting", reason: "changed" }),
        ),
      );
  });
