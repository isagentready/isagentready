/**
 * Each counter uses the windows of `quota.ts` or `monitoring/counters.ts`.
 * Its alarm removes expired windows and deletes the object when no value stays.
 * `ScanQuotaCounter.ts` connects the program to the storage of the Durable Object.
 */
import * as Effect from "effect/Effect";
import {
  admitOnce,
  expireSpans,
  peekSpan,
  refundSpan,
  type SpanResult,
  takeSpan,
} from "../monitoring/counters.ts";
import {
  type AtomicCounterStore,
  consume,
  type ConsumeResult,
  type CounterStore,
  DAY_MS,
  expire,
  hit,
  type HitResult,
  HOUR_MS,
  refund,
} from "./quota.ts";

/** The storage of the counter object: the counters, the transactions and the one alarm. */
interface QuotaCounterStorage<R> extends CounterStore<R>, AtomicCounterStore<R> {
  readonly getAlarm: Effect.Effect<number | null, never, R>;
  readonly setAlarm: (at: number) => Effect.Effect<void, never, R>;
  /** Deletes the values, the alarm and the metadata of the object. */
  readonly deleteAll: Effect.Effect<void, never, R>;
}

interface ReservationRequest {
  readonly requestId: string;
  readonly units: number;
  readonly limit: number;
}

export interface QuotaCounterCalls<R> {
  readonly consume: (request: ReservationRequest) => Effect.Effect<ConsumeResult, never, R>;
  /** An older object must reject this call because it only supports hourly scan limits. */
  readonly consumeDay: (
    request: ReservationRequest & { readonly day: number },
  ) => Effect.Effect<ConsumeResult, never, R>;
  readonly refund: (requestId: string) => Effect.Effect<void, never, R>;
  /**
   * `refund` for a caller that repeats a failed call. It has its own name:
   * during a deploy, an object of the earlier version must fail this call.
   */
  readonly refundOnce: (requestId: string) => Effect.Effect<void, never, R>;
  readonly hit: (request: { readonly limit: number }) => Effect.Effect<HitResult, never, R>;
  readonly takeSpan: (request: {
    readonly requestId: string;
    readonly limit: number;
    readonly windowMs: number;
  }) => Effect.Effect<SpanResult, never, R>;
  readonly peekSpan: (request: {
    readonly limit: number;
    readonly windowMs: number;
  }) => Effect.Effect<SpanResult, never, R>;
  readonly refundSpan: (requestId: string) => Effect.Effect<void, never, R>;
  readonly admit: (request: { readonly windowMs: number }) => Effect.Effect<boolean, never, R>;
}

interface QuotaCounter<R> extends QuotaCounterCalls<R> {
  readonly alarm: () => Effect.Effect<void, never, R>;
}

export const makeQuotaCounter = <R>(
  storage: QuotaCounterStorage<R>,
  currentTimeMillis: Effect.Effect<number>,
): QuotaCounter<R> => {
  const giveBack = (requestId: string): Effect.Effect<void, never, R> => refund(storage, requestId);

  /** Sets the alarm to `time` when no earlier alarm is set. */
  const scheduleAt = (time: number): Effect.Effect<void, never, R> =>
    Effect.gen(function* () {
      const alarm = yield* storage.getAlarm;
      if (alarm === null || alarm > time) {
        yield* storage.setAlarm(time);
      }
    });

  /** The alarm runs after the current hour and deletes the old windows. */
  const scheduleExpiry = (now: number): Effect.Effect<void, never, R> =>
    scheduleAt((Math.floor(now / HOUR_MS) + 1) * HOUR_MS + 60_000);

  /** The alarm after a window or an admission that ends at `end`. */
  const scheduleSpanExpiry = (end: number): Effect.Effect<void, never, R> =>
    scheduleAt(end + 1_000);

  return {
    consume: (request) =>
      Effect.gen(function* () {
        const now = yield* currentTimeMillis;
        const result = yield* consume(storage, { ...request, now });
        if (result._tag === "Allowed") {
          yield* scheduleExpiry(now);
        }
        return result;
      }),
    consumeDay: (request) =>
      Effect.gen(function* () {
        const now = yield* currentTimeMillis;
        const result = yield* consume(storage, { ...request, now });
        if (result._tag === "Allowed" && (yield* storage.getAlarm) === null) {
          const end = (request.day + 1) * DAY_MS;
          yield* storage.put("day-end", end);
          yield* storage.setAlarm(end + 1_000);
        }
        return result;
      }),
    refund: giveBack,
    refundOnce: giveBack,
    hit: (request) =>
      Effect.gen(function* () {
        const now = yield* currentTimeMillis;
        const result = yield* hit(storage, { limit: request.limit, now });
        if (result._tag === "Allowed") {
          yield* scheduleExpiry(now);
        }
        return result;
      }),
    takeSpan: (request) =>
      Effect.gen(function* () {
        const now = yield* currentTimeMillis;
        const result = yield* takeSpan(storage, { ...request, now });
        if (result._tag === "Allowed") {
          yield* scheduleSpanExpiry((Math.floor(now / request.windowMs) + 1) * request.windowMs);
        }
        return result;
      }),
    peekSpan: (request) =>
      Effect.flatMap(currentTimeMillis, (now) => peekSpan(storage, { ...request, now })),
    refundSpan: (requestId) => refundSpan(storage, requestId),
    admit: (request) =>
      Effect.gen(function* () {
        const now = yield* currentTimeMillis;
        const admitted = yield* admitOnce(storage, { windowMs: request.windowMs, now });
        if (admitted) {
          yield* scheduleSpanExpiry(now + request.windowMs);
        }
        return admitted;
      }),
    alarm: () =>
      Effect.gen(function* () {
        const now = yield* currentTimeMillis;
        // A daily object holds only one day. Remove it without a read for each reservation.
        const end = yield* storage.get("day-end");
        if (typeof end === "number") {
          return yield* now >= end ? storage.deleteAll : scheduleSpanExpiry(end);
        }
        // A request in the first minute of an hour keeps the alarm of the hour before. That alarm
        // runs here, so the window of the current hour needs its own alarm.
        if (yield* expire(storage, now)) {
          yield* scheduleExpiry(now);
        }
        const next = yield* expireSpans(storage, now);
        if (next !== undefined) {
          yield* scheduleSpanExpiry(next);
        }
        // The object of a client address exists until its storage is empty. A deleted value leaves
        // metadata there. Only `deleteAll` removes the metadata.
        if ((yield* storage.keys("")).length === 0) {
          yield* storage.deleteAll;
        }
      }),
  };
};
