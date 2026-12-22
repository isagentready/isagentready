import { extent, scaleLinear, tickIncrement, type ScaleLinear } from "d3";

/** A linear scale. `nice` rounds the domain to round numbers. */
export const linearScale = (
  domain: readonly [number, number],
  range: readonly [number, number],
  nice = true,
): ScaleLinear<number, number> => {
  const scale = scaleLinear().domain(domain).range(range);
  return nice ? scale.nice() : scale;
};

/**
 * About `count` round values in the domain of the scale, as `scale.ticks(count)` gives them. d3
 * computes a tick step as a power of ten, and it multiplies by the inverse of that power. For a
 * step below about 1e-308, the inverse is infinite, and d3 throws `RangeError: Invalid array
 * length`. Such a domain gets no ticks, and the chart draws its values without them (issue 222).
 * `tickIncrement` of d3 gives that inverse with the same retry as `ticks`, without the throw. A
 * domain with equal ends gets its one tick from d3.
 */
export const ticksOf = (scale: ScaleLinear<number, number>, count: number): Array<number> => {
  const domain = scale.domain();
  const start = domain[0] ?? 0;
  const end = domain.at(-1) ?? 0;
  return start !== end &&
    !Number.isFinite(tickIncrement(Math.min(start, end), Math.max(start, end), count))
    ? []
    : scale.ticks(count);
};

/**
 * The extent of the values with padding. `forceZero` starts the extent at zero. The padding stops
 * at the largest finite number, so a huge value does not make an end of the extent infinite.
 * A linear scale needs a finite width. When the values span more than the largest finite number,
 * no finite extent holds them, and the extent keeps its infinite ends. A scale with infinite ends
 * gives no ticks, and a scale with a finite but too wide extent gives a tick labelled `NaN`.
 */
export const computeExtent = (
  values: ReadonlyArray<number>,
  pad = 0.1,
  forceZero = true,
): readonly [number, number] => {
  const [min = 0, max = 0] = extent(values);
  const range = max - min || 1;
  const padding = range * pad;
  const low = forceZero ? 0 : min - padding;
  const high = max + padding;
  const clamped: readonly [number, number] = [
    Math.max(low, -Number.MAX_VALUE),
    Math.min(high, Number.MAX_VALUE),
  ];
  return Number.isFinite(clamped[1] - clamped[0]) ? clamped : [low, high];
};
