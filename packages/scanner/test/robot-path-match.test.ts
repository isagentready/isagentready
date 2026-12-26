/**
 * The robots.txt pattern matcher against a direct reading of RFC 9309
 * matching, and its bounds on hostile patterns.
 */
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { effectiveRobotRule, parseRobotsBlocks, robotPathMatch } from "../src/helpers.ts";
import { cpuNow } from "@isagentready/test-support/cpu-time";
import {
  expectLinearTime,
  heavyTestTimeout,
  scalingTestOptions,
} from "@isagentready/test-support/scaling";

/** A plain backtracking matcher over characters, for inputs without escapes. */
const reference = (pattern: string, path: string): number | undefined => {
  if (pattern === "") {
    return undefined;
  }
  const anchored = Str.endsWith(pattern, "$");
  const body = anchored ? Str.slice(pattern, 0, -1) : pattern;
  const matches = (p: number, t: number): boolean => {
    if (p === body.length) {
      return !anchored || t === path.length;
    }
    if (body[p] === "*") {
      return matches(p + 1, t) || (t < path.length && matches(p, t + 1));
    }
    return t < path.length && body[p] === path[t] && matches(p + 1, t + 1);
  };
  return matches(0, 0) ? Str.replaceAll(body, "*", "").length : undefined;
};

/** A seeded generator, so a failure repeats. */
const random = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
};

const word = (next: () => number, alphabet: string, max: number): string =>
  Arr.join(
    Arr.makeBy(
      Math.floor(next() * max),
      () => alphabet[Math.floor(next() * alphabet.length)] ?? "",
    ),
    "",
  );

describe("robotPathMatch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("agrees with a backtracking matcher on generated patterns and paths", () => {
    const next = random(7);
    for (let index = 0; index < 4000; index += 1) {
      const pattern = `/${word(next, "ab*", 7)}${next() < 0.3 ? "$" : ""}`;
      const path = `/${word(next, "ab", 9)}`;
      expect([pattern, path, robotPathMatch(pattern, path)]).toEqual([
        pattern,
        path,
        reference(pattern, path),
      ]);
    }
  });

  it("handles anchors, percent-encoding, and UTF-8 rules without TextEncoder on plain ASCII rules", () => {
    expect(robotPathMatch("$", "")).toBe(0);
    expect(robotPathMatch("$", "/")).toBeUndefined();
    expect(robotPathMatch("/~user", "/%7euser/page")).toBe(6);
    expect(robotPathMatch("/café", "/caf%C3%A9/menu")).toBe(6);
    expect(robotPathMatch("/a%2fb", "/a%2Fb/c")).toBe(4);
    expect(robotPathMatch("/a%", "/a%25")).toBe(3);

    const asciiRules = Arr.makeBy(50, (index) => ["disallow", `/section-${index}/`] as const);
    const encodeSpy = vi.spyOn(TextEncoder.prototype, "encode");
    expect(
      effectiveRobotRule([...asciiRules, ["disallow", "/section-42/item$"]], "/section-42/item"),
    ).toEqual(["disallow", "/section-42/item$"]);
    expect(encodeSpy.mock.calls.length).toBe(0);

    // Non-ASCII path is normalized once across all matching rules, not once per rule.
    const utf8Rules = Arr.makeBy(20, (index) => ["disallow", `/other-${index}/`] as const);
    expect(effectiveRobotRule([...utf8Rules, ["disallow", "/caf%C3%A9/"]], "/café/menu")).toEqual([
      "disallow",
      "/caf%C3%A9/",
    ]);
    // At most one encode for the non-ASCII path (rules without non-ASCII or % skip TextEncoder).
    expect(encodeSpy.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it(
    "matches a hostile pattern at the size limit in linear memory",
    () => {
      const pattern = `/${Str.repeat("*a", 1000)}*b`;
      const path = `/${Str.repeat("a", 2040)}`;
      // An absolute cap: pattern and path are at the size limit, so this is the
      // largest input. The cap bounds the total work and memory of one match.
      const before = process.memoryUsage().heapUsed;
      const start = cpuNow();
      expect(robotPathMatch(pattern, path)).toBeUndefined();
      expect(cpuNow() - start).toBeLessThan(1000);
      expect(process.memoryUsage().heapUsed - before).toBeLessThan(32_000_000);
    },
    heavyTestTimeout,
  );
});

describe("parseRobotsBlocks", () => {
  it("parses repeated groups of one agent", () => {
    expect(parseRobotsBlocks(Str.repeat("User-agent:a\nAllow:/\n", 2)).get("a")).toEqual([
      ["allow", "/"],
      ["allow", "/"],
    ]);
  });

  it("parses many groups of one agent in linear time", scalingTestOptions, () => {
    const body = (bytes: number): string =>
      Str.repeat("User-agent:a\nAllow:/\n", Math.floor(bytes / 21));
    expectLinearTime(32 * 1024, body, parseRobotsBlocks);
  });
});
