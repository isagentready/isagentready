/**
 * The discovery rules of methodology `2027-01`. Each case runs the checker
 * under the rules of `2027-01` and under the rules of `2026-10-30`, so it
 * fails on the old rule and shows that the old version keeps its result.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { elixirCheckerRules, probeTimeoutCheckpoint } from "../../src/checker-rules.ts";
import { linkedPaths } from "../../src/checkers/discovery/linked-paths.ts";
import { policyRuleBudget } from "../../src/checkers/discovery/robots.ts";
import { limitCheckpoint } from "../../src/site-values.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { checkpoint, robots, robotsOnly, runCheck, text } from "./discovery-support.ts";

const url = "https://example.com";
const page = (links: string): string =>
  `<!DOCTYPE html><html lang="en"><head><title>Home</title></head><body><main><h1>Home</h1>${links}</main></body></html>`;
const elixir = elixirCheckerRules("2026-10-30");

const both = (
  html: string,
  responses: Parameters<typeof runCheck>[3],
  options: Parameters<typeof runCheck>[4] = {},
) =>
  Effect.all([
    runCheck(url, html, {}, responses, { ...options, rules: checkerRules202701 }),
    runCheck(url, html, {}, responses, { ...options, rules: elixir }),
  ]);

describe("1.1 under RFC 9309", () => {
  it.effect("passes a 4xx robots.txt (old rule: skip)", () =>
    Effect.gen(function* () {
      const [next, old] = yield* both(page(""), robotsOnly(text("", "text/html", 404)));
      expect(checkpoint(next, "1.1").status).toBe("pass");
      expect(checkpoint(old, "1.1").status).toBe("skip");
    }),
  );

  it.effect("fails a 5xx robots.txt (old rule: partial)", () =>
    Effect.gen(function* () {
      const [next, old] = yield* both(page(""), robotsOnly(text("", "text/plain", 503)));
      expect(checkpoint(next, "1.1")).toMatchObject({
        status: "fail",
        reason_code: "robots_txt_server_error",
      });
      expect(checkpoint(old, "1.1").status).toBe("partial");
    }),
  );

  it.effect("gives partial for valid groups with a wrong media type (old rule: fail)", () =>
    Effect.gen(function* () {
      const [next, old] = yield* both(
        page(""),
        robotsOnly(text("User-agent: *\nAllow: /", "application/octet-stream")),
      );
      expect(checkpoint(next, "1.1")).toMatchObject({
        status: "partial",
        reason_code: "robots_txt_wrong_content_type",
      });
      expect(checkpoint(old, "1.1").status).toBe("fail");
    }),
  );

  it.effect("fails a challenge page on /robots.txt as no policy", () =>
    Effect.gen(function* () {
      const [next] = yield* both(
        page(""),
        robotsOnly(text("<!DOCTYPE html><html><body>Just a moment...</body></html>", "text/html")),
      );
      expect(checkpoint(next, "1.1")).toMatchObject({
        status: "fail",
        reason_code: "robots_txt_not_a_policy",
      });
    }),
  );
});

describe("1.2 records the robots.txt policy", () => {
  const observedOf = (result: Parameters<typeof checkpoint>[0]): Record<string, unknown> => {
    const observed: unknown = checkpoint(result, "1.2").observed;
    return typeof observed === "object" && observed !== null && !Arr.isArray(observed)
      ? { ...observed }
      : {};
  };

  it.effect("lists each group with its agents and rules (old rule: no groups)", () =>
    Effect.gen(function* () {
      const [next, old] = yield* both(
        page(""),
        robotsOnly(
          text(
            "User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: *\nDisallow: /private/\nAllow: /",
            "text/plain",
          ),
        ),
      );
      const groups = observedOf(next)["policy_groups"];
      expect(Arr.isArray(groups)).toBe(true);
      expect(groups).toContainEqual({
        user_agent: "OAI-SearchBot",
        agents: ["OAI-SearchBot"],
        rules: ["disallow /"],
        rule_count: 1,
      });
      expect(groups).toContainEqual(
        expect.objectContaining({
          user_agent: "*",
          rules: ["disallow /private/", "allow /"],
          rule_count: 2,
        }),
      );
      expect(observedOf(old)["policy_groups"]).toBeUndefined();
    }),
  );

  it.effect("bounds the rules of a group", () =>
    Effect.gen(function* () {
      const rules = Arr.join(
        Arr.makeBy(60, (index) => `Disallow: /p${index}/`),
        "\n",
      );
      const [next] = yield* both(
        page(""),
        robotsOnly(text(`User-agent: *\n${rules}`, "text/plain")),
      );
      const groups = observedOf(next)["policy_groups"];
      const star = Arr.isArray(groups) ? groups[0] : undefined;
      expect(star).toMatchObject({ user_agent: "*", rule_count: 60 });
      expect(
        typeof star === "object" && star !== null ? Reflect.get(star, "rules") : [],
      ).toHaveLength(20);
    }),
  );
  it.effect("keeps every group inside the size limit of one checkpoint", () =>
    Effect.gen(function* () {
      const agents = [
        "ChatGPT-User",
        "OAI-SearchBot",
        "Claude-User",
        "Claude-SearchBot",
        "PerplexityBot",
        "Perplexity-User",
        "Amazonbot",
        "*",
      ];
      const long = `/${Str.repeat(63)("a")}`;
      const body = Arr.join(
        Arr.map(agents, (agent, group) =>
          Arr.join(
            [
              `User-agent: ${agent}`,
              ...Arr.makeBy(20, (index) => `Disallow: ${Str.slice(0, 60)(long)}${group}${index}`),
              `Disallow: ${long}/too-long`,
            ],
            "\n",
          ),
        ),
        "\n\n",
      );
      const [next] = yield* both(page(""), robotsOnly(text(body, "text/plain")));
      const crawlers = checkpoint(next, "1.2");
      const limited = limitCheckpoint({ observed: crawlers.observed ?? null });
      const before = observedOf(next)["policy_groups"];
      const after: unknown =
        typeof limited.observed === "object" && limited.observed !== null
          ? Reflect.get(limited.observed, "policy_groups")
          : undefined;
      expect(after).toEqual(before);
      const groups: ReadonlyArray<unknown> = Arr.isArray(before) ? before : [];
      const fieldOf = (group: unknown, key: string): unknown =>
        typeof group === "object" && group !== null ? Reflect.get(group, key) : undefined;
      expect(Arr.map(groups, (group) => fieldOf(group, "user_agent"))).toContain("*");
      const shown = Arr.reduce(groups, 0, (total, group) => {
        const rules = fieldOf(group, "rules");
        return total + (Arr.isArray(rules) ? rules.length : 0);
      });
      expect(shown).toBe(policyRuleBudget);
      expect(Arr.every(groups, (group) => fieldOf(group, "rule_count") === 21)).toBe(true);
    }),
  );
});

describe("1.2 with linked paths", () => {
  const restricted = "User-agent: *\nDisallow: /wp-admin/\nAllow: /";

  it.effect(
    "passes a restriction of a path that the homepage does not link (old rule: partial)",
    () =>
      Effect.gen(function* () {
        const [next, old] = yield* both(
          page('<a href="/about">About</a>'),
          robotsOnly(robots(restricted)),
        );
        expect(checkpoint(next, "1.2").status).toBe("pass");
        expect(checkpoint(old, "1.2")).toMatchObject({
          status: "partial",
          reason_code: "ai_crawlers_path_restricted",
        });
      }),
  );

  it.effect("keeps partial when the restriction covers a linked page", () =>
    Effect.gen(function* () {
      const [next] = yield* both(
        page('<a href="/wp-admin/login">Log in</a>'),
        robotsOnly(robots(restricted)),
      );
      expect(checkpoint(next, "1.2")).toMatchObject({
        status: "partial",
        reason_code: "ai_crawlers_path_restricted",
      });
    }),
  );

  it.effect("names a linked page that the restriction covers, with advice that fits", () =>
    Effect.gen(function* () {
      const [next] = yield* both(
        page('<a href="/about">About</a><a href="/wp-admin/login">Log in</a>'),
        robotsOnly(robots(restricted)),
      );
      const crawlers = checkpoint(next, "1.2");
      expect(crawlers.observed).toMatchObject({
        covered_paths: [{ path: "/wp-admin/login", rule: "disallow /wp-admin/" }],
      });
      expect(crawlers.details_bindings).toMatchObject({ example_path: "/wp-admin/login" });
      // RFC 9309: the longest match wins, so `Allow: /` does not lift `Disallow: /wp-admin/`.
      expect(crawlers.recommendation).not.toContain("Allow: /");
    }),
  );

  it.effect("does not call path-restricted crawlers blocked in a mixed policy", () =>
    Effect.gen(function* () {
      const body =
        "User-agent: Amazonbot\nDisallow: /\n\nUser-agent: *\nDisallow: /wp-admin/\nAllow: /";
      const [next] = yield* both(
        page('<a href="/wp-admin/login">Log in</a>'),
        robotsOnly(robots(body)),
      );
      const crawlers = checkpoint(next, "1.2");
      expect(crawlers).toMatchObject({
        status: "fail",
        reason_code: "ai_crawlers_some_disallowed",
      });
      expect(crawlers.details).not.toContain("Effective access");
      expect(crawlers.details_bindings).toMatchObject({ disallowed: "Amazonbot" });
    }),
  );

  it("reads the homepage and its same-origin links only", () => {
    expect(
      linkedPaths(
        '<a href="/a?x=1#top">a</a><a href="https://other.example/b">b</a><a href="c">c</a><a>d</a>',
        "https://example.com/start/",
      ),
    ).toEqual(["/start/", "/a?x=1", "/start/c"]);
  });

  it("stays bounded on a page with many links", () => {
    const html = Arr.join(
      Arr.makeBy(5_000, (index) => `<a href="/p${index}">x</a>`),
      "",
    );
    expect(linkedPaths(html, "https://example.com/").length).toBeLessThanOrEqual(201);
  });
});

describe("1.8 as the gate", () => {
  it.effect("fails a page that the scanner did not receive (old rule: pass)", () =>
    Effect.gen(function* () {
      const [next, old] = yield* both("", robotsOnly(robots()), { pageStatus: 0 });
      expect(checkpoint(next, "1.8")).toMatchObject({
        status: "fail",
        reason_code: "page_unreachable",
      });
      expect(checkpoint(old, "1.8").status).toBe("pass");
    }),
  );
});

describe("the probe deadline", () => {
  it("gives not measured under 2027-01 and a full fail under 2026-10-30", () => {
    expect(probeTimeoutCheckpoint(checkerRules202701, "1.3", 15)).toMatchObject({
      status: "skip",
      score: 0,
      max_score: 0,
      reason_code: "not_measured_timeout",
    });
    expect(probeTimeoutCheckpoint(elixir, "1.3", 15)).toMatchObject({
      status: "fail",
      max_score: 15,
      reason_code: "check_timed_out",
    });
  });
});
