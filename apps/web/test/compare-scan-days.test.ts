import { describe, expect, it } from "vite-plus/test";
import { dayOf, scanDaysText } from "../src/pages/compare/scan-days.ts";

const at = (completedAt: number | null) => ({ completedAt });
const time = (day: string): number => Date.parse(`${day}T23:30:00Z`);

describe("the days of the compared scans", () => {
  it("gives the UTC day of a scan", () => {
    expect(dayOf(at(time("2026-12-16")), "en")).toBe("16 Dec 2026");
  });

  it("names one shared day once", () => {
    const side = at(time("2026-12-16"));
    expect(scanDaysText(side, side, "en")).toBe("The scans ran on 16 Dec 2026.");
  });

  it("does not repeat the month and the year of two days in one month", () => {
    expect(scanDaysText(at(time("2026-12-16")), at(time("2026-12-15")), "en")).toBe(
      "The scans ran on 16 and 15 Dec 2026.",
    );
  });

  it("gives both full dates for two months or two years", () => {
    expect(scanDaysText(at(time("2025-12-16")), at(time("2026-12-16")), "en")).toBe(
      "The scans ran on 16 Dec 2025 and 16 Dec 2026.",
    );
  });

  it("gives no text when the day of a scan is not known", () => {
    expect(scanDaysText(at(time("2026-12-16")), {}, "en")).toBeNull();
    expect(scanDaysText(at(null), at(time("2026-12-16")), "en")).toBeNull();
  });
});
