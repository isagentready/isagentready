import { setFrame } from "./frames.ts";
/** The geometry that the radar chart and the comparison radar chart share. */
import type { Selection } from "d3";
import type { ThemeColors } from "./theme.ts";

export type Group = Selection<SVGGElement, unknown, null, undefined>;

/** The angle of axis `index` of `count` axes. The first axis points up. */
export const axisAngle = (index: number, count: number): number =>
  ((Math.PI * 2) / count) * index - Math.PI / 2;

/** Splits a long label into two lines at ` & ` or at the space nearest to the middle. */
export const wrapLabel = (text: string): ReadonlyArray<string> => {
  if (text.length <= 12) {
    return [text];
  }
  const ampersand = text.indexOf(" & ");
  if (ampersand !== -1) {
    return [text.slice(0, ampersand), `& ${text.slice(ampersand + 3)}`];
  }
  const middle = text.length / 2;
  const spaces = [...text.matchAll(/ /g)].map((match) => match.index);
  const best = spaces.reduce<number | undefined>(
    (closest, space) =>
      closest === undefined || Math.abs(space - middle) < Math.abs(closest - middle)
        ? space
        : closest,
    undefined,
  );
  return best === undefined ? [text] : [text.slice(0, best), text.slice(best + 1)];
};

/** The text anchor of a label: start on the right, end on the left, middle at the top and bottom. */
const anchorOf = (angle: number): string => {
  if (Math.abs(Math.cos(angle)) <= 0.3) {
    return "middle";
  }
  return Math.cos(angle) > 0 ? "start" : "end";
};

/** Top labels move up and bottom labels move down, by the number of extra lines. */
const nudgeOf = (angle: number, extraLines: number): number => {
  const sine = Math.sin(angle);
  if (sine < -0.5) {
    return -10 - extraLines * 8;
  }
  return sine > 0.5 ? 10 + extraLines * 4 : 0;
};

/** The level polygons, the level values and the axis lines. */
export const drawRadarGrid = (
  g: Group,
  count: number,
  radius: number,
  levels: number,
  theme: ThemeColors,
  levelValues: boolean,
): void => {
  for (let level = 1; level <= levels; level += 1) {
    const r = (radius / levels) * level;
    const points = Array.from(
      { length: count },
      (_, index) =>
        `${r * Math.cos(axisAngle(index, count))},${r * Math.sin(axisAngle(index, count))}`,
    );
    g.append("polygon")
      .attr("points", points.join(" "))
      .attr("fill", "none")
      .attr("stroke", theme.gridLine)
      .attr("stroke-width", level === levels ? 1.5 : 0.5);
    if (level < levels && levelValues) {
      g.append("text")
        .attr("x", 4)
        .attr("y", -r + 3)
        .attr("fill", theme.textMuted)
        .attr("font-size", "10px")
        .attr("font-family", "var(--font-body, sans-serif)")
        .attr("opacity", 0.5)
        .text((100 / levels) * level);
    }
  }
  for (let index = 0; index < count; index += 1) {
    const angle = axisAngle(index, count);
    g.append("line")
      .attr("x1", 0)
      .attr("y1", 0)
      .attr("x2", radius * Math.cos(angle))
      .attr("y2", radius * Math.sin(angle))
      .attr("stroke", theme.gridLine)
      .attr("stroke-width", 0.5);
  }
};

/** Adds the lines of a wrapped axis label as `tspan` elements, centered on the label position. */
export const appendLabelLines = (
  text: Selection<SVGTextElement, unknown, null, undefined>,
  lines: ReadonlyArray<string>,
  lineHeight: number,
): void => {
  lines.forEach((line, index) => {
    text
      .append("tspan")
      .attr("x", 0)
      .attr("dy", index === 0 ? -((lines.length - 1) * lineHeight) / 2 : lineHeight)
      .text(line);
  });
};

export type RadarDot = {
  readonly dot: Selection<SVGCircleElement, unknown, null, undefined>;
  readonly cx: number;
  readonly cy: number;
  readonly angle: number;
};

type Text = Selection<SVGTextElement, unknown, null, undefined>;

/** True when the label shows a weight line for the weight. */
export const showsWeight = (showWeights: boolean, weight: number | undefined): boolean =>
  showWeights && weight !== undefined && weight !== 0;

/**
 * Adds the group of an axis label at the angle. The group moves down for each value or weight
 * line. Returns the function that adds a text to the group.
 */
export const axisLabel = (
  g: Group,
  angle: number,
  labelRadius: number,
  showValues: boolean,
  hasWeight: boolean,
): (() => Text) => {
  const anchor = anchorOf(angle);
  const group = g
    .append("g")
    .attr(
      "transform",
      `translate(${labelRadius * Math.cos(angle)}, ${axisLabelY(angle, labelRadius, showValues, hasWeight)})`,
    )
    .attr("pointer-events", "none");
  return () => group.append("text").attr("text-anchor", anchor).attr("dominant-baseline", "middle");
};

/** The y of the label group of an axis, relative to the center of the radar. */
export const axisLabelY = (
  angle: number,
  labelRadius: number,
  showValues: boolean,
  hasWeight: boolean,
): number =>
  labelRadius * Math.sin(angle) + nudgeOf(angle, (showValues ? 1 : 0) + (hasWeight ? 1 : 0));

/** Adds the weight line of an axis label. */
export const appendWeightLine = (
  text: () => Text,
  dy: number,
  color: string,
  fontSize: string,
  label: string,
): void => {
  text()
    .attr("dy", dy)
    .attr("fill", color)
    .attr("font-size", fontSize)
    .attr("font-family", "var(--font-body, sans-serif)")
    .text(label);
};

/** Adds the dot of a polygon on the axis. The dot starts in the center when the polygon grows. */
export const polygonDot = (g: Group, angle: number, radius: number, animate: boolean): RadarDot => {
  const cx = radius * Math.cos(angle);
  const cy = radius * Math.sin(angle);
  const dot = g
    .append("circle")
    .attr("cx", animate ? 0 : cx)
    .attr("cy", animate ? 0 : cy);
  return { dot, cx, cy, angle };
};

type RadarPolygon = {
  readonly values: ReadonlyArray<number>;
  readonly area: Selection<SVGPathElement, unknown, null, undefined>;
  readonly dots: ReadonlyArray<RadarDot>;
};

/**
 * Grows each point of each polygon from the center, with an elastic ease of 600 ms and a stagger
 * of 80 ms per axis. `radiusOf` converts a value to a radius.
 */
export const growPolygons = (
  element: HTMLElement,
  polygons: ReadonlyArray<RadarPolygon>,
  path: (values: ReadonlyArray<number>) => string,
  radiusOf: (value: number) => number,
  ease: (t: number) => number,
): void => {
  const start = performance.now();
  const draw = (progressOf: (index: number) => number): void => {
    for (const polygon of polygons) {
      const values = polygon.values.map((value, index) => value * ease(progressOf(index)));
      polygon.area.attr("d", path(values));
      values.forEach((value, index) => {
        const point = polygon.dots[index];
        point?.dot
          .attr("cx", radiusOf(value) * Math.cos(point.angle))
          .attr("cy", radiusOf(value) * Math.sin(point.angle));
      });
    }
  };
  const tick = (now: number): void => {
    const progressOf = (index: number): number =>
      Math.max(0, Math.min(1, (now - start - index * 80) / 600));
    draw(progressOf);
    const done = polygons.every((polygon) =>
      polygon.values.every((_, index) => progressOf(index) >= 1),
    );
    setFrame(element, done ? null : requestAnimationFrame(tick));
  };
  for (const polygon of polygons) {
    polygon.area.attr("d", path(polygon.values.map(() => 0)));
  }
  setFrame(element, requestAnimationFrame(tick));
};
