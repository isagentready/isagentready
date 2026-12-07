import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { McpSession } from "../../../src/checkers/agent-protocols/module.ts";
import { nlweb, nlwebQuery } from "../../../src/checkers/agent-protocols/nlweb.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { InvalidJson } from "../../../src/fetch-errors.ts";
import type { FetcherOperation, JsonResponse } from "../../../src/fetcher.ts";
import type { JsonValue } from "../../../src/json.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";

const base = "https://example.com";
const askUrl = "https://example.com/ask?query=what+does+this+site+offer&streaming=false";

const json = (body: JsonValue, contentType = "application/json"): JsonResponse => ({
  status: 200,
  headers: { "content-type": contentType },
  final_url: "https://example.com/ask",
  body,
});

const session = (tools: ReadonlyArray<Readonly<Record<string, JsonValue>>>): McpSession => ({
  base_url: base,
  endpoint: "https://example.com/mcp",
  era: "modern",
  headers: [],
  tools,
  resources: [],
});

const run = (
  response: JsonResponse | InvalidJson | undefined,
  mcpSession: McpSession | null,
  unsupported: ReadonlyArray<FetcherOperation> = [],
): Effect.Effect<Checkpoint> =>
  Effect.gen(function* () {
    const builder = yield* nlweb.probe(base);
    return builder(mcpSession);
  }).pipe(
    Effect.provide(
      makeStubFetcher({
        jsonResponse: response === undefined ? {} : { [askUrl]: response },
        unsupported,
      }).layer,
    ),
  );

describe("NLWeb (4.26)", () => {
  it.effect("sends one GET to /ask with a fixed query and no streaming", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher();
      yield* nlweb.probe(base).pipe(Effect.provide(stub.layer));

      expect(stub.calls).toEqual([{ operation: "fetchJsonResponse", url: askUrl }]);
      const query = new URL(askUrl).searchParams;
      expect(query.get("query")).toBe(nlwebQuery);
      expect(query.get("streaming")).toBe("false");
    }),
  );

  it.effect(
    "/ask-only is partial while both /ask and a listed MCP ask tool cover both surfaces",
    () =>
      Effect.gen(function* () {
        const response = json({
          query_id: "1",
          results: [
            {
              url: "https://example.com/a",
              name: "A",
              schema_object: { "@type": "Article", name: "A" },
            },
          ],
        });
        const checkpoint = yield* run(response, null);

        expect(checkpoint.id).toBe("4.26");
        expect(checkpoint.status).toBe("partial");
        expect(checkpoint.score).toBe(0);
        expect(checkpoint.max_score).toBe(0);
        expect(checkpoint.reason_code).toBe("nlweb_http_ask_only");
        expect(checkpoint.observed).toEqual({
          url: askUrl,
          http_status: 200,
          streaming: false,
          result_count: 1,
          mcp_ask_tool: false,
        });
        expect(checkpoint.details).toBe(
          "GET /ask returned schema.org results, but no verified MCP session lists an ask tool.",
        );

        const both = yield* run(response, session([{ name: "ask" }]));
        expect(both.status).toBe("pass");
        expect(both.reason_code).toBeNull();
        expect(both.recommendation).toBeNull();
        expect(both.code_example).toBeNull();
        expect(both.evidence).toEqual({
          url: askUrl,
          http_status: 200,
          streaming: false,
          result_count: 1,
          mcp_ask_tool: true,
          query: nlwebQuery,
          mcp_tool_called: false,
          equivalent_ask_behavior: "unknown",
          task_success: "unknown",
        });
        expect(both.details_bindings).toEqual({
          query: nlwebQuery,
          result_count: "1",
          streaming: "false",
        });
      }),
  );

  it.effect("reads results from a streamed answer and notes the streaming", () =>
    Effect.gen(function* () {
      const body =
        'data: {"message_type": "begin-nlweb-response"}\n\ndata: {"message_type": "result_batch", "results": [{"@type": "Product", "name": "Shoe"}]}\n\n';
      const checkpoint = yield* run(json(body, "text/event-stream"), null);

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.observed).toMatchObject({ streaming: true, result_count: 1 });
    }),
  );

  it.effect("a streamed answer without results is no JSON answer", () =>
    Effect.gen(function* () {
      const body = 'data: {"message_type": "end"}\ndata: not json\nevent: x\n';
      const checkpoint = yield* run(json(body, "Text/Event-Stream; charset=utf-8"), null);

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.observed).toMatchObject({ streaming: true, result_count: 0 });
    }),
  );

  it.effect("is partial when the JSON answer has no schema.org results", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(json({ results: [{ title: "plain" }] }), null);

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.reason_code).toBe("nlweb_results_not_schema_org");
    }),
  );

  it.effect("checks only the first five results", () =>
    Effect.gen(function* () {
      const item = { "@type": ["Thing"] };
      const sixthPlain = yield* run(
        json({ results: [item, item, item, item, item, { title: "plain" }] }),
        null,
      );
      const fifthPlain = yield* run(
        json({ results: [item, item, item, item, { schema_object: "x" }] }),
        null,
      );
      const empty = yield* run(json({ results: [] }), null);

      expect(sixthPlain.reason_code).toBe("nlweb_http_ask_only");
      expect(sixthPlain.observed).toMatchObject({ result_count: 6 });
      expect(fifthPlain.reason_code).toBe("nlweb_results_not_schema_org");
      expect(empty.reason_code).toBe("nlweb_results_not_schema_org");
    }),
  );

  it.effect("is partial when only the MCP server lists an ask tool", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        undefined,
        session([{ name: "ask_nlweb", description: "Ask the site" }]),
      );

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.reason_code).toBe("nlweb_mcp_ask_only");
      expect(checkpoint.observed).toMatchObject({ mcp_ask_tool: true });
    }),
  );

  it.effect("fails when there is no ask endpoint and no ask tool", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        { status: 404, headers: {}, final_url: "https://example.com/ask", body: {} },
        session([{ name: "search" }]),
      );

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.reason_code).toBe("nlweb_ask_missing");
      expect(checkpoint.observed).toMatchObject({ http_status: 404 });
      expect(checkpoint.details).toBe(
        "No NLWeb ask endpoint answered at /ask and no MCP ask tool.",
      );
    }),
  );

  it.effect("ignores an answer from another origin", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        {
          status: 200,
          headers: { "content-type": "application/json" },
          final_url: "https://other.example/ask",
          body: { results: [{ "@type": "Thing" }] },
        },
        null,
      );

      expect(checkpoint.status).toBe("fail");
    }),
  );

  it.effect("keeps the probe URL in observed when the request fails", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(new InvalidJson({}), null);

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.observed).toEqual({
        url: askUrl,
        http_status: null,
        streaming: false,
        result_count: 0,
        mcp_ask_tool: false,
      });
    }),
  );

  it.effect("fails without a request when the fetcher cannot keep response metadata", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(json({ results: [{ "@type": "Thing" }] }), null, [
        "fetchJsonResponse",
      ]);

      expect(checkpoint.status).toBe("fail");
    }),
  );
});
