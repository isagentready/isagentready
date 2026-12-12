// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { mountComparisonRadarChart } from "./comparison-radar-chart.ts";
import { hostChart } from "./chart-host.ts";
import { mountRadarChart } from "./radar-chart.ts";
import { mountScoreGauge } from "./score-gauge.ts";
import { mountSegmentedGauge } from "./segmented-gauge.ts";
import { renderSparkline } from "./sparkline-chart.ts";
import { getScoreBandColor } from "./theme.ts";

afterEach(() => {
  document.body.replaceChildren();
});

/** A chart container with a width, because happy-dom does no layout. */
const container = (id: string, width = 400): HTMLElement => {
  const element = document.createElement("div");
  element.id = id;
  Object.defineProperty(element, "clientWidth", { value: width });
  document.body.appendChild(element);
  return element;
};

const texts = (element: HTMLElement): ReadonlyArray<string> =>
  [...element.querySelectorAll("text")].map((text) => text.textContent);

const categories = [
  { axis: "AI Discovery", value: 85, weight: 30, color: "discovery", band: "green" },
  { axis: "Structured Data", value: 72, weight: 25, color: "search", band: "green" },
  { axis: "Semantics", value: 60, weight: 15, color: "semantics", band: "orange" },
  { axis: "Agent Protocols", value: 45, weight: 15, color: "protocols", band: "orange" },
  { axis: "Security", value: 90, weight: 15, color: "security", band: "green" },
];

test("the score gauge draws the track, the value arc, the value and the grade", () => {
  const element = container("gauge", 160);
  const stop = mountScoreGauge(element, {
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
  expect(element.querySelectorAll("svg")).toHaveLength(1);
  expect(element.querySelectorAll("path").length).toBeGreaterThanOrEqual(2);
  expect(texts(element)).toEqual(expect.arrayContaining(["82", "A"]));
  stop();
});

test("the segmented gauge draws one path for each segment with a value and a legend", () => {
  const element = container("segmented", 240);
  const stop = mountSegmentedGauge(element, {
    segments: categories.map(({ axis, value, weight, color }) => ({
      label: axis,
      value,
      max: 100,
      weight,
      color,
    })),
    size: "lg",
    label: "example.com",
    showValue: true,
    showGrade: true,
    showLegend: true,
    animate: false,
    trackColor: null,
  });
  expect(element.querySelectorAll("[clip-path] path")).toHaveLength(categories.length);
  expect(texts(element)).toEqual(expect.arrayContaining(["AI Discovery", "Security"]));
  expect(element.querySelector("circle")).not.toBeNull();
  stop();
});

test("the segmented gauge draws each band segment and the end dot in the color of the score band", () => {
  const element = container("segmented-band", 180);
  const stop = mountSegmentedGauge(element, {
    segments: categories.map(({ axis, value, weight }) => ({
      label: axis,
      value,
      max: 100,
      weight,
      color: "band",
    })),
    overallScore: 66,
    grade: "C",
    band: "orange",
    size: "md",
    label: null,
    showValue: true,
    showGrade: true,
    showLegend: false,
    animate: false,
    trackColor: null,
  });
  const bandColor = getScoreBandColor("orange", element);
  const fills = [...element.querySelectorAll("[clip-path] path")].map((path) =>
    path.getAttribute("fill"),
  );
  expect(fills).toHaveLength(categories.length);
  expect(new Set(fills)).toEqual(new Set([bandColor]));
  expect(element.querySelector("circle")?.getAttribute("fill")).toBe(bandColor);
  stop();
});

test("the segmented gauge draws nothing without segments", () => {
  const element = container("segmented-empty", 240);
  const stop = mountSegmentedGauge(element, {
    segments: [],
    size: "lg",
    label: null,
    showValue: true,
    showGrade: false,
    showLegend: false,
    animate: false,
    trackColor: null,
  });
  expect(element.querySelector("svg")).toBeNull();
  stop();
});

test("the radar chart draws the polygon, a dot and a label for each axis", () => {
  const element = container("radar", 320);
  const stop = mountRadarChart(element, {
    data: categories,
    color: "teal",
    height: 320,
    compact: false,
    showLabels: true,
    showValues: true,
    showWeights: true,
    showGrid: true,
    levels: 5,
    wl: "weight",
    wt: null,
    fillOpacity: 0.2,
    animate: false,
  });
  expect(texts(element)).toEqual(expect.arrayContaining(["AI Discovery", "85%", "30% weight"]));
  expect(element.querySelectorAll("circle").length).toBeGreaterThanOrEqual(categories.length);
  stop();
});

test("the compact radar chart without labels keeps a fixed size", () => {
  const element = container("radar-compact", 0);
  const stop = mountRadarChart(element, {
    data: categories,
    color: "coral",
    height: 180,
    compact: true,
    showLabels: false,
    showValues: false,
    showWeights: false,
    showGrid: false,
    levels: 3,
    wl: null,
    wt: null,
    fillOpacity: 0.2,
    animate: true,
  });
  expect(element.querySelector("svg")?.getAttribute("width")).toBe("180");
  expect(texts(element)).toEqual([]);
  stop();
});

test("the radar chart needs three axes", () => {
  const element = container("radar-small", 320);
  const stop = mountRadarChart(element, {
    data: categories.slice(0, 2),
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
  expect(element.querySelector("svg")).toBeNull();
  stop();
});

test("the comparison radar draws both values of each axis and a legend", () => {
  const element = container("comparison", 400);
  const stop = mountComparisonRadarChart(element, {
    data1: categories,
    data2: categories.map((datum) => ({ ...datum, value: datum.value - 20 })),
    domain1: "example.com",
    domain2: "example.org",
    height: 360,
    showLabels: true,
    showValues: true,
    showWeights: true,
    showGrid: true,
    levels: 5,
    animate: false,
  });
  expect(texts(element)).toEqual(
    expect.arrayContaining(["example.com", "example.org", "\u25CF85% \u25CF65%", "30% weight"]),
  );
  // A dot before each value has the color of the legend swatch of its website, in order.
  const swatches = [...element.querySelectorAll('circle[r="6"]')].map((swatch) =>
    swatch.getAttribute("fill"),
  );
  expect(new Set(swatches).size).toBe(2);
  const dots = [...element.querySelectorAll('tspan[aria-hidden="true"]')].map((dot) =>
    dot.getAttribute("fill"),
  );
  expect(dots).toEqual(categories.flatMap(() => swatches));
  stop();
});

test("the comparison radar draws both fills below each halo and outline", () => {
  const element = container("comparison-order", 400);
  const stop = mountComparisonRadarChart(element, {
    data1: categories.map((datum) => ({ ...datum, value: 40 })),
    data2: categories.map((datum) => ({ ...datum, value: 80 })),
    domain1: "example.com",
    domain2: "example.org",
    height: 360,
    showLabels: false,
    showValues: false,
    showWeights: false,
    showGrid: false,
    levels: 5,
    animate: false,
  });
  const paths = [...element.querySelectorAll("path")];
  const fills = paths.flatMap((path, index) => (path.hasAttribute("fill-opacity") ? [index] : []));
  const strokes = paths.flatMap((path, index) =>
    path.getAttribute("stroke-width") === "2.5" || path.hasAttribute("data-halo") ? [index] : [],
  );
  // An outline or a halo without `fill="none"` gets the default black fill and covers the radar.
  const strokeFills = strokes.map((index) => paths[index]?.getAttribute("fill"));
  stop();
  expect(fills).toHaveLength(2);
  expect(strokes).toHaveLength(4);
  expect(strokeFills).toEqual(["none", "none", "none", "none"]);
  // The fill of the larger second polygon must not cover the outline of the first polygon.
  expect(Math.max(...fills)).toBeLessThan(Math.min(...strokes));
});

/**
 * The widest value row of a wide label, "100% 100%" with two dots at 13 px Archivo bold. Measured
 * in Chromium. happy-dom does no text layout, so the test uses this width.
 */
const widestValueRow = 85;

/** The smallest padding of a card around a chart: the large card below the `sm` breakpoint. */
const cardPadding = 16;

test("the comparison radar keeps room for the widest value row beside the radar", () => {
  // The narrowest container that uses the wide label type, at the height of the compare page.
  const width = 450;
  const element = container("comparison-room", width);
  const axes = ["Access", "Content", "Interaction", "Security"].map((axis) => ({
    axis,
    value: 100,
  }));
  const stop = mountComparisonRadarChart(element, {
    data1: axes,
    data2: axes,
    domain1: "example.com",
    domain2: "example.org",
    height: 420,
    showLabels: true,
    showValues: true,
    showWeights: false,
    showGrid: false,
    levels: 5,
    animate: false,
  });
  const starts = [...element.querySelectorAll('g[pointer-events="none"]')].map((group) =>
    Number(/translate\(([^,]+),/.exec(group.getAttribute("transform") ?? "")?.[1] ?? Number.NaN),
  );
  stop();
  expect(starts).toHaveLength(axes.length);
  // The right label starts at its x and must end before the edge of the card padding.
  expect(width / 2 + cardPadding - Math.max(...starts)).toBeGreaterThanOrEqual(widestValueRow);
});

/** The y of a `translate(x, y)` transform. */
const translateY = (element: Element | null | undefined): number =>
  Number(/translate\([^,]+,\s*([^)]+)\)/.exec(element?.getAttribute("transform") ?? "")?.[1]);

const fontHalf = (line: Element): number =>
  Number.parseFloat(
    line.getAttribute("font-size") ?? line.closest("text")?.getAttribute("font-size") ?? "0",
  ) / 2;

/**
 * The y of the lowest edge of each line of a label text. A `dy` moves the text position from the
 * place of the previous line, so the test adds the `dy` values of the name lines.
 */
const lineBottoms = (text: Element): ReadonlyArray<number> => {
  const base = Number(text.getAttribute("dy") ?? 0);
  const lines = [...text.querySelectorAll("tspan[x]")];
  if (lines.length === 0) {
    return [base + fontHalf(text)];
  }
  let y = base;
  return lines.map((line) => {
    y += Number(line.getAttribute("dy") ?? 0);
    return y + fontHalf(line);
  });
};

const fourAxes = ["Access", "Content", "Interaction", "Security"];

test.each([
  { name: "four axes", width: 450, axes: fourAxes, others: fourAxes, weights: true },
  {
    name: "four axes without weights",
    width: 450,
    axes: fourAxes,
    others: fourAxes,
    weights: false,
  },
  {
    name: "a wrapped bottom name",
    width: 340,
    axes: ["Readable content", "Agent interfaces", "Access and discovery", "Interaction"],
    others: fourAxes,
    weights: true,
  },
  {
    name: "five axes",
    width: 450,
    axes: [...fourAxes, "Speed"],
    others: [...fourAxes, "Speed"],
    weights: true,
  },
  {
    name: "three labels and a second polygon with four axes",
    width: 450,
    axes: fourAxes.slice(0, 3),
    others: fourAxes,
    weights: false,
  },
])("the comparison radar draws the legend below each label and dot ($name)", (fixture) => {
  const element = container("comparison-legend", fixture.width);
  const data = (
    axes: ReadonlyArray<string>,
  ): ReadonlyArray<{ axis: string; value: number; weight: number }> =>
    axes.map((axis) => ({ axis, value: 100, weight: 25 }));
  const values = fixture.axes.length === fixture.others.length;
  const stop = mountComparisonRadarChart(element, {
    data1: data(fixture.axes),
    data2: data(fixture.others),
    domain1: "example.com",
    domain2: "example.org",
    height: 420,
    showLabels: true,
    showValues: values,
    showWeights: fixture.weights,
    showGrid: false,
    levels: 5,
    animate: false,
  });
  const svg = element.querySelector("svg");
  const center = translateY(svg?.querySelector(":scope > g"));
  const labelBottoms = [...element.querySelectorAll('g[pointer-events="none"]')].map(
    (group) =>
      translateY(group) + Math.max(...[...group.querySelectorAll("text")].flatMap(lineBottoms)),
  );
  // A polygon dot has a radius of 5 and a stroke of 2.
  const dotBottoms = [...element.querySelectorAll('circle[r="5"]')].map(
    (dot) => Number(dot.getAttribute("cy")) + 6,
  );
  const legend = element.querySelector('circle[r="6"]')?.parentElement;
  const legendTop = translateY(legend) - 6 - center;
  const legendBottom = translateY(legend) + 6;
  const height = Number(svg?.getAttribute("height"));
  stop();
  expect(labelBottoms).toHaveLength(fixture.axes.length);
  expect(legendTop).toBeGreaterThan(Math.max(...labelBottoms, ...dotBottoms));
  expect(legendBottom).toBeLessThanOrEqual(height);
});

test("the comparison radar keeps the legend below the dots while the polygons grow", () => {
  const frames: Array<FrameRequestCallback> = [];
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number =>
    frames.push(callback),
  );
  const element = container("comparison-grow", 450);
  const data = (axes: ReadonlyArray<string>): ReadonlyArray<{ axis: string; value: number }> =>
    axes.map((axis) => ({ axis, value: 100 }));
  const stop = mountComparisonRadarChart(element, {
    data1: data(fourAxes.slice(0, 3)),
    data2: data(fourAxes),
    domain1: "example.com",
    domain2: "example.org",
    height: 420,
    showLabels: true,
    showValues: false,
    showWeights: false,
    showGrid: false,
    levels: 5,
    animate: true,
  });
  const center = translateY(element.querySelector("svg > g"));
  const legendTop = translateY(element.querySelector('circle[r="6"]')?.parentElement) - 6 - center;
  // The elastic ease goes past the value before it settles. Each frame is 4 ms after the last.
  let lowestDot = Number.NEGATIVE_INFINITY;
  for (let frame = frames.shift(); frame !== undefined; frame = frames.shift()) {
    now += 4;
    frame(now);
    for (const dot of element.querySelectorAll('circle[r="5"]')) {
      lowestDot = Math.max(lowestDot, Number(dot.getAttribute("cy")) + 6);
    }
  }
  stop();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  expect(now).toBeGreaterThan(600);
  expect(legendTop).toBeGreaterThan(lowestDot);
});

test("the sparkline draws the area, the line and the end dot", () => {
  const element = container("spark", 200);
  const stop = hostChart(
    element,
    {
      data: [10, 20, 15, 30],
      color: "teal",
      height: 40,
      showArea: true,
      showEndDot: true,
      strokeWidth: 2,
      curve: "monotone",
      animate: false,
    },
    renderSparkline,
  );
  expect(element.querySelectorAll("path")).toHaveLength(2);
  expect(element.querySelector("circle")?.getAttribute("r")).toBe("3");
  stop();
});

test("the sparkline needs two points and a width", () => {
  const element = container("spark-empty", 0);
  const stop = hostChart(
    element,
    {
      data: [10, 20],
      color: "teal",
      height: 40,
      showArea: false,
      showEndDot: false,
      strokeWidth: 2,
      curve: "linear",
      animate: true,
    },
    renderSparkline,
  );
  expect(element.querySelector("svg")).toBeNull();
  stop();
});
