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

  it("gives the grid of a chart with an ID that a CSS URL cannot hold its own mask", () => {
    // Parentheses are valid in an HTML ID, but an unquoted `url()` cannot hold them.
    const chart = chartWith([10, 0], false, renderBarChart, "chart(2026)");
    expect(touches(chart)).toEqual([]);
    expect(unexplainedHoles(chart)).toEqual([]);
  });

  it("gives the grid of each chart without an ID its own mask", () => {
    const first = chartWith([0, 10], false, renderBarChart, "");
    const second = chartWith([10, 0], false, renderBarChart, "");
    expect(touches(first)).toEqual([]);
    expect(touches(second)).toEqual([]);
    expect(unexplainedHoles(second)).toEqual([]);
  });

  it("draws each bar of a chart with only negative values as an outline on the baseline", () => {
    const chart = chartWith([-10, -2], false, renderBarChart);
    const baseline = 196;
    expect(bars(chart).map((box) => [box.top, box.bottom])).toEqual([
      [baseline, baseline],
      [baseline, baseline],
    ]);
    expect(touches(chart)).toEqual([]);
    expect(unexplainedHoles(chart)).toEqual([]);
  });

  it("gives the grid mask an ID that no other element in the document has", () => {
    // The page can hold an element with the ID that the chart would take next.
    // The other definitions of the chart take an ID with the same number.
    for (let index = 0; index < 100; index += 1) {
      for (const suffix of ["grid-mask", "bar-grad"]) {
        const taken = document.createElement("div");
        taken.id = `bar-chart-${index}-${suffix}`;
        document.body.appendChild(taken);
      }
    }
    const chart = chartWith([10, 0], false, renderBarChart);
    expect(touches(chart)).toEqual([]);
    expect(unexplainedHoles(chart)).toEqual([]);
    const fill = chart.querySelector(".bar")?.getAttribute("fill") ?? "";
    const gradient = document.getElementById(/^url\(#([\w-]+)\)$/.exec(fill)?.[1] ?? "");
    expect(gradient?.tagName.toLowerCase()).toBe("lineargradient");
  });
});
