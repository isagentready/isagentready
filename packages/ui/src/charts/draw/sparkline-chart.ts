/** SparklineChart: a minimal line without axes or labels. */
import {
  area,
  curveBasis,
  curveLinear,
  curveMonotoneX,
  curveNatural,
  line,
  select,
  type CurveFactory,
  type Selection,
} from "d3";
import { animateElement, animatePathDraw, duration } from "./animations.ts";
import type { ChartRender } from "./chart-host.ts";
import { definitionIds, definitionUrl } from "./definition-ids.ts";
import { createAreaGradient } from "./gradients.ts";
import { computeExtent, linearScale } from "./scales.ts";
import { getColor, getThemeColors } from "./theme.ts";

type SparklineConfig = {
  readonly data: ReadonlyArray<number>;
  readonly color: string;
  readonly height: number;
  readonly showArea: boolean;
  readonly showEndDot: boolean;
  readonly strokeWidth: number;
  readonly curve: string;
  readonly animate: boolean;
};

const curves: Readonly<Record<string, CurveFactory>> = {
  linear: curveLinear,
  monotone: curveMonotoneX,
  natural: curveNatural,
  basis: curveBasis,
};

type Point = { readonly x: number; readonly y: number };

type Scale = (value: number) => number;

type Sparkline = {
  readonly svg: Selection<SVGSVGElement, unknown, null, undefined>;
  readonly points: ReadonlyArray<Point>;
  readonly xScale: Scale;
  readonly yScale: Scale;
  readonly curveFactory: CurveFactory;
  readonly color: string;
  readonly animate: boolean;
};

/** Fades an element in after a delay, when the chart animates. */
const fadeIn = <E extends SVGElement, Datum>(
  selection: Selection<E, Datum, null, undefined>,
  animate: boolean,
  fade: { readonly duration: number; readonly delay: number },
): void => {
  const node = selection.node();
  if (animate && node !== null) {
    selection.attr("opacity", 0);
    animateElement(node, { opacity: ["0", "1"] }, fade);
  }
};

const drawArea = (chart: Sparkline, fillId: string, height: number): void => {
  const areaPath = chart.svg
    .append("path")
    .datum(chart.points)
    .attr(
      "d",
      area<Point>()
        .x((point) => chart.xScale(point.x))
        .y0(height)
        .y1((point) => chart.yScale(point.y))
        .curve(chart.curveFactory),
    )
    .attr("fill", definitionUrl(fillId));
  fadeIn(areaPath, chart.animate, { duration: duration.slow, delay: duration.slow * 0.5 });
};

const drawLine = (chart: Sparkline, strokeWidth: number): void => {
  const linePath = chart.svg
    .append("path")
    .datum(chart.points)
    .attr(
      "d",
      line<Point>()
        .x((point) => chart.xScale(point.x))
        .y((point) => chart.yScale(point.y))
        .curve(chart.curveFactory),
    )
    .attr("fill", "none")
    .attr("stroke", chart.color)
    .attr("stroke-width", strokeWidth)
    .attr("stroke-linecap", "round")
    .attr("stroke-linejoin", "round");
  const lineNode = linePath.node();
  if (chart.animate && lineNode !== null) {
    void animatePathDraw(lineNode, { duration: duration.slow });
  }
};

const drawEndDot = (chart: Sparkline, background: string): void => {
  const last = chart.points.at(-1);
  if (last === undefined) {
    return;
  }
  const dot = chart.svg
    .append("circle")
    .attr("cx", chart.xScale(last.x))
    .attr("cy", chart.yScale(last.y))
    .attr("r", 3)
    .attr("fill", chart.color)
    .attr("stroke", background)
    .attr("stroke-width", 1.5);
  fadeIn(dot, chart.animate, { duration: duration.fast, delay: duration.slow });
};

export const renderSparkline: ChartRender<SparklineConfig> = (element, config, animateNow) => {
  const { data, height, showArea, showEndDot, strokeWidth } = config;
  const width = element.clientWidth;
  if (width <= 0 || data.length < 2) {
    return;
  }
  const color = getColor(config.color, element);
  const padding = showEndDot ? 4 : 1;
  select(element).select("svg").remove();
  const svg = select(element)
    .append("svg")
    .attr("width", width)
    .attr("height", height)
    .attr("viewBox", `0 0 ${width} ${height}`)
    .style("overflow", "visible");
  const fillId = definitionIds(element, "sparkline", ["fill"])("fill");
  createAreaGradient(svg.append("defs"), fillId, color, 0.25, 0);
  const chart: Sparkline = {
    svg,
    points: data.map((y, x) => ({ x, y })),
    xScale: linearScale([0, data.length - 1], [padding, width - padding], false),
    yScale: linearScale(computeExtent(data, 0.15, false), [height - padding, padding], false),
    curveFactory: curves[config.curve] ?? curveMonotoneX,
    color,
    animate: animateNow && config.animate,
  };
  if (showArea) {
    drawArea(chart, fillId, height);
  }
  drawLine(chart, strokeWidth);
  if (showEndDot) {
    drawEndDot(chart, getThemeColors(element).bg);
  }
};
