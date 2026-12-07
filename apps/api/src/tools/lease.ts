/**
 * One fetch run at a time per client address. The tool runner has at most 3
 * instances for all visitors, so without this rule one address could hold
 * each instance with slow runs against a site it controls, and every other
 * visitor would see "busy".
 *
 * A lease names the run that holds the address and the time it ends. The
 * run gives it back at its end; a lease that a crash leaves behind ends at
 * `until`. One Durable Object per address runs one call at a time, as the
 * quota counters do, so two runs cannot both take a free lease.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { CounterStore } from "../scans/quota.ts";

/**
 * The longest hold of a lease: the start wait (20 s) and the hard stop
 * (40 s) of the runner host, and a margin. A lease never outlives its run.
 */
const LEASE_MS = 70_000;

const Lease = Schema.Struct({ leaseId: Schema.String, until: Schema.Int });

const KEY = "lease";

/** Takes the lease when it is free or ended. The same run may take it again. */
export const acquireLease = <R>(
  store: CounterStore<R>,
  request: { readonly leaseId: string; readonly now: number },
): Effect.Effect<boolean, never, R> =>
  Effect.gen(function* () {
    const current = yield* Effect.option(
      Effect.flatMap(store.get(KEY), Schema.decodeUnknownEffect(Lease)),
    );
    const held =
      current._tag === "Some" &&
      current.value.until > request.now &&
      current.value.leaseId !== request.leaseId;
    if (held) {
      return false;
    }
    yield* store.put(KEY, { leaseId: request.leaseId, until: request.now + LEASE_MS });
    return true;
  });

/** Gives the lease back, when this run holds it. */
export const releaseLease = <R>(
  store: CounterStore<R>,
  leaseId: string,
): Effect.Effect<void, never, R> =>
  Effect.gen(function* () {
    const current = yield* Effect.option(
      Effect.flatMap(store.get(KEY), Schema.decodeUnknownEffect(Lease)),
    );
    if (current._tag === "Some" && current.value.leaseId === leaseId) {
      yield* store.delete(KEY);
    }
  });

/** The leases of all addresses. The Worker implements it with one Durable Object per address. */
export class ToolRunLeases extends Context.Service<
  ToolRunLeases,
  {
    readonly acquire: (address: string, leaseId: string) => Effect.Effect<boolean>;
    readonly release: (address: string, leaseId: string) => Effect.Effect<void>;
  }
>()("@isagentready/api/ToolRunLeases") {}
