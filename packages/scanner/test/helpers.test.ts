/** Port of `test/isagentready/scanning/checkers/helpers_test.exs` and the doctests of `Helpers`. */
import * as Rec from "effect/Record";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";
import { reasonCode, timeoutCheckpoint } from "../src/checkpoint.ts";
import { TransportError, UnexpectedStatus } from "../src/fetch-errors.ts";
import { FetcherConfigOverride } from "../src/fetcher.ts";
import {
  effectiveRobotRule,
  extractBaseUrl,
  extractDomain,
  isHtmlDocument,
  parseRobotsBlocks,
  reasonSlug,
  robotGroupForAgent,
  runParallel,
  visibleText,
} from "../src/helpers.ts";
import { repeat } from "./support/text.ts";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";

const blocksOf = (body: string): Record<string, ReadonlyArray<readonly [string, string]>> => {
  const blocks = parseRobotsBlocks(body);
  return Rec.fromEntries(Arr.map([...blocks.keys()], (key) => [key, blocks.get(key) ?? []]));
};

// Product tokens allow only letters, "-" and "_", so encode numbers as letters.
const letterToken = (number: number): string =>
  `Bot${Arr.join(
    Arr.map(Array.from(number.toString(26)), (digit) =>
      String.fromCharCode(Number.parseInt(digit, 26) + 97),
    ),
    "",
  )}`;

const nbsp = String.fromCharCode(0xa0);

describe("Helpers doctests", () => {
  it("extract_domain strips www and keeps subdomains", () => {
    expect(extractDomain("https://www.nike.com/about")).toBe("nike.com");
    expect(extractDomain("https://sub.example.org:8080/path")).toBe("sub.example.org");
  });

  it("html_document? recognizes an HTML body", () => {
    expect(isHtmlDocument("  <!DOCTYPE html><html>")).toBe(true);
    expect(isHtmlDocument("User-agent: *")).toBe(false);
  });

  it("parse_robots_blocks parses one group", () => {
    expect(blocksOf("User-agent: *\nAllow: /")).toEqual({ "*": [["allow", "/"]] });
  });

  it("reason_code keeps a code only for fail and partial", () => {
    expect(reasonCode("fail", "robots_txt_missing")).toBe("robots_txt_missing");
    expect(reasonCode("pass", "robots_txt_missing")).toBeNull();
  });

  it("reason_slug takes the tag of a tuple and the words of a string", () => {
    expect(reasonSlug("ai_catalog", ["unexpected_status", 404])).toBe(
      "ai_catalog_unexpected_status",
    );
    expect(reasonSlug("mcp_live", ":invalid_tool_schema")).toBe("mcp_live_invalid_tool_schema");
  });

  it("reason_slug maps fetch errors to their Elixir term", () => {
    expect(reasonSlug("ai_catalog", new UnexpectedStatus({ status: 404 }))).toBe(
      "ai_catalog_unexpected_status",
    );
    // `%Req.TransportError{}` is a struct, not an atom or a tuple.
    expect(reasonSlug("x", new TransportError({ reason: "timeout" }))).toBe("x_unknown");
    expect(reasonSlug("x", null)).toBe("x_unknown");
  });
});

describe("run_parallel/2", () => {
  it.effect("returns results in order and turns a crash or a timeout into Failed", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        runParallel(
          [Effect.succeed("first"), Effect.die("boom"), Effect.never, Effect.succeed("last")],
          200,
        ),
      );
      yield* TestClock.adjust(200);
      const results = yield* Fiber.join(fiber);
      expect(results).toEqual([
        { _tag: "Ok", value: "first" },
        { _tag: "Failed" },
        { _tag: "Failed" },
        { _tag: "Ok", value: "last" },
      ]);
    }),
  );

  it.effect(
    "gives each probe the context of the caller, as Elixir copies the process dictionary",
    () =>
      Effect.gen(function* () {
        const results = yield* runParallel([Effect.service(FetcherConfigOverride)], 1_000).pipe(
          Effect.provideService(FetcherConfigOverride, { maxRetries: 0 }),
        );
        expect(results).toEqual([{ _tag: "Ok", value: { maxRetries: 0 } }]);
      }),
  );

  it.effect("keeps a typed failure visible as the value of an Effect.result probe", () =>
    Effect.gen(function* () {
      // Elixir: a function that returns {:error, reason} gives {:ok, {:error, reason}}, not :failed.
      const missing = new UnexpectedStatus({ status: 404 });
      const probes: ReadonlyArray<Effect.Effect<Result.Result<number, UnexpectedStatus>>> = [
        Effect.result(Effect.fail(missing)),
        Effect.result(Effect.succeed(1)),
      ];
      const results = yield* runParallel(probes, 1_000);
      expect(results).toEqual([
        { _tag: "Ok", value: Result.fail(missing) },
        { _tag: "Ok", value: Result.succeed(1) },
      ]);
    }),
  );

  it("accepts only probes that cannot fail", () => {
    // A compile-time check: with a typed failure in the probe type, this assignment does not compile.
    type Probe = Parameters<typeof runParallel>[0][number];
    const acceptsFailingProbe: Effect.Effect<number, UnexpectedStatus> extends Probe
      ? true
      : false = false;
    expect(acceptsFailingProbe).toBe(false);
  });

  it.effect("stops the probes when the caller is interrupted", () =>
    Effect.gen(function* () {
      let interrupted = false;
      const probe = Effect.never.pipe(
        Effect.onInterrupt(() => Effect.sync(() => (interrupted = true))),
      );
      const fiber = yield* Effect.forkChild(runParallel([probe], 60_000));
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(fiber);
      expect(interrupted).toBe(true);
    }),
  );

  it.effect("runs every probe at the same time", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        runParallel(
          [Effect.sleep(100).pipe(Effect.as(1)), Effect.sleep(100).pipe(Effect.as(2))],
          150,
        ),
      );
      yield* TestClock.adjust(100);
      expect(yield* Fiber.join(fiber)).toEqual([
        { _tag: "Ok", value: 1 },
        { _tag: "Ok", value: 2 },
      ]);
    }),
  );
});

describe("extract_domain/1", () => {
  it("extracts the domain of a URL", () => {
    expect(extractDomain("https://example.com")).toBe("example.com");
    expect(extractDomain("https://www.example.com")).toBe("example.com");
    expect(extractDomain("https://api.example.com")).toBe("api.example.com");
    expect(extractDomain("https://blog.example.com")).toBe("blog.example.com");
    expect(extractDomain("https://www.shop.example.com")).toBe("shop.example.com");
    expect(extractDomain("https://example.com/path/to/page")).toBe("example.com");
    expect(extractDomain("https://example.com:8080/path")).toBe("example.com");
    expect(extractDomain("https://example.com?q=test")).toBe("example.com");
    expect(extractDomain("http://example.com")).toBe("example.com");
    expect(extractDomain("https://example.org")).toBe("example.org");
    expect(extractDomain("https://example.co.uk")).toBe("example.co.uk");
    expect(extractDomain("https://example.nl")).toBe("example.nl");
  });

  it("returns the fallback for a value without a host", () => {
    expect(extractDomain("not a url")).toBe("example.com");
    expect(extractDomain(null)).toBe("example.com");
    expect(extractDomain(42)).toBe("example.com");
    expect(extractDomain([])).toBe("example.com");
    expect(extractDomain("")).toBe("example.com");
  });
});

describe("extract_base_url/1", () => {
  it("keeps a non-default port and drops a default port", () => {
    expect(extractBaseUrl("https://example.com:8443/a?b")).toBe("https://example.com:8443");
    expect(extractBaseUrl("https://example.com:443/a")).toBe("https://example.com");
    expect(extractBaseUrl("http://example.com:80/")).toBe("http://example.com");
    // `URI.parse/1` gives ftp its default port 21, which is not 80.
    expect(extractBaseUrl("ftp://example.com/")).toBe("ftp://example.com:21");
    expect(extractBaseUrl("relative/path")).toBe("relative/path");
  });
});

describe("parse_robots_blocks/1", () => {
  it("parses allow and disallow rules", () => {
    expect(blocksOf("User-agent: *\nDisallow: /admin")).toEqual({ "*": [["disallow", "/admin"]] });
    expect(blocksOf("User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /private\n")).toEqual({
      "*": [
        ["allow", "/"],
        ["disallow", "/admin"],
        ["disallow", "/private"],
      ],
    });
  });

  it("parses multiple user-agent blocks", () => {
    const result = blocksOf(
      "User-agent: *\nAllow: /\n\nUser-agent: Googlebot\nDisallow: /secret\n",
    );
    expect(result["*"]).toEqual([["allow", "/"]]);
    expect(result["Googlebot"]).toEqual([["disallow", "/secret"]]);
  });

  it("ignores comments, blank lines and unknown directives", () => {
    expect(blocksOf("# This is a comment\nUser-agent: *\n# Another comment\nAllow: /\n")).toEqual({
      "*": [["allow", "/"]],
    });
    expect(blocksOf("User-agent: *\n\nAllow: /public\n\n\nDisallow: /private\n")).toEqual({
      "*": [
        ["allow", "/public"],
        ["disallow", "/private"],
      ],
    });
    expect(
      blocksOf(
        "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\nCrawl-delay: 10\n",
      ),
    ).toEqual({ "*": [["allow", "/"]] });
  });

  it("handles case-insensitive directives", () => {
    expect(blocksOf("user-agent: Bot\nALLOW: /\nDISALLOW: /nope")).toEqual({
      Bot: [
        ["allow", "/"],
        ["disallow", "/nope"],
      ],
    });
  });

  it("returns no groups for empty or comment-only input", () => {
    expect(blocksOf("")).toEqual({});
    expect(blocksOf("# Just a comment\n# Another one")).toEqual({});
  });

  it("keeps a user-agent without directives", () => {
    expect(blocksOf("User-agent: EmptyBot")).toEqual({ EmptyBot: [] });
  });

  it("ignores directives before any user-agent", () => {
    expect(blocksOf("Allow: /orphan\nUser-agent: *\nAllow: /valid\n")).toEqual({
      "*": [["allow", "/valid"]],
    });
  });

  it("handles AI-specific user agents", () => {
    const result = blocksOf(
      "User-agent: GPTBot\nDisallow: /\n\nUser-agent: ChatGPT-User\nAllow: /public\nDisallow: /private\n\nUser-agent: anthropic-ai\nDisallow: /\n",
    );
    expect(result["GPTBot"]).toEqual([["disallow", "/"]]);
    expect(result["ChatGPT-User"]).toEqual([
      ["allow", "/public"],
      ["disallow", "/private"],
    ]);
    expect(result["anthropic-ai"]).toEqual([["disallow", "/"]]);
  });

  it("merges groups for the same agent case-insensitively under the first spelling", () => {
    expect(
      blocksOf(
        "User-agent: GPTBot\nDisallow: /a\n\nUser-agent: gptbot\nUser-agent: GPTBOT\nDisallow: /b\n",
      ),
    ).toEqual({
      GPTBot: [
        ["disallow", "/a"],
        ["disallow", "/b"],
      ],
    });
  });

  it("gives each agent in a shared group its own cached rule list", () => {
    const blocks = parseRobotsBlocks(
      "User-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /private\n",
    );
    const first = blocks.get("GPTBot");
    const second = blocks.get("ClaudeBot");
    expect(first).toEqual([["disallow", "/private"]]);
    expect(second).toEqual(first);
    expect(first).not.toBe(second);
    expect(blocks.get("GPTBot")).toBe(first);
  });

  it("parses and merges large robots groups accurately", () => {
    const consecutive = `${Arr.join(
      Arr.map(Arr.range(1, 200), (index) => `User-agent: ${letterToken(index)}\n`),
      "",
    )}Disallow: /private\n`;
    const parsed = parseRobotsBlocks(consecutive);
    expect(parsed.size).toBe(200);
    expect(parsed.get(letterToken(123))).toEqual([["disallow", "/private"]]);

    const agents = Arr.join(
      Arr.map(Arr.range(1, 50), (index) => `User-agent: ${letterToken(index)}\n`),
      "",
    );
    const rules = Arr.join(
      Arr.map(Arr.range(1, 60), (index) => `Disallow: /p${index}\n`),
      "",
    );
    expect(parseRobotsBlocks(`${agents}${rules}`).get(letterToken(17))?.length).toBe(60);
    expect(
      parseRobotsBlocks(`${agents}${rules}${agents}${rules}`).get(letterToken(17))?.length,
    ).toBe(120);
  });

  it("parses many consecutive user-agent lines in linear time", scalingTestOptions, () => {
    const body = (size: number): string =>
      `${Arr.join(
        Arr.map(Arr.range(1, size), (index) => `User-agent: ${letterToken(index)}\n`),
        "",
      )}Disallow: /private\n`;
    expectLinearTime(500, body, parseRobotsBlocks);
  });

  it("reads one agent of a large group in linear time", scalingTestOptions, () => {
    const build = (scale: number): string => {
      const agents = Arr.join(
        Arr.map(Arr.range(1, 640 * scale), (index) => `User-agent: ${letterToken(index)}\n`),
        "",
      );
      const rules = Arr.join(
        Arr.map(Arr.range(1, 1_120 * scale), (index) => `Disallow: /p${index}\n`),
        "",
      );
      return `${agents}${rules}`;
    };
    expectLinearTime(1, build, (input) => parseRobotsBlocks(input).get(letterToken(17)));
  });

  it("merges agents repeated across large groups in linear time", scalingTestOptions, () => {
    const build = (size: number): string => {
      const agents = Arr.join(
        Arr.map(Arr.range(1, size), (index) => `User-agent: ${letterToken(index)}\n`),
        "",
      );
      const rules = Arr.join(
        Arr.map(Arr.range(1, size), (index) => `Disallow: /p${index}\n`),
        "",
      );
      return `${agents}${rules}${agents}${rules}`;
    };
    expectLinearTime(200, build, (input) => parseRobotsBlocks(input).get(letterToken(17)));
  });

  it("ignores the body after the first 500 KiB", () => {
    const padding = repeat("# padding\n", 52_000);
    expect(blocksOf(`User-agent: *\nDisallow: /a\n${padding}Disallow: /late\n`)).toEqual({
      "*": [["disallow", "/a"]],
    });
  });
});

describe("effective_robot_rule/2", () => {
  it("returns the longest matching rule and its directive", () => {
    const rules = [
      ["disallow", "/private"],
      ["allow", "/private/press"],
    ] as const;
    expect(effectiveRobotRule(rules, "/private/press/kit")).toEqual(["allow", "/private/press"]);
    expect(effectiveRobotRule(rules, "/private/data")).toEqual(["disallow", "/private"]);
  });

  it("returns an implicit allow without a rule when nothing matches", () => {
    expect(effectiveRobotRule([["disallow", "/admin"]], "/blog")).toEqual(["allow", null]);
  });

  it("prefers allow when an allow and a disallow rule are equally specific", () => {
    expect(
      effectiveRobotRule(
        [
          ["disallow", "/page"],
          ["allow", "/page"],
        ],
        "/page",
      ),
    ).toEqual(["allow", "/page"]);
  });
});

describe("robot_group_for_agent/2", () => {
  it("matches a product token group case-insensitively before the wildcard group", () => {
    const blocks = new Map([
      ["gptbot", [["disallow", "/"]] as const],
      ["*", [["allow", "/"]] as const],
    ]);
    expect(robotGroupForAgent(blocks, "GPTBot")).toEqual(["gptbot", [["disallow", "/"]]]);
  });

  it("keeps agent tokens that name members of the object prototype", () => {
    const blocks = parseRobotsBlocks(
      "User-agent: constructor\nDisallow: /a\n\nUser-agent: __proto__\nDisallow: /b\n",
    );
    expect([...blocks.keys()]).toEqual(["constructor", "__proto__"]);
    expect(robotGroupForAgent(blocks, "toString")).toEqual([null, []]);
    expect(robotGroupForAgent(blocks, "CONSTRUCTOR")).toEqual([
      "constructor",
      [["disallow", "/a"]],
    ]);
  });

  it("falls back to the wildcard group, then to no group", () => {
    expect(robotGroupForAgent(new Map([["*", [["allow", "/"]] as const]]), "ClaudeBot")).toEqual([
      "*",
      [["allow", "/"]],
    ]);
    expect(robotGroupForAgent(new Map(), "ClaudeBot")).toEqual([null, []]);
  });
});

describe("visible_text/1", () => {
  it("removes scripts, styles and tags and collapses ASCII whitespace", () => {
    expect(visibleText("<p>a<script>x</script> b<STYLE>y</STYLE>\n\tc</p>")).toBe("a b c");
    // PCRE `\\s` without the `u` flag does not match U+00A0, but `String.trim/1` does.
    expect(visibleText(`${nbsp}a${nbsp}${nbsp}b${nbsp}`)).toBe(`a${nbsp}${nbsp}b`);
    expect(visibleText(42)).toBe("");
  });
});

describe("timeout_checkpoint/2", () => {
  it("builds the sentinel checkpoint of a timed-out probe", () => {
    expect(timeoutCheckpoint("4.7", 10)).toEqual({
      id: "4.7",
      name: "Endpoint check timed out",
      status: "fail",
      score: 0,
      max_score: 10,
      reason_code: "check_timed_out",
      observed: {},
      details: "Request timed out - the site may be blocking automated access.",
      recommendation: null,
      why: null,
      code_example: null,
      references: null,
    });
  });
});
