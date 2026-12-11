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
  axisLabelY,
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

/** The part of the layout that sets the place of the axis labels. */
type LabelFrame = Pick<Layout, "config" | "radius" | "narrow" | "labelOffset">;

/** The font sizes and the offsets of the axis labels in a narrow and a wide container. */
const labelTypes = {
  narrow: { label: "11px", value: "11px", weight: "9px", valueDy: 14, weightDy: 26 },
  wide: { label: "13px", value: "13px", weight: "11px", valueDy: 16, weightDy: 32 },
} as const;

/** The line height of a wrapped axis name. */
const nameLineHeight = 15;

/** The radius of a legend dot. The legend line is as high as the dot. */
const legendDot = 6;

/** The ease of the polygons when they grow. It goes past the value and settles back. */
const growEase = easeElasticOut.amplitude(1.01).period(0.7);

/** The largest value of the grow ease: how far past the outer ring a dot with 100 can go. */
const growPeak = Math.max(1, ...Array.from({ length: 1001 }, (_, step) => growEase(step / 1000)));

/** The radius of a polygon dot. Its 2 px stroke adds 1 px outside the radius. */
const dotRadius = 5;

/** The space between the lowest axis label and the legend. */
const legendGap = 10;

/** The lowest edge of the label of an axis, relative to the center of the radar. */
const labelBottom = (layout: LabelFrame, datum: Datum, index: number): number => {
  const { config, radius, narrow, labelOffset } = layout;
  const type = labelTypes[narrow ? "narrow" : "wide"];
  const angle = axisAngle(index, config.data1.length);
  const hasWeight = showsWeight(config.showWeights, datum.weight);
  const lines = narrow ? wrapLabel(datum.axis) : [datum.axis];
  const shift = ((lines.length - 1) * nameLineHeight) / 2;
  // Each line is centered on its y (`dominant-baseline: middle`), so half the font size is below it.
  const half = (size: string): number => Number.parseFloat(size) / 2;
  const name = shift + half(type.label);
  const value = config.showValues ? type.valueDy + shift + half(type.value) : name;
  const weight = hasWeight
    ? (config.showValues ? type.weightDy : type.valueDy) + shift + half(type.weight)
    : value;
  return (
    axisLabelY(angle, radius + labelOffset, config.showValues, hasWeight) +
    Math.max(name, value, weight)
  );
};

/** The y of the legend line, relative to the center of the radar. The legend is below each label. */
const legendY = (layout: LabelFrame): number => {
  const { config, radius, labelOffset } = layout;
  if (!config.showLabels) {
    return radius + labelOffset + 16;
  }
  const labels = config.data1.map((datum, index) => labelBottom(layout, datum, index));
  // A polygon of the second website can have more axes than the labels, so the legend also stays
  // below the lowest place of a dot with a value of 100, also at the peak of the grow ease.
  return Math.max(radius * growPeak + dotRadius + 1, ...labels) + legendGap + legendDot;
};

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
    nameLineHeight,
  );
  const shift = ((lines.length - 1) * nameLineHeight) / 2;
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
  y: number,
): void => {
  const { config, theme, series } = layout;
  const domains = [config.domain1, config.domain2];
  const widths = domains.map((domain) => {
    const probe = svg.append("text").attr("font-size", "12px").text(domain);
    const width = probe.node()?.getComputedTextLength() ?? 0;
    probe.remove();
    return legendDot * 2 + 6 + width;
  });
  const legend = svg.append("g").attr("transform", `translate(${center}, ${center + y})`);
  let x = -((widths[0] ?? 0) + 16 + (widths[1] ?? 0)) / 2;
  domains.forEach((domain, index) => {
    legend
      .append("circle")
      .attr("cx", x + legendDot)
      .attr("cy", 0)
      .attr("r", legendDot)
      .attr("fill", series[index === 0 ? 0 : 1]);
    legend
      .append("text")
      .attr("x", x + legendDot * 2 + 6)
      .attr("y", 0)
      .attr("dominant-baseline", "central")
      .attr("fill", theme.text)
      .attr("font-size", "12px")
      .attr("font-family", "var(--font-body, sans-serif)")
      .text(domain);
    x += (widths[index] ?? 0) + 16;
  });
};

type Polygon = {
  readonly area: Selection<SVGPathElement, unknown, null, undefined>;
  readonly dots: ReadonlyArray<RadarDot>;
};

/** The fill of one polygon. The chart draws both fills first, so no fill covers an outline. */
const drawFill = (layout: Layout, d: string, index: 0 | 1): SVGPathElement | null =>
  layout.g
    .append("path")
    .attr("d", d)
    .attr("fill", layout.series[index])
    .attr("fill-opacity", 0.15)
    .attr("stroke", "none")
    .node();

/** The halo and the outline of one polygon, above both fills. */
const drawOutline = (
  layout: Layout,
  d: string,
  index: 0 | 1,
): { readonly halo: SVGPathElement | null; readonly outline: SVGPathElement | null } => {
  // A halo in the surface color keeps 3:1 at the outline where it crosses the other fill.
  const halo = layout.g
    .append("path")
    .attr("d", d)
    .attr("fill", "none")
    .attr("stroke", layout.theme.bg)
    .attr("stroke-width", 6.5)
    .attr("stroke-linejoin", "round")
    .attr("data-halo", "")
    .node();
  const outline = layout.g
    .append("path")
    .attr("d", d)
    .attr("fill", "none")
    .attr("stroke", layout.series[index])
    .attr("stroke-width", 2.5)
    .attr("stroke-linejoin", "round")
    .node();
  return { halo, outline };
};

const drawDots = (
  layout: Layout,
  data: ReadonlyArray<Datum>,
  index: 0 | 1,
  radiusOf: (value: number) => number,
  animate: boolean,
): ReadonlyArray<RadarDot> =>
  data.map((datum, axis) => {
    const point = polygonDot(
      layout.g,
      axisAngle(axis, data.length),
      radiusOf(datum.value),
      animate,
    );
    point.dot
      .attr("r", dotRadius)
      .attr("fill", layout.series[index])
      .attr("stroke", layout.theme.bg)
      .attr("stroke-width", 2)
      .attr("pointer-events", "none");
    return point;
  });

/**
 * Draws the two polygons in layers: both fills, then both halos and outlines, then both dot sets.
 * The fill of a larger polygon then never covers the outline of the smaller polygon.
 */
const drawPolygons = (
  layout: Layout,
  data: readonly [ReadonlyArray<Datum>, ReadonlyArray<Datum>],
  path: (values: ReadonlyArray<number>) => string,
  radiusOf: (value: number) => number,
  animate: boolean,
): readonly [Polygon, Polygon] => {
  const indexes = [0, 1] as const;
  const shapes = indexes.map((index) => path(data[index].map((datum) => datum.value)));
  const fills = indexes.map((index) => drawFill(layout, shapes[index] ?? "", index));
  const outlines = indexes.map((index) => drawOutline(layout, shapes[index] ?? "", index));
  const polygon = (index: 0 | 1): Polygon => ({
    area: selectAll<SVGPathElement, unknown>(
      [fills[index], outlines[index]?.halo, outlines[index]?.outline].filter(
        (node): node is SVGPathElement => node !== null && node !== undefined,
      ),
    ),
    dots: drawDots(layout, data[index], index, radiusOf, animate),
  });
  const first = polygon(0);
  return [first, polygon(1)];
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

/**
 * The room for a side label past the edge of the container. The smallest padding of the card
 * around the chart is 16 px (the large card below the `sm` breakpoint). A label keeps 8 px of it
 * free, so the label does not touch the edge of the card.
 */
const labelOverhang = 8;

/** The smallest radius of the radar when long labels take the room beside it. */
const minRadius = 40;

/**
 * The largest radius that keeps each axis label inside the container and the card padding.
 * The chart draws the labels in a hidden probe group, measures them and removes the probe.
 * The box of a label also holds the `dx` gaps of the value row.
 */
const fitRadius = (layout: Layout, center: number, half: number): number => {
  const { config } = layout;
  if (!config.showLabels) {
    return layout.radius;
  }
  const probe = layout.g.append("g").attr("visibility", "hidden");
  drawLabels({ ...layout, g: probe });
  const boxes = [...(probe.node()?.querySelectorAll<SVGGElement>(":scope > g") ?? [])].map(
    (group) => group.getBBox(),
  );
  probe.remove();
  const room = center + half;
  const limits = boxes.flatMap((box, index) => {
    const cosine = Math.cos(axisAngle(index, config.data1.length));
    // The part of the label beyond its x, on the side of the label.
    const reach = cosine > 0 ? box.x + box.width : -box.x;
    return Math.abs(cosine) < 1e-6 ? [] : [(room - reach) / Math.abs(cosine) - layout.labelOffset];
  });
  // The floor only stops a long label from removing the radar. It never makes a radar larger.
  return Math.min(layout.radius, Math.max(minRadius, Math.min(...limits)));
};

const growBoth = (
  element: HTMLElement,
  config: ComparisonRadarConfig,
  polygons: readonly [Polygon, Polygon],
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
    growEase,
  );

/** Replaces the SVG of the element. `sizeSvg` sets the height when the radius is known. */
const comparisonSvg = (
  element: HTMLElement,
  size: number,
  showLabels: boolean,
): Selection<SVGSVGElement, unknown, null, undefined> => {
  select(element).select("svg").remove();
  const svg = select(element)
    .append("svg")
    .attr("width", size)
    .style("overflow", showLabels ? "visible" : "hidden");
  svg.append("defs");
  return svg;
};

/** Sets the height of the SVG: at least 40 px more than the radar, with room for the legend. */
const sizeSvg = (
  svg: Selection<SVGSVGElement, unknown, null, undefined>,
  size: number,
  legend: number,
): void => {
  const height = Math.max(size + 40, Math.ceil(size / 2 + legend + legendDot + 2));
  svg.attr("height", height).attr("viewBox", `0 0 ${size} ${height}`);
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
  const { size, radius: frameRadius, narrow } = comparisonFrame(config, element.clientWidth);
  // A wide side label starts 14 px from the radar. The value row then fits inside a card with
  // 16 px padding at a width of 450 px. `renderers.test.ts` checks this room.
  const labelOffset = narrow ? 18 : 14;
  const svg = comparisonSvg(element, size, config.showLabels);
  const g = svg.append("g").attr("transform", `translate(${size / 2}, ${size / 2})`);
  const base: Layout = {
    config,
    g,
    radius: frameRadius,
    theme: getThemeColors(element),
    series: [getColor(seriesNames[0], element), getColor(seriesNames[1], element)],
    narrow,
    labelOffset,
  };
  // The container can be wider than the SVG. The SVG is centered, so each side has half the rest.
  const half = Math.max(0, (element.clientWidth - size) / 2) + labelOverhang;
  const radius = fitRadius(base, size / 2, half);
  const layout: Layout = { ...base, radius };
  const legend = legendY({ config, radius, narrow, labelOffset });
  sizeSvg(svg, size, legend);
  if (config.showGrid) {
    drawRadarGrid(layout.g, config.data1.length, radius, config.levels, layout.theme, true);
  }
  const r = scaleLinear().domain([0, 100]).range([0, radius]);
  const path = (values: ReadonlyArray<number>): string =>
    lineRadial<number>()
      .angle((_, index) => ((Math.PI * 2) / values.length) * index)
      .radius((value) => r(value))
      .curve(curveLinearClosed)([...values]) ?? "";
  // With reduced motion, the chart draws the final shape and each dot at its value.
  const animate = animateNow && config.animate && !prefersReducedMotion();
  const polygons = drawPolygons(layout, [config.data1, config.data2], path, r, animate);
  if (animate) {
    growBoth(element, config, polygons, path, r);
  }
  drawLabels(layout);
  drawLegend(svg, layout, size / 2, legend);
};

export const mountComparisonRadarChart = (
  element: HTMLElement,
  config: ComparisonRadarConfig,
): (() => void) => hostChart(element, config, renderComparisonRadar, () => stopFrame(element));
