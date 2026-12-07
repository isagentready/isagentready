/**
 * Small readers for decoded JSON values. Stored JSON (policies, run results,
 * scan documents) arrives as `unknown`; these readers never trust its shape.
 */
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Str from "effect/String";

/** A JSON object. */
export type JsonObject = Readonly<Record<string, unknown>>;

/** True for a plain JSON object (not an array, not null). */
export const isObject = (value: unknown): value is JsonObject =>
  Predicate.isObject(value) && !Arr.isArray(value);

/** A field of an object, or `undefined`. Port of the Elixir `field/2` helpers for string keys. */
export const fieldOf = (value: unknown, key: string): unknown =>
  isObject(value) && Record.has(value, key) ? value[key] : undefined;

/**
 * True for an integer. Elixir `is_integer/1` is false for a JSON float such
 * as `72.0`; JavaScript cannot tell `72.0` from `72`, so both count here.
 */
export const isInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value);

/** A text field, or null. */
export const textOrNull = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

/** An array, or an empty array. */
export const arrayOf = (value: unknown): ReadonlyArray<unknown> =>
  Arr.isArray(value) ? value : [];

/** Days since 1970-01-01 of a proleptic Gregorian date (Howard Hinnant, `days_from_civil`). */
const daysFromCivil = (year: number, month: number, day: number): number => {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146_097 + dayOfEra - 719_468;
};

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const daysInMonth = (year: number, month: number): number =>
  month === 2 ? (isLeapYear(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;

const ISO_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:[.,](\d{1,64}))?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * Microseconds since 1970 of an ISO 8601 date and time with an offset, or
 * `undefined`. The grammar is the extended format of Elixir
 * `DateTime.from_iso8601/1`: `T` or a space between date and time, an
 * optional fraction after `.` or `,` (cut to six digits), and `Z`,
 * `±HH:MM` or `±HHMM` but not `-00:00`. The reference file of the evaluator holds the Elixir answers for
 * the edge cases.
 */
export const parseIsoMicros = (text: unknown): number | undefined => {
  if (typeof text !== "string" || text.length > 96) {
    return undefined;
  }
  const match = ISO_DATETIME.exec(text);
  if (match === null) {
    return undefined;
  }
  const [, year, month, day, hour, minute, second, fraction = "", offset = "Z"] = match;
  const numbers = Arr.map([year, month, day, hour, minute, second], Number);
  const [y = 0, mo = 0, d = 0, h = 0, mi = 0, s = 0] = numbers;
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 23 || mi > 59 || s > 59) {
    return undefined;
  }
  let offsetMinutes = 0;
  if (offset !== "Z") {
    const digits = Str.replace(":", "")(offset);
    const offsetHours = Number(Str.slice(digits, 1, 3));
    const offsetRest = Number(Str.slice(digits, 3, 5));
    // `-00:00` means an unknown local offset; Elixir refuses it.
    if (
      offsetHours > 23 ||
      offsetRest > 59 ||
      (Str.startsWith("-00")(digits) && offsetRest === 0)
    ) {
      return undefined;
    }
    offsetMinutes = (Str.startsWith(offset, "-") ? -1 : 1) * (offsetHours * 60 + offsetRest);
  }
  const micros = Number(Str.padEnd(Str.slice(fraction, 0, 6), 6, "0"));
  const seconds = daysFromCivil(y, mo, d) * 86_400 + h * 3600 + mi * 60 + s - offsetMinutes * 60;
  return seconds * 1_000_000 + micros;
};

/**
 * ISO 8601 with six fraction digits and `Z`: the text of Elixir
 * `DateTime.to_iso8601/1` for a `utc_datetime_usec` value. The input has
 * millisecond precision, so the last three digits are zero.
 */
export const isoMicros = (millis: number): string => {
  const text = DateTime.formatIso(DateTime.makeUnsafe(millis));
  // `formatIso` gives `.sssZ`.
  return `${Str.slice(text, 0, -1)}000Z`;
};
