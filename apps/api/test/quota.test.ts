import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import {
  consume,
  type CounterStore,
  expire,
  HOUR_MS,
  pageScanBuckets,
  refund,
  reserveUnits,
  ScanQuota,
  scanBuckets,
  defaultScanLimits,
} from "../src/scans/quota.ts";
import { atomicStore, memoryStore } from "./support/harness.ts";

const at = 10 * HOUR_MS + 1_000;

describe("scanBuckets", () => {
  it("gives the buckets of `scan_buckets/1`, sorted by key", () => {
    expect(scanBuckets({ kind: "ip", ip: "1.2.3.4" }, defaultScanLimits)).toEqual([
      { key: "scan:1.2.3.4", limit: 100 },
    ]);
    expect(
      scanBuckets({ kind: "browser", sessionId: "s", ip: "1.2.3.4" }, defaultScanLimits),
    ).toEqual([
      { key: "scan:1.2.3.4", limit: 100 },
      { key: "scan_session:s", limit: 20 },
    ]);
    expect(
      scanBuckets({ kind: "browser", sessionId: null, ip: "1.2.3.4" }, defaultScanLimits),
    ).toEqual([{ key: "scan:1.2.3.4", limit: 100 }]);
    expect(scanBuckets({ kind: "monitor", siteId: "m" }, defaultScanLimits)).toEqual([
      { key: "scan_monitor_global", limit: 100 },
      { key: "scan_monitor_site:m", limit: 2 },
    ]);
  });
});

describe("pageScanBuckets", () => {
  it("adds the daily and domain budgets to the client buckets in key order", () => {
    expect(
      pageScanBuckets(
        { kind: "browser", sessionId: "s", ip: "1.2.3.4" },
        "example.com",
        defaultScanLimits,
        24 * HOUR_MS + at,
      ),
    ).toEqual([
      { key: "page_scan_global:1", limit: 10_000, day: 1, scope: "daily" },
      { key: "page_scan_site:example.com", limit: 20, scope: "domain" },
      { key: "page_scan_site_ip:example.com:1.2.3.4", limit: 5, scope: "domain" },
      { key: "scan:1.2.3.4", limit: 100, scope: "hourly" },
      { key: "scan_session:s", limit: 20, scope: "hourly" },
    ]);
  });
});

describe("consume", () => {
  it.effect("takes units until the limit and gives the seconds to the end of the hour", () =>
    Effect.gen(function* () {
      const store = memoryStore(new Map());
      expect(yield* consume(store, { requestId: "a", units: 2, limit: 3, now: at })).toEqual({
        _tag: "Allowed",
      });
      expect(yield* consume(store, { requestId: "b", units: 2, limit: 3, now: at })).toEqual({
        _tag: "Denied",
        retryAfterSeconds: 3599,
      });
      expect(yield* consume(store, { requestId: "c", units: 1, limit: 3, now: at })).toEqual({
        _tag: "Allowed",
      });
      // The next hour is a new window.
      expect(
        yield* consume(store, { requestId: "d", units: 3, limit: 3, now: at + HOUR_MS }),
      ).toEqual({ _tag: "Allowed" });
    }),
  );

  it.effect("takes nothing more for a request id that it saw", () =>
    Effect.gen(function* () {
      const entries = new Map<string, unknown>();
      const store = memoryStore(entries);
      yield* consume(store, { requestId: "a", units: 1, limit: 1, now: at });
      expect(yield* consume(store, { requestId: "a", units: 1, limit: 1, now: at })).toEqual({
        _tag: "Allowed",
      });
      expect(entries.get(`window:${10 * HOUR_MS}`)).toBe(1);
    }),
  );

  it.effect("gives exactly the units back when the first refund stops halfway", () =>
    Effect.gen(function* () {
      const entries = new Map<string, unknown>();
      const store = memoryStore(entries);
      yield* consume(store, { requestId: "a", units: 1, limit: 5, now: at });
      yield* consume(store, { requestId: "b", units: 1, limit: 5, now: at });
      const writes = yield* Ref.make(0);
      const stops = <A>(write: Effect.Effect<A>) =>
        Effect.flatMap(
          Ref.updateAndGet(writes, (count) => count + 1),
          (count) => (count === 2 ? Effect.die("storage failed") : write),
        );
      const halfway: CounterStore = {
        ...store,
        put: (key, value) => stops(store.put(key, value)),
        delete: (key) => stops(store.delete(key)),
      };
      const broken = atomicStore(entries, halfway);
      expect((yield* Effect.exit(refund(broken, "a")))._tag).toBe("Failure");
      yield* refund(store, "a");
      expect(entries.get(`window:${10 * HOUR_MS}`)).toBe(1);
    }),
  );

  it.effect("gives units back on a refund, one time", () =>
    Effect.gen(function* () {
      const entries = new Map<string, unknown>();
      const store = memoryStore(entries);
      yield* consume(store, { requestId: "a", units: 2, limit: 2, now: at });
      yield* refund(store, "a");
      yield* refund(store, "a");
      expect(entries.get(`window:${10 * HOUR_MS}`)).toBe(0);
      expect(yield* consume(store, { requestId: "b", units: 2, limit: 2, now: at })).toEqual({
        _tag: "Allowed",
      });
    }),
  );

  it.effect("deletes the windows and the requests of an earlier hour", () =>
    Effect.gen(function* () {
      const entries = new Map<string, unknown>();
      const store = memoryStore(entries);
      yield* consume(store, { requestId: "old", units: 1, limit: 5, now: at - HOUR_MS });
      yield* consume(store, { requestId: "new", units: 1, limit: 5, now: at });
      yield* expire(store, at);
      expect([...entries.keys()].sort()).toEqual([`request:new`, `window:${10 * HOUR_MS}`]);
    }),
  );

  it.effect("one counter at a time: concurrent calls never pass the limit", () =>
    Effect.gen(function* () {
      const store = memoryStore(new Map());
      const lock = yield* Semaphore.make(1);
      const results = yield* Effect.all(
        Arr.makeBy(10, (index) =>
          lock.withPermits(1)(
            consume(store, { requestId: `r${index}`, units: 1, limit: 3, now: at }),
          ),
        ),
        { concurrency: "unbounded" },
      );
      expect(Arr.filter(results, (result) => result._tag === "Allowed")).toHaveLength(3);
    }),
  );
});

describe("reserveUnits", () => {
  it.effect("gives the first bucket its units back when the second denies", () =>
    Effect.gen(function* () {
      const entries = new Map<string, Map<string, unknown>>();
      const storeOf = (key: string) => {
        const map = entries.get(key) ?? new Map<string, unknown>();
        entries.set(key, map);
        return memoryStore(map);
      };
      const quota = ScanQuota.of({
        consume: (bucket, request) =>
          consume(storeOf(bucket.key), { ...request, limit: bucket.limit, now: at }),
        refund: (key, requestId) => refund(storeOf(key), requestId),
        refundOnce: (key, requestId) => refund(storeOf(key), requestId),
      });
      const buckets = [
        { key: "scan:ip", limit: 5 },
        { key: "scan_session:s", limit: 1 },
      ];
      const first = yield* reserveUnits(buckets, "a", 1).pipe(
        Effect.provideService(ScanQuota, quota),
      );
      const second = yield* reserveUnits(buckets, "b", 1).pipe(
        Effect.provideService(ScanQuota, quota),
      );
      expect([first._tag, second._tag]).toEqual(["Allowed", "Denied"]);
      expect(entries.get("scan:ip")?.get(`window:${10 * HOUR_MS}`)).toBe(1);
    }),
  );

  it.effect("gives the first bucket its units back when the second dies", () =>
    Effect.gen(function* () {
      const entries = new Map<string, Map<string, unknown>>();
      const storeOf = (key: string) => {
        const map = entries.get(key) ?? new Map<string, unknown>();
        entries.set(key, map);
        return memoryStore(map);
      };
      const quota = ScanQuota.of({
        consume: (bucket, request) =>
          bucket.key === "scan_session:s"
            ? Effect.die("rpc_failed")
            : consume(storeOf(bucket.key), { ...request, limit: bucket.limit, now: at }),
        refund: (key, requestId) => refund(storeOf(key), requestId),
        refundOnce: (key, requestId) => refund(storeOf(key), requestId),
      });
      const buckets = [
        { key: "scan:ip", limit: 5 },
        { key: "scan_session:s", limit: 1 },
      ];
      const exit = yield* Effect.exit(
        reserveUnits(buckets, "a", 1).pipe(Effect.provideService(ScanQuota, quota)),
      );
      expect(exit._tag).toBe("Failure");
      expect(entries.get("scan:ip")?.get(`window:${10 * HOUR_MS}`)).toBe(0);
    }),
  );

  it.effect("refunds the current bucket when consume writes before failing", () =>
    Effect.gen(function* () {
      const entries = new Map<string, Map<string, unknown>>();
      const storeOf = (key: string) => {
        const map = entries.get(key) ?? new Map<string, unknown>();
        entries.set(key, map);
        return memoryStore(map);
      };
      let failFirst = true;
      const quota = ScanQuota.of({
        consume: (bucket, request) =>
          Effect.gen(function* () {
            const result = yield* consume(storeOf(bucket.key), {
              ...request,
              limit: bucket.limit,
              now: at,
            });
            if (failFirst) {
              failFirst = false;
              return yield* Effect.die("alarm_or_transport_failed");
            }
            return result;
          }),
        refund: (key, requestId) => refund(storeOf(key), requestId),
        refundOnce: (key, requestId) => refund(storeOf(key), requestId),
      });
      const buckets = [{ key: "scan:ip", limit: 1 }];
      const failed = yield* Effect.exit(
        reserveUnits(buckets, "a", 1).pipe(Effect.provideService(ScanQuota, quota)),
      );
      expect(failed._tag).toBe("Failure");
      const retry = yield* reserveUnits(buckets, "b", 1).pipe(
        Effect.provideService(ScanQuota, quota),
      );
      expect(retry).toEqual({ _tag: "Allowed" });
    }),
  );
});
