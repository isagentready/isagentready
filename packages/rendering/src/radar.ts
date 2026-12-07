/**
 * The geometry of a radar chart. Port of `OgImageGenerator.build_radar_svg/1`
 * for any number of axes: the five categories of report v3, or the three or
 * four applicable headline categories of report 4.0. Each value is a number,
 * so the output holds no text from a scanned site.
 */
import * as Arr from "effect/Array";
import { CATEGORY_ORDER, type CategoryId, categoryHex } from "./palette.ts";

export interface RadarPoint {
  readonly x: number;
  readonly y: number;
}

export interface RadarLabel<K extends string> extends RadarPoint {
  readonly key: K;
  readonly anchor: "start" | "middle" | "end";
  readonly percentage: number | null;
  readonly color: string;
}

export interface Radar<K extends string> {
  readonly cx: number;
  readonly cy: number;
  readonly gridLevels: ReadonlyArray<{ readonly level: number; readonly points: string }>;
  readonly axisLines: ReadonlyArray<RadarPoint>;
  /** Empty when an axis has no percentage: the chart then shows no polygon. */
  readonly scorePoints: ReadonlyArray<RadarPoint & { readonly color: string }>;
  readonly scorePolygon: string;
  readonly labels: ReadonlyArray<RadarLabel<K>>;
}

/** One axis of the chart: a fixed key, a fixed color and a percentage. */
export interface RadarAxis<K extends string> {
  readonly key: K;
  readonly color: string;
  readonly value: number | null;
}

/** The center, the radius of the 100 % level and the distance of the labels from it. */
export interface RadarFrame {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly labelOffset: number;
}

const DEFAULT_FRAME: RadarFrame = { cx: 240, cy: 225, radius: 150, labelOffset: 40 };
const GRID_LEVELS = [20, 40, 60, 80, 100];

/** `Float.round(value, 1)`. */
const round1 = (value: number): number => Math.round(value * 10) / 10;

const pointsText = (points: ReadonlyArray<RadarPoint>): string =>
  Arr.join(
    Arr.map(points, (point) => `${point.x},${point.y}`),
    " ",
  );

/** A percentage inside 0 to 100, or `null` for a value that is not a finite number. */
const bounded = (value: number | null): number | null =>
  value === null || !Number.isFinite(value) ? null : Math.min(Math.max(value, 0), 100);

/**
 * The radar of the axes, clockwise from the top. An axis with a `null`
 * percentage draws no score polygon, as in Elixir.
 */
export const radarOfAxes = <K extends string>(
  axes: ReadonlyArray<RadarAxis<K>>,
  frame: RadarFrame = DEFAULT_FRAME,
): Radar<K> => {
  const angleOf = (index: number): number => -Math.PI / 2 + (2 * Math.PI * index) / axes.length;
  const pointAt = (index: number, radius: number): RadarPoint => ({
    x: round1(frame.cx + radius * Math.cos(angleOf(index))),
    y: round1(frame.cy + radius * Math.sin(angleOf(index))),
  });
  const scores = Arr.map(axes, (axis) => bounded(axis.value));
  const complete = axes.length > 0 && Arr.every(scores, (score) => score !== null);
  const scorePoints = complete
    ? Arr.map(axes, (axis, index) => ({
        ...pointAt(index, (frame.radius * (scores[index] ?? 0)) / 100),
        color: axis.color,
      }))
    : [];
  return {
    cx: frame.cx,
    cy: frame.cy,
    gridLevels: Arr.map(GRID_LEVELS, (level) => ({
      level,
      points: pointsText(
        Arr.map(axes, (_axis, index) => pointAt(index, (frame.radius * level) / 100)),
      ),
    })),
    axisLines: Arr.map(axes, (_axis, index) => pointAt(index, frame.radius)),
    scorePoints,
    scorePolygon: pointsText(scorePoints),
    labels: Arr.map(axes, (axis, index) => {
      const cosine = Math.cos(angleOf(index));
      const anchor = Math.abs(cosine) < 0.1 ? "middle" : cosine > 0 ? "start" : "end";
      return {
        ...pointAt(index, frame.radius + frame.labelOffset),
        key: axis.key,
        anchor,
        percentage: scores[index] ?? null,
        color: axis.color,
      };
    }),
  };
};

/**
 * The radar of the five category percentages of report v3. A category that
 * the scan does not have counts as 0.
 */
export const radarOf = (
  percentages: Readonly<Partial<Record<CategoryId, number | null>>>,
): Radar<CategoryId> =>
  radarOfAxes(
    Arr.map(CATEGORY_ORDER, (id) => ({
      key: id,
      color: categoryHex[id],
      value: percentages[id] === undefined ? 0 : (percentages[id] ?? null),
    })),
  );
