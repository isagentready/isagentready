import { describe, expect, it } from "vite-plus/test";
import { dayText, elapsed, timeText } from "../src/pages/home/format.ts";

describe("the elapsed time of a scan", () => {
  it.each([
    [-5_000, "second", 0],
    [59_999, "second", 59],
    [60_000, "minute", 1],
    [3_599_999, "minute", 59],
    [3_600_000, "hour", 1],
    [86_400_000, "day", 1],
    [200_000_000, "day", 2],
  ] as const)("gives %d ms in its largest whole unit", (milliseconds, unit, count) => {
    expect(elapsed(milliseconds)).toEqual({ unit, count });
  });
});

describe("the time of the last result", () => {
  it("is in UTC, in the language of the page", () => {
    const time = Date.UTC(2026, 2, 5, 9, 42);
    expect(dayText(time, "en")).toBe("5 Mar 2026");
    expect(dayText(time, "nl")).toBe("5 mrt 2026");
    expect(timeText(time)).toBe("09:42");
  });
});
