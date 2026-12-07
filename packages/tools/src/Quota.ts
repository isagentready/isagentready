/**
 * The rate limit contract of the free tools. Port of `RateLimit.check_tools/2`
 * and `RateLimit.check_tool_pastes/2`.
 *
 * Each tool function spends its quota before it does any work, so a caller
 * cannot skip the check. The caller supplies the `ToolQuota` service: in the
 * Worker, a Durable Object per bucket that runs one `consume` at a time.
 */
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { ToolRateLimited } from "./Errors.ts";

/** A fetch makes requests to the site. A paste makes no request. */
export type ToolAction = "fetch" | "paste";

/** The visitor of a tool page. `sessionId` is the browser session, or `null` without one. */
export interface ToolCaller {
  readonly sessionId: string | null;
  readonly clientIp: string;
}

/** One fixed window counter. */
export interface QuotaBucket {
  readonly key: string;
  readonly limit: number;
  readonly windowMillis: number;
}

const hour = 3_600_000;

/** The `@default_limits` of the tool buckets. All windows are one hour. */
export const toolLimits = {
  fetch: { perSession: 30, perIp: 120 },
  paste: { perSession: 120, perIp: 600 },
} as const satisfies Record<ToolAction, { readonly perSession: number; readonly perIp: number }>;

const prefixes: Record<ToolAction, string> = { fetch: "tools", paste: "tool_pastes" };

/**
 * `check_tool_buckets/4`: the session bucket first, then the IP bucket.
 * Without a session only the IP bucket counts.
 */
export const toolBuckets = (action: ToolAction, caller: ToolCaller): ReadonlyArray<QuotaBucket> => {
  const prefix = prefixes[action];
  const limits = toolLimits[action];
  const ip: QuotaBucket = {
    key: `${prefix}:${caller.clientIp}`,
    limit: limits.perIp,
    windowMillis: hour,
  };
  return caller.sessionId === null || caller.sessionId === ""
    ? [ip]
    : [
        {
          key: `${prefix}_session:${caller.sessionId}`,
          limit: limits.perSession,
          windowMillis: hour,
        },
        ip,
      ];
};

export interface ToolQuotaShape {
  /**
   * Spends one unit from each bucket in order. The first full bucket stops
   * the call with `ToolRateLimited`; later buckets then stay untouched.
   */
  readonly consume: (buckets: ReadonlyArray<QuotaBucket>) => Effect.Effect<void, ToolRateLimited>;
}

export class ToolQuota extends Context.Service<ToolQuota, ToolQuotaShape>()(
  "@isagentready/tools/ToolQuota",
) {}

/** Spends the quota of one tool action for a caller. */
export const spendToolQuota = (
  action: ToolAction,
  caller: ToolCaller,
): Effect.Effect<void, ToolRateLimited, ToolQuota> =>
  Effect.flatMap(Effect.service(ToolQuota), (quota) => quota.consume(toolBuckets(action, caller)));

/**
 * A `ToolQuota` for a run whose units the caller already spent. It allows
 * one `consume` and refuses each later one, so a run that a provider builds
 * this layer for cannot spend more than the one unit that was paid.
 *
 * Only the tool runner container uses it: the API Worker spends the units
 * on the Durable Object counters before it sends the run to the container.
 */
export const prepaidToolQuota: Layer.Layer<ToolQuota> = Layer.effect(
  ToolQuota,
  Effect.map(Ref.make(false), (spent) => ({
    consume: () =>
      Ref.getAndSet(spent, true).pipe(
        Effect.flatMap((already) =>
          already ? Effect.fail(new ToolRateLimited({ retryAfterSeconds: 3_600 })) : Effect.void,
        ),
      ),
  })),
);

interface Window {
  readonly start: number;
  readonly count: number;
}

/**
 * An in-memory `ToolQuota` with fixed windows on the Effect `Clock`, as
 * Hammer counts them. For tests and for one-process tools.
 */
export const memoryToolQuota: Layer.Layer<ToolQuota> = Layer.effect(
  ToolQuota,
  Effect.map(Ref.make(new Map<string, Window>()), (state) => ({
    consume: (buckets) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        Ref.modify(
          state,
          (windows): readonly [ToolRateLimited | undefined, Map<string, Window>] => {
            const next = new Map(windows);
            for (const bucket of buckets) {
              const start = now - (now % bucket.windowMillis);
              const current = next.get(bucket.key);
              const count = current !== undefined && current.start === start ? current.count : 0;
              if (count >= bucket.limit) {
                // `div(retry_after_ms, 1000)`: Hammer rounds down.
                const retryAfterSeconds = Math.floor((start + bucket.windowMillis - now) / 1000);
                return [new ToolRateLimited({ retryAfterSeconds }), next];
              }
              next.set(bucket.key, { start, count: count + 1 });
            }
            return [undefined, next];
          },
        ).pipe(
          Effect.flatMap((refused) => (refused === undefined ? Effect.void : Effect.fail(refused))),
        ),
      ),
  })),
);
