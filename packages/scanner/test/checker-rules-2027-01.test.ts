/**
 * The checker rules of methodology `2027-01` reach the checkers. Each case
 * runs a checker with its real modules under the rules of `2027-01` and of
 * `2026-10-30`, so a changed rule value of the version fails here.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { CheckerInput } from "../src/checker.ts";
import { elixirCheckerRules } from "../src/checker-rules.ts";
import type { CategoryResult, Checkpoint } from "../src/checkpoint.ts";
import { checkAgentProtocols } from "../src/checkers/agent-protocols.ts";
import { StubFailure } from "../src/fetch-errors.ts";
import { Fetcher } from "../src/fetcher.ts";
import type { JsonValue } from "../src/json.ts";
import { checkerRules202701 } from "../src/methodology-2027-01.ts";
import { scan } from "../src/scanner.ts";
import { baseUrl, headers, mockFetcher, url } from "./checkers/agent-protocols/case.ts";
import { notFound, robotsOnly, runCheckWith } from "./checkers/discovery-support.ts";
import { runSecurity, securityCheckpoint, securityInput } from "./checkers/security-support.ts";
import { makeStubFetcher, page } from "./support/stub-fetcher.ts";

const elixir = elixirCheckerRules("2026-10-30");

/** A page with a form and without a WebMCP signal. */
const formPage =
  '<html><body><form action="/search"><label for="q">Search</label><input id="q" name="q" type="text"><button type="submit">Search</button></form></body></html>';

const input = (rules: CheckerInput["rules"], html: string): CheckerInput => ({
  url,
  requestedUrl: url,
  finalUrl: url,
  html,
  headers,
  pageStatus: 200,
  surfaces: ["website"],
  apiEndpoint: null,
  fetchResult: { final_url: url, original_url: url, redirect_chain: [], ssl_valid: true },
  completed: [],
  rules,
});

const find = (result: CategoryResult, id: string): Checkpoint | undefined =>
  Arr.findFirst(result.checkpoints, (checkpoint) => checkpoint.id === id).pipe((found) =>
    found._tag === "Some" ? found.value : undefined,
  );

const protocols = (
  rules: CheckerInput["rules"],
  html: string,
  answers: Parameters<typeof mockFetcher>[0] = {},
) =>
  checkAgentProtocols(input(rules, html)).pipe(
    Effect.provideService(Fetcher, mockFetcher(answers).fetcher),
  );

describe("the checker rules of 2027-01", () => {
  it.effect("leave the retired training checks te.1 and te.5 out of a scan", () =>
    Effect.gen(function* () {
      const site = "https://example.com";
      const check = (id: string) => ({
        id,
        name: "Check",
        status: "not_found" as const,
        details: "",
        extra: null,
      });
      const training = {
        check: () =>
          Effect.succeed({
            checks: Arr.map(["te.1", "te.2", "te.3", "te.4", "te.5"], check),
            summary: "",
          }),
      };
      const trainingIds = (methodologyVersion: string) =>
        scan(site, {
          methodologyVersion,
          checkers: [],
          trainingExposure: training,
        }).pipe(
          Effect.provide(makeStubFetcher({ page: { [site]: page("<html></html>") } }).layer),
          Effect.map((result) => Arr.map(result.training_exposure?.checks ?? [], ({ id }) => id)),
        );
      expect(yield* trainingIds("2027-01")).toEqual(["te.2", "te.3", "te.4"]);
      expect(yield* trainingIds("2026-10-30")).toEqual(["te.1", "te.2", "te.3", "te.4", "te.5"]);
    }),
  );

  it.effect("probe the unknown path of 1.13 again after a failed request (old rule: skip)", () =>
    Effect.gen(function* () {
      const site = "https://example.com";
      const missing = `${site}/isagentready-missing-fixed`;
      // The first request to the unknown path fails, each later one gives a 404.
      const run = (rules: CheckerInput["rules"]) => {
        let requests = 0;
        const answer = Effect.suspend(() => {
          requests += 1;
          return requests === 1
            ? Effect.fail(new StubFailure({ reason: "timeout" }))
            : Effect.succeed({ status: 404, body: "gone" });
        });
        return runCheckWith(
          site,
          "home",
          {},
          { ...robotsOnly(notFound), [missing]: answer },
          {
            token: "fixed",
            rules,
          },
        );
      };
      const next = yield* run(checkerRules202701);
      const old = yield* run(elixir);
      expect([find(next.result, "1.13")?.status, next.mock.count(missing)]).toEqual(["pass", 2]);
      expect([find(old.result, "1.13")?.status, old.mock.count(missing)]).toEqual(["skip", 1]);
    }),
  );

  it.effect("skip 4.29 when the site has no task interface (old rule: partial)", () =>
    Effect.gen(function* () {
      const next = find(yield* protocols(checkerRules202701, formPage), "4.29");
      const old = find(yield* protocols(elixir, formPage), "4.29");
      expect(old?.reason_code).toBe("agent_task_scope_unknown");
      expect(next?.status).toBe("skip");
      expect(old?.status).toBe("partial");
    }),
  );

  it.effect("recommend no CLI as an alternative in 4.29 (old rule: an MCP server or a CLI)", () =>
    Effect.gen(function* () {
      const apiPage = '<html><body><a href="/api/docs">API documentation</a></body></html>';
      const run = (rules: CheckerInput["rules"]) =>
        checkAgentProtocols({ ...input(rules, apiPage), surfaces: ["website", "api"] }).pipe(
          Effect.provideService(Fetcher, mockFetcher({}).fetcher),
        );
      const next = find(yield* run(checkerRules202701), "4.29");
      const old = find(yield* run(elixir), "4.29");
      expect([next?.status, next?.score]).toEqual([old?.status, old?.score]);
      expect(next?.recommendation).toContain("lists a tool with an action");
      expect(old?.recommendation).toContain("or publish a CLI");
    }),
  );

  it.effect("skip 4.9 on a page with a form but without WebMCP (old rule: judged)", () =>
    Effect.gen(function* () {
      const next = find(yield* protocols(checkerRules202701, formPage), "4.9");
      const old = find(yield* protocols(elixir, formPage), "4.9");
      expect(next?.status).toBe("skip");
      expect(old?.status).not.toBe("skip");
    }),
  );

  it.effect("skip 5.11 on a page without a WebMCP signal (old rule: judged)", () =>
    Effect.gen(function* () {
      const page =
        '<form tool-name="search" tool-description="Search products" tool-auto-submit><input type="text" name="q"></form>';
      const next = securityCheckpoint(
        yield* runSecurity(securityInput({ html: page, rules: checkerRules202701 })),
        "5.11",
      );
      const old = securityCheckpoint(
        yield* runSecurity(securityInput({ html: page, rules: elixir })),
        "5.11",
      );
      expect(next.status).toBe("skip");
      expect(old.status).toBe("pass");
    }),
  );

  it.effect("give no auth points to an MCP server card with an unknown auth scheme", () =>
    Effect.gen(function* () {
      const card: JsonValue = {
        serverInfo: { name: "x", version: "1" },
        name: "x",
        description: "An MCP server.",
        transport: { type: "streamable-http", endpoint: `${baseUrl}/mcp` },
        capabilities: { tools: {} },
        auth: "x",
      };
      const answers = { json: { [`${baseUrl}/.well-known/mcp.json`]: card } };
      const next = find(yield* protocols(checkerRules202701, formPage, answers), "4.18");
      const old = find(yield* protocols(elixir, formPage, answers), "4.18");
      expect((old?.score ?? 0) - (next?.score ?? 0)).toBe(3);
    }),
  );
});
