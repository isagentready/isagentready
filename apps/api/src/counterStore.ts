import type * as Cloudflare from "@alchemy.run/cloudflare";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { AtomicCounterStore, CounterStore } from "./scans/quota.ts";

/** The storage of a Durable Object, or one transaction on it. */
type DurableStorage = Pick<
  Effect.Success<typeof Cloudflare.DurableObjectState>["storage"],
  "get" | "put" | "delete" | "list"
>;

/**
 * The storage of a Durable Object as a `CounterStore`. The quota counters
 * and the tool run leases keep their state through it.
 */
export const counterStoreOf = (storage: DurableStorage): CounterStore<RuntimeContext> => ({
  get: (key) => storage.get(key),
  put: (key, value) => storage.put(key, value),
  delete: (key) => storage.delete(key),
  keys: (prefix) =>
    Effect.map(storage.list({ prefix }), (entries) => Arr.fromIterable(entries.keys())),
});

/** The storage of a Durable Object as an `AtomicCounterStore`: one transaction for each call. */
export const atomicCounterStoreOf = (
  storage: Effect.Success<typeof Cloudflare.DurableObjectState>["storage"],
): AtomicCounterStore<RuntimeContext> => ({
  atomically: (work) => storage.transaction((txn) => work(counterStoreOf(txn))).pipe(Effect.orDie),
});
