/**
 * The advice of a discovery checkpoint must agree with its rule: each user
 * agent that the 1.2 fix names must count in 1.2, the verify text must name
 * each user agent that counts, and the llms.txt example
 * must follow the llms.txt format (one H1 that names the site).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import crawlerDirectives from "../../../../priv/methodology/checkpoints/ia.ai-crawler-directives.json" with { type: "json" };
import { aiUserAgents } from "../../src/checkers/discovery/robots.ts";
import { checkpoint, robots, robotsOnly, runCheck } from "./discovery-support.ts";

const userAgentsIn = (text: string): ReadonlyArray<string> =>
  Arr.flatMap(Str.split(text, "\n"), (line) => {
    const match = /^User-agent:\s*(\S+)/i.exec(line);
    return match?.[1] === undefined ? [] : [match[1]];
  });

const blockOnly = (agent: string): string =>
  `User-agent: *\nAllow: /\n\nUser-agent: ${agent}\nDisallow: /\n`;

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
      const statuses: Array<readonly [string, string]> = [];
      for (const agent of named) {
        statuses.push([agent, yield* crawlerStatus(blockOnly(agent))]);
      }
      expect(statuses).toEqual(Arr.map(named, (agent) => [agent, "fail"] as const));
    }),
  );

  it.effect("names in its verify text each user agent whose block fails the checkpoint", () =>
    Effect.gen(function* () {
      const counted: Array<string> = [];
      for (const agent of [...aiUserAgents, "Perplexity-User"]) {
        if ((yield* crawlerStatus(blockOnly(agent))) === "fail") {
          counted.push(agent);
        }
      }
      expect(counted.length).toBeGreaterThan(0);
      expect(
        Arr.filter(counted, (agent) => !Str.includes(crawlerDirectives.verify.expect, agent)),
      ).toEqual([]);
    }),
  );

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
