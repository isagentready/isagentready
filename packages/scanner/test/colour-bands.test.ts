/** The score colours of each methodology version. */
import { describe, expect, it } from "@effect/vitest";
import { colourBandsOf } from "../src/current-version.ts";

describe("colourBandsOf", () => {
  it("gives a 2027-01 scan green from 75 and orange from 60", () => {
    expect(colourBandsOf("2027-01")).toEqual({ high: [75, 100], mid: [60, 74], low: [0, 59] });
  });

  it.each(["2026-10-30", "2026-08-24", null])(
    "gives a scan of version %s green from 70 and orange from 40",
    (version) => {
      expect(colourBandsOf(version)).toEqual({ high: [70, 100], mid: [40, 69], low: [0, 39] });
    },
  );
});
