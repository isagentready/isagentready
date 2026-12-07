import { describe, expect, it } from "@effect/vitest";
import { isIsoDate, isIsoDateTime, isIsoNaiveDateTime } from "../src/iso8601.ts";

// Each row is [input, Date.from_iso8601 ok?, DateTime.from_iso8601 ok?,
// NaiveDateTime.from_iso8601 ok?] as measured on Elixir 1.20.5. The rows are a
// sample of 3,262 random inputs that all gave the same answers.
const cases: ReadonlyArray<readonly [string, boolean, boolean, boolean]> = [
  ["9999-1-0123:59:59.5z", false, false, false],
  ["２０２４-01-01t10:30,123-00:00", false, false, false],
  ["1900-02-30", false, false, false],
  ["2000-02-29_12:60:00.5+24:00", false, false, false],
  ["2000-12-31T12:60:00+24:00", false, false, false],
  ["2000-1-0110:30:00.1234567-00:00", false, false, false],
  ["202-01-01x 10:30.xZx", false, false, false],
  ["2023-04-3112:60:00.1234567z", false, false, false],
  ["-20245-1-01T12:60:00,123+24:00", false, false, false],
  ["2000-1-01 24:00:00.+00:00", false, false, false],
  ["-202-04-31", false, false, false],
  ["-2000-00-1023:59:59,123+2:00", false, false, false],
  ["+2000-12-31", true, false, false],
  ["2024-02-29", true, false, false],
  ["9999-01-01", true, false, false],
  ["2024-12-31", true, false, false],
  ["2023-01-01", true, false, false],
  ["0000-01-01", true, false, false],
  ["1900-12-31", true, false, false],
  ["-2024-02-29", true, false, false],
  ["+0000-12-31", true, false, false],
  ["+2023-01-01", true, false, false],
  ["-0000-01-01", true, false, false],
  ["-2000-12-31", true, false, false],
  ["2024-02-29T10:30:00,123+00:00", false, true, true],
  ["+1900-01-01T10:30:00.1234567+02:00", false, true, true],
  ["2024-01-01T23:59:59.1234567-05:30", false, true, true],
  ["-2024-02-29T23:59:59,123Z", false, true, true],
  ["2024-02-29 10:30:00,123+02", false, true, true],
  ["1900-01-01 10:30:00Z", false, true, true],
  ["-1900-01-01 23:59:59.5Z", false, true, true],
  ["-1900-01-01 23:59:59.5+0200", false, true, true],
  ["0000-12-31 10:30:00Z", false, true, true],
  ["9999-12-31 23:59:59,123+02", false, true, true],
  ["+2000-12-31 10:30:00+02:00", false, true, true],
  ["0000-02-29T23:59:59+00:00", false, true, true],
  ["2026-08-24", true, false, false],
  ["2026-08-24T10:30:00Z", false, true, true],
  ["2026-08-24 10:30:00", false, false, true],
  ["2026-08-24T10:30:00-00:00", false, false, false],
  ["2024-02-29", true, false, false],
  ["2023-02-29", false, false, false],
];

describe("ISO 8601 parsing", () => {
  it.each(cases)("parses %j as Elixir does", (input, date, dateTime, naive) => {
    expect([isIsoDate(input), isIsoDateTime(input), isIsoNaiveDateTime(input)]).toEqual([
      date,
      dateTime,
      naive,
    ]);
  });
});
