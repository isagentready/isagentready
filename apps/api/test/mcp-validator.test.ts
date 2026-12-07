/**
 * The input validator of the MCP tools. The expected values are the
 * results of `McpInputValidator.validate/2`, `Ecto.UUID.cast/1` and
 * `DateTime.from_iso8601/1` of Elixir 1.20.
 */
import { describe, expect, it } from "@effect/vitest";
import { isUuid, validateArguments } from "../src/mcp/inputValidator.ts";

const dateTime = { type: "object", properties: { at: { type: "string", format: "date-time" } } };

describe("the MCP input validator", () => {
  it.each([
    ["6f1d1c3e-0000-4000-8000-000000000101", true],
    ["6F1D1C3E-0000-4000-8000-000000000101", true],
    ["6f1d1c3e000040008000000000000101", false],
    ["abcdefghijklmnop", true],
    ["{6f1d1c3e-0000-4000-8000-000000000101}", false],
    ["6f1d1c3e-0000-4000-8000-00000000010g", false],
  ])("Ecto.UUID.cast(%s) succeeds: %s", (value, expected) => {
    expect(isUuid(value)).toBe(expected);
  });

  it.each([
    ["2026-01-01T00:00:00Z", true],
    ["2026-01-01 00:00:00Z", true],
    ["2026-01-01t00:00:00z", false],
    ["2026-01-01T00:00:00.123456789+01:00", true],
    ["2026-01-01T00:00:00", false],
    ["2026-02-30T00:00:00Z", false],
    ["2026-01-01T24:00:00Z", false],
    ["2026-01-01T23:59:60Z", false],
    ["20260101T000000Z", false],
    ["2026-01-01T00:00Z", false],
    ["2026-01-01T00:00:00+0100", true],
    ["2026-01-01T00:00:00,5Z", true],
    ["-2026-01-01T00:00:00Z", true],
    ["+12026-01-01T00:00:00Z", false],
  ])("DateTime.from_iso8601(%s) succeeds: %s", (value, expected) => {
    expect(validateArguments({ at: value }, dateTime).length === 0).toBe(expected);
  });

  it("lists the required errors first, then the property errors in key order", () => {
    const schema = {
      type: "object",
      additionalProperties: false,
      properties: { url: { type: "string", pattern: "^https?://.+" }, b: { type: "integer" } },
      required: ["url", "z"],
    };
    expect(validateArguments({ y: 1, b: "x", url: "ftp://x" }, schema)).toEqual([
      { code: "required", message: "is required", path: "/z" },
      { code: "type", message: "has an invalid type", path: "/b" },
      { code: "pattern", message: "does not match the required pattern", path: "/url" },
      { code: "additional_property", message: "is not allowed", path: "/y" },
    ]);
  });

  it("escapes a key in the path and checks the whole value against a oneOf", () => {
    expect(
      validateArguments({ "a/b~": 1 }, { type: "object", additionalProperties: false }),
    ).toEqual([{ code: "additional_property", message: "is not allowed", path: "/a~1b~0" }]);
    expect(validateArguments(1, { oneOf: [{ type: "integer" }, { type: "number" }] })).toEqual([
      { code: "one_of", message: "must match exactly one allowed schema", path: "/" },
    ]);
  });
});
