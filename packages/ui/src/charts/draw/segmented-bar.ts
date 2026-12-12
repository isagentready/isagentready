/** SegmentedBar: a horizontal stacked bar with values, a tooltip and a legend. */
import { easeElasticOut, select, type Selection } from "d3";
// The `d3` package declares no side effects, so the production build drops the side effect
// of `d3-transition` that adds `selection.transition()`. This import keeps it in each chunk.
import "d3-transition";
import { animateElement, duration, prefersReducedMotion } from "./animations.ts";
import type { ChartRender } from "./chart-host.ts";
import { definitionIds, definitionUrl } from "./definition-ids.ts";
import { createDimGlowFilter, createGlowFilter } from "./gradients.ts";
import {
  getColor,
  getThemeColors,
  labelColorOn,
  sequenceColor,
  type ThemeColors,
} from "./theme.ts";
import { hideTooltip, moveTooltip, pointerIn, showSimpleTooltip } from "./tooltip.ts";

type SegmentedBarConfig = {
  readonly segments: ReadonlyArray<{
    readonly label: string;
    readonly value: number;
    readonly color?: string | undefined;
  }>;
  readonly height: number;
  readonly showLabels: boolean;
  readonly showValues: boolean;
  readonly showPercent: boolean;
  readonly animate: boolean;
  readonly barRadius: number;
  readonly gap: number;
};

type Segment = {
  readonly index: number;
  readonly label: string;
  readonly value: number;
  readonly color: string;
  readonly x: number;
  readonly width: number;
  readonly proportion: number;
};

type Group = Selection<SVGGElement, unknown, null, undefined>;

const percent = (segment: Segment): string => `${Math.round(segment.proportion * 100)}%`;

const layoutSegments = (
  element: Element,
  config: SegmentedBarConfig,
  width: number,
  total: number,
): ReadonlyArray<Segment> => {
  const available = width - config.gap * (config.segments.length - 1);
  let x = 0;
  return config.segments.map((segment, index) => {
    const proportion = segment.value / total;
    const result = {
      index,
      label: segment.label,
      value: segment.value,
      color: getColor(segment.color ?? sequenceColor(index), element),
      x,
      width: proportion * available,
      proportion,
    };
    x += result.width + config.gap;
    return result;
  });
};

const drawValues = (
  bars: Group,
  segments: ReadonlyArray<Segment>,
  config: SegmentedBarConfig,
  animate: boolean,
): void => {
  const labels = bars
    .selectAll(".seg-value")
    .data(segments.filter((segment) => segment.width > 36))
    .enter()
    .append("text")
    .attr("class", "seg-value")
    .attr("x", (segment) => segment.x + segment.width / 2)
    .attr("y", config.height / 2)
    .attr("text-anchor", "middle")
    .attr("dominant-baseline", "central")
    .attr("fill", (segment) => labelColorOn(segment.color))
    .attr("font-size", `${Math.min(config.height * 0.4, 13)}px`)
    .attr("font-weight", "700")
    .attr("font-family", "var(--font-body, sans-serif)")
    .attr("pointer-events", "none")
    .text((segment) => (config.showPercent ? percent(segment) : segment.value));
  if (animate) {
    labels.attr("opacity", 0);
    for (const node of labels.nodes()) {
      animateElement(
        node,
        { opacity: ["0", "1"] },
        { duration: duration.fast, delay: segments.length * duration.stagger + 200 },
      );
    }
  }
};

/** The legend wraps to a new row when the next item does not fit. */
const drawLegend = (
  g: Group,
  segments: ReadonlyArray<Segment>,
  config: SegmentedBarConfig,
  width: number,
  theme: ThemeColors,
): void => {
  const legend = g.append("g").attr("transform", `translate(0, ${config.height + 16})`);
  const dotSize = 8;
  let x = 0;
  let y = 0;
  for (const segment of segments) {
    const item = legend.append("g").attr("class", "legend-item");
    item
      .append("circle")
      .attr("cx", x + dotSize / 2)
      .attr("cy", y + dotSize / 2 + 1)
      .attr("r", dotSize / 2)
      .attr("fill", segment.color);
    const text = item
      .append("text")
      .attr("x", x + dotSize + 6)
      .attr("y", y + dotSize)
      .attr("fill", theme.textMuted)
      .attr("font-size", "11px")
      .attr("font-weight", "500")
      .attr("font-family", "var(--font-body, sans-serif)")
      .text(`${segment.label} ${config.showPercent ? percent(segment) : segment.value}`);
    x += dotSize + 6 + (text.node()?.getComputedTextLength() ?? 0) + 20;
    if (x > width - 50 && segment.index < segments.length - 1) {
      x = 0;
      y += 20;
    }
  }
};

const drawBars = (
  element: HTMLElement,
  id: (name: string) => string,
  bars: Group,
  segments: ReadonlyArray<Segment>,
  config: SegmentedBarConfig,
  animate: boolean,
): void => {
  const subtle = (segment: Segment): string => definitionUrl(id(`subtle-glow-${segment.index}`));
  const rects = bars
    .selectAll<SVGRectElement, Segment>(".segment")
    .data(segments)
    .enter()
    .append("rect")
    .attr("class", "segment")
    .attr("y", 0)
    .attr("height", config.height)
    .attr("fill", (segment) => segment.color)
    .attr("cursor", "pointer")
    .style("filter", subtle)
    .attr("x", (segment) => segment.x);
  if (animate) {
    rects.attr("width", 0);
    rects
      .transition()
      .duration(duration.slow)
      .delay((_segment, index) => index * 80)
      .ease(easeElasticOut.amplitude(1.01).period(0.7))
      .attr("width", (segment) => segment.width);
  } else {
    rects.attr("width", (segment) => segment.width);
  }
  rects
    .on("mouseenter", (event: MouseEvent, segment) => {
      // Only the glow marks the hover. The segment stays opaque, so its value keeps 4.5:1.
      // The filter changes at once. A transition of a `url()` value runs through each number in it.
      if (event.currentTarget instanceof SVGRectElement) {
        select(event.currentTarget).style("filter", definitionUrl(id(`glow-${segment.index}`)));
      }
      const { x, y } = pointerIn(element, event);
      showSimpleTooltip(
        element,
        x,
        y,
        segment.label,
        config.showPercent ? percent(segment) : `${segment.value} (${percent(segment)})`,
      );
    })
    .on("mousemove", (event: MouseEvent) => moveTooltip(element, event))
    .on("mouseleave", (event: MouseEvent, segment) => {
      if (event.currentTarget instanceof SVGRectElement) {
        select(event.currentTarget).style("filter", subtle(segment));
      }
      hideTooltip(element);
    });
};

export const renderSegmentedBar: ChartRender<SegmentedBarConfig> = (
  element,
  config,
  animateNow,
) => {
  const width = element.clientWidth;
  const total = config.segments.reduce((sum, segment) => sum + segment.value, 0);
  if (width <= 0 || config.segments.length === 0 || total <= 0) {
    return;
  }
  const theme = getThemeColors(element);
  const fullHeight = config.height + (config.showLabels ? 56 : 0);
  select(element).select("svg").remove();
  const svg = select(element)
    .append("svg")
    .attr("width", width)
    .attr("height", fullHeight)
    .attr("viewBox", `0 0 ${width} ${fullHeight}`)
    .style("overflow", "visible");
  const defs = svg.append("defs");
  const id = definitionIds(element, "segmented-bar", [
    "clip",
    ...config.segments.flatMap((_segment, index) => [`glow-${index}`, `subtle-glow-${index}`]),
  ]);
  const clipId = id("clip");
  defs
    .append("clipPath")
    .attr("id", clipId)
    .append("rect")
    .attr("x", 0)
    .attr("y", 0)
    .attr("width", width)
    .attr("height", config.height)
    .attr("rx", config.barRadius)
    .attr("ry", config.barRadius);
  const g = svg.append("g").attr("transform", "translate(0, 0)");
  g.append("rect")
    .attr("x", 0)
    .attr("y", 0)
    .attr("width", width)
    .attr("height", config.height)
    .attr("rx", config.barRadius)
    .attr("fill", theme.gridLine);
  const bars = g.append("g").attr("clip-path", definitionUrl(clipId));
  const segments = layoutSegments(element, config, width, total);
  for (const segment of segments) {
    createGlowFilter(defs, id(`glow-${segment.index}`), segment.color, 4, 0.3);
    createDimGlowFilter(defs, id(`subtle-glow-${segment.index}`), 2, 0.3);
  }
  const animate = animateNow && config.animate && !prefersReducedMotion();
  drawBars(element, id, bars, segments, config, animate);
  if (config.showValues) {
    drawValues(bars, segments, config, animate);
  }
  if (config.showLabels) {
    drawLegend(g, segments, config, width, theme);
  }
};
