/** SegmentedGauge: an arc gauge with one filled part per category, a value, a grade and a legend. */
import { arc, type Selection } from "d3";
// The `d3` package declares no side effects, so the production build drops the side effect
// of `d3-transition` that adds `selection.transition()`. This import keeps it in each chunk.
import "d3-transition";
import { resolveGaugeScore, type GaugeScoreConfig } from "../score-scale.ts";
import { duration, prefersReducedMotion } from "./animations.ts";
import { hostChart } from "./chart-host.ts";
import { definitionIds, definitionUrl } from "./definition-ids.ts";
import { formatPercent } from "./formatters.ts";
import { setFrame, stopFrame } from "./frames.ts";
import { drawGaugeTexts, endAngle, gaugeSvg, startAngle, valueText, wobbleEase } from "./gauge.ts";
import { createDimGlowFilter } from "./gradients.ts";
import {
  getColor,
  getScoreBandColor,
  getThemeColors,
  getTrackColor,
  sequenceColor,
  type ThemeColors,
} from "./theme.ts";
import { hideTooltip, moveTooltip, pointerIn, showSimpleTooltip } from "./tooltip.ts";

type SegmentedGaugeConfig = Omit<GaugeScoreConfig, "segments"> & {
  readonly segments: ReadonlyArray<{
    readonly label: string;
    readonly value: number;
    readonly max?: number | undefined;
    readonly weight?: number | undefined;
    readonly color?: string | undefined;
  }>;
  readonly size: string;
  readonly label: string | null;
  readonly showValue: boolean;
  readonly showGrade: boolean;
  readonly showLegend: boolean;
  readonly animate: boolean;
  readonly trackColor: string | null;
};

type SizeConfig = {
  readonly size: number;
  readonly strokeWidth: number;
  readonly fontSize: number;
  readonly labelSize: number;
  readonly gap: number;
  readonly legendOffset: number;
};

const sizes: Readonly<Record<string, SizeConfig>> = {
  sm: { size: 120, strokeWidth: 10, fontSize: 24, labelSize: 9, gap: 4, legendOffset: 12 },
  md: { size: 180, strokeWidth: 14, fontSize: 36, labelSize: 10, gap: 5, legendOffset: 16 },
  lg: { size: 240, strokeWidth: 18, fontSize: 48, labelSize: 12, gap: 6, legendOffset: 20 },
  xl: { size: 320, strokeWidth: 22, fontSize: 56, labelSize: 14, gap: 8, legendOffset: 24 },
};

/** Each part starts a little before the end of the previous part, so no gap shows. */
const overlap = 0.005;

type Segment = {
  readonly index: number;
  readonly label: string;
  readonly value: number;
  readonly max: number;
  readonly color: string;
  readonly start: number;
  readonly end: number;
  readonly fill: number;
  readonly proportion: number;
};

type Group = Selection<SVGGElement, unknown, null, undefined>;
type Path = Selection<SVGPathElement, unknown, null, undefined>;

/**
 * The segment color `band` draws the segment in the color of the score band of the gauge, from
 * the theme tokens. The grade text uses the same color. All other names go to `getColor`.
 */
const BAND_COLOR = "band";

const segmentColor = (
  element: Element,
  color: string | undefined,
  index: number,
  bandColor: string | null,
): string => {
  if (color === BAND_COLOR && bandColor !== null) {
    return bandColor;
  }
  return color === undefined || color === BAND_COLOR
    ? getColor(sequenceColor(index), element)
    : getColor(color, element);
};

/** The arc of each segment: its share of the gauge times its fill ratio. */
const layoutSegments = (
  element: Element,
  config: SegmentedGaugeConfig,
  bandColor: string | null,
): ReadonlyArray<Segment> => {
  const weighted = config.segments.some((segment) => segment.weight !== undefined);
  const totalWeight = weighted
    ? config.segments.reduce((sum, segment) => sum + (segment.weight || 1), 0)
    : config.segments.length;
  let angle = startAngle;
  return config.segments.map((segment, index) => {
    const proportion = (weighted ? segment.weight || 1 : 1) / totalWeight;
    const max = segment.max || 100;
    const fill = Math.min(Math.max(segment.value / max, 0), 1);
    const start = angle;
    angle = start + (endAngle - startAngle) * proportion * fill;
    const color = segmentColor(element, segment.color, index, bandColor);
    return {
      index,
      label: segment.label,
      value: segment.value,
      max,
      color,
      start,
      end: angle,
      fill,
      proportion,
    };
  });
};

const drawStart = (segment: Segment): number =>
  segment.index > 0 ? segment.start - overlap : segment.start;

const drawLegend = (
  svg: Selection<SVGSVGElement, unknown, null, undefined>,
  segments: ReadonlyArray<Segment>,
  size: SizeConfig,
  theme: ThemeColors,
): void => {
  const legend = svg
    .append("g")
    .attr("transform", `translate(${size.size / 2}, ${size.size + size.legendOffset})`);
  for (const segment of segments) {
    const item = legend.append("g").attr("transform", `translate(0, ${segment.index * 20})`);
    const text = (
      x: number,
      fill: string,
      weight: string,
    ): Selection<SVGTextElement, unknown, null, undefined> =>
      item
        .append("text")
        .attr("x", x)
        .attr("y", 0)
        .attr("dominant-baseline", "central")
        .attr("fill", fill)
        .attr("font-size", "11px")
        .attr("font-weight", weight)
        .attr("font-family", "var(--font-body, sans-serif)");
    item
      .append("circle")
      .attr("cx", -(size.size / 2) + 8)
      .attr("cy", 0)
      .attr("r", 4)
      .attr("fill", segment.color);
    text(-(size.size / 2) + 18, theme.textMuted, "500").text(segment.label);
    text(size.size / 2 - 8, theme.text, "600")
      .attr("text-anchor", "end")
      .text(`${segment.value}/${segment.max}`);
  }
};

const bindHover = (
  element: HTMLElement,
  paths: ReadonlyArray<readonly [Segment, Path]>,
  weighted: boolean,
): void => {
  for (const [segment, path] of paths) {
    path
      .on("mouseenter", (event: MouseEvent) => {
        for (const [other, otherPath] of paths) {
          if (other.index !== segment.index) {
            otherPath.transition().duration(150).attr("opacity", 0.3);
          }
        }
        const { x, y } = pointerIn(element, event);
        const weight = weighted
          ? { text: `Weight: ${formatPercent(segment.proportion * 100)}` }
          : undefined;
        showSimpleTooltip(element, x, y, segment.label, `${segment.value}/${segment.max}`, weight);
      })
      .on("mousemove", (event: MouseEvent) => moveTooltip(element, event))
      .on("mouseleave", () => {
        for (const [, otherPath] of paths) {
          otherPath.transition().duration(200).attr("opacity", 1);
        }
        hideTooltip(element);
      });
  }
};

type Reveal = {
  readonly element: HTMLElement;
  readonly paths: ReadonlyArray<readonly [Segment, Path]>;
  readonly fillArc: (start: number, end: number) => string;
  readonly last: Segment;
  readonly show: (angle: number, color: string | null, value: number) => void;
  readonly score: number;
};

/** Reveals the parts from the start of the arc to the end of the last filled part. */
const reveal = ({ element, paths, fillArc, last, show, score }: Reveal): void => {
  const start = performance.now();
  const tick = (now: number): void => {
    const t = Math.max(0, Math.min(1, (now - start) / duration.draw));
    const angle = startAngle + (last.end - startAngle) * wobbleEase(t);
    for (const [segment, path] of paths) {
      path.attr(
        "d",
        fillArc(
          drawStart(segment),
          Math.max(Math.min(segment.end, angle), drawStart(segment) + 0.001),
        ),
      );
    }
    const current =
      paths.find(([segment]) => angle >= segment.start && angle <= segment.end)?.[0] ?? last;
    show(angle, current.color, t < 1 ? score * wobbleEase(t) : score);
    setFrame(element, t < 1 ? requestAnimationFrame(tick) : null);
  };
  show(startAngle, last.color, 0);
  setFrame(element, requestAnimationFrame(tick));
};

const defaultSize: SizeConfig = {
  size: 240,
  strokeWidth: 18,
  fontSize: 48,
  labelSize: 12,
  gap: 6,
  legendOffset: 20,
};

type Ring = { readonly innerRadius: number; readonly outerRadius: number };

type GaugeLayout = {
  readonly svg: Selection<SVGSVGElement, unknown, null, undefined>;
  /** The ID of a definition of this draw. */
  readonly id: (name: string) => string;
  readonly defs: Selection<SVGDefsElement, unknown, null, undefined>;
  readonly g: Group;
  readonly center: string;
  readonly ring: Ring;
  readonly strokeWidth: number;
};

/** Draws the track and the clip path and the glow filter of the filled parts. */
const drawTrack = (element: HTMLElement, layout: GaugeLayout, trackColor: string | null): void => {
  const { defs, g, center, ring, strokeWidth } = layout;
  const track = arc().cornerRadius(strokeWidth / 2)({ ...ring, startAngle, endAngle }) ?? "";
  g.append("path").attr("d", track).attr("fill", getTrackColor(trackColor, element));
  defs
    .append("clipPath")
    .attr("id", layout.id("clip"))
    .append("path")
    .attr("d", track)
    .attr("transform", center);
  createDimGlowFilter(defs, layout.id("glow"), Math.max(strokeWidth * 0.6, 2), 0.45);
};

/** Draws one path for each segment with a fill. An animated gauge starts the paths empty. */
const drawFills = (
  element: HTMLElement,
  layout: GaugeLayout,
  segments: ReadonlyArray<Segment>,
  fillArc: (start: number, end: number) => string,
  animate: boolean,
): ReadonlyArray<readonly [Segment, Path]> => {
  const fills = layout.svg
    .append("g")
    .style("filter", definitionUrl(layout.id("glow")))
    .append("g")
    .attr("clip-path", definitionUrl(layout.id("clip")))
    .append("g")
    .attr("transform", layout.center);
  return segments
    .filter((segment) => segment.fill > 0)
    .map((segment) => {
      const start = drawStart(segment);
      const path = fills
        .append("path")
        .attr("fill", segment.color)
        .attr("cursor", "pointer")
        .attr("d", fillArc(start, animate ? start + 0.001 : segment.end));
      return [segment, path] as const;
    });
};

/** The dot at the end of the last segment, for a thick enough stroke. */
const endDot = (
  layout: GaugeLayout,
  last: Segment | undefined,
  background: string,
): Selection<SVGCircleElement, unknown, null, undefined> | null =>
  last === undefined || layout.strokeWidth < 6
    ? null
    : layout.svg
        .append("g")
        .attr("transform", layout.center)
        .append("circle")
        .attr("r", layout.strokeWidth / 2 + 1)
        .attr("fill", last.color)
        .attr("stroke", background)
        .attr("stroke-width", 2);

/** The function that moves the end dot to an angle and shows a value in the center. */
const dotAndValue =
  (
    dot: Selection<SVGCircleElement, unknown, null, undefined> | null,
    value: Selection<SVGTextElement, unknown, null, undefined> | null,
    radius: number,
  ) =>
  (angle: number, color: string | null, shown: number): void => {
    dot
      ?.attr("cx", radius * Math.cos(angle - Math.PI / 2))
      .attr("cy", radius * Math.sin(angle - Math.PI / 2));
    if (color !== null) {
      dot?.attr("fill", color);
    }
    value?.text(Math.round(shown));
  };

/** The grade and the label below the value, in the color of the score band. */
const drawCenterTexts = (
  element: HTMLElement,
  g: Group,
  config: SegmentedGaugeConfig,
  size: SizeConfig,
  score: { readonly grade: string | null; readonly band: string | null },
  theme: ThemeColors,
): void => {
  if (config.showValue && size.fontSize > 0) {
    drawGaugeTexts(
      g,
      { ...size, grade: score.grade, showGrade: config.showGrade, label: config.label },
      theme,
      getScoreBandColor(score.band, element) ?? theme.text,
    );
  }
};

/** Reveals the filled parts, or shows the end state at once. */
const revealOrShow = ({
  last,
  animate,
  ...parts
}: Omit<Reveal, "last"> & {
  readonly last: Segment | undefined;
  readonly animate: boolean;
}): void => {
  if (animate && last !== undefined) {
    reveal({ ...parts, last });
  } else {
    parts.show(last?.end ?? startAngle, null, parts.score);
  }
};

const hasWeights = (config: SegmentedGaugeConfig): boolean =>
  config.segments.some((segment) => segment.weight !== undefined);

const lastSegment = (paths: ReadonlyArray<readonly [Segment, Path]>): Segment | undefined =>
  paths.at(-1)?.[0];

const gaugeHeight = (config: SegmentedGaugeConfig, size: SizeConfig): number =>
  size.size + (config.showLegend ? size.legendOffset + config.segments.length * 20 + 8 : 0);

const renderSegmentedGauge = (
  element: HTMLElement,
  config: SegmentedGaugeConfig,
  animateNow: boolean,
): void => {
  stopFrame(element);
  if (config.segments.length === 0) {
    return;
  }
  const size = sizes[config.size] ?? defaultSize;
  const { strokeWidth, fontSize } = size;
  const theme = getThemeColors(element);
  const radius = (size.size - strokeWidth) / 2;
  const { score, grade, band } = resolveGaugeScore(config);
  const svg = gaugeSvg(element, size.size, gaugeHeight(config, size));
  const center = `translate(${size.size / 2}, ${size.size / 2})`;
  const defs = svg.append("defs");
  const layout: GaugeLayout = {
    svg,
    id: definitionIds(element, "segmented-gauge", ["clip", "glow"]),
    defs,
    g: svg.append("g").attr("transform", center),
    center,
    ring: { innerRadius: radius - strokeWidth / 2, outerRadius: radius + strokeWidth / 2 },
    strokeWidth,
  };
  drawTrack(element, layout, config.trackColor);
  const fillArc = (start: number, end: number): string =>
    arc().cornerRadius(0)({ ...layout.ring, startAngle: start, endAngle: end }) ?? "";
  const segments = layoutSegments(element, config, getScoreBandColor(band, element));
  const animate = animateNow && config.animate && !prefersReducedMotion();
  const paths = drawFills(element, layout, segments, fillArc, animate);
  bindHover(element, paths, hasWeights(config));
  const last = lastSegment(paths);
  const dot = endDot(layout, last, theme.bg);
  const value = valueText(layout.g, config.showValue, fontSize, size.gap, config.label, theme);
  const show = dotAndValue(dot, value, radius);
  revealOrShow({ element, paths, fillArc, last, show, score, animate });
  drawCenterTexts(element, layout.g, config, size, { grade, band }, theme);
  if (config.showLegend) {
    drawLegend(svg, segments, size, theme);
  }
};

export const mountSegmentedGauge = (
  element: HTMLElement,
  config: SegmentedGaugeConfig,
): (() => void) => hostChart(element, config, renderSegmentedGauge, () => stopFrame(element));
