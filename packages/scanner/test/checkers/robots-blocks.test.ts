// The `parse_robots_blocks/1` cases of the Elixir discovery checker test. The
// checker delegates to `Helpers.parse_robots_blocks/1`.
import { describe, expect, it } from "@effect/vitest";
import { parseRobotsBlocks } from "../../src/helpers.ts";

describe("parse_robots_blocks/1", () => {
  it("parses basic user-agent blocks", () => {
    const blocks = parseRobotsBlocks(
      "User-agent: Googlebot\nAllow: /\nDisallow: /admin\n\nUser-agent: *\nDisallow: /private\n",
    );
    expect(blocks.get("Googlebot")).toEqual([
      ["allow", "/"],
      ["disallow", "/admin"],
    ]);
    expect(blocks.get("*")).toEqual([["disallow", "/private"]]);
  });

  it("ignores comment lines", () => {
    const blocks = parseRobotsBlocks(
      "# This is a comment\nUser-agent: *\n# Another comment\nAllow: /\n",
    );
    expect([...blocks.keys()]).toEqual(["*"]);
    expect(blocks.get("*")).toEqual([["allow", "/"]]);
  });

  it("handles empty robots.txt", () => {
    expect(parseRobotsBlocks("").size).toBe(0);
  });

  it("handles case-insensitive directives", () => {
    const blocks = parseRobotsBlocks("user-agent: Googlebot\nallow: /\nDISALLOW: /admin\n");
    expect(blocks.get("Googlebot")).toEqual([
      ["allow", "/"],
      ["disallow", "/admin"],
    ]);
  });
});
