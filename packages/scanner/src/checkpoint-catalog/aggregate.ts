/**
 * Port of `Isagentready.Scanning.CheckpointCatalog.Aggregate`: the
 * per-checkpoint rates of the latest published benchmark snapshot.
 *
 * Elixir keeps the rows in an ETS table and reads the database itself. The
 * scanner does no I/O, so the caller gives the loader and the clock. The
 * cache keeps the Elixir rules: fresh rows for 10 minutes, one caller
 * reloads stale rows while the others get the stale rows, and a failed load
 * blocks new loads for 30 seconds.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

export const ttlMillis = 10 * 60 * 1000;
export const lockTimeoutMillis = 30 * 1000;
export const errorTtlMillis = 30 * 1000;

/** `@min_applicable`: fewer applicable rows give no applicable fail rate. */
export const minApplicable = 30;

const statuses = ["pass", "partial", "fail", "skip"] as const;
const researchPath = "/research/state-of-agent-ready-web/";

/**
 * The aggregate shape of section 3.4 of the contract, plus two additive
 * fields. `rates` divide by `denominator`, which counts all rows, skip
 * included. `applicable_fail_rate` divides fail by pass, partial and fail.
 */
export interface Aggregate {
  readonly benchmark_version: string;
  readonly denominator: number;
  readonly rates: Readonly<Record<string, number>>;
  readonly applicable_denominator: number;
  readonly applicable_fail_rate: number | null;
  readonly source_url: string;
}

export type AggregateRows = ReadonlyMap<string, Aggregate>;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

const get = (value: unknown, key: string): unknown =>
  isRecord(value) ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;

const numberOr = (value: unknown, fallback: number): number =>
  typeof value === "number" ? value : fallback;

/** `Kernel.round/1`. */
const roundHalfAwayFromZero = (value: number): number =>
  value < 0 ? -Math.round(-value) : Math.round(value);

/** `status_counts/3`: older snapshots lack the counts, so the rates give them. */
const statusCounts = (
  row: unknown,
  rates: unknown,
  denominator: number,
): Readonly<Record<(typeof statuses)[number], number>> => {
  const counts = get(row, "statuses");
  const countOf = (status: (typeof statuses)[number]): number => {
    const count = get(counts, status);
    return typeof count === "number" && Number.isInteger(count)
      ? count
      : roundHalfAwayFromZero(numberOr(get(rates, status), 0) * denominator);
  };
  return {
    pass: countOf("pass"),
    partial: countOf("partial"),
    fail: countOf("fail"),
    skip: countOf("skip"),
  };
};

/** `source_url/1`. */
export const aggregateSourceUrl = (host: string, version: string): string =>
  `https://${host}/en${researchPath}${version}`;

/** `to_aggregate/2`: one snapshot row. */
export const toAggregate = (host: string, version: string, row: unknown): Aggregate => {
  const rates = get(row, "rates");
  const denominator = numberOr(get(row, "denominator"), 0);
  const counts = statusCounts(row, rates, denominator);
  const applicable = counts.pass + counts.partial + counts.fail;
  return {
    benchmark_version: version,
    denominator,
    rates: {
      pass: numberOr(get(rates, "pass"), 0),
      partial: numberOr(get(rates, "partial"), 0),
      fail: numberOr(get(rates, "fail"), 0),
      skip: numberOr(get(rates, "skip"), 0),
    },
    applicable_denominator: applicable,
    applicable_fail_rate: applicable < minApplicable ? null : counts.fail / applicable,
    source_url: aggregateSourceUrl(host, version),
  };
};

/** `load_rows/0` after the database read: the rows of a published snapshot by legacy id. */
export const aggregateRows = (host: string, version: string, snapshot: unknown): AggregateRows => {
  const stable = get(snapshot, "stable_checkpoints");
  return new Map(
    isRecord(stable)
      ? Arr.map(
          Rec.toEntries(stable),
          ([id, row]) => [id, toAggregate(host, version, row)] as const,
        )
      : [],
  );
};

/** The `:error` of a failed snapshot load. */
export class AggregateLoadFailed extends Schema.TaggedError<AggregateLoadFailed>()(
  "@isagentready/scanner/AggregateLoadFailed",
  {},
) {}

interface CacheState {
  readonly rows: { readonly loadedAt: number; readonly rows: AggregateRows } | null;
  readonly failedAt: number | null;
  readonly lockedAt: number | null;
}

const emptyState: CacheState = { rows: null, failedAt: null, lockedAt: null };

type Plan =
  | { readonly _tag: "Serve"; readonly rows: AggregateRows }
  | { readonly _tag: "Load"; readonly stale: AggregateRows | null };

const isFresh = (state: CacheState, now: number): boolean =>
  state.rows !== null && now - state.rows.loadedAt < ttlMillis;

const isRecentFailure = (state: CacheState, now: number): boolean =>
  state.failedAt !== null && now - state.failedAt < errorTtlMillis;

/** `rows/1` and `refresh/3`: serve the rows, or claim the reload. */
const plan = (state: CacheState, now: number): readonly [Plan, CacheState] => {
  const stale = state.rows;
  if (isFresh(state, now) || isRecentFailure(state, now)) {
    return [{ _tag: "Serve", rows: stale?.rows ?? new Map() }, state];
  }
  if (stale === null) {
    return [{ _tag: "Load", stale: null }, state];
  }
  // A caller that stopped during a reload leaves its lock. After the timeout the next caller takes it.
  if (state.lockedAt === null || now - state.lockedAt >= lockTimeoutMillis) {
    return [
      { _tag: "Load", stale: stale.rows },
      { ...state, lockedAt: now },
    ];
  }
  return [{ _tag: "Serve", rows: stale.rows }, state];
};

export interface AggregateCache {
  /** `rows/1`. `now` is the time in milliseconds of a monotonic clock. */
  readonly rows: (now: number) => Effect.Effect<AggregateRows>;
  /** `for_legacy_id/1`. */
  readonly forLegacyId: (legacyId: string, now: number) => Effect.Effect<Aggregate | null>;
  /** `reset_cache/0`. */
  readonly reset: Effect.Effect<void>;
}

/**
 * The row cache. The aggregate is optional data, so a failed load gives the
 * stale rows or no rows, and never fails the caller.
 */
export const makeAggregateCache = (
  loader: Effect.Effect<AggregateRows, AggregateLoadFailed>,
): Effect.Effect<AggregateCache> =>
  Effect.map(Ref.make(emptyState), (state) => {
    const rows = (now: number): Effect.Effect<AggregateRows> =>
      Effect.flatMap(
        Ref.modify(state, (current) => plan(current, now)),
        (next) => {
          if (next._tag === "Serve") {
            return Effect.succeed(next.rows);
          }
          return Effect.matchEffect(loader, {
            onFailure: () =>
              Effect.as(
                Ref.update(state, (current) => ({ ...current, failedAt: now, lockedAt: null })),
                next.stale ?? new Map<string, Aggregate>(),
              ),
            onSuccess: (loaded) =>
              Effect.as(
                Ref.set(state, {
                  rows: { loadedAt: now, rows: loaded },
                  failedAt: null,
                  lockedAt: null,
                }),
                loaded,
              ),
          });
        },
      );
    return {
      rows,
      forLegacyId: (legacyId, now) =>
        Effect.map(rows(now), (loaded) => loaded.get(legacyId) ?? null),
      reset: Ref.set(state, emptyState),
    };
  });
