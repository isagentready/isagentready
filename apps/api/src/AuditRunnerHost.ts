import * as Cloudflare from "@alchemy.run/cloudflare";
import { AuditRunner } from "@isagentready/scan-runner/audit";
import type { AuditRunnerAnswer } from "@isagentready/scan-runner/audit-protocol";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import { DeadlineExceeded, RunnerCrashed, RunnerNotReady } from "./scans/errors.ts";
import { describeError as describe, startRunner } from "./scans/runnerStart.ts";
import { AttemptReplaced, type AuditRunnerError } from "./siteAudits/engine.ts";
import { type AuditHostRequest, makeAuditHost } from "./siteAudits/host.ts";

/**
 * The Durable Object in front of the audit runner container. The object
 * name is the run id, so each run has its own container instance. The
 * container stays up between the steps of the run, so a page step does not
 * pay a container start. `stop` ends it when the run ends, after the runner
 * sent the function counts of its last step. The attempts of a run share the
 * object, so each call names its attempt.
 *
 * The object enforces the deadline of each step from outside the container
 * and destroys the container when a step runs too long: JavaScript in the
 * container cannot stop a synchronous loop on a hostile page. It also keeps
 * the steps of one run at least `minIntervalMs` apart, so the audited site
 * gets a pause between two page scans.
 */
export class AuditRunnerHost extends Cloudflare.DurableObject<
  AuditRunnerHost,
  {
    runStep: (
      request: AuditHostRequest,
    ) => Effect.Effect<AuditRunnerAnswer, AuditRunnerError, RuntimeContext>;
    stop: (attempt?: number) => Effect.Effect<void, never, RuntimeContext>;
  }
>()("AuditRunnerHost", {
  errors: [RunnerNotReady, RunnerCrashed, DeadlineExceeded, AttemptReplaced],
}) {}

export const AuditRunnerHostLive = AuditRunnerHost.make(
  Effect.map(AuditRunner, (container) => {
    const destroy = container.destroy().pipe(Effect.ignore);
    const host = makeAuditHost<RuntimeContext>({
      running: container.running.pipe(Effect.orElseSucceed(() => undefined)),
      start: (cleanUp) => startRunner(container, cleanUp),
      call: (step) =>
        (step.kind === "prepare"
          ? container.prepare(step.input)
          : container.nextPage(step.input)
        ).pipe(Effect.mapError((error) => new RunnerCrashed({ reason: describe(error) }))),
      finish: Effect.ignore(container.finish()),
      destroy,
    });
    return Effect.succeed({ runStep: host.runStep, stop: host.stop });
  }),
);
