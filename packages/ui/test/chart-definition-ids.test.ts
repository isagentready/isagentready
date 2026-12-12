// @vitest-environment happy-dom
/**
 * Guards the IDs of the SVG definitions of each chart. A browser rejects an unquoted `url()` with
 * a character such as `(`, and then paints the mark without its gradient, glow, mask or clip path.
 * Two charts without an ID must not share one definition.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { renderBarChart } from "../src/charts/draw/bar-chart.ts";
import { renderDonutChart } from "../src/charts/draw/donut-chart.ts";
import { renderLineChart } from "../src/charts/draw/line-chart.ts";
import { mountRadarChart } from "../src/charts/draw/radar-chart.ts";
import { mountScoreGauge } from "../src/charts/draw/score-gauge.ts";
import { renderSegmentedBar } from "../src/charts/draw/segmented-bar.ts";
import { mountSegmentedGauge } from "../src/charts/draw/segmented-gauge.ts";
import { renderSparkline } from "../src/charts/draw/sparkline-chart.ts";

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-theme");
});

const container = (id: string): HTMLElement => {
  const element = document.createElement("div");
  element.id = id;
  Object.defineProperty(element, "clientWidth", { value: 400 });
  document.body.appendChild(element);
  return element;
};

// Labels and keys with characters that an unquoted `url()` does not accept.
const labels = ["Discovery (beta)", "Data, structured", "Security"];

/** Each renderer, with the options that draw each of its definitions. */
const charts: ReadonlyArray<readonly [string, (element: HTMLElement) => void]> = [
  [
    "bar chart",
    (element) =>
      renderBarChart(
        element,
        {
          data: labels.map((label, index) => ({ label, value: 10 - index, active: index === 0 })),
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
      ),
  ],
  [
    "donut chart",
    (element) =>
      renderDonutChart(
        element,
        {
          segments: labels.map((label, index) => ({ label, value: 10 + index })),
          height: 240,
          innerRadiusRatio: 0.6,
          showLabels: true,
          showLegend: true,
          showTotal: true,
          totalLabel: "Total",
          animate: false,
          cornerRadius: 4,
          padAngle: 0.02,
        },
        false,
      ),
  ],
  [
    "line chart",
    (element) =>
      renderLineChart(
        element,
        {
          series: labels.map((key, index) => ({
            key,
            data: [1, 4, 2].map((y, x) => ({ x, y: y + index })),
            dashed: index === 1,
          })),
          height: 200,
          showArea: true,
          showDots: false,
          showGrid: true,
          showCrosshair: false,
          curve: "linear",
          animate: true,
          xType: "number",
          yFormat: "number",
        },
        true,
      ),
  ],
  [
    "radar chart",
    (element) => {
      mountRadarChart(element, {
        data: [...labels, "Protocols"].map((axis, index) => ({ axis, value: 50 + index * 10 })),
        color: "teal",
        height: 320,
        compact: false,
        showLabels: true,
        showValues: true,
        showWeights: false,
        showGrid: true,
        levels: 5,
        wl: null,
        wt: null,
        fillOpacity: 0.2,
        animate: false,
      });
    },
  ],
  [
    "score gauge",
    (element) => {
      mountScoreGauge(element, {
        value: 82,
        max: 100,
        grade: "A",
        band: "green",
        size: "md",
        color: "auto",
        label: "Overall",
        showValue: true,
        showGrade: true,
        animate: false,
        trackColor: null,
      });
    },
  ],
  [
    "segmented bar",
    (element) =>
      renderSegmentedBar(
        element,
        {
          segments: labels.map((label, index) => ({ label, value: 10 + index })),
          height: 24,
          showLabels: true,
          showValues: true,
          showPercent: true,
          animate: false,
          barRadius: 6,
          gap: 2,
        },
        false,
      ),
  ],
  [
    "segmented gauge",
    (element) => {
      mountSegmentedGauge(element, {
        segments: labels.map((label, index) => ({
          label,
          value: 60 + index * 10,
          max: 100,
          weight: 1,
          color: "band",
        })),
        size: "lg",
        label: null,
        showValue: true,
        showGrade: true,
        showLegend: false,
        animate: false,
        trackColor: null,
      });
    },
  ],
  [
    "sparkline",
    (element) =>
      renderSparkline(
        element,
        {
          data: [1, 4, 2, 5],
          color: "violet",
          height: 40,
          showArea: true,
          showEndDot: true,
          strokeWidth: 2,
          curve: "linear",
          animate: false,
        },
        false,
      ),
  ],
];

const paintAttributes = ["fill", "stroke", "filter", "mask", "clip-path"];

/** Each `url()` value in the chart: in a paint attribute or in the inline filter style. */
const references = (chart: HTMLElement): ReadonlyArray<string> =>
  [...chart.querySelectorAll("*")].flatMap((node) => {
    const values = paintAttributes.map((name) => node.getAttribute(name) ?? "");
    const style = node instanceof SVGElement || node instanceof HTMLElement ? node.style : null;
    return [...values, style?.getPropertyValue("filter") ?? ""].filter((value) =>
      value.startsWith("url("),
    );
  });

/**
 * The definitions that the `url()` values name, or a message for each value that names none. Like
 * a browser, the check accepts only a plain ID and takes the first element with the ID.
 */
const resolve = (chart: HTMLElement): ReadonlyArray<string | Element> =>
  references(chart).map((value) => {
    const id = /^url\(#([\w-]+)\)$/.exec(value)?.[1];
    const target = id === undefined ? null : document.getElementById(id);
    const definition =
      target !== null &&
      chart.contains(target) &&
      ["lineargradient", "filter", "mask", "clippath"].includes(target.tagName.toLowerCase());
    return definition ? target : `${value} names no definition of this chart`;
  });

/** Waits for the line chart, which adds the clip path of its area after the line draws. */
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 1600));

describe("chart definition IDs", () => {
  it("draws the dots of a line series with a key that a CSS selector cannot hold", () => {
    const chart = container("line-dots");
    renderLineChart(
      chart,
      {
        series: labels.map((key, index) => ({
          key,
          data: [1, 4, 2].map((y, x) => ({ x, y: y + index })),
        })),
        height: 200,
        showArea: false,
        showDots: true,
        showGrid: false,
        showCrosshair: false,
        curve: "linear",
        animate: false,
        xType: "number",
        yFormat: "number",
      },
      false,
    );
    expect(chart.querySelectorAll("circle")).toHaveLength(labels.length * 3);
  });

  for (const [name, draw] of charts) {
    it(`gives each definition of the ${name} a plain ID when the element ID holds a parenthesis`, async () => {
      document.documentElement.setAttribute("data-theme", "dark");
      const chart = container("chart(2026)");
      draw(chart);
      await settle();
      const resolved = resolve(chart);
      expect(resolved.length).toBeGreaterThan(0);
      expect(resolved.filter((item) => typeof item === "string")).toEqual([]);
    });

    it(`gives the definitions of two ${name}s without an ID their own elements`, async () => {
      document.documentElement.setAttribute("data-theme", "dark");
      const first = container("");
      const second = container("");
      draw(first);
      draw(second);
      await settle();
      expect(resolve(first).filter((item) => typeof item === "string")).toEqual([]);
      expect(resolve(second).filter((item) => typeof item === "string")).toEqual([]);
    });
  }
});
