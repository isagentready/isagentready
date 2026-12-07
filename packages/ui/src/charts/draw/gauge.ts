/** The parts that the score gauge and the segmented gauge share. */
import { easeCubicOut, easeElasticOut, select, type Selection } from "d3";
import type { ThemeColors } from "./theme.ts";

type Group = Selection<SVGGElement, unknown, null, undefined>;

/** The arc runs from -135 to 135 degrees: 270 degrees in total. */
export const startAngle = -Math.PI * 0.75;
export const endAngle = Math.PI * 0.75;

/** Mostly elastic with a share of cubic easing, for a small wobble at the end. */
export const wobbleEase = (t: number): number =>
  easeCubicOut(t) * 0.19 + easeElasticOut.period(0.8)(t) * 0.81;

/** A centered text in the gauge. */
const centerText = (g: Group, fill: string): Selection<SVGTextElement, unknown, null, undefined> =>
  g
    .append("text")
    .attr("text-anchor", "middle")
    .attr("dominant-baseline", "central")
    .attr("fill", fill);

type GaugeText = {
  readonly fontSize: number;
  readonly labelSize: number;
  readonly gap: number;
  readonly grade: string | null;
  readonly showGrade: boolean;
  readonly label: string | null;
};

/** The grade below the value and the label below the grade. */
export const drawGaugeTexts = (
  g: Group,
  text: GaugeText,
  theme: ThemeColors,
  scoreColor: string,
): void => {
  const { fontSize, gap, labelSize } = text;
  if (text.showGrade && text.grade !== null && text.grade !== "" && fontSize >= 20) {
    centerText(g, scoreColor)
      .attr("dy", fontSize * 0.6 + gap)
      .attr("font-size", `${Math.max(fontSize * 0.35, 12)}px`)
      .attr("font-weight", "700")
      .attr("font-family", "var(--font-display, sans-serif)")
      .attr("letter-spacing", "0.05em")
      .text(text.grade);
  }
  if (text.label !== null && text.label !== "" && labelSize > 0) {
    centerText(g, theme.textMuted)
      .attr("dy", text.showGrade ? fontSize * 0.6 + gap + 16 : fontSize * 0.55 + gap)
      .attr("font-size", `${labelSize}px`)
      .attr("font-weight", "500")
      .attr("text-transform", "uppercase")
      .attr("letter-spacing", "0.08em")
      .attr("font-family", "var(--font-body, sans-serif)")
      .text(text.label);
  }
};

/** The value text in the center of the gauge, or null when the gauge shows no value. */
export const valueText = (
  g: Group,
  show: boolean,
  fontSize: number,
  gap: number,
  label: string | null,
  theme: ThemeColors,
): Selection<SVGTextElement, unknown, null, undefined> | null =>
  show && fontSize > 0
    ? centerText(g, theme.text)
        .attr("dy", label === null || label === "" ? 0 : -gap)
        .attr("font-size", `${fontSize}px`)
        .attr("font-weight", "700")
        .attr("font-family", "var(--font-display, sans-serif)")
    : null;

/** Replaces the SVG of the gauge element with a new SVG of the size. */
export const gaugeSvg = (
  element: HTMLElement,
  width: number,
  height: number,
): Selection<SVGSVGElement, unknown, null, undefined> => {
  select(element).select("svg").remove();
  select(element).style("overflow", "visible");
  return select(element)
    .append("svg")
    .attr("width", width)
    .attr("height", height)
    .attr("viewBox", `0 0 ${width} ${height}`)
    .style("overflow", "visible");
};
