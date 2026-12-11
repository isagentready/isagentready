/** ComparisonRadarChart: the radar polygons of two websites with a legend. */
import {
  curveLinearClosed,
  easeElasticOut,
  lineRadial,
  scaleLinear,
  select,
  selectAll,
  type Selection,
} from "d3";
import { prefersReducedMotion } from "./animations.ts";
import { hostChart } from "./chart-host.ts";
import { stopFrame } from "./frames.ts";
import { formatPercent } from "./formatters.ts";
import {
  appendLabelLines,
  appendWeightLine,
  axisAngle,
  axisLabel,
  drawRadarGrid,
  growPolygons,
  polygonDot,
  showsWeight,
  wrapLabel,
  type Group,
  type RadarDot,
} from "./radar-geometry.ts";
import { getColor, getThemeColors, type ThemeColors } from "./theme.ts";

type Datum = {
  readonly axis: string;
  readonly value: number;
  readonly weight?: number | undefined;
};

type ComparisonRadarConfig = {
  readonly data1: ReadonlyArray<Datum>;
  readonly data2: ReadonlyArray<Datum>;
  readonly domain1: string;
  readonly domain2: string;
  readonly height: number;
  readonly showLabels: boolean;
  readonly showValues: boolean;
  readonly showWeights: boolean;
  readonly showGrid: boolean;
  readonly levels: number;
  readonly animate: boolean;
};

/** The named colors of the first and the second website. */
const seriesNames = ["violet", "teal"] as const;

type Layout = {
  readonly config: ComparisonRadarConfig;
  readonly g: Group;
  readonly radius: number;
  readonly theme: ThemeColors;
  /** The color of each website for the theme of the chart. */
  readonly series: readonly [string, string];
  readonly narrow: boolean;
  readonly labelOffset: number;
};

/** The font sizes and the offsets of the axis labels in a narrow and a wide container. */
const labelTypes = {
  narrow: { label: "11px", value: "11px", weight: "9px", valueDy: 14, weightDy: 26 },
  wide: { label: "13px", value: "13px", weight: "11px", valueDy: 16, weightDy: 32 },
} as const;

const drawLabel = (layout: Layout, datum: Datum, other: Datum | undefined, index: number): void => {
  const { config, g, radius, theme, series, narrow, labelOffset } = layout;
  const type = labelTypes[narrow ? "narrow" : "wide"];
  const angle = axisAngle(index, config.data1.length);
  const hasWeight = showsWeight(config.showWeights, datum.weight);
  const text = axisLabel(g, angle, radius + labelOffset, config.showValues, hasWeight);
  const lines = narrow ? wrapLabel(datum.axis) : [datum.axis];
  appendLabelLines(
    text()
      .attr("fill", theme.text)
      .attr("font-size", type.label)
      .attr("font-weight", "600")
      .attr("font-family", "var(--font-body, sans-serif)"),
    lines,
    15,
  );
  const shift = ((lines.length - 1) * 15) / 2;
  if (config.showValues) {
    const value = text()
      .attr("dy", type.valueDy + shift)
      .attr("font-size", type.value)
      .attr("font-weight", "700")
      .attr("font-family", "var(--font-display, sans-serif)");
    // The value text has the text color for 4.5:1 (WCAG 1.4.3). A dot in the series color before
    // each value links the value to its website. The dot is a graphic and needs 3:1.
    // The dots are small and a space replaces the " / ", so the row keeps its old width.
    // The space stays in the text, so the two values do not join into one word.
    [datum.value, other?.value ?? 0].forEach((score, index) => {
      if (index > 0) {
        value.append("tspan").text(" ");
      }
      value
        .append("tspan")
        .attr("fill", series[index === 0 ? 0 : 1])
        .attr("font-size", "0.75em")
        .attr("aria-hidden", "true")
        .text("\u25CF");
      value.append("tspan").attr("fill", theme.text).attr("dx", 2).text(formatPercent(score));
    });
  }
  if (hasWeight) {
    appendWeightLine(
      text,
      (config.showValues ? type.weightDy : type.valueDy) + shift,
      theme.textMuted,
      type.weight,
      `${datum.weight}% weight`,
    );
  }
};

/** The legend below the radar: a dot and the domain of each website, centered. */
const drawLegend = (
  svg: Selection<SVGSVGElement, unknown, null, undefined>,
  layout: Layout,
  center: number,
): void => {
  const { config, theme, series, radius, labelOffset } = layout;
  const domains = [config.domain1, config.domain2];
  const widths = domains.map((domain) => {
    const probe = svg.append("text").attr("font-size", "12px").text(domain);
    const width = probe.node()?.getComputedTextLength() ?? 0;
    probe.remove();
    return 6 * 2 + 6 + width;
  });
  const legend = svg
    .append("g")
    .attr(
      "transform",
      `translate(${center}, ${center + radius + labelOffset + (config.showLabels ? 32 : 16)})`,
    );
  let x = -((widths[0] ?? 0) + 16 + (widths[1] ?? 0)) / 2;
  domains.forEach((domain, index) => {
    legend
      .append("circle")
      .attr("cx", x + 6)
      .attr("cy", 0)
      .attr("r", 6)
      .attr("fill", series[index === 0 ? 0 : 1]);
    legend
      .append("text")
      .attr("x", x + 6 * 2 + 6)
      .attr("y", 0)
      .attr("dominant-baseline", "central")
      .attr("fill", theme.text)
      .attr("font-size", "12px")
      .attr("font-family", "var(--font-body, sans-serif)")
      .text(domain);
    x += (widths[index] ?? 0) + 16;
  });
};

const drawPolygon = (
  layout: Layout,
  data: ReadonlyArray<Datum>,
  index: 0 | 1,
  path: (values: ReadonlyArray<number>) => string,
  radiusOf: (value: number) => number,
  animate: boolean,
): {
  readonly area: Selection<SVGPathElement, unknown, null, undefined>;
  readonly dots: ReadonlyArray<RadarDot>;
} => {
  const color = layout.series[index];
  const d = path(data.map((datum) => datum.value));
  // A halo in the surface color keeps 3:1 at the outline where it crosses the other fill.
  const halo = layout.g
    .append("path")
    .attr("d", d)
    .attr("fill", "none")
    .attr("stroke", layout.theme.bg)
    .attr("stroke-width", 6.5)
    .attr("stroke-linejoin", "round")
    .attr("data-halo", "");
  const outline = layout.g
    .append("path")
    .attr("d", d)
    .attr("fill", color)
    .attr("fill-opacity", 0.15)
    .attr("stroke", color)
    .attr("stroke-width", 2.5)
    .attr("stroke-linejoin", "round");
  const dots = data.map((datum, axis) => {
    const angle = axisAngle(axis, data.length);
    const point = polygonDot(layout.g, angle, radiusOf(datum.value), animate);
    point.dot
      .attr("r", 5)
      .attr("fill", color)
      .attr("stroke", layout.theme.bg)
      .attr("stroke-width", 2)
      .attr("pointer-events", "none");
    return point;
  });
  const area = selectAll<SVGPathElement, unknown>(
    [halo.node(), outline.node()].filter((node): node is SVGPathElement => node !== null),
  );
  return { area, dots };
};

/** The size and the radius of the radar, and whether the container is narrow. */
const comparisonFrame = (
  config: ComparisonRadarConfig,
  width: number,
): { readonly size: number; readonly radius: number; readonly narrow: boolean } => {
  const narrow = width > 0 && width < 450;
  const size = Math.min(width || config.height, config.height);
  const labelMargin = narrow ? 90 : 72;
  const margin = config.showLabels ? labelMargin : 8;
  return { size, radius: (size - margin * 2) / 2, narrow };
};

const growBoth = (
  element: HTMLElement,
  config: ComparisonRadarConfig,
  polygons: readonly [ReturnType<typeof drawPolygon>, ReturnType<typeof drawPolygon>],
  path: (values: ReadonlyArray<number>) => string,
  r: (value: number) => number,
): void =>
  growPolygons(
    element,
    [
      { values: config.data1.map((datum) => datum.value), ...polygons[0] },
      { values: config.data2.map((datum) => datum.value), ...polygons[1] },
    ],
    path,
    r,
    easeElasticOut.amplitude(1.01).period(0.7),
  );

/** Replaces the SVG of the element. The SVG has room for the legend below the radar. */
const comparisonSvg = (
  element: HTMLElement,
  size: number,
  showLabels: boolean,
): Selection<SVGSVGElement, unknown, null, undefined> => {
  select(element).select("svg").remove();
  const svg = select(element)
    .append("svg")
    .attr("width", size)
    .attr("height", size + 40)
    .attr("viewBox", `0 0 ${size} ${size + 40}`)
    .style("overflow", showLabels ? "visible" : "hidden");
  svg.append("defs");
  return svg;
};

const drawLabels = (layout: Layout): void => {
  const { config } = layout;
  if (config.showLabels) {
    config.data1.forEach((datum, index) => drawLabel(layout, datum, config.data2[index], index));
  }
};

const renderComparisonRadar = (
  element: HTMLElement,
  config: ComparisonRadarConfig,
  animateNow: boolean,
): void => {
  stopFrame(element);
  if (Math.min(config.data1.length, config.data2.length) < 3) {
    return;
  }
  const { size, radius, narrow } = comparisonFrame(config, element.clientWidth);
  const svg = comparisonSvg(element, size, config.showLabels);
  const layout: Layout = {
    config,
    g: svg.append("g").attr("transform", `translate(${size / 2}, ${size / 2})`),
    radius,
    theme: getThemeColors(element),
    series: [getColor(seriesNames[0], element), getColor(seriesNames[1], element)],
    narrow,
    // A wide side label starts 14 px from the radar. The value row then fits inside a card with
    // 16 px padding at a width of 450 px. `renderers.test.ts` checks this room.
    labelOffset: narrow ? 18 : 14,
  };
  if (config.showGrid) {
    drawRadarGrid(layout.g, config.data1.length, radius, config.levels, layout.theme, true);
  }
  const r = scaleLinear().domain([0, 100]).range([0, radius]);
  const path = (values: ReadonlyArray<number>): string =>
    lineRadial<number>()
      .angle((_, index) => ((Math.PI * 2) / values.length) * index)
      .radius((value) => r(value))
      .curve(curveLinearClosed)([...values]) ?? "";
  const animate = animateNow && config.animate;
  const first = drawPolygon(layout, config.data1, 0, path, r, animate);
  const second = drawPolygon(layout, config.data2, 1, path, r, animate);
  if (animate && !prefersReducedMotion()) {
    growBoth(element, config, [first, second], path, r);
  }
  drawLabels(layout);
  drawLegend(svg, layout, size / 2);
};

export const mountComparisonRadarChart = (
  element: HTMLElement,
  config: ComparisonRadarConfig,
): (() => void) => hostChart(element, config, renderComparisonRadar, () => stopFrame(element));
