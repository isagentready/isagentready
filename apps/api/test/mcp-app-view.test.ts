/**
 * The app view behind `MCP_APP_ENABLED`. With the switch off, no public answer
 * names the entry tools or the resource. With the switch on, each answer is the
 * old one plus the new entries.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import { noTestRoutes } from "../src/config/testLane.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import {
  type Fields,
  fieldsOf,
  jsonOf,
  listOf,
  parseJson,
  SITE,
  textOf,
} from "./support/mcp-views.ts";

const APP_URI = "ui://isagentready/app-v1.html";
const ENTRY_TOOLS = ["open_scanner", "open_scanner_in_chat"];
/** Each text that would tell a client of the app view. */
const TRACES = /open_scanner|app-v1|entrypoints/u;

/** The public documents. `mcp.json` and `AGENTS.md` list the tools. */
const DOCUMENTS = [
  "/.well-known/mcp.json",
  "/AGENTS.md",
  "/.well-known/mcp/server-card.json",
  "/.well-known/agent.json",
  "/.well-known/agent-card.json",
  "/.well-known/agents.json",
  "/.well-known/ai-catalog.json",
  "/.well-known/api-catalog",
  "/.well-known/agent-skills/index.json",
  "/auth.md",
  "/openapi.json",
];

const services = Layer.unwrap(
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return Layer.mergeAll(
      testServices(recorder),
      memoryRequestQuota(new Map()),
      burstLimit(open),
      faviconDoubles(),
    );
  }),
);

const read = (path: string, app: boolean, init?: RequestInit) =>
  serve(new Request(`${SITE}${path}`, init), noTestRoutes, app).pipe(
    Effect.flatMap((response) => Effect.promise(() => response.text())),
  );

const rpc = (app: boolean, method: string, params: Fields = {}, query = "") =>
  read(`/mcp${query}`, app, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: jsonOf({ jsonrpc: "2.0", id: 1, method, params }),
  }).pipe(Effect.map((text) => fieldsOf(parseJson(text))));

const resultOf = (app: boolean, method: string, params: Fields = {}, query = "") =>
  Effect.map(rpc(app, method, params, query), (answer) => fieldsOf(answer["result"]));

const INITIALIZE = {
  protocolVersion: "2025-03-26",
  capabilities: {},
  clientInfo: { name: "test", version: "1.0.0" },
};

const isEntry = (tool: unknown): boolean => ENTRY_TOOLS.includes(textOf(fieldsOf(tool)["name"]));
const isApp = (resource: unknown): boolean => fieldsOf(resource)["uri"] === APP_URI;
const without = (items: unknown, isNew: (item: unknown) => boolean): ReadonlyArray<unknown> =>
  Arr.filter(listOf(items), (item) => !isNew(item));

describe("the app view with MCP_APP_ENABLED off", () => {
  it.effect("has no trace in the MCP answers and in the public documents", () =>
    Effect.gen(function* () {
      const answers = yield* Effect.all([
        rpc(false, "initialize", INITIALIZE),
        rpc(false, "tools/list"),
        rpc(false, "tools/list", {}, "?toolsets=app"),
        rpc(false, "resources/list"),
        rpc(false, "resources/templates/list"),
      ]);
      const documents = yield* Effect.forEach(DOCUMENTS, (path) => read(path, false));
      for (const text of [...Arr.map(answers, jsonOf), ...documents]) {
        expect(text.length).toBeGreaterThan(20);
        expect(text).not.toMatch(TRACES);
      }
    }).pipe(Effect.provide(services)),
  );

  it.effect("answers for an entry tool and for the resource as for an unknown name", () =>
    Effect.gen(function* () {
      for (const name of ENTRY_TOOLS) {
        const refused = yield* resultOf(false, "tools/call", { name, arguments: {} });
        const unknown = yield* resultOf(false, "tools/call", { name: "no_tool", arguments: {} });
        expect(refused["isError"]).toBe(true);
        expect(Str.replace(name, "no_tool")(jsonOf(refused))).toBe(jsonOf(unknown));
      }
      const resource = yield* rpc(false, "resources/read", { uri: APP_URI });
      const unknown = yield* rpc(false, "resources/read", { uri: "ui://isagentready/none.html" });
      expect(resource["error"]).toBeDefined();
      expect(resource).toEqual(unknown);
    }).pipe(Effect.provide(services)),
  );

  it.effect("treats the toolset `app` as an unknown name", () =>
    Effect.gen(function* () {
      for (const [query, unknown] of [
        ["?toolsets=app", "?toolsets=none"],
        ["?toolsets=app,scans", "?toolsets=none,scans"],
      ] as const) {
        for (const [method, params] of [
          ["initialize", INITIALIZE],
          ["tools/list", {}],
        ] as const) {
          expect(yield* rpc(false, method, params, query)).toEqual(
            yield* rpc(false, method, params, unknown),
          );
        }
      }
    }).pipe(Effect.provide(services)),
  );
});

describe("the app view with MCP_APP_ENABLED on", () => {
  it.effect("adds the entry tools and the resource, and changes nothing else", () =>
    Effect.gen(function* () {
      const [toolsOn, toolsOff, resourcesOn, resourcesOff] = yield* Effect.all([
        resultOf(true, "tools/list"),
        resultOf(false, "tools/list"),
        resultOf(true, "resources/list"),
        resultOf(false, "resources/list"),
      ]);
      expect(without(toolsOn["tools"], isEntry)).toEqual(toolsOff["tools"]);
      expect(without(resourcesOn["resources"], isApp)).toEqual(resourcesOff["resources"]);

      const jsonDocument = (app: boolean) =>
        Effect.map(read("/.well-known/mcp.json", app), (text) => fieldsOf(parseJson(text)));
      const on = yield* jsonDocument(true);
      expect({
        ...on,
        tools: without(on["tools"], isEntry),
        resources: without(on["resources"], isApp),
      }).toEqual(yield* jsonDocument(false));

      const guide = yield* read("/AGENTS.md", true);
      const rest = Arr.join(
        Arr.filter(Str.split(guide, "\n"), (line) => !TRACES.test(line)),
        "\n",
      );
      expect(rest).toBe(yield* read("/AGENTS.md", false));

      for (const path of Arr.drop(DOCUMENTS, 2)) {
        expect(yield* read(path, true), path).toBe(yield* read(path, false));
      }
    }).pipe(Effect.provide(services)),
  );

  it.effect("lists each entry tool for its entry point, hidden from the assistant", () =>
    Effect.gen(function* () {
      const { tools } = yield* resultOf(true, "tools/list");
      const entries = Arr.map(Arr.filter(listOf(tools), isEntry), fieldsOf);
      expect(Arr.map(entries, (tool) => tool["name"])).toEqual(ENTRY_TOOLS);
      Arr.forEach(entries, (tool, index) => {
        expect(tool).toMatchObject({
          title: "IsAgentReady",
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
          annotations: { readOnlyHint: true },
          _meta: {
            ui: { resourceUri: APP_URI, visibility: ["app"] },
            "openai/ui": { entrypoints: [{ type: ["global", "thread"][index] }] },
          },
        });
      });
    }).pipe(Effect.provide(services)),
  );

  it.effect("accepts no arguments, refuses a property, and answers with a text", () =>
    Effect.gen(function* () {
      for (const [index, name] of ENTRY_TOOLS.entries()) {
        const opened = yield* resultOf(true, "tools/call", { name, arguments: {} });
        expect(opened["isError"] ?? false).toBe(false);
        expect(opened["structuredContent"]).toEqual({ entry: ["global", "thread"][index] });
        const text = textOf(fieldsOf(listOf(opened["content"])[0])["text"]);
        expect(text).toContain("IsAgentReady");
        expect(text).toContain(SITE);
        const refused = yield* resultOf(true, "tools/call", {
          name,
          arguments: { url: "https://isagentready.com" },
        });
        expect(refused["isError"]).toBe(true);
      }
    }).pipe(Effect.provide(services)),
  );

  it.effect("gives the locale of the call to the view", () =>
    Effect.gen(function* () {
      const open = (locale: unknown) =>
        resultOf(true, "tools/call", {
          name: "open_scanner",
          arguments: {},
          _meta: { "openai/locale": locale },
        });
      expect((yield* open("nl-NL"))["_meta"]).toEqual({ "openai/locale": "nl-NL" });
      for (const locale of ["<b>nl</b>", "", 5, Str.repeat("x", 100)]) {
        expect(yield* open(locale)).not.toHaveProperty("_meta");
      }
    }).pipe(Effect.provide(services)),
  );

  it.effect("gives the HTML of the view with its metadata", () =>
    Effect.gen(function* () {
      const read = yield* resultOf(true, "resources/read", { uri: APP_URI });
      const content = fieldsOf(listOf(read["contents"])[0]);
      expect(content).toMatchObject({
        uri: APP_URI,
        mimeType: "text/html;profile=mcp-app",
        _meta: {
          ui: { prefersBorder: false, csp: { resourceDomains: [SITE] } },
          "openai/ui": { availableDisplayModes: ["fullscreen"] },
        },
      });
      expect(textOf(content["text"])).toMatch(/^<!doctype html>/u);
      expect(textOf(content["text"])).toContain('"ui/initialize"');
      // The view gets its data through the host, so it asks for no connection.
      expect(jsonOf(content["_meta"])).not.toContain("connectDomains");
    }).pipe(Effect.provide(services)),
  );
});
