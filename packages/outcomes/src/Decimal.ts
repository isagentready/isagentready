import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/**
 * Port of `Decimal.parse/1` (decimal 2.x, default limits) for a whole text,
 * and an exact comparison with an integer.
 *
 * - An optional `+` or `-`, then `inf`, `infinity` or `nan` in any case, or
 *   digits with an optional `.` and fraction, and an optional exponent.
 * - `Decimal` matches `infinity` when 8 or more bytes follow the sign, and
 *   `inf` or `nan` when 3 or more follow. A longer text that does not match
 *   is an error, as in Elixir.
 * - At most 34 significant digits, and an exponent of at most 6 144 after
 *   the fraction digits.
 *
 * The importer needs the whole text to parse, so a rest after the number is
 * an error here.
 */

/** A finite decimal: `coefficient` x 10^`exponent`, with its sign. */
export interface FiniteDecimal {
  readonly kind: "finite";
  readonly negative: boolean;
  readonly coefficient: bigint;
  readonly exponent: number;
  /** The value as a double, for storage in D1. */
  readonly value: number;
}

type ParsedDecimal =
  | FiniteDecimal
  | { readonly kind: "infinity"; readonly negative: boolean }
  | { readonly kind: "nan" };

const maxDigits = 34;
const maxExponent = 6_144;

const lower = (text: string): string => Str.toLowerCase(text);

/**
 * The special forms of `parse_unsign/2`, in clause order. A clause matches on
 * its first letter (either case) and a minimum byte count, and then the whole
 * text must be its word; a longer text is an error, as the rest is in Elixir.
 */
const specialForms: ReadonlyArray<{
  readonly letter: string;
  readonly minimum: number;
  readonly word: string;
  readonly kind: "infinity" | "nan";
}> = [
  { letter: "i", minimum: 8, word: "infinity", kind: "infinity" },
  { letter: "i", minimum: 3, word: "inf", kind: "infinity" },
  { letter: "n", minimum: 3, word: "nan", kind: "nan" },
];

/** The special value of a text, `null` for an error, or `undefined` when the text is a number. */
const special = (text: string, negative: boolean): ParsedDecimal | null | undefined => {
  const first = text[0] ?? "";
  const form = Arr.findFirst(
    specialForms,
    (candidate) =>
      (first === candidate.letter || first === Str.toUpperCase(candidate.letter)) &&
      text.length >= candidate.minimum,
  );
  if (Option.isNone(form)) {
    return undefined;
  }
  if (lower(text) !== form.value.word) {
    return null;
  }
  return form.value.kind === "nan" ? { kind: "nan" } : { kind: "infinity", negative };
};

const numberPattern = /^([0-9]*)(?:\.([0-9]*))?(?:[eE]([+-]?)([0-9]+))?$/;

/** A whole text as `Decimal.parse/1` reads it, or `null` for an error or a rest. */
export const parseDecimal = (text: string): ParsedDecimal | null => {
  const negative = Str.startsWith(text, "-");
  const unsigned =
    Str.startsWith(text, "-") || Str.startsWith(text, "+") ? Str.slice(text, 1) : text;
  const specialValue = special(unsigned, negative);
  if (specialValue !== undefined) {
    return specialValue;
  }
  const match = numberPattern.exec(unsigned);
  if (match === null) {
    return null;
  }
  const [, integer = "", fraction = "", exponentSign = "", exponentDigits = ""] = match;
  const digits = integer + fraction;
  const significant = Str.replace(digits, /^0+/u, "");
  if (digits === "" || significant.length > maxDigits) {
    return null;
  }
  const exponentValue = exponentDigits === "" ? 0 : Number.parseInt(exponentDigits, 10);
  const exponent = (exponentSign === "-" ? -exponentValue : exponentValue) - fraction.length;
  if (Math.abs(exponent) > maxExponent) {
    return null;
  }
  const coefficient = BigInt(significant === "" ? "0" : significant);
  const magnitude = Number(`${coefficient}e${exponent}`);
  return {
    kind: "finite",
    negative,
    coefficient,
    exponent,
    value: negative ? -magnitude : magnitude,
  };
};

/** `Decimal.compare/2` of a finite decimal and an integer: -1, 0 or 1. */
export const compareWith = (decimal: FiniteDecimal, integer: number): -1 | 0 | 1 => {
  const scale = BigInt(Math.max(-decimal.exponent, 0));
  const signed = decimal.negative ? -decimal.coefficient : decimal.coefficient;
  const left = decimal.exponent >= 0 ? signed * 10n ** BigInt(decimal.exponent) : signed;
  const right = BigInt(integer) * 10n ** scale;
  return left < right ? -1 : left > right ? 1 : 0;
};
