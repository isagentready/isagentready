/** Port of `test/isagentready/tools/robots_tester_test.exs`, plus the bounds of the port. */
import { describe, expect, it } from "@effect/vitest";
import { aiUserAgents } from "@isagentready/scanner/checkers/discovery/robots";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import {
  EmptyInput,
  InputTooLarge,
  NotRobotsTxt,
  RobotsServerError,
  ToolRateLimited,
  ToolTimeout,
  UnexpectedStatus,
  Unreachable,
} from "../src/Errors.ts";
import { memoryToolQuota } from "../src/Quota.ts";
import { evaluate, evaluateBounded, fetchRobots } from "../src/internal/Robots.ts";
import {
  maxPasteBytes,
  normalizePath,
  testFetchedRobots,
  testPastedRobots,
} from "../src/RobotsTester.ts";
import { makeStub, text } from "./support/stub-fetcher.ts";
import { cpuNow } from "@isagentready/test-support/cpu-time";
import { heavyTestTimeout } from "@isagentready/test-support/scaling";

const caller = { sessionId: "session-1", clientIp: "203.0.113.9" };

const okStub = makeStub({
  text: {
    "https://example.com/robots.txt": text(
      200,
      "User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n",
    ),
  },
});

describe("normalizePath", () => {
  it("defaults to the root and adds a leading slash", () => {
    expect(normalizePath(null)).toBe("/");
    expect(normalizePath("  ")).toBe("/");
    expect(normalizePath("blog/post")).toBe("/blog/post");
    expect(normalizePath("https://example.com/a?b=1")).toBe("/a?b=1");
  });

  it("keeps an absolute path and cuts the input at 2048 bytes", () => {
    expect(normalizePath("/keep")).toBe("/keep");
    expect(normalizePath(`/${Str.repeat("a", 3000)}`)).toHaveLength(2048);
  });
});

describe("bounds of the input fields", () => {
  it(
    "cuts a path field of many megabytes before any pass over it",
    () => {
      const huge = `x${Str.repeat(" ", 32_000_000)}`;
      // An absolute cap: the field must be cut before any pass over it, so the
      // work must not depend on the 32 MB of input at all.
      const start = cpuNow();
      expect(normalizePath(huge)).toBe("/x");
      expect(cpuNow() - start).toBeLessThan(200);
    },
    heavyTestTimeout,
  );
});

describe("evaluate", () => {
  it("returns one verdict per scanner AI crawler with the deciding group and rule", () => {
    const body = "User-agent: GPTBot\nDisallow: /private\n\nUser-agent: *\nDisallow: /admin\n";
    const verdicts = evaluate(body, "/private/page");
    expect(Arr.map(verdicts, (verdict) => verdict.agent)).toEqual(aiUserAgents);
    const gpt = Arr.findFirst(verdicts, (verdict) => verdict.agent === "GPTBot");
    expect(gpt).toEqual(
      Option.some({
        agent: "GPTBot",
        group: "GPTBot",
        access: "disallow",
        rule: { directive: "disallow", pattern: "/private" },
      }),
    );
    const claude = Arr.findFirst(verdicts, (verdict) => verdict.agent === "ClaudeBot");
    expect(claude).toEqual(
      Option.some({ agent: "ClaudeBot", group: "*", access: "allow", rule: null }),
    );
  });

  it("allows every crawler when no group applies", () => {
    expect(
      Arr.every(
        evaluate("", "/"),
        (verdict) => verdict.access === "allow" && verdict.group === null,
      ),
    ).toBe(true);
  });

  it("names the canonical crawler token for a group in another case", () => {
    const [first] = evaluate("User-agent: gptbot\nDisallow: /\n", "/");
    expect(first).toEqual({
      agent: "GPTBot",
      group: "GPTBot",
      access: "disallow",
      rule: { directive: "disallow", pattern: "/" },
    });
  });
});

describe("the reading of RFC 9309", () => {
  const accessOf = (body: string, path: string) =>
    Effect.map(evaluateBounded(body, path), (verdicts) => {
      expect(verdicts).toEqual(evaluate(body, path));
      return Arr.dedupe(Arr.map(verdicts, (verdict) => verdict.access));
    });

  it.effect("lets the longest rule decide", () =>
    Effect.gen(function* () {
      const body = "User-agent: *\nAllow: /page\nDisallow: /*.htm\n";
      expect(yield* accessOf(body, "/page.htm")).toEqual(["disallow"]);
    }),
  );

  it.effect("keeps the rules of a name with digits out of the group before it", () =>
    Effect.gen(function* () {
      const body = "User-agent: *\nDisallow: /a\n\nUser-agent: MJ12bot\nDisallow: /\n";
      expect(yield* accessOf(body, "/")).toEqual(["allow"]);
    }),
  );
});

describe("evaluateBounded", () => {
  it.effect("returns the verdicts of evaluate within the time budget", () =>
    Effect.gen(function* () {
      const body = "User-agent: *\nDisallow: /\n";
      expect(yield* evaluateBounded(body, "/")).toEqual(evaluate(body, "/"));
    }),
  );

  it.effect("stops an evaluation that runs over the time budget", () =>
    Effect.gen(function* () {
      const body = Str.repeat("User-agent: SlowBot\nDisallow: /a\n", 20_000);
      expect(yield* Effect.flip(evaluateBounded(body, "/", 0))).toEqual(new ToolTimeout());
    }),
  );

  it.effect("keeps the rules of each group apart when several groups apply", () =>
    Effect.gen(function* () {
      const many = Arr.join(
        Arr.makeBy(70, (index) => `Disallow: /g${index}\n`),
        "",
      );
      const body = `User-agent: GPTBot\n${many}Disallow: /shared\n\nUser-agent: ClaudeBot\nAllow: /shared/open\n\nUser-agent: *\nDisallow: /star\n`;
      for (const path of ["/shared/open/x", "/g3", "/star", "/other"]) {
        expect(yield* evaluateBounded(body, path)).toEqual(evaluate(body, path));
      }
    }),
  );

  it.effect("applies one deadline to the parse and to every step", () =>
    Effect.gen(function* () {
      // A clock that moves 3 seconds forward at each read: the second read is past 5 seconds.
      let now = 0;
      const read = (): number => {
        const value = now;
        now += 3_000;
        return value;
      };
      const nanos = (): bigint => BigInt(read()) * 1_000_000n;
      const stepping: Clock.Clock = {
        currentTimeMillisUnsafe: read,
        currentTimeMillis: Effect.sync(read),
        currentTimeNanosUnsafe: nanos,
        currentTimeNanos: Effect.sync(nanos),
        monotonicTimeNanosUnsafe: nanos,
        monotonicTimeNanos: Effect.sync(nanos),
        sleep: () => Effect.void,
      };
      const result = yield* Effect.flip(
        evaluateBounded("User-agent: *\nDisallow: /a\n", "/a", "5 seconds"),
      ).pipe(Effect.provideService(Clock.Clock, stepping));
      expect(result).toEqual(new ToolTimeout());
    }),
  );

  it.effect("gives the decision of evaluate when the rules span several steps", () =>
    Effect.gen(function* () {
      // 600 rules: the longest match sits in a late step, an equal allow in the first.
      const filler = Arr.join(
        Arr.makeBy(598, (index) => `Disallow: /x${index}\n`),
        "",
      );
      const body = `User-agent: *\nAllow: /blog/post\n${filler}Disallow: /blog/post\nDisallow: /blog/post/deep\n`;
      for (const path of ["/blog/post", "/blog/post/deep/1", "/x5", "/other"]) {
        expect(yield* evaluateBounded(body, path)).toEqual(evaluate(body, path));
      }
    }),
  );
});

describe("fetchRobots", () => {
  it.effect("returns the body for a text robots.txt", () =>
    Effect.gen(function* () {
      const file = yield* fetchRobots("https://example.com").pipe(Effect.provide(okStub.layer));
      expect(file.kind).toBe("body");
      expect(file.kind === "body" && Str.includes(file.body, "GPTBot")).toBe(true);
    }),
  );

  it.effect("treats a 4xx answer as no robots.txt", () =>
    Effect.gen(function* () {
      const stub = makeStub({
        text: { "https://example.com/robots.txt": text(404, "nope", "text/html") },
      });
      expect(yield* fetchRobots("https://example.com").pipe(Effect.provide(stub.layer))).toEqual({
        kind: "missing",
      });
    }),
  );

  it.effect("reports server errors, HTML bodies, other statuses and network failures", () =>
    Effect.gen(function* () {
      const cases = [
        [text(503, ""), new RobotsServerError({ status: 503 })],
        [text(200, "<!DOCTYPE html><html></html>", "text/html"), new NotRobotsTxt()],
        [text(204, ""), new UnexpectedStatus({ status: 204 })],
        [text(399, ""), new UnexpectedStatus({ status: 399 })],
      ] as const;
      for (const [answer, error] of cases) {
        const stub = makeStub({ text: { "https://example.com/robots.txt": answer } });
        expect(
          yield* Effect.flip(fetchRobots("https://example.com").pipe(Effect.provide(stub.layer))),
        ).toEqual(error);
      }
      const down = makeStub({});
      expect(
        yield* Effect.flip(fetchRobots("https://example.com").pipe(Effect.provide(down.layer))),
      ).toEqual(new Unreachable());
    }),
  );

  it.effect("stops at the deadline of the run", () =>
    Effect.gen(function* () {
      const stub = makeStub({
        text: {
          "https://example.com/robots.txt": Effect.as(Effect.sleep("60 seconds"), text(200, "")),
        },
      });
      const fiber = yield* Effect.forkChild(
        Effect.flip(fetchRobots("https://example.com").pipe(Effect.provide(stub.layer))),
      );
      yield* TestClock.adjust("25 seconds");
      expect(yield* Fiber.join(fiber)).toEqual(new ToolTimeout());
    }),
  );
});

describe("testFetchedRobots", () => {
  it.effect("uses the path of the URL when the path field is blank, and names the host", () =>
    Effect.gen(function* () {
      const result = yield* testFetchedRobots({
        caller,
        url: "https://example.com/blog?page=2",
        path: "  ",
      }).pipe(Effect.provide(Layer.merge(okStub.layer, memoryToolQuota)));
      expect(result.path).toBe("/blog?page=2");
      expect(result.target?.host).toBe("example.com");
      expect(result.found).toBe(true);
    }),
  );

  it.effect("uses the path field when it is not blank", () =>
    Effect.gen(function* () {
      const result = yield* testFetchedRobots({
        caller,
        url: "https://example.com/blog",
        path: "/other",
      }).pipe(Effect.provide(Layer.merge(okStub.layer, memoryToolQuota)));
      expect(result.path).toBe("/other");
    }),
  );

  it.effect("allows every crawler when the site has no robots.txt", () =>
    Effect.gen(function* () {
      const stub = makeStub({
        text: { "https://example.com/robots.txt": text(404, "", "text/html") },
      });
      const result = yield* testFetchedRobots({ caller, url: "example.com", path: null }).pipe(
        Effect.provide(Layer.merge(stub.layer, memoryToolQuota)),
      );
      expect(result.found).toBe(false);
      expect(Arr.every(result.verdicts, (verdict) => verdict.access === "allow")).toBe(true);
    }),
  );

  it.effect("spends the fetch quota before the request and stops at the session limit", () => {
    const stub = makeStub({
      text: { "https://example.com/robots.txt": text(200, "User-agent: *\n") },
    });
    return Effect.gen(function* () {
      const run = testFetchedRobots({ caller, url: "example.com", path: null });
      for (let index = 0; index < 30; index += 1) {
        yield* run;
      }
      expect(yield* Effect.flip(run)).toEqual(new ToolRateLimited({ retryAfterSeconds: 3600 }));
      expect(stub.calls).toHaveLength(30);
    }).pipe(Effect.provide(Layer.merge(stub.layer, memoryToolQuota)));
  });
});

describe("testPastedRobots", () => {
  it.effect("refuses empty and oversized text before it spends quota", () =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(testPastedRobots({ caller, body: " \n", path: null }))).toEqual(
        new EmptyInput(),
      );
      expect(
        yield* Effect.flip(
          testPastedRobots({ caller, body: Str.repeat("a", maxPasteBytes + 1), path: null }),
        ),
      ).toEqual(new InputTooLarge({ maxBytes: maxPasteBytes }));
      const result = yield* testPastedRobots({
        caller,
        body: Str.repeat("a", maxPasteBytes),
        path: "x",
      });
      expect(result).toMatchObject({ target: null, found: true, path: "/x" });
    }).pipe(Effect.provide(memoryToolQuota)),
  );

  it.effect("spends the paste quota", () =>
    Effect.gen(function* () {
      const run = testPastedRobots({ caller, body: "User-agent: *\n", path: null });
      for (let index = 0; index < 120; index += 1) {
        yield* run;
      }
      expect(yield* Effect.flip(run)).toEqual(new ToolRateLimited({ retryAfterSeconds: 3600 }));
    }).pipe(Effect.provide(memoryToolQuota)),
  );
});
