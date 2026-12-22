import * as Cloudflare from "@alchemy.run/cloudflare";
import { AuditRunner } from "@isagentready/scan-runner/audit";
import type { AuditRunnerAnswer } from "@isagentready/scan-runner/audit-protocol";
import type { NextPageInput, PrepareInput } from "@isagentready/site-audits/engine";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import {
  DeadlineExceeded,
  RunnerCrashed,
  RunnerNotReady,
  type RunnerError,
} from "./scans/errors.ts";
import { describeError as describe, startRunner } from "./scans/runnerStart.ts";
import { makeRunEnding } from "./scans/runnerStream.ts";
import type { AuditStepRequest } from "./siteAudits/engine.ts";

/**
 * The Durable Object in front of the audit runner container. The object
 * name is the run id, so each run has its own container instance. The
 * container stays up between the steps of the run, so a page step does not
 * pay a container start. `stop` ends it when the run ends, after the runner
 * sent the function counts of its last step.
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
      request: AuditStepRequest,
    ) => Effect.Effect<AuditRunnerAnswer, RunnerError, RuntimeContext>;
    stop: () => Effect.Effect<void, never, RuntimeContext>;
  }
>()("AuditRunnerHost", { errors: [RunnerNotReady, RunnerCrashed, DeadlineExceeded] }) {}

const call = (
  runner: Effect.Success<typeof AuditRunner>,
  step: { readonly kind: "prepare"; readonly input: PrepareInput } | NextPageStep,
) => (step.kind === "prepare" ? runner.prepare(step.input) : runner.nextPage(step.input));

type NextPageStep = { readonly kind: "nextPage"; readonly input: NextPageInput };

export const AuditRunnerHostLive = AuditRunnerHost.make(
  Effect.map(AuditRunner, (container) => {
    const destroy = container.destroy().pipe(Effect.ignore);
    // An unknown state counts as running: a destroy of a container that is gone does no harm.
    const running = container.running.pipe(Effect.orElseSucceed(() => true));
    const ending = makeRunEnding({ running, destroy });
    let lastStartedAt = 0;

    /** Starts the container when it does not run. A started container stays up between steps. */
    const ensureStarted = Effect.gen(function* () {
      if (yield* container.running.pipe(Effect.orElseSucceed(() => false))) {
        return;
      }
      yield* startRunner(container, destroy);
    });

    /** Waits until `minIntervalMs` passed since the start of the last step of this run. */
    const pace = (minIntervalMs: number) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const wait = lastStartedAt + minIntervalMs - now;
        if (wait > 0) {
          yield* Effect.sleep(wait);
        }
        lastStartedAt = yield* Clock.currentTimeMillis;
      });

    const runStep = (request: AuditStepRequest) =>
      Effect.gen(function* () {
        // A new attempt of the run must not use the container that `stop` destroys.
        if (!(yield* ending.settleBegun)) {
          return yield* new RunnerNotReady({ reason: "the previous container still runs" });
        }
        yield* ensureStarted;
        yield* pace(request.minIntervalMs);
        const answer = yield* call(container, request.step).pipe(
          Effect.mapError((error): RunnerError => new RunnerCrashed({ reason: describe(error) })),
          Effect.timeoutOrElse({
            duration: request.deadlineMs,
            orElse: () => Effect.fail(new DeadlineExceeded({ deadlineMs: request.deadlineMs })),
          }),
          // A failed step leaves no container behind: the next step starts a fresh one.
          Effect.tapError(() => destroy),
        );
        if (answer._tag === "Busy") {
          // Another step of this run still runs in the container (a retried step). Replace it.
          yield* destroy;
          return yield* new RunnerNotReady({ reason: "the runner was busy" });
        }
        return answer;
      });

    const stop = Effect.gen(function* () {
      yield* ending.done;
      if (yield* running) {
        yield* ending.begin({ ended: container.finish() });
        yield* ending.done;
      }
    });

    return Effect.succeed({ runStep, stop: () => stop });
  }),
);
