const STEPS = [1, 2, 2.5, 3, 4, 5, 7.5, 10] as const;
const INTERVALS = 4;

/** The smallest round step that fits `max` in four intervals. A step is a whole number of sites. */
const stepOf = (max: number): number => {
  const raw = Math.max(max / INTERVALS, 1);
  const power = 10 ** Math.floor(Math.log10(raw));
  const round = [1, 1.5, ...STEPS.slice(1)].map((step) => step * power);
  return round.find((step) => step >= raw && Number.isInteger(step)) ?? 10 * power;
};

/** The values of the grid lines, from zero to the top of the chart. */
export const ticksOf = (max: number): ReadonlyArray<number> => {
  const step = stepOf(max);
  return Array.from({ length: INTERVALS + 1 }, (_, index) => index * step);
};
