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
import { effectiveRobotRule } from "../../src/helpers.ts";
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

const observedOf = (result: Parameters<typeof checkpoint>[0]): Record<string, unknown> => {
  const observed: unknown = checkpoint(result, "1.2").observed;
  return typeof observed === "object" && observed !== null && !Arr.isArray(observed)
    ? { ...observed }
    : {};
};

describe("1.2 records the robots.txt policy", () => {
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
      expect(crawlers.details).toContain("the homepage or a page that it links");
      // RFC 9309: the longest match wins, so `Allow: /` does not lift `Disallow: /wp-admin/`.
      expect(crawlers.recommendation).not.toContain("Allow: /");
    }),
  );

  const agents = [
    "ChatGPT-User",
    "Amazonbot",
    "Claude-User",
    "PerplexityBot",
    "Claude-SearchBot",
    "OAI-SearchBot",
    "*",
    "Perplexity-User",
  ];

  it.effect("does not call path-restricted crawlers blocked in a mixed policy", () =>
    Effect.gen(function* () {
      const body = Arr.join(
        [
          "User-agent: Amazonbot\nDisallow: /",
          "User-agent: ChatGPT-User\nDisallow: /wp-admin/",
          "User-agent: *\nDisallow: /private/\nAllow: /",
        ],
        "\n\n",
      );
      const [next] = yield* both(
        page('<a href="/wp-admin/login">Log in</a><a href="/about">About</a>'),
        robotsOnly(robots(body)),
      );
      const crawlers = checkpoint(next, "1.2");
      expect(crawlers).toMatchObject({
        status: "fail",
        reason_code: "ai_crawlers_some_disallowed",
      });
      // The rule for "*" covers no linked page, so those crawlers have full access.
      expect(crawlers.observed).toMatchObject({
        disallowed: ["Amazonbot"],
        restricted: ["ChatGPT-User"],
        allowed: Arr.filter(agents, (agent) => agent !== "Amazonbot" && agent !== "ChatGPT-User"),
      });
      expect(crawlers.details).not.toContain("Effective access");
      expect(crawlers.details_bindings).toMatchObject({
        disallowed: "Amazonbot",
        restricted: "ChatGPT-User",
        restricted_count: "1",
      });
    }),
  );

  it.effect("leaves out the full access list when no crawler has full access", () =>
    Effect.gen(function* () {
      const body = "User-agent: Amazonbot\nDisallow: /\n\nUser-agent: *\nDisallow: /wp-admin/";
      const [next] = yield* both(
        page('<a href="/wp-admin/login">Log in</a>'),
        robotsOnly(robots(body)),
      );
      const crawlers = checkpoint(next, "1.2");
      expect(crawlers.details).not.toContain("Full access");
      expect(crawlers.details_bindings).not.toHaveProperty("allowed");
    }),
  );

  it.effect("does not say that a rule blocks a crawler that a limit decides", () =>
    Effect.gen(function* () {
      const many = Arr.makeBy(5_001, (index) => `Disallow: /unrelated-${index}`);
      const body = Arr.join(
        ["User-agent: ChatGPT-User\nDisallow: /news", Arr.join(["User-agent: *", ...many], "\n")],
        "\n\n",
      );
      const [next] = yield* both(page('<a href="/news/today">News</a>'), robotsOnly(robots(body)));
      const crawlers = checkpoint(next, "1.2");
      expect(crawlers.status).toBe("partial");
      expect(crawlers.details_bindings).toMatchObject({
        restricted_count: "1",
        restricted: "ChatGPT-User",
        example_path: "/news/today",
        limited_count: "7",
      });
      expect(crawlers.details).toContain("without a confirmed blocked page");
    }),
  );

  it.effect("lists confirmed and unconfirmed crawlers apart in a mixed policy", () =>
    Effect.gen(function* () {
      const many = Arr.makeBy(5_001, (index) => `Disallow: /unrelated-${index}`);
      const body = Arr.join(
        [
          "User-agent: Amazonbot\nDisallow: /",
          "User-agent: ChatGPT-User\nDisallow: /news",
          Arr.join(["User-agent: *", ...many], "\n"),
        ],
        "\n\n",
      );
      const [next] = yield* both(page('<a href="/news/today">News</a>'), robotsOnly(robots(body)));
      const crawlers = checkpoint(next, "1.2");
      expect(crawlers.status).toBe("fail");
      expect(crawlers.details_bindings).toMatchObject({
        restricted_count: "1",
        restricted: "ChatGPT-User",
        limited_count: "6",
      });
      expect(crawlers.details_bindings).not.toHaveProperty("allowed");
    }),
  );

  it.effect("agrees with the full matcher over all rules for each path", () =>
    Effect.gen(function* () {
      const paths = [
        "/news/a",
        "/news/%61",
        "/%6Eews/a",
        "/%6eews",
        "/a%2Fb",
        "/a/b",
        "/caf%C3%A9/menu",
        "/caf%c3%a9",
        "/50%",
        "/50%25",
        "/x%zz",
        "/%7Euser/x",
        "/a%20b",
        "/p?q=%61",
      ];
      const patterns = [
        "/news/",
        "/news/a",
        "/%6Eews",
        "/a/",
        "/a%2F",
        "/a%2fb$",
        "/caf\u00e9",
        "/caf%C3%A9/",
        "/50%",
        "/x%",
        "/~user",
        "/*b",
        "/a b",
        "/p?q=a",
      ];
      for (const path of paths) {
        for (const pattern of patterns) {
          const body = `User-agent: *\nDisallow: ${pattern}`;
          const [next] = yield* both(page(`<a href="${path}">A</a>`), robotsOnly(robots(body)));
          const [directive] = effectiveRobotRule([["disallow", pattern]], path);
          expect([path, pattern, checkpoint(next, "1.2").status]).toEqual([
            path,
            pattern,
            directive === "disallow" ? "partial" : "pass",
          ]);
        }
      }
    }),
  );

  it.effect("does not spend the work budget on unrelated rules for encoded paths", () =>
    Effect.gen(function* () {
      const rules = Arr.makeBy(120, (index) => `Disallow: /private-${index}/`);
      const links = Arr.makeBy(
        200,
        (index) => `<a href="/%70roducts/winter-collection/item-${index}">Item</a>`,
      );
      const body = Arr.join(["User-agent: *", ...rules], "\n");
      const [next] = yield* both(page(Arr.join(links, "")), robotsOnly(robots(body)));
      expect(checkpoint(next, "1.2").status).toBe("pass");
    }),
  );

  it.effect("selects each rule that can match a path with percent-encoded characters", () =>
    Effect.gen(function* () {
      const allowed = "User-agent: *\nDisallow: /news/\nAllow: /news/a";
      const [open] = yield* both(page('<a href="/news/%61">A</a>'), robotsOnly(robots(allowed)));
      expect(checkpoint(open, "1.2").status).toBe("pass");
      const blocked = "User-agent: *\nDisallow: /news";
      const [closed] = yield* both(page('<a href="/%6Eews">A</a>'), robotsOnly(robots(blocked)));
      expect(checkpoint(closed, "1.2").status).toBe("partial");
      expect(observedOf(closed)["covered_paths"]).toEqual([
        { path: "/%6Eews", rule: "disallow /news", agents: agents },
      ]);
      const unicode = "User-agent: *\nDisallow: /caf\u00e9";
      const [accent] = yield* both(
        page('<a href="/caf%C3%A9/menu">Menu</a>'),
        robotsOnly(robots(unicode)),
      );
      expect(observedOf(accent)["covered_paths"]).toEqual([
        { path: "/caf%C3%A9/menu", rule: "disallow /caf\u00e9", agents: agents },
      ]);
    }),
  );

  it.effect("keeps two covered paths apart when they share their first 64 characters", () =>
    Effect.gen(function* () {
      const start = `/${Str.repeat(70)("a")}`;
      const body = `User-agent: ChatGPT-User\nDisallow: ${start}1\n\nUser-agent: Claude-User\nDisallow: ${start}2`;
      const [next] = yield* both(
        page(`<a href="${start}1">a</a><a href="${start}2">b</a>`),
        robotsOnly(robots(body)),
      );
      const covered = observedOf(next)["covered_paths"];
      expect(Arr.isArray(covered) ? covered.length : 0).toBe(2);
    }),
  );

  it.effect("keeps every policy group inside the size limit of the checkpoint", () =>
    Effect.gen(function* () {
      const wide = Str.repeat(63)("\u20ac");
      const body = Arr.join(
        Arr.map(agents, (agent, group) =>
          Arr.join(
            [
              `User-agent: ${agent}`,
              `Disallow: /m${group}${Str.repeat(61)("a")}`,
              ...Arr.makeBy(19, (index) => `Disallow: /${Str.slice(0, 62)(`${index}${wide}`)}`),
            ],
            "\n",
          ),
        ),
        "\n\n",
      );
      const links = Arr.join(
        Arr.map(agents, (_, group) => `<a href="/m${group}${Str.repeat(61)("a")}/x">x</a>`),
        "",
      );
      const [next] = yield* both(page(links), robotsOnly(robots(body)));
      const crawlers = checkpoint(next, "1.2");
      // The bindings take from the same budget before `observed`.
      const limited = limitCheckpoint({
        details_bindings: crawlers.details_bindings ?? null,
        recommendation_bindings: crawlers.recommendation_bindings ?? null,
        observed: crawlers.observed ?? null,
      });
      const after: unknown =
        typeof limited.observed === "object" && limited.observed !== null
          ? Reflect.get(limited.observed, "policy_groups")
          : undefined;
      expect(after).toEqual(observedOf(next)["policy_groups"]);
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

describe("1.5 of the parsed page", () => {
  it.effect.each(["site", "page"] as const)("applies to the target %s", (target) =>
    Effect.gen(function* () {
      const html = "<!doctype html><html><head><meta name=robots content=noindex></head></html>";
      const [next, old] = yield* both(html, {}, { target });
      expect(checkpoint(next, "1.5").status).toBe("fail");
      expect(checkpoint(old, "1.5").status).toBe("pass");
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
