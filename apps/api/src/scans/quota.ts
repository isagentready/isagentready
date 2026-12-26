/**
 * The scan quota uses fixed hours and UTC days. Port of the scan part of
 * `Isagentready.RateLimit` (`scan_quota_preflight/4`, `scan_quota_consume/3`,
 * `scan_buckets/1`).
 *
 * One Durable Object holds the counters of one bucket and runs `consume` and
 * `refund` one call at a time. The functions below take its storage as a
 * `CounterStore`. Storage calls do not open the input gate of a Durable
 * Object, so no other call runs between the read and the write.
 */
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

/** The default limits of `@default_limits`. */
export interface ScanLimits {
  readonly scansPerSessionPerHour: number;
  readonly scansPerIpPerHour: number;
  readonly monitorScansPerSitePerHour: number;
  readonly monitorScansGlobalPerHour: number;
  readonly benchmarkScansGlobalPerHour: number;
  /** New page scans across all domains in one UTC day. */
  readonly pageScansGlobalPerDay: number;
  /** New page scans of one domain, over all clients. */
  readonly pageScansPerDomainPerHour: number;
  /** New page scans of one domain by one client address. */
  readonly pageScansPerDomainAndIpPerHour: number;
}

export const defaultScanLimits: ScanLimits = {
  scansPerSessionPerHour: 20,
  scansPerIpPerHour: 100,
  monitorScansPerSitePerHour: 2,
  monitorScansGlobalPerHour: 100,
  benchmarkScansGlobalPerHour: 25,
  pageScansGlobalPerDay: 10_000,
  pageScansPerDomainPerHour: 20,
  pageScansPerDomainAndIpPerHour: 5,
};

/** `scan_actor()` of `RateLimit`. */
export type ScanActor =
  | { readonly kind: "ip"; readonly ip: string }
  | { readonly kind: "browser"; readonly sessionId: string | null; readonly ip: string }
  | { readonly kind: "monitor"; readonly siteId: string }
  | { readonly kind: "benchmark"; readonly reportId: string };

/** The actors with a client address. Only they start page scans. */
export type ClientActor = Extract<ScanActor, { readonly ip: string }>;

interface QuotaBucket {
  readonly key: string;
  readonly limit: number;
  /** Only a daily bucket has a UTC day number. Each day has its own object. */
  readonly day?: number;
}

type PageScanBucket = QuotaBucket &
  ({ readonly scope: "daily"; readonly day: number } | { readonly scope: "domain" | "hourly" });

const byKey = Order.mapInput(Order.String, (bucket: QuotaBucket) => bucket.key);

/** `scan_buckets/1`, sorted by key as the advisory locks were. */
export const scanBuckets = (actor: ScanActor, limits: ScanLimits): ReadonlyArray<QuotaBucket> => {
  const ipBucket = (ip: string): QuotaBucket => ({
    key: `scan:${ip}`,
    limit: limits.scansPerIpPerHour,
  });
  switch (actor.kind) {
    case "ip":
      return [ipBucket(actor.ip)];
    case "browser":
      return actor.sessionId === null || actor.sessionId === ""
        ? [ipBucket(actor.ip)]
        : Arr.sort(
            [
              { key: `scan_session:${actor.sessionId}`, limit: limits.scansPerSessionPerHour },
              ipBucket(actor.ip),
            ],
            byKey,
          );
    case "monitor":
      return Arr.sort(
        [
          { key: `scan_monitor_site:${actor.siteId}`, limit: limits.monitorScansPerSitePerHour },
          { key: "scan_monitor_global", limit: limits.monitorScansGlobalPerHour },
        ],
        byKey,
      );
    case "benchmark":
      return Arr.sort(
        [
          {
            key: `scan_benchmark_report:${actor.reportId}`,
            limit: limits.benchmarkScansGlobalPerHour,
          },
          { key: "scan_benchmark_global", limit: limits.benchmarkScansGlobalPerHour },
        ],
        byKey,
      );
    default: {
      const exhaustive: never = actor;
      return exhaustive;
    }
  }
};

/** Only new page scans use the daily and domain budgets. Site scans share the client buckets. */
export const pageScanBuckets = (
  actor: ClientActor,
  domain: string,
  limits: ScanLimits,
  now: number,
): ReadonlyArray<PageScanBucket> => {
  const day = Math.floor(now / DAY_MS);
  const buckets: ReadonlyArray<PageScanBucket> = [
    ...Arr.map(scanBuckets(actor, limits), (bucket): PageScanBucket => ({
      ...bucket,
      scope: "hourly",
    })),
    {
      key: `page_scan_global:${day}`,
      day,
      limit: limits.pageScansGlobalPerDay,
      scope: "daily",
    },
    {
      key: `page_scan_site:${domain}`,
      limit: limits.pageScansPerDomainPerHour,
      scope: "domain",
    },
    {
      key: `page_scan_site_ip:${domain}:${actor.ip}`,
      limit: limits.pageScansPerDomainAndIpPerHour,
      scope: "domain",
    },
  ];
  return Arr.sort(buckets, byKey);
};

/** The answer of one counter. */
const ConsumeResult = Schema.Union([
  Schema.TaggedStruct("Allowed", {}),
  Schema.TaggedStruct("Denied", { retryAfterSeconds: Schema.Int }),
]);
export type ConsumeResult = typeof ConsumeResult.Type;

/** The storage of one counter. The Durable Object storage implements it. */
export interface CounterStore<R = never> {
  readonly get: (key: string) => Effect.Effect<unknown, never, R>;
  readonly put: (key: string, value: unknown) => Effect.Effect<void, never, R>;
  readonly delete: (key: string) => Effect.Effect<unknown, never, R>;
  readonly keys: (prefix: string) => Effect.Effect<ReadonlyArray<string>, never, R>;
}

/** A counter storage that can run several writes as one: all of them, or none. */
export interface AtomicCounterStore<R = never> {
  readonly atomically: <A>(
    work: (store: CounterStore<R>) => Effect.Effect<A, never, R>,
  ) => Effect.Effect<A, never, R>;
}

const Reservation = Schema.Struct({ window: Schema.Int, units: Schema.Int });

const windowKey = (window: number): string => `window:${window}`;
const requestKey = (requestId: string): string => `request:${requestId}`;

const readCount = <R>(store: CounterStore<R>, window: number): Effect.Effect<number, never, R> =>
  Effect.map(store.get(windowKey(window)), (value) =>
    typeof value === "number" && Number.isInteger(value) ? value : 0,
  );

const readReservation = <R>(store: CounterStore<R>, requestId: string) =>
  Effect.flatMap(store.get(requestKey(requestId)), (value) =>
    Effect.option(Schema.decodeUnknownEffect(Reservation)(value)),
  );

/**
 * Takes `units` from the current window when the count stays within
 * the limit. A second call with the same request id takes nothing more.
 * A denial gives the seconds until the window ends, at least 1.
 */
export const consume = <R>(
  store: CounterStore<R>,
  request: {
    readonly requestId: string;
    readonly units: number;
    readonly limit: number;
    readonly now: number;
    readonly day?: number | undefined;
  },
): Effect.Effect<ConsumeResult, never, R> =>
  Effect.gen(function* () {
    const length = request.day === undefined ? HOUR_MS : DAY_MS;
    const index = Math.floor(request.now / length);
    // Midnight can pass during the call. The next attempt selects the new object.
    if (request.day !== undefined && request.day !== index) {
      return { _tag: "Denied" as const, retryAfterSeconds: 1 };
    }
    const window = index * length;
    if (request.units <= 0) {
      return { _tag: "Allowed" as const };
    }
    const existing = yield* readReservation(store, request.requestId);
    if (existing._tag === "Some") {
      return { _tag: "Allowed" as const };
    }
    const count = yield* readCount(store, window);
    if (count + request.units > request.limit) {
      const retryAfterSeconds = Math.max(Math.ceil((window + length - request.now) / 1000), 1);
      return { _tag: "Denied" as const, retryAfterSeconds };
    }
    yield* store.put(windowKey(window), count + request.units);
    yield* store.put(requestKey(request.requestId), { window, units: request.units });
    return { _tag: "Allowed" as const };
  });

/** The answer of one request counter (`RateLimit.quota_state/3`). */
const HitResult = Schema.Union([
  Schema.TaggedStruct("Allowed", { remaining: Schema.Int, resetSeconds: Schema.Int }),
  Schema.TaggedStruct("Denied", { retryAfterSeconds: Schema.Int }),
]);
export type HitResult = typeof HitResult.Type;

/** Seconds to the end of the hour window, at least 1 (`RateLimit.reset/0`). */
const secondsToWindowEnd = (now: number): number =>
  Math.max(Math.ceil((Math.floor(now / HOUR_MS) * HOUR_MS + HOUR_MS - now) / 1000), 1);

/**
 * Counts one request in the current hour window, as the Hammer buckets of
 * `RateLimit` do. A request over the limit is denied and not counted. A
 * request counter keeps no request ids: a retry counts again.
 */
export const hit = <R>(
  store: CounterStore<R>,
  request: { readonly limit: number; readonly now: number },
): Effect.Effect<HitResult, never, R> =>
  Effect.gen(function* () {
    const window = Math.floor(request.now / HOUR_MS) * HOUR_MS;
    const count = yield* readCount(store, window);
    const resetSeconds = secondsToWindowEnd(request.now);
    if (count + 1 > request.limit) {
      return { _tag: "Denied" as const, retryAfterSeconds: resetSeconds };
    }
    yield* store.put(windowKey(window), count + 1);
    return {
      _tag: "Allowed" as const,
      remaining: Math.max(request.limit - count - 1, 0),
      resetSeconds,
    };
  });

/**
 * Gives back the units of a request, at most one time. The two writes are
 * one: a refund that fails changes nothing, so the caller can repeat it.
 */
export const refund = <R>(
  storage: AtomicCounterStore<R>,
  requestId: string,
): Effect.Effect<void, never, R> =>
  storage.atomically((store) =>
    Effect.gen(function* () {
      const reservation = yield* readReservation(store, requestId);
      if (reservation._tag === "None") {
        return;
      }
      const { window, units } = reservation.value;
      const count = yield* readCount(store, window);
      yield* store.put(windowKey(window), Math.max(0, count - units));
      yield* store.delete(requestKey(requestId));
    }),
  );

/** The window start of a storage key, or `undefined` for another key. */
const windowOfKey = (key: string): number | undefined => {
  const value = Number(Str.slice("window:".length)(key));
  return Number.isInteger(value) ? value : undefined;
};

/**
 * Deletes the windows and the requests of an earlier hour. Port of `cleanup_expired_scan_buckets/1`.
 * Returns `true` when a window of the current hour stays. That window and its requests need the
 * next alarm.
 */
export const expire = <R>(store: CounterStore<R>, now: number): Effect.Effect<boolean, never, R> =>
  Effect.gen(function* () {
    const current = Math.floor(now / HOUR_MS) * HOUR_MS;
    const windows = yield* store.keys("window:");
    const ended = Arr.filter(windows, (key) => (windowOfKey(key) ?? 0) < current);
    yield* Effect.forEach(ended, store.delete, { discard: true });
    const requests = yield* store.keys("request:");
    yield* Effect.forEach(
      requests,
      (key) =>
        Effect.flatMap(store.get(key), (value) =>
          Schema.decodeUnknownEffect(Reservation)(value).pipe(
            Effect.flatMap((reservation) =>
              reservation.window < current ? store.delete(key) : Effect.void,
            ),
            Effect.catch(() => store.delete(key)),
          ),
        ),
      { discard: true },
    );
    return ended.length < windows.length;
  });

/** The counters of all buckets. The Worker implements it with one Durable Object per bucket. */
export class ScanQuota extends Context.Service<
  ScanQuota,
  {
    readonly consume: (
      bucket: QuotaBucket,
      request: { readonly requestId: string; readonly units: number },
    ) => Effect.Effect<ConsumeResult>;
    readonly refund: (bucketKey: string, requestId: string) => Effect.Effect<void>;
    /** A refund that the caller can repeat. A counter of an earlier version fails this call. */
    readonly refundOnce: (bucketKey: string, requestId: string) => Effect.Effect<void>;
  }
>()("@isagentready/api/ScanQuota") {}

/** The tag or class name of a cause, never its message. */
export const causeKind = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  if (Predicate.isObject(error) && Predicate.isString(error["_tag"])) {
    return error["_tag"];
  }
  return error instanceof Error ? error.name : typeof error;
};

/** The answer of a reservation. A denial names the bucket that denied. */
type ReserveResult<B extends QuotaBucket> =
  | { readonly _tag: "Allowed" }
  | { readonly _tag: "Denied"; readonly retryAfterSeconds: number; readonly bucket: B };

/**
 * Gives the units of a request back to each bucket. A refund that fails does
 * not stop the refunds of the other buckets. The effect then fails after them.
 */
export const refundUnits = (
  buckets: ReadonlyArray<QuotaBucket>,
  requestId: string,
): Effect.Effect<void, never, ScanQuota> =>
  Effect.flatMap(Effect.service(ScanQuota), (quota) =>
    Effect.forEach(buckets, (bucket) => Effect.exit(quota.refund(bucket.key, requestId))).pipe(
      Effect.flatMap(Exit.asVoidAll),
    ),
  );

/**
 * Takes `units` from each bucket, in key order. When one bucket denies or
 * fails, the buckets before it (and on failure, the current bucket too, in
 * case its reservation was written before the failure) get their units back.
 */
export const reserveUnits = <B extends QuotaBucket>(
  buckets: ReadonlyArray<B>,
  requestId: string,
  units: number,
): Effect.Effect<ReserveResult<B>, never, ScanQuota> =>
  Effect.gen(function* () {
    const quota = yield* ScanQuota;
    const taken: Array<B> = [];
    for (const bucket of buckets) {
      const result = yield* quota.consume(bucket, { requestId, units }).pipe(
        Effect.onError((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.forEach(
                [...taken, bucket],
                (previous) =>
                  quota.refund(previous.key, requestId).pipe(
                    Effect.catchCauseIf(
                      (refundCause) => !Cause.hasInterruptsOnly(refundCause),
                      (refundCause) =>
                        Effect.logWarning("Quota rollback refund failed").pipe(
                          Effect.annotateLogs({ defect: causeKind(refundCause) }),
                        ),
                    ),
                  ),
                { discard: true },
              ),
        ),
      );
      if (result._tag === "Denied") {
        yield* refundUnits(taken, requestId);
        return { ...result, bucket };
      }
      taken.push(bucket);
    }
    return { _tag: "Allowed" as const };
  });
