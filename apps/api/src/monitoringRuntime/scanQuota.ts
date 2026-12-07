/**
 * The scan quota of scheduled monitoring runs, on the quota counters of the
 * scan pipeline. Port of the `{:monitor, site_id}` actor of
 * `RateLimit.scan_quota_preflight/4`: one unit of the site bucket
 * (`scan_monitor_site:<id>`, 2 an hour) and one of the global bucket
 * (`scan_monitor_global`, 100 an hour).
 *
 * `reserve` takes the units under a new request id. `confirm` keeps them.
 * `release` gives them back; the counters refund a request id once, so a
 * repeated release is safe.
 */
import { RateLimited } from "@isagentready/monitoring/Errors";
import { ScanQuota as MonitoringScanQuota } from "@isagentready/monitoring/Services";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import {
  refundUnits,
  reserveUnits,
  ScanQuota,
  scanBuckets,
  type ScanLimits,
} from "../scans/quota.ts";

/** The `ScanQuota` of `packages/monitoring` on the counters of the scan pipeline. */
export const monitoringScanQuotaLayer = (
  limits: ScanLimits,
): Layer.Layer<MonitoringScanQuota, never, ScanQuota | SecureRandom.SecureRandom> =>
  Layer.effect(
    MonitoringScanQuota,
    Effect.gen(function* () {
      const counters = yield* ScanQuota;
      const random = yield* SecureRandom.SecureRandom;
      const buckets = (siteId: string) => scanBuckets({ kind: "monitor", siteId }, limits);
      return MonitoringScanQuota.of({
        reserve: (siteId) =>
          Effect.gen(function* () {
            const requestId = `monitor:${siteId}:${yield* random.uuidV4()}`;
            const result = yield* reserveUnits(buckets(siteId), requestId, 1);
            if (result._tag === "Denied") {
              return yield* new RateLimited({ retryAfterSeconds: result.retryAfterSeconds });
            }
            return { id: requestId };
          }).pipe(Effect.provideService(ScanQuota, counters)),
        confirm: () => Effect.void,
        release: (reservation) => {
          const siteId = Str.split(reservation.id, ":")[1] ?? "";
          return refundUnits(buckets(siteId), reservation.id).pipe(
            Effect.provideService(ScanQuota, counters),
          );
        },
      });
    }),
  );
