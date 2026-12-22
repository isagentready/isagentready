/** Port of `test/isagentready/scanning/checkers/agent_protocols/mcp_apps_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { isJsonObject, type JsonValue } from "../../../src/json.ts";
import type { McpSession } from "../../../src/checkers/agent-protocols/module.ts";
import { mcpApps } from "../../../src/checkers/agent-protocols/mcp-apps.ts";
import { jsonField } from "../../../src/checkers/agent-protocols/support.ts";
import { repeat } from "../../support/text.ts";
import { type LiveFetcher, makeLiveFetcher, result, rpcError } from "./live-fetcher.ts";
import { siteValueLimits, truncationMarker } from "../../../src/site-values.ts";
import { reasonMessage } from "../../../src/reason-messages.ts";

const session: McpSession = {
  base_url: "https://example.com",
  endpoint: "https://example.com/mcp",
  era: "legacy",
  headers: [["mcp-protocol-version", "2025-11-25"]],
  tools: [],
  resources: [],
};

const appResource = { uri: "ui://app/main", name: "App", description: "Main UI" };

const readResult = (contents: JsonValue): ReturnType<typeof result> => result(5, { contents });

const check = (live: LiveFetcher, value: McpSession | null): Effect.Effect<Checkpoint> =>
  mcpApps(value).pipe(Effect.provide(live.layer));

describe("4.25 MCP Apps UI resources", () => {
  it.effect("skips when the live MCP check did not verify a session", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const checkpoint = yield* check(live, null);
      expect(checkpoint).toMatchObject({
        id: "4.25",
        status: "skip",
        max_score: 0,
        details: "Skipped because the live MCP check did not verify an endpoint.",
        details_bindings: { skip_reason: "mcp_live_not_verified" },
        evidence: { skip_reason: "mcp_live_not_verified" },
      });
      expect(live.posts).toEqual([]);
    }),
  );

  it.effect("passes when a tool links a ui:// resource that reads as an MCP App", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post(
        "resources/read",
        readResult([
          { uri: "ui://charts/view", mimeType: "text/html;profile=mcp-app", text: "<p>" },
        ]),
      );
      const checkpoint = yield* check(live, {
        ...session,
        tools: [
          {
            name: "chart",
            description: "Show a chart",
            inputSchema: { type: "object" },
            _meta: { ui: { resourceUri: "ui://charts/view" } },
          },
        ],
      });
      expect(checkpoint).toMatchObject({
        status: "pass",
        score: 10,
        reason_code: null,
        observed: { uri: "ui://charts/view", ui_resources: 1 },
        details_bindings: { uri: "ui://charts/view", ui_resources: "1" },
        recommendation: null,
        code_example: null,
      });
      expect(live.posts.length).toBe(1);
      const [post] = live.posts;
      expect(post?.url).toBe("https://example.com/mcp");
      expect(jsonField(post?.payload ?? {}, "method")).toBe("resources/read");
      expect(jsonField(post?.payload ?? {}, "params")).toEqual({ uri: "ui://charts/view" });
      expect(post?.options.headers).toEqual([["mcp-protocol-version", "2025-11-25"]]);
    }),
  );

  it.effect("a modern session sends the resource URI in Mcp-Name", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post(
        "resources/read",
        readResult([{ uri: "ui://app/main", mimeType: "Text/HTML; profile=mcp-app", text: "<p>" }]),
      );
      const checkpoint = yield* check(live, {
        ...session,
        era: "modern",
        headers: [],
        resources: [appResource],
      });
      expect(checkpoint.status).toBe("pass");
      expect(live.posts[0]?.options.headers).toEqual([
        ["mcp-protocol-version", "2026-07-28"],
        ["mcp-method", "resources/read"],
        ["mcp-name", "ui://app/main"],
      ]);
    }),
  );

  it.effect("reads a ui:// resource from resources/list when no tool links one", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      live.post(
        "resources/read",
        readResult([
          { uri: "ui://app/main", mimeType: "text/html", text: "x" },
          { uri: "ui://app/main", mimeType: "text/html" },
          { uri: "ui://app/main", mimeType: "text/html;profile=mcp-app", text: " " },
          "x",
        ]),
      );
      const checkpoint = yield* check(live, { ...session, resources: [appResource] });
      expect(checkpoint).toMatchObject({
        status: "partial",
        score: 5,
        reason_code: "mcp_apps_resource_mime_invalid",
        observed: {
          uri: "ui://app/main",
          ui_resources: 1,
          mime_types: ["text/html", "text/html;profile=mcp-app"],
        },
        details_bindings: { mime_types: "text/html, text/html;profile=mcp-app" },
      });
      expect(reasonMessage("mcp_apps_resource_mime_invalid")).toBeDefined();
    }),
  );

  it.effect("limits the URI and the media types of 4.25 (deliberate)", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const uri = `ui://${repeat("u", 5000)}`;
      live.post(
        "resources/read",
        readResult(
          Arr.makeBy(60, (index) => ({ uri, mimeType: `text/x-${index}${repeat("z", 300)}` })),
        ),
      );
      const checkpoint = yield* check(live, { ...session, resources: [{ uri }] });
      const observedValue = checkpoint.observed ?? null;
      const mimeTypes = isJsonObject(observedValue)
        ? jsonField(observedValue, "mime_types")
        : undefined;
      expect(Arr.isArray(mimeTypes) && mimeTypes.length).toBe(siteValueLimits.items + 1);
      expect(Arr.isArray(mimeTypes) && mimeTypes[siteValueLimits.items]).toBe(truncationMarker);
      expect(Arr.isArray(mimeTypes) && mimeTypes[0]).toBe(
        `text/x-0${repeat("z", siteValueLimits.name - 8)}${truncationMarker}`,
      );
      expect(checkpoint.details_bindings?.["uri"]).toBe(
        `ui://${repeat("u", siteValueLimits.url - 5)}${truncationMarker}`,
      );
      expect(jsonField(live.posts[0]?.payload ?? {}, "params")).toEqual({ uri });
    }),
  );

  it.effect("is partial when the resource read fails", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const failed = yield* check(live, { ...session, resources: [appResource] });
      expect(failed).toMatchObject({
        status: "partial",
        reason_code: "mcp_apps_resource_read_failed",
        observed: { error: "resource_read_request_failed" },
      });
      expect(reasonMessage("mcp_apps_resource_read_failed")).toBeDefined();
      live.post("resources/read", rpcError(5, -32_002));
      const errored = yield* check(live, { ...session, resources: [appResource] });
      expect(errored.observed).toMatchObject({ error: "resource_read_resource_read_error" });
    }),
  );

  it.effect("counts each distinct ui:// link and reads the first", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const checkpoint = yield* check(live, {
        ...session,
        tools: [
          { name: "a", _meta: { "ui/resourceUri": "ui://b" } },
          { name: "b", _meta: { ui: { resourceUri: "ui://a" } } },
          { name: "c", _meta: { ui: "ui://x" } },
        ],
        resources: [{ uri: "ui://a" }, { uri: "ui://c" }],
      });
      expect(checkpoint.observed).toMatchObject({ uri: "ui://b", ui_resources: 3 });
    }),
  );

  it.effect("fails when the verified server lists no UI resources", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const checkpoint = yield* check(live, {
        ...session,
        tools: [{ name: "search", description: "Search", inputSchema: {} }],
        resources: [{ uri: "file:///readme", name: "Readme", description: "Docs" }],
      });
      expect(checkpoint).toMatchObject({
        status: "fail",
        score: 0,
        max_score: 10,
        reason_code: "mcp_apps_ui_resources_missing",
        observed: { tools: 1, resources: 1 },
        details_bindings: { tools: "1", resources: "1" },
      });
      expect(live.posts).toEqual([]);
    }),
  );

  it.effect("ignores a tool resource link that does not use the ui:// scheme", () =>
    Effect.gen(function* () {
      const live = makeLiveFetcher();
      const checkpoint = yield* check(live, {
        ...session,
        tools: [
          {
            name: "x",
            description: "x",
            _meta: { ui: { resourceUri: "https://evil.example/app" } },
          },
        ],
      });
      expect(checkpoint.status).toBe("fail");
      expect(live.posts).toEqual([]);
    }),
  );
});
