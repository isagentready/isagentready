/**
 * The rate limit per destination host of the outbound host object: a fixed
 * window per host name. One host object serves every account, so the limit
 * applies across all accounts. The host serializes counter updates.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import type { CounterStore } from "../scans/quota.ts";

export interface RateLimit {
  readonly requests: number;
  readonly windowMs: number;
}

const PREFIX = "host:";

/** The host name of a URL in lower case, without a final dot. */
export const destinationHost = (url: URL): string => Str.replace(/\.$/, "")(url.hostname);

/** Takes one slot of the current window of a host. `false` when the window is full. */
export const takeHostSlot = <R>(
  store: CounterStore<R>,
  input: { readonly host: string; readonly now: number; readonly limit: RateLimit },
): Effect.Effect<boolean, never, R> =>
  Effect.gen(function* () {
    const window = Math.floor(input.now / input.limit.windowMs);
    const key = `${PREFIX}${window}:${input.host}`;
    const stored = yield* store.get(key);
    const count = typeof stored === "number" ? stored : 0;
    if (count >= input.limit.requests) {
      return false;
    }
    yield* store.put(key, count + 1);
    return true;
  });

/**
 * Deletes the windows that ended. The result is the end of the earliest
 * window that remains, or `null` when none remains.
 */
export const expireHostWindows = <R>(
  store: CounterStore<R>,
  input: { readonly now: number; readonly windowMs: number },
): Effect.Effect<number | null, never, R> =>
  Effect.gen(function* () {
    const current = Math.floor(input.now / input.windowMs);
    const keys = yield* store.keys(PREFIX);
    const windows = Arr.map(keys, (key) => ({
      key,
      window: Number(Str.split(key, ":")[1] ?? "0"),
    }));
    const old = Arr.filter(windows, (entry) => entry.window < current);
    const remaining = Arr.filter(windows, (entry) => entry.window >= current);
    yield* Effect.forEach(old, (entry) => store.delete(entry.key), { discard: true });
    const earliest = Arr.reduce(remaining, Number.POSITIVE_INFINITY, (least, entry) =>
      Math.min(least, entry.window),
    );
    return Number.isFinite(earliest) ? (earliest + 1) * input.windowMs : null;
  });
