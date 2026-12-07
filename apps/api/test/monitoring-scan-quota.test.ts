/**
 * The scan quota of scheduled monitoring runs on the quota counters of the
 * scan pipeline: two scans a site and hour, and a release gives the unit
 * back once.
 */
import { describe, expect, it } from "@effect/vitest";
import { ScanQuota as MonitoringScanQuota } from "@isagentready/monitoring/Services";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TestClock } from "effect/testing";
import { monitoringScanQuotaLayer } from "../src/monitoringRuntime/scanQuota.ts";
import { defaultScanLimits, ScanQuota } from "../src/scans/quota.ts";
import { makeRecorder, memoryQuota } from "./support/harness.ts";

const quotaLayer = Layer.unwrap(
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const counters = yield* memoryQuota(recorder);
    return monitoringScanQuotaLayer(defaultScanLimits).pipe(
      Layer.provide(Layer.merge(Layer.succeed(ScanQuota, counters), SecureRandom.layerWebCrypto)),
    );
  }),
);

describe("the monitoring scan quota", () => {
  it.effect("allows two scans of a site in an hour and gives a released unit back once", () =>
    Effect.gen(function* () {
      const quota = yield* MonitoringScanQuota;
      yield* TestClock.setTime(3_600_000);
      const first = yield* quota.reserve("site-a");
      yield* quota.reserve("site-a");
      const denied = yield* Effect.flip(quota.reserve("site-a"));
      expect(denied._tag).toBe("@isagentready/monitoring/RateLimited");
      expect(denied.retryAfterSeconds).toBeGreaterThan(0);
      // Another site has its own bucket.
      yield* quota.reserve("site-b");
      // A release gives one unit back; a second release of the same reservation gives nothing.
      yield* quota.release(first);
      yield* quota.release(first);
      yield* quota.reserve("site-a");
      yield* Effect.flip(quota.reserve("site-a"));
      // The next hour has a new window.
      yield* TestClock.setTime(2 * 3_600_000);
      yield* quota.reserve("site-a");
    }).pipe(Effect.provide(quotaLayer)),
  );
});
