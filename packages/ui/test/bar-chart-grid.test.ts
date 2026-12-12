// @vitest-environment happy-dom
/**
 * Guards the gap between the grid of a bar chart and each bar, also for a bar with a negative
 * value. A grid dash next to a bar edge lowers the edge contrast below 3:1 (WCAG 1.4.11).
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { renderBarChart } from "../src/charts/draw/bar-chart.ts";
import { bars, chartWith, touches, unexplainedHoles, visibleGrid } from "./bar-grid-geometry.ts";

afterEach(() => {
  document.body.replaceChildren();
});

describe("bar chart grid", () => {
  it("keeps each grid dash away from each bar edge", () => {
    const chart = chartWith([1, 4, 10, 7, 10], false, renderBarChart);
    expect(bars(chart)).toHaveLength(5);
    // The scale runs from 0 to 12 with a tick at each 2, so the grid has 7 rows.
    expect(new Set(visibleGrid(chart).map((part) => part.y)).size).toBe(7);
    expect(touches(chart)).toEqual([]);
    expect(unexplainedHoles(chart)).toEqual([]);
  });

  it("keeps the baseline grid line away from the outline of a negative bar", () => {
    // The scale starts at 0. So the chart draws a bar with value -2 as an outline on the baseline.
    const chart = chartWith([10, -2], false, renderBarChart);
    expect(touches(chart)).toEqual([]);
    expect(unexplainedHoles(chart)).toEqual([]);
  });
});
