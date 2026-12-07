/**
 * The interface, auth and usage-preference rules of methodology `2027-01`.
 * Each case also runs the rule of `2026-10-30` where the rule changes.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { CheckerInput } from "../../src/checker.ts";
import { elixirCheckerRules } from "../../src/checker-rules.ts";
import type { CategoryResult, Checkpoint } from "../../src/checkpoint.ts";
import { checkAgentProtocols, hasWebMcpSignal } from "../../src/checkers/agent-protocols.ts";
import { mcpQuality } from "../../src/checkers/agent-protocols/mcp.ts";
import { notPortedModules } from "../../src/checkers/agent-protocols/module.ts";
import { checkAgentAuthMetadata } from "../../src/checkers/security/agent-auth-metadata.ts";
import { classifySurfaces } from "../../src/checkers/surfaces.ts";
import { trainingExposureChecker } from "../../src/checkers/training-exposure.ts";
import { Fetcher } from "../../src/fetcher.ts";
import type { JsonValue } from "../../src/json.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { makeStubFetcher, textResult } from "../support/stub-fetcher.ts";
import {
  baseUrl,
  emptyHtml,
  encodeJson,
  headers,
  mockFetcher,
  url,
} from "./agent-protocols/case.ts";

const elixir = elixirCheckerRules("2026-10-30");

const input = (rules: CheckerInput["rules"]): CheckerInput => ({
  url,
  requestedUrl: url,
  finalUrl: url,
  html: emptyHtml,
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

const protocols = (rules: CheckerInput["rules"], stub: ReturnType<typeof mockFetcher>) =>
  checkAgentProtocols(input(rules), notPortedModules).pipe(
    Effect.provideService(Fetcher, stub.fetcher),
  );

describe("surfaces from advertisements", () => {
  const brokenApi = [
    {
      category: "agent_protocols",
      checkpoints: [
        { id: "4.5", status: "fail", evidence: { advertises: ["api"] } },
        { id: "4.4", status: "partial", evidence: { advertises: ["mcp"] } },
      ],
    },
  ];

  it("detects a broken advertised interface (old rule: only a pass detects a surface)", () => {
    expect(classifySurfaces("", brokenApi, "advertised")).toEqual(["website", "api", "mcp"]);
    expect(classifySurfaces("", brokenApi)).toEqual(["website"]);
  });
});

describe("4.5 and 4.20 under 2027-01", () => {
  const emptyDocument = { openapi: "3.1.0", info: { title: "x", version: "1" }, paths: {} };

  it.effect("gives partial to an OpenAPI document without operations (old rule: pass)", () =>
    Effect.gen(function* () {
      const answers = {
        text: {
          [`${baseUrl}/openapi.json`]: textResult(encodeJson(emptyDocument), {
            content_type: "application/json",
          }),
        },
      };
      const next = yield* protocols(checkerRules202701, mockFetcher(answers));
      const old = yield* protocols(elixir, mockFetcher(answers));
      const full = find(old, "4.5");
      expect(find(next, "4.5")).toMatchObject({
        status: "partial",
        score: (full?.max_score ?? 0) / 2,
        reason_code: "openapi_no_operations",
        evidence: { advertises: ["api"] },
      });
      expect(find(old, "4.5")?.status).toBe("pass");
    }),
  );

  it.effect("skips live MCP verification when the site advertises no MCP server", () =>
    Effect.gen(function* () {
      const next = yield* protocols(checkerRules202701, mockFetcher());
      expect(find(next, "4.20")).toMatchObject({ status: "skip", max_score: 0 });
    }),
  );

  it("finds a WebMCP signal only in a 4.1 result that is not missing", () => {
    const base = { name: "x", score: 0, max_score: 25, details: "x" };
    expect(
      hasWebMcpSignal([{ ...base, id: "4.1", status: "fail", reason_code: "webmcp_missing" }]),
    ).toBe(false);
    expect(
      hasWebMcpSignal([
        { ...base, id: "4.1", status: "partial", reason_code: "webmcp_legacy_syntax" },
      ]),
    ).toBe(true);
  });

  it.effect("skips 4.9 and 4.29 without WebMCP or a task interface", () =>
    Effect.gen(function* () {
      const next = yield* protocols(checkerRules202701, mockFetcher());
      expect(find(next, "4.9")?.status).toBe("skip");
      expect(find(next, "4.29")?.status).toBe("skip");
    }),
  );
});

describe("4.18 auth part under 2027-01", () => {
  const card = (auth: JsonValue): JsonValue => ({
    serverInfo: { name: "x", version: "1" },
    name: "x",
    description: "An MCP server.",
    transport: { type: "streamable-http", endpoint: `${baseUrl}/mcp` },
    capabilities: { tools: {} },
    auth,
  });
  const score = (auth: JsonValue, rule: "any_string" | "known_scheme") =>
    mcpQuality(baseUrl, rule).pipe(
      Effect.provideService(
        Fetcher,
        mockFetcher({ json: { [`${baseUrl}/.well-known/mcp.json`]: card(auth) } }).fetcher,
      ),
      Effect.map((checkpoint) => checkpoint.score),
    );

  it.effect("gives no auth points for any string (old rule: 3 points)", () =>
    Effect.gen(function* () {
      expect((yield* score("x", "any_string")) - (yield* score("x", "known_scheme"))).toBe(3);
      expect(yield* score("oauth2", "known_scheme")).toBe(yield* score("x", "any_string"));
    }),
  );
});

describe("ia.agent-auth-metadata", () => {
  const prm = {
    resource: "https://example.com",
    authorization_servers: ["https://auth.example.net"],
    scopes_supported: ["read"],
  };
  const server = {
    issuer: "https://auth.example.net",
    token_endpoint: "https://auth.example.net/token",
    code_challenge_methods_supported: ["S256"],
  };
  const check = (
    resource: Readonly<Record<string, JsonValue>> | undefined,
    serverDoc: JsonValue | undefined,
    schemes: ReadonlyArray<string> = [],
  ) =>
    checkAgentAuthMetadata({ baseUrl, oauth: undefined, resource, securitySchemes: schemes }).pipe(
      Effect.provideService(
        Fetcher,
        mockFetcher({
          json:
            serverDoc === undefined
              ? {}
              : { "https://auth.example.net/.well-known/oauth-authorization-server": serverDoc },
        }).fetcher,
      ),
    );

  it.effect("passes a complete chain of the site", () =>
    Effect.gen(function* () {
      expect((yield* check(prm, server)).status).toBe("pass");
    }),
  );

  it.effect("does not pass metadata that names another origin (old rule: 5.13 passed)", () =>
    Effect.gen(function* () {
      const result = yield* check({ ...prm, resource: "https://other.example" }, server);
      expect(result.status).toBe("fail");
    }),
  );

  it.effect("does not pass a server whose issuer is another URL", () =>
    Effect.gen(function* () {
      const result = yield* check(prm, { ...server, issuer: "https://evil.example" });
      expect(result).toMatchObject({
        status: "partial",
        score: 1,
        reason_code: "agent_auth_metadata_incomplete",
      });
    }),
  );

  it.effect("gives partial for machine-readable API key auth in the OpenAPI document", () =>
    Effect.gen(function* () {
      expect((yield* check(undefined, undefined, ["apiKey"])).status).toBe("partial");
    }),
  );
});

describe("te.6 and te.7", () => {
  it.effect("reports the shared AI training token group of robots.txt", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        text: {
          "https://example.com/robots.txt": textResult(
            "User-agent: __usage_ai-training\nDisallow: /\n\nUser-agent: *\nAllow: /",
          ),
        },
      });
      const result = yield* trainingExposureChecker
        .check({
          url: "https://example.com",
          html: "",
          headers: {},
          includeCommonCrawl: false,
          rules: checkerRules202701,
        })
        .pipe(Effect.provideService(Fetcher, stub.fetcher));
      const ids = Arr.map(result.checks, (check) => check.id);
      expect(Arr.contains(ids, "te.6")).toBe(true);
      const token = Arr.findFirst(result.checks, (check) => check.id === "te.7");
      expect(token._tag === "Some" && token.value.status).toBe("found");
      const old = yield* trainingExposureChecker
        .check({
          url: "https://example.com",
          html: "",
          headers: {},
          includeCommonCrawl: false,
          rules: elixir,
        })
        .pipe(Effect.provideService(Fetcher, stub.fetcher));
      expect(Arr.some(old.checks, (check) => check.id === "te.7")).toBe(false);
    }),
  );
});
