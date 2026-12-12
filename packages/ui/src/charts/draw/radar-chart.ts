/** RadarChart: a radar of the scanner categories with values, weights and links to the sections. */
import {
  curveLinearClosed,
  easeElasticOut,
  lineRadial,
  scaleLinear,
  select,
  type ScaleLinear,
  type Selection,
} from "d3";
// The `d3` package declares no side effects, so the production build drops the side effect
// of `d3-transition` that adds `selection.transition()`. This import keeps it in each chunk.
import "d3-transition";
import { prefersReducedMotion } from "./animations.ts";
import { hostChart } from "./chart-host.ts";
import { definitionIds, definitionUrl } from "./definition-ids.ts";
import { stopFrame } from "./frames.ts";
import { formatPercent } from "./formatters.ts";
import { createAreaGradient, createGlowFilter } from "./gradients.ts";
import {
  appendLabelLines,
  appendWeightLine,
  axisLabel,
  drawRadarGrid,
  growPolygons,
  polygonDot,
  showsWeight,
  wrapLabel,
  type Group,
  type RadarDot,
} from "./radar-geometry.ts";
import { activateRadarTarget } from "./radar-navigation.ts";
import { getColor, getScoreBandColor, getThemeColors, type ThemeColors } from "./theme.ts";
import { hideTooltip, showSimpleTooltip } from "./tooltip.ts";

type RadarDatum = {
  readonly axis: string;
  readonly value: number;
  readonly weight?: number | undefined;
  readonly color?: string | undefined;
  readonly band?: string | undefined;
  readonly target?: string | undefined;
};

type RadarChartConfig = {
  readonly data: ReadonlyArray<RadarDatum>;
  readonly color: string;
  readonly height: number;
  readonly compact: boolean;
  readonly showLabels: boolean;
  readonly showValues: boolean;
  readonly showWeights: boolean;
  readonly showGrid: boolean;
  readonly levels: number;
  readonly wl: string | null;
  readonly wt: string | null;
  readonly fillOpacity: number;
  readonly animate: boolean;
};

type Dot = RadarDot;

/** The type sizes of the compact, narrow and regular layouts. */
type Typography = {
  readonly dotRadius: number;
  readonly dotHoverRadius: number;
  readonly labelOffset: number;
  readonly labelFontSize: string;
  readonly valueFontSize: string;
  readonly weightFontSize: string;
  readonly valueDy: number;
  readonly weightDy: number;
  readonly lineHeight: number;
};

const typography = (compact: boolean, narrow: boolean): Typography => {
  if (compact) {
    return {
      dotRadius: 4,
      dotHoverRadius: 6,
      labelOffset: 14,
      labelFontSize: "10px",
      valueFontSize: "11px",
      weightFontSize: "9px",
      valueDy: 12,
      weightDy: 24,
      lineHeight: 12,
    };
  }
  return narrow
    ? {
        dotRadius: 6,
        dotHoverRadius: 8,
        labelOffset: 18,
        labelFontSize: "11px",
        valueFontSize: "12px",
        weightFontSize: "9px",
        valueDy: 14,
        weightDy: 26,
        lineHeight: 15,
      }
    : {
        dotRadius: 6,
        dotHoverRadius: 8,
        labelOffset: 24,
        labelFontSize: "13px",
        valueFontSize: "15px",
        weightFontSize: "11px",
        valueDy: 16,
        weightDy: 32,
        lineHeight: 15,
      };
};

type Layout = {
  readonly element: HTMLElement;
  /** The ID of a definition of this draw. */
  readonly id: (name: string) => string;
  readonly config: RadarChartConfig;
  readonly g: Group;
  readonly radius: number;
  readonly angleSlice: number;
  readonly r: ScaleLinear<number, number>;
  readonly theme: ThemeColors;
  readonly narrow: boolean;
  readonly type: Typography;
};

const angleOf = (layout: Layout, index: number): number => layout.angleSlice * index - Math.PI / 2;

const drawLabel = (layout: Layout, datum: RadarDatum, index: number): void => {
  const { g, config, radius, theme, type, element } = layout;
  const angle = angleOf(layout, index);
  const hasWeight = showsWeight(config.showWeights, datum.weight);
  const text = axisLabel(g, angle, radius + type.labelOffset, config.showValues, hasWeight);
  const axis = text()
    .attr("fill", theme.text)
    .attr("font-size", type.labelFontSize)
    .attr("font-weight", "600")
    .attr("font-family", "var(--font-body, sans-serif)");
  const lines = layout.narrow ? wrapLabel(datum.axis) : [datum.axis];
  appendLabelLines(axis, lines, type.lineHeight);
  const shift = ((lines.length - 1) * type.lineHeight) / 2;
  if (config.showValues) {
    text()
      .attr("dy", type.valueDy + shift)
      .attr("fill", getScoreBandColor(datum.band, element) ?? theme.text)
      .attr("font-size", type.valueFontSize)
      .attr("font-weight", "700")
      .attr("font-family", "var(--font-display, sans-serif)")
      .text(formatPercent(datum.value));
  }
  if (hasWeight) {
    appendWeightLine(
      text,
      (config.showValues ? type.weightDy : type.valueDy) + shift,
      theme.textMuted,
      type.weightFontSize,
      `${datum.weight}% ${config.wl ?? ""}`.trim(),
    );
  }
};

/** A transparent 44 pixel hit area on each point, with the tooltip and the link to the section. */
const drawHitArea = (layout: Layout, datum: RadarDatum, point: Dot): void => {
  const { element, config, type } = layout;
  const target = datum.target;
  const weightNote =
    datum.weight !== undefined && datum.weight !== 0 && config.wt !== null && config.wt !== ""
      ? { text: `${config.wt}: ${datum.weight}%` }
      : undefined;
  layout.g
    .append("circle")
    .attr("cx", point.cx)
    .attr("cy", point.cy)
    .attr("r", 22)
    .attr("fill", "transparent")
    .attr("cursor", "pointer")
    .attr("role", target === undefined ? null : "button")
    .attr("tabindex", target === undefined ? null : 0)
    .attr(
      "aria-label",
      target === undefined ? null : `${datum.axis}: ${formatPercent(datum.value)}`,
    )
    .on("mouseenter", (event: MouseEvent) => {
      point.dot.transition().duration(150).attr("r", type.dotHoverRadius);
      const rect = element.getBoundingClientRect();
      showSimpleTooltip(
        element,
        event.clientX - rect.left,
        event.clientY - rect.top,
        datum.axis,
        formatPercent(datum.value),
        weightNote,
      );
    })
    .on("mouseleave", () => {
      point.dot.transition().duration(200).attr("r", type.dotRadius);
      hideTooltip(element);
    })
    .on("click", () => {
      if (target !== undefined) {
        activateRadarTarget(target);
      }
    })
    .on("keydown", (event: KeyboardEvent) => {
      if (target !== undefined && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        activateRadarTarget(target, { focus: true });
      }
    });
};

/** The size of the radar, its margin for the labels, and whether the container is narrow. */
const radarFrame = (
  config: RadarChartConfig,
  width: number,
): { readonly size: number; readonly margin: number; readonly narrow: boolean } => {
  const narrow = width > 0 && width < 450;
  if (!config.showLabels) {
    return { size: config.height, margin: 8, narrow };
  }
  const labelMargin = narrow ? 90 : 72;
  return {
    size: Math.min(width || config.height, config.height),
    margin: config.compact ? 48 : labelMargin,
    narrow,
  };
};

/** Draws the filled polygon of the values and a dot on each axis. */
const drawValues = (
  layout: Layout,
  path: (values: ReadonlyArray<number>) => string,
  mainColor: string,
  animate: boolean,
): {
  readonly area: Selection<SVGPathElement, unknown, null, undefined>;
  readonly dots: ReadonlyArray<Dot>;
} => {
  const { element, config } = layout;
  const area = layout.g
    .append("path")
    .attr("d", path(config.data.map((datum) => datum.value)))
    .attr("fill", definitionUrl(layout.id("fill")))
    .attr("stroke", mainColor)
    .attr("stroke-width", 2.5)
    .attr("stroke-linejoin", "round")
    .style("filter", definitionUrl(layout.id("glow")));
  const dots = config.data.map((datum, index) => {
    const point = polygonDot(layout.g, angleOf(layout, index), layout.r(datum.value), animate);
    point.dot
      .attr("r", layout.type.dotRadius)
      .attr("fill", datum.color === undefined ? mainColor : getColor(datum.color, element))
      .attr("stroke", layout.theme.bg)
      .attr("stroke-width", config.compact ? 2 : 2.5)
      .attr("pointer-events", "none");
    return point;
  });
  return { area, dots };
};

const renderRadarChart = (
  element: HTMLElement,
  config: RadarChartConfig,
  animateNow: boolean,
): void => {
  stopFrame(element);
  if (config.data.length < 3) {
    return;
  }
  const { size, margin, narrow } = radarFrame(config, element.clientWidth);
  const radius = (size - margin * 2) / 2;
  const mainColor = getColor(config.color, element);
  select(element).select("svg").remove();
  const svg = select(element)
    .append("svg")
    .attr("width", size)
    .attr("height", size)
    .attr("viewBox", `0 0 ${size} ${size}`)
    .style("overflow", config.showLabels ? "visible" : "hidden");
  const defs = svg.append("defs");
  const id = definitionIds(element, "radar-chart", ["fill", "glow"]);
  createAreaGradient(defs, id("fill"), mainColor, config.fillOpacity + 0.1, config.fillOpacity);
  createGlowFilter(defs, id("glow"), mainColor, 6, 0.3);
  const layout: Layout = {
    element,
    id,
    config,
    g: svg.append("g").attr("transform", `translate(${size / 2}, ${size / 2})`),
    radius,
    angleSlice: (Math.PI * 2) / config.data.length,
    r: scaleLinear().domain([0, 100]).range([0, radius]),
    theme: getThemeColors(element),
    narrow,
    type: typography(config.compact, narrow),
  };
  if (config.showGrid) {
    drawRadarGrid(
      layout.g,
      config.data.length,
      radius,
      config.levels,
      layout.theme,
      !config.compact,
    );
  }
  const path = (values: ReadonlyArray<number>): string =>
    lineRadial<number>()
      .angle((_, index) => layout.angleSlice * index)
      .radius((value) => layout.r(value))
      .curve(curveLinearClosed)([...values]) ?? "";
  // With reduced motion, the chart draws the final shape and each dot at its value.
  const animate = animateNow && config.animate && !prefersReducedMotion();
  const { area, dots } = drawValues(layout, path, mainColor, animate);
  if (animate) {
    growPolygons(
      element,
      [{ values: config.data.map((datum) => datum.value), area, dots }],
      path,
      layout.r,
      easeElasticOut.amplitude(1.01).period(0.7),
    );
  }
  if (config.showLabels) {
    config.data.forEach((datum, index) => drawLabel(layout, datum, index));
  }
  config.data.forEach((datum, index) => {
    const dot = dots[index];
    if (dot !== undefined) {
      drawHitArea(layout, datum, dot);
    }
  });
};

export const mountRadarChart = (element: HTMLElement, config: RadarChartConfig): (() => void) =>
  hostChart(element, config, renderRadarChart, () => stopFrame(element));
