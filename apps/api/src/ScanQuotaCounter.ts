import * as Cloudflare from "@alchemy.run/cloudflare";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import { quotaClock } from "./config/quotaClock.ts";
import { atomicCounterStoreOf, counterStoreOf } from "./counterStore.ts";
import {
  admitOnce,
  expireSpans,
  peekSpan,
  refundSpan,
  type SpanResult,
  takeSpan,
} from "./monitoring/counters.ts";
import {
  consume,
  type ConsumeResult,
  expire,
  hit,
  type HitResult,
  HOUR_MS,
  refund,
} from "./scans/quota.ts";

/**
 * The counters of one quota bucket. The object name is the bucket key: a
 * scan bucket (`scan:<ip>`, `scan_session:<id>` and others) or a request
 * bucket of the API (`api:<ip>`, `mcp:<ip>`, `discovery:<ip>`,
 * `badge:<ip>`), a window bucket of monitoring (`monitoring_access:...`) or
 * a throttle key (`throttle:...`). The object runs one call at a time, so
 * two requests cannot both take the last unit.
 */
export class ScanQuotaCounter extends Cloudflare.DurableObject<
  ScanQuotaCounter,
  {
    consume: (request: {
      readonly requestId: string;
      readonly units: number;
      readonly limit: number;
    }) => Effect.Effect<ConsumeResult, never, RuntimeContext>;
    refund: (requestId: string) => Effect.Effect<void, never, RuntimeContext>;
    /**
     * `refund` for a caller that repeats a failed call. It has its own name:
     * during a deploy, an object of the earlier version must fail this call.
     */
    refundOnce: (requestId: string) => Effect.Effect<void, never, RuntimeContext>;
    hit: (request: { readonly limit: number }) => Effect.Effect<HitResult, never, RuntimeContext>;
    takeSpan: (request: {
      readonly requestId: string;
      readonly limit: number;
      readonly windowMs: number;
    }) => Effect.Effect<SpanResult, never, RuntimeContext>;
    peekSpan: (request: {
      readonly limit: number;
      readonly windowMs: number;
    }) => Effect.Effect<SpanResult, never, RuntimeContext>;
    refundSpan: (requestId: string) => Effect.Effect<void, never, RuntimeContext>;
    admit: (request: {
      readonly windowMs: number;
    }) => Effect.Effect<boolean, never, RuntimeContext>;
  }
>()("ScanQuotaCounter") {}

const counterContext = Effect.all([Cloudflare.DurableObjectState, quotaClock]);

export const ScanQuotaCounterLive = ScanQuotaCounter.make(
  Effect.map(counterContext, ([state, clock]) =>
    Effect.sync(() => {
      const store = counterStoreOf(state.storage);
      const giveBack = (requestId: string) =>
        refund(atomicCounterStoreOf(state.storage), requestId);

      /** Sets the alarm to `time` when no earlier alarm is set. */
      const scheduleAt = (time: number) =>
        Effect.gen(function* () {
          const alarm = yield* state.storage.getAlarm();
          if (alarm === null || alarm === undefined || alarm > time) {
            yield* state.storage.setAlarm(time);
          }
        });

      /** The alarm runs after the current hour and deletes the old windows. */
      const scheduleExpiry = (now: number) =>
        scheduleAt((Math.floor(now / HOUR_MS) + 1) * HOUR_MS + 60_000);

      /** The alarm after a window or an admission that ends at `end`. */
      const scheduleSpanExpiry = (end: number) => scheduleAt(end + 1_000);

      return {
        consume: (request: {
          readonly requestId: string;
          readonly units: number;
          readonly limit: number;
        }) =>
          Effect.gen(function* () {
            const now = yield* clock.currentTimeMillis;
            const result = yield* consume(store, { ...request, now });
            if (result._tag === "Allowed") {
              yield* scheduleExpiry(now);
            }
            return result;
          }),
        refund: giveBack,
        refundOnce: giveBack,
        hit: (request: { readonly limit: number }) =>
          Effect.gen(function* () {
            const now = yield* clock.currentTimeMillis;
            const result = yield* hit(store, { limit: request.limit, now });
            if (result._tag === "Allowed") {
              yield* scheduleExpiry(now);
            }
            return result;
          }),
        takeSpan: (request: {
          readonly requestId: string;
          readonly limit: number;
          readonly windowMs: number;
        }) =>
          Effect.gen(function* () {
            const now = yield* clock.currentTimeMillis;
            const result = yield* takeSpan(store, { ...request, now });
            if (result._tag === "Allowed") {
              yield* scheduleSpanExpiry(
                (Math.floor(now / request.windowMs) + 1) * request.windowMs,
              );
            }
            return result;
          }),
        peekSpan: (request: { readonly limit: number; readonly windowMs: number }) =>
          Effect.flatMap(clock.currentTimeMillis, (now) => peekSpan(store, { ...request, now })),
        refundSpan: (requestId: string) => refundSpan(store, requestId),
        admit: (request: { readonly windowMs: number }) =>
          Effect.gen(function* () {
            const now = yield* clock.currentTimeMillis;
            const admitted = yield* admitOnce(store, { windowMs: request.windowMs, now });
            if (admitted) {
              yield* scheduleSpanExpiry(now + request.windowMs);
            }
            return admitted;
          }),
        alarm: () =>
          Effect.gen(function* () {
            const now = yield* clock.currentTimeMillis;
            yield* expire(store, now);
            const next = yield* expireSpans(store, now);
            if (next !== undefined) {
              yield* scheduleSpanExpiry(next);
            }
          }),
      };
    }),
  ),
);
