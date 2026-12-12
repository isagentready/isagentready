/** ScoreGauge: an arc gauge of a score with an animated fill, an end dot, the value and the grade. */
import { arc } from "d3";
import { duration, prefersReducedMotion } from "./animations.ts";
import { hostChart } from "./chart-host.ts";
import { drawGaugeTexts, endAngle, gaugeSvg, startAngle, valueText, wobbleEase } from "./gauge.ts";
import { createDimGlowFilter } from "./gradients.ts";
import { definitionIds, definitionUrl } from "./definition-ids.ts";
import { setFrame, stopFrame } from "./frames.ts";
import {
  getColor,
  getScoreBandColor,
  getThemeColors,
  getTrackColor,
  type ThemeColors,
} from "./theme.ts";

type ScoreGaugeConfig = {
  readonly value: number;
  readonly max: number;
  readonly grade: string;
  readonly band: string;
  readonly size: string;
  readonly color: string;
  readonly label: string | null;
  readonly showValue: boolean;
  readonly showGrade: boolean;
  readonly animate: boolean;
  readonly trackColor: string | null;
};

type SizeConfig = {
  readonly size: number;
  readonly strokeWidth: number;
  readonly fontSize: number;
  readonly labelSize: number;
  readonly gap: number;
};

const sizes: Readonly<Record<string, SizeConfig>> = {
  xs: { size: 40, strokeWidth: 4, fontSize: 12, labelSize: 0, gap: 0 },
  sm: { size: 80, strokeWidth: 6, fontSize: 20, labelSize: 9, gap: 2 },
  md: { size: 120, strokeWidth: 8, fontSize: 28, labelSize: 10, gap: 4 },
  lg: { size: 200, strokeWidth: 12, fontSize: 48, labelSize: 12, gap: 6 },
};

const defaultSize = { size: 200, strokeWidth: 12, fontSize: 48, labelSize: 12, gap: 6 };

/** The track color and the score color of the gauge. */
const gaugeColors = (
  element: HTMLElement,
  config: ScoreGaugeConfig,
  theme: ThemeColors,
): { readonly track: string; readonly score: string } => ({
  track: getTrackColor(config.trackColor, element),
  score:
    config.color === "auto"
      ? (getScoreBandColor(config.band, element) ?? theme.text)
      : getColor(config.color, element),
});

/** Moves the arc and the counter from zero to the value with the wobble ease. */
const animateGauge = (
  element: HTMLElement,
  show: (angle: number, shown: number) => void,
  valueAngle: number,
  value: number,
): void => {
  show(startAngle, 0);
  const start = performance.now();
  const tick = (now: number): void => {
    const t = Math.max(0, Math.min(1, (now - start) / duration.draw));
    const eased = wobbleEase(t);
    show(startAngle + (valueAngle - startAngle) * eased, t < 1 ? value * eased : value);
    setFrame(element, t < 1 ? requestAnimationFrame(tick) : null);
  };
  setFrame(element, requestAnimationFrame(tick));
};

const renderScoreGauge = (
  element: HTMLElement,
  config: ScoreGaugeConfig,
  animateNow: boolean,
): void => {
  stopFrame(element);
  const size = sizes[config.size] ?? defaultSize;
  const { strokeWidth, fontSize } = size;
  const theme = getThemeColors(element);
  const { track: trackColor, score: scoreColor } = gaugeColors(element, config, theme);
  const radius = (size.size - strokeWidth) / 2;
  const valueAngle =
    startAngle + (endAngle - startAngle) * Math.min(Math.max(config.value / config.max, 0), 1);

  const svg = gaugeSvg(element, size.size, size.size);
  const glowId = definitionIds(element, "score-gauge", ["glow"])("glow");
  createDimGlowFilter(svg.append("defs"), glowId, Math.max(strokeWidth * 0.6, 2), 0.45);
  const g = svg.append("g").attr("transform", `translate(${size.size / 2}, ${size.size / 2})`);
  const arcPath = (angle: number): string =>
    arc().cornerRadius(strokeWidth / 2)({
      innerRadius: radius - strokeWidth / 2,
      outerRadius: radius + strokeWidth / 2,
      startAngle,
      endAngle: angle,
    }) ?? "";

  g.append("path").attr("d", arcPath(endAngle)).attr("fill", trackColor);
  const valueArc = g.append("path").attr("fill", scoreColor).style("filter", definitionUrl(glowId));
  const endDot =
    strokeWidth >= 8
      ? g
          .append("circle")
          .attr("r", strokeWidth / 2 + 1)
          .attr("fill", scoreColor)
          .attr("stroke", trackColor)
          .attr("stroke-width", 2)
      : null;
  const value = valueText(g, config.showValue, fontSize, size.gap, config.label, theme);
  const show = (angle: number, shown: number): void => {
    valueArc.attr("d", arcPath(angle));
    endDot
      ?.attr("cx", radius * Math.cos(angle - Math.PI / 2))
      .attr("cy", radius * Math.sin(angle - Math.PI / 2));
    value?.text(Math.round(shown));
  };

  if (animateNow && config.animate && !prefersReducedMotion()) {
    animateGauge(element, show, valueAngle, config.value);
  } else {
    show(valueAngle, config.value);
  }
  if (config.showValue && fontSize > 0) {
    drawGaugeTexts(
      g,
      { ...size, grade: config.grade, showGrade: config.showGrade, label: config.label },
      theme,
      scoreColor,
    );
  }
};

export const mountScoreGauge = (element: HTMLElement, config: ScoreGaugeConfig): (() => void) =>
  hostChart(element, config, renderScoreGauge, () => stopFrame(element));
