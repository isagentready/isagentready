/**
 * Port of `test/isagentready/scanning/checkers/agent_protocols/live_verification_test.exs`.
 *
 * Two Elixir tests also call `AgentTaskAccess.check/3`, which the extended
 * unit ports. These tests assert the observed tool and resource counts that
 * 4.29 reads instead.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { TransportError } from "../../../src/fetch-errors.ts";
import type { JsonResponse, PageResult } from "../../../src/fetcher.ts";
import { isJsonObject, type JsonValue } from "../../../src/json.ts";
import type { JsonObject } from "../../../src/checkers/agent-protocols/module.ts";
import { jsonField } from "../../../src/checkers/agent-protocols/support.ts";
import {
  readResource,
  verifyMcp,
  verifyMcpSession,
  verifyOpenapi,
} from "../../../src/checkers/agent-protocols/live-verification.ts";
import { repeat } from "../../support/text.ts";
import { encodeJson, mockFetcher } from "./case.ts";
import {
  type LiveFetcher,
  makeLiveFetcher,
  modernDiscover,
  modernResult,
  response,
  result,
  rpcError,
} from "./live-fetcher.ts";
import { siteValueLimits, truncationMarker } from "../../../src/site-values.ts";
import { expectLinearTimeEffect, heavyTestTimeout } from "@isagentready/test-support/scaling";
import { reasonMessage } from "../../../src/reason-messages.ts";

const base = "https://example.com";
const fixed = { invalidMethod: Effect.succeed("isagentready/invalid-fixed") };
const http = { transport: { type: "http", endpoint: "/mcp" } };
const streamable = { transport: { type: "streamable-http", endpoint: "/mcp" } };
const legacyInitialize = result(1, { protocolVersion: "2025-06-18", capabilities: {} });

const mcp = (
  live: LiveFetcher,
  discovery: JsonObject | null,
  options = fixed,
): Effect.Effect<Checkpoint> =>
  verifyMcp(base, discovery, options).pipe(Effect.provide(live.layer));

const openapi = (live: LiveFetcher, spec: JsonObject): Effect.Effect<Checkpoint> =>
  verifyOpenapi(base, spec).pipe(Effect.provide(live.layer));

const page = (url: string, overrides: Partial<PageResult> = {}): PageResult => ({
  status: 200,
  body: "ok",
  headers: {},
  final_url: url,
  ...overrides,
});

const evidence = (checkpoint: Checkpoint, key: string): JsonValue | undefined =>
  checkpoint.evidence?.[key];

const field = (value: JsonValue | undefined, key: string): JsonValue | undefined =>
  isJsonObject(value) ? jsonField(value, key) : undefined;

const observed = (checkpoint: Checkpoint, key: string): JsonValue | undefined =>
  field(checkpoint.observed ?? undefined, key);

const tool = {
  name: "search_docs",
  description: "Search documentation",
  inputSchema: { type: "object" },
};

describe("4.20 Live MCP verification", () => {
  it.effect("direct /mcp verification does not require an optional server card", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("server/discover", modernDiscover({ tools: {} }));
      live.post(
        "tools/list",
        modernResult(2, {
          tools: [
            {
              name: "create_item",
              description: "Create a product item",
              inputSchema: { type: "object" },
            },
          ],
        }),
      );
      live.post("isagentready/invalid-fixed", rpcError(4, -32_601, 404));
      const { checkpoint, session } = yield* verifyMcpSession(base, null, fixed).pipe(
        Effect.provide(live.layer),
      );
      expect(checkpoint.status).toBe("pass");
      expect(session?.endpoint).toBe("https://example.com/mcp");
      expect(session?.era).toBe("modern");
      expect(session?.headers).toEqual([]);
      expect(observed(checkpoint, "action_tools")).toBe(1);
      expect(evidence(checkpoint, "task_success")).toBe("unknown");
      expect(evidence(checkpoint, "protocol_valid")).toBe(true);
      expect(live.methods()).not.toContain("tools/call");
    }),
  );

  it.effect("protocol-valid empty and read-only lists preserve their task scope", () =>
    Effect.gen(function* () {
      for (const [capabilities, resources] of [
        [{}, []],
        [
          { resources: {} },
          [{ uri: "docs://guide", name: "Guide", description: "Read documentation" }],
        ],
      ] as const) {
        const live = makeLiveFetcher();
        live.post("server/discover", modernDiscover(capabilities));
        live.post("resources/list", modernResult(3, { resources: [...resources] }));
        live.post("isagentready/invalid-fixed", rpcError(4, -32_601, 404));
        const checkpoint = yield* mcp(live, http);
        expect(checkpoint.status).toBe("pass");
        expect(observed(checkpoint, "tools_count")).toBe(0);
        expect(observed(checkpoint, "action_tools")).toBe(0);
        expect(observed(checkpoint, "resources_count")).toBe(resources.length);
        expect(checkpoint.details_bindings?.["resources_listed"]).toBe(resources.length > 0);
      }
    }),
  );

  it.effect("auth-required MCP is partial and no authenticated request is attempted", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post(
        "server/discover",
        response("Sign in", { status: 401, headers: { "content-type": "text/html" } }),
      );
      const { checkpoint, session } = yield* verifyMcpSession(base, http).pipe(
        Effect.provide(live.layer),
      );
      expect(checkpoint).toMatchObject({
        status: "partial",
        score: 0,
        reason_code: "mcp_live_authentication_required",
      });
      expect(evidence(checkpoint, "authentication_required")).toBe(true);
      expect(evidence(checkpoint, "invalid_method_sent")).toBe(false);
      expect(evidence(checkpoint, "response_status")).toBe(401);
      expect(checkpoint.details_bindings?.["invalid_method_sent"]).toBe(false);
      expect(session).toBeNull();
      expect(live.methods()).toEqual(["server/discover"]);
    }),
  );

  it.effect("read-only tool scope is preserved and malformed annotations are rejected", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("server/discover", modernDiscover({ tools: {} }));
      live.post("isagentready/invalid-fixed", rpcError(4, -32_601, 404));
      live.post(
        "tools/list",
        modernResult(2, { tools: [{ ...tool, annotations: { readOnlyHint: true } }] }),
      );
      const checkpoint = yield* mcp(live, http);
      expect(checkpoint.status).toBe("pass");
      expect(observed(checkpoint, "action_tools")).toBe(0);
      expect(observed(checkpoint, "tools_count")).toBe(1);
      for (const annotations of ["invalid", { readOnlyHint: "true" }, null]) {
        live.post("tools/list", modernResult(2, { tools: [{ ...tool, annotations }] }));
        const failed = yield* mcp(live, http);
        expect(failed.status).toBe("fail");
        expect(failed.details_bindings?.["skip_reason"]).toBe(":invalid_tool_schema");
      }
    }),
  );

  it.effect(
    "bounded Streamable HTTP SSE accepts a matching response and rejects ambiguous streams",
    () =>
      Effect.gen(function* () {
        const live = makeLiveFetcher();
        const discover = modernDiscover({});
        const data = encodeJson(discover.body);
        const sse = {
          ...discover,
          headers: { "content-type": "text/event-stream" },
          body: `: ping\r\n\r\nevent: message\r\ndata: ${data}\r\n\r\n`,
        };
        live.post("server/discover", sse);
        live.post("isagentready/invalid-fixed", rpcError(4, -32_601, 404));
        expect((yield* mcp(live, streamable)).status).toBe("pass");
        for (const body of [
          `${sse.body}${sse.body}`,
          repeat("x", 262_145),
          "data: {}\n\n",
          `data: ${data}`,
        ]) {
          live.post("server/discover", { ...sse, body });
          const checkpoint = yield* mcp(live, streamable);
          expect(checkpoint.status).toBe("fail");
          expect(evidence(checkpoint, "skip_reason")).toBe(":invalid_sse_response");
        }
        live.post("server/discover", {
          ...discover,
          headers: { "content-type": "text/event-stream-invalid" },
        });
        const media = yield* mcp(live, streamable);
        expect(media.status).toBe("fail");
        expect(evidence(media, "skip_reason")).toBe(":unexpected_media_type");
      }),
  );

  it.effect("a legacy server can start each stream with an event without data", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const primed = (answer: JsonResponse): JsonResponse => ({
        ...answer,
        headers: { "content-type": "text/event-stream" },
        body: `id: 1\ndata: \n\nid: 2\ndata: ${encodeJson(answer.body)}\n\n`,
      });
      live.post(
        "initialize",
        primed(result(1, { protocolVersion: "2025-11-25", capabilities: { tools: {} } })),
      );
      live.post("tools/list", primed(result(2, { tools: [tool] })));
      live.post("isagentready/invalid-fixed", primed(rpcError(4, -32_601)));
      const checkpoint = yield* mcp(live, streamable);
      expect(checkpoint).toMatchObject({ status: "pass", score: 10 });
      expect(observed(checkpoint, "tools_count")).toBe(1);
    }),
  );

  it.effect("SSE ignores exactly one initial UTF-8 byte order mark", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const discover = modernDiscover({});
      const data = `data: ${encodeJson(discover.body)}\n\n`;
      const bom = "﻿";
      live.post("isagentready/invalid-fixed", rpcError(4, -32_601, 404));
      for (const [body, expected] of [
        [data, "pass"],
        [bom + data, "pass"],
        [bom + bom + data, "fail"],
        [`: ping\n\n${bom}${data}`, "fail"],
      ] as const) {
        live.post("server/discover", {
          ...discover,
          headers: { "content-type": "text/event-stream" },
          body,
        });
        expect((yield* mcp(live, streamable)).status).toBe(expected);
      }
    }),
  );

  it.effect("a resource listing that needs auth remains partial", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("server/discover", modernDiscover({ resources: {} }));
      live.post("resources/list", response(null, { status: 403, headers: {} }));
      const checkpoint = yield* mcp(live, http);
      expect(checkpoint.status).toBe("partial");
      expect(evidence(checkpoint, "authentication_required")).toBe(true);
      expect(evidence(checkpoint, "invalid_method_sent")).toBe(false);
    }),
  );

  it.effect("legacy initialization notification can require auth without proving absence", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("initialize", legacyInitialize);
      live.post("notifications/initialized", response(null, { status: 401, headers: {} }));
      const checkpoint = yield* mcp(live, http);
      expect(checkpoint.status).toBe("partial");
      expect(evidence(checkpoint, "authentication_required")).toBe(true);
      expect(checkpoint.observed).toEqual({
        url: "https://example.com/mcp",
        protocol_era: "legacy",
      });
    }),
  );

  it.effect("legacy notification auth rejections stay unverified for SSE responses", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("initialize", legacyInitialize);
      for (const status of [401, 403]) {
        live.post(
          "notifications/initialized",
          response("", { status, headers: { "content-type": "text/event-stream" } }),
        );
        const checkpoint = yield* mcp(live, http);
        expect(checkpoint.status).toBe("partial");
        expect(evidence(checkpoint, "authentication_required")).toBe(true);
      }
    }),
  );

  it.effect("rejects a legacy notification with SSE, another origin or a failed status", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("initialize", legacyInitialize);
      for (const [answer, reason] of [
        [
          response("", { status: 200, headers: { "content-type": "Text/Event-Stream" } }),
          ":sse_response",
        ],
        [
          response(null, { status: 202, headers: {}, final_url: "https://other.example/mcp" }),
          ":cross_origin_redirect",
        ],
        [response(null, { status: 500, headers: {} }), ":initialized_notification_rejected"],
        [
          new TransportError({ reason: "timeout" }),
          "{:request_failed, %Req.TransportError{reason: :timeout}}",
        ],
      ] as const) {
        live.post("notifications/initialized", answer);
        const checkpoint = yield* mcp(live, http);
        expect(checkpoint.status).toBe("fail");
        expect(evidence(checkpoint, "skip_reason")).toBe(reason);
      }
      const timeout = yield* mcp(live, http);
      expect(timeout.reason_code).toBe("mcp_live_request_failed_req_transporterror_reason_timeout");
    }),
  );

  it.effect("MCP initializes, lists capabilities and sends only one invalid method", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post(
        "initialize",
        result(1, { protocolVersion: "2025-06-18", capabilities: { tools: {}, resources: {} } }),
      );
      live.post(
        "tools/list",
        result(2, {
          tools: [
            {
              name: "search",
              description: "Search public documentation",
              inputSchema: { type: "object", properties: {} },
            },
          ],
        }),
      );
      live.post("resources/list", result(3, { resources: [] }));
      live.post("isagentready/invalid-fixed", rpcError(4, -32_601));
      const checkpoint = yield* mcp(live, {
        transport: { type: "streamable-http", endpoint: "https://example.com/mcp" },
        capabilities: { tools: {}, resources: {} },
      });
      expect(checkpoint).toMatchObject({
        id: "4.20",
        status: "pass",
        score: 10,
        reason_code: null,
      });
      expect(evidence(checkpoint, "protocol_version")).toBe("2025-06-18");
      expect(checkpoint.details_bindings).toMatchObject({
        request_class: "read_only_handshake_and_listing",
        response_class: "2xx",
        tools_called: false,
        invalid_method_sent: true,
        protocol_era: "legacy",
        resources_listed: true,
        skip_reason: "none",
      });
      expect(live.methods()).toEqual([
        "server/discover",
        "initialize",
        "notifications/initialized",
        "tools/list",
        "resources/list",
        "isagentready/invalid-fixed",
      ]);
    }),
  );

  it.effect(
    "MCP prefers the stateless 2026-07-28 discovery and never initializes or uses sessions",
    () =>
      Effect.gen(function* () {
        const live = makeLiveFetcher();
        live.post("server/discover", modernDiscover({ tools: {}, resources: {} }));
        live.post("tools/list", modernResult(2, { tools: [] }));
        live.post("resources/list", modernResult(3, { resources: [] }));
        live.post("isagentready/invalid-fixed", rpcError(4, -32_601, 404));
        expect((yield* mcp(live, streamable)).status).toBe("pass");
        expect(live.methods()).toEqual([
          "server/discover",
          "tools/list",
          "resources/list",
          "isagentready/invalid-fixed",
        ]);
        for (const post of live.posts) {
          const method = post.payload["method"];
          expect(post.options.headers).toEqual([
            ["mcp-protocol-version", "2026-07-28"],
            ["mcp-method", method],
          ]);
          expect(field(post.payload["params"], "_meta")).toEqual({
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": { name: "IsAgentReady", version: "1" },
            "io.modelcontextprotocol/clientCapabilities": {},
          });
        }
      }),
  );

  it.effect("recognized modern errors never fall back to legacy initialize", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("server/discover", rpcError(1, -32_600));
      const checkpoint = yield* mcp(live, streamable);
      expect(checkpoint).toMatchObject({
        status: "fail",
        reason_code: "mcp_live_modern_discovery_error",
      });
      expect(evidence(checkpoint, "skip_reason")).toBe(":modern_discovery_error");
      expect(observed(checkpoint, "server_error_code")).toBe(-32_600);
      expect(live.methods()).toEqual(["server/discover"]);
    }),
  );

  it.effect("keeps the text of a server error code out of the reason code (deliberate)", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post(
        "server/discover",
        response({ jsonrpc: "2.0", id: 1, error: { code: "drop table\u0000users" } }),
      );
      const words = yield* mcp(live, streamable);
      expect(words).toMatchObject({
        reason_code: "mcp_live_modern_discovery_error",
        details_bindings: { skip_reason: ":modern_discovery_error" },
        evidence: { skip_reason: ":modern_discovery_error" },
        // The value stays data: a control character stays, as in the Elixir result.
        observed: { server_error_code: "drop table\u0000users" },
      });
      live.post(
        "server/discover",
        response({ jsonrpc: "2.0", id: 1, error: { code: repeat("a", 5000) } }),
      );
      const long = yield* mcp(live, streamable);
      expect(long.reason_code).toBe("mcp_live_modern_discovery_error");
      expect(observed(long, "server_error_code")).toBe(
        `${repeat("a", siteValueLimits.name)}${truncationMarker}`,
      );
      live.post("server/discover", response({ jsonrpc: "2.0", id: 1, error: "busy" }));
      expect(observed(yield* mcp(live, streamable), "server_error_code")).toBeNull();
      live.post("server/discover", response({ jsonrpc: "2.0", id: 1, error: { code: { a: 1 } } }));
      expect(observed(yield* mcp(live, streamable), "server_error_code")).toBeNull();
    }),
  );

  it.effect("limits the endpoint and the protocol version of 4.20 in the output", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const path = `/${repeat("m", 3000)}`;
      live.post("initialize", {
        ...result(1, { protocolVersion: "2025-06-18", capabilities: {} }),
        final_url: `https://example.com${path}`,
      });
      live.post("isagentready/invalid-fixed", {
        ...rpcError(4, -32_601),
        final_url: `https://example.com${path}`,
      });
      const checkpoint = yield* mcp(live, { transport: { type: "http", endpoint: path } });
      expect(checkpoint.status).toBe("pass");
      const url = observed(checkpoint, "url");
      expect(typeof url === "string" && url.length).toBe(
        siteValueLimits.url + truncationMarker.length,
      );
      expect(checkpoint.details_bindings?.["url"]).toBe(url);
      expect(live.posts[0]?.url).toBe(`https://example.com${path}`);
    }),
  );

  it.effect("MCP discovery accepts legacy method-not-found over HTTP 200 or 404", () =>
    Effect.gen(function* () {
      const failing = makeLiveFetcher();
      failing.post("server/discover", rpcError(1, -32_601, 400));
      expect((yield* mcp(failing, streamable)).status).toBe("fail");
      expect(failing.methods()).toEqual(["server/discover"]);
      const accepted = makeLiveFetcher();
      accepted.post("server/discover", rpcError(1, -32_601, 202));
      expect(evidence(yield* mcp(accepted, streamable), "skip_reason")).toBe(
        ":invalid_legacy_fallback_status",
      );
      for (const status of [200, 404]) {
        const live = makeLiveFetcher();
        live.post("server/discover", rpcError(1, -32_601, status));
        live.post("initialize", legacyInitialize);
        live.post("isagentready/invalid-fixed", rpcError(4, -32_601));
        expect((yield* mcp(live, streamable)).status).toBe("pass");
        expect(live.methods()).toEqual([
          "server/discover",
          "initialize",
          "notifications/initialized",
          "isagentready/invalid-fixed",
        ]);
      }
    }),
  );

  it.effect("HTTP 404 discovery result is rejected before any modern follow-up", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("server/discover", { ...modernDiscover({}), status: 404 });
      const checkpoint = yield* mcp(live, streamable);
      expect(checkpoint.status).toBe("fail");
      expect(evidence(checkpoint, "skip_reason")).toBe(":unexpected_http_status");
      expect(live.methods()).toEqual(["server/discover"]);
    }),
  );

  it.effect("modern unknown method rejects HTTP 404 result and non-method-not-found errors", () =>
    Effect.gen(function* () {
      for (const invalid of [
        { ...result(4, { unexpected: true }), status: 404 },
        rpcError(4, -32_600, 404),
        rpcError(4, -32_601, 200),
        response({ jsonrpc: "2.0", id: 4, error: { code: -32_601 }, result: {} }, { status: 404 }),
      ]) {
        const live = makeLiveFetcher();
        live.post("server/discover", modernDiscover({}));
        live.post("isagentready/invalid-fixed", invalid);
        expect((yield* mcp(live, streamable)).status).toBe("fail");
        expect(live.methods()).toEqual(["server/discover", "isagentready/invalid-fixed"]);
      }
    }),
  );

  it.effect("modern discovery rejects a protocol header that disagrees with body metadata", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const discover = modernDiscover({});
      live.post("server/discover", {
        ...discover,
        headers: { ...discover.headers, "mcp-protocol-version": "2025-11-25" },
      });
      const checkpoint = yield* mcp(live, streamable);
      expect(checkpoint.status).toBe("fail");
      expect(evidence(checkpoint, "skip_reason")).toBe(":modern_protocol_header_mismatch");
      expect(live.methods()).toEqual(["server/discover"]);
    }),
  );

  it.effect.each<readonly [JsonObject, Record<string, string>, string]>([
    [{}, { "mcp-session-id": "s" }, ":modern_session_header_not_allowed"],
    [{ supportedVersions: "2026-07-28" }, {}, ":unsupported_modern_version"],
    [{ supportedVersions: Arr.makeBy(17, () => "2026-07-28") }, {}, ":unsupported_modern_version"],
    [{ supportedVersions: ["2025-11-25"] }, {}, ":unsupported_modern_version"],
    [{ capabilities: [] }, {}, ":invalid_modern_capabilities"],
    [{ ttlMs: -1 }, {}, ":invalid_discover_cache_ttl"],
    [{ ttlMs: 1.5 }, {}, ":invalid_discover_cache_ttl"],
    [{ cacheScope: "shared" }, {}, ":invalid_discover_cache_scope"],
    [{ resultType: "partial" }, {}, ":invalid_discover_result_type"],
  ])("rejects modern discovery metadata %#", ([override, headers, reason]) =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const discover = modernDiscover({});
      const resultValue = field(discover.body, "result");
      const merged: Record<string, JsonValue> = {};
      for (const [key, value] of [
        ...(isJsonObject(resultValue) ? Rec.toEntries(resultValue) : []),
        ...Rec.toEntries(override),
      ]) {
        merged[key] = value;
      }
      live.post("server/discover", {
        ...result(1, merged),
        headers: { "content-type": "application/json", ...headers },
      });
      expect(evidence(yield* mcp(live, streamable), "skip_reason")).toBe(reason);
    }),
  );

  it.effect("MCP rejects advertised collections above the verification bound", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("server/discover", modernDiscover({ tools: {} }));
      live.post(
        "tools/list",
        modernResult(2, {
          tools: Arr.makeBy(101, (index) => ({
            name: `tool-${index + 1}`,
            description: "Bounded tool",
            inputSchema: { type: "object" },
          })),
        }),
      );
      live.post("isagentready/invalid-fixed", rpcError(4, -32_601));
      expect((yield* mcp(live, streamable)).status).toBe("fail");
      expect(live.methods()).toEqual(["server/discover", "tools/list"]);
    }),
  );

  it.effect(
    "modern transport, 5xx, invalid envelope and cross-origin failures never fall back",
    () =>
      Effect.gen(function* () {
        for (const [answer, reason] of [
          [
            new TransportError({ reason: "timeout" }),
            "{:request_failed, %Req.TransportError{reason: :timeout}}",
          ],
          [
            response({ jsonrpc: "2.0", id: 1, error: { code: -32_603 } }, { status: 500 }),
            ":unexpected_http_status",
          ],
          [response({ jsonrpc: "2.0", id: 1 }), ":invalid_json_rpc_envelope"],
          [
            response(
              { jsonrpc: "2.0", id: 1, error: { code: -32_601 } },
              { final_url: "https://other.example/mcp" },
            ),
            ":cross_origin_redirect",
          ],
        ] as const) {
          const live = makeLiveFetcher();
          live.post("server/discover", answer);
          const checkpoint = yield* mcp(live, streamable);
          expect(checkpoint.status).toBe("fail");
          expect(evidence(checkpoint, "skip_reason")).toBe(reason);
          expect(live.methods()).toEqual(["server/discover"]);
        }
      }),
  );

  it.effect(
    "modern list results require complete bounded cache metadata while legacy lists do not",
    () =>
      Effect.gen(function* () {
        for (const invalid of [
          { tools: [], ttlMs: 0, cacheScope: "private" },
          { tools: [], resultType: "complete", cacheScope: "private" },
          { tools: [], resultType: "complete", ttlMs: -1, cacheScope: "private" },
          { tools: [], resultType: "complete", ttlMs: 0, cacheScope: "shared" },
        ]) {
          const live = makeLiveFetcher();
          live.post("server/discover", modernDiscover({ tools: {} }));
          live.post("tools/list", result(2, invalid));
          expect((yield* mcp(live, streamable)).status).toBe("fail");
          expect(live.methods()).toEqual(["server/discover", "tools/list"]);
        }
      }),
  );

  it.effect("modern resources list requires complete bounded cache metadata", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("server/discover", modernDiscover({ resources: {} }));
      live.post("resources/list", result(3, { resources: [] }));
      const checkpoint = yield* mcp(live, streamable);
      expect(checkpoint.status).toBe("fail");
      expect(evidence(checkpoint, "skip_reason")).toBe(":invalid_resources_list");
      expect(live.methods()).toEqual(["server/discover", "resources/list"]);
    }),
  );

  it.effect("rejects invalid tool and resource entries", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("server/discover", modernDiscover({ tools: {}, resources: {} }));
      live.post("isagentready/invalid-fixed", rpcError(4, -32_601, 404));
      live.post("resources/list", modernResult(3, { resources: [] }));
      for (const bad of [
        { ...tool, name: " " },
        { ...tool, description: 1 },
        { ...tool, inputSchema: { type: "array" } },
        "tool",
      ]) {
        live.post("tools/list", modernResult(2, { tools: [bad] }));
        expect(evidence(yield* mcp(live, streamable), "skip_reason")).toBe(":invalid_tool_schema");
      }
      live.post("tools/list", response({ jsonrpc: "2.0", id: 2, result: [] }));
      expect(evidence(yield* mcp(live, streamable), "skip_reason")).toBe(":invalid_tools_list");
      live.post("tools/list", modernResult(2, { tools: [] }));
      for (const bad of [
        { uri: "a", name: "b" },
        { uri: "", name: "b", description: "c" },
      ]) {
        live.post("resources/list", modernResult(3, { resources: [bad] }));
        expect(evidence(yield* mcp(live, streamable), "skip_reason")).toBe(
          ":invalid_resources_list",
        );
      }
    }),
  );

  it.effect("MCP only lists capabilities advertised by initialize", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("initialize", legacyInitialize);
      live.post("isagentready/invalid-fixed", rpcError(4, -32_601));
      const checkpoint = yield* mcp(live, {
        ...streamable,
        capabilities: { tools: {}, resources: {} },
      });
      expect(checkpoint.status).toBe("pass");
      expect(live.methods()).toEqual([
        "server/discover",
        "initialize",
        "notifications/initialized",
        "isagentready/invalid-fixed",
      ]);
    }),
  );

  it.effect("rejects an initialize result without a usable version or capabilities", () =>
    Effect.gen(function* () {
      for (const [value, reason] of [
        [{ protocolVersion: "", capabilities: {} }, ":missing_protocol_version"],
        [{ protocolVersion: "2025-06-18", capabilities: null }, ":missing_protocol_version"],
        [{ protocolVersion: "2025-06-18\n", capabilities: {} }, ":unsafe_legacy_context_headers"],
      ] as const) {
        const live = makeLiveFetcher();
        live.post("initialize", result(1, value));
        expect(evidence(yield* mcp(live, streamable), "skip_reason")).toBe(reason);
      }
      const noCapabilities = makeLiveFetcher();
      noCapabilities.post("initialize", result(1, { protocolVersion: "2025-06-18" }));
      noCapabilities.post("isagentready/invalid-fixed", rpcError(4, -32_601));
      expect((yield* mcp(noCapabilities, streamable)).status).toBe("pass");
      const array = makeLiveFetcher();
      array.post("initialize", result(1, []));
      expect(evidence(yield* mcp(array, streamable), "skip_reason")).toBe(
        ":invalid_initialize_response",
      );
    }),
  );

  it.effect(
    "MCP carries only bounded session and protocol headers after initialized notification",
    () =>
      Effect.gen(function* () {
        const live = makeLiveFetcher();
        live.post("initialize", {
          ...legacyInitialize,
          headers: {
            "content-type": "application/json",
            "mcp-session-id": "session-123",
            authorization: "Bearer server-secret",
            "set-cookie": "sid=server-cookie",
            "x-arbitrary": "do-not-forward",
          },
        });
        live.post("isagentready/invalid-fixed", rpcError(4, -32_601));
        const { checkpoint, session } = yield* verifyMcpSession(base, streamable, fixed).pipe(
          Effect.provide(live.layer),
        );
        expect(checkpoint.status).toBe("pass");
        expect(session?.headers).toEqual([
          ["mcp-protocol-version", "2025-06-18"],
          ["mcp-session-id", "session-123"],
        ]);
        const subsequent = live.posts.slice(2);
        for (const post of subsequent) {
          expect(post.options.headers).toEqual([
            ["mcp-protocol-version", "2025-06-18"],
            ["mcp-session-id", "session-123"],
          ]);
        }
        expect(subsequent[0]?.payload).not.toHaveProperty("id");
        expect(subsequent[0]?.options.expectResponse).toBe(false);
      }),
  );

  it.effect("rejects unsafe legacy session headers", () =>
    Effect.gen(function* () {
      for (const headers of [
        { "content-type": "application/json", "mcp-session-id": repeat("a", 257) },
        { "content-type": "application/json", "mcp-session-id": "" },
        { "content-type": "application/json", "mcp-protocol-version": "2025-11-25" },
      ]) {
        const live = makeLiveFetcher();
        live.post("initialize", { ...legacyInitialize, headers });
        expect(evidence(yield* mcp(live, streamable), "skip_reason")).toBe(
          ":unsafe_legacy_context_headers",
        );
      }
    }),
  );

  it.effect("MCP rejects JSON-RPC envelopes with both result and error", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post(
        "initialize",
        response({
          jsonrpc: "2.0",
          id: 1,
          result: { protocolVersion: "2025-06-18", capabilities: {} },
          error: { code: -32_601 },
        }),
      );
      expect((yield* mcp(live, streamable)).status).toBe("fail");
      const second = makeLiveFetcher();
      second.post("initialize", legacyInitialize);
      second.post(
        "isagentready/invalid-fixed",
        response({ jsonrpc: "2.0", id: 4, error: { code: -32_601 }, result: {} }),
      );
      expect((yield* mcp(second, streamable)).status).toBe("fail");
    }),
  );

  it.effect(
    "MCP rejects mismatched ids, non-JSON media and nonstandard invalid-method errors",
    () =>
      Effect.gen(function* () {
        const endpoint = {
          transport: { type: "streamable-http", endpoint: "https://example.com/mcp" },
        };
        const live = makeLiveFetcher();
        live.post("initialize", result(99, { protocolVersion: "2025-06-18", capabilities: {} }));
        const mismatched = yield* mcp(live, endpoint);
        expect(mismatched.status).toBe("fail");
        expect(evidence(mismatched, "skip_reason")).toBe(":mismatched_response_id");
        live.post("initialize", { ...legacyInitialize, headers: { "content-type": "text/html" } });
        expect(evidence(yield* mcp(live, endpoint), "skip_reason")).toBe(":unexpected_media_type");
        live.post("initialize", {
          ...legacyInitialize,
          headers: { "content-type": "application/vnd.api+json" },
        });
        live.post("isagentready/invalid-fixed", rpcError(4, -32_600));
        expect(evidence(yield* mcp(live, endpoint), "skip_reason")).toBe(":invalid_error_behavior");
        live.post(
          "isagentready/invalid-fixed",
          response({ jsonrpc: "1.0", id: 4, error: { code: -32_601 } }),
        );
        expect(evidence(yield* mcp(live, endpoint), "skip_reason")).toBe(
          ":invalid_json_rpc_version",
        );
        live.post("isagentready/invalid-fixed", response([1]));
        expect(evidence(yield* mcp(live, endpoint), "skip_reason")).toBe(
          ":invalid_json_rpc_envelope",
        );
      }),
  );

  it.effect("rejects an invalid probe method name without a request", () =>
    Effect.gen(function* () {
      for (const name of ["other/invalid", `isagentready/invalid-${repeat("x", 80)}`]) {
        const live = makeLiveFetcher();
        live.post("server/discover", modernDiscover({}));
        const checkpoint = yield* mcp(live, streamable, { invalidMethod: Effect.succeed(name) });
        expect(checkpoint).toMatchObject({
          status: "fail",
          reason_code: "mcp_live_invalid_probe_method",
        });
        expect(live.methods()).toEqual(["server/discover"]);
      }
    }),
  );

  it.effect("the default probe method has a random suffix", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("server/discover", modernDiscover({}));
      yield* verifyMcp(base, streamable).pipe(Effect.provide(live.layer));
      const method = live.methods()[1];
      expect(
        typeof method === "string" && /^isagentready\/invalid-[A-Za-z0-9_-]{16}$/.test(method),
      ).toBe(true);
    }),
  );

  it.effect("partial when a response is not JSON", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const { InvalidJson } = yield* Effect.promise(() => import("../../../src/fetch-errors.ts"));
      live.post("server/discover", new InvalidJson({}));
      const checkpoint = yield* mcp(live, streamable);
      expect(checkpoint).toMatchObject({
        status: "partial",
        score: 0,
        reason_code: "mcp_live_unverified_non_json_response",
      });
    }),
  );

  it.effect("MCP safely abstains from SSE without another request", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const checkpoint = yield* mcp(live, {
        transport: { type: "sse", endpoint: "https://example.com/sse" },
      });
      expect(checkpoint).toMatchObject({ status: "skip", score: 0, max_score: 0 });
      expect(evidence(checkpoint, "skip_reason")).toBe("sse_transport_not_safely_supported");
      expect(checkpoint.details_bindings).toEqual({
        skip_reason: "sse_transport_not_safely_supported",
      });
      expect(live.posts).toEqual([]);
    }),
  );

  it.effect("legacy Streamable HTTP initialization accepts a bounded SSE response", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("initialize", {
        ...legacyInitialize,
        headers: { "content-type": "text/event-stream" },
        body: `data: ${encodeJson(legacyInitialize.body)}\n\n`,
      });
      live.post("isagentready/invalid-fixed", rpcError(4, -32_601));
      const checkpoint = yield* mcp(live, {
        transport: { type: "streamable-http", endpoint: "https://example.com/mcp" },
      });
      expect(checkpoint.status).toBe("pass");
      expect(evidence(checkpoint, "tools_called")).toBe(false);
    }),
  );

  it.effect("MCP rejects malformed SSE rather than treating it as an unsupported transport", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post(
        "server/discover",
        response("event: message\ndata: {}\n\n", {
          headers: { "content-type": "text/event-stream" },
        }),
      );
      const checkpoint = yield* mcp(live, {
        transport: { type: "streamable-http", endpoint: "https://example.com/mcp" },
      });
      expect(checkpoint.status).toBe("fail");
      expect(evidence(checkpoint, "skip_reason")).toBe(":invalid_sse_response");
      expect(checkpoint.reason_code).toBe("mcp_live_invalid_sse_response");
      expect(reasonMessage("mcp_live_invalid_sse_response")).toBeDefined();
      expect(live.methods()).toEqual(["server/discover"]);
    }),
  );

  it.effect("MCP rejects credentialed and cross-origin endpoints before posting", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      for (const endpoint of [
        "https://user:secret@example.com/mcp",
        "https://other.example/mcp",
        "/a b",
      ]) {
        const checkpoint = yield* mcp(live, { transport: { type: "streamable-http", endpoint } });
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("unsafe_or_missing_endpoint");
      }
      expect(live.posts).toEqual([]);
    }),
  );

  it.effect("reads the endpoint from the transport, the endpoints list or the mcpServers map", () =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<readonly [JsonObject, string]> = [
        [{ transport: { url: "/a", type: "http" } }, "https://example.com/a"],
        [{ transport: { endpoint: false, url: "/b", type: "http" } }, "https://example.com/b"],
        [{ transport: null, endpoints: [{ url: "/c", type: "http" }] }, "https://example.com/c"],
        [
          {
            transport: 1,
            mcpServers: {
              z: { url: "/z", transport: "http" },
              a: { url: "/d", transport: "http" },
            },
          },
          "https://example.com/d",
        ],
      ];
      for (const [discovery, endpoint] of cases) {
        const live = makeLiveFetcher();
        yield* mcp(live, discovery);
        expect(live.posts[0]?.url).toBe(endpoint);
      }
      for (const discovery of [
        { endpoints: [{ url: "/c", type: "http" }] },
        { transport: null, endpoints: ["x"] },
        { transport: null, mcpServers: { a: "x" } },
        { transport: { type: "websocket", endpoint: "/mcp" } },
        { transport: { endpoint: "/mcp" } },
      ]) {
        const live = makeLiveFetcher();
        const checkpoint = yield* mcp(live, discovery);
        expect(checkpoint.status).toBe("skip");
        expect(live.posts).toEqual([]);
      }
    }),
  );
});

describe("4.20 scoring boundaries", () => {
  it.effect("rejects a discover result that is not an object", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("server/discover", result(1, []));
      const checkpoint = yield* mcp(live, streamable);
      expect(checkpoint).toMatchObject({
        status: "fail",
        reason_code: "mcp_live_invalid_discover_result",
      });
    }),
  );

  it.effect("accepts exactly 16 supported versions and a positive cache TTL", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post(
        "server/discover",
        result(1, {
          supportedVersions: [...Arr.makeBy(15, () => "2025-01-01"), "2026-07-28"],
          capabilities: { tools: {} },
          ttlMs: 5,
          cacheScope: "public",
          resultType: "complete",
        }),
      );
      live.post(
        "tools/list",
        result(2, { tools: [], resultType: "complete", ttlMs: 5, cacheScope: "public" }),
      );
      live.post("isagentready/invalid-fixed", rpcError(4, -32_601, 404));
      expect((yield* mcp(live, streamable)).status).toBe("pass");
    }),
  );

  it.effect("rejects more than 100 listed resources", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("server/discover", modernDiscover({ resources: {} }));
      live.post(
        "resources/list",
        modernResult(3, {
          resources: Arr.makeBy(101, (index) => ({
            uri: `docs://${index}`,
            name: "Doc",
            description: "A document",
          })),
        }),
      );
      expect(evidence(yield* mcp(live, streamable), "skip_reason")).toBe(":invalid_resources_list");
      live.post(
        "resources/list",
        modernResult(3, {
          resources: Arr.makeBy(100, (index) => ({
            uri: `docs://${index}`,
            name: "Doc",
            description: "A document",
          })),
        }),
      );
      live.post("isagentready/invalid-fixed", rpcError(4, -32_601, 404));
      expect((yield* mcp(live, streamable)).status).toBe("pass");
    }),
  );
});

describe("4.19 Live OpenAPI verification", () => {
  it.effect("limits the path, URL and operation id of 4.19 in the output (deliberate)", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const path = `/${repeat("p", 3000)}`;
      const url = `https://example.com${path}`;
      live.page(url, page(url));
      const checkpoint = yield* openapi(live, {
        openapi: "3.1.0",
        paths: {
          [path]: {
            get: { operationId: repeat("o", 1000), security: [], responses: { "200": {} } },
          },
        },
      });
      expect(checkpoint.status).toBe("pass");
      expect(live.gets).toEqual([url]);
      expect(checkpoint.details_bindings?.["path"]).toBe(
        `/${repeat("p", siteValueLimits.url - 1)}${truncationMarker}`,
      );
      expect(checkpoint.details_bindings?.["operation_id"]).toBe(
        `${repeat("o", siteValueLimits.name)}${truncationMarker}`,
      );
      expect(observed(checkpoint, "url")).toBe(
        `${Str.slice(url, 0, siteValueLimits.url)}${truncationMarker}`,
      );
      const objectId = yield* openapi(live, {
        openapi: "3.1.0",
        paths: {
          [path]: { get: { operationId: { a: 1 }, security: [], responses: { "200": {} } } },
        },
      });
      expect(objectId.details_bindings?.["operation_id"]).toBe("unspecified");
      expect(evidence(objectId, "operation_id")).toBeNull();
    }),
  );

  it.effect("OpenAPI calls one safe same-origin unauthenticated GET", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = "https://example.com/health";
      live.page(
        url,
        page(url, { headers: { ratelimit: '"default";r=10;t=60', authorization: "x" } }),
      );
      const checkpoint = yield* openapi(live, {
        openapi: "3.1.0",
        servers: [{ url: "https://example.com" }],
        paths: {
          "/unsafe/{id}": { get: { responses: { "200": {} } } },
          "/private": { get: { security: [{ bearer: [] }], responses: { "200": {} } } },
          "/health": {
            get: {
              operationId: "health",
              security: [],
              responses: { "200": { description: "Healthy" } },
            },
          },
        },
      });
      expect(checkpoint).toMatchObject({
        id: "4.19",
        status: "pass",
        score: 10,
        reason_code: null,
        observed: { url, http_status: 200 },
        details_bindings: {
          operation_id: "health",
          path: "/health",
          request_class: "unauthenticated_get",
          url,
          response_class: "2xx",
          response_status: 200,
          skip_reason: "none",
        },
      });
      expect(checkpoint.evidence).toEqual({
        operation_id: "health",
        path: "/health",
        request_class: "unauthenticated_get",
        response_class: "2xx",
        skip_reason: null,
        response_headers: { ratelimit: '"default";r=10;t=60' },
      });
      expect(live.gets).toEqual([url]);
    }),
  );

  it.effect.each<readonly [string, string, string]>([
    ["*/*", "application/json", "pass"],
    ["application/*", "application/json; charset=utf-8", "pass"],
    ["application/json; charset=utf-8", "application/json", "pass"],
    ["Application/JSON", "application/json", "pass"],
    ["text/*", "application/json", "partial"],
    ["application/xml", "application/json", "partial"],
    ["app/*", "application/json", "partial"],
    ["application/*", "", "partial"],
    ["*/*", "", "partial"],
    ["*/*", "garbage", "partial"],
    ["application/*", "application/", "partial"],
    ["text/plain;format=flowed", "text/plain; format=fixed", "partial"],
    ['text/plain; charset="UTF-8"', "text/plain;charset=utf-8", "pass"],
    ["text/plain;charset=utf-8", 'text/plain;charset="UTF\\-8"', "pass"],
    ["multipart/mixed;boundary=ABC", "multipart/mixed;boundary=abc", "partial"],
    ['multipart/mixed;boundary="abc=1"', 'multipart/mixed;boundary="abc=2"', "partial"],
    ["*/*", "text/(plain)", "partial"],
  ])("compares the documented media type %s with %s", ([documented, actual, status]) =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = `${base}/health`;
      live.page(url, page(url, { headers: { "content-type": actual } }));
      const checkpoint = yield* openapi(live, {
        openapi: "3.0.4",
        paths: { "/health": { get: { responses: { "200": { content: { [documented]: {} } } } } } },
      });
      expect(checkpoint.status).toBe(status);
    }),
  );

  it.effect.each<readonly [string, JsonObject, string | null]>([
    ["a base path", { basePath: "/v1" }, `${base}/v1/health`],
    ["the root as base path", { basePath: "/" }, `${base}/health`],
    ["no server fields", {}, `${base}/health`],
    ["its own host", { host: "EXAMPLE.com", basePath: "/v1" }, "https://EXAMPLE.com/v1/health"],
    [
      "the scheme of the site",
      { host: "example.com", schemes: ["http", "https"] },
      `${base}/health`,
    ],
    ["another scheme only", { host: "example.com", schemes: ["http"] }, null],
    ["another host", { host: "api.example.com", basePath: "/v1" }, null],
    ["a base path with two slashes", { basePath: "//v1" }, `${base}//v1/health`],
    ["another scheme without a host", { schemes: ["http"] }, null],
    ["a base path without a slash", { basePath: "v1" }, `${base}/v1/health`],
    ["empty server fields", { host: "", basePath: "", schemes: [] }, `${base}/health`],
    ["a host that is no string", { host: 1 }, null],
  ])("reads a Swagger 2.0 document with %s", ([_name, fields, url]) =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      if (url !== null) {
        live.page(url, page(url));
      }
      const checkpoint = yield* openapi(live, {
        swagger: "2.0",
        ...fields,
        paths: { "/health": { get: { responses: { "200": { description: "Healthy" } } } } },
      });
      expect(live.gets).toEqual(url === null ? [] : [url]);
      expect(checkpoint.status).toBe(url === null ? "skip" : "pass");
    }),
  );

  it.effect("a Swagger 2.0 operation replaces the schemes of the document", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = `${base}/health`;
      live.page(url, page(url));
      const checkOf = (root: string, own: string): Effect.Effect<Checkpoint> =>
        openapi(live, {
          swagger: "2.0",
          schemes: [root],
          paths: { "/health": { get: { schemes: [own], responses: { "200": {} } } } },
        });
      expect((yield* checkOf("http", "https")).status).toBe("pass");
      expect((yield* checkOf("https", "http")).status).toBe("skip");
    }),
  );

  it.effect("OpenAPI safely skips when every GET needs input or authentication", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const checkpoint = yield* openapi(live, {
        openapi: "3.1.0",
        security: [{ oauth: [] }],
        paths: {
          "/items": {
            get: {
              parameters: [{ name: "q", in: "query", required: true }],
              responses: { "200": {} },
            },
          },
          "/b": {
            get: {
              security: [],
              parameters: [{ name: "id", in: "path" }],
              responses: { "200": {} },
            },
          },
          "/c": { get: { security: [], requestBody: {}, responses: { "200": {} } } },
          "/d": { post: { security: [], responses: { "200": {} } } },
        },
      });
      expect(checkpoint).toMatchObject({ status: "skip", score: 0, max_score: 0 });
      expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
      expect(checkpoint.details_bindings?.["skip_reason"]).toBe("no_safe_unauthenticated_get");
      expect(live.gets).toEqual([]);
    }),
  );

  it.effect("fails without a request when the fetcher cannot fetch a same-origin page", () =>
    Effect.gen(function* () {
      const spec = {
        openapi: "3.1.0",
        paths: { "/health": { get: { responses: { "200": { description: "ok" } } } } },
      };
      const checkpoint = yield* verifyOpenapi(base, spec).pipe(Effect.provide(mockFetcher().layer));
      expect(checkpoint).toMatchObject({ id: "4.19", status: "fail", score: 0 });
    }),
  );

  it.effect("skips without a discovered document", () =>
    Effect.gen(function* () {
      const checkpoint = yield* verifyOpenapi(base, null).pipe(
        Effect.provide(makeLiveFetcher().layer),
      );
      expect(evidence(checkpoint, "skip_reason")).toBe("openapi_not_discovered");
      expect(checkpoint.name).toBe("Live OpenAPI verification");
    }),
  );

  it.effect("OpenAPI ignores refs outside the selected operation boundary", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = "https://example.com/health";
      live.page(url, page(url));
      const checkpoint = yield* openapi(live, {
        openapi: "3.1.0",
        components: { schemas: { Unused: { $ref: "https://schemas.example/unused.json" } } },
        paths: {
          "/broken": { $ref: "#/components/pathItems/Missing" },
          "/health": { get: { security: [], responses: { "200": { description: "Healthy" } } } },
        },
      });
      expect(checkpoint.status).toBe("pass");
      expect(live.gets).toEqual([url]);
    }),
  );

  it.effect("OpenAPI resolves the selected local response ref", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = "https://example.com/health";
      live.page(url, page(url, { headers: { "content-type": "application/json; charset=utf-8" } }));
      const checkpoint = yield* openapi(live, {
        openapi: "3.1.0",
        components: {
          responses: {
            Healthy: {
              description: "Healthy",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
        paths: {
          "/health": {
            get: { security: [], responses: { "200": { $ref: "#/components/responses/Healthy" } } },
          },
        },
      });
      expect(checkpoint.status).toBe("pass");
      expect(live.gets).toEqual([url]);
    }),
  );

  it.effect("OpenAPI rejects unresolved, cyclic and external refs on the selected response", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      for (const [ref, responses] of [
        ["#/components/responses/Missing", {}],
        [
          "#/components/responses/A",
          { A: { $ref: "#/components/responses/B" }, B: { $ref: "#/components/responses/A" } },
        ],
        ["https://api.other.example/responses.json#/Healthy", {}],
        ["#/components/responses/~2", { "~2": {} }],
        ["#/components/responses/%zz", {}],
      ] as const) {
        const checkpoint = yield* openapi(live, {
          openapi: "3.1.0",
          components: { responses },
          paths: { "/health": { get: { security: [], responses: { "200": { $ref: ref } } } } },
        });
        expect(checkpoint.status).toBe("skip");
      }
      expect(live.gets).toEqual([]);
    }),
  );

  it.effect("decodes percent escapes and ~0 ~1 in a response ref", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = "https://example.com/health";
      live.page(url, page(url));
      const checkpoint = yield* openapi(live, {
        openapi: "3.1.0",
        components: { responses: { "a/b~c d": { description: "x" } } },
        paths: {
          "/health": {
            get: {
              security: [],
              responses: { "200": { $ref: "#/components/responses/a~1b~0c%20d" } },
            },
          },
        },
      });
      expect(checkpoint.status).toBe("pass");
    }),
  );

  it.effect("follows at most 15 response references and only local ones", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = "https://example.com/health";
      live.page(url, page(url));
      const chain = (length: number, prefix = "#/"): JsonObject => {
        const responses: Record<string, JsonValue> = {};
        for (let index = 0; index < length; index += 1) {
          responses[`R${index}`] = { $ref: `#/components/responses/R${index + 1}` };
        }
        responses[`R${length}`] = { description: "Healthy" };
        return {
          openapi: "3.1.0",
          components: { responses },
          paths: {
            "/health": {
              get: {
                security: [],
                responses: { "200": { $ref: `${prefix}components/responses/R0` } },
              },
            },
          },
        };
      };
      expect((yield* openapi(live, chain(15))).status).toBe("pass");
      expect((yield* openapi(live, chain(16))).status).toBe("skip");
      expect((yield* openapi(live, chain(0, "x/"))).status).toBe("skip");
    }),
  );

  it.effect(
    "joins a server path that ends in many slashes in linear time",
    () =>
      Effect.gen(function* () {
        const document = (slashes: number) => ({
          openapi: "3.1.0",
          servers: [{ url: `https://example.com${repeat("/", slashes)}a` }],
          paths: { "/health": { get: { security: [], responses: { "200": {} } } } },
        });
        const checkpoint = yield* openapi(makeLiveFetcher(), document(40_000));
        expect(checkpoint.id).toBe("4.19");
        yield* expectLinearTimeEffect((scale) =>
          openapi(makeLiveFetcher(), document(2_500 * scale)),
        );
      }),
    heavyTestTimeout,
  );

  it.effect(
    "resolves a shared path item once",
    () =>
      Effect.gen(function* () {
        const build = (scale: number): JsonObject => {
          const count = 500 * scale;
          return {
            openapi: "3.1.0",
            components: {
              pathItems: {
                Shared: {
                  parameters: Arr.map(Arr.range(1, count), (index) => ({
                    name: `p${index}`,
                    in: "query",
                    required: true,
                  })),
                  get: { security: [], responses: { "200": {} } },
                },
              },
            },
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { $ref: "#/components/pathItems/Shared" },
              ]),
            ),
          };
        };
        const docs = new Map<number, JsonObject>();
        const docFor = (scale: number): JsonObject => {
          const existing = docs.get(scale);
          if (existing !== undefined) {
            return existing;
          }
          const created = build(scale);
          docs.set(scale, created);
          return created;
        };
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    heavyTestTimeout,
  );

  it.effect(
    "resolves a shared get operation once",
    () =>
      Effect.gen(function* () {
        const docs = new Map<number, JsonObject>();
        const docFor = (scale: number): JsonObject => {
          const existing = docs.get(scale);
          if (existing !== undefined) {
            return existing;
          }
          const count = 500 * scale;
          const created: JsonObject = {
            openapi: "3.1.0",
            components: {
              "x-operations": {
                Shared: {
                  parameters: Arr.map(Arr.range(1, count), (index) => ({
                    name: `p${index}`,
                    in: "query",
                    required: true,
                  })),
                  security: [],
                  responses: { "200": {} },
                },
              },
            },
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { get: { $ref: "#/components/x-operations/Shared" } },
              ]),
            ),
          };
          docs.set(scale, created);
          return created;
        };
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    heavyTestTimeout,
  );

  it.effect(
    "checks a shared root security list once",
    () =>
      Effect.gen(function* () {
        const docs = new Map<number, JsonObject>();
        const docFor = (scale: number): JsonObject => {
          const existing = docs.get(scale);
          if (existing !== undefined) {
            return existing;
          }
          const count = 500 * scale;
          const created: JsonObject = {
            openapi: "3.1.0",
            security: Arr.map(Arr.range(1, count), () => ({ apiKey: [] })),
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { get: { responses: { "200": {} } } },
              ]),
            ),
          };
          docs.set(scale, created);
          return created;
        };
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    heavyTestTimeout,
  );

  it.effect(
    "checks a shared cross-origin server URL once",
    () =>
      Effect.gen(function* () {
        const docs = new Map<number, JsonObject>();
        const docFor = (scale: number): JsonObject => {
          const existing = docs.get(scale);
          if (existing !== undefined) {
            return existing;
          }
          const count = 500 * scale;
          const created: JsonObject = {
            openapi: "3.1.0",
            servers: [{ url: `https://other.example/${repeat("a", 4_000 * scale)}` }],
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { get: { security: [], responses: { "200": {} } } },
              ]),
            ),
          };
          docs.set(scale, created);
          return created;
        };
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    heavyTestTimeout,
  );

  it.effect(
    "resolves a shared get ref pointer once",
    () =>
      Effect.gen(function* () {
        const docs = new Map<number, JsonObject>();
        const docFor = (scale: number): JsonObject => {
          const existing = docs.get(scale);
          if (existing !== undefined) {
            return existing;
          }
          const count = 500 * scale;
          const longRef = `#/${repeat("x/", count)}missing`;
          const created: JsonObject = {
            openapi: "3.1.0",
            components: { "x-operations": { Shared: { $ref: longRef } } },
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { get: { $ref: "#/components/x-operations/Shared" } },
              ]),
            ),
          };
          docs.set(scale, created);
          return created;
        };
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    heavyTestTimeout,
  );

  it.effect(
    "resolves a shared path item ref pointer once",
    () =>
      Effect.gen(function* () {
        const docs = new Map<number, JsonObject>();
        const docFor = (scale: number): JsonObject => {
          const existing = docs.get(scale);
          if (existing !== undefined) {
            return existing;
          }
          const count = 500 * scale;
          const longRef = `#/${repeat("x/", count)}missing`;
          const created: JsonObject = {
            openapi: "3.1.0",
            components: { pathItems: { Shared: { $ref: longRef } } },
            paths: Rec.fromEntries(
              Arr.map(Arr.range(1, count), (index) => [
                `/p${index}`,
                { $ref: "#/components/pathItems/Shared" },
              ]),
            ),
          };
          docs.set(scale, created);
          return created;
        };
        const checkpoint = yield* openapi(makeLiveFetcher(), docFor(1));
        expect(checkpoint.status).toBe("skip");
        expect(evidence(checkpoint, "skip_reason")).toBe("no_safe_unauthenticated_get");
        yield* expectLinearTimeEffect((scale) =>
          Effect.suspend(() => openapi(makeLiveFetcher(), docFor(scale))),
        );
      }),
    heavyTestTimeout,
  );

  it.effect("OpenAPI resolves local path item, server, security and parameter refs", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = "https://example.com/api/health";
      live.page(url, page(url));
      const checkpoint = yield* openapi(live, {
        openapi: "3.1.0",
        servers: [{ $ref: "#/components/servers/Api" }],
        security: { $ref: "#/components/securityRequirements/Public" },
        components: {
          servers: { Api: { url: "https://example.com/api" } },
          securityRequirements: { Public: [] },
          parameters: { Locale: { name: "locale", in: "query", required: false } },
          pathItems: {
            Health: {
              parameters: [{ $ref: "#/components/parameters/Locale" }],
              get: { operationId: "health", responses: { "200": { description: "Healthy" } } },
            },
          },
        },
        paths: { "/health": { $ref: "#/components/pathItems/Health" } },
      });
      expect(checkpoint).toMatchObject({
        status: "pass",
        details_bindings: { operation_id: "health" },
      });
      expect(live.gets).toEqual([url]);
    }),
  );

  it.effect(
    "OpenAPI rejects unresolved parameter refs and operations without documented success",
    () =>
      Effect.gen(function* () {
        const live = makeLiveFetcher();
        const checkpoint = yield* openapi(live, {
          openapi: "3.1.0",
          paths: {
            "/ref": {
              get: {
                security: [],
                parameters: [{ $ref: "#/components/parameters/Input" }],
                responses: { "200": {} },
              },
            },
            "/errors-only": { get: { security: [], responses: { default: {} } } },
            "/null-security": { get: { security: null, responses: { "200": {} } } },
            "/bad-content": { get: { security: [], responses: { "200": { content: [] } } } },
          },
        });
        expect(checkpoint.status).toBe("skip");
        expect(live.gets).toEqual([]);
      }),
  );

  it.effect("OpenAPI requires runtime media type parity", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = "https://example.com/health";
      live.page(url, page(url, { headers: { "content-type": "text/html" } }));
      const checkpoint = yield* openapi(live, {
        openapi: "3.1.0",
        paths: {
          "/health": {
            get: {
              security: [],
              responses: { "200": { content: { "application/json": { schema: {} } } } },
            },
          },
        },
      });
      expect(checkpoint).toMatchObject({
        status: "partial",
        score: 5,
        reason_code: "openapi_live_response_status_not_documented",
      });
    }),
  );

  it.effect("OpenAPI accepts either documented explicit 2xx response", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = "https://example.com/health";
      const spec = {
        openapi: "3.1.0",
        paths: {
          "/health": {
            get: {
              security: [],
              responses: {
                "200": { content: { "application/json": {} } },
                "204": { content: { "Text/Plain": {} } },
              },
            },
          },
        },
      };
      for (const [status, type] of [
        [200, "application/json"],
        [204, "text/plain"],
      ] as const) {
        live.page(url, page(url, { status, headers: { "content-type": type } }));
        const checkpoint = yield* openapi(live, spec);
        expect(checkpoint).toMatchObject({
          status: "pass",
          details_bindings: { response_status: status },
        });
      }
    }),
  );

  it.effect("OpenAPI wildcard covers unmatched 2xx without overriding exact response media", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = "https://example.com/health";
      const spec = {
        openapi: "3.1.0",
        paths: {
          "/health": {
            get: {
              security: [],
              responses: {
                "200": { content: { "application/json": {} } },
                "2xx": { content: { "text/plain": {} } },
              },
            },
          },
        },
      };
      live.page(url, page(url, { status: 207, headers: { "content-type": "text/plain" } }));
      expect((yield* openapi(live, spec)).status).toBe("pass");
      live.page(url, page(url, { status: 200, headers: { "content-type": "text/plain" } }));
      expect((yield* openapi(live, spec)).status).toBe("partial");
      live.page(url, page(url, { status: 301, headers: { "content-type": "text/plain" } }));
      const redirect = yield* openapi(live, spec);
      expect(redirect.status).toBe("partial");
      expect(redirect.details_bindings?.["response_class"]).toBe("3xx");
    }),
  );

  it.effect("OpenAPI rejects any unresolved documented 2xx response before fetching", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const checkpoint = yield* openapi(live, {
        openapi: "3.1.0",
        paths: {
          "/health": {
            get: {
              security: [],
              responses: {
                "200": { description: "Healthy" },
                "204": { $ref: "#/components/responses/Missing" },
              },
            },
          },
        },
      });
      expect(checkpoint.status).toBe("skip");
      expect(live.gets).toEqual([]);
    }),
  );

  it.effect("OpenAPI rejects an off-origin server before fetching", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      for (const servers of [
        [{ url: "https://api.other.example" }],
        [{ url: "https://user@example.com" }],
        [{ url: "https://example.com/{version}" }],
        [{ url: 7 }],
        [],
        { url: "https://example.com" },
      ]) {
        const checkpoint = yield* openapi(live, {
          openapi: "3.1.0",
          servers,
          paths: { "/health": { get: { security: [], responses: { "200": {} } } } },
        });
        expect(checkpoint.status).toBe("skip");
      }
      expect(live.gets).toEqual([]);
    }),
  );

  it.effect("OpenAPI preserves the same-origin server base path", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      for (const [server, path, url] of [
        ["https://example.com/api", "/health", "https://example.com/api/health"],
        ["/api//", "//health", "https://example.com/api/health"],
        ["https://example.com/api?x=1", "/health", "https://example.com/api/health"],
        ["https://example.com", "/", "https://example.com/"],
      ] as const) {
        live.reset();
        live.page(url, page(url));
        const checkpoint = yield* openapi(live, {
          openapi: "3.1.0",
          servers: [{ url: server }],
          paths: { [path]: { get: { security: [], responses: { "200": {} } } } },
        });
        expect(checkpoint.status).toBe("pass");
        expect(live.gets).toEqual([url]);
      }
    }),
  );

  it.effect("fails on a fetch error or a redirect to another origin", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const url = "https://example.com/health";
      const spec = {
        openapi: "3.1.0",
        paths: { "/health": { get: { operationId: 5, security: [], responses: { "200": {} } } } },
      };
      live.page(url, new TransportError({ reason: "timeout" }));
      const failed = yield* openapi(live, spec);
      expect(failed).toMatchObject({
        status: "fail",
        reason_code: "openapi_live_req_transporterror_reason_timeout",
        observed: { url, http_status: null },
        details_bindings: {
          operation_id: 5,
          response_class: "transport_error",
          response_status: null,
          skip_reason: "%Req.TransportError{reason: :timeout}",
        },
      });
      expect(evidence(failed, "response_headers")).toBeNull();
      live.page(
        url,
        page(url, { final_url: "https://other.example/health", headers: { "retry-after": "5" } }),
      );
      const redirected = yield* openapi(live, spec);
      expect(redirected).toMatchObject({
        status: "fail",
        reason_code: "openapi_live_cross_origin_redirect",
        observed: { http_status: 200 },
      });
      expect(evidence(redirected, "response_headers")).toEqual({ "retry-after": "5" });
    }),
  );
});

describe("resources/read", () => {
  const session = {
    base_url: base,
    endpoint: "https://example.com/mcp",
    era: "modern" as const,
    headers: [],
    tools: [],
    resources: [],
  };

  it.effect("sends one modern resources/read with the URI in Mcp-Name", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post("resources/read", modernResult(5, { contents: [{ uri: "ui://a", text: "x" }] }));
      const read = yield* readResource(session, "ui://a").pipe(Effect.provide(live.layer));
      expect(read.ok).toBe(true);
      expect(live.posts[0]?.options.headers).toEqual([
        ["mcp-protocol-version", "2026-07-28"],
        ["mcp-method", "resources/read"],
        ["mcp-name", "ui://a"],
      ]);
    }),
  );

  it.effect("sends the legacy session headers and reports errors", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const legacy = {
        ...session,
        era: "legacy" as const,
        headers: [["mcp-session-id", "s"] as const],
      };
      live.post("resources/read", rpcError(5, -32_002));
      const failed = yield* readResource(legacy, "ui://a").pipe(Effect.provide(live.layer));
      expect(failed).toEqual({
        ok: false,
        reason: { _tag: "Coded", name: "resource_read_error", code: -32_002 },
      });
      expect(live.posts[0]?.options.headers).toEqual([["mcp-session-id", "s"]]);
      live.post("resources/read", result(5, { contents: "x" }));
      const invalid = yield* readResource(legacy, "ui://a").pipe(Effect.provide(live.layer));
      expect(invalid).toEqual({
        ok: false,
        reason: { _tag: "Atom", name: "invalid_resource_read_result" },
      });
    }),
  );
});
