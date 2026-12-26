/**
 * Port of `test/isagentready/scanning/checkers/agent_protocols/open_api_test.exs`.
 * The test "reuses the 4.5 OpenAPI fetch for actionability scoring" is in
 * `agent-protocols.test.ts`, because it tests the composition.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import type { TextResult } from "../../../src/fetcher.ts";
import { isJsonObject, type JsonValue } from "../../../src/json.ts";
import type { JsonObject } from "../../../src/checkers/agent-protocols/module.ts";
import {
  isUsableDocument,
  type OpenApiDiscovery,
  openApiCheck,
  openApiQuality,
  parseDocument,
} from "../../../src/checkers/agent-protocols/open-api.ts";
import { jsonField } from "../../../src/checkers/agent-protocols/support.ts";
import { repeat } from "../../support/text.ts";
import { baseUrl, encodeJson, mockFetcher } from "./case.ts";
import { cpuNow } from "@isagentready/test-support/cpu-time";
import {
  expectLinearTime,
  heavyTestTimeout,
  scalingTestOptions,
} from "@isagentready/test-support/scaling";

const openapiJsonUrl = "https://example.com/openapi.json";
const specUrl = openapiJsonUrl;

const text = (
  body: string,
  contentType: string,
  overrides: Partial<TextResult> = {},
): TextResult => ({
  body,
  status: 200,
  content_type: contentType,
  headers: { "content-type": contentType },
  final_url: "",
  ...overrides,
});

/** A response at its own URL, as the Elixir mock gives `final_url` the endpoint. */
const at = (
  url: string,
  body: string,
  contentType: string,
  overrides: Partial<TextResult> = {},
): Record<string, TextResult> => ({
  [url]: text(body, contentType, { final_url: url, ...overrides }),
});

const discover = (responses: Record<string, TextResult>): Effect.Effect<OpenApiDiscovery> =>
  openApiCheck(baseUrl).pipe(Effect.provide(mockFetcher({ text: responses }).layer));

const check = (responses: Record<string, TextResult>): Effect.Effect<Checkpoint> =>
  Effect.map(discover(responses), (result) => result.checkpoint);

const qualityOf = (responses: Record<string, TextResult>): Effect.Effect<Checkpoint> =>
  Effect.map(discover(responses), (result) => openApiQuality(result.json, result.endpoint));

const json = encodeJson;

const surfaceEvidence = (checkpoint: Checkpoint): JsonValue | undefined =>
  checkpoint.details_bindings?.["surface_evidence"];

const actionableResponses: JsonObject = {
  "200": {
    description: "Items",
    content: { "application/json": { schema: { $ref: "#/components/schemas/Items" } } },
  },
  "400": {
    description: "Invalid request",
    content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
  },
};

const describedSchemas: JsonObject = {
  Items: { type: "object", description: "Item collection" },
  Error: { type: "object", description: "Error response" },
};

const bindings = (checkpoint: Checkpoint): Readonly<Record<string, JsonValue>> =>
  checkpoint.details_bindings ?? {};

describe("4.5 OpenAPI / API documentation", () => {
  it.effect("uses one guarded discovery request and rejects off-origin final URLs and ports", () =>
    Effect.gen(function* () {
      for (const finalUrl of [
        "https://other.example/openapi.json",
        "https://example.com:444/openapi.json",
      ]) {
        const stub = mockFetcher({
          textSameOrigin: at(
            openapiJsonUrl,
            json({ openapi: "3.1.0", paths: {} }),
            "application/json",
            {
              final_url: finalUrl,
            },
          ),
        });
        const result = yield* openApiCheck(baseUrl).pipe(Effect.provide(stub.layer));
        expect(result).toMatchObject({ json: null, endpoint: null });
        expect(result.checkpoint.status).toBe("fail");
        expect(stub.calls).toEqual([{ operation: "fetchTextSameOrigin", url: openapiJsonUrl }]);
      }
    }),
  );

  it.effect("stops at a redirect to another origin also after a non-2xx response", () =>
    Effect.gen(function* () {
      const stub = mockFetcher({
        textSameOrigin: at(openapiJsonUrl, "", "text/html", {
          status: 404,
          final_url: "https://other.example/x",
        }),
      });
      const result = yield* openApiCheck(baseUrl).pipe(Effect.provide(stub.layer));
      expect(result.checkpoint.status).toBe("fail");
      expect(stub.calls.length).toBe(1);
    }),
  );

  it.effect("needs the guarded fetch operation", () =>
    Effect.gen(function* () {
      const stub = mockFetcher({
        text: at(openapiJsonUrl, json({ openapi: "3.1.0" }), "application/json"),
        unsupported: ["fetchTextSameOrigin"],
      });
      const result = yield* openApiCheck(baseUrl).pipe(Effect.provide(stub.layer));
      expect(result.checkpoint.reason_code).toBe("openapi_missing");
      expect(stub.calls).toEqual([]);
    }),
  );

  it.effect("full score for OpenAPI 3.x JSON", () =>
    Effect.gen(function* () {
      const result = yield* discover(
        at(openapiJsonUrl, json({ openapi: "3.1.0", info: { title: "API" } }), "application/json"),
      );
      expect(result.checkpoint).toMatchObject({
        status: "pass",
        score: 20,
        max_score: 20,
        details_bindings: { url: openapiJsonUrl },
      });
      expect(result.json).toEqual({ openapi: "3.1.0", info: { title: "API" } });
      expect(result.endpoint).toBe(openapiJsonUrl);
      expect(surfaceEvidence(result.checkpoint)).toBeUndefined();
    }),
  );

  it.effect("full score for OpenAPI 3.0.x", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check(
        at(openapiJsonUrl, json({ openapi: "3.0.3", info: { title: "API" } }), "application/json"),
      );
      expect(checkpoint).toMatchObject({ status: "pass", score: 20 });
    }),
  );

  it.effect("partial score (15) for Swagger 2.x JSON", () =>
    Effect.gen(function* () {
      const url = "https://example.com/swagger.json";
      const result = yield* discover(
        at(url, json({ swagger: "2.0", info: { title: "API" } }), "application/json"),
      );
      expect(result.checkpoint).toMatchObject({
        status: "partial",
        score: 15,
        reason_code: "openapi_swagger_2",
        observed: { url },
      });
      expect(result.checkpoint.details).toContain("Swagger 2.x");
      expect(result.endpoint).toBe(url);
    }),
  );

  it.effect("full score for OpenAPI 3.x YAML", () =>
    Effect.gen(function* () {
      const body =
        'openapi: "3.1.0"\ninfo:\n  title: My API\n  version: "1.0"\npaths:\n  /widgets:\n    get:\n      responses:\n        "200":\n          description: OK\n';
      const checkpoint = yield* check(
        at("https://example.com/openapi.yaml", body, "application/yaml"),
      );
      expect(checkpoint).toMatchObject({ status: "pass", score: 20 });
      expect(surfaceEvidence(checkpoint)).toEqual(["api"]);
    }),
  );

  it.effect.each(["openapi: 3.1.0\npaths: {}\n", "openapi: 3.1.0\npaths:\n  arbitrary: text\n"])(
    "does not activate API from empty or malformed OpenAPI YAML paths %#",
    (body) =>
      Effect.gen(function* () {
        const checkpoint = yield* check(at(openapiJsonUrl, body, "application/yaml"));
        expect(checkpoint.status).toBe("pass");
        expect(surfaceEvidence(checkpoint)).toBeUndefined();
      }),
  );

  it.effect("does not activate API from syntactically invalid YAML with a callable operation", () =>
    Effect.gen(function* () {
      const body = "openapi: 3.1.0\npaths:\n  /widgets:\n    get:\n      responses: [\n";
      const checkpoint = yield* check(at(openapiJsonUrl, body, "application/yaml"));
      expect(checkpoint.reason_code).toBe("openapi_unparseable");
      expect(surfaceEvidence(checkpoint)).toBeUndefined();
    }),
  );

  it.effect("does not activate API from a document that is not OpenAPI", () =>
    Effect.gen(function* () {
      const result = yield* discover(
        at(openapiJsonUrl, json({ paths: { "/a": { get: {} } } }), "application/json"),
      );
      expect(result).toMatchObject({ json: null, endpoint: null });
      expect(surfaceEvidence(result.checkpoint)).toBeUndefined();
    }),
  );

  it.effect("partial score (15) for Swagger 2.x YAML", () =>
    Effect.gen(function* () {
      const body = 'swagger: "2.0"\ninfo:\n  title: My API\n  version: "1.0"\n';
      const checkpoint = yield* check(
        at("https://example.com/openapi.yaml", body, "application/yaml"),
      );
      expect(checkpoint).toMatchObject({ status: "partial", score: 15 });
    }),
  );

  it.effect("reads an unquoted Swagger version as a number, as yamerl does", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check(at(openapiJsonUrl, "swagger: 2.0\n", "application/yaml"));
      expect(checkpoint.reason_code).toBe("openapi_unparseable");
    }),
  );

  it.effect("ignores HTML responses (SPA soft-404) and continues checking other paths", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check(
        at(openapiJsonUrl, "<!DOCTYPE html><html><body>Login page</body></html>", "text/html"),
      );
      expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("ignores HTML response and finds valid spec at later path", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({
        ...at(openapiJsonUrl, "<html><body>Not found</body></html>", "text/html"),
        ...at(
          "https://example.com/openapi.yaml",
          json({ openapi: "3.1.0", info: { title: "API" } }),
          "application/json",
        ),
      });
      expect(checkpoint).toMatchObject({ status: "pass", score: 20 });
    }),
  );

  it.effect.each<readonly [string, string]>([
    ["<!DOCTYPE html><html><body>App shell</body></html>", "application/octet-stream"],
    ["<html><head><title>404</title></head><body>Not Found</body></html>", "application/json"],
    [" \n<!doctype   HTML>", "application/json"],
    ["\t<HTML>", "application/json"],
    ["<html\n lang=en>", "application/json"],
  ])("detects HTML by body when content-type is not text/html %#", ([body, type]) =>
    Effect.gen(function* () {
      const checkpoint = yield* check(at(openapiJsonUrl, body, type));
      expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("does not read <htmlx> or text after the start as HTML", () =>
    Effect.gen(function* () {
      expect((yield* check(at(openapiJsonUrl, "<htmlx>", "application/json"))).reason_code).toBe(
        "openapi_unparseable",
      );
      expect((yield* check(at(openapiJsonUrl, "x\n<html>", "application/json"))).reason_code).toBe(
        "openapi_unparseable",
      );
    }),
  );

  it.effect("ignores HTML at /api-docs (Swagger UI soft-404)", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check(
        at(
          "https://example.com/api-docs",
          '<html><body><div id="swagger-ui"></div></body></html>',
          "text/html; charset=utf-8",
        ),
      );
      expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("partial score (10) when endpoint returns non-HTML but not OpenAPI", () =>
    Effect.gen(function* () {
      const url = "https://example.com/api-docs";
      const checkpoint = yield* check(
        at(url, json({ docs: "API documentation" }), "application/json"),
      );
      expect(checkpoint).toMatchObject({
        status: "partial",
        score: 10,
        reason_code: "openapi_unparseable",
        observed: { url },
        details_bindings: { url },
      });
    }),
  );

  it.effect("tries endpoints in order and stops at first success", () =>
    Effect.gen(function* () {
      const stub = mockFetcher({
        text: {
          ...at("https://example.com/openapi.yaml", json({ openapi: "3.0.0" }), "application/json"),
          ...at("https://example.com/swagger.json", json({ swagger: "2.0" }), "application/json"),
        },
      });
      const result = yield* openApiCheck(baseUrl).pipe(Effect.provide(stub.layer));
      expect(result.checkpoint).toMatchObject({ status: "pass", score: 20 });
      expect(stub.calls.length).toBe(2);
    }),
  );

  it.effect("checks /.well-known/openapi as a valid path", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check(
        at(
          "https://example.com/.well-known/openapi",
          json({ openapi: "3.1.0", info: { title: "API" } }),
          "application/json",
        ),
      );
      expect(checkpoint).toMatchObject({ status: "pass", score: 20 });
    }),
  );

  it.effect("accepts every 2xx status for the document", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check(
        at(openapiJsonUrl, json({ openapi: "3.1.0" }), "application/json", { status: 203 }),
      );
      expect(checkpoint.status).toBe("pass");
      const redirect = yield* check(
        at(openapiJsonUrl, json({ openapi: "3.1.0" }), "application/json", { status: 300 }),
      );
      expect(redirect.status).toBe("fail");
    }),
  );

  it.effect("does not overflow the stack on a deeply nested path parameter", () =>
    Effect.gen(function* () {
      const nested = `${repeat("[", 20_000)}${repeat("]", 20_000)}`;
      const body = `{"openapi":"3.1.0","paths":{"/a":{"parameters":[${nested}],"get":{"parameters":[]}}}}`;
      const result = yield* discover(at(openapiJsonUrl, body, "application/json"));
      expect(result.checkpoint.status).toBe("pass");
      expect(openApiQuality(result.json, result.endpoint).status).toBe("fail");
    }),
  );

  it.effect("rejects a lone surrogate also through the YAML fallback", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check(
        at(
          openapiJsonUrl,
          '{"openapi": "3.1.0", "x": "\\ud800", "paths": {"/a": {"get": {}}}}',
          "application/json",
        ),
      );
      expect(checkpoint.reason_code).toBe("openapi_unparseable");
      const key = yield* check(
        at(openapiJsonUrl, 'openapi: "3.1.0"\n"\\ud800": 1\n', "application/yaml"),
      );
      expect(key.reason_code).toBe("openapi_unparseable");
    }),
  );

  it.effect("fail when no endpoints found", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({});
      expect(checkpoint).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "openapi_missing",
        observed: {},
      });
      expect(checkpoint.recommendation).not.toBeNull();
    }),
  );

  it.effect("fail when all endpoints return non-2xx status", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check(at(openapiJsonUrl, "", "text/html", { status: 404 }));
      expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("partial score (10) when endpoint returns valid JSON but not OpenAPI/Swagger", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check(
        at(
          openapiJsonUrl,
          json({ version: "1.0", endpoints: ["/users", "/posts"] }),
          "application/json",
        ),
      );
      expect(checkpoint).toMatchObject({ status: "partial", score: 10 });
      expect(checkpoint.details).toContain("could not parse");
    }),
  );

  it("parses JSON first, then YAML, and keeps __proto__ as data", () => {
    expect(parseDocument('{"a":1,"a":2}')).toEqual({ value: { a: 1 } });
    expect(parseDocument("a: 1\nb: [x, y]\n")).toEqual({ value: { a: 1, b: ["x", "y"] } });
    expect(parseDocument("a: [1, 2\n")).toBeUndefined();
    const proto = parseDocument("__proto__: 1\n");
    const value = proto?.value;
    expect(isJsonObject(value) ? jsonField(value, "__proto__") : undefined).toBe(1);
    expect(Object.getPrototypeOf(value)).toBeNull();
  });

  it.each([
    ["repeated mappings", 1_500, (size: number) => repeat("a: ", size)],
    ["unclosed flow sequences", 300, (size: number) => repeat("[", size)],
    ["unclosed escaped string", 3_000, (size: number) => `x: "${repeat("\\\\", size)}`],
    ["repeated sequence entries", 1_500, (size: number) => repeat("- ", size)],
  ] as const)(
    "parses a hostile YAML body (%s) in linear time",
    scalingTestOptions,
    (_name, size, make) => {
      expectLinearTime(size, make, parseDocument);
    },
  );

  it(
    "stops the conversion of nested YAML aliases (billion laughs)",
    () => {
      const levels = ['a: &a ["x", "x", "x", "x", "x", "x", "x", "x", "x", "x"]'];
      for (let level = 1; level < 12; level += 1) {
        const previous = String.fromCharCode(96 + level);
        const name = String.fromCharCode(97 + level);
        levels.push(
          `${name}: &${name} [${Arr.join(
            Arr.makeBy(10, () => `*${previous}`),
            ", ",
          )}]`,
        );
      }
      // An absolute cap: the document is one fixed expansion bomb, and the
      // parser must refuse it inside a fixed amount of work, at any growth rate.
      const started = cpuNow();
      expect(parseDocument(Arr.join(levels, "\n"))).toBeUndefined();
      expect(cpuNow() - started).toBeLessThan(2_000);
      expect(parseDocument("a: &a [1, 2]\nb: [*a, *a]\n")).toEqual({
        value: {
          a: [1, 2],
          b: [
            [1, 2],
            [1, 2],
          ],
        },
      });
    },
    heavyTestTimeout,
  );

  it("checks the usable document shape", () => {
    const paths = { "/a": { get: {} } };
    expect(isUsableDocument({ openapi: "3.1.0", paths })).toBe(true);
    expect(isUsableDocument({ openapi: "3.1\n", paths })).toBe(true);
    expect(isUsableDocument({ openapi: "3.1.0.1", paths })).toBe(false);
    expect(isUsableDocument({ openapi: "3.x", paths })).toBe(false);
    expect(isUsableDocument({ openapi: 3.1, swagger: "2.0", paths })).toBe(true);
    expect(isUsableDocument({ openapi: 3.1, paths })).toBe(false);
    expect(isUsableDocument({ swagger: "2.0", paths })).toBe(true);
    expect(isUsableDocument({ openapi: "3.1.0", paths: {} })).toBe(false);
    expect(isUsableDocument([])).toBe(false);
  });
});

describe("many paths and wide parameters", () => {
  /** `count` paths that reference one path item with `count` parameters. */
  const sharedPathItem = (count: number): JsonObject => {
    const parameters = Arr.makeBy(count, (index) => ({
      name: `p${index}`,
      in: "query",
      schema: { type: "string" },
    }));
    return {
      openapi: "3.1.0",
      shared: {
        parameters,
        get: {
          operationId: "list",
          summary: "List",
          parameters,
          responses: { "200": { description: "ok" } },
        },
      },
      paths: Rec.fromEntries(
        Arr.makeBy(count, (index): readonly [string, JsonValue] => [
          `/p${index}`,
          { $ref: "#/shared" },
        ]),
      ),
    };
  };

  it("reads a document with a parameter that is a list of 200 000 items", () => {
    const wide = Arr.makeBy(200_000, () => 0);
    const document = {
      openapi: "3.1.0",
      paths: { "/a": { parameters: [wide], get: { parameters: [wide] } } },
    };
    expect(isUsableDocument(document)).toBe(true);
    expect(openApiQuality(document, specUrl).observed).toMatchObject({ operations: 1 });
  });

  it("counts each path that references one path item", () => {
    expect(openApiQuality(sharedPathItem(3), specUrl).observed).toMatchObject({
      operations: 3,
      named: 3,
      described: 3,
      typed_inputs: 3,
      response_schemas: 0,
    });
  });

  it("checks many paths that reference one path item in linear time", scalingTestOptions, () => {
    expectLinearTime(125, sharedPathItem, (document) => isUsableDocument(document));
    expectLinearTime(125, sharedPathItem, (document) => openApiQuality(document, specUrl));
  });
});

describe("4.17 OpenAPI actionability quality", () => {
  it.effect(
    "passes with operation ids, typed inputs, responses, errors and schema descriptions",
    () =>
      Effect.gen(function* () {
        const spec = {
          openapi: "3.1.0",
          info: { title: "API", version: "1.0.0" },
          paths: {
            "/search": {
              get: {
                operationId: "searchProducts",
                summary: "Search products",
                parameters: [
                  {
                    name: "q",
                    in: "query",
                    description: "Search query",
                    schema: { type: "string" },
                  },
                ],
                responses: {
                  "200": {
                    description: "Search results",
                    content: {
                      "application/json": {
                        schema: { $ref: "#/components/schemas/SearchResults" },
                      },
                    },
                  },
                  "400": {
                    description: "Invalid request",
                    content: {
                      "application/json": { schema: { $ref: "#/components/schemas/Error" } },
                    },
                  },
                },
              },
            },
          },
          components: {
            schemas: {
              SearchResults: { type: "object", description: "Search result payload" },
              Error: {
                type: "object",
                properties: { message: { type: "string", description: "Error message" } },
              },
            },
          },
        };
        const checkpoint = yield* qualityOf(at(openapiJsonUrl, json(spec), "application/json"));
        expect(checkpoint).toMatchObject({
          status: "pass",
          score: 15,
          max_score: 15,
          reason_code: null,
          recommendation: null,
          observed: {
            url: openapiJsonUrl,
            operations: 1,
            named: 1,
            described: 1,
            typed_inputs: 1,
            response_schemas: 1,
            error_models: 1,
            issues: [],
          },
        });
        expect(bindings(checkpoint)["issues"]).toBe("none");
      }),
  );

  it("accepts referenced parameter schemas as typed inputs", () => {
    const checkpoint = openApiQuality(
      {
        openapi: "3.1.0",
        paths: {
          "/items": {
            get: {
              operationId: "listItems",
              summary: "List items",
              parameters: [
                { name: "cursor", in: "query", schema: { $ref: "#/components/schemas/Cursor" } },
              ],
              responses: {
                "200": actionableResponses["200"] ?? null,
                default: {
                  description: "Error",
                  content: {
                    "application/json": { schema: { $ref: "#/components/schemas/Error" } },
                  },
                },
              },
            },
          },
        },
        components: {
          schemas: {
            Cursor: { type: "string", description: "Pagination cursor" },
            Items: { type: "object", description: "Item list" },
            Error: { type: "object", description: "Error payload" },
          },
        },
      },
      specUrl,
    );
    expect(checkpoint.status).toBe("pass");
    expect(bindings(checkpoint)["typed_inputs"]).toBe("1");
  });

  const swagger = (operation: JsonObject): JsonObject => ({
    swagger: "2.0",
    paths: { "/items": { post: { operationId: "x", summary: "Items", ...operation } } },
    definitions: { Item: { type: "object", description: "One item" } },
  });

  it("reads the types of a Swagger 2.0 document from their own fields", () => {
    const item = { $ref: "#/definitions/Item" };
    const checkpoint = openApiQuality(
      swagger({
        parameters: [
          { name: "q", in: "query", type: "string" },
          { name: "body", in: "body", schema: item },
        ],
        responses: {
          "200": { description: "The items", schema: { type: "array", items: item } },
          "400": { description: "Bad request" },
        },
      }),
      specUrl,
    );
    expect(checkpoint).toMatchObject({ status: "pass", score: 15, observed: { issues: [] } });
  });

  it("finds a Swagger 2.0 parameter without a type and a response without a schema", () => {
    const checkpoint = openApiQuality(
      swagger({
        parameters: [{ name: "q", in: "query" }],
        responses: { "200": { description: "The items" } },
      }),
      specUrl,
    );
    expect(checkpoint.observed).toMatchObject({ typed_inputs: 0, response_schemas: 0 });
  });

  it.each<readonly [string, JsonObject, string]>([
    ["a list of types", { schema: { type: ["string", "null"] } }, "1"],
    ["a constant", { schema: { const: "a" } }, "1"],
    ["an empty list of types", { schema: { type: [] } }, "0"],
    ["a list without a type name", { schema: { type: [1, ""] } }, "0"],
    ["the Swagger 2.0 field", { type: "string" }, "0"],
  ])("reads an OpenAPI 3.1 parameter with %s", (_name, parameter, typed) => {
    const checkpoint = openApiQuality(
      {
        openapi: "3.1.0",
        paths: { "/items": { get: { parameters: [{ name: "q", in: "query", ...parameter }] } } },
      },
      specUrl,
    );
    expect(bindings(checkpoint)["typed_inputs"]).toBe(typed);
  });

  it.each<readonly [string, JsonObject, string]>([
    ["3.1.0", { type: ["bogus"] }, "0"],
    ["3.1.0", { type: ["string", 42] }, "0"],
    ["3.1.0", { type: ["string", "string"] }, "0"],
    ["3.2.0", { type: ["string", "null"] }, "1"],
    ["3.0.4", { type: ["string", "null"] }, "0"],
    ["3.0.4", { const: "a" }, "0"],
    ["3.0.4", { type: "string" }, "1"],
  ])("reads the schema of OpenAPI %s by its own version: %j", (openapi, schema, typed) => {
    const parameters = [{ name: "q", in: "query", schema }];
    const checkpoint = openApiQuality(
      { openapi, paths: { "/items": { get: { parameters } } } },
      specUrl,
    );
    expect(bindings(checkpoint)["typed_inputs"]).toBe(typed);
  });

  it("asks for a schema on a Swagger 2.0 body parameter", () => {
    const parameters = [{ name: "body", in: "body", type: "string" }];
    const checkpoint = openApiQuality(swagger({ parameters }), specUrl);
    expect(bindings(checkpoint)["typed_inputs"]).toBe("0");
  });

  it("resolves reusable operation parameters before scoring typed inputs", () => {
    const checkpoint = openApiQuality(
      {
        openapi: "3.1.0",
        paths: {
          "/items/{item_id}": {
            get: {
              operationId: "getItem",
              summary: "Get one item",
              parameters: [{ $ref: "#/components/parameters/ItemId" }],
              responses: actionableResponses,
            },
          },
        },
        components: {
          parameters: {
            ItemId: { name: "item_id", in: "path", required: true, schema: { type: "string" } },
          },
          schemas: describedSchemas,
        },
      },
      specUrl,
    );
    expect(bindings(checkpoint)["typed_inputs"]).toBe("1");
  });

  it("scores inherited path-item parameters instead of silently ignoring them", () => {
    const checkpoint = openApiQuality(
      {
        openapi: "3.1.0",
        paths: {
          "/items/{item_id}": {
            parameters: [{ $ref: "#/components/parameters/ItemId" }],
            get: {
              operationId: "getItem",
              summary: "Get one item",
              responses: actionableResponses,
            },
          },
        },
        components: {
          parameters: { ItemId: { name: "item_id", in: "path", required: true } },
          schemas: describedSchemas,
        },
      },
      specUrl,
    );
    expect(bindings(checkpoint)["typed_inputs"]).toBe("0");
  });

  it("lets an operation parameter override a path parameter with the same identity", () => {
    const spec = (operationParameters: JsonValue): JsonObject => ({
      openapi: "3.1.0",
      paths: {
        "/items/{item_id}": {
          parameters: [
            { name: "item_id", in: "path" },
            { $ref: "#/components/parameters/Untyped" },
          ],
          get: {
            operationId: "getItem",
            parameters: operationParameters,
            responses: actionableResponses,
          },
        },
      },
      components: { parameters: { Untyped: { name: "x", in: "query" } } },
    });
    const typed = (operationParameters: JsonValue): JsonValue | undefined =>
      bindings(openApiQuality(spec(operationParameters), specUrl))["typed_inputs"];
    expect(
      typed([
        { name: "item_id", in: "path", schema: { type: "string" } },
        { $ref: "#/components/parameters/Untyped", schema: { type: "string" } },
      ]),
    ).toBe("0");
    expect(
      typed([
        { in: "path", name: "item_id", schema: { type: "string" } },
        { $ref: "#/components/parameters/Untyped" },
      ]),
    ).toBe("0");
    expect(typed([{ name: "item_id", in: "path", schema: { type: "string" } }])).toBe("0");
    expect(typed("not a list")).toBe("0");
    const pathOnly = openApiQuality(
      {
        openapi: "3.1.0",
        paths: {
          "/a": {
            parameters: { name: "a", in: "query", schema: { type: "string" } },
            get: { parameters: [{ name: "b", in: "query", schema: { type: "string" } }] },
            post: { parameters: {} },
            put: {},
          },
        },
      },
      specUrl,
    );
    // get: [b] ++ List.wrap(map); post: path params are a map, operation params are not a list.
    expect(bindings(pathOnly)["typed_inputs"]).toBe("2");
  });

  it("resolves reusable Path Item objects before discovering operations", () => {
    const checkpoint = openApiQuality(
      {
        openapi: "3.1.0",
        paths: { "/items/{item_id}": { $ref: "#/components/pathItems/Item" } },
        components: {
          pathItems: {
            Item: {
              parameters: [
                { name: "item_id", in: "path", required: true, schema: { type: "string" } },
              ],
              get: {
                operationId: "getItem",
                summary: "Get one item",
                responses: actionableResponses,
              },
            },
          },
          schemas: describedSchemas,
        },
      },
      specUrl,
    );
    expect(bindings(checkpoint)).toMatchObject({
      total: "1",
      typed_inputs: "1",
      response_schemas: "1",
      error_models: "1",
    });
  });

  it("resolves reusable success and error responses before scoring", () => {
    const checkpoint = openApiQuality(
      {
        openapi: "3.1.0",
        paths: {
          "/items": {
            get: {
              operationId: "listItems",
              summary: "List items",
              responses: {
                "200": { $ref: "#/components/responses/Items" },
                "400": { $ref: "#/components/responses/InvalidRequest" },
              },
            },
          },
        },
        components: {
          responses: {
            Items: actionableResponses["200"] ?? null,
            InvalidRequest: actionableResponses["400"] ?? null,
          },
          schemas: describedSchemas,
        },
      },
      specUrl,
    );
    expect(bindings(checkpoint)).toMatchObject({ response_schemas: "1", error_models: "1" });
  });

  it("accepts a described 204 response as an intentional no-content success", () => {
    const checkpoint = openApiQuality(
      {
        openapi: "3.1.0",
        paths: {
          "/items/{item_id}": {
            delete: {
              operationId: "deleteItem",
              summary: "Delete one item",
              parameters: [
                { name: "item_id", in: "path", required: true, schema: { type: "string" } },
              ],
              responses: {
                "204": { description: "Item deleted" },
                "404": { description: "Item not found" },
              },
            },
          },
        },
        components: { schemas: describedSchemas },
      },
      specUrl,
    );
    expect(bindings(checkpoint)["response_schemas"]).toBe("1");
    expect(bindings(checkpoint)["error_models"]).toBe("1");
  });

  it("unresolved and cyclic reusable objects fail closed", () => {
    const checkpoint = openApiQuality(
      {
        openapi: "3.1.0",
        paths: {
          "/missing": {
            get: {
              operationId: "getMissing",
              summary: "Get missing",
              parameters: [{ $ref: "#/components/parameters/Missing" }],
              responses: {
                "200": { $ref: "#/components/responses/Missing" },
                "400": { $ref: "#/components/responses/Missing" },
              },
            },
          },
          "/cyclic": {
            get: {
              operationId: "getCyclic",
              summary: "Get cyclic",
              parameters: [{ $ref: "#/components/parameters/CycleA" }],
              responses: {
                "200": { $ref: "#/components/responses/CycleA" },
                "400": { $ref: "#/components/responses/CycleA" },
              },
            },
          },
          "/external": {
            get: {
              operationId: "getExternal",
              summary: "Get external",
              parameters: [{ $ref: "https://example.com/p.json" }],
              responses: { "200": { $ref: 7 }, "400": { $ref: "#/components/responses" } },
            },
          },
        },
        components: {
          parameters: {
            CycleA: { $ref: "#/components/parameters/CycleB" },
            CycleB: { $ref: "#/components/parameters/CycleA" },
          },
          responses: {
            CycleA: { $ref: "#/components/responses/CycleB" },
            CycleB: { $ref: "#/components/responses/CycleA" },
          },
          schemas: describedSchemas,
        },
      },
      specUrl,
    );
    expect(bindings(checkpoint)).toMatchObject({
      typed_inputs: "0",
      response_schemas: "0",
      error_models: "0",
    });
  });

  it("follows a chain of references up to 16 deep, with escaped pointer tokens", () => {
    const chain = (length: number): JsonObject => {
      const links: Record<string, JsonValue> = {};
      for (let index = 0; index < length; index += 1) {
        links[`L${index}`] = { $ref: `#/components/links/L${index + 1}` };
      }
      links[`L${length}`] = { type: "string" };
      return {
        openapi: "3.1.0",
        paths: {
          "/a": {
            get: {
              parameters: [{ name: "a", in: "query", schema: { $ref: "#/components/links/L0" } }],
            },
          },
        },
        components: { links, "a/b~c": { type: "string" } },
      };
    };
    expect(bindings(openApiQuality(chain(15), specUrl))["typed_inputs"]).toBe("1");
    expect(bindings(openApiQuality(chain(16), specUrl))["typed_inputs"]).toBe("0");
    const escaped = openApiQuality(
      {
        openapi: "3.1.0",
        paths: {
          "/a": {
            get: {
              parameters: [{ name: "a", in: "query", schema: { $ref: "#/components/a~1b~0c" } }],
            },
          },
        },
        components: { "a/b~c": { type: "string" } },
      },
      specUrl,
    );
    expect(bindings(escaped)["typed_inputs"]).toBe("1");
  });

  it("reads malformed operation values as absent, where Elixir raises", () => {
    const checkpoint = openApiQuality(
      {
        openapi: "3.1.0",
        paths: {
          "/a": {
            parameters: null,
            get: {
              operationId: "a",
              responses: null,
              requestBody: { $ref: "#/info/title" },
            },
            post: { operationId: "b", parameters: "text", responses: "text" },
            put: { operationId: "c", responses: { "200": { $ref: "#/info/title" } } },
            patch: {
              operationId: "d",
              parameters: [{ name: "x", in: "query", schema: { $ref: "#/info/title" } }],
              responses: [{ "200": {} }],
            },
          },
        },
        info: { title: "API" },
      },
      specUrl,
    );
    expect(bindings(checkpoint)).toMatchObject({
      total: "4",
      named: "4",
      typed_inputs: "1",
      response_schemas: "0",
      error_models: "0",
    });
  });

  it("counts each part of the score", () => {
    const checkpoint = openApiQuality(
      {
        openapi: "3.1.0",
        paths: {
          "/a": {
            get: { operationId: "a", description: "A", requestBody: { content: {} } },
            post: {
              operationId: " ",
              requestBody: {
                content: { "application/json": { schema: { properties: {} } } },
              },
              responses: {
                "201": { content: { "application/json": { schema: { enum: [1] } } } },
                "5XX": { description: "Server error" },
                default: { description: "" },
                "204": { description: "" },
              },
            },
            trace: {
              parameters: [
                { name: "q", in: "query", content: { "text/plain": { schema: { items: {} } } } },
              ],
              responses: { "4XX": { content: { "a/b": { schema: { oneOf: [] } } } }, "3XX": {} },
            },
            other: { operationId: "x" },
            head: "not an operation",
          },
          "/b": "not a path item",
        },
        components: {
          schemas: {
            A: { description: "A" },
            B: { properties: { x: { description: "" } } },
            C: "text",
          },
        },
      },
      specUrl,
    );
    // named 1/3 -> 1, described 1/3 -> 1, typed 2/3 -> 2, responses 1/3 -> 1,
    // errors 2/3 -> 1, components 1/3 -> 1.
    expect(checkpoint).toMatchObject({
      status: "partial",
      score: 7,
      reason_code: "openapi_operations_not_actionable",
      observed: {
        operations: 3,
        named: 1,
        described: 1,
        typed_inputs: 2,
        response_schemas: 1,
        error_models: 2,
        issues: [
          "missing typed 4xx or 5xx error responses",
          "missing 2xx response schemas",
          "untyped parameters or request bodies",
          "missing operation summaries or descriptions",
          "missing operationId",
        ],
      },
    });
    expect(bindings(checkpoint)["issues"]).toBe(
      "missing operationId, missing operation summaries or descriptions, untyped parameters or request bodies, missing 2xx response schemas, missing typed 4xx or 5xx error responses",
    );
    expect(checkpoint.recommendation).not.toBeNull();
  });

  it("flags weak reusable schemas and fails at zero points", () => {
    const checkpoint = openApiQuality(
      {
        openapi: "3.1.0",
        paths: { "/a": { get: { requestBody: "x" } } },
        components: { schemas: {} },
      },
      specUrl,
    );
    expect(checkpoint).toMatchObject({ status: "fail", score: 0 });
    expect(bindings(checkpoint)["issues"]).toContain("weak reusable schema descriptions");
  });

  it.effect("does not crash on malformed OpenAPI version metadata", () =>
    Effect.gen(function* () {
      const result = yield* discover(
        at(
          openapiJsonUrl,
          json({ openapi: 3.1, info: { title: "API", version: "1.0.0" }, paths: {} }),
          "application/json",
        ),
      );
      expect(result.checkpoint.status).toBe("partial");
      expect(openApiQuality(result.json, result.endpoint).status).toBe("skip");
    }),
  );

  it.effect("fails when valid OpenAPI document has no callable operations", () =>
    Effect.gen(function* () {
      const checkpoint = yield* qualityOf(
        at(
          openapiJsonUrl,
          json({ openapi: "3.1.0", info: { title: "API", version: "1.0.0" }, paths: {} }),
          "application/json",
        ),
      );
      expect(checkpoint).toMatchObject({
        status: "fail",
        score: 0,
        max_score: 15,
        reason_code: "openapi_no_operations",
        observed: { url: openapiJsonUrl, operations: 0 },
      });
    }),
  );

  it.effect("skips when no OpenAPI document is present", () =>
    Effect.gen(function* () {
      const checkpoint = yield* qualityOf({});
      expect(checkpoint).toMatchObject({ status: "skip", max_score: 0 });
    }),
  );
});
