/**
 * The readers of stored JSON values and the ISO 8601 parser: each limit with
 * the value on both of its sides. `Date.UTC` is the reference of the calendar.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { arrayOf, fieldOf, isInteger, isObject, parseIsoMicros } from "../src/Values.ts";

const pad = (value: number): string => Str.padStart(2, "0")(value.toString());

describe("JSON readers", () => {
  it("reads a field of a plain object only", () => {
    expect(fieldOf({ score: 1 }, "score")).toBe(1);
    expect(fieldOf({ score: 1 }, "other")).toBeUndefined();
    expect(fieldOf([1, 2], "length")).toBeUndefined();
    expect(fieldOf(null, "score")).toBeUndefined();
    expect(Arr.map([{}, [], null, "text"], isObject)).toEqual([true, false, false, false]);
  });

  it("gives an empty array for a value of another type", () => {
    expect(arrayOf([1])).toEqual([1]);
    expect(Arr.map([{ length: 1 }, "text", null, undefined], arrayOf)).toEqual([[], [], [], []]);
  });

  it("counts whole safe numbers as integers", () => {
    expect(Arr.map([0, -3, 72, 1.5, 2 ** 53, Number.NaN, "72"], isInteger)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe("ISO 8601 calendar", () => {
  it("accepts the last day of each month and refuses the day after it", () => {
    for (const year of [1900, 2000, 2023, 2024, 2100]) {
      for (const month of Arr.range(1, 12)) {
        // The distance between the first days of two months, in days.
        const days = (Date.UTC(year, month, 1) - Date.UTC(year, month - 1, 1)) / 86_400_000;
        const text = (day: number): string => `${year}-${pad(month)}-${pad(day)}T00:00:00Z`;
        expect([text(days), parseIsoMicros(text(days))]).toEqual([
          text(days),
          Date.UTC(year, month - 1, days) * 1000,
        ]);
        expect([text(days + 1), parseIsoMicros(text(days + 1))]).toEqual([
          text(days + 1),
          undefined,
        ]);
      }
    }
  });

  it("reads the first and the last value of each time field", () => {
    expect(parseIsoMicros("2026-12-31T23:59:59Z")).toBe(Date.UTC(2026, 11, 31, 23, 59, 59) * 1000);
    for (const text of [
      "2026-00-10T00:00:00Z",
      "2026-13-10T00:00:00Z",
      "2026-08-00T00:00:00Z",
      "2026-08-14T24:00:00Z",
      "2026-08-14T12:60:00Z",
    ]) {
      expect([text, parseIsoMicros(text)]).toEqual([text, undefined]);
    }
  });

  it("applies the sign of an offset and refuses an offset outside its range", () => {
    const noon = Date.UTC(2026, 7, 14, 12) * 1000;
    const minute = 60_000_000;
    expect(parseIsoMicros("2026-08-14T12:00:00-05:30")).toBe(noon + 330 * minute);
    expect(parseIsoMicros("2026-08-14T12:00:00+05:30")).toBe(noon - 330 * minute);
    expect(parseIsoMicros("2026-08-14T12:00:00-00:30")).toBe(noon + 30 * minute);
    expect(parseIsoMicros("2026-08-14T12:00:00+00:00")).toBe(noon);
    expect(parseIsoMicros("2026-08-14T12:00:00+24:00")).toBeUndefined();
    expect(parseIsoMicros("2026-08-14T12:00:00+05:60")).toBeUndefined();
  });

  it("refuses text around a time and a list that holds one time", () => {
    const text = "2026-08-14T12:00:00Z";
    expect(parseIsoMicros(`x${text}`)).toBeUndefined();
    expect(parseIsoMicros(`${text}x`)).toBeUndefined();
    expect(parseIsoMicros([text])).toBeUndefined();
  });
});
