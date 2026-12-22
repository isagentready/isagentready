// @vitest-environment happy-dom
/**
 * Guards the bar chart against a huge value, an ID with a special character and a redraw. Guards
 * the line chart against values with a tiny span.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { renderBarChart } from "../src/charts/draw/bar-chart.ts";
import { renderLineChart } from "../src/charts/draw/line-chart.ts";
import { scaleLinear } from "d3";
import { computeExtent, ticksOf } from "../src/charts/draw/scales.ts";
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

const config = (values: ReadonlyArray<number>): Parameters<typeof renderBarChart>[1] => ({
  data: values.map((value, index) => ({ label: `L${index}`, value, active: index === 0 })),
  color: "violet",
  height: 260,
  showLabels: true,
  showValues: true,
  showGrid: true,
  animate: false,
  valueFormat: "number",
  barRadius: 4,
});

/** A chart in the parent with a width that the test can change. */
const resizable = (
  parent: Node,
  id: string,
): { chart: HTMLElement; resize: (width: number) => void } => {
  const chart = document.createElement("div");
  chart.id = id;
  let width = 400;
  Object.defineProperty(chart, "clientWidth", { get: (): number => width });
  parent.appendChild(chart);
  return {
    chart,
    resize: (next): void => {
      width = next;
    },
  };
};

const tooltipOpacity = (chart: HTMLElement): string | undefined =>
  chart.querySelector<HTMLElement>(".chart-tooltip")?.style.opacity;

describe("bar chart edges", () => {
  it("keeps a finite extent for a value near the largest number", () => {
    const [min, max] = computeExtent([1e308, 1.79e308], 0.15, true);
    expect(min).toBe(0);
    expect(Number.isFinite(max)).toBe(true);
    expect(max).toBeGreaterThanOrEqual(1.79e308);
    const [low, high] = computeExtent([-1.79e308, -1e308], 0.1, false);
    expect(low).toBe(-Number.MAX_VALUE);
    expect(Number.isFinite(high - low)).toBe(true);
  });

  it("draws no NaN tick for values that span more than the largest number", () => {
    // No finite extent holds this span. The chart then keeps the ticks that it had before.
    const { chart } = resizable(document.body, "line-extreme");
    renderLineChart(
      chart,
      {
        series: [{ key: "a", data: [-1e308, 1e308].map((y, x) => ({ x, y })) }],
        height: 200,
        showArea: false,
        showDots: true,
        showGrid: true,
        showCrosshair: false,
        curve: "linear",
        animate: false,
        xType: "number",
        yFormat: "number",
      },
      false,
    );
    expect([...chart.querySelectorAll("text")].map((text) => text.textContent)).not.toContain(
      "NaN",
    );
  });

  it.each([
    ["subnormal y values", [1e-310, 2e-310]],
    ["y values near the smallest normal number", [1e-308, 3e-308]],
    ["y values around zero", [-2e-310, 1e-310]],
    ["the smallest positive values", [Number.MIN_VALUE, 2 * Number.MIN_VALUE]],
    ["the smallest values around zero", [-Number.MIN_VALUE, Number.MIN_VALUE]],
  ] as const)("draws the line and the dots of a series with %s", (_, values) => {
    // Issue 222: d3 computes a tick step as a power of ten. For a span below about 1e-308, that
    // power is infinite, and `nice` or `ticks` throws `RangeError: Invalid array length`.
    const { chart } = resizable(document.body, `line-tiny-${values[0]}`);
    renderLineChart(
      chart,
      {
        series: [{ key: "a", data: values.map((y, x) => ({ x, y })) }],
        height: 200,
        showArea: true,
        showDots: true,
        showGrid: true,
        showCrosshair: false,
        curve: "linear",
        animate: false,
        xType: "number",
        yFormat: "number",
      },
      false,
    );
    const dots = [...chart.querySelectorAll(".dot-0")];
    expect(dots).toHaveLength(2);
    for (const dot of dots) {
      expect(Number.isFinite(Number(dot.getAttribute("cx")))).toBe(true);
      expect(Number.isFinite(Number(dot.getAttribute("cy")))).toBe(true);
    }
    // The second value is the larger one, so its dot is higher: the chart keeps the shape.
    const [low, high] = dots.map((dot) => Number(dot.getAttribute("cy")));
    expect(high).toBeLessThan(low ?? 0);
    const shapes = [...chart.querySelectorAll("path")].map((path) => path.getAttribute("d") ?? "");
    expect(shapes.filter((shape) => shape.startsWith("M")).length).toBeGreaterThanOrEqual(2);
    expect(shapes.join(" ")).not.toContain("NaN");
    expect([...chart.querySelectorAll("text")].map((text) => text.textContent)).not.toContain(
      "NaN",
    );
  });

  it("gives no ticks where d3 throws, and the ticks of d3 elsewhere", () => {
    // d3 tries again with twice the count when no tick fits a count of 1.
    expect(ticksOf(scaleLinear().domain([1e-309, 1.6e-308]), 1)).toEqual([]);
    expect(ticksOf(scaleLinear().domain([1e-322, 1.99999999999999e-308]), 1.25)).toEqual([]);
    // A tick fits the first step of d3 here, so d3 does not try again.
    expect(ticksOf(scaleLinear().domain([1e-308, 2e-308]), 1)).toEqual([1e-308, 2e-308]);
    expect(ticksOf(scaleLinear().domain([10, 0]), 5)).toEqual([10, 8, 6, 4, 2, 0]);
    // d3 takes the last value of a domain with more than two values.
    expect(ticksOf(scaleLinear().domain([0, 1e-310, 1]), 5)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(ticksOf(scaleLinear().domain([1e-310, 1e-310]), 5)).toEqual([1e-310]);
    expect(ticksOf(scaleLinear().domain([0, 10]), 5)).toEqual([0, 2, 4, 6, 8, 10]);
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

  it("paints a hovered bar with the active gradient and glow at once, and back at once", () => {
    // A transition of a paint value runs through each number in the value. The gradient ID holds
    // a number, so each frame between the ends would name a gradient that does not exist.
    document.documentElement.setAttribute("data-theme", "dark");
    const chart = chartWith([10, 4], false, renderBarChart, "chart");
    const [active, other] = chart.querySelectorAll<SVGPathElement>(".bar");
    const restFill = other?.getAttribute("fill");
    other?.dispatchEvent(new MouseEvent("mouseenter"));
    expect(other?.getAttribute("fill")).toBe(active?.getAttribute("fill"));
    expect(other?.style.filter).toBe(active?.style.filter);
    expect(target(chart, other?.getAttribute("fill") ?? null)?.tagName.toLowerCase()).toBe(
      "lineargradient",
    );
    other?.dispatchEvent(new MouseEvent("mouseleave"));
    expect(other?.getAttribute("fill")).toBe(restFill);
    expect(other?.style.filter).toBe("none");
  });

  it("hides the tooltip when a resize to zero width removes the chart", () => {
    const { chart, resize } = resizable(document.body, "chart-zero");
    renderBarChart(chart, config([10, 4]), false);
    activeBar(chart)?.dispatchEvent(new MouseEvent("mouseenter"));
    expect(tooltipOpacity(chart)).toBe("1");
    resize(0);
    renderBarChart(chart, config([10, 4]), false);
    expect(tooltipOpacity(chart)).toBe("0");
    // The old bars go too, so the pointer cannot show the old tooltip again.
    expect(chart.querySelector("svg")).toBeNull();
  });

  it("skips a taken definition ID in the shadow root of the chart", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: "open" });
    for (let index = 0; index < 200; index += 1) {
      const taken = document.createElement("div");
      taken.id = `bar-chart-${index}-bar-grad`;
      root.appendChild(taken);
    }
    const { chart } = resizable(root, "summary");
    renderBarChart(chart, config([10, 4]), false);
    const id = /^url\(#([\w-]+)\)$/.exec(activeBar(chart)?.getAttribute("fill") ?? "")?.[1] ?? "";
    expect(root.getElementById(id)?.tagName.toLowerCase()).toBe("lineargradient");
  });

  it("finds a free definition ID after a long run of taken IDs", () => {
    for (let index = 0; index < 12_000; index += 1) {
      const taken = document.createElement("div");
      taken.id = `bar-chart-${index}-bar-grad`;
      document.body.appendChild(taken);
    }
    const { chart } = resizable(document.body, "summary");
    renderBarChart(chart, config([10, 4]), false);
    expect(
      target(chart, activeBar(chart)?.getAttribute("fill") ?? null)?.tagName.toLowerCase(),
    ).toBe("lineargradient");
  }, 60_000);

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
