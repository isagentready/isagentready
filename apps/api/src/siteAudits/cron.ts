/**
 * The stale-audit sweep: the Cron Trigger of each 5 minutes. Port of
 * `Lifeline` for the `audits` queue. `rescueAuditRuns` ends a run
 * with a usable stored report or without an attempt left, and returns the runs
 * to start again.
 *
 * The instance id of an attempt does not change while a run waits, and the
 * workflow engine does not start an instance with an id that it knows. So a
 * restart gets a new id with the time of the restart. It happens only when
 * no live workflow holds a slot or a fresh queue entry for the run. An
 * instance that only starts late can still run next to its restart.
 */
import type { QueryError } from "@isagentready/db/Errors";
import { MAX_ATTEMPTS, type SiteAudits } from "@isagentready/db/SiteAudits";
import { type ReportStore, rescueAuditRuns } from "@isagentready/site-audits/runs";
import * as Effect from "effect/Effect";
import * as Clock from "effect/Clock";
import type { AuditRunnerGateway } from "./engine.ts";
import { AuditWorkflows } from "./webhook.ts";
import {
  AuditAdmission,
  AuditPipelineConfig,
  auditAdmissionPolicy,
  endAttempt,
} from "./workflow.ts";

export const rescueAudits: Effect.Effect<
  void,
  QueryError,
  SiteAudits | ReportStore | AuditWorkflows | AuditAdmission | AuditRunnerGateway
> = Effect.gen(function* () {
  const rescue = yield* rescueAuditRuns;
  const workflows = yield* AuditWorkflows;
  const admission = yield* AuditAdmission;
  const { staleMs } = auditAdmissionPolicy(yield* AuditPipelineConfig);
  const now = yield* Clock.currentTimeMillis;
  // An abandoned run frees its slot and its container now, not at the end of the lease. It does
  // not start again, so no attempt has a number above `MAX_ATTEMPTS`.
  yield* Effect.forEach(rescue.abandoned, (runId) => endAttempt({ runId, attempt: MAX_ATTEMPTS }), {
    discard: true,
  });
  // A run that a live workflow still holds a place for is not started a second time.
  const lost = yield* Effect.filter(rescue.restart, (start) =>
    Effect.map(admission.holds(start.run.id, staleMs), (held) => !held),
  );
  yield* Effect.forEach(lost, (start) => workflows.restart(start.run, now), { discard: true });
  if (rescue.abandoned.length + rescue.completed.length + lost.length > 0) {
    yield* Effect.logInfo("Stale audits").pipe(
      Effect.annotateLogs({
        completed: rescue.completed.length,
        failed: rescue.failed.length,
        restarted: lost.length,
      }),
    );
  }
});
