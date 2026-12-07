/**
 * The stale-audit sweep: the Cron Trigger of each 5 minutes. Port of
 * `Lifeline` for the `audits` queue. `rescueAuditRuns` fails a run whose
 * attempts are spent and returns the runs to start again.
 *
 * The instance id of an attempt does not change while a run waits, and the
 * workflow engine does not start an instance with an id that it knows. So a
 * restart gets a new id with the time of the restart. It happens only when
 * no live workflow holds a slot or a fresh queue entry for the run, so one
 * run has one live instance.
 */
import type { QueryError } from "@isagentready/db/Errors";
import type { SiteAudits } from "@isagentready/db/SiteAudits";
import { rescueAuditRuns } from "@isagentready/site-audits/runs";
import * as Effect from "effect/Effect";
import * as Clock from "effect/Clock";
import { AuditRunnerGateway } from "./engine.ts";
import { AuditWorkflows } from "./webhook.ts";
import { AuditAdmission, AuditPipelineConfig, auditAdmissionPolicy } from "./workflow.ts";

export const rescueAudits: Effect.Effect<
  void,
  QueryError,
  SiteAudits | AuditWorkflows | AuditAdmission | AuditRunnerGateway
> = Effect.gen(function* () {
  const rescue = yield* rescueAuditRuns;
  const workflows = yield* AuditWorkflows;
  const admission = yield* AuditAdmission;
  const gateway = yield* AuditRunnerGateway;
  const { staleMs } = auditAdmissionPolicy(yield* AuditPipelineConfig);
  const now = yield* Clock.currentTimeMillis;
  // A failed run frees its slot and its container now, not at the end of the lease.
  yield* Effect.forEach(
    rescue.failed,
    (runId) => Effect.andThen(admission.release(runId), gateway.stop(runId)),
    { discard: true },
  );
  // A run that a live workflow still holds a place for is not started a second time.
  const lost = yield* Effect.filter(rescue.restart, (start) =>
    Effect.map(admission.holds(start.run.id, staleMs), (held) => !held),
  );
  yield* Effect.forEach(lost, (start) => workflows.restart(start.run, now), { discard: true });
  if (rescue.failed.length > 0 || lost.length > 0) {
    yield* Effect.logInfo("Stale audits").pipe(
      Effect.annotateLogs({ failed: rescue.failed.length, restarted: lost.length }),
    );
  }
});
