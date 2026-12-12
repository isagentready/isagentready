// @vitest-environment happy-dom
/** Guards the bar chart against a huge value, an ID with a special character and a redraw. */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { renderBarChart } from "../src/charts/draw/bar-chart.ts";
import { computeExtent } from "../src/charts/draw/scales.ts";
import { bars, chartWith, visibleGrid } from "./bar-grid-geometry.ts";

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-theme");
});

/**
 * The element that a paint or filter value names, or null. A browser rejects an unquoted `url()`
 * with a character such as `(`, so the test accepts only a plain ID.
 */
const target = (chart: HTMLElement, value: string | null): Element | null => {
  const id = /^url\(#([\w-]+)\)$/.exec(value ?? "")?.[1];
  return id === undefined ? null : chart.ownerDocument.getElementById(id);
};

const activeBar = (chart: HTMLElement): SVGPathElement | null =>
  chart.querySelector<SVGPathElement>(".bar");

const tooltipOpacity = (chart: HTMLElement): string | undefined =>
  chart.querySelector<HTMLElement>(".chart-tooltip")?.style.opacity;

describe("bar chart edges", () => {
  it("keeps a finite extent for a value near the largest number", () => {
    const [min, max] = computeExtent([1e308, 1.79e308], 0.15, true);
    expect(min).toBe(0);
    expect(Number.isFinite(max)).toBe(true);
    expect(max).toBeGreaterThanOrEqual(1.79e308);
    const [low] = computeExtent([-1.79e308, 1.79e308], 0.1, false);
    expect(Number.isFinite(low)).toBe(true);
  });

  it("draws bars and a grid for a value near the largest number", () => {
    const chart = chartWith([1e308, 1.79e308], false, renderBarChart);
    const [first, second] = bars(chart);
    const height = (box: typeof first): number => (box === undefined ? 0 : box.bottom - box.top);
    expect(height(first)).toBeGreaterThan(0);
    expect(height(first) / height(second)).toBeCloseTo(1e308 / 1.79e308, 2);
    expect(visibleGrid(chart).length).toBeGreaterThan(0);
  });

  it("names the gradient and the glow of the active bar with a plain ID", () => {
    document.documentElement.setAttribute("data-theme", "dark");
    const chart = chartWith([10, 4], false, renderBarChart, "chart(2026)");
    const bar = activeBar(chart);
    expect(target(chart, bar?.getAttribute("fill") ?? null)?.tagName.toLowerCase()).toBe(
      "lineargradient",
    );
    expect(target(chart, bar?.style.filter ?? null)?.tagName.toLowerCase()).toBe("filter");
  });

  it("gives the gradient of each chart without an ID its own element", () => {
    const first = chartWith([10, 4], false, renderBarChart, "");
    const second = chartWith([10, 4], false, renderBarChart, "");
    const firstFill = activeBar(first)?.getAttribute("fill") ?? null;
    const secondFill = activeBar(second)?.getAttribute("fill") ?? null;
    expect(target(first, firstFill)).not.toBeNull();
    expect(target(second, secondFill)).not.toBeNull();
    expect(firstFill).not.toBe(secondFill);
  });

  it("hides the tooltip when the chart draws again during a hover", () => {
    const chart = chartWith([10, 4], false, renderBarChart);
    activeBar(chart)?.dispatchEvent(new MouseEvent("mouseenter"));
    expect(tooltipOpacity(chart)).toBe("1");
    renderBarChart(
      chart,
      {
        data: [{ label: "A", value: 3 }],
        color: "violet",
        height: 260,
        showLabels: true,
        showValues: true,
        showGrid: true,
        animate: false,
        valueFormat: "number",
        barRadius: 4,
      },
      false,
    );
    expect(tooltipOpacity(chart)).toBe("0");
  });
});
