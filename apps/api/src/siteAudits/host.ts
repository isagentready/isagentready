/**
 * The program of the audit runner host object. The object name is the run id,
 * so each run has its own container instance. `AuditRunnerHost.ts` connects
 * the program to the container.
 */
import type { AuditRunnerAnswer } from "@isagentready/scan-runner/audit-protocol";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { DeadlineExceeded, RunnerNotReady, type RunnerError } from "../scans/errors.ts";
import { makeRunEnding } from "../scans/runnerStream.ts";
import type { AuditStepRequest } from "./engine.ts";

/** The runner container as the host program uses it. */
interface AuditRunnerPort<R> {
  /** `undefined`: the state of the container is unknown. */
  readonly running: Effect.Effect<boolean | undefined, never, R>;
  /** Starts the container and waits for its program. */
  readonly start: Effect.Effect<void, RunnerNotReady, R>;
  readonly call: (
    step: AuditStepRequest["step"],
  ) => Effect.Effect<AuditRunnerAnswer, RunnerError, R>;
  /** Answers when the runner sent the function counts of its last step. */
  readonly finish: Effect.Effect<void, never, R>;
  readonly destroy: Effect.Effect<void, never, R>;
}

interface AuditHost<R> {
  readonly runStep: (request: AuditStepRequest) => Effect.Effect<AuditRunnerAnswer, RunnerError, R>;
  /** Ends the container after its last step. */
  readonly stop: Effect.Effect<void, never, R>;
}

export const makeAuditHost = <R>(runner: AuditRunnerPort<R>): AuditHost<R> => {
  const { destroy } = runner;
  // An unknown state counts as running: a destroy of a container that is gone does no harm.
  const running = Effect.map(runner.running, (runs) => runs ?? true);
  const ending = makeRunEnding({ running, destroy });
  let lastStartedAt = 0;

  /** Starts the container when it does not run. A started container stays up between steps. */
  const ensureStarted = Effect.gen(function* () {
    if ((yield* runner.running) === true) {
      return;
    }
    yield* runner.start;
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
      const answer = yield* runner.call(request.step).pipe(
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
      yield* ending.begin({ ended: runner.finish });
      yield* ending.done;
    }
  });

  return { runStep, stop };
};
