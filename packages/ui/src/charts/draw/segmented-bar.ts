/** SegmentedBar: a horizontal stacked bar with values, a tooltip and a legend. */
import { easeElasticOut, select, type BaseType, type Selection } from "d3";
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
  labelPaintOnEach,
  paintedAlpha,
  paintLayers,
  sequenceColor,
  type LabelPaint,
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
  readonly x: number;
  readonly width: number;
  readonly proportion: number;
};

type Group = Selection<SVGGElement, unknown, null, undefined>;

/** The opacity of the glow below a segment, at rest and on hover. */
const glowOpacity = 0.3;

/**
 * The difference per channel between the canvas pixel and the pixel on the page below a
 * translucent segment. The glow filters blend in sRGB, as the canvas does, but the blur and the
 * 8-bit steps of the filter still round. In Chromium, 800 random translucent segments differed by
 * 3 or less. 800 random opaque segments differed by 0, so an opaque segment has no tolerance.
 */
const translucentTolerance = 4;

/** The element that the node renders in: its slot, its parent, or the host of its shadow root. */
const parentOf = (node: Element): Element | null => {
  const parent = node.assignedSlot ?? node.parentElement;
  if (parent !== null) {
    return parent;
  }
  const root = node.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
};

/**
 * The paint below the segments: a white canvas, the background of each ancestor of the chart
 * from the outermost in, and the track. Null when an ancestor has a background image, because
 * the color of an image at the segment is not known.
 */
const backdropLayers = (element: Element, track: string): ReadonlyArray<PaintLayer> | null => {
  const backgrounds: Array<PaintLayer> = [];
  for (let node: Element | null = element; node !== null; node = parentOf(node)) {
    const style = getComputedStyle(node);
    if (style.backgroundImage !== "" && style.backgroundImage !== "none") {
      return null;
    }
    backgrounds.unshift({ color: style.backgroundColor, opacity: 1 });
  }
  return [{ color: "#FFFFFF", opacity: 1 }, ...backgrounds, { color: track, opacity: 1 }];
};

/**
 * The color that the browser paints for a segment rect. The computed fill resolves a `var()` value,
 * `currentColor` and each style rule on the rect. No fill paints nothing, so it is transparent.
 * The color of the segment when the browser gives no color, for example in happy-dom.
 */
const paintedFill = (rect: SVGRectElement, color: string): string => {
  const style = getComputedStyle(rect);
  const fill = style.fill.toLowerCase() === "currentcolor" ? style.color : style.fill;
  if (fill === "none") {
    return "transparent";
  }
  return fill === "" || fill.startsWith("url(") ? color : fill;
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
 * The paint of the value label of a segment in each state. A translucent segment shows the
 * backdrop and its own glow through it. The label must be readable also when the page pixel
 * differs by `translucentTolerance`. Close to mid grey no label color is sure to have 4.5:1, so the
 * label gets an outline. Below a translucent segment without a known backdrop, the label is white
 * with a black outline. Without a canvas, the fill alone decides.
 */
const valueLabelColors = (
  color: string,
  backdrop: ReadonlyArray<PaintLayer> | null,
): Readonly<Record<SegmentState, LabelPaint>> => {
  const alpha = paintedAlpha(color);
  // An opaque segment hides the backdrop, so an unknown backdrop matters only below a translucent one.
  const below = alpha === 1 ? [] : backdrop;
  const labelIn = (state: SegmentState): LabelPaint => {
    if (alpha !== null && below === null) {
      return { color: "#FFFFFF", halo: "#000000" };
    }
    const pixel =
      alpha === null || below === null
        ? null
        : paintLayers([
            ...below,
            { color, opacity: glowLayerOpacity[state](alpha) },
            { color, opacity: 1 },
          ]);
    return pixel === null
      ? { color: labelColorOn(color), halo: null }
      : labelPaintOnEach(channelSpread(pixel, alpha === 1 ? 0 : translucentTolerance));
  };
  return { rest: labelIn("rest"), hover: labelIn("hover") };
};

/** Sets the fill and the outline of value labels. The outline lies below the fill. */
const paintLabel = <Parent extends BaseType>(
  labels: Selection<SVGTextElement, Segment, Parent, unknown>,
  paint: (segment: Segment) => LabelPaint,
): void => {
  labels
    .attr("fill", (segment) => paint(segment).color)
    .attr("stroke", (segment) => paint(segment).halo ?? "none")
    .attr("stroke-width", (segment) => (paint(segment).halo === null ? null : 3))
    .attr("stroke-linejoin", "round")
    .attr("paint-order", "stroke");
};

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

/** The label paint of each segment in each state, by the index of the segment. */
type LabelPaints = ReadonlyMap<number, Readonly<Record<SegmentState, LabelPaint>>>;

const noPaint: LabelPaint = { color: "#FFFFFF", halo: null };

const drawValues = (
  bars: Group,
  segments: ReadonlyArray<Segment>,
  config: SegmentedBarConfig,
  animate: boolean,
  paints: LabelPaints,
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
    .call((selection) =>
      paintLabel(selection, (segment) => paints.get(segment.index)?.rest ?? noPaint),
    )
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

type Rects = Selection<SVGRectElement, Segment, SVGGElement, unknown>;

/** The filter of each state of a segment. */
type Glows = Readonly<Record<SegmentState, (segment: Segment) => string>>;

const drawBars = (
  bars: Group,
  segments: ReadonlyArray<Segment>,
  config: SegmentedBarConfig,
  animate: boolean,
  glow: Glows,
): Rects => {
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
  return rects;
};

/** The label paint of each drawn segment, from the fill that the browser paints for its rect. */
const labelPaints = (rects: Rects, backdrop: ReadonlyArray<PaintLayer> | null): LabelPaints =>
  new Map(
    rects.nodes().flatMap((rect, index) => {
      const segment = rects.data()[index];
      return segment === undefined
        ? []
        : ([
            [segment.index, valueLabelColors(paintedFill(rect, segment.color), backdrop)],
          ] as const);
    }),
  );

const bindHover = (
  element: HTMLElement,
  bars: Group,
  rects: Rects,
  config: SegmentedBarConfig,
  glow: Glows,
  paints: LabelPaints,
): void => {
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
      .call((selection) =>
        paintLabel(selection, () => paints.get(segment.index)?.[state] ?? noPaint),
      );
  };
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
  const segments = layoutSegments(element, config, width, total);
  for (const segment of segments) {
    createGlowFilter(defs, id(`glow-${segment.index}`), segment.color, 4, glowOpacity);
    createDimGlowFilter(defs, id(`subtle-glow-${segment.index}`), 2, glowOpacity);
  }
  // The canvas blends in sRGB. The same color space in the filters keeps the label prediction exact.
  defs.selectAll("filter").attr("color-interpolation-filters", "sRGB");
  const animate = animateNow && config.animate && !prefersReducedMotion();
  const glow: Glows = {
    rest: (segment) => definitionUrl(id(`subtle-glow-${segment.index}`)),
    hover: (segment) => definitionUrl(id(`glow-${segment.index}`)),
  };
  const rects = drawBars(bars, segments, config, animate, glow);
  const paints = labelPaints(rects, backdropLayers(element, theme.gridLine));
  bindHover(element, bars, rects, config, glow, paints);
  if (config.showValues) {
    drawValues(bars, segments, config, animate, paints);
  }
  if (config.showLabels) {
    drawLegend(g, segments, config, width, theme);
  }
};
