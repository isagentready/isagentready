/**
 * The scaling checks of `src/scaling.ts` can fail: each check rejects a
 * function that grows too fast and accepts a linear one.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Str from "effect/String";
import {
  expectLinearSteps,
  expectLinearTime,
  expectLinearTimeEffect,
  maxStepRatio,
  maxTimeRatio,
  stepRatio,
  stepsOf,
  timeRatio,
  heavyTestTimeout,
} from "../src/scaling.ts";

const list = (size: number): ReadonlyArray<{ readonly value: number }> =>
  Arr.makeBy(size, (value) => ({ value }));

/** For each item, a pass over the whole list. */
const quadraticList = (items: ReadonlyArray<{ readonly value: number }>): number =>
  Arr.reduce(items, 0, (sum, item) =>
    Arr.reduce(items, sum, (inner, other) => (other.value === item.value ? inner + 1 : inner)),
  );

const linearList = (items: ReadonlyArray<{ readonly value: number }>): number =>
  Arr.reduce(items, 0, (sum, item) => sum + item.value);

/**
 * For each pair of positions, a loop over the text: cubic work. A cubic
 * function gives a time ratio near 4 096, far above the bound, so this test
 * cannot pass by chance. A quadratic function gives about 256 (the step
 * check above rejects it deterministically).
 */
const cubicText = (text: string): number => {
  let found = 0;
  for (let start = 0; start < text.length; start += 1) {
    for (let end = start; end < text.length; end += 1) {
      for (let index = start; index < end; index += 16) {
        found += text[index] === "b" ? 1 : 0;
      }
    }
  }
  return found;
};

describe("the step check", () => {
  it("counts the reads of a function on its input", () => {
    expect(stepsOf(list(10), linearList)).toBeGreaterThan(10);
  });

  it(
    "accepts a linear function",
    () => {
      expectLinearSteps(200, list, linearList);
    },
    heavyTestTimeout,
  );

  it(
    "rejects a quadratic function",
    () => {
      expect(stepRatio(50, list, quadraticList)).toBeGreaterThan(maxStepRatio);
    },
    heavyTestTimeout,
  );
});

describe("the time check", () => {
  it(
    "accepts a linear function",
    () => {
      expectLinearTime(
        20_000,
        (size) => Str.repeat("a", size),
        (text) => Str.split(text, "b"),
      );
    },
    heavyTestTimeout,
  );

  it(
    "rejects a cubic function",
    () => {
      expect(timeRatio(40, (size) => Str.repeat("a", size), cubicText)).toBeGreaterThan(
        maxTimeRatio,
      );
    },
    heavyTestTimeout,
  );
});

describe("the time check of an Effect", () => {
  it.effect(
    "accepts a linear Effect",
    () =>
      expectLinearTimeEffect((scale) =>
        Effect.sync(() => Str.split(Str.repeat("a", 20_000 * scale), "b")),
      ),
    heavyTestTimeout,
  );

  it.effect(
    "rejects a cubic Effect",
    () =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          expectLinearTimeEffect((scale) =>
            Effect.sync(() => cubicText(Str.repeat("a", 40 * scale))),
          ),
        );
        expect(Exit.isFailure(exit)).toBe(true);
      }),
    heavyTestTimeout,
  );
});
