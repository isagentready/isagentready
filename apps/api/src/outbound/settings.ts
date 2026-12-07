/**
 * The settings of the outbound host object, from the configuration of the
 * stage. Production uses the defaults of `host.ts`. The stack lane shortens
 * the warm window to see the alarm, and it gives a cold start more time,
 * because Docker on a loaded machine can take longer than the default wait.
 */
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { defaultHostSettings, type HostSettings } from "./host.ts";

/**
 * A number of milliseconds above zero, or the default when the value is
 * absent, not a number, or zero or less. A wait of zero or less would end
 * each start at once.
 */
const millis = (name: string, fallback: number): Effect.Effect<number> =>
  Config.Int(name).pipe(
    Config.withDefault(fallback),
    Effect.map((value) => (value > 0 ? value : fallback)),
    Effect.orElseSucceed(() => fallback),
  );

export const outboundHostSettings: Effect.Effect<HostSettings> = Effect.map(
  Effect.all([
    millis("OUTBOUND_WARM_MS", defaultHostSettings.warmMs),
    millis("OUTBOUND_READY_WAIT_MS", defaultHostSettings.readyWaitMs),
  ]),
  ([warmMs, readyWaitMs]) => ({ ...defaultHostSettings, warmMs, readyWaitMs }),
);
