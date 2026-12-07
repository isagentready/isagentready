/**
 * Unit tests for the outcomes daily runtime: crawler-source refresh, bounded
 * retention loop, and independent error isolation in `runDailyOutcomesSweep`.
 */
import { describe, expect, it } from "@effect/vitest";
import { DatabaseError } from "@isagentready/db/Errors";
import { Outcomes } from "@isagentready/db/Outcomes";
import { CrawlerSourceFetcher, SourceRefused } from "@isagentready/outcomes/sources";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { withDatabase } from "../../../packages/db/test/support/layers.ts";
import {
  RETENTION_IMPORT_BATCH_LIMIT,
  RETENTION_SNAPSHOT_BATCH_LIMIT,
  runCrawlerSourceRefresh,
  runDailyOutcomesSweep,
  runOutcomesRetention,
} from "../src/outcomesRuntime/cron.ts";

const encoder = new TextEncoder();

const payloadOf = (prefix: string): Uint8Array =>
  encoder.encode(`{"creationTime":"2026-08-13T00:00:00Z","prefixes":[{"ipv4Prefix":"${prefix}"}]}`);

const fixtureFetcher = (failingUrl: string | null = null): Layer.Layer<CrawlerSourceFetcher> => {
  const prefixes: Readonly<Record<string, string>> = {
    "https://developers.google.com/crawling/ipranges/common-crawlers.json": "34.100.182.96/28",
    "https://www.bing.com/toolbox/bingbot.json": "40.77.167.0/24",
    "https://openai.com/searchbot.json": "20.15.240.64/28",
    "https://openai.com/gptbot.json": "20.15.240.80/28",
    "https://openai.com/chatgpt-user.json": "20.15.240.96/28",
  };
  return Layer.succeed(
    CrawlerSourceFetcher,
    CrawlerSourceFetcher.of({
      fetch: (url) =>
        url === failingUrl
          ? Effect.fail(new SourceRefused({ reason: "request_failed" }))
          : Effect.succeed({
              body: payloadOf(prefixes[url] ?? "30.0.0.0/24"),
              etag: '"fixture-etag"',
            }),
    }),
  );
};

const fakeOutcomesRetention = (
  passes: ReadonlyArray<{ readonly imports: number; readonly snapshots: number }>,
  calls: Ref.Ref<number>,
  fail = false,
): Layer.Layer<Outcomes> =>
  Layer.effect(
    Outcomes,
    Effect.map(Effect.service(Outcomes), (real) =>
      Outcomes.of({
        ...real,
        applyRetention: Effect.gen(function* () {
          const index = yield* Ref.getAndUpdate(calls, (n) => n + 1);
          if (fail) {
            return yield* new DatabaseError({ operation: "applyRetention", message: "d1 error" });
          }
          return passes[index] ?? { imports: 0, snapshots: 0 };
        }),
      }),
    ),
  ).pipe(Layer.provide(withDatabase(Outcomes.layer)));

describe("runCrawlerSourceRefresh", () => {
  it.effect("activates all official crawler sources and returns the activation set id", () =>
    Effect.gen(function* () {
      const activationSetId = yield* runCrawlerSourceRefresh;
      const outcomes = yield* Outcomes;
      const active = yield* outcomes.activeCrawlerSnapshots;
      expect(activationSetId.length).toBeGreaterThan(0);
      expect(active).toHaveLength(5);
      expect(Arr.every(active, (row) => row.activation_set_id === activationSetId)).toBe(true);
    }).pipe(Effect.provide(Layer.merge(withDatabase(Outcomes.layer), fixtureFetcher()))),
  );
});

describe("runOutcomesRetention", () => {
  it.effect("stops after one pass when deletions are below both batch limits", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const summary = yield* runOutcomesRetention(10).pipe(
        Effect.provide(fakeOutcomesRetention([{ imports: 12, snapshots: 3 }], calls)),
      );
      expect(summary).toEqual({ imports: 12, snapshots: 3, passes: 1 });
      expect(yield* Ref.get(calls)).toBe(1);
    }),
  );

  it.effect("loops while either batch hits its limit and stops when drained", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const summary = yield* runOutcomesRetention(10).pipe(
        Effect.provide(
          fakeOutcomesRetention(
            [
              { imports: RETENTION_IMPORT_BATCH_LIMIT, snapshots: 0 },
              { imports: 40, snapshots: RETENTION_SNAPSHOT_BATCH_LIMIT },
              { imports: 0, snapshots: 5 },
            ],
            calls,
          ),
        ),
      );
      expect(summary).toEqual({
        imports: RETENTION_IMPORT_BATCH_LIMIT + 40,
        snapshots: RETENTION_SNAPSHOT_BATCH_LIMIT + 5,
        passes: 3,
      });
      expect(yield* Ref.get(calls)).toBe(3);
    }),
  );

  it.effect("caps passes at maxPasses when the backlog exceeds the limit", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const fullBatch = { imports: RETENTION_IMPORT_BATCH_LIMIT, snapshots: 0 };
      const summary = yield* runOutcomesRetention(3).pipe(
        Effect.provide(fakeOutcomesRetention([fullBatch, fullBatch, fullBatch, fullBatch], calls)),
      );
      expect(summary).toEqual({
        imports: 3 * RETENTION_IMPORT_BATCH_LIMIT,
        snapshots: 0,
        passes: 3,
      });
      expect(yield* Ref.get(calls)).toBe(3);
    }),
  );
});

describe("runDailyOutcomesSweep", () => {
  it.effect("still runs retention when crawler source refresh is refused", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const summary = yield* runDailyOutcomesSweep.pipe(
        Effect.provide(
          Layer.merge(
            fakeOutcomesRetention([{ imports: 2, snapshots: 1 }], calls),
            fixtureFetcher("https://openai.com/gptbot.json"),
          ),
        ),
      );
      expect(summary).toEqual({ refreshOk: false, retentionOk: true });
      expect(yield* Ref.get(calls)).toBe(1);
    }),
  );

  it.effect("still runs crawler source refresh when retention fails", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const summary = yield* runDailyOutcomesSweep.pipe(
        Effect.provide(Layer.merge(fakeOutcomesRetention([], calls, true), fixtureFetcher(null))),
      );
      expect(summary).toEqual({ refreshOk: true, retentionOk: false });
      expect(yield* Ref.get(calls)).toBe(1);
    }),
  );

  it.effect("reports both jobs healthy when both succeed", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const summary = yield* runDailyOutcomesSweep.pipe(
        Effect.provide(
          Layer.merge(
            fakeOutcomesRetention([{ imports: 0, snapshots: 0 }], calls),
            fixtureFetcher(null),
          ),
        ),
      );
      expect(summary).toEqual({ refreshOk: true, retentionOk: true });
    }),
  );
});
