/**
 * One fetch run at a time per client address. The tool runner has at most 3
 * instances for all visitors, so without this rule one address could hold
 * each instance with slow runs against a site it controls, and every other
 * visitor would see "busy".
 *
 * A lease names the run that holds the address and the time it ends. The
 * run gives it back at its end; a lease that a crash leaves behind ends at
 * `until`.
 *
 * The container of a run with an outcome still sends its function counts
 * after the answer, and holds its instance until then. Its lease is then
 * "ending": the host of the container frees it after the destroy. A next run
 * of the address waits a short time for that, so a visitor who sends a second
 * run at once does not see "busy". One Durable Object per address runs one call at a time, as the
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

/**
 * The longest hold after the answer: the wait of the host for the counts (5 s) and for at most
 * three destroys (10 s each), and a margin.
 */
const ENDING_MS = 40_000;

const Lease = Schema.Struct({
  leaseId: Schema.String,
  until: Schema.Int,
  /** The run has its answer, and its container still runs. */
  ending: Schema.optional(Schema.Boolean),
});

/**
 * The answer to a request for the lease. `held`: another run of the address runs. `ending`: the
 * last run has its answer, and its container ends soon.
 */
export type LeaseAnswer = "taken" | "held" | "ending";

/** The name of the lease object of an address. */
export const leaseName = (address: string): string => `tool_run:${address}`;

const KEY = "lease";

const storedLease = <R>(store: CounterStore<R>) =>
  Effect.option(Effect.flatMap(store.get(KEY), Schema.decodeUnknownEffect(Lease)));

/** Takes the lease when it is free or ended. The same run may take it again. */
export const acquireLease = <R>(
  store: CounterStore<R>,
  request: { readonly leaseId: string; readonly now: number },
): Effect.Effect<LeaseAnswer, never, R> =>
  Effect.gen(function* () {
    const current = yield* storedLease(store);
    const held =
      current._tag === "Some" &&
      current.value.until > request.now &&
      current.value.leaseId !== request.leaseId;
    if (held) {
      return current.value.ending === true ? "ending" : "held";
    }
    yield* store.put(KEY, { leaseId: request.leaseId, until: request.now + LEASE_MS });
    return "taken";
  });

/** Marks the lease of a run that has its answer. A lease that the host freed before stays free. */
export const endLease = <R>(
  store: CounterStore<R>,
  request: { readonly leaseId: string; readonly now: number },
): Effect.Effect<void, never, R> =>
  Effect.gen(function* () {
    const current = yield* storedLease(store);
    if (current._tag === "Some" && current.value.leaseId === request.leaseId) {
      yield* store.put(KEY, {
        leaseId: request.leaseId,
        until: request.now + ENDING_MS,
        ending: true,
      });
    }
  });

/** Gives the lease back, when this run holds it. */
export const releaseLease = <R>(
  store: CounterStore<R>,
  leaseId: string,
): Effect.Effect<void, never, R> =>
  Effect.gen(function* () {
    const current = yield* storedLease(store);
    if (current._tag === "Some" && current.value.leaseId === leaseId) {
      yield* store.delete(KEY);
    }
  });

const RELEASE_TRIES = 5;
const RELEASE_RETRY = "500 millis";

/**
 * Frees the lease of a run with an outcome, when its container is gone. A container that still runs
 * keeps the lease until its time limit. A failed release runs again: a next run of the address
 * waits for it. A second release of the same lease changes nothing.
 */
export const releaseWhenGone = <R, R2>(
  gone: Effect.Effect<boolean, never, R>,
  release: Effect.Effect<void, never, R2>,
): Effect.Effect<void, never, R | R2> => {
  // The second look can destroy the container again.
  const isGone = Effect.filterOrElse(
    gone,
    (yes) => yes,
    () => gone,
  );
  const free = (tries: number): Effect.Effect<void, never, R2> =>
    Effect.catchCause(release, () =>
      tries <= 1
        ? Effect.logWarning("Tool run lease release failed")
        : Effect.andThen(
            Effect.sleep(RELEASE_RETRY),
            Effect.suspend(() => free(tries - 1)),
          ),
    );
  return Effect.flatMap(isGone, (yes) =>
    yes ? free(RELEASE_TRIES) : Effect.logWarning("Tool run container still runs"),
  );
};

/** The leases of all addresses. The Worker implements it with one Durable Object per address. */
export class ToolRunLeases extends Context.Service<
  ToolRunLeases,
  {
    readonly acquire: (address: string, leaseId: string) => Effect.Effect<LeaseAnswer>;
    /** The run has its answer. The host of its container frees the lease. */
    readonly end: (address: string, leaseId: string) => Effect.Effect<void>;
    /** Frees the lease of a run without an answer of its container. */
    readonly release: (address: string, leaseId: string) => Effect.Effect<void>;
  }
>()("@isagentready/api/ToolRunLeases") {}
