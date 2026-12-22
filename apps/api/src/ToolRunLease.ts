import * as Cloudflare from "@alchemy.run/cloudflare";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { counterStoreOf } from "./counterStore.ts";
import { acquireLease, endLease, releaseLease, type LeaseAnswer } from "./tools/lease.ts";

/**
 * The fetch run lease of one client address (`tools/lease.ts`). The object
 * name is the address. The object runs one call at a time, so two runs of
 * one address cannot both take a free lease.
 */
export class ToolRunLease extends Cloudflare.DurableObject<
  ToolRunLease,
  {
    acquire: (leaseId: string) => Effect.Effect<LeaseAnswer, never, RuntimeContext>;
    end: (leaseId: string) => Effect.Effect<void, never, RuntimeContext>;
    release: (request: {
      readonly leaseId: string;
      readonly containerGone: boolean;
    }) => Effect.Effect<void, never, RuntimeContext>;
  }
>()("ToolRunLease") {}

export const ToolRunLeaseLive = ToolRunLease.make(
  Effect.map(Cloudflare.DurableObjectState, (state) =>
    Effect.sync(() => {
      const store = counterStoreOf(state.storage);
      return {
        acquire: (leaseId: string) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) => acquireLease(store, { leaseId, now })),
        end: (leaseId: string) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) => endLease(store, { leaseId, now })),
        release: (request: { readonly leaseId: string; readonly containerGone: boolean }) =>
          releaseLease(store, request),
      };
    }),
  ),
);
