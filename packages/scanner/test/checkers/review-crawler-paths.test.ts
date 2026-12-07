/**
 * Review of the 1.2 path rule of methodology `2027-01`: the limits of the
 * rule must not take points from a site whose restrictions cover no linked
 * page, and a hostile robots.txt must not make the check slow.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { checkpoint, robots, robotsOnly, runCheck } from "./discovery-support.ts";

const page = (links: number): string =>
  `<!DOCTYPE html><html lang="en"><head><title>Home</title></head><body><main><h1>Home</h1>${Arr.join(
    Arr.makeBy(links, (index) => `<a href="/products/item-${index}">Item ${index}</a>`),
    "",
  )}</main></body></html>`;

const policy = (rules: number): string =>
  `User-agent: *\nAllow: /\n${Arr.join(
    Arr.makeBy(rules, (index) => `Disallow: /private-${index}/`),
    "\n",
  )}`;

const status = (rules: number, links: number) =>
  Effect.map(
    runCheck("https://example.com", page(links), {}, robotsOnly(robots(policy(rules))), {
      rules: checkerRules202701,
    }),
    (result) => checkpoint(result, "1.2").status,
  );

describe("review: the work budget of the 1.2 path rule", () => {
  it.effect("passes a small site whose restrictions cover no linked page", () =>
    Effect.gen(function* () {
      expect(yield* status(20, 50)).toBe("pass");
    }),
  );

  it.effect("gives the same result to a larger site with the same kind of restrictions", () =>
    Effect.gen(function* () {
      // 120 private paths and 200 links: no rule covers a linked page.
      expect(yield* status(120, 200)).toBe("pass");
    }),
  );
});

/** Rules under the rule limit whose literal start matches every path. */
const wildcardPolicy = (rules: number): string =>
  `User-agent: *\nAllow: /\n${Arr.join(
    Arr.makeBy(rules, (index) => `Disallow: /*a*b*c*d*${index}*z$`),
    "\n",
  )}`;

describe("review: the cost of the 1.2 path rule on a hostile robots.txt", () => {
  it.live("stays fast and conservative when every rule reaches the full matcher", () =>
    Effect.gen(function* () {
      const started = yield* Clock.currentTimeMillis;
      const result = yield* runCheck(
        "https://example.com",
        page(200),
        {},
        robotsOnly(robots(wildcardPolicy(4_999))),
        { rules: checkerRules202701 },
      );
      const elapsed = (yield* Clock.currentTimeMillis) - started;
      // Past the work budget the rule keeps the conservative result.
      expect(checkpoint(result, "1.2").status).toBe("partial");
      // About 0.5 s on a loaded machine; the old rule took 27 s.
      expect(elapsed).toBeLessThan(5_000);
    }),
  );

  it.effect("keeps the full match for a large site with common wildcard rules", () =>
    Effect.gen(function* () {
      // 60 query and file type rules: none covers a linked page, all reach the matcher.
      const common = `User-agent: *\n${Arr.join(
        Arr.makeBy(60, (index) => `Disallow: /*?filter-${index}=\nDisallow: /*.pdf${index}$`),
        "\n",
      )}`;
      const result = yield* runCheck(
        "https://example.com",
        page(200),
        {},
        robotsOnly(robots(common)),
        { rules: checkerRules202701 },
      );
      expect(checkpoint(result, "1.2").status).toBe("pass");
    }),
  );
});
