/**
 * The free-tool quota on the counters of the scan quota. Port of
 * `RateLimit.check_tools/2` and `check_tool_pastes/2`.
 *
 * The rule of one bucket is the rule of a scan bucket: a fixed window of one
 * hour, one Durable Object per bucket key, one call at a time. So the tool
 * buckets use the same `ScanQuotaCounter` objects and the same `consume`
 * function. Only the keys differ (`tools:<ip>`, `tools_session:<id>`,
 * `tool_pastes:<ip>`, `tool_pastes_session:<id>`).
 */
import {
  toolBuckets,
  toolLimits,
  ToolQuota,
  type QuotaBucket,
  type ToolAction,
  type ToolCaller,
} from "@isagentready/tools/quota";
import { ToolRateLimited } from "@isagentready/tools/errors";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { causeKind, HOUR_MS, refundUnits, ScanQuota } from "../scans/quota.ts";

/** A quota counter call failed with a non-interrupt defect. */
export class ToolQuotaUnavailable extends Schema.TaggedError<ToolQuotaUnavailable>()(
  "@isagentready/api/ToolQuotaUnavailable",
  { reason: Schema.String },
) {}

/**
 * The limits of the tool buckets. The default is `toolLimits`, the limits of
 * `RateLimit`. The stack lane lowers the fetch limit per address to test the
 * quota without many runs.
 */
export type ToolLimits = {
  readonly [Action in ToolAction]: { readonly perSession: number; readonly perIp: number };
};

export class ToolQuotaLimits extends Context.Reference<ToolLimits>(
  "@isagentready/api/ToolQuotaLimits",
  { defaultValue: (): ToolLimits => toolLimits },
) {}

/** The limit of a bucket key under `limits`, by the prefix that `toolBuckets` gives it. */
export const bucketLimit = (bucket: QuotaBucket, limits: ToolLimits): number => {
  switch (Str.split(bucket.key, ":")[0]) {
    case "tools":
      return limits.fetch.perIp;
    case "tools_session":
      return limits.fetch.perSession;
    case "tool_pastes":
      return limits.paste.perIp;
    case "tool_pastes_session":
      return limits.paste.perSession;
    default:
      return bucket.limit;
  }
};

/** A bucket that the hourly counters can hold. Each tool bucket has a window of one hour. */
const hourly = (bucket: QuotaBucket): boolean => bucket.windowMillis === HOUR_MS;

/**
 * A `ToolQuota` on the counters. `requestId` names the units of one tool
 * request, so a refund gives back exactly these units.
 *
 * As in Hammer, a unit stays spent in the session bucket when the IP bucket
 * then refuses: `check_tool_buckets/4` counted the session hit first.
 */
export const toolQuotaOnCounters = (requestId: string): Layer.Layer<ToolQuota, never, ScanQuota> =>
  Layer.effect(
    ToolQuota,
    Effect.map(Effect.all([Effect.service(ScanQuota), ToolQuotaLimits]), ([counters, limits]) =>
      ToolQuota.of({
        consume: (buckets) =>
          Effect.forEach(
            buckets,
            (bucket) =>
              hourly(bucket)
                ? counters
                    .consume(
                      { key: bucket.key, limit: bucketLimit(bucket, limits) },
                      { requestId, units: 1 },
                    )
                    .pipe(
                      Effect.catchCauseIf(
                        (cause) => !Cause.hasInterruptsOnly(cause),
                        (cause) =>
                          Effect.die(new ToolQuotaUnavailable({ reason: causeKind(cause) })),
                      ),
                      Effect.flatMap((result) =>
                        result._tag === "Denied"
                          ? Effect.fail(
                              new ToolRateLimited({ retryAfterSeconds: result.retryAfterSeconds }),
                            )
                          : Effect.void,
                      ),
                    )
                : Effect.die(new Error(`The counters hold hourly windows only: ${bucket.key}`)),
            { discard: true },
          ),
      }),
    ),
  );

/** Gives the units of a tool request back, when its run did not start. */
export const refundToolUnits = (
  action: ToolAction,
  caller: ToolCaller,
  requestId: string,
): Effect.Effect<void, never, ScanQuota> =>
  refundUnits(
    Arr.map(toolBuckets(action, caller), (bucket) => ({ key: bucket.key, limit: bucket.limit })),
    requestId,
  );
