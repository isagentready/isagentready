/** LineChart: lines and areas of several series, with a crosshair and a tooltip. */
import {
  area,
  curveBasis,
  curveLinear,
  curveMonotoneX,
  curveNatural,
  curveStep,
  easeBackOut,
  easeCubicOut,
  extent,
  line,
  pointer,
  scalePoint,
  select,
  type CurveFactory,
  type ScaleLinear,
  type ScalePoint,
  type Selection,
} from "d3";
// The `d3` package declares no side effects, so the production build drops the side effect
// of `d3-transition` that adds `selection.transition()`. This import keeps it in each chunk.
import "d3-transition";
import { animatePathDraw, duration, easing } from "./animations.ts";
import type { ChartRender } from "./chart-host.ts";
import { definitionIds, definitionUrl } from "./definition-ids.ts";
import { createTickFormatter } from "./formatters.ts";
import { createAreaGradient, createGlowFilter, type Defs } from "./gradients.ts";
import { computeExtent, linearScale, ticksOf } from "./scales.ts";
import { getColor, getThemeColors, sequenceColor, type ThemeColors } from "./theme.ts";
import { hideTooltip, showTooltip, type TooltipItem } from "./tooltip.ts";

type Point = { readonly x: number | string; readonly y: number };

type LineChartConfig = {
  readonly series: ReadonlyArray<{
    readonly key: string;
    readonly label?: string | undefined;
    readonly color?: string | undefined;
    readonly data: ReadonlyArray<Point>;
    readonly dashed?: boolean | undefined;
  }>;
  readonly height: number;
  readonly showArea: boolean;
  readonly showDots: boolean;
  readonly showGrid: boolean;
  readonly showCrosshair: boolean;
  readonly curve: string;
  readonly animate: boolean;
  readonly xType: string;
  readonly yFormat: string;
};

/** A series with its color and its index. A definition ID or a class uses the index, not the key. */
type Series = LineChartConfig["series"][number] & {
  readonly color: string;
  readonly index: number;
};
type Group = Selection<SVGGElement, unknown, null, undefined>;

const margin = { top: 12, right: 12, bottom: 32, left: 44 };

const curves: Readonly<Record<string, CurveFactory>> = {
  linear: curveLinear,
  monotone: curveMonotoneX,
  step: curveStep,
  natural: curveNatural,
  basis: curveBasis,
};

/** The x position of a point. A category scale places a label, a linear scale places a number. */
type XScale =
  | { readonly kind: "category"; readonly scale: ScalePoint<string> }
  | { readonly kind: "number"; readonly scale: ScaleLinear<number, number> };

const xOf = (x: XScale, value: number | string): number =>
  x.kind === "category" ? (x.scale(String(value)) ?? 0) : x.scale(Number(value));

type Layout = {
  readonly element: HTMLElement;
  readonly config: LineChartConfig;
  readonly g: Group;
  readonly defs: Defs;
  readonly x: XScale;
  readonly y: ScaleLinear<number, number>;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly theme: ThemeColors;
  readonly format: (value: number) => string;
  readonly curve: CurveFactory;
  /** The ID of a definition of this draw. */
  readonly id: (name: string) => string;
};

const label = (g: Group, theme: ThemeColors): Selection<SVGTextElement, unknown, null, undefined> =>
  g
    .append("text")
    .attr("fill", theme.textMuted)
    .attr("font-size", "10px")
    .attr("font-family", "var(--font-body, sans-serif)");

const drawAxes = (layout: Layout, categories: ReadonlyArray<string>): void => {
  const { g, y, innerWidth, innerHeight, theme, config, x } = layout;
  const ticks = ticksOf(y, 5);
  if (config.showGrid) {
    for (const tick of ticks) {
      g.append("line")
        .attr("x1", 0)
        .attr("x2", innerWidth)
        .attr("y1", y(tick))
        .attr("y2", y(tick))
        .attr("stroke", theme.gridLine)
        .attr("stroke-dasharray", "2,3");
    }
  }
  for (const tick of ticks) {
    label(g, theme)
      .attr("x", -8)
      .attr("y", y(tick))
      .attr("text-anchor", "end")
      .attr("dominant-baseline", "middle")
      .text(layout.format(tick));
  }
  if (x.kind === "category") {
    for (const category of categories) {
      label(g, theme)
        .attr("x", xOf(x, category))
        .attr("y", innerHeight + 20)
        .attr("text-anchor", "middle")
        .text(category);
    }
  }
};

const lineGenerator = (layout: Layout) =>
  line<Point>()
    .x((point) => xOf(layout.x, point.x))
    .y((point) => layout.y(point.y))
    .curve(layout.curve);

type ClipRect = Selection<SVGRectElement, unknown, null, undefined>;

/**
 * The clip path that reveals the area of an animated series. The draw adds it at once and not
 * after the line draws: the chart checks its IDs at the draw, so another element could take a
 * free ID before a later append.
 */
const areaClip = (layout: Layout, series: Series, areaNode: SVGPathElement): ClipRect => {
  const clipId = layout.id(`clip-${series.index}`);
  const clipRect = layout.defs
    .append("clipPath")
    .attr("id", clipId)
    .append("rect")
    .attr("x", 0)
    .attr("width", layout.innerWidth)
    .attr("y", 0)
    .attr("height", 0);
  select(areaNode).attr("clip-path", definitionUrl(clipId));
  return clipRect;
};

/** After the line draws, the area reveals from the top and the dots pop in. */
const revealRest = (
  layout: Layout,
  area: { readonly node: SVGPathElement; readonly clip: ClipRect } | null,
  dots: ReadonlyArray<SVGCircleElement>,
): void => {
  if (area !== null) {
    select(area.node).attr("opacity", 0.8);
    area.clip
      .transition()
      .duration(duration.draw)
      .ease(easeCubicOut)
      .attr("height", layout.innerHeight);
  }
  for (const dot of dots) {
    const cx = dot.getAttribute("cx") ?? "0";
    const cy = dot.getAttribute("cy") ?? "0";
    select(dot)
      .attr("cx", 0)
      .attr("cy", 0)
      .attr("transform", `translate(${cx}, ${cy}) scale(0)`)
      .attr("opacity", 1);
    select(dot)
      .transition()
      .duration(duration.normal)
      .delay(dots.indexOf(dot) * 60)
      .ease(easeBackOut.overshoot(2))
      .attr("transform", `translate(${cx}, ${cy}) scale(1)`);
  }
};

const drawDots = (
  layout: Layout,
  series: Series,
  animate: boolean,
): ReadonlyArray<SVGCircleElement> => {
  const dots = layout.g
    .selectAll(`.dot-${series.index}`)
    .data(series.data)
    .enter()
    .append("circle")
    .attr("class", `dot-${series.index}`)
    .attr("cx", (point) => xOf(layout.x, point.x))
    .attr("cy", (point) => layout.y(point.y))
    .attr("r", 3.5)
    .attr("fill", series.color)
    .attr("stroke", layout.theme.bg)
    .attr("stroke-width", 2);
  if (!animate) {
    return [];
  }
  dots.attr("opacity", 0);
  return dots.nodes();
};

/** A dashed line draws through a mask, so the dashes stay intact. */
const drawLine = (
  layout: Layout,
  series: Series,
  path: Selection<SVGPathElement, ReadonlyArray<Point>, null, undefined>,
  delay: number,
): Promise<void> => {
  const options = { duration: duration.draw, delay, easing: easing.transition };
  if (series.dashed !== true) {
    const node = path.node();
    return node === null ? Promise.resolve() : animatePathDraw(node, options);
  }
  const maskId = layout.id(`mask-${series.index}`);
  const mask = layout.defs
    .append("mask")
    .attr("id", maskId)
    .append("path")
    .datum(series.data)
    .attr("d", lineGenerator(layout))
    .attr("fill", "none")
    .attr("stroke", "white")
    .attr("stroke-width", 2.5 + 4)
    .attr("stroke-linecap", "round")
    .attr("stroke-linejoin", "round");
  path.attr("mask", definitionUrl(maskId));
  const node = mask.node();
  return node === null ? Promise.resolve() : animatePathDraw(node, options);
};

const drawSeries = (layout: Layout, series: Series, index: number, animate: boolean): void => {
  const { g, config, innerHeight } = layout;
  const areaPath = config.showArea
    ? g
        .append("path")
        .datum(series.data)
        .attr(
          "d",
          area<Point>()
            .x((point) => xOf(layout.x, point.x))
            .y0(innerHeight)
            .y1((point) => layout.y(point.y))
            .curve(layout.curve),
        )
        .attr("fill", definitionUrl(layout.id(`area-${series.index}`)))
    : null;
  const path = g
    .append("path")
    .datum(series.data)
    .attr("d", lineGenerator(layout))
    .attr("fill", "none")
    .attr("stroke", series.color)
    .attr("stroke-width", 2.5)
    .attr("stroke-linecap", "round")
    .attr("stroke-linejoin", "round")
    .style("filter", definitionUrl(layout.id(`glow-${series.index}`)));
  if (series.dashed === true) {
    path.attr("stroke-dasharray", "6,4");
  }
  const dots = config.showDots ? drawDots(layout, series, animate) : [];
  if (animate) {
    areaPath?.attr("opacity", 0);
    const areaNode = areaPath?.node() ?? null;
    const area =
      areaNode === null ? null : { node: areaNode, clip: areaClip(layout, series, areaNode) };
    void drawLine(layout, series, path, index * 200).then(() => revealRest(layout, area, dots));
  }
};

/** The point of the series nearest to the pointer, by x position. */
const nearest = (layout: Layout, data: ReadonlyArray<Point>, mouseX: number): Point | undefined =>
  data.reduce<Point | undefined>(
    (best, point) =>
      best === undefined ||
      Math.abs(xOf(layout.x, point.x) - mouseX) < Math.abs(xOf(layout.x, best.x) - mouseX)
        ? point
        : best,
    undefined,
  );

const setupInteraction = (layout: Layout, series: ReadonlyArray<Series>): void => {
  const { g, theme, innerWidth, innerHeight, element } = layout;
  const crosshair = g
    .append("line")
    .attr("stroke", theme.textMuted)
    .attr("stroke-width", 1)
    .attr("stroke-dasharray", "3,3")
    .attr("y1", 0)
    .attr("y2", innerHeight)
    .attr("opacity", 0);
  const hoverDots = series.map((item) =>
    g
      .append("circle")
      .attr("r", 5)
      .attr("fill", item.color)
      .attr("stroke", theme.bg)
      .attr("stroke-width", 2.5)
      .attr("opacity", 0),
  );
  const overlay = g
    .append("rect")
    .attr("width", innerWidth)
    .attr("height", innerHeight)
    .attr("fill", "none")
    .attr("pointer-events", "all")
    .attr("cursor", "crosshair");
  overlay.on("mousemove", (event: MouseEvent) => {
    const [mouseX] = pointer(event, overlay.node());
    crosshair.attr("x1", mouseX).attr("x2", mouseX).attr("opacity", 1);
    const items: Array<TooltipItem> = [];
    series.forEach((item, index) => {
      const point = nearest(layout, item.data, mouseX);
      if (point !== undefined) {
        hoverDots[index]
          ?.attr("cx", xOf(layout.x, point.x))
          .attr("cy", layout.y(point.y))
          .attr("opacity", 1);
        items.push({
          color: item.color,
          label: item.label ?? item.key,
          value: layout.format(point.y),
        });
      }
    });
    const rect = element.getBoundingClientRect();
    showTooltip(element, event.clientX - rect.left, event.clientY - rect.top, items);
  });
  overlay.on("mouseleave", () => {
    crosshair.attr("opacity", 0);
    for (const dot of hoverDots) {
      dot.attr("opacity", 0);
    }
    hideTooltip(element);
  });
};

const xScaleOf = (
  config: LineChartConfig,
  series: ReadonlyArray<Series>,
  innerWidth: number,
): XScale => {
  if (config.xType === "category") {
    const categories = (series[0]?.data ?? []).map((point) => String(point.x));
    return {
      kind: "category",
      scale: scalePoint<string>().domain(categories).range([0, innerWidth]).padding(0.1),
    };
  }
  const [min = 0, max = 0] = extent(
    series.flatMap((item) => item.data.map((point) => Number(point.x))),
  );
  return { kind: "number", scale: linearScale([min, max], [0, innerWidth]) };
};

export const renderLineChart: ChartRender<LineChartConfig> = (element, config, animateNow) => {
  const width = element.clientWidth;
  if (width <= 0) {
    return;
  }
  const innerWidth = width - margin.left - margin.right;
  const innerHeight = config.height - margin.top - margin.bottom;
  const series: ReadonlyArray<Series> = config.series.map((item, index) => ({
    ...item,
    color: getColor(item.color ?? sequenceColor(index), element),
    index,
  }));
  select(element).select("svg").remove();
  const svg = select(element)
    .append("svg")
    .attr("width", width)
    .attr("height", config.height)
    .attr("viewBox", `0 0 ${width} ${config.height}`);
  const defs = svg.append("defs");
  const id = definitionIds(
    element,
    "line-chart",
    series.flatMap((item) =>
      ["area", "glow", "clip", "mask"].map((name) => `${name}-${item.index}`),
    ),
  );
  for (const item of series) {
    createAreaGradient(defs, id(`area-${item.index}`), item.color);
    createGlowFilter(defs, id(`glow-${item.index}`), item.color, 3, 0.25);
  }
  const layout: Layout = {
    element,
    config,
    g: svg.append("g").attr("transform", `translate(${margin.left}, ${margin.top})`),
    defs,
    x: xScaleOf(config, series, innerWidth),
    y: linearScale(
      computeExtent(
        series.flatMap((item) => item.data.map((point) => point.y)),
        0.1,
        false,
      ),
      [innerHeight, 0],
    ),
    innerWidth,
    innerHeight,
    theme: getThemeColors(element),
    format: createTickFormatter(config.yFormat),
    curve: curves[config.curve] ?? curveMonotoneX,
    id,
  };
  drawAxes(
    layout,
    (series[0]?.data ?? []).map((point) => String(point.x)),
  );
  series.forEach((item, index) => drawSeries(layout, item, index, animateNow && config.animate));
  if (config.showCrosshair && series.length > 0) {
    setupInteraction(layout, series);
  }
};
