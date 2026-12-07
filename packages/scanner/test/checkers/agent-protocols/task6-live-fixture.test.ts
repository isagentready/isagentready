/**
 * Port of the agent protocol part of `test/isagentready/scanning/task6_live_fixture_test.exs`.
 *
 * The Elixir test runs a full scan. The assertions on 1.3, 1.4, 1.8 and 4.21
 * need the discovery checker and the AI Catalog module of other units, so
 * this test runs the `agent_protocols` checker only. The full scan case
 * belongs to the integration of all units.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { isJsonObject } from "../../../src/json.ts";
import { checkAgentProtocols } from "../../../src/checkers/agent-protocols.ts";
import type { CategoryResult, Checkpoint } from "../../../src/checkpoint.ts";
import { sameOrigin } from "../../../src/origin.ts";
import { jsonField } from "../../../src/checkers/agent-protocols/support.ts";
import { encodeJson } from "./case.ts";
import { makeLiveFetcher, modernDiscover, modernResult, rpcError } from "./live-fetcher.ts";
import { elixirCheckerRules } from "../../../src/checker-rules.ts";

const base = "https://fixture.example";

const find = (result: CategoryResult, id: string): Checkpoint | undefined =>
  Arr.findFirst(result.checkpoints, (checkpoint) => checkpoint.id === id).pipe((option) =>
    option._tag === "Some" ? option.value : undefined,
  );

const openapiBody = encodeJson({
  openapi: "3.1.0",
  info: { title: "Fixture", version: "1.0.0" },
  paths: {
    "/health": {
      get: {
        operationId: "health",
        security: [],
        responses: {
          "200": { description: "Healthy", content: { "application/json": { schema: {} } } },
        },
      },
    },
  },
});

describe("Task 6 live fixture", () => {
  it.effect(
    "the agent protocol checker uses guarded one-shot discovery and modern read-only MCP",
    () =>
      Effect.gen(function* () {
        const live = makeLiveFetcher({
          json: {
            [`${base}/.well-known/mcp.json`]: {
              serverInfo: { name: "Fixture MCP", version: "1.0.0" },
              transport: { type: "streamable-http", endpoint: "/mcp" },
              capabilities: { tools: {}, resources: {} },
            },
          },
          textSameOrigin: {
            [`${base}/openapi.json`]: {
              body: openapiBody,
              status: 200,
              content_type: "application/json",
              headers: { "content-type": "application/json" },
              final_url: `${base}/openapi.json`,
            },
          },
        });
        const final = (body: ReturnType<typeof modernResult>) => ({
          ...body,
          final_url: `${base}/mcp`,
        });
        live.post("server/discover", final(modernDiscover({ tools: {}, resources: {} })));
        live.post(
          "tools/list",
          final(
            modernResult(2, {
              tools: [
                {
                  name: "search",
                  description: "Search public fixture documentation",
                  inputSchema: { type: "object", properties: {} },
                },
              ],
            }),
          ),
        );
        live.post("resources/list", final(modernResult(3, { resources: [] })));
        live.otherwise({ ...rpcError(4, -32_601, 404), final_url: `${base}/mcp` });
        live.page(`${base}/health`, {
          status: 200,
          body: '{"status":"ok"}',
          headers: { "content-type": "application/json" },
          final_url: `${base}/health`,
        });
        const result = yield* checkAgentProtocols({
          url: base,
          requestedUrl: base,
          finalUrl: base,
          html: "<html><head><title>Fixture</title></head><body><main><h1>Fixture</h1></main></body></html>",
          headers: {
            "content-type": "text/html",
            link: '</.well-known/ai-catalog.json>; rel="ai-catalog"',
          },
          pageStatus: 200,
          surfaces: ["website"],
          apiEndpoint: null,
          fetchResult: { final_url: base, original_url: base, redirect_chain: [], ssl_valid: true },
          completed: [],
          rules: elixirCheckerRules("2026-10-30"),
        }).pipe(Effect.provide(live.layer));

        expect(find(result, "4.19")?.status).toBe("pass");
        expect(find(result, "4.20")?.status).toBe("pass");
        const methods = live.methods();
        expect(Arr.take(methods, 3)).toEqual(["server/discover", "tools/list", "resources/list"]);
        expect(methods.length).toBe(4);
        const invalid = methods[3];
        expect(
          typeof invalid === "string" && Str.startsWith(invalid, "isagentready/invalid-"),
        ).toBe(true);
        expect(live.stub.count("fetchTextSameOrigin", `${base}/openapi.json`)).toBe(1);
        expect(live.stub.count("fetchText", `${base}/openapi.json`)).toBe(0);
        expect(live.gets).toEqual([`${base}/health`]);
        expect(Arr.filter(live.stub.calls, (call) => call.operation === "fetchPage")).toEqual([]);
        for (const call of live.stub.calls) {
          if (call.operation === "fetchTextSameOrigin" || call.operation === "fetchJsonResponse") {
            expect(sameOrigin(base, call.url)).toBe(true);
          }
        }
        for (const post of live.posts) {
          expect(sameOrigin(base, post.url)).toBe(true);
          expect(post.options.headers).toEqual([
            ["mcp-protocol-version", "2026-07-28"],
            ["mcp-method", jsonField(post.payload, "method")],
          ]);
          const params = jsonField(post.payload, "params");
          const meta = isJsonObject(params) ? jsonField(params, "_meta") : undefined;
          expect(meta).toMatchObject({ "io.modelcontextprotocol/protocolVersion": "2026-07-28" });
        }
      }),
  );
});
