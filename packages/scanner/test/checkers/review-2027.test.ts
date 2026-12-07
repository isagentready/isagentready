/**
 * Review of methodology `2027-01`: proof cases for the checker rules. Each
 * case states the expected behaviour and fails on the code under review.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import type { CheckerInput } from "../../src/checker.ts";
import type { CategoryResult, Checkpoint } from "../../src/checkpoint.ts";
import { checkAgentProtocols } from "../../src/checkers/agent-protocols.ts";
import { notPortedModules } from "../../src/checkers/agent-protocols/module.ts";
import { checkStructuredData } from "../../src/checkers/structured-data.ts";
import { trustPagesCheckpoint } from "../../src/checkers/structured-data/trust-pages.ts";
import { classifySurfaces } from "../../src/checkers/surfaces.ts";
import { Fetcher, type PageResult } from "../../src/fetcher.ts";
import { scoreHeadline } from "../../src/headline-scoring.ts";
import type { JsonValue } from "../../src/json.ts";
import { checkerRules202701, version202701 } from "../../src/methodology-2027-01.ts";
import { evidence, fail, notMeasured } from "../support/headline.ts";
import { makeStubFetcher, page as pageResult, textResult } from "../support/stub-fetcher.ts";
import { baseUrl, emptyHtml, headers, url } from "./agent-protocols/case.ts";
import { checkpoint, robotsOnly, runCheck, text } from "./discovery-support.ts";
import { runSecurity, securityInput } from "./security-support.ts";

const find = (result: CategoryResult, id: string): Checkpoint | undefined =>
  Arr.findFirst(result.checkpoints, (entry) => entry.id === id).pipe((found) =>
    found._tag === "Some" ? found.value : undefined,
  );

const advertises = (entry: Checkpoint | undefined): ReadonlyArray<unknown> => {
  const list = entry?.evidence?.["advertises"];
  return Arr.isArray(list) ? list : [];
};

const protocolInput: CheckerInput = {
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
  rules: checkerRules202701,
};

const card = (transport: JsonValue): JsonValue => ({
  serverInfo: { name: "x", version: "1" },
  name: "x",
  description: "An MCP server.",
  transport,
  capabilities: { tools: {} },
});

/** The protocols of a site whose MCP server card has this transport and whose server does not answer. */
const withCard = (transport: JsonValue) =>
  checkAgentProtocols(protocolInput, notPortedModules).pipe(
    Effect.provideService(
      Fetcher,
      makeStubFetcher({ json: { [`${baseUrl}/.well-known/mcp.json`]: card(transport) } }).fetcher,
    ),
  );

describe("review: a broken advertised MCP server fails inside Agent interfaces (rule 2)", () => {
  it.effect("fails 4.20 for a card whose endpoint does not answer", () =>
    Effect.gen(function* () {
      const result = yield* withCard({ type: "streamable-http", endpoint: `${baseUrl}/mcp` });
      expect(advertises(find(result, "4.4"))).toEqual(["mcp"]);
      expect(find(result, "4.20")?.status).toBe("fail");
    }),
  );

  it.effect("does not let the same dead server escape when the card names the SSE transport", () =>
    Effect.gen(function* () {
      const result = yield* withCard({ type: "sse", endpoint: `${baseUrl}/mcp` });
      expect(advertises(find(result, "4.4"))).toEqual(["mcp"]);
      // Our probe does not speak SSE: not measured, never a plain skip.
      expect(find(result, "4.20")?.reason_code).toBe("not_measured_unsupported");
    }),
  );

  it.effect("does not let it escape when the card names an endpoint of another origin", () =>
    Effect.gen(function* () {
      const result = yield* withCard({
        type: "streamable-http",
        endpoint: "https://mcp.other.example/mcp",
      });
      expect(advertises(find(result, "4.4"))).toEqual(["mcp"]);
      // Our probe stays on the origin of the site: not measured, never a plain skip.
      expect(find(result, "4.20")?.reason_code).toBe("not_measured_unsupported");
    }),
  );

  it("keeps the Agent interfaces category for an advertised MCP server that 4.20 does not judge", () => {
    // 4.20 skips (SSE transport, endpoint on another origin): the category
    // has no applicable checkpoint, so the advertised server costs nothing.
    const escaped = scoreHeadline(version202701, evidence({ "4.20": notMeasured("4.20") }), [
      "website",
      "mcp",
    ]);
    const dead = scoreHeadline(version202701, evidence({ "4.20": fail("4.20") }), [
      "website",
      "mcp",
    ]);
    expect(dead.overall_score).toBe(85);
    const category = Arr.findFirst(escaped.categories, (entry) => entry.id === "agent_interfaces");
    expect(category._tag === "Some" && category.value.state).toBe("unavailable");
  });
});

describe("review: a surface from a document that is no interface", () => {
  it.effect("does not detect a REST API from a plain text answer on an OpenAPI path", () =>
    Effect.gen(function* () {
      // The site has no API. Its server answers 200 "OK" on unknown paths.
      const stub = makeStubFetcher({
        textSameOrigin: {
          [`${baseUrl}/openapi.json`]: textResult("OK", {
            final_url: `${baseUrl}/openapi.json`,
          }),
        },
      });
      const result = yield* checkAgentProtocols(protocolInput, notPortedModules).pipe(
        Effect.provideService(Fetcher, stub.fetcher),
      );
      const measured = Arr.flatMap(["4.5", "4.17", "4.19", "4.22"], (id) => {
        const entry = find(result, id);
        return entry === undefined
          ? []
          : [
              [
                id,
                {
                  id,
                  status: entry.status,
                  score: entry.score,
                  max_score: entry.max_score,
                  reason_code: entry.reason_code ?? null,
                },
              ] as const,
            ];
      });
      // Every other checkpoint of the site passes.
      const headline = scoreHeadline(
        version202701,
        evidence(Rec.fromEntries(measured)),
        classifySurfaces("", [result], "advertised"),
      ).overall_score;
      expect({ advertises: advertises(find(result, "4.5")), headline }).toEqual({
        advertises: [],
        headline: 100,
      });
    }),
  );

  it.effect("does not detect a REST API from an API catalog without a service-desc link", () =>
    Effect.gen(function* () {
      // The catalog names only a status page. The proposal needs `service-desc`.
      const stub = makeStubFetcher({
        json: {
          [`${baseUrl}/.well-known/api-catalog`]: {
            linkset: [
              {
                anchor: "https://example.com/",
                status: [{ href: "https://example.com/health", type: "application/json" }],
              },
            ],
          },
        },
      });
      const result = yield* checkAgentProtocols(protocolInput, notPortedModules).pipe(
        Effect.provideService(Fetcher, stub.fetcher),
      );
      expect(find(result, "4.10")?.status).toBe("pass");
      expect(advertises(find(result, "4.10"))).toEqual([]);
    }),
  );
});

describe("review: 1.2 when robots.txt has a wrong media type", () => {
  const blockAll = "User-agent: *\nDisallow: /";
  const home =
    '<!DOCTYPE html><html lang="en"><head><title>Home</title></head><body><main><h1>Home</h1></main></body></html>';

  it.effect("judges the rules that 1.1 says crawlers parse anyway", () =>
    Effect.gen(function* () {
      const plain = yield* runCheck("https://example.com", home, {}, robotsOnly(text(blockAll)), {
        rules: checkerRules202701,
      });
      const wrongType = yield* runCheck(
        "https://example.com",
        home,
        {},
        robotsOnly(text(blockAll, "application/octet-stream")),
        { rules: checkerRules202701 },
      );
      expect(checkpoint(plain, "1.2").status).toBe("fail");
      expect(checkpoint(wrongType, "1.1").status).toBe("partial");
      // A complete disallow stays a complete disallow under another Content-Type.
      expect(checkpoint(wrongType, "1.2").status).toBe("fail");
    }),
  );
});

describe("review: the auth surface and ia.agent-auth-metadata", () => {
  const rules = checkerRules202701;
  const auth = (result: CategoryResult): Checkpoint | undefined =>
    find(result, "ia.agent-auth-metadata");

  it.effect("applies to an MCP server that answers 401 (the 4.20 evidence of this scan)", () =>
    Effect.gen(function* () {
      // 4.20 found that the MCP endpoint asks for credentials. The site has no auth metadata.
      const result = yield* runSecurity(
        securityInput({
          rules,
          surfaces: ["website", "mcp"],
          completed: [
            {
              category: "agent_protocols",
              score: 0,
              max_score: 15,
              checkpoints: [
                {
                  id: "4.20",
                  name: "Live MCP verification",
                  status: "partial",
                  score: 0,
                  max_score: 15,
                  reason_code: "mcp_live_authentication_required",
                  details: "x",
                  evidence: { authentication_required: true, response_status: 401 },
                },
              ],
            },
          ],
        }),
      );
      expect(auth(result)?.status).toBe("fail");
      expect(advertises(auth(result))).toEqual(["auth"]);
    }),
  );

  it.effect("passes complete metadata of a site that redirects its apex host to www", () =>
    Effect.gen(function* () {
      // The scan of https://example.com ends on https://www.example.com/. The
      // fetcher follows the same redirect for the well-known documents.
      const stub = makeStubFetcher({
        json: {
          "https://example.com/.well-known/oauth-protected-resource": {
            resource: "https://www.example.com",
            authorization_servers: ["https://auth.example.net"],
            scopes_supported: ["read"],
          },
          "https://auth.example.net/.well-known/oauth-authorization-server": {
            issuer: "https://auth.example.net",
            token_endpoint: "https://auth.example.net/token",
            code_challenge_methods_supported: ["S256"],
          },
        },
      });
      const result = yield* runSecurity(
        securityInput({
          rules,
          fetchResult: {
            final_url: "https://www.example.com/",
            original_url: "https://example.com",
            redirect_chain: ["https://example.com", "https://www.example.com/"],
            ssl_valid: true,
          },
        }),
        stub,
      );
      expect(auth(result)?.status).toBe("pass");
    }),
  );
});

describe("review: 2.9 with its own deadline", () => {
  const longText = Str.repeat("Real content about the company. ", 30);
  const contentPage = (pageUrl: string): PageResult =>
    pageResult(`<html><body><main><h1>Title</h1><p>${longText}</p></main></body></html>`, {
      final_url: pageUrl,
    });

  it.effect("does not take points for a page whose fetch ran past our deadline", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        pageSameOrigin: {
          "https://example.com/about": contentPage("https://example.com/about"),
          "https://example.com/contact": contentPage("https://example.com/contact"),
          "https://example.com/privacy": Effect.never,
        },
      });
      const fiber = yield* Effect.forkChild(
        trustPagesCheckpoint("https://example.com", "", [], stub.fetcher, checkerRules202701),
      );
      yield* TestClock.adjust(5_000);
      const result = yield* Fiber.join(fiber);
      // Two pages are verified and one is not measured: no judged page fails.
      expect([result.status, result.score, result.max_score]).not.toEqual(["partial", 2, 3]);
      expect(result.score).toBe(result.max_score);
    }),
  );
});

describe("review: ia.site-identity-schema", () => {
  const withJsonLd = (json: string): string =>
    `<html><head><script type="application/ld+json">${json}</script></head><body><main><h1>x</h1></main></body></html>`;
  const identity = (html: string) =>
    Effect.map(
      checkStructuredData(
        { url: "https://example.com", finalUrl: "https://example.com", html },
        undefined,
        checkerRules202701,
      ),
      (result) => find(result, "ia.site-identity-schema"),
    );

  it.effect("passes a WebSite node with name and url (the proposal rule)", () =>
    Effect.gen(function* () {
      const found = yield* identity(
        withJsonLd(
          '{"@context":"https://schema.org","@type":"WebSite","name":"Example","url":"https://example.com"}',
        ),
      );
      expect(found?.status).toBe("pass");
    }),
  );

  it.effect("does not pass an identity node that names another origin or a placeholder", () =>
    Effect.gen(function* () {
      const other = yield* identity(
        withJsonLd(
          '{"@context":"https://schema.org","@type":"Organization","name":"x","url":"https://other.example"}',
        ),
      );
      const placeholder = yield* identity(
        withJsonLd('{"@context":"https://schema.org","@type":"Organization","name":"x","url":"x"}'),
      );
      expect([other?.status, placeholder?.status]).toEqual(["partial", "partial"]);
    }),
  );
});

describe("review: 1.1 for an empty robots.txt", () => {
  it.effect("does not score an empty file lower than a missing file", () =>
    Effect.gen(function* () {
      const home = "<html><body><main><h1>Home</h1></main></body></html>";
      const empty = yield* runCheck("https://example.com", home, {}, robotsOnly(text("")), {
        rules: checkerRules202701,
      });
      const missing = yield* runCheck(
        "https://example.com",
        home,
        {},
        robotsOnly(text("", "text/html", 404)),
        { rules: checkerRules202701 },
      );
      expect(checkpoint(missing, "1.1").status).toBe("pass");
      expect(checkpoint(empty, "1.1").status).toBe("pass");
    }),
  );
});
