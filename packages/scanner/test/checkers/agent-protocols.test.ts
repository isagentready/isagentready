/**
 * Port of `test/isagentready/scanning/checkers/agent_protocol_checker_test.exs`.
 *
 * The extended unit ports nine protocol modules. The tests that read their
 * checkpoints use fake modules that record their inputs, so these tests
 * check the composition: the order, the stages, the budgets and what each
 * module receives. The pull request lists the assertions on the content of
 * those checkpoints.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { CheckerInput } from "../../src/checker.ts";
import type { CategoryResult, Checkpoint } from "../../src/checkpoint.ts";
import {
  checkAgentProtocols,
  applyFinalSurfacesWith,
  type AgentProtocolsTiming,
  defaultTiming,
} from "../../src/checkers/agent-protocols.ts";
import {
  type JsonObject,
  notPortedCheckpoint,
  notPortedModules,
  type ProtocolModules,
} from "../../src/checkers/agent-protocols/module.ts";
import type { Fetcher, TextResult } from "../../src/fetcher.ts";
import type { JsonValue } from "../../src/json.ts";
import type * as Layer from "effect/Layer";
import {
  baseUrl,
  emptyHtml,
  encodeJson,
  headers,
  mockFetcher,
  url,
} from "./agent-protocols/case.ts";
import { makeLiveFetcher, response, rpcError } from "./agent-protocols/live-fetcher.ts";
import { elixirCheckerRules } from "../../src/checker-rules.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";

const input = (overrides: Partial<CheckerInput> = {}): CheckerInput => ({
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
  rules: elixirCheckerRules("2026-10-30"),
  ...overrides,
});

type JsonAnswers = NonNullable<NonNullable<Parameters<typeof mockFetcher>[0]>["json"]>;

const run = (
  layer: Layer.Layer<Fetcher>,
  overrides: Partial<CheckerInput> = {},
  modules: ProtocolModules = notPortedModules,
  timing: AgentProtocolsTiming = defaultTiming,
): Effect.Effect<CategoryResult> =>
  checkAgentProtocols(input(overrides), modules, timing).pipe(Effect.provide(layer));

const withJson = (
  json: JsonAnswers,
  overrides: Partial<CheckerInput> = {},
): Effect.Effect<CategoryResult> => run(mockFetcher({ json }).layer, overrides);

const find = (result: CategoryResult, id: string): Checkpoint => {
  const checkpoint = Arr.findFirst(result.checkpoints, (item) => item.id === id);
  if (checkpoint._tag === "None") {
    expect.unreachable(`no checkpoint ${id}`);
  }
  return checkpoint._tag === "Some" ? checkpoint.value : notPortedCheckpoint(id, 0);
};

const ids = [
  "4.1",
  "4.3",
  "4.4",
  "4.5",
  "4.6",
  "4.7",
  "4.9",
  "4.10",
  "4.11",
  "4.12",
  "4.13",
  "4.14",
  "4.15",
  "4.16",
  "4.17",
  "4.18",
  "4.19",
  "4.20",
  "4.21",
  "4.22",
  "4.23",
  "4.24",
  "4.25",
  "4.26",
  "4.27",
  "4.28",
  "4.29",
  "4.30",
];

const mcpCard: JsonObject = {
  serverInfo: { name: "Example", version: "1.0" },
  transport: { type: "streamable-http", endpoint: "https://example.com/mcp" },
  capabilities: { tools: {}, resources: {} },
};

describe("the stub of a module that is not ported", () => {
  it("gives a skip with the skip reason not_ported", () => {
    expect(notPortedModules.apiHygiene.rateLimitHeaders([])).toMatchObject({
      id: "4.23",
      status: "skip",
      score: 0,
      max_score: 5,
      evidence: { skip_reason: "not_ported" },
    });
  });
});

describe("check/4 structure", () => {
  it.effect("returns registered checkpoints with stable numeric IDs and explicit skips", () =>
    Effect.gen(function* () {
      const result = yield* run(mockFetcher().layer);
      expect(result.category).toBe("agent_protocols");
      expect(Arr.map(result.checkpoints, (checkpoint) => checkpoint.id)).toEqual(ids);
      const own = Arr.filter(result.checkpoints, (checkpoint) =>
        [
          "4.1",
          "4.3",
          "4.4",
          "4.5",
          "4.6",
          "4.7",
          "4.9",
          "4.10",
          "4.17",
          "4.18",
          "4.19",
          "4.20",
          "4.25",
        ].includes(checkpoint.id),
      );
      expect(
        Arr.map(own, ({ id, name, status, score, max_score }) => ({
          id,
          name,
          status,
          score,
          max_score,
        })),
      ).toEqual([
        { id: "4.1", name: "WebMCP Declarative API", status: "fail", score: 0, max_score: 25 },
        { id: "4.3", name: "A2A Agent Card", status: "fail", score: 0, max_score: 25 },
        { id: "4.4", name: "MCP Discovery", status: "fail", score: 0, max_score: 10 },
        { id: "4.5", name: "OpenAPI / API documentation", status: "fail", score: 0, max_score: 20 },
        { id: "4.6", name: "agents.json", status: "fail", score: 0, max_score: 10 },
        { id: "4.7", name: "Declarative Form Quality", status: "skip", score: 0, max_score: 0 },
        { id: "4.9", name: "Interactive Surface Coverage", status: "skip", score: 0, max_score: 0 },
        { id: "4.10", name: "API Catalog (RFC 9727)", status: "fail", score: 0, max_score: 10 },
        {
          id: "4.17",
          name: "OpenAPI actionability quality",
          status: "skip",
          score: 0,
          max_score: 0,
        },
        { id: "4.18", name: "MCP server card quality", status: "skip", score: 0, max_score: 0 },
        { id: "4.19", name: "Live OpenAPI verification", status: "skip", score: 0, max_score: 0 },
        { id: "4.20", name: "Live MCP verification", status: "skip", score: 0, max_score: 0 },
        { id: "4.25", name: "MCP Apps UI resources", status: "skip", score: 0, max_score: 0 },
      ]);
      for (const checkpoint of result.checkpoints) {
        expect(checkpoint).toHaveProperty("recommendation");
        expect(checkpoint.details).not.toBe("");
      }
    }),
  );

  it.effect(
    "all checkpoint IDs are unique within the category (regression: timeout sentinel collision)",
    () =>
      Effect.gen(function* () {
        const result = yield* run(mockFetcher().layer);
        expect(new Set(Arr.map(result.checkpoints, (checkpoint) => checkpoint.id)).size).toBe(28);
      }),
  );

  it.effect("a crash in one probe becomes its own timeout checkpoint and keeps the others", () =>
    Effect.gen(function* () {
      const stub = mockFetcher({
        json: {
          "https://example.com/.well-known/agent-card.json": Effect.die("agent card probe crashed"),
        },
      });
      const result = yield* run(stub.layer);
      expect(Arr.map(result.checkpoints, (checkpoint) => checkpoint.id)).toEqual(ids);
      expect(find(result, "4.3")).toMatchObject({
        name: "Endpoint check timed out",
        status: "fail",
        max_score: 25,
        reason_code: "check_timed_out",
      });
      expect(find(result, "4.4").name).toBe("MCP Discovery");
      expect(find(result, "4.5").name).toBe("OpenAPI / API documentation");
    }),
  );

  it.effect("score is the sum of all checkpoint scores", () =>
    Effect.gen(function* () {
      const result = yield* withJson({
        "https://example.com/.well-known/agents.json": { agents: [{ endpoint: "/a" }] },
      });
      const sum = (key: "score" | "max_score"): number =>
        Arr.reduce(result.checkpoints, 0, (total, checkpoint) => total + checkpoint[key]);
      expect(result.score).toBe(sum("score"));
      expect(result.score).toBe(10);
      expect(result.max_score).toBe(sum("max_score"));
      expect(Arr.some(result.checkpoints, (checkpoint) => checkpoint.id === "4.unknown")).toBe(
        false,
      );
    }),
  );

  it.effect("reuses the 4.3 Agent Card for AP2 scoring", () =>
    Effect.gen(function* () {
      const card = {
        name: "Example Agent",
        description: "Example",
        version: "1.0.0",
        capabilities: { payments: true },
        supportedInterfaces: [
          { url: "https://example.com/a2a", protocolBinding: "HTTP+JSON", protocolVersion: "1.0" },
        ],
      };
      const stub = mockFetcher({
        json: { "https://example.com/.well-known/agent-card.json": card },
      });
      const seen: Array<JsonValue> = [];
      const modules: ProtocolModules = {
        ...notPortedModules,
        commerce: {
          ...notPortedModules.commerce,
          isSite: () => true,
          ap2: (a2a, commerce) => {
            seen.push(a2a, commerce);
            return notPortedCheckpoint("4.16", 5);
          },
        },
      };
      const result = yield* run(stub.layer, {}, modules);
      expect(find(result, "4.3").status).toBe("pass");
      expect(seen).toEqual([card, true]);
      expect(stub.count("fetchJson", "https://example.com/.well-known/agent-card.json")).toBe(1);
    }),
  );

  it.effect("reuses the 4.5 OpenAPI fetch for actionability scoring", () =>
    Effect.gen(function* () {
      const openapiUrl = "https://example.com/openapi.json";
      const body = encodeJson({
        openapi: "3.1.0",
        info: { title: "API", version: "1.0.0" },
        paths: {
          "/items": {
            get: {
              operationId: "listItems",
              summary: "List items",
              responses: {
                "200": {
                  description: "Items",
                  content: { "application/json": { schema: { type: "object" } } },
                },
              },
            },
          },
        },
      });
      const text: Record<string, TextResult> = {
        [openapiUrl]: {
          body,
          status: 200,
          content_type: "application/json",
          headers: {},
          final_url: openapiUrl,
        },
      };
      const stub = mockFetcher({ text });
      const result = yield* run(stub.layer);
      expect(find(result, "4.5").status).toBe("pass");
      expect(find(result, "4.17").status).toBe("partial");
      expect(stub.count("fetchTextSameOrigin", openapiUrl)).toBe(1);
      expect(stub.count("fetchText", openapiUrl)).toBe(0);
    }),
  );

  it.effect("commerce evidence from the page or an earlier surface sets the commerce maximum", () =>
    Effect.gen(function* () {
      const flags: Array<boolean> = [];
      const record = (id: string) => (_baseUrl: string, commerce: boolean) => {
        flags.push(commerce);
        return Effect.succeed(notPortedCheckpoint(id, commerce ? 5 : 0));
      };
      const modules: ProtocolModules = {
        ...notPortedModules,
        commerce: {
          ...notPortedModules.commerce,
          x402: record("4.12"),
          mpp: record("4.13"),
          ucp: record("4.14"),
          acp: record("4.15"),
        },
      };
      yield* run(mockFetcher().layer, { surfaces: ["website", "commerce"] }, modules);
      expect(flags).toEqual([true, true, true, true]);
      flags.length = 0;
      yield* run(mockFetcher().layer, {}, modules);
      expect(flags).toEqual([false, false, false, false]);
    }),
  );

  it.effect("4.27 uses the probe only for a commerce surface", () =>
    Effect.gen(function* () {
      const modules = (surfaces: ReadonlyArray<string>): ProtocolModules => ({
        ...notPortedModules,
        agentCheckout: {
          probe: () => Effect.succeed(() => notPortedCheckpoint("4.27", 5)),
          notCommerce: () => notPortedCheckpoint("4.27", 0),
        },
        agentTaskAccess: {
          check: (taskSurfaces) => {
            expect(taskSurfaces).toEqual(surfaces);
            return notPortedCheckpoint("4.29", 5);
          },
        },
      });
      const commerce = yield* run(
        mockFetcher().layer,
        { surfaces: ["website", "commerce"] },
        modules(["website", "commerce"]),
      );
      expect(find(commerce, "4.27").max_score).toBe(5);
      const plain = yield* run(mockFetcher().layer, {}, modules(["website"]));
      expect(find(plain, "4.27").max_score).toBe(0);
    }),
  );

  it.effect("passes the docs link, the docs pages and the page availability to the modules", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const docsPage = { url: "https://example.com/docs", status: 200, html: "<h1>Docs</h1>" };
      const modules: ProtocolModules = {
        ...notPortedModules,
        apiHygiene: {
          ...notPortedModules.apiHygiene,
          docsLinkUrl: () => "https://example.com/docs",
          docsDiscoverability: (_doc, _headers, pageUrl, apiSurface, pageAvailable) => {
            calls.push(`4.24 ${pageUrl} ${apiSurface} ${pageAvailable}`);
            return notPortedCheckpoint("4.24", 5);
          },
        },
        docsAnswer: {
          probe: (docsUrl, siteUrl) => {
            calls.push(`probe ${docsUrl} ${siteUrl}`);
            return Effect.succeed([docsPage]);
          },
          checkpoint: (docsLink, pages) => {
            calls.push(`4.30 ${docsLink?.id} ${pages.length}`);
            return notPortedCheckpoint("4.30", 10);
          },
        },
        sdkCli: {
          probe: (_baseUrl, docsUrl) => {
            calls.push(`sdk ${docsUrl}`);
            return Effect.succeed((home, pages) => {
              calls.push(`4.28 ${home === emptyHtml} ${pages.length}`);
              return notPortedCheckpoint("4.28", 5);
            });
          },
          withoutSources: () => notPortedCheckpoint("4.28", 5),
        },
      };
      yield* run(mockFetcher().layer, { pageStatus: 0 }, modules);
      expect(calls.sort()).toEqual(
        [
          `4.24 ${url} false false`,
          "4.28 true 1",
          "4.30 4.24 1",
          `probe https://example.com/docs ${url}`,
          "sdk https://example.com/docs",
        ].sort(),
      );
    }),
  );

  it.effect("a timed out docs or SDK probe gives its timeout result", () =>
    Effect.gen(function* () {
      const modules: ProtocolModules = {
        ...notPortedModules,
        docsAnswer: { ...notPortedModules.docsAnswer, probe: () => Effect.die("docs") },
        sdkCli: {
          probe: () => Effect.die("sdk"),
          withoutSources: () => notPortedCheckpoint("4.28", 3),
        },
        nlweb: { probe: () => Effect.die("nlweb") },
      };
      const result = yield* run(mockFetcher().layer, {}, modules);
      expect(find(result, "4.30")).toMatchObject({
        name: "Endpoint check timed out",
        max_score: 10,
      });
      expect(find(result, "4.28").max_score).toBe(3);
      expect(find(result, "4.26")).toMatchObject({
        name: "Endpoint check timed out",
        max_score: 0,
      });
    }),
  );
});

describe("timeout maxima", () => {
  it.effect("a timed out commerce probe keeps the commerce maximum of the page", () =>
    Effect.gen(function* () {
      const dying: ProtocolModules = {
        ...notPortedModules,
        commerce: { ...notPortedModules.commerce, x402: () => Effect.die("x402") },
      };
      const plain = yield* run(mockFetcher().layer, {}, dying);
      expect(find(plain, "4.12")).toMatchObject({ name: "Endpoint check timed out", max_score: 0 });
      const shop = yield* run(mockFetcher().layer, { surfaces: ["website", "commerce"] }, dying);
      expect(find(shop, "4.12")).toMatchObject({ name: "Endpoint check timed out", max_score: 5 });
    }),
  );
});

describe("base URL extraction", () => {
  it.effect.each([
    ["https://example.com/blog/post/123", "https://example.com/.well-known/mcp.json"],
    ["https://example.com:8443/app", "https://example.com:8443/.well-known/mcp.json"],
    ["http://example.com/page", "http://example.com/.well-known/mcp.json"],
  ])("finds the discovery document of %s", ([pageUrl, mcpUrl]) =>
    Effect.gen(function* () {
      const result = yield* withJson(
        { [mcpUrl ?? ""]: { mcpServers: { test: { url: "https://example.com/mcp" } } } },
        { url: pageUrl ?? "" },
      );
      expect(find(result, "4.4").status).toBe("pass");
    }),
  );
});

describe("full scan with no protocols", () => {
  it.effect("returns score 0 when site implements nothing", () =>
    Effect.gen(function* () {
      const result = yield* run(mockFetcher().layer);
      expect(result.score).toBe(0);
      const own = Arr.filter(result.checkpoints, (checkpoint) => checkpoint.name !== "Not ported");
      // Base 90 (4.1, 4.3 to 4.6) and 4.10 (10). The modules of the extended unit add 35.
      expect(Arr.reduce(own, 0, (total, checkpoint) => total + checkpoint.max_score)).toBe(100);
      expect(
        Arr.every(
          Arr.filter(own, (checkpoint) => checkpoint.max_score > 0),
          (checkpoint) => checkpoint.status === "fail",
        ),
      ).toBe(true);
    }),
  );
});

describe("full scan with all protocols", () => {
  it.effect("returns base score 90 when site implements all 5 base protocols", () =>
    Effect.gen(function* () {
      const openapiUrl = "https://example.com/openapi.json";
      const stub = mockFetcher({
        json: {
          "https://example.com/.well-known/agent.json": {
            name: "Example Agent",
            description: "An AI agent",
            url: "https://example.com/agent",
            version: "1.0.0",
            capabilities: { streaming: true },
            supportedInterfaces: [
              {
                url: "https://example.com/api/v1",
                protocolBinding: "HTTP+JSON",
                protocolVersion: "1.0",
              },
            ],
          },
          "https://example.com/.well-known/mcp.json": {
            mcpServers: { example: { url: "https://example.com/mcp", name: "example-mcp" } },
          },
          "https://example.com/.well-known/agents.json": { agents: [{ endpoint: "/api/agent" }] },
        },
        text: {
          [openapiUrl]: {
            body: encodeJson({ openapi: "3.1.0", info: { title: "API" } }),
            status: 200,
            content_type: "application/json",
            headers: {},
            final_url: openapiUrl,
          },
        },
      });
      const result = yield* run(stub.layer, {
        html: '<html><head></head><body><form toolname="search" tooldescription="Search our catalog"><input type="text" name="q"></form></body></html>',
      });
      const base = Arr.filter(result.checkpoints, (checkpoint) =>
        ["4.1", "4.3", "4.4", "4.5", "4.6"].includes(checkpoint.id),
      );
      expect(Arr.every(base, (checkpoint) => checkpoint.status === "pass")).toBe(true);
      expect(Arr.reduce(base, 0, (total, checkpoint) => total + checkpoint.score)).toBe(90);
    }),
  );
});

describe("CMS false positive prevention", () => {
  const cmsJson: JsonObject = {
    contentLink: { id: 213_359, workId: 0 },
    name: "404 - Niet gevonden",
    language: { link: "/404/", displayName: "Nederlands", name: "nl" },
    existingLanguages: [{ link: "/404/", name: "nl" }],
    contentType: ["Page", "VattenfallHttpErrorPage"],
    parentLink: { id: 151_668, url: "/" },
    url: "/404/",
    category: [],
    header: "Deze pagina hebben we niet (meer)",
    layoutBlocks: [],
    moduleStep: "",
    subComponent: "",
  };
  const { name: _name, ...cmsNoName } = cmsJson;

  it.effect("4.3 fails when response is CMS page data with name/url but no valid A2A fields", () =>
    Effect.gen(function* () {
      const result = yield* withJson({ "https://example.com/.well-known/agent.json": cmsJson });
      expect(find(result, "4.3")).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("4.4 fails when response has no name and no valid mcpServers", () =>
    Effect.gen(function* () {
      const result = yield* withJson({
        "https://example.com/.well-known/mcp.json": cmsNoName,
        "https://example.com/.well-known/mcp/server-card.json": cmsNoName,
        "https://example.com/.well-known/mcp/server-cards.json": cmsNoName,
      });
      expect(["partial", "fail"]).toContain(find(result, "4.4").status);
      expect(find(result, "4.4").score).toBeLessThan(10);
    }),
  );

  it.effect("4.6 fails when response is CMS page data without agents array", () =>
    Effect.gen(function* () {
      const result = yield* withJson({
        "https://example.com/.well-known/agents.json": cmsJson,
        "https://example.com/agents.json": cmsJson,
      });
      expect(find(result, "4.6")).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("all agent protocol checks fail when CMS returns page data for every endpoint", () =>
    Effect.gen(function* () {
      const json: Record<string, JsonValue> = {};
      for (const path of [
        "/.well-known/agent.json",
        "/.well-known/agent-card.json",
        "/.well-known/mcp.json",
        "/.well-known/mcp/server-card.json",
        "/.well-known/mcp/server-cards.json",
        "/.well-known/agents.json",
        "/agents.json",
      ]) {
        json[baseUrl + path] = cmsNoName;
      }
      const result = yield* withJson(json);
      for (const id of ["4.3", "4.6"]) {
        expect(find(result, id)).toMatchObject({ status: "fail", score: 0 });
      }
      expect(find(result, "4.4").score).toBeLessThan(10);
    }),
  );
});

describe("4.20 and 4.25 timing", () => {
  const mcpJson = { "https://example.com/.well-known/mcp.json": mcpCard };

  const server = (): ReturnType<typeof makeLiveFetcher> => {
    const live = makeLiveFetcher({ json: mcpJson });
    // The default probe method has a random suffix, so every other method
    // gets method-not-found, as in the Elixir test fetcher.
    live.otherwise(rpcError(4, -32_601));
    live.post(
      "initialize",
      response({
        jsonrpc: "2.0",
        id: 1,
        result: { protocolVersion: "2025-06-18", capabilities: { tools: {}, resources: {} } },
      }),
    );
    live.post(
      "tools/list",
      response({
        jsonrpc: "2.0",
        id: 2,
        result: {
          tools: [
            {
              name: "chart",
              description: "Show a sales chart",
              inputSchema: { type: "object", properties: {} },
              _meta: { ui: { resourceUri: "ui://charts/view" } },
            },
          ],
        },
      }),
    );
    live.post("resources/list", response({ jsonrpc: "2.0", id: 3, result: { resources: [] } }));
    live.post(
      "resources/read",
      response({
        jsonrpc: "2.0",
        id: 5,
        result: {
          contents: [
            {
              uri: "ui://charts/view",
              mimeType: "text/html;profile=mcp-app",
              text: "<p>chart</p>",
            },
          ],
        },
      }),
    );
    return live;
  };

  it.live("4.25 reads the UI resource after 4.20 passes", () =>
    Effect.gen(function* () {
      const live = server();
      const result = yield* run(live.layer);
      expect(find(result, "4.20").status).toBe("pass");
      expect(find(result, "4.25")).toMatchObject({ status: "pass", score: 10 });
      expect(live.methods()).toContain("resources/read");
    }),
  );

  it.live("a slow resources/read times out 4.25 only and 4.20 keeps its pass", () =>
    Effect.gen(function* () {
      const live = server();
      live.delay("resources/read", 1_000);
      const result = yield* run(live.layer, {}, notPortedModules, {
        ...defaultTiming,
        stageTimeout: 1_500,
        mcpAppsTimeout: 300,
      });
      expect(find(result, "4.20")).toMatchObject({ status: "pass", score: 10 });
      expect(find(result, "4.25")).toMatchObject({
        name: "Endpoint check timed out",
        status: "fail",
        max_score: 10,
        reason_code: "check_timed_out",
      });
    }),
  );

  it.live("stage 2 gets only the time that is left before the category deadline", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher({
        json: {
          ...mcpJson,
          "https://example.com/.well-known/agent-card.json": Effect.delay(
            Effect.succeed({ name: "x" }),
            800,
          ),
        },
      });
      live.delay("initialize", 2_000);
      const started = yield* Clock.currentTimeMillis;
      const result = yield* run(live.layer, {}, notPortedModules, {
        ...defaultTiming,
        stageTimeout: 1_000,
        categoryDeadline: 1_200,
      });
      // Without the deadline the run takes 2 000 ms (the initialize delay). The
      // bound sits between 1 200 and 2 000, with room for timers on a busy machine.
      expect((yield* Clock.currentTimeMillis) - started).toBeLessThan(1_900);
      expect(find(result, "4.20").name).toBe("Endpoint check timed out");
      expect(find(result, "4.25")).toMatchObject({ status: "skip", max_score: 0 });
      expect(find(result, "4.4").status).toBe("pass");
    }),
  );

  it.live("a stage 2 timeout fails 4.20 and 4.25 skips without a read", () =>
    Effect.gen(function* () {
      const live = server();
      live.delay("initialize", 2_000);
      const result = yield* run(live.layer, {}, notPortedModules, {
        ...defaultTiming,
        stageTimeout: 500,
      });
      expect(find(result, "4.20")).toMatchObject({
        name: "Endpoint check timed out",
        max_score: 10,
      });
      expect(find(result, "4.25")).toMatchObject({ status: "skip", max_score: 0 });
      expect(live.methods()).not.toContain("resources/read");
    }),
  );

  it.live("4.25 times out when less than 250 ms are left", () =>
    Effect.gen(function* () {
      const live = server();
      live.delay("server/discover", 900);
      const result = yield* run(live.layer, {}, notPortedModules, {
        ...defaultTiming,
        categoryDeadline: 1_100,
      });
      expect(find(result, "4.20").status).toBe("pass");
      expect(find(result, "4.25").name).toBe("Endpoint check timed out");
      expect(live.methods()).not.toContain("resources/read");
    }),
  );
});

describe("apply_final_surfaces/2", () => {
  const modules: ProtocolModules = {
    ...notPortedModules,
    agentTaskAccess: {
      check: (surfaces, mcpLive, sdkCli) => ({
        ...notPortedCheckpoint("4.29", 5),
        score: surfaces.length,
        observed: { surfaces: [...surfaces], mcp: mcpLive?.id ?? null, sdk: sdkCli?.id ?? null },
      }),
    },
  };

  it("builds 4.29 again from the final surfaces and sums the scores", () => {
    const result: CategoryResult = {
      category: "agent_protocols",
      score: 1,
      max_score: 15,
      checkpoints: [
        { ...notPortedCheckpoint("4.20", 10), score: 1 },
        notPortedCheckpoint("4.28", 5),
        notPortedCheckpoint("4.29", 0),
      ],
    };
    const updated = applyFinalSurfacesWith(modules)(result, ["website", "auth"]);
    expect(updated.checkpoints[2]?.observed).toEqual({
      surfaces: ["website", "auth"],
      mcp: "4.20",
      sdk: "4.28",
    });
    expect(updated).toMatchObject({ score: 3, max_score: 20 });
  });

  it("keeps a result without 4.29 or of another category", () => {
    const error: CategoryResult = {
      category: "agent_protocols",
      score: 0,
      max_score: 0,
      checkpoints: [],
    };
    expect(applyFinalSurfacesWith(modules)(error, ["auth"])).toBe(error);
    const other: CategoryResult = {
      category: "security",
      score: 0,
      max_score: 5,
      checkpoints: [notPortedCheckpoint("4.29", 5)],
    };
    expect(applyFinalSurfacesWith(modules)(other, ["auth"])).toBe(other);
  });
});

describe("4.1 relative script sources", () => {
  const pageUrl = "https://www.example.com/shop/";
  const script: TextResult = {
    body: "document.modelContext.registerTool({name: 'lookup_page', description: 'Look up a page', execute: async () => ({})})",
    status: 200,
    content_type: "application/javascript",
    headers: {},
    final_url: "",
  };
  const page = {
    url: pageUrl,
    finalUrl: pageUrl,
    html: '<html><head><script src="agent-tools.js"></script></head><body></body></html>',
  };
  const layer = () =>
    mockFetcher({ text: { "https://www.example.com/shop/agent-tools.js": script } }).layer;

  it.effect("reads a script that the page names relative to its own path under 2027-01", () =>
    Effect.gen(function* () {
      const result = yield* run(layer(), { ...page, rules: checkerRules202701 });
      expect(find(result, "4.1").status).toBe("pass");
    }),
  );

  it.effect("keeps the Elixir result under the Elixir rules", () =>
    Effect.gen(function* () {
      const result = yield* run(layer(), page);
      expect(find(result, "4.1").status).not.toBe("pass");
    }),
  );
});
