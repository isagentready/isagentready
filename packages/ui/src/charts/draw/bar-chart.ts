/** BarChart: vertical bars with rounded top corners, a stagger animation and a tooltip. */
import {
  color as parseColor,
  easeElasticOut,
  interpolate,
  lab,
  scaleBand,
  select,
  type ScaleBand,
  type ScaleLinear,
  type Selection,
} from "d3";
// The `d3` package declares no side effects, so the production build drops the side effect
// of `d3-transition` that adds `selection.transition()`. This import keeps it in each chunk.
import "d3-transition";
import { animateElement, duration, prefersReducedMotion } from "./animations.ts";
import type { ChartRender } from "./chart-host.ts";
import { createTickFormatter } from "./formatters.ts";
import { createBarGradient, createGlowFilter } from "./gradients.ts";
import { computeExtent, linearScale } from "./scales.ts";
import { chartTheme, getColor, getThemeColors, type ThemeColors } from "./theme.ts";
import { hideTooltip, moveTooltip, pointerIn, showSimpleTooltip } from "./tooltip.ts";

type BarDatum = {
  readonly label: string;
  readonly value: number;
  readonly active?: boolean | undefined;
};

type BarChartConfig = {
  readonly data: ReadonlyArray<BarDatum>;
  readonly color: string;
  readonly height: number;
  readonly showLabels: boolean;
  readonly showValues: boolean;
  readonly showGrid: boolean;
  readonly animate: boolean;
  readonly valueFormat: string;
  readonly barRadius: number;
};

type Group = Selection<SVGGElement, unknown, null, undefined>;

type Layout = {
  readonly element: HTMLElement;
  readonly config: BarChartConfig;
  readonly g: Group;
  readonly x: ScaleBand<string>;
  readonly y: ScaleLinear<number, number>;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly barWidth: number;
  readonly theme: ThemeColors;
  readonly format: (value: number) => string;
  readonly rotateLabels: boolean;
  /** The fill of the active bar: the gradient. */
  readonly activeFill: string;
  /** The filter of the active bar: the glow, or `none` when the theme has no glow. */
  readonly activeFilter: string;
  /** The IDs of the definitions of this chart. */
  readonly ids: ChartIds;
};

/** An SVG path of a rectangle with only the top corners rounded. */
const roundedTopBar = (
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): string => {
  if (height <= 0) {
    return `M${x},${y + height} L${x + width},${y + height} Z`;
  }
  const corner = Math.min(radius, width / 2, height);
  return [
    `M${x},${y + height}`,
    `L${x},${y + corner}`,
    `Q${x},${y} ${x + corner},${y}`,
    `L${x + width - corner},${y}`,
    `Q${x + width},${y} ${x + width},${y + corner}`,
    `L${x + width},${y + height}`,
    "Z",
  ].join(" ");
};

const left = (layout: Layout, datum: BarDatum): number => layout.x(datum.label) ?? 0;

/** The space between a grid line and the edge of a bar. It holds both half stroke widths. */
const gridGap = 3;

type ChartIds = {
  readonly gridMask: string;
  readonly gradient: string;
  readonly glow: string;
};

let chartCount = 0;

/**
 * True for a document or a shadow root. The check reads the method, not the class: a chart in an
 * iframe has the classes of the iframe window.
 */
const holdsIds = (node: Node): node is Node & NonElementParentNode => "getElementById" in node;

const chartIds = (count: number): ChartIds => {
  const prefix = `bar-chart-${count}`;
  return {
    gridMask: `${prefix}-grid-mask`,
    gradient: `${prefix}-bar-grad`,
    glow: `${prefix}-glow`,
  };
};

/**
 * New IDs for the definitions of one chart: the grid mask, the bar gradient and the glow. The
 * element ID can hold a character that an unquoted `url()` does not accept, and two charts without
 * an ID would share one definition. So each draw takes its own plain IDs. The IDs skip each ID that
 * an element in the root of the chart already has: the document, or the shadow root of the chart.
 */
const nextChartIds = (element: HTMLElement): ChartIds => {
  const root = element.getRootNode();
  const scope = holdsIds(root) ? root : element.ownerDocument;
  const free = (ids: ChartIds): boolean =>
    Object.values(ids).every((id) => scope.getElementById(id) === null);
  chartCount += 1;
  while (!free(chartIds(chartCount))) {
    chartCount += 1;
  }
  return chartIds(chartCount);
};

/** The value that a bar shows. The scale starts at zero, so a negative value has no height. */
const barValue = (datum: BarDatum): number => Math.max(datum.value, 0);

/**
 * Each grid line runs the full width. A mask hides the grid within `gridGap` of each bar: the
 * mask holds a black copy of each bar path with a stroke of twice the gap. The bars write each
 * path to the bar and to its copy, so the gap follows each frame of the entrance animation and
 * each shape, also the flat outline of a bar with a negative value.
 * A grid dash next to a bar edge lowers the edge contrast below 3:1 (WCAG 1.4.11).
 */
const drawGrid = (layout: Layout): void => {
  const { g, y, theme, innerWidth, innerHeight, config } = layout;
  const mask = g
    .append("mask")
    .attr("id", layout.ids.gridMask)
    .attr("maskUnits", "userSpaceOnUse")
    .attr("maskContentUnits", "userSpaceOnUse")
    .attr("x", -gridGap)
    .attr("y", -gridGap)
    .attr("width", innerWidth + 2 * gridGap)
    .attr("height", innerHeight + 2 * gridGap);
  mask
    .append("rect")
    .attr("x", -gridGap)
    .attr("y", -gridGap)
    .attr("width", innerWidth + 2 * gridGap)
    .attr("height", innerHeight + 2 * gridGap)
    .attr("fill", "white");
  mask
    .selectAll(".grid-cut")
    .data(config.data)
    .enter()
    .append("path")
    .attr("class", "grid-cut")
    .attr("fill", "black")
    .attr("stroke", "black")
    .attr("stroke-width", 2 * gridGap)
    .attr("stroke-linejoin", "round");
  g.append("g")
    .attr("mask", `url(#${layout.ids.gridMask})`)
    .selectAll(".grid-line")
    .data(y.ticks(4))
    .enter()
    .append("line")
    .attr("class", "grid-line")
    .attr("x1", 0)
    .attr("x2", innerWidth)
    .attr("y1", (tick) => y(tick))
    .attr("y2", (tick) => y(tick))
    .attr("stroke", theme.gridLine)
    .attr("stroke-dasharray", "2,3");
};

/**
 * An active bar takes the gradient of the bar color. Each other bar takes a light fill and a sage
 * outline. The outline keeps 3:1 contrast on the surface (WCAG 1.4.11), and the active bar stays
 * the strongest mark.
 *
 * In the dark theme the glow makes the surface next to the bar lighter. So the gradient ends on a
 * lighter value of the bar color, and each stop keeps 3:1 on the glow. In the light theme the
 * light bar colors have little more than 3:1 on the surface, and a glow would make the surface
 * darker. So the light theme has no glow, and the gradient ends on a darker value.
 */
const barFill = (layout: Layout, datum: BarDatum): string =>
  datum.active === true ? layout.activeFill : layout.theme.gridLine;
const barStroke = (layout: Layout, datum: BarDatum): string =>
  datum.active === true ? "none" : getColor("sage", layout.element);
const barFilter = (layout: Layout, datum: BarDatum): string =>
  datum.active === true ? layout.activeFilter : "none";

/** Sets the fill and the filter of the bar. */
const paint = (node: SVGPathElement, fill: string, filter: string): void => {
  node.setAttribute("fill", fill);
  node.style.setProperty("filter", filter);
};

type Bars = Selection<SVGPathElement, BarDatum, SVGGElement, unknown>;

/** The path of a bar with the height, from the baseline up. */
const barPath = (layout: Layout, datum: BarDatum, height: number, radius: number): string =>
  roundedTopBar(left(layout, datum), layout.innerHeight - height, layout.barWidth, height, radius);

/** The final height of a bar. */
const barHeight = (layout: Layout, datum: BarDatum): number =>
  layout.innerHeight - layout.y(barValue(datum));

/** Writes the path of each bar to the bar and to its copy in the grid mask, if the grid shows. */
const pathWriter = (layout: Layout, bars: Bars): ((index: number, path: string) => void) => {
  const nodes = bars.nodes();
  const cuts = layout.g.selectAll<SVGPathElement, unknown>(".grid-cut").nodes();
  return (index, path) => {
    nodes[index]?.setAttribute("d", path);
    cuts[index]?.setAttribute("d", path);
  };
};

const growBars = (layout: Layout, bars: Bars, radius: number): void => {
  const write = pathWriter(layout, bars);
  bars.each((datum, index, nodes) => {
    write(index, barPath(layout, datum, 0, radius));
    const height = interpolate(0, barHeight(layout, datum));
    const node = nodes[index];
    if (node !== undefined) {
      // A named transition: the hover transition of the fill does not stop the growth.
      select(node)
        .transition("grow")
        .duration(duration.slow)
        .delay(index * duration.stagger)
        .ease(easeElasticOut.amplitude(1.01).period(0.7))
        .tween("d", () => (t) => write(index, barPath(layout, datum, height(t), radius)));
    }
  });
};

const drawBars = (layout: Layout, animate: boolean): void => {
  const { element, config, g, barWidth } = layout;
  const radius = Math.min(config.barRadius, barWidth / 2);
  const bars = g
    .selectAll<SVGPathElement, BarDatum>(".bar")
    .data(config.data)
    .enter()
    .append("path")
    .attr("class", "bar")
    .attr("fill", (datum) => barFill(layout, datum))
    .attr("stroke", (datum) => barStroke(layout, datum))
    .attr("stroke-width", 1.5)
    .attr("cursor", "pointer")
    .style("filter", (datum) => barFilter(layout, datum));
  if (animate) {
    growBars(layout, bars, radius);
  } else {
    const write = pathWriter(layout, bars);
    bars.each((datum, index) =>
      write(index, barPath(layout, datum, barHeight(layout, datum), radius)),
    );
  }
  // The hover sets the paint at once. A transition between a color and a `url()` value has no
  // frames in between, and a transition of a `url()` value runs through each number in the ID.
  // Each handler holds its own bar, so the handler needs no class check of the event target.
  bars.each((datum, index, nodes) => {
    const node = nodes[index];
    if (node === undefined) {
      return;
    }
    select(node)
      .on("mouseenter", (event: MouseEvent) => {
        paint(node, layout.activeFill, layout.activeFilter);
        const { x, y: top } = pointerIn(element, event);
        showSimpleTooltip(element, x, top, datum.label, layout.format(datum.value));
      })
      .on("mousemove", (event: MouseEvent) => moveTooltip(element, event))
      .on("mouseleave", () => {
        paint(node, barFill(layout, datum), barFilter(layout, datum));
        hideTooltip(element);
      });
  });
};

const drawValues = (layout: Layout, animate: boolean): void => {
  const { g, config, barWidth, y, theme } = layout;
  const labels = g
    .selectAll(".value-label")
    .data(config.data)
    .enter()
    .append("text")
    .attr("class", "value-label")
    .attr("x", (datum) => left(layout, datum) + barWidth / 2)
    .attr("y", (datum) => y(barValue(datum)) - 10)
    .attr("text-anchor", "middle")
    .attr("fill", theme.text)
    .attr("font-size", "11px")
    .attr("font-weight", "600")
    .attr("font-family", "var(--font-body, sans-serif)")
    .text((datum) => layout.format(datum.value));
  if (animate) {
    labels.attr("opacity", 0);
    for (const node of labels.nodes()) {
      animateElement(
        node,
        { opacity: ["0", "1"] },
        { duration: duration.fast, delay: config.data.length * duration.stagger + 200 },
      );
    }
  }
};

const drawLabels = (layout: Layout, barColor: string): void => {
  const { g, config, barWidth, innerHeight, theme, rotateLabels } = layout;
  const center = (datum: BarDatum): number => left(layout, datum) + barWidth / 2;
  g.selectAll(".x-label")
    .data(config.data)
    .enter()
    .append("text")
    .attr("class", "x-label")
    .attr("x", center)
    .attr("y", innerHeight + 22)
    .attr("text-anchor", rotateLabels ? "end" : "middle")
    .attr("transform", (datum) =>
      rotateLabels ? `rotate(-45, ${center(datum)}, ${innerHeight + 22})` : null,
    )
    .attr("fill", (datum) => (datum.active === true ? theme.text : theme.textMuted))
    .attr("font-size", "11px")
    .attr("font-weight", (datum) => (datum.active === true ? "700" : "400"))
    .attr("font-family", "var(--font-body, sans-serif)")
    .text((datum) => datum.label);
  const dotY = rotateLabels ? innerHeight + 44 : innerHeight + 34;
  for (const datum of config.data.filter((item) => item.active === true)) {
    g.append("circle")
      .attr("cx", center(datum))
      .attr("cy", dotY)
      .attr("r", 2.5)
      .attr("fill", barColor);
  }
};

export const renderBarChart: ChartRender<BarChartConfig> = (element, config, animateNow) => {
  // A redraw removes the old SVG, also at zero width: the old bars must not take the pointer.
  // The hovered bar goes with the SVG, so no `mouseleave` event hides its tooltip.
  select(element).select("svg").remove();
  hideTooltip(element);
  const containerWidth = element.clientWidth;
  if (containerWidth <= 0) {
    return;
  }
  const { data, showLabels, showValues, height } = config;
  // An estimate of the bar width decides the label rotation before the layout.
  const rotateLabels = showLabels && (containerWidth / data.length) * 0.65 < 50;
  const margin = {
    top: showValues ? 24 : 8,
    right: 8,
    bottom: showLabels ? (rotateLabels ? 70 : 40) : 8,
    left: 8,
  };
  const innerWidth = containerWidth - margin.left - margin.right;
  const innerHeight = height - margin.top - margin.bottom;
  const barColor = getColor(config.color, element);
  const svg = select(element)
    .append("svg")
    .attr("width", containerWidth)
    .attr("height", height)
    .attr("viewBox", `0 0 ${containerWidth} ${height}`)
    .style("overflow", "visible");
  const defs = svg.append("defs");
  const dark = chartTheme(element) === "dark";
  // The lighter value steps up in Lab, so a bright color such as gold keeps its hue. A value that
  // d3 cannot parse, for example a CSS variable, keeps one flat color.
  const parsed = parseColor(barColor);
  const gradientEnd =
    parsed === null
      ? barColor
      : (dark ? lab(parsed).brighter(0.5) : parsed.darker(0.5)).formatHex();
  const ids = nextChartIds(element);
  createBarGradient(defs, ids.gradient, barColor, gradientEnd);
  if (dark) {
    createGlowFilter(defs, ids.glow, barColor, 6, 0.3);
  }
  const x = scaleBand<string>()
    .domain(data.map((datum) => datum.label))
    .range([0, innerWidth])
    .padding(0.35);
  const layout: Layout = {
    element,
    config,
    g: svg.append("g").attr("transform", `translate(${margin.left}, ${margin.top})`),
    x,
    y: linearScale(computeExtent(data.map(barValue), 0.15, true), [innerHeight, 0]),
    innerWidth,
    innerHeight,
    barWidth: x.bandwidth(),
    theme: getThemeColors(element),
    format: createTickFormatter(config.valueFormat),
    rotateLabels,
    activeFill: `url(#${ids.gradient})`,
    activeFilter: dark ? `url(#${ids.glow})` : "none",
    ids,
  };
  const animate = animateNow && config.animate && !prefersReducedMotion();
  if (config.showGrid) {
    drawGrid(layout);
  }
  drawBars(layout, animate);
  if (showValues) {
    drawValues(layout, animate);
  }
  if (showLabels) {
    drawLabels(layout, barColor);
  }
};
