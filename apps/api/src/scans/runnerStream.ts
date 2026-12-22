/**
 * The event stream of a runner container. The runner sends its terminal event, and then it can
 * still send its function counts to Fallow Cloud before it ends the stream. No scan waits for
 * that: the host answers at the terminal event and reads the rest of the stream meanwhile.
 */
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

interface RunnerAnswer<A, E> {
  /** The first event, as soon as it comes. `None`: the stream ended without an event. */
  readonly first: Effect.Effect<Option.Option<A>, E>;
  /** Waits for the end of the stream. It never fails. */
  readonly ended: Effect.Effect<void>;
  /** Stops the read of the stream. It does not wait: the cancel of a broken stream can hang. */
  readonly stop: Effect.Effect<void>;
}

/** Reads a stream to its end in the background. The read does not stop with the calling fiber. */
export const readAhead = <A, E, R>(
  events: Stream.Stream<A, E, R>,
): Effect.Effect<RunnerAnswer<A, E>, never, R> =>
  Effect.gen(function* () {
    const first = yield* Deferred.make<Option.Option<A>, E>();
    const reader = yield* events.pipe(
      Stream.runForEach((event) => Deferred.succeed(first, Option.some(event))),
      Effect.exit,
      // After the first event this changes nothing.
      Effect.flatMap((exit) =>
        Deferred.done(
          first,
          Exit.map(exit, () => Option.none<A>()),
        ),
      ),
      Effect.forkDetach,
    );
    return {
      first: Deferred.await(first),
      ended: Effect.asVoid(Fiber.await(reader)),
      stop: Effect.asVoid(Effect.forkDetach(Fiber.interrupt(reader))),
    };
  });

/** The longest wait for the end of the work after the answer. The runner stops its send after 10 seconds. */
const END_WAIT = "15 seconds";

/** The longest wait for one destroy. A destroy that hangs must not hold the object. */
const DESTROY_WAIT = "10 seconds";

interface EndingOptions<R> {
  readonly running: Effect.Effect<boolean, never, R>;
  readonly destroy: Effect.Effect<void, never, R>;
  /** Tests shorten the waits. */
  readonly endWait?: Duration.Input;
  readonly destroyWait?: Duration.Input;
}

/** The work that a runner still does after its answer. */
interface Remainder<E, R> {
  /** Waits for the end of that work. A failure also ends the wait. */
  readonly ended: Effect.Effect<unknown, E, R>;
  /** Runs after the destroy, to stop a wait that the destroy did not end. */
  readonly stop?: Effect.Effect<void, never, R>;
}

interface RunEnding<R> {
  /** Starts the end of a run that gave its answer. */
  readonly begin: <E>(remainder: Remainder<E, R>) => Effect.Effect<void, never, R>;
  /** Waits for the end that runs now. */
  readonly done: Effect.Effect<void>;
  /**
   * Waits for the end that runs now, then destroys a container that still runs: a restarted object
   * knows no end, and a destroy can fail. `false`: the container still runs.
   */
  readonly settle: Effect.Effect<boolean, never, R>;
  /**
   * As `settle`, but it leaves a container alone when no end began: a host that keeps its container
   * between two steps calls it before a step.
   */
  readonly settleBegun: Effect.Effect<boolean, never, R>;
  /** Destroys the container at once, for a scan that must not run on. */
  readonly stop: Effect.Effect<void, never, R>;
  /** Counts the calls of `stop`. A run that waited compares it: a stop can come during the wait. */
  readonly stops: Effect.Effect<number>;
}

/**
 * The end of a run after its answer: wait for the end of its work, then destroy the container.
 * It runs in the background.
 */
export const makeRunEnding = <R>({
  running,
  destroy,
  endWait = END_WAIT,
  destroyWait = DESTROY_WAIT,
}: EndingOptions<R>): RunEnding<R> => {
  const boundedDestroy = destroy.pipe(Effect.timeout(destroyWait), Effect.ignore);
  let current: Fiber.Fiber<void> | undefined;
  let stops = 0;
  /** An end began, and the container is not known to be gone. */
  let leaving = false;
  const done = Effect.suspend(() =>
    current === undefined ? Effect.void : Effect.asVoid(Fiber.await(current)),
  );
  const stopped = Effect.map(running, (runs) => !runs);
  const destroyRunning = Effect.flatMap(stopped, (gone) =>
    gone ? Effect.succeed(true) : Effect.andThen(boundedDestroy, stopped),
  );
  const settle = Effect.map(Effect.andThen(done, destroyRunning), (gone) => {
    leaving = leaving && !gone;
    return gone;
  });
  return {
    begin: ({ ended, stop = Effect.void }) =>
      // The wait does not cancel `ended` at its limit: the cancel of a broken call can hang.
      Effect.forkDetach(ended).pipe(
        Effect.flatMap(Fiber.await),
        Effect.timeout(endWait),
        Effect.ignore,
        Effect.andThen(boundedDestroy),
        Effect.andThen(stop),
        Effect.forkDetach,
        Effect.map((fiber) => {
          current = fiber;
          leaving = true;
        }),
      ),
    done,
    settle,
    settleBegun: Effect.suspend(() => (leaving ? settle : Effect.succeed(true))),
    stop: Effect.suspend(() => {
      stops += 1;
      return destroy;
    }),
    stops: Effect.sync(() => stops),
  };
};
