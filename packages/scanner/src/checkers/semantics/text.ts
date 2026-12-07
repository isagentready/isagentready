/**
 * Text functions of `SemanticsChecker` with the Elixir character sets.
 *
 * The sets are measured on Elixir 1.20 and OTP 28:
 *
 * - `normalize_text/1` replaces runs of `[\s\p{Z}]` (with the `u` flag) by one
 *   space. With the `u` flag, PCRE `\s` also matches U+0085 and U+180E.
 * - `String.split/1` splits on Unicode whitespace without the non-breaking
 *   spaces U+00A0, U+2007 and U+202F.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { trim } from "../../elixir.ts";

const normalizeClass =
  "\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u180e\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

// A run of one character class: linear time.
const normalizeRun = new RegExp(`[${normalizeClass}]+`, "g");
const visibleCharacter = new RegExp(`[^${normalizeClass}]`);
const splitRun = new RegExp(
  "[\\t\\n\\v\\f\\r \\u0085\\u1680\\u2000-\\u2006\\u2008-\\u200a\\u2028\\u2029\\u205f\\u3000]+",
);

/** `normalize_text/1`: collapses whitespace and separators to one space and trims. `nil` gives `""`. */
export const normalizeText = (value: string | undefined): string =>
  value === undefined ? "" : trim(Str.replace(value, normalizeRun, " "));

/** True when `normalize_text/1` of a text that contains `value` cannot be empty. */
export const hasVisibleCharacter = (value: string): boolean => visibleCharacter.test(value);

/** `String.split/1`: the words between runs of whitespace. */
export const splitWords = (value: string): ReadonlyArray<string> =>
  Arr.filter(Str.split(value, splitRun), (word) => word !== "");

/** `nonblank?/1`: a string that is not empty after `String.trim/1`. */
export const isNonblank = (value: string | undefined): boolean =>
  value !== undefined && trim(value) !== "";
