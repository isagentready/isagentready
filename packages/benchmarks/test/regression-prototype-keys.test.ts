/**
 * Regression: an industry named "constructor" collides with Object.prototype in
 * the plain-object counters. Elixir maps have no inherited keys.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { analyze } from "../src/Analyzer.ts";
import { selectStrata } from "../src/Waves.ts";

const observation = (industry: string) => ({
  status: "completed",
  reason_code: null,
  industry,
  profile_score: 50,
  overall_score: 50,
  grade: "C",
  checkpoints: [],
});

describe("regression: inherited object keys", () => {
  it("counts a stratum named constructor as Elixir Enum.frequencies does", () => {
    const snapshot = analyze({
      cohort: { version: "c", total: 2 },
      report: {
        version: "r",
        methodology_version: "2026-10-30",
        profile: "ai_search_visibility",
        analysis_version: "1",
      },
      observations: [observation("constructor"), observation("constructor")],
    });
    expect(snapshot["denominators"]).toMatchObject({ strata: { constructor: 2 } });
  });

  it.effect("requests 0 for a stratum named constructor that the caller did not request", () =>
    Effect.gen(function* () {
      const selection = yield* selectStrata(
        [{ id: "w1", domain: "a.example", category: "Constructor" }],
        { news: 1 },
        "seed",
      );
      expect(selection.frameCounts["constructor"]).toEqual({
        requested: 0,
        actual: 0,
        eligible: 1,
      });
    }),
  );
});
