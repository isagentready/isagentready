import { describe, expect, it } from "@effect/vitest";
import { formatFloat } from "../src/Canonical.ts";

describe("formatFloat", () => {
  it("formats zero and negative zero with one decimal place", () => {
    expect(formatFloat(0)).toBe("0.0");
    expect(formatFloat(-0)).toBe("-0.0");
  });

  it("formats integers and decimals without trailing precision loss", () => {
    expect(formatFloat(1)).toBe("1.0");
    expect(formatFloat(-42)).toBe("-42.0");
    expect(formatFloat(3.25)).toBe("3.25");
    expect(formatFloat(0.05)).toBe("0.05");
  });

  it("uses scientific notation for very small values and values at or above 2^53", () => {
    expect(formatFloat(1e-6)).toBe("1.0e-6");
    expect(formatFloat(9_007_199_254_740_992)).toBe("9.007199254740992e15");
    expect(formatFloat(-1e20)).toBe("-1.0e20");
  });
});
