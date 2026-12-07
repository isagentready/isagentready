import { describe, expect, it } from "@effect/vitest";
import { elixirFloatText } from "../../../src/checkers/agent-protocols/extended-support.ts";
import { retryAfterValid } from "../../../src/checkers/discovery/http-status.ts";
import { resolveResourceLink } from "../../../src/checkers/discovery/resource-links.ts";
import { repeat } from "../../support/text.ts";

describe("extended support", () => {
  // Each expectation is the result of `HttpStatus.retry_after_valid?/1` logic on Elixir 1.20.
  it("validates Retry-After delays and HTTP dates", () => {
    for (const [value, valid] of [
      ["30", true],
      [" 7 ", true],
      ["-1", false],
      ["Sun", false],
      ["Mon, 29 Feb 2027 07:28:00 GMT", false],
      ["Tue, 29 Feb 2028 07:28:00 GMT", true],
      ["Thu, 31 Apr 2026 07:28:00 GMT", false],
      ["Wed, 31 Dec 2026 23:59:59 GMT", true],
      ["Sun, 06 Nov 1994 08:49:60 GMT", false],
      ["Sun, 06 Nov 0000 08:49:37 GMT", true],
      ["Sun Nov  6 08:49:37 1994", true],
      ["Sun Nov 16 08:49:37 1994", true],
      ["Sun Nov 31 08:49:37 1994", false],
      ["Sunday, 06-Nov-94 08:49:37 GMT", true],
      // `:calendar.valid_date/1` accepts a negative year (Elixir 1.20.5).
      ["Mon Feb 29 00:00:00 -400", true],
      ["Mon Feb 20 00:00:00 -100", true],
      [repeat("1", 129), false],
    ] as const) {
      expect(retryAfterValid(value), value).toBe(valid);
    }
    expect(retryAfterValid(null)).toBe(false);
  });

  it("resolves a link target of at most 2048 bytes", () => {
    const at = (size: number): string | undefined =>
      resolveResourceLink("https://example.com/", {
        target: `/${repeat("a", size - 1)}`,
        rels: ["ai-catalog"],
        params: new Map(),
        anchor: undefined,
        source: "html_head",
      });

    expect(at(2_048)).toBe(`https://example.com/${repeat("a", 2_047)}`);
    expect(at(2_049)).toBeUndefined();
  });

  it("prints floats as Elixir does", () => {
    // Measured with `"#{x}"` on Elixir 1.20.
    for (const [value, text] of [
      [0.001, "0.001"],
      [0.0001, "0.0001"],
      [0.00012, "1.2e-4"],
      [1.5e-7, "1.5e-7"],
      [123_456.7, "123456.7"],
      [1e15, "1.0e15"],
      [100, "100.0"],
      [1e5, "1.0e5"],
      [1_234_567_890_123_456, "1234567890123456.0"],
      [9_007_199_254_740_992, "9.007199254740992e15"],
      [12_345_678_901_234_568, "1.2345678901234568e16"],
      [1e21, "1.0e21"],
      [-0.0001, "-0.0001"],
      [0.07, "0.07"],
      [1, "1.0"],
      [0, "0.0"],
    ] as const) {
      expect(elixirFloatText(value), String(value)).toBe(text);
    }
  });
});
