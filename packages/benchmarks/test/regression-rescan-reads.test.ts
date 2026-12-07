/**
 * Regression: one rescan message reads every observation of the wave, so a wave
 * of N entries reads N * N joined rows (RescanJob read one row by id).
 */
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Layer from "effect/Layer";
import { rankedWebsite } from "../../db/test/support/fixtures.ts";
import { createCohort, createWave, rescanObservation } from "../src/Waves.ts";
import { dataLayer, scanStarter } from "./support/layers.ts";

const reads: Array<number> = [];

const countingLayer = Layer.effect(
  Benchmarks,
  Effect.map(Effect.service(Benchmarks), (benchmarks) => ({
    ...benchmarks,
    observations: (reportId: string) =>
      Effect.tap(benchmarks.observations(reportId), (rows) =>
        Effect.sync(() => reads.push(rows.length)),
      ),
    getObservation: (observationId: string) =>
      Effect.tap(benchmarks.getObservation(observationId), (row) =>
        Effect.sync(() => reads.push(Option.isSome(row) ? 1 : 0)),
      ),
  })),
).pipe(Layer.provideMerge(dataLayer));

describe("regression: rescanObservation reads", () => {
  it.effect("reads one observation row per message", () =>
    Effect.gen(function* () {
      const size = 20;
      yield* Effect.forEach(
        Array.from({ length: size }, (_, index) => index),
        (index) => rankedWebsite(`site-${index}.example`, 50, 1_000, { category: "News" }),
      );
      yield* createCohort({
        version: "c",
        selectionCutoff: 5_000,
        cohortSeed: "seed",
        requestedPerStratum: { news: size },
      });
      const { observations } = yield* createWave({
        version: "w",
        cohortVersion: "c",
        methodologyVersion: "2026-10-30",
        profile: "ai_search_visibility",
        analysisVersion: "1",
        intendedRescanAt: 10_000,
      });
      reads.length = 0;
      yield* Effect.forEach(observations, (row) =>
        Effect.provide(rescanObservation(row.id), scanStarter([{ kind: "busy" }], [])),
      );
      const total = Arr.reduce(reads, 0, (sum, count) => sum + count);
      expect(total).toBe(size);
    }).pipe(Effect.provide(countingLayer)),
  );
});
