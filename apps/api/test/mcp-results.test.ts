/** The compact MCP text of a report that is too long for the full text. */
import { describe, expect, it } from "@effect/vitest";
import * as Str from "effect/String";
import { toolJson } from "../src/mcp/results.ts";

describe("the compact MCP text of a report", () => {
  it("tells that a failed check does not apply to the site", () => {
    const check = {
      id: "4.5",
      status: "fail",
      applicable: false,
      // The full text of the report is longer than the limit of the MCP text.
      details: Str.repeat(40_000)("a"),
    };
    const { content } = toolJson({ issues: [], categories: [{ id: "x", checkpoints: [check] }] });
    expect(content).toMatchObject([
      { type: "text", text: expect.stringContaining('"compacted":true') },
    ]);
    expect(content).toMatchObject([
      {
        text: expect.stringContaining(
          '"checkpoints":[{"applicable":false,"id":"4.5","status":"fail"}]',
        ),
      },
    ]);
  });
});
