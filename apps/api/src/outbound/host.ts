/**
 * The program of the outbound host object. Every outbound call of the API
 * Worker goes to one named host object, so one warm runner instance serves
 * a batch of calls. The program:
 *
 * 1. refuses a call without a known purpose, or a call that its purpose does
 *    not allow (`policy.ts`);
 * 2. takes a slot of the rate limit of the destination host;
 * 3. starts the runner when it does not run, one start for all calls;
 * 4. sends the call with the limits of its purpose and a hard time limit;
 * 5. keeps the runner warm for the warm window after the last call. Then
 *    the alarm destroys the runner.
 *
 * `OutboundRunnerHost.ts` connects the program to the container and to the
 * storage of the Durable Object.
 */
import {
  DnsResolutionFailed,
  InvalidScheme,
  InvalidUrl,
  TransportError,
} from "@isagentready/outbound-transport/errors";
import {
  decodeWireCall,
  encodeWireCall,
  encodeWireOutcome,
  type WireCall,
  type WireCallJson,
  WireOutcome,
  type WireOutcomeJson,
} from "@isagentready/outbound-transport/wire";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { CounterStore } from "../scans/quota.ts";
import { RunnerNotReady } from "../scans/errors.ts";
import type { OutboundRunnerFailed } from "./errors.ts";
import { checkCall, type RefusalReason } from "./policy.ts";
import { HOST_RATE_LIMIT } from "./purposes.ts";
import { destinationHost, expireHostWindows, type RateLimit, takeHostSlot } from "./rateLimit.ts";

/** The runner container as the host program uses it. */
export interface OutboundRunnerPort<R> {
  readonly running: Effect.Effect<boolean, never, R>;
  /** Starts the container and waits for its program. */
  readonly start: Effect.Effect<void, RunnerNotReady, R>;
  readonly call: (call: WireCallJson) => Effect.Effect<unknown, OutboundRunnerFailed, R>;
  readonly destroy: Effect.Effect<void, never, R>;
}

/** The storage of the host object: the counters and the one alarm. */
interface HostStorage<R> extends CounterStore<R> {
  readonly getAlarm: Effect.Effect<number | null, never, R>;
  readonly setAlarm: (at: number) => Effect.Effect<void, never, R>;
}

export interface HostSettings {
  /** The time after the last call before the alarm destroys the runner. */
  readonly warmMs: number;
  /** The time limit of a call above the deadline of its purpose. */
  readonly callMarginMs: number;
  /** The longest wait for a started runner. */
  readonly readyWaitMs: number;
  readonly rate: RateLimit;
}

export const defaultHostSettings: HostSettings = {
  warmMs: 30_000,
  callMarginMs: 5_000,
  readyWaitMs: 20_000,
  rate: HOST_RATE_LIMIT,
};

/** The answer of the host: the outcome and the measured times of the call. */
export interface HostAnswer {
  readonly outcome: WireOutcomeJson;
  /** The start of a new runner instance for this call, or `null` when one was warm. */
  readonly startMs: number | null;
  /** The call to the runner, or `null` when the host refused the call. */
  readonly callMs: number | null;
}

/** The latest measured times, at most `STATS_SIZE` of each. */
export interface HostStats {
  readonly starts: ReadonlyArray<number>;
  /** The waits of the starts that gave no ready runner. */
  readonly failedStarts: ReadonlyArray<number>;
  readonly calls: ReadonlyArray<number>;
}

interface OutboundHost<R> {
  readonly call: (request: {
    readonly purpose: unknown;
    readonly call: unknown;
  }) => Effect.Effect<HostAnswer, never, R>;
  readonly alarm: Effect.Effect<void, never, R>;
  readonly stats: Effect.Effect<HostStats>;
}

const STATS_SIZE = 200;
const LAST_CALL_KEY = "warm:last";
/** The deadline of a URL check, which has no deadline of its own. */
const CHECK_DEADLINE_MS = 10_000;
const START_RETRY = "1 second";

/** The exact transport error of a refused URL, when the reason has one. */
const urlError = (reason: RefusalReason): InvalidUrl | InvalidScheme | undefined =>
  reason === "invalid_url"
    ? new InvalidUrl()
    : reason === "scheme_not_allowed"
      ? new InvalidScheme()
      : undefined;

/**
 * The outcome of a refusal, in the error form of the call. A call that did
 * not decode gets the form of a request.
 */
const refusalOutcome = (call: WireCall | undefined, reason: RefusalReason): WireOutcome => {
  if (typeof reason !== "string") {
    return { _tag: "RequestFailed", error: reason };
  }
  const tag = call?._tag ?? "Request";
  if (tag === "TcpReachable") {
    return { _tag: "Reachable", reachable: false };
  }
  const exact = urlError(reason);
  return tag === "Request"
    ? { _tag: "RequestFailed", error: exact ?? new TransportError({ reason }) }
    : { _tag: "DestinationFailed", error: exact ?? new DnsResolutionFailed() };
};

const decodeOutcome = (value: unknown): Effect.Effect<WireOutcome | undefined> =>
  Schema.decodeUnknownEffect(WireOutcome)(value).pipe(Effect.orElseSucceed(() => undefined));

const deadlineOf = (call: WireCall): number =>
  call._tag === "Request"
    ? (call.options.totalTimeoutMillis ?? CHECK_DEADLINE_MS)
    : CHECK_DEADLINE_MS;

const pushStat = (values: ReadonlyArray<number>, value: number): ReadonlyArray<number> =>
  Arr.takeRight([...values, value], STATS_SIZE);

/** Builds the host program on a runner and a storage. */
export const makeOutboundHost = <R>(
  runner: OutboundRunnerPort<R>,
  storage: HostStorage<R>,
  settings: HostSettings,
): Effect.Effect<OutboundHost<R>> =>
  Effect.gen(function* () {
    const lifecycleLock = yield* Semaphore.make(1);
    const counterLock = yield* Semaphore.make(1);
    const inFlight = yield* Ref.make(0);
    const stats = yield* Ref.make<HostStats>({ starts: [], failedStarts: [], calls: [] });

    const elapsedSince = (from: number): Effect.Effect<number> =>
      Effect.map(Clock.currentTimeMillis, (now) => now - from);

    /** Starts the runner when it does not run. The result is the start time, or `null`. */
    const ensureStarted: Effect.Effect<number | null, RunnerNotReady, R> =
      lifecycleLock.withPermits(1)(
        Effect.gen(function* () {
          if (yield* runner.running) {
            return null;
          }
          const startedAt = yield* Clock.currentTimeMillis;
          yield* runner.start.pipe(
            Effect.tapError(() => runner.destroy),
            Effect.retry({ schedule: Schedule.spaced(START_RETRY) }),
            Effect.timeoutOrElse({
              duration: settings.readyWaitMs,
              orElse: () =>
                Effect.andThen(
                  runner.destroy,
                  Effect.fail(new RunnerNotReady({ reason: "no outbound runner was ready" })),
                ),
            }),
            // A start that gives no ready runner is its own failure, not a failed call.
            Effect.tapError(() =>
              Effect.gen(function* () {
                const waitMs = yield* elapsedSince(startedAt);
                yield* Ref.update(stats, (current) => ({
                  ...current,
                  failedStarts: pushStat(current.failedStarts, waitMs),
                }));
                yield* Effect.logWarning("Outbound runner did not start").pipe(
                  Effect.annotateLogs({ waitMs, readyWaitMs: settings.readyWaitMs }),
                );
              }),
            ),
          );
          const startMs = yield* elapsedSince(startedAt);
          yield* Ref.update(stats, (current) => ({
            ...current,
            starts: pushStat(current.starts, startMs),
          }));
          return startMs;
        }),
      );

    /** Opens the warm window again: the alarm runs at its end. */
    const touch = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      yield* storage.put(LAST_CALL_KEY, now);
      yield* storage.setAlarm(now + settings.warmMs);
    });

    /** Sends an accepted call to the runner, with the deadline of its purpose and a margin. */
    const send = (call: WireCall) =>
      Effect.gen(function* () {
        yield* Ref.update(inFlight, (count) => count + 1);
        const startMs = yield* ensureStarted;
        const sentAt = yield* Clock.currentTimeMillis;
        const json = yield* encodeWireCall(call);
        const outcome = yield* runner.call(json).pipe(
          Effect.flatMap(decodeOutcome),
          Effect.timeoutOrElse({
            duration: deadlineOf(call) + settings.callMarginMs,
            orElse: () => Effect.undefined,
          }),
        );
        const callMs = yield* elapsedSince(sentAt);
        yield* Ref.update(stats, (current) => ({
          ...current,
          calls: pushStat(current.calls, callMs),
        }));
        return {
          outcome: outcome ?? refusalOutcome(call, "unavailable"),
          startMs,
          callMs,
        };
      }).pipe(
        Effect.orElseSucceed(() => ({
          outcome: refusalOutcome(call, "unavailable"),
          startMs: null,
          callMs: null,
        })),
        Effect.ensuring(
          Effect.andThen(
            touch,
            Ref.update(inFlight, (count) => count - 1),
          ),
        ),
      );

    const refused = (call: WireCall | undefined, reason: RefusalReason) =>
      Effect.map(encodeWireOutcome(refusalOutcome(call, reason)), (outcome) => ({
        outcome,
        startMs: null,
        callMs: null,
      }));

    const call = (request: { readonly purpose: unknown; readonly call: unknown }) =>
      Effect.gen(function* () {
        const decoded = yield* decodeWireCall(request.call);
        if (decoded === undefined) {
          return yield* refused(undefined, "invalid_call");
        }
        const checked = checkCall(request.purpose, decoded);
        if (Result.isFailure(checked)) {
          return yield* refused(decoded, checked.failure);
        }
        const accepted = checked.success;
        if (accepted._tag === "Request") {
          const allowed = yield* counterLock.withPermits(1)(
            Effect.flatMap(Clock.currentTimeMillis, (now) =>
              takeHostSlot(storage, {
                host: destinationHost(new URL(accepted.url)),
                now,
                limit: settings.rate,
              }),
            ),
          );
          if (!allowed) {
            return yield* refused(accepted, "rate_limited");
          }
        }
        const answer = yield* send(accepted);
        return { ...answer, outcome: yield* encodeWireOutcome(answer.outcome) };
      });

    /**
     * Destroys the runner at the end of the warm window, unless a call runs,
     * and deletes the rate windows that ended. It sets the next alarm when
     * one is needed.
     */
    const alarm = lifecycleLock.withPermits(1)(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const stored = yield* storage.get(LAST_CALL_KEY);
        const lastCall = typeof stored === "number" ? stored : null;
        const busy = (yield* Ref.get(inFlight)) > 0;
        const warmUntil = busy
          ? now + settings.warmMs
          : lastCall !== null && now < lastCall + settings.warmMs
            ? lastCall + settings.warmMs
            : null;
        if (warmUntil === null) {
          yield* storage.delete(LAST_CALL_KEY);
          yield* runner.destroy;
        }
        const windowEnd = yield* expireHostWindows(storage, {
          now,
          windowMs: settings.rate.windowMs,
        });
        const next = Arr.filter(
          [warmUntil ?? Number.NaN, windowEnd ?? Number.NaN],
          Number.isFinite,
        );
        if (next.length > 0) {
          yield* storage.setAlarm(Math.min(...next));
        }
      }),
    );

    return { call, alarm, stats: Ref.get(stats) };
  });
