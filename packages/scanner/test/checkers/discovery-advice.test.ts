/**
 * The advice of a discovery checkpoint must agree with its rule: each user
 * agent that the 1.2 fix names must count in 1.2, and the llms.txt example
 * must follow the llms.txt format (one H1 that names the site).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import crawlerDirectives from "../../../../priv/methodology/checkpoints/ia.ai-crawler-directives.json" with { type: "json" };
import { checkpoint, robots, robotsOnly, runCheck } from "./discovery-support.ts";

const userAgentsIn = (text: string): ReadonlyArray<string> =>
  Arr.flatMap(Str.split(text, "\n"), (line) => {
    const match = /^User-agent:\s*(\S+)/i.exec(line);
    return match?.[1] === undefined ? [] : [match[1]];
  });

const crawlerStatus = (body: string): Effect.Effect<string> =>
  Effect.map(
    runCheck("https://example.com", "", {}, robotsOnly(robots(body))),
    (result) => checkpoint(result, "1.2").status,
  );

describe("1.2 advice", () => {
  const example = Arr.join(
    Arr.map(crawlerDirectives.fix.steps, (step) => step.code_example ?? ""),
    "\n",
  );
  const named = userAgentsIn(example);

  it("names user agents in its fix example", () => {
    expect(named.length).toBeGreaterThan(0);
  });

  it.effect("names only user agents whose block fails the checkpoint", () =>
    Effect.gen(function* () {
      const ignored: Array<string> = [];
      for (const agent of named) {
        const status = yield* crawlerStatus(
          `User-agent: *\nAllow: /\n\nUser-agent: ${agent}\nDisallow: /\n`,
        );
        if (status === "pass") {
          ignored.push(agent);
        }
      }
      expect(ignored).toEqual([]);
    }),
  );

  it("names the same user agents in its verify text", () => {
    expect(
      Arr.filter(named, (agent) => Str.includes(crawlerDirectives.verify.expect, agent)),
    ).toEqual(named);
  });

  it.effect("keeps a training opt-out for GPTBot or ClaudeBot a pass, as step 1 says", () =>
    Effect.gen(function* () {
      expect(crawlerDirectives.fix.steps[0]?.action).toContain("GPTBot or ClaudeBot");
      const status = yield* crawlerStatus(
        "User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nDisallow: /\n\nUser-agent: ClaudeBot\nDisallow: /\n",
      );
      expect(status).toBe("pass");
    }),
  );
});

describe("1.4 advice", () => {
  it.effect("gives an llms.txt example with one H1 that names the site", () =>
    Effect.gen(function* () {
      const result = yield* runCheck("https://example.com", "", {}, robotsOnly(robots()));
      const example = checkpoint(result, "1.4").code_example ?? "";
      const lines = Str.split(example, "\n");
      expect(lines[0]).toBe("# example.com");
      expect(Arr.filter(lines, (line) => Str.startsWith(line, "# "))).toEqual(["# example.com"]);
    }),
  );
});
