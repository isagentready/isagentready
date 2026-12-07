/**
 * Port of `Discovery.HttpStatus`: validation of throttling evidence from
 * responses that the scanner already observed.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { byteSize, downcase, trim } from "../../elixir.ts";
import type { Headers } from "../../fetcher.ts";

const maxRetryAfterBytes = 128;

const months: ReadonlyMap<string, number> = new Map([
  ["Jan", 1],
  ["Feb", 2],
  ["Mar", 3],
  ["Apr", 4],
  ["May", 5],
  ["Jun", 6],
  ["Jul", 7],
  ["Aug", 8],
  ["Sep", 9],
  ["Oct", 10],
  ["Nov", 11],
  ["Dec", 12],
]);

type DateParts = readonly [
  year: number,
  month: number,
  day: number,
  h: number,
  m: number,
  s: number,
];

/** `list_to_integer/1`: an optional sign and at least one ASCII digit. */
const listToInteger = (characters: ReadonlyArray<string>): number => {
  const text = Arr.join(characters, "");
  return /^[+-]?[0-9]+$/.test(text) ? Number.parseInt(text, 10) : Number.NaN;
};

const month = (characters: ReadonlyArray<string>): number =>
  months.get(Arr.join(characters, "")) ?? Number.NaN;

/** The characters at `indexes` are all the same, as a repeated variable in an Erlang pattern. */
const same = (characters: ReadonlyArray<string>, indexes: ReadonlyArray<number>): boolean =>
  Arr.every(indexes, (index) => characters[index] === characters[indexes[0] ?? 0]);

const pick = (
  characters: ReadonlyArray<string>,
  ...indexes: ReadonlyArray<number>
): ReadonlyArray<string> => Arr.map(indexes, (index) => characters[index] ?? "");

/** `convert_rfc1123_date/1`: `Sun, 06 Nov 1994 08:49:37 GMT`. */
const rfc1123 = (c: ReadonlyArray<string>): DateParts | undefined =>
  c.length >= 25 && same(c, [4, 7, 11, 16]) && same(c, [19, 22])
    ? [
        listToInteger(pick(c, 12, 13, 14, 15)),
        month(pick(c, 8, 9, 10)),
        listToInteger(pick(c, 5, 6)),
        listToInteger(pick(c, 17, 18)),
        listToInteger(pick(c, 20, 21)),
        listToInteger(pick(c, 23, 24)),
      ]
    : undefined;

/** `convert_ascii_date/1`: `Sun Nov  6 08:49:37 1994`. */
const asctime = (c: ReadonlyArray<string>): DateParts | undefined =>
  c.length >= 24 && same(c, [3, 7, 10, 19]) && same(c, [13, 16])
    ? [
        listToInteger(pick(c, 20, 21, 22, 23)),
        month(pick(c, 4, 5, 6)),
        c[8] === " " ? listToInteger(pick(c, 9)) : listToInteger(pick(c, 8, 9)),
        listToInteger(pick(c, 11, 12)),
        listToInteger(pick(c, 14, 15)),
        listToInteger(pick(c, 17, 18)),
      ]
    : undefined;

/** `convert_rfc850_date/1`: `Sunday, 06-Nov-94 08:49:37 GMT`, split on spaces. */
const rfc850 = (c: ReadonlyArray<string>): DateParts | undefined => {
  const tokens = Arr.filter(Str.split(Arr.join(c, ""), " "), (token) => token !== "");
  const date = Array.from(tokens[1] ?? "");
  const time = Array.from(tokens[2] ?? "");
  return tokens.length >= 4 && date.length >= 9 && time.length >= 8 && same(time, [2, 5])
    ? [
        listToInteger(["2", "0", ...pick(date, 7, 8)]),
        month(pick(date, 3, 4, 5)),
        listToInteger(pick(date, 0, 1)),
        listToInteger(pick(time, 0, 1)),
        listToInteger(pick(time, 3, 4)),
        listToInteger(pick(time, 6, 7)),
      ]
    : undefined;
};

/** `calendar:is_leap_year/1`. `%` keeps the sign of the year, as Erlang `rem` does. */
const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** `:calendar.valid_date/1`: any integer year, a month and a day of that month. */
const validDate = (year: number, monthNumber: number, day: number): boolean => {
  const days =
    monthNumber === 2
      ? isLeapYear(year)
        ? 29
        : 28
      : Arr.contains([4, 6, 9, 11], monthNumber)
        ? 30
        : 31;
  return monthNumber >= 1 && monthNumber <= 12 && day >= 1 && day <= days;
};

const inRange = (value: number, max: number): boolean =>
  Number.isInteger(value) && value >= 0 && value <= max;

const validParts = (parts: DateParts | undefined): boolean =>
  parts !== undefined &&
  Arr.every(parts, Number.isInteger) &&
  validDate(parts[0], parts[1], parts[2]) &&
  inRange(parts[3], 23) &&
  inRange(parts[4], 59) &&
  inRange(parts[5], 59);

/**
 * `valid_http_date?/1` with `:httpd_util.convert_request_date/1`. The fourth
 * character picks the format. The Erlang patterns ignore most separators,
 * but a repeated pattern variable needs the same character at each place.
 */
const validHttpDate = (value: string): boolean => {
  const characters = Array.from(value);
  if (characters.length < 4) {
    return false;
  }
  const kind = characters[3];
  const parts =
    kind === "," ? rfc1123(characters) : kind === " " ? asctime(characters) : rfc850(characters);
  return validParts(parts);
};

/** `retry_after_valid?/1`: non-negative delay seconds or a valid HTTP date. */
export const retryAfterValid = (value: unknown): boolean => {
  if (typeof value !== "string" || byteSize(value) > maxRetryAfterBytes) {
    return false;
  }
  const trimmed = trim(value);
  return /^[0-9]+$/.test(trimmed) || validHttpDate(trimmed);
};

export interface RetryAfterEvidence {
  readonly retry_after: string | null;
  readonly retry_after_valid: boolean;
}

/** `retry_after_evidence/1`: the first `Retry-After` header in any case, and whether it is valid. */
export const retryAfterEvidence = (headers: Headers): RetryAfterEvidence => {
  const value = Arr.findFirst(Rec.toEntries(headers), ([key]) => downcase(key) === "retry-after");
  const retryAfter = value._tag === "Some" ? value.value[1] : null;
  return { retry_after: retryAfter, retry_after_valid: retryAfterValid(retryAfter) };
};
