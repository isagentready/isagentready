/**
 * robots.txt under methodology `2027-01`: the lines, the groups and the
 * longest rule of RFC 9309 and of the robots.txt specification of Google. The
 * older versions keep their reading.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import {
  effectiveDisallowTest,
  effectiveRobotAccess,
  parseRobotsBlocks,
  type RobotRule,
  robotPathMatch,
} from "../../src/helpers.ts";
import { checkContentUsage } from "../../src/checkers/discovery/content-usage.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { checkpoint, robots, robotsOnly, runCheck } from "./discovery-support.ts";

const site = "https://example.com";
const html = `<!DOCTYPE html><html lang="en"><head><title>Home</title></head><body><main><h1>Home</h1><a href="/page.htm">Page</a></main></body></html>`;
const lines = (...parts: ReadonlyArray<string>): string => Arr.join(parts, "\n");

/** 1.1 and 1.2 of a robots.txt under the current rules and under the older rules. */
const both = (body: string) =>
  Effect.gen(function* () {
    const next = yield* runCheck(site, html, {}, robotsOnly(robots(body)), {
      rules: checkerRules202701,
    });
    const old = yield* runCheck(site, html, {}, robotsOnly(robots(body)));
    const pick = (result: typeof next) =>
      Arr.map(["1.1", "1.2"], (id) => checkpoint(result, id).status);
    return { next: pick(next), old: pick(old) };
  });

describe("the groups of robots.txt", () => {
  it.effect.each(["MJ12bot", "360Spider", "Sogou web spider/4.0"])(
    "keeps the rules of the crawler %s out of the group before it",
    (agent) =>
      Effect.gen(function* () {
        const body = lines(
          "User-agent: *",
          "Disallow: /private",
          "",
          `User-agent: ${agent}`,
          "Disallow: /",
        );
        const { next, old } = yield* both(body);
        expect(next).toEqual(["pass", "pass"]);
        expect(old).toEqual(["pass", "fail"]);
      }),
  );

  it.effect("accepts a file with only a group for a name with digits", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both(lines("User-agent: MJ12bot", "Disallow: /"));
      expect(next).toEqual(["pass", "pass"]);
      expect(old[0]).toBe("fail");
    }),
  );

  it("reads the product token before a version", () => {
    const body = lines("User-agent: GPTBot/1.0", "User-agent: * # all", "Disallow: /a");
    const blocks = parseRobotsBlocks(body, "rfc9309");
    expect([...blocks.keys()]).toEqual(["GPTBot", "*"]);
    expect(blocks.get("GPTBot")).toEqual([["disallow", "/a"]]);
    expect([...parseRobotsBlocks(body).keys()]).toEqual(["*"]);
  });

  it("reads no agent from an empty user-agent line", () => {
    expect(parseRobotsBlocks("User-agent:\nDisallow: /", "rfc9309").size).toBe(0);
    const body = lines("User-agent: *", "Disallow: /a", "User-agent:", "Disallow: /");
    expect([...parseRobotsBlocks(body, "rfc9309")]).toEqual([["*", [["disallow", "/a"]]]]);
  });

  it.effect("ends a line at a CR", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both("# policy\rUser-agent: *\rDisallow: /\r");
      expect(next).toEqual(["pass", "fail"]);
      expect(old).not.toEqual(next);
    }),
  );

  it.effect("ignores a byte order mark before the first line", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both(lines("\uFEFFUser-agent: *", "Disallow: /"));
      expect(next).toEqual(["pass", "fail"]);
      expect(old).toEqual(["fail", "pass"]);
    }),
  );

  it("gives a Content-Usage line to its own group", () => {
    const body = lines(
      "User-agent: *",
      "Allow: /",
      "",
      "User-agent: MJ12bot",
      "Content-Usage: train-ai=n",
    );
    expect(checkContentUsage(`${site}/`, {}, body).status).toBe("pass");
    expect(checkContentUsage(`${site}/`, {}, body, "site", "rfc9309").status).not.toBe("pass");
  });
});

describe("the rule that decides", () => {
  // The first five rows are the examples of the specification of Google.
  it.each<readonly [string, string, string, string]>([
    ["/p", "/", "/page", "allow"],
    ["/folder", "/folder", "/folder/page", "allow"],
    ["/page", "/*.htm", "/page.htm", "disallow"],
    ["/page", "/*.ph", "/page.php5", "allow"],
    ["/$", "/", "/", "allow"],
    ["/", "/*", "/a", "disallow"],
    ["/a", "/a$", "/a", "disallow"],
    ["/caf%C3%A9", "/*caf*", "/caf%C3%A9", "allow"],
  ])("allow %s and disallow %s give %s the access %s", (allow, disallow, path, access) => {
    const rules: ReadonlyArray<RobotRule> = [
      ["allow", allow],
      ["disallow", disallow],
    ];
    expect(effectiveRobotAccess(rules, path, "rfc9309")).toBe(access);
  });

  it("counts each character of the pattern", () => {
    expect(robotPathMatch("/*.htm", "/page.htm", "rfc9309")).toBe(6);
    expect(robotPathMatch("/a$", "/a", "rfc9309")).toBe(3);
    expect(robotPathMatch("/**b$", "/ab", "rfc9309")).toBe(5);
    expect(robotPathMatch("/é", "/%C3%A9", "rfc9309")).toBe(7);
    expect(robotPathMatch("/*.htm", "/page.htm")).toBe(5);
  });

  it("does not let a shorter allow rule cancel a longer disallow rule", () => {
    const rules: ReadonlyArray<RobotRule> = [["allow", "/shop"]];
    expect(effectiveDisallowTest(rules, "rfc9309")("/shop*")).toBe(true);
    expect(effectiveDisallowTest(rules, "rfc9309")("/shop")).toBe(false);
    expect(effectiveDisallowTest(rules, "rfc9309")("/shop$")).toBe(true);
    expect(effectiveDisallowTest(rules)("/shop*")).toBe(false);
  });

  it.effect("fails 1.2 when the longest rule blocks every path", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both(lines("User-agent: *", "Allow: /", "Disallow: /*"));
      expect(next).toEqual(["pass", "fail"]);
      expect(old).toEqual(["pass", "pass"]);
    }),
  );

  it.effect("gives partial when the longest rule blocks a linked page", () =>
    Effect.gen(function* () {
      const { next } = yield* both(lines("User-agent: *", "Allow: /page", "Disallow: /*.htm"));
      expect(next).toEqual(["pass", "partial"]);
    }),
  );
});
