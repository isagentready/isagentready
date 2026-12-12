// @vitest-environment happy-dom
/** Guards the entrance of a bar chart when the visitor asks for reduced motion. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { renderBarChart } from "../src/charts/draw/bar-chart.ts";
import { bars, chartWith } from "./bar-grid-geometry.ts";

// `prefersReducedMotion` keeps the first answer of `matchMedia` for the module.
// This file stubs `matchMedia` before a chart asks for the answer.
beforeAll(() => {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => {
    const list = new EventTarget();
    return Object.assign(list, {
      matches: query === "(prefers-reduced-motion: reduce)",
      media: query,
      onchange: null,
      addListener: (): void => undefined,
      removeListener: (): void => undefined,
    });
  });
});

afterAll(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("bar chart with reduced motion", () => {
  it("draws each bar at its final height at once", () => {
    const values = [7.5, 3.6, 9.2, 5.5];
    const chart = chartWith(values, true, renderBarChart);
    // No frame runs between the draw and the check.
    expect(bars(chart)).toEqual(bars(chartWith(values, false, renderBarChart)));
    expect(chart.querySelectorAll(".value-label[opacity='0']")).toHaveLength(0);
  });
});
