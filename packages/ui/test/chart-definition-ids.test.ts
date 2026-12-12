// @vitest-environment happy-dom
/**
 * Guards the IDs of the SVG definitions of each chart. A browser rejects an unquoted `url()` with
 * a character such as `(`, and then paints the mark without its gradient, glow, mask or clip path.
 * Two charts without an ID must not share one definition.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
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

/** The kind of definition that each property names. */
const kinds: Readonly<Record<string, string>> = {
  fill: "lineargradient",
  stroke: "lineargradient",
  filter: "filter",
  mask: "mask",
  "clip-path": "clippath",
};

type Reference = { readonly property: string; readonly value: string };

/** Each `url()` value in the chart: in a paint attribute or in the inline filter style. */
const references = (chart: HTMLElement): ReadonlyArray<Reference> =>
  [...chart.querySelectorAll("*")].flatMap((node) => {
    const style = node instanceof SVGElement || node instanceof HTMLElement ? node.style : null;
    const values: ReadonlyArray<Reference> = [
      ...Object.keys(kinds).map((property) => ({
        property,
        value: node.getAttribute(property) ?? "",
      })),
      { property: "filter", value: style?.getPropertyValue("filter") ?? "" },
    ];
    return values.filter((reference) => reference.value.startsWith("url("));
  });

/** The references at rest, and the references while the pointer is on each hover target. */
const allReferences = (chart: HTMLElement): ReadonlyArray<Reference> => [
  ...references(chart),
  ...[...chart.querySelectorAll(".bar, .segment")].flatMap((target) => {
    target.dispatchEvent(new MouseEvent("mouseenter"));
    const during = references(chart);
    target.dispatchEvent(new MouseEvent("mouseleave"));
    return during;
  }),
];

/**
 * A message for each reference that names no definition of the right kind in this chart, and for
 * each definition of the chart that no reference names. Like a browser, the check accepts only a
 * plain ID and takes the first element with the ID.
 */
const problems = (chart: HTMLElement): ReadonlyArray<string> => {
  const found = allReferences(chart);
  const named = new Set<Element>();
  const wrong = found.flatMap(({ property, value }) => {
    const id = /^url\(#([\w-]+)\)$/.exec(value)?.[1];
    const target = id === undefined ? null : document.getElementById(id);
    if (
      target === null ||
      !chart.contains(target) ||
      target.tagName.toLowerCase() !== kinds[property]
    ) {
      return [`${property}: ${value} names no ${kinds[property] ?? "definition"} of this chart`];
    }
    named.add(target);
    return [];
  });
  const unused = [...chart.querySelectorAll("linearGradient, filter, mask, clipPath")]
    .filter((definition) => !named.has(definition))
    .map((definition) => `no reference names ${definition.tagName} ${definition.id}`);
  return found.length === 0 ? ["the chart has no reference"] : [...wrong, ...unused];
};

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

  it("adds the area clip path of an animated line chart at the draw", () => {
    // The chart checks its IDs at the draw. A clip path that the chart adds later can find its ID
    // taken by an element that the page added in the meantime.
    const chart = container("line-clip");
    charts.find(([name]) => name === "line chart")?.[1](chart);
    const clips = [...chart.querySelectorAll("path[clip-path]")].map((path) =>
      document.getElementById(
        /^url\(#([\w-]+)\)$/.exec(path.getAttribute("clip-path") ?? "")?.[1] ?? "",
      ),
    );
    expect(clips.map((clip) => clip?.tagName.toLowerCase())).toEqual(labels.map(() => "clippath"));
  });

  it("skips each ID that an element in the document already has", async () => {
    // The module counts its draws, so the test loads a new module that counts from 0.
    vi.resetModules();
    const { definitionIds } = await import("../src/charts/draw/definition-ids.ts");
    for (let index = 0; index < 50; index += 1) {
      const taken = document.createElement("div");
      taken.id = `test-chart-${index}-glow`;
      document.body.appendChild(taken);
    }
    const id = definitionIds(container("free"), "test-chart", ["fill", "glow"]);
    expect(document.getElementById(id("fill"))).toBeNull();
    expect(document.getElementById(id("glow"))).toBeNull();
  });

  for (const [name, draw] of charts) {
    it(`gives each definition of the ${name} a plain ID when the element ID holds a parenthesis`, () => {
      document.documentElement.setAttribute("data-theme", "dark");
      const chart = container("chart(2026)");
      draw(chart);
      expect(problems(chart)).toEqual([]);
    });

    it(`gives the definitions of two ${name}s without an ID their own elements`, () => {
      document.documentElement.setAttribute("data-theme", "dark");
      const first = container("");
      const second = container("");
      draw(first);
      draw(second);
      expect(problems(first)).toEqual([]);
      expect(problems(second)).toEqual([]);
    });
  }
});
