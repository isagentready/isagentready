import { expect, test } from "vite-plus/test";
import { classifyScore, resolveGaugeScore, scoreBandColor } from "./score-scale.ts";

const themes: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  light: {
    "color-success": "light-success",
    "color-warning": "light-warning",
    "color-error": "light-error",
  },
  dark: {
    "color-success": "dark-success",
    "color-warning": "dark-warning",
    "color-error": "dark-error",
  },
};

const reader =
  (theme: string) =>
  (token: string): string =>
    themes[theme]?.[token] ?? "";

test("reads each score band color from the active theme token", () => {
  expect(scoreBandColor("green", reader("light"))).toBe("light-success");
  expect(scoreBandColor("orange", reader("light"))).toBe("light-warning");
  expect(scoreBandColor("red", reader("light"))).toBe("light-error");
});

test("follows the theme when the theme changes", () => {
  expect(scoreBandColor("green", reader("dark"))).toBe("dark-success");
  expect(scoreBandColor("green", reader("light"))).not.toBe(
    scoreBandColor("green", reader("dark")),
  );
});

test("returns null for an unknown band", () => {
  expect(scoreBandColor("purple", reader("light"))).toBeNull();
  expect(scoreBandColor(undefined, reader("light"))).toBeNull();
});

/** The shape of the scale that the server puts in the gauge config. */
const grades: ReadonlyArray<readonly [number, string]> = [
  [95, "A+"],
  [80, "A"],
  [70, "B"],
  [40, "C"],
  [20, "D"],
  [0, "F"],
];
const bands: ReadonlyArray<readonly [number, string]> = [
  [70, "green"],
  [40, "orange"],
  [0, "red"],
];

test("classifies a score with the scale from the server", () => {
  expect(classifyScore(95, grades)).toBe("A+");
  expect(classifyScore(94, grades)).toBe("A");
  expect(classifyScore(70, grades)).toBe("B");
  expect(classifyScore(0, grades)).toBe("F");
  expect(classifyScore(70, bands)).toBe("green");
  expect(classifyScore(69, bands)).toBe("orange");
  expect(classifyScore(39, bands)).toBe("red");
});

test("returns null without a scale or a score", () => {
  expect(classifyScore(80, undefined)).toBeNull();
  expect(classifyScore(Number.NaN, grades)).toBeNull();
});

const segments = [
  { value: 80, max: 100, weight: 30 },
  { value: 60, max: 100, weight: 20 },
  { value: 70, max: 100, weight: 20 },
  { value: 40, max: 100, weight: 15 },
  { value: 90, max: 100, weight: 15 },
];

test("shows the overall score and grade from the server", () => {
  expect(resolveGaugeScore({ segments, overallScore: 85, grade: "A", band: "green" })).toEqual({
    score: 85,
    grade: "A",
    band: "green",
  });
});

test("computes a weighted score from the segments when the server sends none", () => {
  expect(resolveGaugeScore({ segments, scale: { grades, bands } })).toEqual({
    score: 70,
    grade: "B",
    band: "green",
  });
});

test("averages unweighted segments when the server sends no score", () => {
  expect(
    resolveGaugeScore({ segments: [{ value: 30 }, { value: 50 }], scale: { grades, bands } }),
  ).toEqual({ score: 40, grade: "C", band: "orange" });
});
