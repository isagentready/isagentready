/**
 * The OpenAPI document of `IsAgentReadyApi` and its conversion to OpenAPI
 * 3.0. `pnpm api:contract` compares the whole document with the published
 * contract; these tests pin the conversion rules one by one.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { OutcomeDailyMetric } from "../src/http/contract/schemas/Outcomes.ts";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import committedContract from "../contract/openapi.json" with { type: "json" };
import { compareDifferences, differences } from "../contract/differences.ts";
import { flagAdditions, flagDifferences } from "../contract/flagAdditions.ts";
import { includeAnnotationKey } from "../src/http/contract/annotationKeys.ts";
import { contractDocument } from "../src/http/contract/document.ts";
import { rawJsonSchema } from "../src/http/contract/jsonSchema.ts";
import { hoistSharedParameters, toSchema30 } from "../src/http/contract/openApi.ts";

describe("toSchema30", () => {
  it("turns a null branch into nullable", () => {
    expect(toSchema30({ anyOf: [{ type: "string", format: "uri" }, { type: "null" }] })).toEqual({
      type: "string",
      format: "uri",
      nullable: true,
    });
    expect(toSchema30({ type: ["integer", "null"] })).toEqual({ type: "integer", nullable: true });
  });

  it("lists null in the enum of a nullable schema, one time", () => {
    const expected = { type: "string", enum: ["a", "b", null], nullable: true };
    const values = { type: "string", enum: ["a", "b"] };
    expect(toSchema30({ anyOf: [values, { type: "null" }] })).toEqual(expected);
    expect(toSchema30({ oneOf: [{ type: "null" }, values] })).toEqual(expected);
    expect(toSchema30({ type: ["string", "null"], enum: ["a", "b", null] })).toEqual(expected);
    expect(toSchema30({ anyOf: [{ type: "string", const: "a" }, { type: "null" }] })).toEqual({
      type: "string",
      enum: ["a", null],
      nullable: true,
    });
    expect(toSchema30(values)).toEqual(values);
  });

  it("is not nullable when an enum outside the null branch excludes null", () => {
    expect(toSchema30({ anyOf: [{ type: "string" }, { type: "null" }], enum: ["x"] })).toEqual({
      type: "string",
      enum: ["x"],
    });
    expect(
      toSchema30({ anyOf: [{ type: "string", enum: ["x", "y"] }, { type: "null" }], enum: ["x"] }),
    ).toEqual({ type: "string", enum: ["x"] });
    expect(
      toSchema30({ anyOf: [{ $ref: "#/components/schemas/X" }, { type: "null" }], enum: ["x"] }),
    ).toEqual({ allOf: [{ $ref: "#/components/schemas/X" }], enum: ["x"] });
    expect(
      toSchema30({
        anyOf: [{ type: "string" }, { type: "integer" }, { type: "null" }],
        enum: ["x"],
      }),
    ).toEqual({ anyOf: [{ type: "string" }, { type: "integer" }], enum: ["x"] });
    expect(toSchema30({ type: ["string", "null"], enum: ["x"] })).toEqual({
      type: "string",
      enum: ["x"],
    });
    expect(
      toSchema30({ anyOf: [{ type: ["string", "null"] }, { type: "null" }], enum: ["x"] }),
    ).toEqual({ type: "string", enum: ["x"] });
  });

  it("is not nullable when a type outside the null branch excludes null", () => {
    const anyOf = [{ type: "string", enum: ["x"] }, { type: "null" }];
    expect(toSchema30({ type: "string", anyOf })).toEqual({ type: "string", enum: ["x"] });
    expect(toSchema30({ type: ["string", "null"], anyOf })).toEqual({
      type: "string",
      enum: ["x", null],
      nullable: true,
    });
  });

  it("keeps a nullable reference as allOf, with the type that the contract states", () => {
    expect(
      toSchema30({
        anyOf: [{ $ref: "#/components/schemas/X" }, { type: "null" }],
        description: "d",
        "x-ref-type": "object",
      }),
    ).toEqual({
      type: "object",
      allOf: [{ $ref: "#/components/schemas/X" }],
      description: "d",
      nullable: true,
    });
  });

  it("writes the first example as example", () => {
    expect(toSchema30({ type: "string", examples: ["a", "b"] })).toEqual({
      type: "string",
      example: "a",
    });
  });

  it("drops the bounds of a safe integer, keeps the other bounds", () => {
    expect(toSchema30({ type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER })).toEqual({
      type: "integer",
      minimum: 1,
    });
  });

  it("applies the markers of the schema helpers", () => {
    expect(
      toSchema30({ type: "object", additionalProperties: false, "x-open-object": true }),
    ).toEqual({ type: "object" });
    expect(
      toSchema30({
        type: "object",
        additionalProperties: {},
        propertyNames: { type: "string" },
        "x-additional-properties": true,
      }),
    ).toEqual({ type: "object", additionalProperties: true });
    expect(
      toSchema30({ anyOf: [{ type: "string" }, { type: "integer" }], "x-one-of": true }),
    ).toEqual({ oneOf: [{ type: "string" }, { type: "integer" }] });
    expect(toSchema30({ type: "string", enum: ["3"], "x-untyped": true })).toEqual({ enum: ["3"] });
    expect(toSchema30({ type: "number", enum: [100] })).toEqual({ type: "integer", enum: [100] });
  });

  it("passes a raw JSON Schema through as it is", () => {
    const raw = { type: "object", oneOf: [{ properties: { a: { enum: [null] } } }] };
    expect(toSchema30({ "x-json-schema": raw })).toBe(raw);
  });

  it("resolves a lazy raw JSON Schema provider only during conversion", () => {
    let calls = 0;
    const raw = { type: "object", properties: { ok: { type: "boolean" } } };
    const lazy = rawJsonSchema(() => {
      calls += 1;
      return raw;
    });
    expect(calls).toBe(0);
    const jsonSchema = Schema.toJsonSchemaDocument(lazy, { includeAnnotationKey }).schema;
    expect(calls).toBe(0);
    expect(toSchema30(jsonSchema)).toBe(raw);
    expect(calls).toBe(1);
    expect(toSchema30({ "x-json-schema": () => raw })).toBe(raw);
  });

  it("merges an allOf member that only adds keywords, and unescapes a slash", () => {
    expect(
      toSchema30({ type: "string", minLength: 2, allOf: [{ maxLength: 35, "x-maxBytes": 35 }] }),
    ).toEqual({ type: "string", minLength: 2, maxLength: 35, "x-maxBytes": 35 });
    expect(toSchema30({ type: "string", pattern: "^\\/" })).toEqual({
      type: "string",
      pattern: "^/",
    });
  });
});

/** The path of each object in a document that `matches` accepts. */
const pathsWhere = (
  matches: (schema: Readonly<Record<string, unknown>>) => boolean,
  value: unknown,
  path = "",
): ReadonlyArray<string> => {
  if (Arr.isArray(value)) {
    return Arr.flatMap(value, (entry, index) => pathsWhere(matches, entry, `${path}/${index}`));
  }
  if (!Predicate.isObject(value)) {
    return [];
  }
  const schema: Readonly<Record<string, unknown>> = { ...value };
  return [
    ...(matches(schema) ? [path] : []),
    ...Arr.flatMap(Record.toEntries(schema), ([key, entry]) =>
      pathsWhere(matches, entry, `${path}/${key}`),
    ),
  ];
};

/** The path of each nullable schema with an `enum` that does not list `null`. */
const nullableEnumsWithoutNull = (document: unknown): ReadonlyArray<string> =>
  pathsWhere(
    ({ enum: values, nullable }) =>
      nullable === true && Arr.isArray(values) && !Arr.contains(values, null),
    document,
  );

/** The path of each `enum` with a value two times, which OpenAPI 3.0 does not permit. */
const enumsWithDuplicates = (document: unknown): ReadonlyArray<string> =>
  pathsWhere(
    ({ enum: values }) => Arr.isArray(values) && Arr.dedupe(values).length !== values.length,
    document,
  );

describe("the nullable enums (#372)", () => {
  it("finds a nullable enum without null", () => {
    expect(
      nullableEnumsWithoutNull({
        a: [{ type: "string", nullable: true, enum: ["x"] }],
        b: { type: "string", nullable: true, enum: ["x", null] },
        c: { type: "string", enum: ["x"] },
      }),
    ).toEqual(["/a/0"]);
  });

  it("list null in the produced document", () => {
    expect(nullableEnumsWithoutNull(contractDocument(false))).toEqual([]);
    expect(nullableEnumsWithoutNull(contractDocument(true))).toEqual([]);
  });

  it("list each value one time in the produced document", () => {
    expect(enumsWithDuplicates(contractDocument(false))).toEqual([]);
    expect(enumsWithDuplicates(contractDocument(true))).toEqual([]);
  });

  it("list null in the committed contract", () => {
    expect(committedContract).toHaveProperty(["openapi"], "3.0.3");
    expect(nullableEnumsWithoutNull(committedContract)).toEqual([]);
  });
});

describe("the additions of a flag", () => {
  const without = {
    openapi: "3.0.3",
    paths: { "/a": { get: { status: 200 } } },
    components: { schemas: { A: { type: "string" } }, securitySchemes: { bearer: {} } },
  };
  const withFlag = {
    ...without,
    paths: { ...without.paths, "/b": { post: { responses: { 202: {}, 503: {} } } } },
    components: {
      ...without.components,
      schemas: { ...without.components.schemas, B: { type: "object" } },
    },
  };
  const committed = flagAdditions(without, withFlag);

  it("are the new paths and schemas in full", () => {
    expect(committed).toEqual({
      paths: { "/b": withFlag.paths["/b"] },
      schemas: { B: { type: "object" } },
    });
    expect(flagDifferences(without, withFlag, committed)).toEqual([]);
  });

  it("differ after a change inside an added path or schema", () => {
    const paths = { ...withFlag.paths, "/b": { post: { responses: { 202: {} } } } };
    expect(flagDifferences(without, { ...withFlag, paths }, committed)).toEqual(["paths > /b"]);
    const schemas = { ...withFlag.components.schemas, B: { type: "integer" } };
    const components = { ...withFlag.components, schemas };
    expect(flagDifferences(without, { ...withFlag, components }, committed)).toEqual([
      "schemas > B",
    ]);
  });

  it("differ when an addition is missing", () => {
    expect(flagDifferences(without, without, committed)).toEqual(["paths > /b", "schemas > B"]);
  });

  it("differ when the flag changes a part that is public without it", () => {
    const changed = {
      ...withFlag,
      openapi: "3.1.0",
      paths: { ...withFlag.paths, "/a": {} },
      components: { ...withFlag.components, securitySchemes: {} },
    };
    expect(flagDifferences(without, changed, committed)).toEqual([
      "paths > /a",
      "document > openapi",
      "document > components.securitySchemes",
    ]);
  });
});

describe("contractDocument", () => {
  const document = contractDocument(false);
  const paths = Predicate.isObject(document["paths"]) ? document["paths"] : {};
  const operations = Arr.flatMap(Record.values(paths), (item) =>
    Predicate.isObject(item) ? Record.values(item) : [],
  );
  const operationIds = Arr.flatMap(operations, (operation) =>
    Predicate.isObject(operation) && Predicate.isString(operation["operationId"])
      ? [operation["operationId"]]
      : [],
  );

  it("is OpenAPI 3.0.3 with the info of the contract", () => {
    expect(document["openapi"]).toBe("3.0.3");
    expect(document["info"]).toMatchObject({ title: "IsAgentReady API", version: "1.0.0" });
    expect(document["servers"]).toEqual([
      { url: "https://isagentready.com", description: "Production" },
    ]);
  });

  it.effect(
    "marks no property writeOnly, so a generated client can read every field the API returns",
    () =>
      Effect.gen(function* () {
        // A writeOnly property is only reachable from the request side, so a
        // generated client drops it from its response types. management_token and
        // webhook_secret are returned by the monitoring handlers (#205).
        const serialized = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(
          document,
        );
        expect(serialized).not.toContain('"writeOnly"');
      }),
  );

  it("has each path of the contract and the cancel endpoint, and no health check", () => {
    expect(Record.keys(paths)).toHaveLength(35);
    expect(paths).toHaveProperty(["/api/v1/scans/{id}/cancel"]);
    expect(paths).not.toHaveProperty(["/health"]);
  });

  it("gives each operation one unique operationId", () => {
    expect(operationIds).toHaveLength(37);
    expect(new Set(operationIds).size).toBe(operationIds.length);
  });

  it("states the bearer scheme of the monitoring API", () => {
    expect(document["components"]).toMatchObject({
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          "x-token-pattern": "^iar_mon_[A-Za-z0-9_-]{43}$",
        },
      },
    });
  });

  it("documents 503 with Retry-After on POST /api/v1/scan", () => {
    expect(paths).toMatchObject({
      "/api/v1/scan": {
        post: {
          responses: {
            "503": {
              headers: {
                "Retry-After": {
                  schema: { type: "integer", minimum: 1 },
                },
              },
            },
          },
        },
      },
    });
  });
});

describe("the differences of oasdiff", () => {
  const tree = {
    paths: {
      added: ["/new"],
      modified: {
        "/a": { operations: { modified: { GET: { summary: { from: "x", to: "y" } } } } },
      },
    },
  };

  it("flattens the diff tree to one entry per leaf", () => {
    expect(differences(tree)).toEqual([
      { difference: "paths > added", value: ["/new"] },
      { difference: "paths > /a > operations > GET > summary", value: { from: "x", to: "y" } },
    ]);
  });

  it("reports a difference that the list does not accept, and a stale entry", () => {
    const result = compareDifferences(differences(tree), [
      { difference: "paths > added", value: ["/new"], reason: "new" },
      { difference: "paths > removed", value: ["/old"], reason: "gone" },
    ]);
    expect(result.unexpected).toEqual([
      'paths > /a > operations > GET > summary = {"from":"x","to":"y"}',
    ]);
    expect(result.stale).toEqual(['paths > removed = ["/old"]']);
  });
});

describe("hoistSharedParameters", () => {
  const siteId = {
    name: "site_id",
    in: "path",
    required: true,
    schema: { type: "string", format: "uuid" },
  };

  it("moves a parameter that each operation of a path shares to the path item", () => {
    expect(
      hoistSharedParameters({
        get: { parameters: [siteId], responses: {} },
        delete: { parameters: [siteId, { name: "x", in: "query" }], responses: {} },
      }),
    ).toEqual({
      parameters: [siteId],
      get: { responses: {} },
      delete: { parameters: [{ name: "x", in: "query" }], responses: {} },
    });
  });

  it("keeps the parameters of a path with one operation", () => {
    const item = { get: { parameters: [siteId], responses: {} } };
    expect(hoistSharedParameters(item)).toBe(item);
  });

  it("states site_id of /api/v1/monitoring/sites/{site_id} once, with its schema", () => {
    const paths = contractDocument(false)["paths"];
    expect(paths).toMatchObject({
      "/api/v1/monitoring/sites/{site_id}": { parameters: [siteId] },
    });
  });
});

it.effect("preserves the crawler identity on the wire for new and converted metrics", () =>
  Effect.gen(function* () {
    for (const crawler_identity of ["oai_searchbot", null]) {
      const row = {
        date: "2026-07-01",
        metric_key: "claimed_crawler_requests",
        product: "search",
        crawler_identity,
        evidence_kind: "claimed_historical",
        value: 1,
      } as const;
      expect(yield* Schema.encodeEffect(OutcomeDailyMetric)(row)).toEqual(row);
    }
  }),
);
