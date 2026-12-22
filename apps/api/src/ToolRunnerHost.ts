import * as Cloudflare from "@alchemy.run/cloudflare";
import { ToolRunner } from "@isagentready/scan-runner/tool-runner";
import type { ToolRunOutcome, ToolRunRequest } from "@isagentready/tools/wire";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schedule from "effect/Schedule";
import {
  ToolRunDeadlineExceeded,
  ToolRunnerCrashed,
  ToolRunnerUnavailable,
  type ToolRunnerError,
} from "./tools/errors.ts";
import { describeError, startRunner } from "./scans/runnerStart.ts";
import { makeRunEnding } from "./scans/runnerStream.ts";
import { leaseName } from "./tools/lease.ts";
import { ToolRunLease } from "./ToolRunLease.ts";

/** The waits of one tool run. docs/architecture/tools-runtime.md gives the reasons. */
export interface ToolRunLimits {
  /** The longest wait for a ready container: a start, its port and the program. */
  readonly readyWaitMs: number;
  /** The hard stop of the run, from the call to the container. */
  readonly deadlineMs: number;
}

interface ToolRun {
  readonly run: ToolRunRequest;
  readonly limits: ToolRunLimits;
  /** The lease that the run holds on the address of its caller. */
  readonly leaseId: string;
}

export const defaultToolRunLimits: ToolRunLimits = {
  readyWaitMs: 20_000,
  deadlineMs: 40_000,
};

/**
 * The Durable Object in front of the tool runner container. The Worker names
 * each object with a new random id, so each run has its own container
 * instance, and a stop of one container never touches another run.
 *
 * The object enforces the deadline from outside the container: JavaScript
 * in the container cannot stop a synchronous loop on hostile input. At the
 * deadline the object destroys the container, which ends the process.
 *
 * The object answers as soon as the tool has its outcome. The runner still
 * sends its function counts then, so the object destroys the container in
 * the background after that send, and then frees the lease of the address
 * (`tools/lease.ts`). A run without an outcome destroys the container at once,
 * and the Worker frees the lease.
 */
export class ToolRunnerHost extends Cloudflare.DurableObject<
  ToolRunnerHost,
  {
    runTool: (request: ToolRun) => Effect.Effect<ToolRunOutcome, ToolRunnerError, RuntimeContext>;
  }
>()("ToolRunnerHost", {
  errors: [ToolRunnerUnavailable, ToolRunDeadlineExceeded, ToolRunnerCrashed],
}) {}

/** The longest wait for the counts of the runner. A visitor who starts a next run waits for it. */
const SEND_WAIT = "5 seconds";

/** The pause between two tries to start a container. */
const START_RETRY = "1 second";

const describe = describeError;

const hostParts = Effect.all([ToolRunner, ToolRunLease, Cloudflare.DurableObjectState]);

export const ToolRunnerHostLive = ToolRunnerHost.make(
  Effect.map(hostParts, ([container, leases, state]) => {
    const destroy = container.destroy().pipe(Effect.ignore);
    const ending = makeRunEnding({
      // An unknown state counts as running: a destroy of a container that is gone does no harm.
      running: container.running.pipe(Effect.orElseSucceed(() => true)),
      destroy,
      endWait: SEND_WAIT,
    });
    /** Ends the container after the send of its counts, then frees the lease of the address. */
    const finish = ({ run, leaseId }: ToolRun) =>
      Effect.andThen(
        ending.begin({ ended: container.finish() }),
        state.waitUntil(
          Effect.andThen(
            ending.done,
            leases
              .getByName(leaseName(run.caller.clientIp))
              .release({ leaseId, containerGone: true })
              .pipe(
                // The lease then ends by its time limit. The address stays out of the log.
                Effect.catchCause(() => Effect.logWarning("Tool run lease release failed")),
              ),
          ),
        ),
      );

    /**
     * Starts the container and waits for the program. A start fails while
     * the platform provisions the application or while all instances are
     * busy; the host then tries again until the wait ends.
     */
    const startReady = (readyWaitMs: number) =>
      startRunner(container, destroy).pipe(
        Effect.retry({ schedule: Schedule.spaced(START_RETRY) }),
        Effect.timeoutOrElse({
          duration: readyWaitMs,
          orElse: () =>
            Effect.andThen(
              destroy,
              Effect.fail(new ToolRunnerUnavailable({ reason: "no tool runner was ready" })),
            ),
        }),
        Effect.mapError((error) =>
          error._tag === "@isagentready/api/ToolRunnerUnavailable"
            ? error
            : new ToolRunnerUnavailable({ reason: error.reason }),
        ),
      );

    const runTool = (request: ToolRun) =>
      Effect.gen(function* () {
        const startedAt = yield* Clock.currentTimeMillis;
        yield* startReady(request.limits.readyWaitMs);
        const readyAt = yield* Clock.currentTimeMillis;
        const outcome = yield* container.run(request.run).pipe(
          Effect.mapError((error) => new ToolRunnerCrashed({ reason: describe(error) })),
          Effect.timeoutOrElse({
            duration: request.limits.deadlineMs,
            orElse: () =>
              Effect.andThen(
                destroy,
                Effect.fail(new ToolRunDeadlineExceeded({ deadlineMs: request.limits.deadlineMs })),
              ),
          }),
        );
        // The numbers of docs/architecture/tools-runtime.md, section "Measurements".
        yield* Effect.logInfo("Tool run host").pipe(
          Effect.annotateLogs({
            tool: request.run._tag,
            outcome: outcome._tag,
            startMs: readyAt - startedAt,
            callMs: (yield* Clock.currentTimeMillis) - readyAt,
          }),
        );
        return outcome;
      }).pipe(Effect.onExit((exit) => (Exit.isSuccess(exit) ? finish(request) : destroy)));

    return Effect.succeed({ runTool });
  }),
);
