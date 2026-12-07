/**
 * The acceptance rules of `Date.from_iso8601/1`, `DateTime.from_iso8601/1`
 * and `NaiveDateTime.from_iso8601/1` (Elixir 1.20, `Calendar.ISO`, extended
 * format). The scanner only asks whether a value parses, so these functions
 * return a boolean.
 *
 * - A date is `[+-]YYYY-MM-DD` with a valid day of the month.
 * - A date and time is a date, `T` or a space, `HH:MM:SS`, an optional
 *   fraction after `.` or `,`, and an offset: `Z`, `+HH:MM`, `+HHMM` or `+HH`.
 *   `-00:00` is invalid.
 * - `DateTime` needs the offset. `NaiveDateTime` accepts it and ignores it.
 *
 * Each pattern is anchored and has no nested quantifier.
 */
import * as DateTime from "effect/DateTime";
import * as Str from "effect/String";

const datePattern = /^[+-]?([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const dateTimePattern =
  /^[+-]?([0-9]{4})-([0-9]{2})-([0-9]{2})[T ]([0-9]{2}):([0-9]{2}):([0-9]{2})(?:[.,][0-9]+)?(.*)$/s;
const offsetPattern = /^[+-]([0-2][0-9])(?::?([0-5][0-9]))?$/;

/** The days of each month of a common year. February of a leap year has 29. */
const monthLengths: ReadonlyArray<number> = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const daysInMonth = (year: number, month: number): number =>
  month === 2 && year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    ? 29
    : (monthLengths[month - 1] ?? 0);

const validDate = (yearText: string, monthText: string, dayText: string): boolean => {
  const year = Number.parseInt(yearText, 10);
  const month = Number.parseInt(monthText, 10);
  const day = Number.parseInt(dayText, 10);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
};

const validTime = (hour: string, minute: string, second: string): boolean =>
  Number.parseInt(hour, 10) <= 23 &&
  Number.parseInt(minute, 10) <= 59 &&
  Number.parseInt(second, 10) <= 59;

type Offset = "none" | "zero" | "other" | "invalid";

const hoursAndMinutes = (rest: string): number | undefined => {
  const match = offsetPattern.exec(rest);
  const hours = match === null ? 24 : Number.parseInt(match[1] ?? "", 10);
  return hours >= 24 ? undefined : hours * 60 + Number.parseInt(match?.[2] ?? "0", 10);
};

/** `parse_offset/1`: the kind of offset in the rest of the input. */
const offsetKind = (rest: string): Offset => {
  if (rest === "" || rest === "Z") {
    return rest === "" ? "none" : "zero";
  }
  const minutes = rest === "-00:00" ? undefined : hoursAndMinutes(rest);
  if (minutes === undefined) {
    return "invalid";
  }
  return minutes === 0 ? "zero" : "other";
};

/** `match?({:ok, _}, Date.from_iso8601(value))`. */
export const isIsoDate = (value: string): boolean => {
  const match = datePattern.exec(value);
  return match !== null && validDate(match[1] ?? "", match[2] ?? "", match[3] ?? "");
};

const validDateTime = (match: RegExpExecArray): boolean =>
  validDate(match[1] ?? "", match[2] ?? "", match[3] ?? "") &&
  validTime(match[4] ?? "", match[5] ?? "", match[6] ?? "");

const dateTimeOffset = (value: string): Offset => {
  const match = dateTimePattern.exec(value);
  return match !== null && validDateTime(match) ? offsetKind(match[7] ?? "") : "invalid";
};

/** `match?({:ok, _, _}, DateTime.from_iso8601(value))`. */
export const isIsoDateTime = (value: string): boolean => {
  const offset = dateTimeOffset(value);
  return offset === "zero" || offset === "other";
};

/** `match?({:ok, _}, NaiveDateTime.from_iso8601(value))`. */
export const isIsoNaiveDateTime = (value: string): boolean => dateTimeOffset(value) !== "invalid";

// ── Values ───────────────────────────────────────────────────────────────

/** The error atoms of `Calendar.ISO`, in the order that Elixir checks them. */
export type IsoError = "invalid_format" | "invalid_date" | "invalid_time" | "missing_offset";

/** A date and its days since 1970-01-01. */
export interface IsoDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  /** Days since 1970-01-01, also before year 1. */
  readonly days: number;
}

/** An instant in microseconds since the epoch, exact for every year that Elixir accepts. */
export interface IsoInstant {
  readonly micros: bigint;
  /** The UTC date of the instant, as `DateTime.to_date/1` gives it. */
  readonly date: IsoDate;
}

const microsPerDay = 86_400_000_000n;

/** Days since 1970-01-01 of a proleptic Gregorian date. `DateTime` keeps years 0 to 99. */
const daysOf = (year: number, month: number, day: number): number =>
  Math.round(DateTime.toEpochMillis(DateTime.makeUnsafe({ year, month, day })) / 86_400_000);

const dateOfDays = (days: number): IsoDate => {
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(days * 86_400_000));
  return { year: parts.year, month: parts.month, day: parts.day, days };
};

const pad = (value: number, width: number): string => {
  const digits = `${Math.abs(value)}`;
  return Str.slice("0000", 0, Math.max(width - digits.length, 0)) + digits;
};

/** `Date.to_iso8601/1`: `YYYY-MM-DD`, with a minus sign before a negative year. */
export const formatIsoDate = (date: IsoDate): string =>
  `${date.year < 0 ? "-" : ""}${pad(date.year, 4)}-${pad(date.month, 2)}-${pad(date.day, 2)}`;

const signedYear = (sign: string, digits: string): number =>
  (sign === "-" ? -1 : 1) * Number.parseInt(digits, 10);

const dateValuePattern = /^([+-]?)([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const dateTimeValuePattern =
  /^([+-]?)([0-9]{4})-([0-9]{2})-([0-9]{2})[T ]([0-9]{2}):([0-9]{2}):([0-9]{2})(?:[.,]([0-9]+))?(.*)$/s;

/** `Date.from_iso8601/1`. */
export const parseIsoDate = (
  value: string,
):
  | { readonly ok: true; readonly date: IsoDate }
  | { readonly ok: false; readonly error: IsoError } => {
  const match = dateValuePattern.exec(value);
  if (match === null) {
    return { ok: false, error: "invalid_format" };
  }
  const [, sign = "", yearText = "", monthText = "", dayText = ""] = match;
  if (!validDate(yearText, monthText, dayText)) {
    return { ok: false, error: "invalid_date" };
  }
  const year = signedYear(sign, yearText);
  const days = daysOf(year, Number.parseInt(monthText, 10), Number.parseInt(dayText, 10));
  return { ok: true, date: dateOfDays(days) };
};

/** `parse_offset/1`: seconds east of UTC, `null` for no offset, `undefined` for an invalid one. */
const offsetSeconds = (rest: string): number | null | undefined => {
  if (rest === "") {
    return null;
  }
  if (rest === "Z") {
    return 0;
  }
  if (rest === "-00:00") {
    return undefined;
  }
  const minutes = hoursAndMinutes(rest);
  return minutes === undefined ? undefined : (rest[0] === "-" ? -60 : 60) * minutes;
};

/** The fields of a date and time text, checked in the order of `parse_formatted_utc_datetime/8`. */
const dateTimeParts = (
  value: string,
):
  | {
      readonly ok: true;
      readonly localMicros: bigint;
      readonly offset: number | null;
    }
  | { readonly ok: false; readonly error: IsoError } => {
  const match = dateTimeValuePattern.exec(value);
  const offset = match === null ? undefined : offsetSeconds(match[9] ?? "");
  if (match === null || offset === undefined) {
    return { ok: false, error: "invalid_format" };
  }
  const [
    ,
    sign = "",
    yearText = "",
    monthText = "",
    dayText = "",
    hour = "",
    minute = "",
    second = "",
  ] = match;
  if (!validDate(yearText, monthText, dayText)) {
    return { ok: false, error: "invalid_date" };
  }
  if (!validTime(hour, minute, second)) {
    return { ok: false, error: "invalid_time" };
  }
  const days = daysOf(
    signedYear(sign, yearText),
    Number.parseInt(monthText, 10),
    Number.parseInt(dayText, 10),
  );
  const seconds =
    Number.parseInt(hour, 10) * 3_600 +
    Number.parseInt(minute, 10) * 60 +
    Number.parseInt(second, 10);
  const digits = Str.slice(match[8] ?? "", 0, 6);
  const fraction = BigInt(digits + Str.slice("000000", digits.length));
  return {
    ok: true,
    localMicros: BigInt(days) * microsPerDay + BigInt(seconds) * 1_000_000n + fraction,
    offset,
  };
};

const floorDiv = (value: bigint, divisor: bigint): bigint => {
  const quotient = value / divisor;
  return value % divisor < 0n ? quotient - 1n : quotient;
};

const instantOf = (micros: bigint): IsoInstant => ({
  micros,
  date: dateOfDays(Number(floorDiv(micros, microsPerDay))),
});

/** `DateTime.from_iso8601/1`: the UTC instant, or the Elixir error atom. */
export const parseIsoDateTime = (
  value: string,
):
  | { readonly ok: true; readonly instant: IsoInstant }
  | { readonly ok: false; readonly error: IsoError } => {
  const parts = dateTimeParts(value);
  if (!parts.ok) {
    return parts;
  }
  if (parts.offset === null) {
    return { ok: false, error: "missing_offset" };
  }
  return { ok: true, instant: instantOf(parts.localMicros - BigInt(parts.offset) * 1_000_000n) };
};

/** `NaiveDateTime.from_iso8601/1` read as UTC. An offset is accepted and ignored, as Elixir does. */
export const parseIsoNaiveDateTime = (
  value: string,
):
  | { readonly ok: true; readonly instant: IsoInstant }
  | { readonly ok: false; readonly error: IsoError } => {
  const parts = dateTimeParts(value);
  return parts.ok ? { ok: true, instant: instantOf(parts.localMicros) } : parts;
};
