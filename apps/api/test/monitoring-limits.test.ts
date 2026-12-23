import { describe, expect, it } from "@effect/vitest";
import {
  AccessRateLimiter,
  ConfirmationLimiter,
  Throttle,
} from "@isagentready/monitoring/Services";
import * as Arr from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import {
  admitOnce,
  expireSpans,
  peekSpan,
  refundSpan,
  SpanCounters,
  takeSpan,
} from "../src/monitoring/counters.ts";
import {
  accessBuckets,
  accessRateLimiterLayer,
  checkRecoveryLimit,
  confirmationLimiterLayer,
  recoveryBucketKey,
  throttleLayer,
} from "../src/monitoring/limits.ts";
import { memoryStore } from "./support/harness.ts";
import { memoryRequestQuota } from "./support/app.ts";
import { memoryCounters } from "./support/monitoring.ts";

const MINUTE = 60_000;
const HOUR = 3_600_000;

describe("window counters", () => {
  it.effect("count one window, refund a request and expire ended windows", () =>
    Effect.gen(function* () {
      const entries = new Map<string, unknown>();
      const store = memoryStore(entries);
      const request = { limit: 2, windowMs: MINUTE, now: 30_000 };
      expect(yield* takeSpan(store, { ...request, requestId: "a" })).toEqual({ _tag: "Allowed" });
      expect(yield* takeSpan(store, { ...request, requestId: "a" })).toEqual({ _tag: "Allowed" });
      expect(yield* takeSpan(store, { ...request, requestId: "b" })).toEqual({ _tag: "Allowed" });
      expect(yield* takeSpan(store, { ...request, requestId: "c" })).toEqual({
        _tag: "Denied",
        retryAfterSeconds: 30,
      });
      expect(yield* peekSpan(store, request)).toEqual({ _tag: "Denied", retryAfterSeconds: 30 });
      yield* refundSpan(store, "b");
      expect(yield* peekSpan(store, request)).toEqual({ _tag: "Allowed" });
      expect(yield* expireSpans(store, 59_999)).toBe(60_000);
      expect(yield* expireSpans(store, 60_000)).toBeUndefined();
      expect(entries.size).toBe(0);
    }),
  );

  it.effect("admit a key once per window from the first admission", () =>
    Effect.gen(function* () {
      const entries = new Map<string, unknown>();
      const store = memoryStore(entries);
      expect(yield* admitOnce(store, { windowMs: 300_000, now: 1_000 })).toBe(true);
      expect(yield* admitOnce(store, { windowMs: 300_000, now: 300_999 })).toBe(false);
      expect(yield* expireSpans(store, 2_000)).toBe(301_000);
      expect(yield* admitOnce(store, { windowMs: 300_000, now: 301_000 })).toBe(true);
    }),
  );
});

describe("the monitoring limits", () => {
  it.effect("allows 3 recovery requests per site per hour", () =>
    Effect.gen(function* () {
      const stores = new Map<string, Map<string, unknown>>();
      const check = checkRecoveryLimit("site-1").pipe(Effect.provide(memoryRequestQuota(stores)));
      yield* TestClock.setTime(10 * HOUR + 1_000);
      yield* check;
      yield* check;
      yield* check;
      const denied = yield* Effect.flip(check);
      expect(denied.retryAfterSeconds).toBe(3599);
      // Elixir: the URL-safe base64 of the SHA-256 of the raw id, without padding.
      expect([...stores.keys()]).toEqual([yield* recoveryBucketKey("site-1")]);
      expect(yield* recoveryBucketKey("site-1")).toMatch(/^monitoring_recovery:site:[\w-]{43}$/u);
    }),
  );

  it("names the six buckets of the access limit in key order", () => {
    const buckets = accessBuckets(new Uint8Array([251, 255]), "203.0.113.9");
    expect(Arr.map(buckets, (bucket) => [bucket.key, bucket.limit, bucket.windowMs])).toEqual([
      ["monitoring_access:day:email:-_8", 10, 86_400_000],
      ["monitoring_access:day:ip:203.0.113.9", 10, 86_400_000],
      ["monitoring_access:hour:email:-_8", 5, 3_600_000],
      ["monitoring_access:hour:ip:203.0.113.9", 5, 3_600_000],
      ["monitoring_access:resend:email:-_8", 1, 60_000],
      ["monitoring_access:resend:ip:203.0.113.9", 1, 60_000],
    ]);
  });

  it.effect("refuses a second access request within a minute and counts nothing for it", () =>
    Effect.gen(function* () {
      const stores = new Map<string, Map<string, unknown>>();
      const check = (ip: string) =>
        Effect.flatMap(Effect.service(AccessRateLimiter), (limiter) =>
          limiter.check({ emailDigest: new Uint8Array([1]), scope: "workspace", ip }),
        ).pipe(
          Effect.provide(
            accessRateLimiterLayer.pipe(
              Layer.provide(Layer.merge(memoryCounters(stores), SecureRandom.layerWebCrypto)),
            ),
          ),
        );
      yield* TestClock.setTime(1_000 * MINUTE + 10_000);
      yield* check("203.0.113.1");
      const denied = yield* Effect.flip(check("203.0.113.2"));
      expect(denied.retryAfterSeconds).toBe(50);
      // The denied request gave its units of the day and hour buckets back.
      const dayEmail = stores.get("monitoring_access:day:email:AQ");
      expect(
        Arr.filter([...(dayEmail?.entries() ?? [])], ([key]) => Str.startsWith("span:")(key)),
      ).toEqual([[`span:${86_400_000}`, 1]]);
      yield* TestClock.adjust(MINUTE);
      yield* check("203.0.113.2");
    }),
  );

  it.effect("limits the channel confirmations of a mailbox and of a site", () =>
    Effect.gen(function* () {
      const stores = new Map<string, Map<string, unknown>>();
      const take = (siteId: string, emailKey: string) =>
        Effect.flatMap(Effect.service(ConfirmationLimiter), (limiter) =>
          limiter.take({ siteId, emailKey }),
        ).pipe(
          Effect.provide(
            confirmationLimiterLayer.pipe(
              Layer.provide(Layer.merge(memoryCounters(stores), SecureRandom.layerWebCrypto)),
            ),
          ),
        );
      yield* TestClock.setTime(48 * HOUR + 1_000);
      // Other sites and other tags count for the same mailbox.
      for (const index of Arr.range(1, 5)) {
        yield* take(`site-${index}`, `alerts+${index}@example.com`);
      }
      const denied = yield* Effect.flip(take("site-1", "alerts@example.com"));
      expect(denied.retryAfterSeconds).toBe(3599);
      expect(Arr.filter([...stores.keys()], Str.includes("example.com"))).toEqual([]);
      yield* TestClock.adjust(HOUR);
      const unit = yield* take("site-1", "alerts@example.com");
      yield* unit.giveBack;
      // The refused unit and the returned unit do not count: site-1 has 19 left.
      for (const index of Arr.range(1, 19)) {
        yield* take("site-1", `person${index}@example.com`);
      }
      const full = yield* Effect.flip(take("site-1", "last@example.com"));
      expect(full.retryAfterSeconds).toBe(23 * 3600 - 1);
      // The refused request returned its unit of the mailbox, so 5 are left.
      for (const _ of Arr.range(1, 5)) {
        yield* take("site-2", "last@example.com");
      }
    }),
  );

  it.effect("returns the unit of a site when the counter of the mailbox fails", () =>
    Effect.gen(function* () {
      const refunded = yield* Ref.make<ReadonlyArray<string>>([]);
      const counters = Layer.succeed(SpanCounters, {
        take: () => Effect.succeed({ _tag: "Allowed" as const }),
        peek: () => Effect.succeed({ _tag: "Allowed" as const }),
        admit: () => Effect.succeed(true),
        refund: (key) =>
          Str.includes(":mailbox:")(key)
            ? Effect.die("counter unavailable")
            : Ref.update(refunded, Arr.append(key)),
      });
      const unit = yield* Effect.flatMap(Effect.service(ConfirmationLimiter), (limiter) =>
        limiter.take({ siteId: "site-1", emailKey: "alerts@example.com" }),
      ).pipe(
        Effect.provide(
          confirmationLimiterLayer.pipe(
            Layer.provide(Layer.merge(counters, SecureRandom.layerWebCrypto)),
          ),
        ),
      );
      yield* unit.giveBack;
      expect(yield* Ref.get(refunded)).toEqual(["monitoring_confirmation:site:site-1"]);
    }),
  );

  it.effect("throttles a key per window", () =>
    Effect.gen(function* () {
      const stores = new Map<string, Map<string, unknown>>();
      const admit = (key: string) =>
        Effect.flatMap(Effect.service(Throttle), (throttle) => throttle.admit(key, 300_000)).pipe(
          Effect.provide(throttleLayer.pipe(Layer.provide(memoryCounters(stores)))),
        );
      expect(yield* admit("monitoring-recovery:a")).toBe(true);
      expect(yield* admit("monitoring-recovery:a")).toBe(false);
      expect(yield* admit("monitoring-recovery:b")).toBe(true);
      expect([...stores.keys()]).toEqual([
        "throttle:monitoring-recovery:a",
        "throttle:monitoring-recovery:b",
      ]);
    }),
  );
});
