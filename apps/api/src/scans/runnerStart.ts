/**
 * The start of a runner container: start the instance, then wait for its
 * program. The scan, tool, audit and outbound runner hosts use it. A failed
 * start destroys what it started, so a next try starts from nothing. A
 * failure here means that no runner is ready (`RunnerNotReady`), which is
 * not a failed attempt.
 *
 * While the port of a running instance does not answer, the wait asks again
 * until its deadline. It does not destroy and start the instance again, so a
 * slow start keeps its progress.
 */
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { RunnerNotReady } from "./errors.ts";

/** The wait for the program of a started container. The port wait of Alchemy comes first. */
const READY_TIMEOUT_MS = 30_000;

/** The tag and the message of an error, for a log or a reason. Never its data. */
export const describeError = (error: {
  readonly _tag: string;
  readonly message?: string;
}): string => (error.message === undefined ? error._tag : `${error._tag}: ${error.message}`);

type Failure = { readonly _tag: string; readonly message?: string };

/**
 * True for a native error that the workerd runtime marks as transient
 * (`retryable: true`), for example "Network connection lost." when the
 * socket to the port closes. A malformed answer of the program has no such
 * marker.
 */
const nativeRetryable = (error: unknown): error is Error =>
  error instanceof Error && Predicate.hasProperty(error, "retryable") && error.retryable === true;

/**
 * True for an error that means the port of a running instance does not
 * answer yet, or that its connection broke:
 * - a `ContainerError` of the container handle of Alchemy;
 * - an `HttpClientError` whose reason is a `TransportError` (connection
 *   refused or reset);
 * - an `HttpClientError` whose reason is a `DecodeError` caused by a native
 *   transient error: the socket closed after the headers, in the body.
 * The RPC stub reports them as the cause of an `RpcCallError`. A native
 * connection reset before the headers arrives as a defect instead (see
 * `liftNativeReset`). Any other error comes from a program that answered,
 * for example a `DecodeError` of truncated JSON, so the instance is broken.
 */
const portNotReady = (error: unknown): boolean =>
  Predicate.isTagged(error, "ContainerError") ||
  (Predicate.isTagged(error, "HttpClientError") &&
    Predicate.hasProperty(error, "reason") &&
    (Predicate.isTagged(error.reason, "TransportError") ||
      (Predicate.isTagged(error.reason, "DecodeError") &&
        Predicate.hasProperty(error.reason, "cause") &&
        nativeRetryable(error.reason.cause))));

const READY_RETRY = "1 second";

const notReadyYet = (error: Failure): boolean =>
  Schema.is(NativeTransportReset)(error) ||
  portNotReady(error) ||
  (error._tag === "RpcCallError" &&
    Predicate.hasProperty(error, "cause") &&
    portNotReady(error.cause));

/**
 * A reset of the connection to the port of a running instance. The fetch
 * adapter of Alchemy turns the rejected native fetch into a defect, so the
 * reset skips the typed retry. This error gives the reset back to the retry.
 */
class NativeTransportReset extends Schema.TaggedError<NativeTransportReset>()(
  "@isagentready/api/NativeTransportReset",
  { message: Schema.String },
) {}

const nativeTransportReset = (defect: unknown): NativeTransportReset | undefined =>
  nativeRetryable(defect) ? new NativeTransportReset({ message: defect.message }) : undefined;

/**
 * Turns a cause that holds only a native transient rejection into a typed
 * failure. An interruption, a typed failure and any other defect stay as
 * they are.
 */
const liftNativeReset = <E>(
  cause: Cause.Cause<E>,
): Effect.Effect<never, E | NativeTransportReset> => {
  const [only, ...rest] = cause.reasons;
  const reset =
    only !== undefined && rest.length === 0 && Cause.isDieReason(only)
      ? nativeTransportReset(only.defect)
      : undefined;
  return reset === undefined ? Effect.failCause(cause) : Effect.fail(reset);
};

/** The part of a container that the start uses. */
interface Startable<E1 extends Failure, E2 extends Failure, R> {
  readonly start: (options: {
    readonly enableInternet: boolean;
    readonly env: Record<string, string>;
  }) => Effect.Effect<unknown, E1, R>;
  readonly ready: () => Effect.Effect<unknown, E2, R>;
}

interface StartOptions {
  /** The V8 old space limit of the program. The default is 256 MiB. */
  readonly maxOldSpaceSizeMb?: number;
  /** The wait for the program after the start. The default is 30 seconds. */
  readonly readyTimeoutMs?: number;
}

/** Starts a container and waits for its program. A program that does not answer is destroyed. */
export const startRunner = <E1 extends Failure, E2 extends Failure, R, R2>(
  container: Startable<E1, E2, R>,
  destroy: Effect.Effect<void, never, R2>,
  { maxOldSpaceSizeMb = 256, readyTimeoutMs = READY_TIMEOUT_MS }: StartOptions = {},
): Effect.Effect<void, RunnerNotReady, R | R2> =>
  Effect.gen(function* () {
    yield* container
      .start({
        enableInternet: true,
        env: { NODE_OPTIONS: `--max-old-space-size=${maxOldSpaceSizeMb}` },
      })
      .pipe(
        Effect.mapError((error) => new RunnerNotReady({ reason: describeError(error) })),
        Effect.tapError(() => destroy),
      );
    yield* container.ready().pipe(
      Effect.catchCause(liftNativeReset),
      Effect.retry({ while: notReadyYet, schedule: Schedule.spaced(READY_RETRY) }),
      Effect.timeoutOrElse({
        duration: readyTimeoutMs,
        orElse: () => Effect.fail(new RunnerNotReady({ reason: "the runner did not answer" })),
      }),
      Effect.mapError((error) =>
        error._tag === "@isagentready/api/RunnerNotReady"
          ? new RunnerNotReady({ reason: "the runner did not answer" })
          : new RunnerNotReady({ reason: describeError(error) }),
      ),
      Effect.tapError(() => destroy),
    );
  });
