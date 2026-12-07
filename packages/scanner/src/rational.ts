/**
 * Exact non-negative rational numbers for the scoring of methodology
 * `2027-01` and later.
 *
 * Binary floats can round an exact half down (pull request 148, note 5).
 * Points, weights and checker scores are integers, so every value of the
 * scoring is a fraction of integers. `bigint` keeps each sum exact.
 */

/** A rational number `numerator / denominator`. The denominator is above 0. */
export interface Rational {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

const greatestCommonDivisor = (left: bigint, right: bigint): bigint => {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) {
    const rest = a % b;
    a = b;
    b = rest;
  }
  return a;
};

const reduce = (numerator: bigint, denominator: bigint): Rational => {
  const divisor = greatestCommonDivisor(numerator, denominator);
  return divisor <= 1n
    ? { numerator, denominator }
    : { numerator: numerator / divisor, denominator: denominator / divisor };
};

export const zero: Rational = { numerator: 0n, denominator: 1n };

/** An integer as a rational. */
export const integer = (value: number): Rational => ({
  numerator: BigInt(value),
  denominator: 1n,
});

/** `numerator / denominator` of two integers. The denominator must be above 0. */
export const fraction = (numerator: number, denominator: number): Rational =>
  reduce(BigInt(numerator), BigInt(denominator));

export const add = (left: Rational, right: Rational): Rational =>
  reduce(
    left.numerator * right.denominator + right.numerator * left.denominator,
    left.denominator * right.denominator,
  );

export const multiply = (left: Rational, right: Rational): Rational =>
  reduce(left.numerator * right.numerator, left.denominator * right.denominator);

/** `left / right`. The numerator of `right` must not be 0. */
export const divide = (left: Rational, right: Rational): Rational =>
  right.numerator < 0n
    ? reduce(-left.numerator * right.denominator, left.denominator * -right.numerator)
    : reduce(left.numerator * right.denominator, left.denominator * right.numerator);

export const sum = (values: ReadonlyArray<Rational>): Rational => {
  let total = zero;
  for (const value of values) {
    total = add(total, value);
  }
  return total;
};

/** -1, 0 or 1. */
export const compare = (left: Rational, right: Rational): number => {
  const difference = left.numerator * right.denominator - right.numerator * left.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
};

export const isZero = (value: Rational): boolean => value.numerator === 0n;

/** The value as a float, for an output that is not a score. */
export const toNumber = (value: Rational): number =>
  Number(value.numerator) / Number(value.denominator);

/**
 * The percentage rule of the version: `value * 100`, rounded half up (the
 * values are not negative, so this is also half away from zero), and 99 when
 * the exact value is below 1 but rounds to 100.
 */
export const percentage = (value: Rational): number => {
  const scaled = value.numerator * 100n;
  const doubled = scaled * 2n + value.denominator;
  const rounded = doubled / (value.denominator * 2n);
  const result = Number(rounded);
  return result >= 100 && scaled < value.denominator * 100n ? 99 : result;
};

/** Rounds half up to an integer, for a points value that a report shows. */
export const roundHalfUp = (value: Rational): number =>
  Number((value.numerator * 2n + value.denominator) / (value.denominator * 2n));
