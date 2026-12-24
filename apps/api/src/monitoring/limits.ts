/**
 * The rate limits of monitoring on the quota Durable Objects. Ports of
 * `RateLimit.check_monitoring_recovery/1`, `RateLimit.check_monitoring_access/3`
 * and the Oban `unique` periods (`Throttle`).
 */
import { mailboxOf } from "@isagentready/email-address";
import { LimitUnavailable, RateLimited } from "@isagentready/monitoring/Errors";
import {
  AccessRateLimiter,
  ConfirmationLimiter,
  Throttle,
} from "@isagentready/monitoring/Services";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import { RequestQuota } from "../http/frame/rateLimit.ts";
import { type SpanBucket, SpanCounters } from "./counters.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** The limits of `@default_limits` of `RateLimit`. */
export const monitoringLimits = {
  recoveriesPerSitePerHour: 3,
  accessResendsPerMinute: 1,
  accessRequestsPerHour: 5,
  accessRequestsPerDay: 10,
  /** The confirmation e-mails to one mailbox, for all sites. */
  confirmationsPerMailboxPerHour: 5,
  /** A site has at most 10 channels, so an owner can fill each place two times a day. */
  confirmationsPerSitePerDay: 20,
} as const;

/** The SHA-256 of a text for a bucket key, so a key holds no address. */
export const sha256Base64Url = (text: string): Effect.Effect<string> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
    (digest) => Base64Url.encode(new Uint8Array(digest)),
  );

/** The bucket key of `check_monitoring_recovery/1`: the SHA-256 of the raw site id. */
export const recoveryBucketKey = (siteId: string): Effect.Effect<string> =>
  Effect.map(sha256Base64Url(siteId), (key) => `monitoring_recovery:site:${key}`);

/**
 * `check_monitoring_recovery/1`: 3 requests per site per hour, counted in
 * the hourly request buckets of the frame. A denial gives the seconds to the
 * end of the window.
 */
export const checkRecoveryLimit = (
  siteId: string,
): Effect.Effect<void, RateLimited, RequestQuota> =>
  Effect.gen(function* () {
    const quota = yield* RequestQuota;
    const result = yield* quota.hit(
      yield* recoveryBucketKey(siteId),
      monitoringLimits.recoveriesPerSitePerHour,
    );
    if (result._tag === "Denied") {
      return yield* new RateLimited({ retryAfterSeconds: result.retryAfterSeconds });
    }
  });

const byKey = Order.mapInput(Order.String, (bucket: SpanBucket) => bucket.key);

/**
 * The six buckets of `check_monitoring_access/3`, sorted by key: the e-mail
 * digest and the address, each per minute, per hour and per day. Elixir
 * ignores the scope argument; so does this port.
 */
export const accessBuckets = (emailDigest: Uint8Array, ip: string): ReadonlyArray<SpanBucket> => {
  const emailKey = Base64Url.encode(emailDigest);
  const windows = [
    { name: "resend", windowMs: MINUTE_MS, limit: monitoringLimits.accessResendsPerMinute },
    { name: "hour", windowMs: HOUR_MS, limit: monitoringLimits.accessRequestsPerHour },
    { name: "day", windowMs: DAY_MS, limit: monitoringLimits.accessRequestsPerDay },
  ];
  return Arr.sort(
    Arr.flatMap(windows, ({ name, windowMs, limit }) => [
      { key: `monitoring_access:${name}:email:${emailKey}`, windowMs, limit },
      { key: `monitoring_access:${name}:ip:${ip}`, windowMs, limit },
    ]),
    byKey,
  );
};

/** A counter that fails, but not an interrupted request. */
const counterFailed = (cause: Cause.Cause<never>): boolean => !Cause.hasInterruptsOnly(cause);

/** The log line of a failed counter call. It holds no bucket key and no error text. */
const logCounterFailure = (operation: "take" | "peek" | "refund"): Effect.Effect<void> =>
  Effect.logWarning("Window counter failed").pipe(
    Effect.annotateLogs({ operation, reason: "counter_unavailable" }),
  );

/**
 * Gives the unit of one bucket back. The counter does this at most one time
 * for a request id, so a retry is safe. A failure keeps the unit spent and does
 * not change the answer of the request.
 */
const giveBackUnit = (
  counters: SpanCounters["Service"],
  key: string,
  requestId: string,
): Effect.Effect<void> =>
  counters.refund(key, requestId).pipe(
    Effect.sandbox,
    Effect.retry({ times: 2 }),
    Effect.catch(() => logCounterFailure("refund")),
    Effect.uninterruptible,
  );

const giveBackAll = (
  counters: SpanCounters["Service"],
  buckets: ReadonlyArray<SpanBucket>,
  requestId: string,
): Effect.Effect<void> =>
  Effect.forEach(buckets, ({ key }) => giveBackUnit(counters, key, requestId), { discard: true });

/** The wait of a full bucket, or 0. A failed counter adds no wait. */
const waitOf = (counters: SpanCounters["Service"], bucket: SpanBucket): Effect.Effect<number> =>
  counters.peek(bucket).pipe(
    Effect.map((result) => (result._tag === "Denied" ? result.retryAfterSeconds : 0)),
    Effect.catchCauseIf(counterFailed, () => Effect.as(logCounterFailure("peek"), 0)),
  );

/**
 * Takes one unit of each bucket, in key order. When a bucket denies, the
 * buckets before it get their unit back, and the answer is the longest wait
 * of every full bucket, as `check_durable_buckets/2` gives. When a counter
 * fails or the request stops, each bucket gets its unit back. This includes
 * the failed bucket, because its counter can have the unit without an answer.
 */
const takeAll = (
  buckets: ReadonlyArray<SpanBucket>,
  requestId: string,
): Effect.Effect<void, RateLimited | LimitUnavailable, SpanCounters> =>
  Effect.gen(function* () {
    const counters = yield* SpanCounters;
    const takeEach = Effect.gen(function* () {
      for (const [index, bucket] of buckets.entries()) {
        const result = yield* counters
          .take(bucket, requestId)
          .pipe(
            Effect.catchCauseIf(counterFailed, () =>
              logCounterFailure("take").pipe(
                Effect.andThen(giveBackAll(counters, Arr.take(buckets, index + 1), requestId)),
                Effect.andThen(Effect.fail(new LimitUnavailable())),
              ),
            ),
          );
        if (result._tag === "Denied") {
          yield* giveBackAll(counters, Arr.take(buckets, index), requestId);
          const waits = yield* Effect.forEach(Arr.drop(buckets, index + 1), (other) =>
            waitOf(counters, other),
          );
          return yield* new RateLimited({
            retryAfterSeconds: Math.max(result.retryAfterSeconds, ...waits),
          });
        }
      }
    });
    yield* Effect.onInterrupt(takeEach, () => giveBackAll(counters, buckets, requestId));
  });

/** `AccessRateLimiter` on the window counters. */
export const accessRateLimiterLayer: Layer.Layer<
  AccessRateLimiter,
  never,
  SpanCounters | SecureRandom.SecureRandom
> = Layer.effect(
  AccessRateLimiter,
  Effect.map(Effect.context<SpanCounters | SecureRandom.SecureRandom>(), (context) =>
    AccessRateLimiter.of({
      check: (input) =>
        Effect.flatMap(
          Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4()),
          (requestId) => takeAll(accessBuckets(input.emailDigest, input.ip), requestId),
        ).pipe(
          // An access request without its limit stays a server error.
          Effect.catchTag("@isagentready/monitoring/LimitUnavailable", Effect.die),
          Effect.provideContext(context),
        ),
    }),
  ),
);

/** The buckets of a channel confirmation, sorted by key. */
const confirmationBuckets = (
  siteId: string,
  emailKey: string,
): Effect.Effect<ReadonlyArray<SpanBucket>> =>
  Effect.map(sha256Base64Url(mailboxOf(emailKey)), (mailbox) => [
    {
      key: `monitoring_confirmation:mailbox:${mailbox}`,
      windowMs: HOUR_MS,
      limit: monitoringLimits.confirmationsPerMailboxPerHour,
    },
    {
      key: `monitoring_confirmation:site:${siteId}`,
      windowMs: DAY_MS,
      limit: monitoringLimits.confirmationsPerSitePerDay,
    },
  ]);

/** `ConfirmationLimiter` on the window counters. */
export const confirmationLimiterLayer: Layer.Layer<
  ConfirmationLimiter,
  never,
  SpanCounters | SecureRandom.SecureRandom
> = Layer.effect(
  ConfirmationLimiter,
  Effect.map(Effect.context<SpanCounters | SecureRandom.SecureRandom>(), (context) =>
    ConfirmationLimiter.of({
      take: (input) =>
        Effect.gen(function* () {
          const counters = yield* SpanCounters;
          const requestId = yield* (yield* SecureRandom.SecureRandom).uuidV4();
          const buckets = yield* confirmationBuckets(input.siteId, input.emailKey);
          yield* takeAll(buckets, requestId);
          return {
            giveBack: giveBackAll(counters, buckets, requestId),
          };
        }).pipe(Effect.provideContext(context)),
    }),
  ),
);

/** `Throttle` on the admission gate of the counters: one object per key. */
export const throttleLayer: Layer.Layer<Throttle, never, SpanCounters> = Layer.effect(
  Throttle,
  Effect.map(Effect.service(SpanCounters), (counters) =>
    Throttle.of({ admit: (key, windowMs) => counters.admit(`throttle:${key}`, windowMs) }),
  ),
);
