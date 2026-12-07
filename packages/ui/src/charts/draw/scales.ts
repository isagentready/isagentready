import { extent, scaleLinear, type ScaleLinear } from "d3";

/** A linear scale. `nice` rounds the domain to round numbers. */
export const linearScale = (
  domain: readonly [number, number],
  range: readonly [number, number],
  nice = true,
): ScaleLinear<number, number> => {
  const scale = scaleLinear().domain(domain).range(range);
  return nice ? scale.nice() : scale;
};

/** The extent of the values with padding. `forceZero` starts the extent at zero. */
export const computeExtent = (
  values: ReadonlyArray<number>,
  pad = 0.1,
  forceZero = true,
): readonly [number, number] => {
  const [min = 0, max = 0] = extent(values);
  const range = max - min || 1;
  return [forceZero ? 0 : min - range * pad, max + range * pad];
};
