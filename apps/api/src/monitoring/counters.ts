/**
 * Fixed-window counters of any length, and a gate that admits a key once per
 * window. The monitoring limits use them on the quota Durable Objects of the
 * scan pipeline (`ScanQuotaCounter`): one object per bucket key.
 *
 * Storage keys of one object:
 * - `span:<end>`: the count of the window that ends at `<end>` (epoch ms);
 * - `span-request:<request id>`: the window of a taken unit, for a refund;
 * - `admit-until`: the end of the window of an admitted key.
 *
 * A window starts at a multiple of its length since the epoch, as the
 * windows of `RateLimit.durable_bucket_state/3` do.
 */
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import type { CounterStore } from "../scans/quota.ts";

/** The answer of one window counter. */
export type SpanResult =
  | { readonly _tag: "Allowed" }
  | { readonly _tag: "Denied"; readonly retryAfterSeconds: number };

interface SpanRequest {
  readonly limit: number;
  readonly windowMs: number;
  readonly now: number;
}

const SPAN = "span:";
const SPAN_REQUEST = "span-request:";
const ADMIT_UNTIL = "admit-until";

const windowEnd = (now: number, windowMs: number): number =>
  (Math.floor(now / windowMs) + 1) * windowMs;

const readNumber = <R>(store: CounterStore<R>, key: string): Effect.Effect<number, never, R> =>
  Effect.map(store.get(key), (value) =>
    typeof value === "number" && Number.isFinite(value) ? value : 0,
  );

/** `max(DateTime.diff(expires_at, now, :second), 1)` of `check_durable_buckets/2`. */
const retryAfter = (end: number, now: number): number =>
  Math.max(Math.floor((end - now) / 1000), 1);

/** The answer for the current window, without a write. */
export const peekSpan = <R>(
  store: CounterStore<R>,
  request: SpanRequest,
): Effect.Effect<SpanResult, never, R> => {
  const end = windowEnd(request.now, request.windowMs);
  return Effect.map(readNumber(store, `${SPAN}${end}`), (count): SpanResult =>
    count >= request.limit
      ? { _tag: "Denied", retryAfterSeconds: retryAfter(end, request.now) }
      : { _tag: "Allowed" },
  );
};

/**
 * Takes one unit of the current window when the count is below the limit.
 * A second call with the same request id takes nothing more.
 */
export const takeSpan = <R>(
  store: CounterStore<R>,
  request: SpanRequest & { readonly requestId: string },
): Effect.Effect<SpanResult, never, R> =>
  Effect.gen(function* () {
    if ((yield* store.get(`${SPAN_REQUEST}${request.requestId}`)) !== undefined) {
      return { _tag: "Allowed" } as const;
    }
    const end = windowEnd(request.now, request.windowMs);
    const count = yield* readNumber(store, `${SPAN}${end}`);
    if (count >= request.limit) {
      return { _tag: "Denied", retryAfterSeconds: retryAfter(end, request.now) } as const;
    }
    yield* store.put(`${SPAN}${end}`, count + 1);
    yield* store.put(`${SPAN_REQUEST}${request.requestId}`, end);
    return { _tag: "Allowed" } as const;
  });

/** Gives back the unit of a request. */
export const refundSpan = <R>(
  store: CounterStore<R>,
  requestId: string,
): Effect.Effect<void, never, R> =>
  Effect.gen(function* () {
    const end = yield* store.get(`${SPAN_REQUEST}${requestId}`);
    if (typeof end !== "number") {
      return;
    }
    const count = yield* readNumber(store, `${SPAN}${end}`);
    yield* store.put(`${SPAN}${end}`, Math.max(count - 1, 0));
    yield* store.delete(`${SPAN_REQUEST}${requestId}`);
  });

/**
 * Admits the key of this object once per window from the first admission,
 * as the `unique` period of an Oban job.
 */
export const admitOnce = <R>(
  store: CounterStore<R>,
  request: { readonly windowMs: number; readonly now: number },
): Effect.Effect<boolean, never, R> =>
  Effect.gen(function* () {
    const until = yield* readNumber(store, ADMIT_UNTIL);
    if (until > request.now) {
      return false;
    }
    yield* store.put(ADMIT_UNTIL, request.now + request.windowMs);
    return true;
  });

const endOf = (key: string): number => Number(Str.slice(SPAN.length)(key));

/**
 * Deletes the windows and the admissions that ended. Returns the next end
 * of a stored window or admission, for the next alarm, or `undefined`.
 */
export const expireSpans = <R>(
  store: CounterStore<R>,
  now: number,
): Effect.Effect<number | undefined, never, R> =>
  Effect.gen(function* () {
    const spans = yield* store.keys(SPAN);
    yield* Effect.forEach(
      Arr.filter(spans, (key) => endOf(key) <= now),
      store.delete,
      { discard: true },
    );
    const requests = yield* store.keys(SPAN_REQUEST);
    const ends: Array<number> = [];
    for (const key of requests) {
      const end = yield* store.get(key);
      if (typeof end === "number" && end > now) {
        ends.push(end);
      } else {
        yield* store.delete(key);
      }
    }
    const until = yield* readNumber(store, ADMIT_UNTIL);
    if (until !== 0 && until <= now) {
      yield* store.delete(ADMIT_UNTIL);
    }
    const pending = [
      ...Arr.filter(Arr.map(spans, endOf), (end) => end > now),
      ...ends,
      ...(until > now ? [until] : []),
    ];
    return Arr.isReadonlyArrayNonEmpty(pending) ? Math.min(...pending) : undefined;
  });

/** One bucket of a window limit. */
export interface SpanBucket {
  readonly key: string;
  readonly limit: number;
  readonly windowMs: number;
}

/** The window counters and the admission gate, one Durable Object per key. */
export class SpanCounters extends Context.Service<
  SpanCounters,
  {
    readonly take: (bucket: SpanBucket, requestId: string) => Effect.Effect<SpanResult>;
    readonly peek: (bucket: SpanBucket) => Effect.Effect<SpanResult>;
    readonly refund: (bucketKey: string, requestId: string) => Effect.Effect<void>;
    readonly admit: (key: string, windowMs: number) => Effect.Effect<boolean>;
  }
>()("@isagentready/api/SpanCounters") {}
