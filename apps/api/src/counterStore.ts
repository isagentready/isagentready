import type * as Cloudflare from "@alchemy.run/cloudflare";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { CounterStore } from "./scans/quota.ts";

/** The storage of a Durable Object. */
type DurableStorage = Effect.Success<typeof Cloudflare.DurableObjectState>["storage"];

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
