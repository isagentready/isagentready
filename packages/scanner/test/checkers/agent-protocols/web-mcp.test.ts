/**
 * Port of `test/isagentready/scanning/checkers/agent_protocols/web_mcp_test.exs`.
 *
 * The Elixir tests run the whole checker. `declarativeOf` builds 4.1 as the
 * composition does: the page source, then the same-origin scripts. The
 * cases of `web_mcp/javascript_analyzer_test.exs` are in
 * `test/webmcp-registrations.test.ts` with the shared analyzer.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import type { TextResult } from "../../../src/fetcher.ts";
import { parseHtml } from "../../../src/html-analyzer.ts";
import { interpolate } from "../../../src/messages.ts";
import {
  externalJs,
  isCurrentDeclarative,
  mergeExternalJs,
  documentScriptUrls,
  scriptSources,
  scriptUrls,
  webMcpDeclarative,
  webMcpQuality,
} from "../../../src/checkers/agent-protocols/web-mcp.ts";
import { repeat } from "../../support/text.ts";
import { baseUrl, emptyHtml, mockFetcher } from "./case.ts";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";

const js = (body: string): TextResult => ({
  body,
  status: 200,
  content_type: "application/javascript",
  headers: {},
  final_url: "",
});

const declarativeOf = (
  html: string,
  text: Record<string, TextResult> = {},
): Effect.Effect<Checkpoint> => {
  const checkpoint = webMcpDeclarative(html, parseHtml(html));
  return Effect.map(
    externalJs(scriptUrls(html, baseUrl)).pipe(Effect.provide(mockFetcher({ text }).layer)),
    (external) => mergeExternalJs(checkpoint, external),
  );
};

const formQualityOf = (html: string): Checkpoint => {
  const doc = parseHtml(html);
  return webMcpQuality(doc, isCurrentDeclarative(doc))[0];
};

const coverageOf = (html: string): Checkpoint => {
  const doc = parseHtml(html);
  return webMcpQuality(doc, isCurrentDeclarative(doc))[1];
};

const resolved = (checkpoint: Checkpoint): string =>
  interpolate(checkpoint.details, checkpoint.details_bindings ?? {});

const page = (body: string): string => `<html><body>${body}</body></html>`;

const expectPass = (checkpoint: Checkpoint): void => {
  expect(checkpoint).toMatchObject({ status: "pass", score: 25, max_score: 25 });
};

const expectPartial = (checkpoint: Checkpoint): void => {
  expect(checkpoint.status).toBe("partial");
  expect(checkpoint.score).toBeLessThan(checkpoint.max_score);
};

const expectFail = (checkpoint: Checkpoint): void => {
  expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
};

describe("4.1 WebMCP Declarative API", () => {
  it.effect("pass when form has toolname and tooldescription attributes", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        page(
          '<form toolname="search" tooldescription="Search our products"><input type="text" name="q"></form>',
        ),
      );
      expectPass(checkpoint);
      expect(checkpoint.name).toBe("WebMCP Declarative API");
      expect(checkpoint.details_bindings).toBeNull();
      expect(checkpoint.evidence).toEqual({
        verification_scope: "static_source_inspection",
        tools_executed: false,
        task_success: "unknown",
      });
    }),
  );

  it.effect.each<readonly [string]>([
    ['<input toolname="subscribe" tooldescription="Subscribe to newsletter" type="email">'],
    ['<select toolname="pick_size" tooldescription="Choose a size"><option>S</option></select>'],
  ])("does not treat tool attributes on an input or select as a declarative tool %#", ([body]) =>
    Effect.gen(function* () {
      expectFail(yield* declarativeOf(page(body)));
    }),
  );

  it.effect("pass with attributes in reverse order (tooldescription before toolname)", () =>
    Effect.gen(function* () {
      expectPass(
        yield* declarativeOf(
          page('<form tooldescription="Book a flight" toolname="booking"><input name="d"></form>'),
        ),
      );
    }),
  );

  it.effect("pass with mixed case attributes", () =>
    Effect.gen(function* () {
      expectPass(
        yield* declarativeOf(
          page(
            '<FORM TOOLNAME="search" TOOLDESCRIPTION="Search products"><input type="text"></FORM>',
          ),
        ),
      );
    }),
  );

  it.effect("pass includes toolparamdescription detail when present", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        page(
          '<form toolname="search" tooldescription="Search our products"><input type="text" name="q" toolparamdescription="Search query"></form>',
        ),
      );
      expectPass(checkpoint);
      expect(checkpoint.details).toContain("parameter descriptions");
    }),
  );

  it.effect("a page-level manifest script tag is not a WebMCP signal", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        '<html><head><script type="application/json" id="webmcp">{"spec":"webmcp/0.1","page":{"url":"/"}}</script></head><body><p>Content</p></body></html>',
      );
      expectFail(checkpoint);
      expect(checkpoint).toMatchObject({ reason_code: "webmcp_missing", observed: {} });
      expect(checkpoint.details).toContain("No WebMCP signals found");
    }),
  );

  it.effect("pass when current document.modelContext.registerTool is found in inline scripts", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        page(
          '<script>document.modelContext.registerTool({ name: "search", description: "Search products", execute: async (input) => { return {results: []}; } });</script>',
        ),
      );
      expectPass(checkpoint);
      expect(checkpoint.name).toBe("WebMCP API");
      expect(checkpoint.details).toContain("document.modelContext.registerTool");
      expect(checkpoint.details).toContain("inline scripts");
    }),
  );

  it.effect("incomplete current imperative registrations receive partial credit", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        '<html><head><script type="application/json" id="webmcp">{"spec":"webmcp/0.1"}</script></head><body><script>document.modelContext.registerTool({name: "test"});</script></body></html>',
      );
      expectPartial(checkpoint);
      expect(checkpoint).toMatchObject({
        score: 10,
        reason_code: "webmcp_tool_definition_invalid",
        observed: { source: "inline" },
      });
      expect(checkpoint.details).toContain("missing required");
    }),
  );

  it.effect("duplicate imperative tool names receive partial credit", () =>
    Effect.gen(function* () {
      expectPartial(
        yield* declarativeOf(
          page(
            '<script>document.modelContext.registerTool({ name: "search", description: "Search products", execute: searchProducts }); document.modelContext.registerTool({ name: "search", description: "Search documentation", execute: searchDocumentation });</script>',
          ),
        ),
      );
    }),
  );

  it.effect("one valid registration does not hide an incomplete registration", () =>
    Effect.gen(function* () {
      expectPartial(
        yield* declarativeOf(
          page(
            '<script>document.modelContext.registerTool({ name: "search", description: "Search products", execute: searchProducts }); document.modelContext.registerTool({name: "broken"});</script>',
          ),
        ),
      );
    }),
  );

  it.effect("declarative attrs take precedence over page manifest", () =>
    Effect.gen(function* () {
      expectPass(
        yield* declarativeOf(
          '<html><head><script type="application/json" id="webmcp">{"spec":"webmcp/0.1"}</script></head><body><form toolname="search" tooldescription="Search products"><input type="text"></form></body></html>',
        ),
      );
    }),
  );

  it.effect("fail when no WebMCP signals found", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(emptyHtml);
      expect(checkpoint).toMatchObject({ status: "fail", score: 0, max_score: 25 });
      expect(checkpoint.recommendation).not.toBeNull();
    }),
  );

  it.effect.each<readonly [string]>([
    ['<form toolname="search"><input type="text"></form>'],
    ['<form tool-name="search"><input type="text"></form>'],
    ['<form data-toolname="search" data-tooldescription="Search products"></form>'],
    ['<form toolname-extra="search" tooldescription-extra="Search products"></form>'],
    ["<form toolname tooldescription></form>"],
    ['<form toolname="toolname" tooldescription="tooldescription"></form>'],
    ['<form toolname="  " tooldescription="Search"></form>'],
  ])("fails without a complete current or legacy annotation %#", ([body]) =>
    Effect.gen(function* () {
      expectFail(yield* declarativeOf(body));
    }),
  );

  it.effect.each<readonly [string]>([
    [
      '<form tool-name="add-todo" tool-description="Add a new todo item to the list"><input name="text"></form>',
    ],
    ['<input tool-name="subscribe" tool-description="Subscribe to newsletter" type="email">'],
    ['<form tool-description="Book a flight" tool-name="booking"><input name="d"></form>'],
    [
      '<form tool-name="search" tool-description="Search products"><input name="q" tool-param-description="Search query text"></form>',
    ],
    ['<form tool-name="search" tooldescription="Search our catalog"><input name="q"></form>'],
    ['<textarea toolname="a" tool-description="b"></textarea>'],
  ])("legacy hyphenated annotations do not receive current conformance credit %#", ([body]) =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(page(body));
      expectPartial(checkpoint);
      expect(checkpoint).toMatchObject({
        score: 15,
        reason_code: "webmcp_legacy_syntax",
        observed: { source: "inline", legacy_signal: "hyphenated tool annotations" },
      });
      expect(checkpoint.details).toBe(
        "Found Legacy WebMCP hyphenated tool annotations, but no current WebMCP API usage.",
      );
    }),
  );

  it.effect.each<readonly [string]>([
    ["<script>window.addEventListener('toolcall', async (e) => { e.respondWith({}); });</script>"],
    ['<script>window.addEventListener ( "toolcall", async (e) => {});</script>'],
    ['<script>navigator.modelContext.provideContext({tools: [{name: "search"}]});</script>'],
  ])("legacy imperative syntax is partial and labeled legacy %#", ([body]) =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(page(body));
      expectPartial(checkpoint);
      expect(checkpoint.observed).toEqual({
        source: "inline",
        legacy_signal: "imperative API syntax",
      });
      expect(checkpoint.details).toContain("Legacy");
    }),
  );

  it.effect("legacy navigator.modelContext and toolcall signals remain partial", () =>
    Effect.gen(function* () {
      expectPartial(
        yield* declarativeOf(
          page(
            "<script>navigator.modelContext.registerTool({name: \"test\"}); window.addEventListener('toolcall', async (e) => {});</script>",
          ),
        ),
      );
    }),
  );

  it.effect("pass when current imperative API is found in external JS bundle", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        '<html><head><script src="/assets/app.js"></script></head><body><p>Hello</p></body></html>',
        {
          "https://example.com/assets/app.js": js(
            'document.modelContext.registerTool({ name: "get_pricing", description: "Get pricing information", execute: async () => ({prices: []}) });',
          ),
        },
      );
      expectPass(checkpoint);
      expect(checkpoint).toMatchObject({ reason_code: null, observed: {}, recommendation: null });
      expect(checkpoint.details).toContain("external JavaScript");
    }),
  );

  it.effect(
    "legacy toolcall event in external JS does not receive current conformance credit",
    () =>
      Effect.gen(function* () {
        const checkpoint = yield* declarativeOf(
          '<html><head><script src="/assets/app.js"></script></head><body><p>Hello</p></body></html>',
          {
            "https://example.com/assets/app.js": js(
              "window.addEventListener('toolcall', async (e) => { e.respondWith('ok'); });",
            ),
          },
        );
        expectPartial(checkpoint);
        expect(checkpoint).toMatchObject({
          id: "4.1",
          score: 15,
          reason_code: "webmcp_legacy_syntax",
          observed: { source: "external_js" },
        });
        expect(checkpoint.details).toContain("external JavaScript");
      }),
  );

  it.effect("ignores cross-origin scripts", () =>
    Effect.gen(function* () {
      const stub = mockFetcher({
        text: { "https://cdn.other.com/lib.js": js("navigator.modelContext.registerTool({})") },
      });
      const html =
        '<html><head><script src="https://cdn.other.com/lib.js"></script></head><body></body></html>';
      const external = yield* externalJs(scriptUrls(html, baseUrl)).pipe(
        Effect.provide(stub.layer),
      );
      expect(external).toBe("none");
      expect(stub.calls).toEqual([]);
      expectFail(mergeExternalJs(webMcpDeclarative(html, parseHtml(html)), external));
    }),
  );

  it.effect("inline WebMCP signals take precedence over external JS", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        '<html><head><script src="/assets/app.js"></script></head><body><script>document.modelContext.registerTool({ name: "test", description: "Test the current integration", execute: async () => ({ok: true}) });</script></body></html>',
        { "https://example.com/assets/app.js": js("window.addEventListener('toolcall', f)") },
      );
      expectPass(checkpoint);
      expect(checkpoint.details).toContain("inline scripts");
    }),
  );

  it.effect("gracefully handles failed external JS fetch", () =>
    Effect.gen(function* () {
      expectFail(
        yield* declarativeOf(
          '<html><head><script src="/assets/app.js"></script></head><body></body></html>',
        ),
      );
    }),
  );

  it.effect("resolves relative script paths against base URL", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        '<html><head><script src="/js/bundle.js"></script></head><body></body></html>',
        {
          "https://example.com/js/bundle.js": js(
            "document.modelContext.registerTool({name: 'test'})",
          ),
        },
      );
      expectPartial(checkpoint);
      expect(checkpoint).toMatchObject({
        id: "4.1",
        score: 10,
        reason_code: "webmcp_tool_definition_invalid",
        observed: { source: "external_js" },
      });
      expect(checkpoint.details).toContain("missing required");
    }),
  );

  it.effect("keeps the first classification order of external scripts", () =>
    Effect.gen(function* () {
      const scripts = '<script src="/a.js"></script><script src="/b.js"></script>';
      const legacyThenInvalid = yield* declarativeOf(page(scripts), {
        "https://example.com/a.js": js("navigator.modelContext.x"),
        "https://example.com/b.js": js("document.modelContext.registerTool({})"),
      });
      expect(legacyThenInvalid.observed).toEqual({ source: "external_js" });
      expect(legacyThenInvalid.score).toBe(15);
      const invalidThenLegacy = yield* declarativeOf(page(scripts), {
        "https://example.com/a.js": js("document.modelContext.registerTool({})"),
        "https://example.com/b.js": js("navigator.modelContext.x"),
      });
      expect(invalidThenLegacy.score).toBe(15);
      const notFound = yield* declarativeOf(page(scripts), {
        "https://example.com/a.js": {
          ...js("document.modelContext.registerTool({})"),
          status: 404,
        },
      });
      expectFail(notFound);
    }),
  );

  it.effect.each<readonly [string, string]>([
    [repeat("x", 200), "partial"],
    [repeat("x", 201), "fail"],
    [repeat("é", 100), "partial"],
    [repeat("é", 101), "fail"],
    [repeat("😀", 50), "partial"],
    [repeat("😀", 51), "fail"],
  ])("counts the gap after modelContext in bytes, as the Elixir pattern does %#", ([gap, status]) =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        page(`<script>x.modelContext${gap}registerTool;</script>`),
      );
      expect(checkpoint.status).toBe(status);
    }),
  );

  it.effect("recommendation and example use current WebMCP APIs", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(emptyHtml);
      const guidance = `${checkpoint.recommendation ?? ""}${checkpoint.code_example ?? ""}`;
      expect(guidance).toContain("document.modelContext.registerTool");
      expect(guidance).toContain("toolname");
      expect(guidance).toContain("tooldescription");
      expect(guidance).not.toContain("navigator.modelContext");
      expect(guidance).not.toContain("provideContext");
      expect(guidance).not.toContain("tool-name");
    }),
  );
});

describe("4.1 WebMCP real-world adapter shapes", () => {
  it.effect("pass when Shopify's feature-detecting inline loader is present", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        page(
          '<script>(()=>{var d="shopify:webmcp_adapter_loaded",n=Symbol.for("shopify.webmcp_adapter_loading");function s(c,a,{win:r=window,doc:o=document}={}){function u(){return typeof(o.modelContext||r.navigator?.modelContext)?.registerTool=="function"}function f(){if(r[n]||!u())return;let e=o.createElement("script");e.type="module",e.src=c,o.head.appendChild(e)}f()}s("https:\\/\\/cdn.shopify.com\\/storefront\\/webmcp\\/webmcp-0.1.1.js","");})();</script>',
        ),
      );
      expectPass(checkpoint);
      expect(checkpoint.details).toBe(
        "Found a source signature for Shopify's storefront WebMCP adapter. Runtime tool registration and task execution were not verified.",
      );
    }),
  );

  it.effect(
    "pass when registerTool is called through optional chaining as OpenAI documents it",
    () =>
      Effect.gen(function* () {
        expectPass(
          yield* declarativeOf(
            page(
              '<script type="module">await document.modelContext?.registerTool({ name: "search_docs", description: "Search documentation", execute: async () => ({results: []}) });</script>',
            ),
          ),
        );
      }),
  );

  it.effect("keeps a pass of the page when an external script has an invalid tool", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        '<html><head><script src="/js/tools.js"></script></head><body><form toolname="search" tooldescription="Search our products"><input type="text" name="q"></form></body></html>',
        { "https://example.com/js/tools.js": js("document.modelContext.registerTool({})") },
      );
      expectPass(checkpoint);
    }),
  );

  it.effect("partial when a minified abstraction hides the registered tool definition", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        '<html><head><script type="module" src="/_astro/WebMcp.abc123.js"></script></head><body></body></html>',
        {
          "https://example.com/_astro/WebMcp.abc123.js": js(
            'const oe=({documentLike:e,navigatorLike:t}={})=>{const n=e??document,r=t??navigator,o=n?.modelContext??r?.modelContext;return typeof o?.registerTool=="function"?o:void 0},se=(e,t,n)=>{try{return e.registerTool(t,{signal:n}),!0}catch{return!1}};',
          ),
        },
      );
      expectPartial(checkpoint);
      expect(checkpoint.details).toContain("external JavaScript");
    }),
  );

  it.effect(
    "fetches a webmcp-named script even when it sits beyond the external script budget",
    () =>
      Effect.gen(function* () {
        const filler = Arr.join(
          Arr.makeBy(6, (index) => `<script src="/js/chunk${index + 1}.js"></script>`),
          "",
        );
        const text: Record<string, TextResult> = {
          "https://example.com/_astro/WebMcp.astro_type_script.js": js(
            "document.modelContext.registerTool({name: 'lookup_page', description: 'Look up a page', execute: async () => ({})})",
          ),
        };
        for (let index = 1; index <= 6; index += 1) {
          text[`https://example.com/js/chunk${index}.js`] = js(`console.log(${index});`);
        }
        const html = `<html><head>${filler}<script type="module" src="/_astro/WebMcp.astro_type_script.js"></script></head><body></body></html>`;
        expect(scriptUrls(html, baseUrl)).toEqual([
          "https://example.com/_astro/WebMcp.astro_type_script.js",
          "https://example.com/js/chunk1.js",
          "https://example.com/js/chunk2.js",
          "https://example.com/js/chunk3.js",
          "https://example.com/js/chunk4.js",
        ]);
        expectPass(yield* declarativeOf(html, text));
      }),
  );

  it.effect("navigator-only registration without a document fallback stays legacy", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        page('<script>navigator.modelContext.registerTool({ name: "search" });</script>'),
      );
      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.reason_code).toBe("webmcp_legacy_syntax");
    }),
  );

  it.effect("pass when window.toolManager.registerTool is found in inline scripts", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        page(
          '<script>window.toolManager.registerTool({ name: "search", naturalLanguageProperties: { description: "Search products", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: async (input) => ({ results: [] }) });</script>',
        ),
      );
      expectPass(checkpoint);
      expect(checkpoint.name).toBe("WebMCP API");
      expect(checkpoint.details).toContain("window.toolManager.registerTool");
      expect(checkpoint.details).toContain("inline scripts");
    }),
  );

  it("pass for the WebMCP README add-todo example under property_or_method", () => {
    const html = page(`<script>
await window.toolManager.registerTool({
  name: "add-todo",
  naturalLanguageProperties: {
    description: "Add a new item to the user's active todo list.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    outputSchema: { type: "object", properties: { id: { type: "string" }, text: { type: "string" } } },
  },
  async execute({ text }) {
    return await addTodoItem(text);
  }
});
</script>`);
    const checkpoint = webMcpDeclarative(html, parseHtml(html), true, "property_or_method");
    expectPass(checkpoint);
    expect(checkpoint.details).toContain("window.toolManager.registerTool");
  });

  it.effect("flat window.toolManager tool without naturalLanguageProperties is partial", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        page(
          '<script>window.toolManager.registerTool({ name: "search", description: "Search products", execute: async () => ({ results: [] }) });</script>',
        ),
      );
      expectPartial(checkpoint);
      expect(checkpoint).toMatchObject({
        score: 10,
        reason_code: "webmcp_tool_definition_invalid",
      });
    }),
  );

  it.effect("pass when window?.toolManager?.registerTool uses optional chaining", () =>
    Effect.gen(function* () {
      expectPass(
        yield* declarativeOf(
          page(
            '<script type="module">await window?.toolManager?.registerTool({ name: "search_docs", naturalLanguageProperties: { description: "Search documentation", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: async () => ({ results: [] }) });</script>',
          ),
        ),
      );
    }),
  );

  it.effect("pass when window.toolManager.registerTool is found in external JS", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        '<html><head><script src="/assets/tools.js"></script></head><body><p>Hello</p></body></html>',
        {
          "https://example.com/assets/tools.js": js(
            'window.toolManager.registerTool({ name: "get_pricing", naturalLanguageProperties: { description: "Get pricing information", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: async () => ({ prices: [] }) });',
          ),
        },
      );
      expectPass(checkpoint);
      expect(checkpoint).toMatchObject({ reason_code: null, observed: {}, recommendation: null });
      expect(checkpoint.details).toContain("window.toolManager.registerTool");
      expect(checkpoint.details).toContain("external JavaScript");
    }),
  );

  it.effect("incomplete window.toolManager.registerTool receives partial credit", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        page('<script>window.toolManager.registerTool({ name: "test" });</script>'),
      );
      expectPartial(checkpoint);
      expect(checkpoint).toMatchObject({
        score: 10,
        reason_code: "webmcp_tool_definition_invalid",
        observed: { source: "inline" },
      });
    }),
  );

  it.effect("duplicate tool names on window.toolManager receive partial credit", () =>
    Effect.gen(function* () {
      expectPartial(
        yield* declarativeOf(
          page(
            '<script>window.toolManager.registerTool({ name: "search", naturalLanguageProperties: { description: "Search products", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: searchProducts }); window.toolManager.registerTool({ name: "search", naturalLanguageProperties: { description: "Search docs", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: searchDocs });</script>',
          ),
        ),
      );
    }),
  );

  it.effect("conditional dual-interface registration with the same tool name passes", () =>
    Effect.gen(function* () {
      expectPass(
        yield* declarativeOf(
          page(
            '<script>if (window.toolManager) { window.toolManager.registerTool({ name: "search", naturalLanguageProperties: { description: "Search products", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: searchProducts }); } else if (document.modelContext) { document.modelContext.registerTool({ name: "search", description: "Search products", execute: searchProducts }); }</script>',
          ),
        ),
      );
    }),
  );

  it.effect("dual registration with a reused alias name passes in either branch order", () =>
    Effect.gen(function* () {
      const tmFirst = page(
        '<script>if (window.toolManager) { const c = window.toolManager; c.registerTool({ name: "search", naturalLanguageProperties: { description: "Search products", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: searchProducts }); } else if (document.modelContext) { const c = document.modelContext; c.registerTool({ name: "search", description: "Search products", execute: searchProducts }); }</script>',
      );
      const mcFirst = page(
        '<script>if (document.modelContext) { const c = document.modelContext; c.registerTool({ name: "search", description: "Search products", execute: searchProducts }); } else if (window.toolManager) { const c = window.toolManager; c.registerTool({ name: "search", naturalLanguageProperties: { description: "Search products", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: searchProducts }); }</script>',
      );
      expectPass(yield* declarativeOf(tmFirst));
      expectPass(yield* declarativeOf(mcFirst));
    }),
  );

  it.effect.each<readonly [string]>([
    ["<script>this.toolManager.registerTool(new PencilTool());</script>"],
    ["<script>const toolManager = new ToolManager(); toolManager.registerTool(brush);</script>"],
    [
      '<script>mywindow.toolManager.registerTool({ name: "search", naturalLanguageProperties: { description: "Search", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: f });</script>',
    ],
    [
      '<script>this.window.toolManager.registerTool({ name: "search", naturalLanguageProperties: { description: "Search", inputSchema: { type: "object" }, outputSchema: { type: "object" } }, execute: f });</script>',
    ],
  ])("does not treat unrelated toolManager or prefixed window as WebMCP %#", ([body]) =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(page(body));
      expectFail(checkpoint);
      expect(checkpoint.reason_code).toBe("webmcp_missing");
    }),
  );

  it.effect("feature-detected window.toolManager with navigator fallback is not legacy", () =>
    Effect.gen(function* () {
      const checkpoint = yield* declarativeOf(
        page(
          '<script>const ctx = window?.toolManager ?? navigator.modelContext; if (typeof ctx?.registerTool === "function") { ctx.registerTool(tool); }</script>',
        ),
      );
      expectPartial(checkpoint);
      expect(checkpoint).toMatchObject({
        score: 10,
        reason_code: "webmcp_tool_definition_invalid",
      });
    }),
  );

  it.effect("prioritizes a toolmanager-named script beyond the external script budget", () =>
    Effect.gen(function* () {
      const filler = Arr.join(
        Arr.makeBy(6, (index) => `<script src="/js/chunk${index + 1}.js"></script>`),
        "",
      );
      const text: Record<string, TextResult> = {
        "https://example.com/js/toolmanager.js": js(
          "window.toolManager.registerTool({name: 'lookup_page', naturalLanguageProperties: {description: 'Look up a page', inputSchema: {type: 'object'}, outputSchema: {type: 'object'}}, execute: async () => ({})})",
        ),
      };
      for (let index = 1; index <= 6; index += 1) {
        text[`https://example.com/js/chunk${index}.js`] = js(`console.log(${index});`);
      }
      const html = `<html><head>${filler}<script src="/js/toolmanager.js"></script></head><body></body></html>`;
      expect(scriptUrls(html, baseUrl)[0]).toBe("https://example.com/js/toolmanager.js");
      expectPass(yield* declarativeOf(html, text));
    }),
  );
});

describe("4.7 declarative form quality", () => {
  it("skip when no declarative tools found (4.1 fails)", () => {
    expect(formQualityOf(emptyHtml)).toMatchObject({ status: "skip", max_score: 0, score: 0 });
  });

  it("skips legacy hyphenated forms when current imperative WebMCP passes 4.1", () => {
    const html = page(
      '<form tool-name="search_products" tool-description="Search products by keyword"><label for="q">Query</label><input id="q" name="q" tool-param-description="Search keywords"></form><script>document.modelContext.registerTool({ name: "search_products", description: "Search products by keyword", inputSchema: {type: "object"}, execute: async () => ({content: []}) });</script>',
    );
    expect(webMcpDeclarative(html, parseHtml(html)).status).toBe("pass");
    expect(formQualityOf(html)).toMatchObject({ status: "skip", max_score: 0 });
  });

  it("scores only exact current declarative forms when legacy forms are also present", () => {
    const checkpoint = formQualityOf(
      page(
        '<form tool-name="Not-Current" tool-description="x"><input name="legacy"></form><form toolname="search_products" tooldescription="Search products by keyword"><label for="q">Query</label><input id="q" name="q" toolparamdescription="Search keywords"></form>',
      ),
    );
    expect(checkpoint).toMatchObject({ status: "pass", score: 20 });
  });

  it("pass with valid snake_case names, descriptions, labels, and param descriptions", () => {
    const checkpoint = formQualityOf(
      page(
        '<form toolname="search_products" tooldescription="Search products by keyword and category"><label for="q">Query</label><input id="q" type="text" name="q" toolparamdescription="Search keywords"></form>',
      ),
    );
    expect(checkpoint).toMatchObject({
      status: "pass",
      score: 20,
      max_score: 20,
      reason_code: null,
      recommendation: null,
      observed: { forms: 1, score: 20, issues: [] },
      details_bindings: { total: "1" },
    });
    expect(checkpoint.details).toContain("All %{total} declarative forms");
  });

  it("passes for spec-valid names with uppercase letters and hyphens", () => {
    expect(
      formQualityOf(
        page(
          '<form toolname="Search-Products" tooldescription="Search products by keyword"><label for="q">Query</label><input id="q" type="text" name="q" toolparamdescription="Keywords"></form>',
        ),
      ),
    ).toMatchObject({ status: "pass", score: 20 });
  });

  it("partial when tool names contain characters outside the spec", () => {
    const checkpoint = formQualityOf(
      page(
        '<form toolname="Search products" tooldescription="Search products by keyword"><label for="q">Query</label><input id="q" type="text" name="q" toolparamdescription="Keywords"></form>',
      ),
    );
    expect(checkpoint).toMatchObject({
      status: "partial",
      score: 15,
      reason_code: "webmcp_form_annotations_weak",
    });
    expect(resolved(checkpoint)).toContain("1 to 128");
  });

  it("partial when declarative tool names are duplicated", () => {
    const checkpoint = formQualityOf(
      page(
        '<form toolname="search" tooldescription="Search products by keyword"><label for="q1">Query</label><input id="q1" name="q" toolparamdescription="Keywords"></form><form toolname="search" tooldescription="Search help by keyword"><label for="q2">Query</label><input id="q2" name="q" toolparamdescription="Keywords"></form>',
      ),
    );
    expect(checkpoint.status).toBe("partial");
    expect(resolved(checkpoint)).toContain("duplicate tool names");
  });

  it("partial when descriptions are too short", () => {
    const checkpoint = formQualityOf(
      page(
        '<form toolname="search" tooldescription="Search"><label for="q">Query</label><input id="q" type="text" name="q" toolparamdescription="Keywords"></form>',
      ),
    );
    expect(checkpoint).toMatchObject({ status: "partial", score: 15 });
    expect(resolved(checkpoint)).toContain("shorter than 10 chars");
  });

  it("partial when fields lack labels", () => {
    const checkpoint = formQualityOf(
      page(
        '<form toolname="search_products" tooldescription="Search products by keyword"><input type="text" name="q" toolparamdescription="Keywords"></form>',
      ),
    );
    expect(checkpoint).toMatchObject({ status: "partial", score: 17 });
    expect(resolved(checkpoint)).toContain("missing associated labels");
  });

  it("partial when no toolparamdescription on inputs", () => {
    const checkpoint = formQualityOf(
      page(
        '<form toolname="search_products" tooldescription="Search products by keyword"><label for="q">Query</label><input id="q" type="text" name="q"></form>',
      ),
    );
    expect(checkpoint).toMatchObject({ status: "partial", score: 16 });
    expect(resolved(checkpoint)).toContain("toolparamdescription");
  });

  it("lists every issue in order and fails at zero points", () => {
    const checkpoint = formQualityOf(
      page(
        '<form toolname="a b" tooldescription="short"><input type="text"><input type="text" toolparamdescription="x"></form><form toolname="a b" tooldescription="tiny"></form>',
      ),
    );
    // Two fields without a name or label, one of two with a parameter description: 2 points.
    expect(checkpoint).toMatchObject({
      status: "partial",
      score: 2,
      observed: {
        forms: 2,
        issues: [
          "tool names must use 1 to 128 ASCII letters, digits, dots, hyphens, or underscores",
          "duplicate tool names",
          "tool descriptions shorter than 10 chars",
          "fields missing name attribute",
          "fields missing associated labels",
        ],
      },
    });
    const empty = formQualityOf(page('<form toolname="a b" tooldescription="short"></form>'));
    expect(empty).toMatchObject({
      status: "fail",
      score: 0,
      reason_code: "webmcp_form_annotations_weak",
    });
    expect(empty.details_bindings).toEqual({
      total: "1",
      issues:
        "tool names must use 1 to 128 ASCII letters, digits, dots, hyphens, or underscores, tool descriptions shorter than 10 chars",
    });
  });

  it("counts the description length in graphemes", () => {
    const checkpoint = formQualityOf(
      page(
        '<form toolname="a" tooldescription="👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽👍🏽"><label for="q">Q</label><input id="q" name="q" toolparamdescription="x"></form>',
      ),
    );
    expect(checkpoint.score).toBe(15);
  });
});

describe("4.9 interactive surface coverage", () => {
  it("skip when no interactive surfaces found", () => {
    expect(coverageOf(emptyHtml)).toMatchObject({ status: "skip", max_score: 0 });
  });

  it("legacy form annotations do not receive current coverage credit", () => {
    expect(
      coverageOf(
        page(
          '<form tool-name="search" tool-description="Search products"><input type="text" name="q"></form>',
        ),
      ),
    ).toMatchObject({ status: "fail", score: 0, reason_code: "webmcp_surface_coverage_low" });
  });

  it("pass with full score when all forms have current annotations", () => {
    const checkpoint = coverageOf(
      page(
        '<form toolname="search" tooldescription="Search products"><input type="text" name="q"></form>',
      ),
    );
    expect(checkpoint).toMatchObject({
      status: "pass",
      score: 20,
      max_score: 20,
      reason_code: null,
      recommendation: null,
      observed: { covered: 2, surfaces: 2, coverage_percent: 100 },
    });
  });

  it("excludes hidden inert forms from the interactive coverage denominator", () => {
    const checkpoint = coverageOf(
      page(
        '<form toolname="search" tooldescription="Search products"><input type="text" name="q"></form><div hidden inert aria-hidden="true"><form action="/secondary-search"><input type="text" name="secondary-query"></form></div>',
      ),
    );
    expect(checkpoint).toMatchObject({ status: "pass", score: 20 });
    expect(resolved(checkpoint)).toContain("Forms: 1/1");
  });

  it("excludes an inert form that is not hidden", () => {
    const checkpoint = coverageOf(
      page(
        '<form toolname="search" tooldescription="Search products"><input type="text" name="x"></form><div inert><form><input name="y"></form></div>',
      ),
    );
    expect(resolved(checkpoint)).toContain("Forms: 1/1");
  });

  it("excludes template content from the interactive coverage denominator", () => {
    const checkpoint = coverageOf(
      page(
        '<form toolname="search" tooldescription="Search products"><input type="text" name="q"></form><template><form action="/future-search"><input type="text" name="future-query"></form></template>',
      ),
    );
    expect(checkpoint.status).toBe("pass");
    expect(resolved(checkpoint)).toContain("Forms: 1/1");
  });

  it("fail when forms exist but none have tool annotations", () => {
    const checkpoint = coverageOf(
      page(
        '<form action="/search"><input type="text" name="q"></form><form action="/contact"><input type="email" name="email"></form>',
      ),
    );
    expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
    expect(resolved(checkpoint)).toContain("0/");
  });

  it("partial when some forms have annotations", () => {
    const checkpoint = coverageOf(
      page(
        '<form toolname="search" tooldescription="Search products"><input type="text" name="q"></form><form action="/contact"><input type="email" name="email"><textarea name="message"></textarea></form>',
      ),
    );
    // Forms 1/2 (3), search 1/1 (4), ratio 2/3 (3): 10 of 13 points.
    expect(checkpoint).toMatchObject({
      status: "partial",
      score: 15,
      observed: { covered: 2, surfaces: 3, coverage_percent: 67 },
    });
    expect(checkpoint.details).toContain("interactive surfaces covered");
    expect(checkpoint.details_bindings).toMatchObject({
      annotated_forms: "1",
      total_forms: "2",
      covered_search: "1",
      search_total: "1",
    });
  });

  it("scores buttons and filters that have no annotated form", () => {
    const checkpoint = coverageOf(
      page(
        '<button>Delete item</button><select name="sort"><option>a</option></select><fieldset><legend>Filter</legend></fieldset>',
      ),
    );
    expect(checkpoint).toMatchObject({
      status: "fail",
      score: 0,
      observed: { covered: 0, surfaces: 3, coverage_percent: 0 },
      details_bindings: { action_total: "1", filter_total: "2" },
    });
    const covered = coverageOf(
      page(
        '<form toolname="t" tooldescription="d"><button>Delete item</button><select name="sort"></select><button>Add</button></form><button>Remove</button>',
      ),
    );
    // Forms 6, buttons 2 of 3 covered (2), filters 1 of 1 (3), ratio 4/5 (3): 14 of 16.
    expect(covered).toMatchObject({ status: "pass", score: 18 });
  });
});

describe("same-origin script selection", () => {
  it("keeps the Elixir result for a relative source without a slash", () => {
    // Elixir joins "app.js" to the origin as "https://example.comapp.js", another host.
    expect(scriptUrls('<script src="app.js"></script>', "https://example.com")).toEqual([]);
  });
  it.effect("reads a script of the site that redirects to another origin", () =>
    Effect.gen(function* () {
      const tool =
        'document.modelContext.registerTool({ name: "search", description: "Search", execute: async () => {} })';
      const checkpoint = yield* declarativeOf('<script src="/tools.js"></script>', {
        [`${baseUrl}/tools.js`]: { ...js(tool), final_url: "https://cdn.example.net/tools.js" },
      });
      expect(checkpoint.status).toBe("pass");
    }),
  );

  it("keeps scripts on the page origin and drops other ports and schemes", () => {
    const html = [
      '<script src="/app.js"></script>',
      '<script src="https://EXAMPLE.com:443/case.js"></script>',
      '<script src="https://example.com:8443/port.js"></script>',
      '<script src="http://example.com/scheme.js"></script>',
      '<script src="https://user@example.com/creds.js"></script>',
      '<script src="https://cdn.example.net/lib.js"></script>',
    ];
    expect(scriptUrls(Arr.join(html, "\n"), "https://example.com")).toEqual([
      "https://example.com/app.js",
      "https://EXAMPLE.com:443/case.js",
    ]);
  });

  it.each([
    ['<script src="a.js">', ["a.js"]],
    ["<SCRIPT TYPE=module SRC = 'b.js' >", ["b.js"]],
    ['<script data-src="x" src="c.js">', ["c.js"]],
    ['<script src="a.js" src="b.js">', ["b.js"]],
    ['<script src="a>b">', ["a>b"]],
    ['<scripts src="a.js">', []],
    ['<script xsrc="a.js">', []],
    ['<script src="">', []],
    ['<script src="a.js"', []],
    ["<script src=\"a.js'>", ["a.js"]],
    ['<script <script src="a.js">', ["a.js"]],
    ['<script src="a.js"><script src="b.js">', ["a.js", "b.js"]],
  ])("reads the src of %j as the Elixir pattern does", (html, expected) => {
    expect(scriptSources(html)).toEqual(expected);
  });

  it.each([
    ["unclosed script tags", 3_125, (size: number) => repeat("<script ", size)],
    [
      "repeated unclosed src attributes",
      1_500,
      (size: number) => `<script ${repeat(' src="x', size)}`,
    ],
    ["unclosed double-quoted script src", 1_500, (size: number) => repeat('<script src="', size)],
    [
      "unclosed single-quoted script tags",
      1_500,
      (size: number) => repeat("<script src='a'", size),
    ],
  ] as const)(
    "reads hostile script tags (%s) in linear time",
    scalingTestOptions,
    (_name, size, make) => {
      expectLinearTime(size, make, scriptSources);
    },
  );
});

describe("same-origin script selection from the parsed page", () => {
  const urlsOf = (html: string, pageUrl = "https://example.com/shop/index.html") =>
    documentScriptUrls(parseHtml(html) ?? [], pageUrl);

  it("resolves a relative script source against the page URL", () => {
    const html = [
      '<script src="app.js"></script>',
      '<script src="../up.js"></script>',
      '<script src="./here.js"></script>',
      '<script src="//example.com/scheme-relative.js"></script>',
    ];
    expect(urlsOf(Arr.join(html, "\n"))).toEqual([
      "https://example.com/shop/app.js",
      "https://example.com/up.js",
      "https://example.com/shop/here.js",
      "https://example.com/scheme-relative.js",
    ]);
  });

  it("resolves a source against the first base element with an href", () => {
    const html =
      '<head><base target="_top"><base href="/assets/"><base href="/other/"></head><script src="app.js"></script>';
    expect(urlsOf(html)).toEqual(["https://example.com/assets/app.js"]);
  });

  it("does not apply a base element to the scripts before it", () => {
    const html =
      '<script src="early.js"></script><base href="/assets/"><script src="late.js"></script>';
    expect(urlsOf(html)).toEqual([
      "https://example.com/shop/early.js",
      "https://example.com/assets/late.js",
    ]);
  });

  it("uses the first base element, also when it gives no HTTP(S) URL", () => {
    const html = '<base href="data:,x"><base href="/other/"><script src="app.js"></script>';
    expect(urlsOf(html)).toEqual(["https://example.com/shop/app.js"]);
  });

  it("skips a data block with a source, so it takes no slot", () => {
    const types = [
      "application/json",
      "application/ld+json",
      "importmap",
      "speculationrules",
      " text/plain ",
      "text/x-handlebars-template",
      "text/ng-template",
    ];
    const blocks = Arr.map(types, (type) => `<script type="${type}" src="/data.js"></script>`);
    expect(urlsOf(`${Arr.join(blocks, "")}<script src="/app.js"></script>`)).toEqual([
      "https://example.com/app.js",
    ]);
  });

  it("keeps a script with a JavaScript type, a module, and a type that a loader runs", () => {
    const types = [
      "",
      "text/javascript",
      "MODULE",
      "a1b2c3-text/javascript",
      "text/lazyloadscript",
    ];
    const scripts = Arr.map(
      types,
      (type, index) => `<script type="${type}" src="/${index}.js"></script>`,
    );
    expect(urlsOf(Arr.join(scripts, ""))).toHaveLength(types.length);
  });

  it("skips a nomodule script, but not a module with that attribute", () => {
    const html =
      '<script nomodule src="/old.js"></script><script type="module" nomodule src="/new.js"></script>';
    expect(urlsOf(html)).toEqual(["https://example.com/new.js"]);
  });

  it("drops a script whose base element points to another origin", () => {
    const html = '<base href="https://cdn.example.net/"><script src="app.js"></script>';
    expect(urlsOf(html)).toEqual([]);
  });

  it("skips empty and blank sources, so they take no slot", () => {
    const blanks = Arr.join(Arr.replicate('<script src=" "></script>', 5), "");
    expect(urlsOf(`${blanks}<script src=""></script><script src="/app.js"></script>`)).toEqual([
      "https://example.com/app.js",
    ]);
  });

  it("counts a repeated script one time", () => {
    const repeated = Arr.join(Arr.replicate('<script src="/same.js"></script>', 5), "");
    expect(urlsOf(`${repeated}<script src="/app.js"></script>`)).toEqual([
      "https://example.com/same.js",
      "https://example.com/app.js",
    ]);
  });

  it("reads only the src attribute, not data-src", () => {
    expect(urlsOf('<script data-src="tools.js"></script>')).toEqual([]);
  });

  it("ignores a base URL and a source above the URL limit", () => {
    const long = repeat("a", 2_100);
    expect(urlsOf(`<base href="/${long}/"><script src="app.js"></script>`)).toEqual([
      "https://example.com/shop/app.js",
    ]);
    expect(urlsOf(`<script src="/${long}.js"></script><script src="/ok.js"></script>`)).toEqual([
      "https://example.com/ok.js",
    ]);
  });

  it(
    "reads a page with a large base element and many scripts in linear time",
    scalingTestOptions,
    () => {
      const page = (size: number) => {
        const scripts = Arr.makeBy(size, (index) => `<script src="s${index}.js"></script>`);
        return parseHtml(`<base href="/${repeat("b", size * 50)}/">${Arr.join(scripts, "")}`) ?? [];
      };
      expectLinearTime(2_000, page, (doc) => documentScriptUrls(doc, "https://example.com/"));
    },
  );

  it("applies the source limit before it trims or resolves the source", () => {
    expect(urlsOf(`<script src="${repeat(" ", 2_050)}/app.js"></script>`)).toEqual([]);
    expect(urlsOf(`<script src="/${repeat("a", 2_100)}/../app.js"></script>`)).toEqual([]);
  });

  it("applies the limit to the resolved URL", () => {
    expect(urlsOf(`<script src="/${repeat("a", 2_040)}"></script>`)).toEqual([]);
  });

  it("encodes a space and a non-ASCII character as a browser does", () => {
    expect(urlsOf('<base href="/my tools/"><script src="app.js"></script>')).toEqual([
      "https://example.com/my%20tools/app.js",
    ]);
    expect(urlsOf('<script src="/café.js"></script>')).toEqual([
      "https://example.com/caf%C3%A9.js",
    ]);
  });

  it("uses the page URL when the base element does not give an HTTP(S) URL", () => {
    for (const href of ["https://[bad/", "data:text/plain,x", "javascript:void(0)"]) {
      expect(urlsOf(`<base href="${href}"><script src="app.js"></script>`)).toEqual([
        "https://example.com/shop/app.js",
      ]);
    }
  });

  it("ignores scripts and base elements inside a template", () => {
    const html =
      '<template><base href="/inert/"><script src="webmcp.js"></script></template><script src="app.js"></script>';
    expect(urlsOf(html)).toEqual(["https://example.com/shop/app.js"]);
  });

  it("counts one script one time after URL normalization", () => {
    const variants = [
      "/a.js",
      "https://EXAMPLE.COM/a.js",
      "https://example.com:443/a.js",
      "https://example.com/./a.js",
      "https://example.com/foo/../a.js#top",
      "/tools.js",
    ];
    const html = Arr.join(
      Arr.map(variants, (src) => `<script src="${src}"></script>`),
      "",
    );
    expect(urlsOf(html)).toEqual(["https://example.com/a.js", "https://example.com/tools.js"]);
  });

  it("trims an absolute source and decodes character references", () => {
    const html =
      '<script src=" https://example.com/app.js "></script><script src="/q.js?a=1&amp;b=2"></script>';
    expect(urlsOf(html)).toEqual([
      "https://example.com/app.js",
      "https://example.com/q.js?a=1&b=2",
    ]);
  });
});
