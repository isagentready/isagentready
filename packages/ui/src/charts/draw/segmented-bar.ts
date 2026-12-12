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
  channelSpread,
  labelColorOnEach,
  paintedAlpha,
  paintLayers,
  sequenceColor,
  type PaintLayer,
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
  readonly labelColor: Readonly<Record<SegmentState, string>>;
  readonly x: number;
  readonly width: number;
  readonly proportion: number;
};

type Group = Selection<SVGGElement, unknown, null, undefined>;

/** The opacity of the glow below a segment, at rest and on hover. */
const glowOpacity = 0.3;

/**
 * The difference per channel between the canvas pixel and the pixel on the page. Chromium blends
 * the glow filter in linear RGB with 8-bit steps, and the page pixel differed by up to 2.
 */
const paintTolerance = 3;

/**
 * The paint below the segments: a white canvas, the background of each ancestor of the chart
 * from the outermost in, and the track. A background image does not count.
 */
const backdropLayers = (element: Element, track: string): ReadonlyArray<PaintLayer> => {
  const backgrounds: Array<PaintLayer> = [];
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    backgrounds.unshift({ color: getComputedStyle(node).backgroundColor, opacity: 1 });
  }
  return [{ color: "#FFFFFF", opacity: 1 }, ...backgrounds, { color: track, opacity: 1 }];
};

/** The two states of a segment. Its glow, and so the paint below its value, differs per state. */
type SegmentState = "rest" | "hover";

/**
 * The opacity of the glow of each state, for a segment color with the alpha value. The rest glow
 * blurs the segment itself. The hover glow floods the segment color into that blur, so the alpha
 * value counts twice.
 */
const glowLayerOpacity: Readonly<Record<SegmentState, (alpha: number) => number>> = {
  rest: () => glowOpacity,
  hover: (alpha) => glowOpacity * alpha,
};

/**
 * The color of the value label of a segment in each state. A translucent segment shows the
 * backdrop and its own glow through it. The label must be readable also when the page pixel
 * differs by `paintTolerance`. Without a canvas, the fill alone decides.
 */
const valueLabelColors = (
  color: string,
  backdrop: ReadonlyArray<PaintLayer>,
): Readonly<Record<SegmentState, string>> => {
  const alpha = paintedAlpha(color);
  const labelIn = (state: SegmentState): string => {
    const pixel =
      alpha === null
        ? null
        : paintLayers([
            ...backdrop,
            { color, opacity: glowLayerOpacity[state](alpha) },
            { color, opacity: 1 },
          ]);
    return pixel === null
      ? labelColorOn(color)
      : labelColorOnEach(channelSpread(pixel, paintTolerance));
  };
  return { rest: labelIn("rest"), hover: labelIn("hover") };
};

const percent = (segment: Segment): string => `${Math.round(segment.proportion * 100)}%`;

const layoutSegments = (
  element: Element,
  config: SegmentedBarConfig,
  width: number,
  total: number,
  backdrop: ReadonlyArray<PaintLayer>,
): ReadonlyArray<Segment> => {
  const available = width - config.gap * (config.segments.length - 1);
  let x = 0;
  return config.segments.map((segment, index) => {
    const proportion = segment.value / total;
    const color = getColor(segment.color ?? sequenceColor(index), element);
    const result = {
      index,
      label: segment.label,
      value: segment.value,
      color,
      labelColor: valueLabelColors(color, backdrop),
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
    .attr("fill", (segment) => segment.labelColor.rest)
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
  const glow: Readonly<Record<SegmentState, (segment: Segment) => string>> = {
    rest: (segment) => definitionUrl(id(`subtle-glow-${segment.index}`)),
    hover: (segment) => definitionUrl(id(`glow-${segment.index}`)),
  };
  // The filter changes at once. A transition of a `url()` value runs through each number in it.
  // The value label follows the state, because the glow changes the paint below a translucent
  // segment.
  const showState = (event: MouseEvent, segment: Segment, state: SegmentState): void => {
    if (event.currentTarget instanceof SVGRectElement) {
      select(event.currentTarget).style("filter", glow[state](segment));
    }
    bars
      .selectAll<SVGTextElement, Segment>(".seg-value")
      .filter((label) => label.index === segment.index)
      .attr("fill", segment.labelColor[state]);
  };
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
    .style("filter", glow.rest)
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
      // Only the glow marks the hover. The segment keeps its opacity.
      showState(event, segment, "hover");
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
      showState(event, segment, "rest");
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
  const segments = layoutSegments(
    element,
    config,
    width,
    total,
    backdropLayers(element, theme.gridLine),
  );
  for (const segment of segments) {
    createGlowFilter(defs, id(`glow-${segment.index}`), segment.color, 4, glowOpacity);
    createDimGlowFilter(defs, id(`subtle-glow-${segment.index}`), 2, glowOpacity);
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
