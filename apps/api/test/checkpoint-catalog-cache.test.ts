import { describe, expect, it } from "@effect/vitest";
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { DatabaseError } from "@isagentready/db/Errors";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";
import {
  AggregateCatalogCache,
  checkpointCatalog,
  makeAggregateCatalogCache,
} from "../src/reports/builder.ts";
import { makeRecorder, testServices } from "./support/harness.ts";

const sampleSnapshot = {
  stable_checkpoints: {
    "1.2": {
      denominator: 50,
      statuses: { pass: 40, partial: 5, fail: 5, skip: 0 },
      rates: { pass: 0.8, partial: 0.1, fail: 0.1, skip: 0 },
    },
  },
};

describe("checkpointCatalog aggregate cache", () => {
  it.effect("caches latestPublishedReport across separate per-request Benchmarks layers", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      yield* Effect.gen(function* () {
        const benchmarks = yield* Benchmarks;
        const cache = yield* makeAggregateCatalogCache;
        const reads = yield* Ref.make(0);
        // Fresh Benchmarks layer per request, matching ApiRuntime per-event Layer builds.
        const perRequestLayer = Layer.effect(
          Benchmarks,
          Effect.succeed<Benchmarks["Service"]>({
            ...benchmarks,
            latestPublishedReport: Effect.andThen(
              Ref.update(reads, (count) => count + 1),
              benchmarks.latestPublishedReport,
            ),
          }),
        );

        yield* Effect.forEach(
          [1, 2, 3, 4, 5],
          () =>
            checkpointCatalog.pipe(
              Effect.provide(perRequestLayer),
              Effect.provideService(AggregateCatalogCache, cache),
            ),
          { discard: true },
        );
        expect(yield* Ref.get(reads)).toBe(1);

        yield* TestClock.adjust("10 minutes");
        yield* checkpointCatalog.pipe(
          Effect.provide(perRequestLayer),
          Effect.provideService(AggregateCatalogCache, cache),
        );
        expect(yield* Ref.get(reads)).toBe(2);
      }).pipe(Effect.provide(testServices(recorder)));
    }),
  );

  it.effect("serves stale aggregate rows when a refresh fails", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      yield* Effect.gen(function* () {
        const benchmarks = yield* Benchmarks;
        const cache = yield* makeAggregateCatalogCache;
        const shouldFail = yield* Ref.make(false);
        const perRequestLayer = Layer.effect(
          Benchmarks,
          Effect.succeed<Benchmarks["Service"]>({
            ...benchmarks,
            latestPublishedReport: Effect.flatMap(Ref.get(shouldFail), (fail) =>
              fail
                ? Effect.fail(
                    new DatabaseError({ operation: "latestPublishedReport", message: "down" }),
                  )
                : Effect.succeedSome({
                    id: "wave-1",
                    cohort_id: "cohort-1",
                    version: "2026-q4",
                    methodology_version: "2027-01",
                    profile: "ai_search_visibility",
                    analysis_version: "1",
                    intended_rescan_at: 1_000,
                    actual_window_start: 1_000,
                    actual_window_end: 2_000,
                    status: "published" as const,
                    aggregate_snapshot: sampleSnapshot,
                    published_at: 2_000,
                    inserted_at: 1_000,
                    updated_at: 2_000,
                  }),
            ),
          }),
        );

        const warm = yield* checkpointCatalog.pipe(
          Effect.provide(perRequestLayer),
          Effect.provideService(AggregateCatalogCache, cache),
        );
        expect(warm.aggregate("1.2")?.applicable_denominator).toBe(50);

        yield* Ref.set(shouldFail, true);
        yield* TestClock.adjust("10 minutes");
        const stale = yield* checkpointCatalog.pipe(
          Effect.provide(perRequestLayer),
          Effect.provideService(AggregateCatalogCache, cache),
        );
        expect(stale.aggregate("1.2")?.applicable_denominator).toBe(50);
      }).pipe(Effect.provide(testServices(recorder)));
    }),
  );

  it.effect("propagates QueryError on cold-cache failure and recovers after 30s backoff", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      yield* Effect.gen(function* () {
        const benchmarks = yield* Benchmarks;
        const cache = yield* makeAggregateCatalogCache;
        const shouldFail = yield* Ref.make(true);
        const reads = yield* Ref.make(0);
        const perRequestLayer = Layer.effect(
          Benchmarks,
          Effect.succeed<Benchmarks["Service"]>({
            ...benchmarks,
            latestPublishedReport: Effect.andThen(
              Ref.update(reads, (count) => count + 1),
              Effect.flatMap(Ref.get(shouldFail), (fail) =>
                fail
                  ? Effect.fail(
                      new DatabaseError({ operation: "latestPublishedReport", message: "down" }),
                    )
                  : Effect.succeedNone,
              ),
            ),
          }),
        );

        const first = yield* Effect.result(
          checkpointCatalog.pipe(
            Effect.provide(perRequestLayer),
            Effect.provideService(AggregateCatalogCache, cache),
          ),
        );
        expect(Result.isFailure(first)).toBe(true);
        expect(yield* Ref.get(reads)).toBe(1);

        yield* Ref.set(shouldFail, false);
        yield* TestClock.adjust("30 seconds");
        const recovered = yield* Effect.result(
          checkpointCatalog.pipe(
            Effect.provide(perRequestLayer),
            Effect.provideService(AggregateCatalogCache, cache),
          ),
        );
        expect(Result.isSuccess(recovered)).toBe(true);
        expect(yield* Ref.get(reads)).toBe(2);
      }).pipe(Effect.provide(testServices(recorder)));
    }),
  );
});
