/**
 * Port of `test/isagentready/scanning/checkers/agent_protocols/mcp_test.exs`.
 * The tests call the module functions. See `discovery.test.ts` for the
 * surface assertions.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { TransportError } from "../../../src/fetch-errors.ts";
import type { JsonValue } from "../../../src/json.ts";
import { interpolate } from "../../../src/messages.ts";
import { mcpDiscovery, mcpQuality } from "../../../src/checkers/agent-protocols/mcp.ts";
import { repeat } from "../../support/text.ts";
import { baseUrl, mockFetcher } from "./case.ts";
import { siteValueLimits, truncationMarker } from "../../../src/site-values.ts";

const mcpJson = "https://example.com/.well-known/mcp.json";
const serverCard = "https://example.com/.well-known/mcp/server-card.json";

type Answers = Parameters<typeof mockFetcher>[0];

const discovery = (json: NonNullable<Answers>["json"] = {}): Effect.Effect<Checkpoint> =>
  Effect.map(
    mcpDiscovery(baseUrl, "example.com").pipe(Effect.provide(mockFetcher({ json }).layer)),
    (result) => result.checkpoint,
  );

const quality = (json: JsonValue | undefined): Effect.Effect<Checkpoint> =>
  mcpQuality(baseUrl).pipe(
    Effect.provide(mockFetcher({ json: json === undefined ? {} : { [mcpJson]: json } }).layer),
  );

const resolved = (checkpoint: Checkpoint): string =>
  interpolate(checkpoint.details, checkpoint.details_bindings ?? {});

const legacy = {
  mcpServers: { example: { url: "https://example.com/mcp", name: "example-mcp" } },
};

describe("4.4 MCP Discovery", () => {
  it.effect("pass when /.well-known/mcp.json returns valid JSON", () =>
    Effect.gen(function* () {
      const checkpoint = yield* discovery({ [mcpJson]: legacy });
      expect(checkpoint).toMatchObject({ status: "pass", score: 10, max_score: 10 });
    }),
  );

  it.effect("returns the discovery document with the checkpoint", () =>
    Effect.gen(function* () {
      const result = yield* mcpDiscovery(baseUrl, "example.com").pipe(
        Effect.provide(mockFetcher({ json: { [mcpJson]: legacy } }).layer),
      );
      expect(result.json).toEqual(legacy);
      const missing = yield* mcpDiscovery(baseUrl, "example.com").pipe(
        Effect.provide(mockFetcher().layer),
      );
      expect(missing.json).toBeNull();
    }),
  );

  it.effect("fail when endpoint not found", () =>
    Effect.gen(function* () {
      const checkpoint = yield* discovery();
      expect(checkpoint).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "mcp_discovery_missing",
        observed: {
          paths: [
            "/.well-known/mcp.json",
            "/.well-known/mcp/server-card.json",
            "/.well-known/mcp/server-cards.json",
          ],
        },
      });
      expect(checkpoint.recommendation).not.toBeNull();
      expect(checkpoint.code_example).toContain('"url": "https://example.com/mcp"');
    }),
  );

  it.effect("fail when endpoint returns error", () =>
    Effect.gen(function* () {
      const checkpoint = yield* discovery({ [mcpJson]: new TransportError({ reason: "timeout" }) });
      expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("fail when response is not a JSON object", () =>
    Effect.gen(function* () {
      expect(yield* discovery({ [mcpJson]: [1, 2, 3] })).toMatchObject({
        status: "fail",
        score: 0,
      });
    }),
  );

  it.effect("fail when response is an empty JSON object", () =>
    Effect.gen(function* () {
      expect(yield* discovery({ [mcpJson]: {} })).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("pass on SEP-1649 server card with serverInfo.name, transport and capabilities", () =>
    Effect.gen(function* () {
      const checkpoint = yield* discovery({
        [mcpJson]: {
          name: "My MCP Server",
          serverInfo: { name: "My MCP Server", version: "1.0.0" },
          transport: { type: "streamable-http", endpoint: "https://example.com/mcp" },
          capabilities: { tools: { listChanged: false } },
        },
      });
      expect(checkpoint).toMatchObject({ status: "pass", score: 10 });
      expect(resolved(checkpoint)).toContain("SEP-1649");
      expect(resolved(checkpoint)).toContain("My MCP Server");
      expect(resolved(checkpoint)).toMatch(/Document includes transport object\.$/);
      expect(checkpoint.details_bindings?.["surface_evidence"]).toEqual(["api", "mcp"]);
    }),
  );

  it.effect("names the endpoints array and the transport object in the details", () =>
    Effect.gen(function* () {
      const endpoints = [{ type: false, transport: " SSE ", url: "/mcp" }];
      const both = yield* discovery({
        [mcpJson]: {
          name: "A",
          transport: { type: "sse", url: "/mcp" },
          endpoints,
        },
      });
      expect(both.details).toMatch(/transport object and endpoints array\.$/);
      const only = yield* discovery({ [mcpJson]: { name: "A", endpoints } });
      expect(only.status).toBe("pass");
      expect(only.details).toMatch(/includes endpoints array\.$/);
      const empty = yield* discovery({ [mcpJson]: { name: "", endpoints } });
      expect(empty.status).toBe("partial");
    }),
  );

  it.effect.each([
    { name: "MCP", transport: { type: "ftp", endpoint: "https://example.com/mcp" } },
    { name: "MCP", transport: { type: "streamable-http", endpoint: "arbitrary text" } },
    { name: "MCP", transport: { type: "sse", endpoint: "javascript:alert(1)" } },
    { name: "MCP", transport: { type: "sse", endpoint: "   " } },
    { name: "MCP", endpoints: [{ type: "sse", url: "x" }, "y"] },
  ])("rejects unsupported transports and malformed endpoint forms %#", (document) =>
    Effect.gen(function* () {
      const checkpoint = yield* discovery({ [mcpJson]: document });
      expect(checkpoint.status).not.toBe("pass");
      expect(checkpoint.details_bindings?.["surface_evidence"]).toBeUndefined();
    }),
  );

  it.effect("limits the server name in the details bindings (deliberate)", () =>
    Effect.gen(function* () {
      const checkpoint = yield* discovery({
        [mcpJson]: {
          name: `${repeat("n", 1000)}\u0007`,
          transport: { type: "sse", endpoint: "/mcp" },
        },
      });
      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.details_bindings?.["name"]).toBe(
        `${repeat("n", siteValueLimits.name)}${truncationMarker}`,
      );
    }),
  );

  it.effect("partial on name-only server card without a usable transport", () =>
    Effect.gen(function* () {
      const checkpoint = yield* discovery({
        [serverCard]: { serverInfo: { name: "Fallback Server", version: "0.1.0" } },
      });
      expect(checkpoint).toMatchObject({
        status: "partial",
        score: 5,
        reason_code: "mcp_discovery_missing_fields",
        observed: { url: serverCard },
      });
      expect(resolved(checkpoint)).toContain("missing required fields");
    }),
  );

  it.effect("partial on legacy discovery with an empty endpoint URL", () =>
    Effect.gen(function* () {
      const checkpoint = yield* discovery({ [mcpJson]: { mcpServers: { empty: { url: "" } } } });
      expect(checkpoint.status).toBe("partial");
    }),
  );

  it.effect(
    "pass on legacy mcpServers map and recommends migration to an SEP-2127 server card",
    () =>
      Effect.gen(function* () {
        const checkpoint = yield* discovery({ [mcpJson]: legacy });
        expect(checkpoint).toMatchObject({ status: "pass", score: 10 });
        expect(resolved(checkpoint)).toContain("legacy");
        expect(checkpoint.recommendation).toContain("SEP-2127 server card");
      }),
  );

  it.effect("partial when JSON is present but missing name and mcpServers", () =>
    Effect.gen(function* () {
      const checkpoint = yield* discovery({ [mcpJson]: { foo: "bar" } });
      expect(checkpoint).toMatchObject({ status: "partial", score: 5 });
      expect(resolved(checkpoint)).toContain("missing required fields");
    }),
  );
});

describe("4.18 MCP server card quality", () => {
  it.effect(
    "passes when MCP server card includes identity, transport, capabilities, auth and description",
    () =>
      Effect.gen(function* () {
        const checkpoint = yield* quality({
          serverInfo: { name: "Example MCP", version: "1.0.0" },
          description: "Search and read public docs.",
          transport: { type: "streamable-http", endpoint: "https://example.com/mcp" },
          capabilities: { tools: { listChanged: false } },
          auth: { type: "oauth2" },
        });
        expect(checkpoint).toMatchObject({
          status: "pass",
          score: 15,
          max_score: 15,
          reason_code: null,
          recommendation: null,
          observed: { url: mcpJson, score: 15, issues: [] },
          details_bindings: { url: mcpJson, issues: "none" },
        });
      }),
  );

  it.effect("skips when no MCP discovery document is present", () =>
    Effect.gen(function* () {
      const checkpoint = yield* quality(undefined);
      expect(checkpoint).toMatchObject({ status: "skip", max_score: 0 });
    }),
  );

  it.effect("handles malformed nested MCP fields without crashing", () =>
    Effect.gen(function* () {
      const checkpoint = yield* quality({
        serverInfo: "Example MCP",
        transport: "streamable-http",
        authorization: "oauth2",
        capabilities: { tools: {} },
      });
      expect(checkpoint).toMatchObject({
        status: "partial",
        score: 3,
        reason_code: "mcp_server_card_incomplete",
        details_bindings: {
          issues:
            "missing server identity or version, missing transport type or endpoint, missing auth metadata, missing description or instructions",
        },
        observed: {
          issues: [
            "missing description or instructions",
            "missing auth metadata",
            "missing transport type or endpoint",
            "missing server identity or version",
          ],
        },
      });
    }),
  );

  it.effect("scores each part of the server card", () =>
    Effect.gen(function* () {
      const scoreOf = (json: JsonValue): Effect.Effect<number> =>
        Effect.map(quality(json), (checkpoint) => checkpoint.score);
      expect(yield* scoreOf({ name: "A", version: "1" })).toBe(3);
      expect(yield* scoreOf({ name: "A", serverInfo: { version: " " } })).toBe(0);
      expect(yield* scoreOf({ x: 1, mcpServers: { a: { url: "/mcp" } } })).toBe(4);
      expect(yield* scoreOf({ x: 1, capabilities: { logging: {} } })).toBe(3);
      expect(yield* scoreOf({ x: 1, authentication: ["oauth2"] })).toBe(3);
      expect(yield* scoreOf({ x: 1, securitySchemes: "bearer" })).toBe(3);
      expect(yield* scoreOf({ x: 1, auth: {} })).toBe(0);
      expect(yield* scoreOf({ x: 1, transport: { auth: { type: "x" } } })).toBe(3);
      expect(yield* scoreOf({ x: 1, authorization: { servers: ["https://a"] } })).toBe(3);
      expect(yield* scoreOf({ x: 1, usage: "Run it." })).toBe(2);
      expect(yield* scoreOf({ x: 1, serverInfo: { description: "D" } })).toBe(2);
      expect(yield* scoreOf({ x: 1, instructions: "  " })).toBe(0);
      const almost = yield* quality({
        name: "A",
        version: "1",
        transport: { type: "sse", endpoint: "/mcp" },
        capabilities: { prompts: {} },
        auth: "oauth",
      });
      expect(almost).toMatchObject({ status: "pass", score: 13 });
      expect(almost.recommendation).toBeNull();
      const partial = yield* quality({
        name: "A",
        version: "1",
        transport: { type: "sse", endpoint: "/mcp" },
        capabilities: { prompts: {} },
        description: "D",
      });
      expect(partial).toMatchObject({ status: "partial", score: 12 });
      expect(partial.recommendation).not.toBeNull();
    }),
  );

  it.effect("fails when MCP discovery document has no actionable server card metadata", () =>
    Effect.gen(function* () {
      const checkpoint = yield* quality({ metadata: { note: "placeholder" } });
      expect(checkpoint).toMatchObject({
        status: "fail",
        score: 0,
        max_score: 15,
        reason_code: "mcp_server_card_incomplete",
      });
    }),
  );
});
