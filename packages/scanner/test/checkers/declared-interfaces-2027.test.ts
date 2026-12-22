/**
 * The interfaces that a site declares, under methodology `2027-01`: the MCP
 * endpoint of a card, the API descriptions of a catalog, the base of the API
 * error probe, the auth documents and the `execute` method of a WebMCP tool.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import type { CheckerInput } from "../../src/checker.ts";
import { elixirCheckerRules } from "../../src/checker-rules.ts";
import type { Checkpoint } from "../../src/checkpoint.ts";
import { checkAgentProtocols } from "../../src/checkers/agent-protocols.ts";
import { apiBase } from "../../src/checkers/agent-protocols/api-hygiene.ts";
import { catalogApiDescriptions } from "../../src/checkers/agent-protocols/discovery.ts";
import { liveProbeCard } from "../../src/checkers/agent-protocols/mcp.ts";
import { securityChecker } from "../../src/checkers/security.ts";
import type { JsonValue } from "../../src/json.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { registrations } from "../../src/webmcp-registrations.ts";
import { isListedReasonCode } from "../../src/reason-codes.ts";
import { reasonSlug } from "../../src/helpers.ts";
import { type FetchError, RequestRefused, TransportError } from "../../src/fetch-errors.ts";
import { checkAgentAuthMetadata } from "../../src/checkers/security/agent-auth-metadata.ts";
import * as Str from "effect/String";
import { makeStubFetcher, textResult } from "../support/stub-fetcher.ts";

const origin = "https://example.com";
const elixir = elixirCheckerRules("2026-10-30");

type Config = Parameters<typeof makeStubFetcher>[0];

const inputOf = (rules: CheckerInput["rules"], html = ""): CheckerInput => ({
  url: origin,
  requestedUrl: origin,
  finalUrl: origin,
  pageStatus: 200,
  html,
  headers: {},
  surfaces: ["website"],
  apiEndpoint: null,
  completed: [],
  rules,
  fetchResult: { original_url: origin, final_url: origin, redirect_chain: [], ssl_valid: true },
});

const byId = (checkpoints: ReadonlyArray<Checkpoint>): ReadonlyMap<string, Checkpoint> =>
  new Map(Arr.map(checkpoints, (checkpoint) => [checkpoint.id, checkpoint] as const));

const scan = (config: Config, rules = checkerRules202701, html = "") =>
  Effect.gen(function* () {
    const stub = makeStubFetcher(config);
    const result = yield* checkAgentProtocols(inputOf(rules, html)).pipe(
      Effect.provide(stub.layer),
    );
    const posts = Arr.filter(stub.calls, (call) => call.operation === "postJson");
    return {
      checkpoints: byId(result.checkpoints),
      posts: Arr.dedupe(Arr.map(posts, (call) => call.url)),
      urls: Arr.map(stub.calls, (call) => call.url),
    };
  });

describe("4.20: the endpoint of a server card", () => {
  const cardPath = `${origin}/.well-known/mcp.json`;
  const local = `${origin}/api/mcp`;
  const http = "streamable-http";

  it.each<[string, Record<string, JsonValue>]>([
    ["remotes", { remotes: [{ type: http, url: local }] }],
    ["transport.endpoint", { transport: { type: http, endpoint: local } }],
    ["transport.url", { transport: { type: http, url: local } }],
    ["endpoints", { endpoints: [{ transport: http, url: local }] }],
    ["mcpServers", { mcpServers: { a: { type: http, url: local } } }],
    [
      "the local server of a list",
      {
        endpoints: [
          { type: http, url: "https://other.example/mcp" },
          { type: http, url: "/api/mcp" },
        ],
      },
    ],
  ])("probes the endpoint in %s", (_name, fields) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const found = yield* scan({ json: { [cardPath]: { name: "x", ...fields } } });
        expect(found.posts).toEqual([local]);
      }),
    ),
  );

  it.each<[string, Record<string, JsonValue>, string, string]>([
    [
      "transport.url on another origin",
      { transport: { type: http, url: "https://mcp.example.net/mcp" } },
      "skip",
      "not_measured_unsupported",
    ],
    [
      "remotes on another origin",
      { remotes: [{ type: http, url: "https://mcp.example.net/mcp" }] },
      "skip",
      "not_measured_unsupported",
    ],
    [
      "a server without a transport type",
      { mcpServers: { a: { url: local } } },
      "skip",
      "not_measured_unsupported",
    ],
    ["no endpoint", {}, "fail", "mcp_live_endpoint_missing"],
    [
      "a transport without a URL",
      { transport: { type: http } },
      "fail",
      "mcp_live_endpoint_missing",
    ],
    [
      "an empty URL in a list",
      { endpoints: [{ type: http, url: "" }] },
      "fail",
      "mcp_live_endpoint_missing",
    ],
    [
      "an empty URL in the transport",
      { transport: { type: http, url: "" } },
      "fail",
      "mcp_live_endpoint_missing",
    ],
    ["an empty list", { remotes: [], endpoints: [] }, "fail", "mcp_live_endpoint_missing"],
  ])("judges a card with %s", (_name, fields, status, reason) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const found = yield* scan({ json: { [cardPath]: { name: "x", ...fields } } });
        expect(found.checkpoints.get("4.20")).toMatchObject({ status, reason_code: reason });
        expect(found.posts).toEqual([]);
      }),
    ),
  );

  it.each<[string, Record<string, JsonValue>]>([
    [
      "a local transport before a foreign remote",
      {
        transport: { type: http, url: local },
        remotes: [{ type: http, url: "https://other.example/mcp" }],
      },
    ],
    [
      "a local transport next to an empty remote",
      { transport: { type: http, url: local }, remotes: [{}] },
    ],
    [
      "a local HTTP server after a local SSE server",
      {
        endpoints: [
          { type: "sse", url: `${origin}/sse` },
          { type: http, url: local },
        ],
      },
    ],
    [
      "a local HTTP server after a local SSE server in mcpServers",
      { mcpServers: { a: { type: "sse", url: "/sse" }, b: { type: http, url: "/api/mcp" } } },
    ],
    [
      "a relative remote after a foreign remote",
      {
        remotes: [
          { type: http, url: "https://other.example/mcp" },
          { type: http, url: "/api/mcp" },
        ],
      },
    ],
  ])("prefers %s", (_name, fields) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const found = yield* scan({ json: { [cardPath]: { name: "x", ...fields } } });
        expect(found.posts).toEqual([local]);
      }),
    ),
  );

  it("keeps the server of a card that names its transport", () => {
    const card = { transport: { type: http, url: local }, endpoints: [{ url: "/x" }] };
    expect(liveProbeCard(origin, card)["transport"]).toEqual({
      type: http,
      endpoint: local,
    });
  });
});

describe("4.5: the API descriptions of the catalog", () => {
  const catalogUrl = `${origin}/.well-known/api-catalog`;
  const catalog = (...links: ReadonlyArray<JsonValue>): JsonValue => ({
    linkset: [{ anchor: `${origin}/api`, "service-desc": [...links] }],
  });
  const openapi =
    '{"openapi":"3.1.0","info":{"title":"x","version":"1"},"paths":{"/api/items":{"get":{"responses":{"200":{"description":"x"}}}}}}';
  const document = textResult(openapi, { content_type: "application/json" });
  const api = `${origin}/api/openapi.json`;
  const apiType = "application/vnd.oai.openapi+json;version=3.1";

  it.each([api, "/api/openapi.json"])("reads the document at %s", (href) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const config = {
          json: { [catalogUrl]: catalog({ href, type: apiType }) },
          text: { [api]: document },
        };
        const next = yield* scan(config);
        expect(next.checkpoints.get("4.5")).toMatchObject({
          status: "pass",
          details_bindings: { url: api },
        });
        const old = yield* scan(config, elixir);
        expect(old.checkpoints.get("4.5")?.status).toBe("fail");
        expect(old.urls).not.toContain(api);
      }),
    ),
  );

  it.effect("does not measure a description on another origin only", () =>
    Effect.gen(function* () {
      const href = "https://api.example.net/openapi.json";
      const found = yield* scan({ json: { [catalogUrl]: catalog({ href, type: apiType }) } });
      expect(found.checkpoints.get("4.5")).toMatchObject({
        status: "skip",
        max_score: 0,
        reason_code: "not_measured_unsupported",
      });
      expect(found.urls).not.toContain(href);
    }),
  );

  it.effect("fails when the description on the site is no OpenAPI document", () =>
    Effect.gen(function* () {
      const found = yield* scan({
        json: { [catalogUrl]: catalog({ href: api, type: apiType }) },
        text: { [api]: textResult("<html>Not found</html>", { content_type: "text/html" }) },
      });
      expect(found.checkpoints.get("4.5")).toMatchObject({
        status: "fail",
        reason_code: "openapi_missing",
      });
    }),
  );

  it.effect("does not measure a description that times out or redirects away", () =>
    Effect.gen(function* () {
      const answer = (error: FetchError) =>
        scan({
          json: { [catalogUrl]: catalog({ href: api, type: apiType }) },
          text: { [api]: error },
        });
      const slow = yield* answer(new TransportError({ reason: "timeout" }));
      expect(slow.checkpoints.get("4.5")).toMatchObject({
        status: "skip",
        reason_code: "not_measured_timeout",
      });
      const away = yield* answer(new RequestRefused({ reason: "cross_origin_redirect" }));
      expect(away.checkpoints.get("4.5")).toMatchObject({
        status: "skip",
        reason_code: "not_measured_unsupported",
      });
    }),
  );

  it.effect("refuses a document without a version number", () =>
    Effect.gen(function* () {
      const body = Str.replace(openapi, "3.1.0", "3.not-a-version");
      const found = yield* scan({
        json: { [catalogUrl]: catalog({ href: api, type: apiType }) },
        text: { [api]: textResult(body, { content_type: "application/json" }) },
      });
      expect(found.checkpoints.get("4.5")?.status).toBe("fail");
    }),
  );

  it.effect("resolves a relative server against the URL of the document", () =>
    Effect.gen(function* () {
      const body = Str.replace(openapi, '"paths"', '"servers":[{"url":"./v1"}],"paths"');
      const found = yield* scan({
        json: { [catalogUrl]: catalog({ href: api, type: apiType }) },
        text: { [api]: textResult(body, { content_type: "application/json" }) },
      });
      expect(found.urls).toContain(`${origin}/api/v1/api/items`);
    }),
  );

  it.effect("reads at most three descriptions", () =>
    Effect.gen(function* () {
      const hrefs = Arr.makeBy(6, (index) => `${origin}/api/${index}/openapi.json`);
      const links = Arr.map(hrefs, (href) => ({ href, type: apiType }));
      const found = yield* scan({ json: { [catalogUrl]: catalog(...links) } });
      expect(Arr.filter(found.urls, (called) => Arr.contains(hrefs, called))).toEqual(
        Arr.take(hrefs, 3),
      );
    }),
  );

  it.each<[string, JsonValue, boolean]>([
    ["an OpenAPI type", { href: "/x", type: "application/openapi+json" }, true],
    ["a JSON file without a type", { href: "/v1/spec.json" }, true],
    ["a YAML file", { href: "/specs/actions.yaml", type: "text/yaml" }, true],
    ["OpenAPI in /.well-known/", { href: "/.well-known/openapi", type: "application/json" }, true],
    ["a REST index", { href: "/wp-json/", type: "application/json" }, true],
    [
      "an MCP server card",
      { href: "/.well-known/mcp/server-card.json", type: "application/json" },
      false,
    ],
    [
      "a card outside /.well-known/",
      { href: "/ai/mcp/server-card", type: "application/json" },
      false,
    ],
    ["a card type", { href: "/card", type: "application/mcp-server-card+json" }, false],
    ["an XML schema", { href: "/dataset-schema.xsd", type: "application/xml" }, false],
    ["a docs page", { href: "https://docs.example.net/api/", type: "text/html" }, false],
    ["a Swagger UI page", { href: "/swagger-ui/index.html", type: "text/html" }, false],
    ["an XML schema without a type", { href: "/schema.xsd" }, false],
    [
      "a specification in /.well-known/",
      { href: "/.well-known/my-api.json", type: "application/json" },
      true,
    ],
    ["an MCP document", { href: "/.well-known/mcp.json", type: "application/json" }, false],
    ["a text file", { href: "/llms-full.txt", type: "text/plain" }, false],
  ])("reads %s as an API description: %#", (_name, link, expected) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const config = { json: { [catalogUrl]: catalog(link) } };
        const found = yield* catalogApiDescriptions(origin).pipe(
          Effect.provide(makeStubFetcher(config).layer),
        );
        expect(found.length === 1).toBe(expected);
        const result = yield* scan(config);
        expect(result.checkpoints.get("4.10")?.evidence?.["service_desc"]).toBe(expected);
      }),
    ),
  );
});

describe("4.22: the base of the error probe", () => {
  const base = (paths: ReadonlyArray<string>, rule: "any_path" | "api_paths" = "api_paths") => {
    const found = apiBase(
      origin,
      { paths: Rec.fromEntries(Arr.map(paths, (path) => [path, {}])) },
      rule,
    );
    return found.ok ? found.url : found.reason;
  };

  it.each<[ReadonlyArray<string>, string]>([
    [["/llms.txt", "/wp-json/wp/v2/posts"], `${origin}/wp-json/wp/v2/posts`],
    [["/", "/api/items"], `${origin}/api/items`],
    [["/api/items.json", "/api/pages.json"], `${origin}/api`],
    [["/1.1/search/tweets.json"], `${origin}/1.1/search`],
    [["/api/v1.2"], `${origin}/api/v1.2`],
    [["/v1/{file}.json", "/v1/list"], origin],
    [["/llms.txt", "/robots.txt", "/"], "no_api_path"],
    [["/.well-known/agent.json", "/.well-known/health"], "no_api_path"],
    [[], "no_api_path"],
  ])("of %j is %s", (paths, expected) => {
    expect(base(paths)).toBe(expected);
  });

  it.each<[string, ReadonlyArray<string>, string]>([
    ["/api/v1", ["/"], `${origin}/api/v1`],
    ["/api/v1", ["/search.json"], `${origin}/api/v1`],
    ["/api/v1/", ["/items/list"], `${origin}/api/v1/items/list`],
    ["/api/v1", [], `${origin}/api/v1`],
    ["/", ["/"], "no_api_path"],
  ])("on the server %s with %j is %s", (server, paths, expected) => {
    const spec = {
      servers: [{ url: server }],
      paths: Rec.fromEntries(Arr.map(paths, (path) => [path, {}])),
    };
    const found = apiBase(origin, spec, "api_paths");
    expect(found.ok ? found.url : found.reason).toBe(expected);
  });

  it.effect("skips a document whose paths are no object", () =>
    Effect.gen(function* () {
      const body = '{"openapi":"3.1.0","info":{"title":"x","version":"1"},"paths":null}';
      const found = yield* scan({
        text: {
          [`${origin}/openapi.json`]: textResult(body, { content_type: "application/json" }),
        },
      });
      expect(found.checkpoints.get("4.22")).toMatchObject({
        status: "skip",
        evidence: { skip_reason: "paths_not_a_map" },
      });
    }),
  );

  it("lists the reason code of a missing API path that succeeds", () => {
    expect(isListedReasonCode(reasonSlug("api_error", "soft_404_in_api"))).toBe(true);
  });

  it("keeps the old base under the older rule", () => {
    expect(base(["/llms.txt", "/wp-json/wp/v2/posts"], "any_path")).toBe(`${origin}/llms.txt`);
  });

  it.effect("skips a document that lists only web files", () =>
    Effect.gen(function* () {
      const body =
        '{"openapi":"3.1.0","info":{"title":"x","version":"1"},"paths":{"/llms.txt":{"get":{}}}}';
      const config = {
        text: {
          [`${origin}/openapi.json`]: textResult(body, { content_type: "application/json" }),
        },
      };
      const next = yield* scan(config);
      expect(next.checkpoints.get("4.22")).toMatchObject({
        status: "skip",
        max_score: 0,
        evidence: { skip_reason: "no_api_path" },
      });
      const old = yield* scan(config, elixir);
      // The older rule asks for a path below the text file.
      expect(old.checkpoints.get("4.22")?.evidence?.["url"]).toContain("/llms.txt/");
    }),
  );
});

describe("ia.agent-auth-metadata: the auth documents", () => {
  const server = `${origin}/.well-known/oauth-authorization-server`;
  const openid = `${origin}/.well-known/openid-configuration`;
  const resource = `${origin}/.well-known/oauth-protected-resource`;
  const page = { contentLink: { id: 1 }, name: "Homepage" };
  const metadata = { issuer: origin, token_endpoint: `${origin}/token` };

  const auth = (json: Record<string, JsonValue>) =>
    Effect.gen(function* () {
      const result = yield* securityChecker
        .check(inputOf(checkerRules202701))
        .pipe(Effect.provide(makeStubFetcher({ json }).layer));
      const found = byId(result.checkpoints).get("ia.agent-auth-metadata");
      return [found?.status, found?.evidence?.["advertises"] ?? null];
    });

  it.effect("reads no other JSON as an auth document", () =>
    Effect.gen(function* () {
      expect(yield* auth({ [server]: page, [resource]: page })).toEqual(["fail", null]);
      // The second discovery path counts after other JSON at the first one.
      expect(yield* auth({ [server]: page, [openid]: metadata })).toEqual(["partial", ["auth"]]);
      expect(yield* auth({ [server]: metadata })).toEqual(["partial", ["auth"]]);
      expect(yield* auth({ [server]: { issuer: "" }, [openid]: metadata })).toEqual([
        "partial",
        ["auth"],
      ]);
      expect(yield* auth({ [server]: { issuer: "City Council" } })).toEqual(["fail", null]);
    }),
  );

  it.effect("detects no protected interface without an authorization server", () =>
    Effect.gen(function* () {
      const open = { resource: origin, bearer_methods_supported: [] };
      expect(yield* auth({ [resource]: open })).toEqual(["fail", null]);
      const closed = { resource: origin, authorization_servers: [origin] };
      expect(yield* auth({ [resource]: closed })).toEqual(["partial", ["auth"]]);
    }),
  );
});

describe("ia.agent-auth-metadata: the metadata of a named server", () => {
  it.effect("reads the OpenID document after other JSON at the OAuth path", () =>
    Effect.gen(function* () {
      const issuer = "https://login.example.net";
      const json = {
        [`${issuer}/.well-known/oauth-authorization-server`]: { name: "Homepage" },
        [`${issuer}/.well-known/openid-configuration`]: {
          issuer,
          token_endpoint: `${issuer}/token`,
          code_challenge_methods_supported: ["S256"],
          scopes_supported: ["read"],
        },
      };
      const found = yield* checkAgentAuthMetadata({
        baseUrl: origin,
        oauth: undefined,
        resource: { resource: origin, authorization_servers: [issuer] },
        securitySchemes: [],
      }).pipe(Effect.provide(makeStubFetcher({ json }).layer));
      expect(found.status).toBe("pass");
    }),
  );
});

describe("4.1: the execute callback of a WebMCP tool", () => {
  const tool = (execute: string): string =>
    `document.modelContext.registerTool({ name: "search", description: "Search", ${execute} });`;

  it.each([
    ["execute() {}", true],
    ["async execute(input) { return { a: [1, 2] }; }", true],
    ['"execute"(input) {}', true],
    ["async 'execute' (input) {}", true],
    ["*execute() {}", true],
    ["async *execute() {}", true],
    ["get execute() { return run; }", false],
    ["executeAll() {}", false],
    ["run() { execute(); }", false],
    ["execute() {}, execute: null", false],
    ["/* runs */ execute() {}", true],
    ["/** Runs. */\n// now\nasync execute() {}", true],
    ["// execute() {}\n run() {}", false],
  ])("reads %s as a method: %s", (execute, valid) => {
    const [found] = registrations(tool(execute), "property_or_method");
    expect(found?.valid).toBe(valid);
    expect(registrations(tool(execute))[0]?.valid).toBe(false);
  });

  it.effect("passes a page with a method, and keeps the older rule", () =>
    Effect.gen(function* () {
      const html = `<script>${tool("async execute(input) { return {}; }")}</script>`;
      expect((yield* scan({}, checkerRules202701, html)).checkpoints.get("4.1")?.status).toBe(
        "pass",
      );
      expect((yield* scan({}, elixir, html)).checkpoints.get("4.1")?.status).toBe("partial");
    }),
  );
});
