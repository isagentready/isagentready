import * as Cloudflare from "@alchemy.run/cloudflare";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import { quotaClock } from "./config/quotaClock.ts";
import { atomicCounterStoreOf, counterStoreOf } from "./counterStore.ts";
import { makeQuotaCounter, type QuotaCounterCalls } from "./scans/quotaCounter.ts";

/**
 * The counters of one quota bucket. The object name is the bucket key: a
 * scan bucket (`scan:<ip>`, `scan_session:<id>` and others) or a request
 * bucket of the API (`api:<ip>`, `mcp:<ip>`, `discovery:<ip>`,
 * `badge:<ip>`), a window bucket of monitoring (`monitoring_access:...`) or
 * a throttle key (`throttle:...`). The object runs one call at a time, so
 * two requests cannot both take the last unit. `scans/quotaCounter.ts` holds
 * the program.
 */
export class ScanQuotaCounter extends Cloudflare.DurableObject<
  ScanQuotaCounter,
  QuotaCounterCalls<RuntimeContext>
>()("ScanQuotaCounter") {}

const counterContext = Effect.all([Cloudflare.DurableObjectState, quotaClock]);

export const ScanQuotaCounterLive = ScanQuotaCounter.make(
  Effect.map(counterContext, ([state, clock]) =>
    Effect.sync(() =>
      makeQuotaCounter(
        {
          ...counterStoreOf(state.storage),
          ...atomicCounterStoreOf(state.storage),
          getAlarm: Effect.map(state.storage.getAlarm(), (alarm) => alarm ?? null),
          setAlarm: (at) => state.storage.setAlarm(at),
          deleteAll: state.storage.deleteAll(),
        },
        clock.currentTimeMillis,
      ),
    ),
  ),
);
