/**
 * The program of the audit runner host object. The object name is the run id,
 * so each run has its own container instance. `AuditRunnerHost.ts` connects
 * the program to the container.
 */
import type { AuditRunnerAnswer } from "@isagentready/scan-runner/audit-protocol";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { DeadlineExceeded, type RunnerError, RunnerNotReady } from "../scans/errors.ts";
import { makeRunEnding } from "../scans/runnerStream.ts";
import type { AuditStepRequest } from "./engine.ts";

/** A later attempt of the run uses the container. The host refuses the step of the earlier one. */
export class AttemptReplaced extends Schema.TaggedError<AttemptReplaced>()(
  "@isagentready/api/AttemptReplaced",
  {},
) {}

export type AuditRunnerError = RunnerError | AttemptReplaced;

/** The runner container as the host program uses it. */
export interface AuditRunnerPort<R> {
  /** `undefined`: the state of the container is unknown. */
  readonly running: Effect.Effect<boolean | undefined, never, R>;
  /** Starts the container and waits for its program. A failed start runs `cleanUp`. */
  readonly start: (
    cleanUp: Effect.Effect<void, never, R>,
  ) => Effect.Effect<void, RunnerNotReady, R>;
  readonly call: (
    step: AuditStepRequest["step"],
  ) => Effect.Effect<AuditRunnerAnswer, RunnerError, R>;
  /** Answers when the runner sent the function counts of its last step. */
  readonly finish: Effect.Effect<void, never, R>;
  readonly destroy: Effect.Effect<void, never, R>;
}

/**
 * A step as the object receives it. A Worker of an earlier version sends no
 * attempt during a deploy. Such a call can belong to any attempt, so the host
 * treats it as that version did: it never refuses the step, and the stop always
 * ends the container.
 */
export type AuditHostRequest = Omit<AuditStepRequest, "attempt"> & { readonly attempt?: number };

interface AuditHost<R> {
  /** Runs a step, unless a later attempt uses the container. */
  readonly runStep: (
    request: AuditHostRequest,
  ) => Effect.Effect<AuditRunnerAnswer, AuditRunnerError, R>;
  /** Ends the container after its last step, unless a later attempt uses it. */
  readonly stop: (attempt?: number) => Effect.Effect<void, never, R>;
}

export const makeAuditHost = <R>(runner: AuditRunnerPort<R>): AuditHost<R> => {
  const { destroy } = runner;
  // An unknown state counts as running: a destroy of a container that is gone does no harm.
  const running = Effect.map(runner.running, (runs) => runs ?? true);
  const ending = makeRunEnding({ running, destroy });
  let lastStartedAt = 0;
  /** The latest attempt that called. A restarted object knows none: a stop then ends the container. */
  let latestAttempt = 0;
  /** Counts the stops that apply. */
  let stops = 0;
  /**
   * Counts the stops that name their attempt. A numbered step that waited compares it: a stop can
   * come during its start. A call without a number can be late, so it cancels no start.
   */
  let numberedStops = 0;
  /** The value of `stops` at the last step. */
  let stopsAtLastStep = 0;

  /** `true`: no step came since the last stop. */
  const isUnused = (): boolean => stopsAtLastStep !== stops;

  const isReplaced = (attempt: number | undefined): boolean =>
    attempt !== undefined && attempt < latestAttempt;

  /** Fails when a later attempt called. That attempt owns the container then. */
  const owned = (attempt: number | undefined) =>
    Effect.suspend(() => (isReplaced(attempt) ? new AttemptReplaced() : Effect.void));

  /** Destroys the container, unless a later attempt uses it. */
  const cleanUpFor = (attempt: number | undefined) =>
    Effect.suspend(() => (isReplaced(attempt) && !isUnused() ? Effect.void : destroy));

  /** Starts the container when it does not run. A started container stays up between steps. */
  const ensureStarted = (cleanUp: Effect.Effect<void, never, R>) =>
    Effect.gen(function* () {
      if ((yield* runner.running) === true) {
        return;
      }
      yield* runner.start(cleanUp);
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

  const runStep = (request: AuditHostRequest) =>
    Effect.gen(function* () {
      const { attempt } = request;
      yield* owned(attempt);
      latestAttempt = attempt ?? latestAttempt;
      const numberedStopsBefore = numberedStops;
      stopsAtLastStep = stops;
      const cleanUp = cleanUpFor(attempt);
      // A new attempt of the run must not use the container that `stop` destroys.
      if (!(yield* ending.settleBegun)) {
        return yield* new RunnerNotReady({ reason: "the previous container still runs" });
      }
      yield* Effect.tapError(ensureStarted(cleanUp), () => owned(attempt));
      yield* pace(request.minIntervalMs);
      const stopped = attempt !== undefined && numberedStops !== numberedStopsBefore;
      if (stopped && isUnused()) {
        // The stop saw no container, or one that still started, and no step came after it.
        yield* destroy;
      }
      yield* owned(attempt);
      if (stopped) {
        return yield* new RunnerNotReady({ reason: "the run stopped during the start" });
      }
      const answer = yield* runner.call(request.step).pipe(
        Effect.timeoutOrElse({
          duration: request.deadlineMs,
          orElse: () => Effect.fail(new DeadlineExceeded({ deadlineMs: request.deadlineMs })),
        }),
        // A failed step leaves no container behind: the next step starts a fresh one.
        Effect.tapError(() => Effect.andThen(cleanUp, owned(attempt))),
      );
      // A late answer must not change the run of a later attempt.
      yield* owned(attempt);
      if (answer._tag === "Busy") {
        // Another step of this run still runs in the container (a retried step). Replace it.
        yield* destroy;
        return yield* new RunnerNotReady({ reason: "the runner was busy" });
      }
      return answer;
    });

  const stop = (attempt?: number) =>
    Effect.gen(function* () {
      yield* ending.done;
      const runs = yield* running;
      // The check comes after the waits: a later attempt can send its first step during them.
      if (isReplaced(attempt)) {
        return;
      }
      latestAttempt = attempt ?? latestAttempt;
      stops += 1;
      numberedStops += attempt === undefined ? 0 : 1;
      if (runs) {
        yield* ending.begin({ ended: runner.finish });
        yield* ending.done;
      }
    });

  return { runStep, stop };
};
