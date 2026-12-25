/**
 * Port of `AgentProtocols.OpenAPI`: 4.5 OpenAPI / API documentation and
 * 4.17 OpenAPI actionability quality.
 *
 * Deliberate corrections:
 *
 * - The Elixir code raises when an operation has a `parameters` or
 *   `responses` value that is not a list or a map (for example `null`), or
 *   when a `$ref` resolves to a value that is not a map. The raise ends the
 *   whole category with an error result. The port reads such a value as
 *   absent, so the operation counts as not typed.
 * - YAML parses with `effect/encoding/Yaml` (YAML 1.2 core schema) in place
 *   of `yamerl`. The two parsers differ on these inputs:
 *   - An unquoted key such as `200` is an integer in `yamerl`, so the Elixir
 *     code does not see it as a status code. The port reads all keys as
 *     strings. OpenAPI requires quoted status codes in YAML.
 *   - `yamerl` accepts a duplicate key (the first value wins), a `%YAML 1.1`
 *     directive, tab indentation, a `!!binary` value, a complex key
 *     (`? [a, b]`) and an anchored key. The port reads such a document as
 *     unparseable.
 *   - `yamerl` does not apply a `<<` merge key. The port merges it.
 *   - The port stops after 200 000 nodes of nested aliases. `yamerl`
 *     expands them.
 * - A deeply nested parameter value is compared without recursion, so it
 *   cannot overflow the call stack.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import * as Yaml from "effect/encoding/Yaml";
import { type CheckerRules, notMeasuredTimeout, probeFaultOf } from "../../checker-rules.ts";
import { type Checkpoint, type CheckpointReference, reasonCode } from "../../checkpoint.ts";
import { round, trim } from "../../elixir.ts";
import type { FetchError } from "../../fetch-errors.ts";
import { Fetcher } from "../../fetcher.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { sameOrigin } from "../../origin.ts";
import { pushReversed } from "../../stack.ts";
import { emptyRecord, setOwn } from "../../record.ts";
import { asciiSpace, endAnchor } from "../../regex.ts";
import { catalogApiDescriptions } from "./discovery.ts";
import type { JsonObject, Probe } from "./module.ts";
import { jsonField, parseJson, skipCheckpoint, sortedEntries } from "./support.ts";

const openapiPaths: ReadonlyArray<string> = [
  "/openapi.json",
  "/openapi.yaml",
  "/swagger.json",
  "/api-docs",
  "/.well-known/openapi",
];

const hasKey = (object: JsonObject, key: string): boolean => jsonField(object, key) !== undefined;

const isNonEmpty = (value: JsonValue | undefined): boolean =>
  typeof value === "string" && trim(value) !== "";

// ── Document parsing ────────────────────────────────────────────────────────

/**
 * The most nodes that the YAML conversion reads. The parser shares an alias
 * between its uses, so nested aliases expand to an exponential tree (the
 * "billion laughs" input). The conversion stops at this budget, and the
 * document then counts as unparseable.
 */
const maxYamlNodes = 200_000;

interface NodeBudget {
  remaining: number;
}

const yamlList = (value: ReadonlyArray<unknown>, budget: NodeBudget): JsonValue | undefined => {
  const items: Array<JsonValue> = [];
  for (const item of value) {
    const converted = yamlToJson(item, budget);
    if (converted === undefined) {
      return undefined;
    }
    items.push(converted);
  }
  return items;
};

const yamlRecord = (
  value: { readonly [key: PropertyKey]: unknown },
  budget: NodeBudget,
): JsonValue | undefined => {
  const record = emptyRecord<JsonValue>();
  for (const [key, item] of Rec.toEntries(value)) {
    const converted = yamlToJson(item, budget);
    if (converted === undefined || hasLoneSurrogate(key)) {
      return undefined;
    }
    setOwn(record, key, converted);
  }
  return record;
};

// A high surrogate without a low one, or a low surrogate without a high one. Linear.
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * `yamerl` and `Jason` reject a string that is not valid Unicode, for
 * example the JSON escape `"\ud800"`. The YAML parser of the port accepts it.
 */
const hasLoneSurrogate = (value: string): boolean => loneSurrogate.test(value);

const isYamlScalar = (value: unknown): value is string | number | boolean | null =>
  value === null ||
  (typeof value === "string" && !hasLoneSurrogate(value)) ||
  typeof value === "boolean" ||
  typeof value === "number";

/** A YAML value as a JSON value. Object keys go through `setOwn`, so `__proto__` stays data. */
const yamlToJson = (value: unknown, budget: NodeBudget): JsonValue | undefined => {
  budget.remaining -= 1;
  if (budget.remaining < 0) {
    return undefined;
  }
  if (isYamlScalar(value)) {
    return value;
  }
  if (Arr.isArray(value)) {
    return yamlList(value, budget);
  }
  return Predicate.isObject(value) ? yamlRecord(value, budget) : undefined;
};

/** `parse_document/1`: JSON first, then YAML. `undefined` stands for `{:error, _}`. */
export const parseDocument = (body: string): { readonly value: JsonValue } | undefined => {
  const json = parseJson(body);
  if (json !== undefined) {
    return json;
  }
  const yaml = Yaml.parse(body);
  if (Result.isFailure(yaml)) {
    return undefined;
  }
  // `yamerl` reads an empty document as an empty map and the port as `null`.
  // Both classify as an endpoint without a document.
  const value = yamlToJson(yaml.success, { remaining: maxYamlNodes });
  return value === undefined ? undefined : { value };
};

// ── Local references ────────────────────────────────────────────────────────

const maxLocalRefDepth = 16;

const decodePointerToken = (token: string): string =>
  Str.replace(Str.replace(token, /~1/g, "/"), /~0/g, "~");

const resolveJsonPointer = (json: JsonObject, ref: string): JsonValue | undefined => {
  let current: JsonValue = json;
  for (const token of Arr.map(Str.split(Str.slice(ref, 2), "/"), decodePointerToken)) {
    if (!isJsonObject(current) || !hasKey(current, token)) {
      return undefined;
    }
    const next = jsonField(current, token);
    if (next === undefined) {
      return undefined;
    }
    current = next;
  }
  return current;
};

/**
 * `resolve_local_ref/2`: follows `#/` references inside the document, at
 * most 16 deep and without cycles. `undefined` stands for
 * `{:error, :invalid_local_ref}`.
 */
const resolveLocalRef = (value: JsonValue, json: JsonObject): JsonValue | undefined => {
  const seen: Array<string> = [];
  let current = value;
  for (let depth = 0; ; depth += 1) {
    if (!isJsonObject(current) || !hasKey(current, "$ref")) {
      return current;
    }
    const ref = jsonField(current, "$ref");
    if (typeof ref !== "string" || depth >= maxLocalRefDepth) {
      return undefined;
    }
    if (!Str.startsWith(ref, "#/") || Arr.contains(seen, ref)) {
      return undefined;
    }
    const resolved = resolveJsonPointer(json, ref);
    if (resolved === undefined) {
      return undefined;
    }
    seen.push(ref);
    current = resolved;
  }
};

const resolveObject = (value: JsonValue, json: JsonObject): JsonObject | undefined => {
  const resolved = resolveLocalRef(value, json);
  return isJsonObject(resolved) ? resolved : undefined;
};

// ── Operations ──────────────────────────────────────────────────────────────

const httpMethods: ReadonlyArray<string> = [
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
  "trace",
];

/** One operation: the path, the method and the operation with merged parameters. */
interface Operation {
  readonly path: string;
  readonly method: string;
  readonly operation: JsonObject;
}

type CanonicalWork =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "value"; readonly value: JsonValue };

const textWork = (text: string): CanonicalWork => ({ kind: "text", text });
const valueWork = (value: JsonValue): CanonicalWork => ({ kind: "value", value });

/** The work of one container: its open text, its items with separators, its close text. */
const containerWork = (value: JsonValue): ReadonlyArray<CanonicalWork> | undefined => {
  if (isJsonArray(value)) {
    return [
      textWork("["),
      ...Arr.flatMap(value, (item, index) =>
        index === 0 ? [valueWork(item)] : [textWork(","), valueWork(item)],
      ),
      textWork("]"),
    ];
  }
  if (isJsonObject(value)) {
    return [
      textWork("{"),
      ...Arr.flatMap(sortedEntries(value), ([key, item], index) => [
        ...(index === 0 ? [] : [textWork(",")]),
        textWork(`${key.length}:${key}=`),
        valueWork(item),
      ]),
      textWork("}"),
    ];
  }
  return undefined;
};

const scalarText = (value: JsonValue): string => {
  if (typeof value === "string") {
    return `s${value.length}:${value}`;
  }
  return typeof value === "number" || typeof value === "boolean"
    ? `${typeof value}:${String(value)}`
    : "null";
};

/**
 * An injective text of a JSON value, with sorted keys: the identity of a
 * parameter. The walk uses its own stack, so a deeply nested value from a
 * site cannot overflow the call stack.
 */
const canonical = (root: JsonValue): string => {
  const parts: Array<string> = [];
  const stack: Array<CanonicalWork> = [valueWork(root)];
  for (let work = stack.pop(); work !== undefined; work = stack.pop()) {
    if (work.kind === "text") {
      parts.push(work.text);
      continue;
    }
    const children = containerWork(work.value);
    if (children === undefined) {
      parts.push(scalarText(work.value));
    } else {
      pushReversed(stack, children);
    }
  }
  return Arr.join(parts, "");
};

/** `parameter_identity/1`. */
const parameterIdentity = (parameter: JsonValue): string => {
  if (isJsonObject(parameter)) {
    const ref = jsonField(parameter, "$ref");
    if (typeof ref === "string") {
      return `ref:${ref}`;
    }
    const name = jsonField(parameter, "name");
    const location = jsonField(parameter, "in");
    if (name !== undefined && location !== undefined) {
      return `parameter:${canonical(location)}:${canonical(name)}`;
    }
  }
  return `value:${canonical(parameter)}`;
};

/** `List.wrap/1`. */
const wrap = (value: JsonValue | undefined): ReadonlyArray<JsonValue> =>
  value === undefined || value === null ? [] : isJsonArray(value) ? value : [value];

/** `merge_parameters/2`: operation parameters override path parameters with the same identity. */
const mergeParameters = (
  pathParameters: JsonValue | undefined,
  operationParameters: JsonValue,
): JsonValue => {
  if (isJsonArray(operationParameters)) {
    if (isJsonArray(pathParameters)) {
      const identities = new Set(Arr.map(operationParameters, parameterIdentity));
      return [
        ...Arr.filter(pathParameters, (parameter) => !identities.has(parameterIdentity(parameter))),
        ...operationParameters,
      ];
    }
    return [...operationParameters, ...wrap(pathParameters)];
  }
  return isJsonArray(pathParameters) ? pathParameters : [];
};

/** The path items of `paths`, after one local reference per path item. */
const resolvedPathItems = (
  json: JsonObject,
): ReadonlyArray<readonly [string, JsonObject | undefined]> => {
  const paths = hasKey(json, "paths") ? jsonField(json, "paths") : {};
  if (!isJsonObject(paths)) {
    return [];
  }
  return Arr.map(
    Rec.toEntries(paths),
    ([path, pathItem]): readonly [string, JsonObject | undefined] => [
      path,
      isJsonObject(pathItem) ? resolveObject(pathItem, json) : undefined,
    ],
  );
};

const isOperationEntry = ([method, value]: readonly [string, JsonValue]): boolean =>
  Arr.contains(httpMethods, method) && isJsonObject(value);

/** The operations of one resolved path item, with merged parameters. */
const itemOperations = (operations: JsonObject): ReadonlyArray<readonly [string, JsonObject]> => {
  const pathParameters = hasKey(operations, "parameters")
    ? jsonField(operations, "parameters")
    : [];
  return Arr.flatMap(
    Rec.toEntries(operations),
    ([method, value]): ReadonlyArray<readonly [string, JsonObject]> => {
      if (!Arr.contains(httpMethods, method) || !isJsonObject(value)) {
        return [];
      }
      const merged = emptyRecord<JsonValue>();
      for (const [key, item] of Rec.toEntries(value)) {
        setOwn(merged, key, item);
      }
      setOwn(
        merged,
        "parameters",
        hasKey(value, "parameters")
          ? mergeParameters(pathParameters, jsonField(value, "parameters") ?? null)
          : (pathParameters ?? null),
      );
      return [[method, merged]];
    },
  );
};

/**
 * `openapi_operations/1`: the operations of `paths`, after one local
 * reference per path item. Many paths can reference one path item. The merge
 * of its parameters runs once, and these paths share the merged operations.
 * Without this, a document of n paths that reference one path item with n
 * parameters costs n * n steps.
 */
export const openapiOperations = (json: JsonObject): ReadonlyArray<Operation> => {
  const merged = new Map<JsonObject, ReadonlyArray<readonly [string, JsonObject]>>();
  return Arr.flatMap(resolvedPathItems(json), ([path, operations]): ReadonlyArray<Operation> => {
    if (operations === undefined) {
      return [];
    }
    const known = merged.get(operations);
    const entries = known ?? itemOperations(operations);
    if (known === undefined) {
      merged.set(operations, entries);
    }
    return Arr.map(entries, ([method, operation]) => ({ path, method, operation }));
  });
};

/**
 * `openapi_operations(json) != []` without the merge of parameters: a path
 * item has an HTTP method with an object value.
 */
export const hasOperations = (json: JsonObject): boolean =>
  Arr.some(
    resolvedPathItems(json),
    ([, operations]) =>
      operations !== undefined && Arr.some(Rec.toEntries(operations), isOperationEntry),
  );

/** `usable_document?/1`: OpenAPI 3.x or Swagger 2.0 with at least one operation. */
export const isUsableDocument = (document: JsonValue): boolean => {
  if (!isJsonObject(document)) {
    return false;
  }
  const openapi = jsonField(document, "openapi");
  const validVersion =
    typeof openapi === "string"
      ? new RegExp(`^3\\.[0-9]+(?:\\.[0-9]+)?${endAnchor}`).test(openapi)
      : jsonField(document, "swagger") === "2.0";
  return validVersion && hasOperations(document);
};

// ── 4.5 OpenAPI / API documentation (20 points) ─────────────────────────────

type Classification =
  | { readonly _tag: "OpenApi3"; readonly url: string }
  | { readonly _tag: "Swagger2"; readonly url: string }
  | { readonly _tag: "EndpointExists"; readonly url: string }
  | { readonly _tag: "NotFound" };

const openapiWhy =
  "OpenAPI specifications let AI agents understand and call your API programmatically. AI coding assistants and agent frameworks use OpenAPI to generate correct API calls automatically.";

const openapiReferences: ReadonlyArray<CheckpointReference> = [
  { title: "OpenAPI Specification", url: "https://spec.openapis.org/oas/latest.html" },
  { title: "Swagger Editor", url: "https://editor.swagger.io/" },
];

const openapiExample =
  '{\n  "openapi": "3.1.0",\n  "info": {\n    "title": "My API",\n    "version": "1.0.0"\n  },\n  "paths": {\n    "/api/search": {\n      "get": {\n        "summary": "Search items",\n        "parameters": [\n          {"name": "q", "in": "query", "schema": {"type": "string"}}\n        ]\n      }\n    }\n  }\n}';

const openapiCheckpoint = (classification: Classification): Checkpoint => {
  switch (classification._tag) {
    case "OpenApi3":
      return {
        id: "4.5",
        name: "OpenAPI / API documentation",
        status: "pass",
        score: 20,
        max_score: 20,
        details: "Found valid OpenAPI 3.x specification at %{url}.",
        details_bindings: { url: classification.url },
        recommendation: null,
        why: openapiWhy,
        code_example: null,
        references: openapiReferences,
      };
    case "Swagger2":
      return {
        id: "4.5",
        name: "OpenAPI / API documentation",
        status: "partial",
        score: 15,
        max_score: 20,
        reason_code: "openapi_swagger_2",
        observed: { url: classification.url },
        details: "Found Swagger 2.x specification at %{url}. Consider upgrading to OpenAPI 3.x.",
        details_bindings: { url: classification.url },
        recommendation:
          "Upgrade your API documentation from Swagger 2.x to OpenAPI 3.x for better AI agent compatibility.",
        why: openapiWhy,
        code_example: openapiExample,
        references: openapiReferences,
      };
    case "EndpointExists":
      return {
        id: "4.5",
        name: "OpenAPI / API documentation",
        status: "partial",
        score: 10,
        max_score: 20,
        reason_code: "openapi_unparseable",
        observed: { url: classification.url },
        details:
          "Found API documentation endpoint at %{url} but could not parse as OpenAPI/Swagger.",
        details_bindings: { url: classification.url },
        recommendation:
          "Ensure your API documentation endpoint returns a valid OpenAPI 3.x specification in JSON or YAML format.",
        why: openapiWhy,
        code_example: openapiExample,
        references: openapiReferences,
      };
    case "NotFound":
      return {
        id: "4.5",
        name: "OpenAPI / API documentation",
        status: "fail",
        score: 0,
        max_score: 20,
        reason_code: "openapi_missing",
        observed: {},
        details: "No OpenAPI or Swagger documentation found.",
        recommendation:
          "Create an OpenAPI 3.x specification and serve it at /openapi.json or /.well-known/openapi to enable AI agents to discover and use your API.",
        why: openapiWhy,
        code_example: openapiExample,
        references: openapiReferences,
      };
  }
};

// `^\s*<!doctype\s+html` and `^\s*<html[\s>]`: anchored at the start, one class each. Linear.
const doctypePattern = new RegExp(`^${asciiSpace}*<!doctype${asciiSpace}+html`, "i");
const htmlPattern = new RegExp(`^${asciiSpace}*<html(?:${asciiSpace}|>)`, "i");

const isHtmlResponse = (body: string, contentType: string): boolean =>
  Str.includes(contentType, "text/html") || doctypePattern.test(body) || htmlPattern.test(body);

/** The result of `check/2`: 4.5, and the document and its URL for OpenAPI 3 or Swagger 2. */
export interface OpenApiDiscovery {
  readonly checkpoint: Checkpoint;
  readonly json: JsonObject | null;
  readonly endpoint: string | null;
}

const classifyVersion = (json: JsonObject, url: string): Classification => {
  const openapi = jsonField(json, "openapi");
  if (typeof openapi === "string" && Str.startsWith(openapi, "3.")) {
    return { _tag: "OpenApi3", url };
  }
  return jsonField(json, "swagger") === "2.0"
    ? { _tag: "Swagger2", url }
    : { _tag: "EndpointExists", url };
};

const notFound: OpenApiDiscovery = {
  checkpoint: openapiCheckpoint({ _tag: "NotFound" }),
  json: null,
  endpoint: null,
};

const classifyDocument = (body: string, url: string): OpenApiDiscovery => {
  const parsed = parseDocument(body);
  if (parsed === undefined || !isJsonObject(parsed.value)) {
    return {
      checkpoint: openapiCheckpoint({ _tag: "EndpointExists", url }),
      json: null,
      endpoint: null,
    };
  }
  const classification = classifyVersion(parsed.value, url);
  const actionable = classification._tag === "OpenApi3" || classification._tag === "Swagger2";
  const checkpoint = openapiCheckpoint(classification);
  const withEvidence =
    actionable && hasOperations(parsed.value)
      ? {
          ...checkpoint,
          details_bindings: { ...checkpoint.details_bindings, surface_evidence: ["api"] },
        }
      : checkpoint;
  return {
    checkpoint: withEvidence,
    json: actionable ? parsed.value : null,
    endpoint: actionable ? url : null,
  };
};

/** `redirect_refused`: the transport did not follow a redirect to another origin. */
type DocumentFailure = "other_origin" | "redirect_refused" | "timeout" | "no_document";

const failureOf = (error: FetchError): DocumentFailure => {
  if (probeFaultOf({ ok: false, error }) === "timeout") {
    return "timeout";
  }
  return error._tag === "@isagentready/scanner/RequestRefused" &&
    error.reason === "cross_origin_redirect"
    ? "redirect_refused"
    : "no_document";
};

const readDocument = (
  baseUrl: string,
  endpoint: string,
): Probe<OpenApiDiscovery | DocumentFailure> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const result = yield* Effect.result(fetcher.fetchTextSameOrigin(endpoint));
    if (Result.isFailure(result)) {
      return failureOf(result.failure);
    }
    const response = result.success;
    if (!sameOrigin(baseUrl, response.final_url)) {
      return "other_origin";
    }
    const success =
      Number.isInteger(response.status) && response.status >= 200 && response.status <= 299;
    return success && !isHtmlResponse(response.body, response.content_type)
      ? classifyDocument(response.body, endpoint)
      : "no_document";
  });

/** 4.5 on the fixed paths. The first document ends the search. */
const fixedPathCheck = (
  baseUrl: string,
  probeTimeout: CheckerRules["probeTimeout"],
): Probe<OpenApiDiscovery> =>
  Effect.gen(function* () {
    let timedOut = false;
    for (const path of openapiPaths) {
      const found = yield* readDocument(baseUrl, baseUrl + path);
      if (found === "other_origin") {
        return notFound;
      }
      if (found === "timeout") {
        timedOut = true;
        continue;
      }
      if (typeof found !== "string") {
        return found;
      }
    }
    return timedOut && probeTimeout === "not_measured" ? tooSlow : notFound;
  });

/** At most this number of catalog descriptions cause a request. */
const maxCatalogDocuments = 3;

const notMeasured = (reasonCode: string, details: string): OpenApiDiscovery => ({
  ...notFound,
  checkpoint: {
    ...notFound.checkpoint,
    status: "skip",
    max_score: 0,
    reason_code: reasonCode,
    details,
    recommendation: null,
    code_example: null,
  },
});

/** 4.5 for a catalog that names API descriptions on other origins only. */
const elsewhere = notMeasured(
  "not_measured_unsupported",
  "The API catalog names an API description on another origin. The scanner reads only documents on the scanned origin, so this is not measured.",
);

/** 4.5 for a catalog that names a description which did not answer in time. */
const tooSlow = notMeasured(
  notMeasuredTimeout,
  "The check did not finish within its time limit, so it is not measured.",
);

const versionNumber = /^3\.\d+(?:\.\d+)?(?:-|$)/;

/** An OpenAPI 3 document with a version number, or a Swagger 2 document. */
const hasKnownVersion = (json: JsonObject): boolean => {
  const openapi = jsonField(json, "openapi");
  return openapi === undefined || (typeof openapi === "string" && versionNumber.test(openapi));
};

// A relative URL without a leading slash.
const relativeUrl = /^(?:\.{1,2}(?:\/|$)|[\w-][^:]*$)/;

const resolvedUrl = (value: JsonValue | undefined, documentUrl: string): string | undefined =>
  typeof value === "string" && relativeUrl.test(value)
    ? URL.parse(value, documentUrl)?.href
    : undefined;

/**
 * The document with its first server URL resolved against the URL of the
 * document, as the OpenAPI specification asks. The live checks resolve a
 * path from the root against the origin.
 */
const withResolvedServer = (json: JsonObject, documentUrl: string): JsonObject => {
  const servers = jsonField(json, "servers");
  const [first, ...rest] = isJsonArray(servers) ? servers : [];
  if (!isJsonObject(first)) {
    return json;
  }
  const url = resolvedUrl(first["url"], documentUrl);
  const server: JsonObject = first;
  return url === undefined ? json : { ...json, servers: [{ ...server, url }, ...rest] };
};

/** 4.5 from the API descriptions in the API catalog, or `undefined` without a usable one. */
const catalogCheck = (baseUrl: string): Probe<OpenApiDiscovery | undefined> =>
  Effect.gen(function* () {
    const urls = Arr.map(yield* catalogApiDescriptions(baseUrl), (href) =>
      Str.startsWith(href, "/") ? baseUrl + href : href,
    );
    const local = Arr.filter(urls, (url) => sameOrigin(baseUrl, url));
    const failures: Array<DocumentFailure> = [];
    for (const url of Arr.take(local, maxCatalogDocuments)) {
      const found = yield* readDocument(baseUrl, url);
      if (typeof found === "string") {
        failures.push(found);
      } else if (found.json !== null && hasKnownVersion(found.json)) {
        return { ...found, json: withResolvedServer(found.json, url) };
      } else {
        failures.push("no_document");
      }
    }
    if (Arr.contains(failures, "timeout")) {
      return tooSlow;
    }
    return urls.length > 0 && !Arr.contains(failures, "no_document") ? elsewhere : undefined;
  });

/**
 * `check/2`: 4.5. Each path is fetched on the scanned origin only. A
 * response from another origin ends the search without a result. An HTML
 * page is not a document, so the search goes on.
 */
export const openApiCheck = (
  baseUrl: string,
  discovery: CheckerRules["openApiDiscovery"] = "fixed_paths",
  probeTimeout: CheckerRules["probeTimeout"] = "fail",
): Probe<OpenApiDiscovery> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    if (!fetcher.supports("fetchTextSameOrigin")) {
      return notFound;
    }
    const fixed = yield* fixedPathCheck(baseUrl, probeTimeout);
    return fixed.json !== null || discovery === "fixed_paths"
      ? fixed
      : ((yield* catalogCheck(baseUrl)) ?? fixed);
  });

// ── 4.17 OpenAPI actionability quality (15 points) ──────────────────────────

const actionabilityWhy =
  "Publishing OpenAPI is only the first step. Agents need stable operation IDs, typed inputs, typed outputs, and error models to convert user intent into safe function calls without guessing.";

const actionabilityReferences: ReadonlyArray<CheckpointReference> = [
  { title: "OpenAPI Specification", url: "https://spec.openapis.org/oas/latest.html" },
  {
    title: "OpenAPI operation object",
    url: "https://spec.openapis.org/oas/latest.html#operation-object",
  },
];

const actionabilityExample = `{
  "operationId": "searchProducts",
  "summary": "Search products",
  "parameters": [
    {"name": "q", "in": "query", "schema": {"type": "string"}, "description": "Search query"}
  ],
  "responses": {
    "200": {"description": "Results", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/SearchResults"}}}},
    "400": {"description": "Invalid query", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Error"}}}}
  }
}`;

/** Swagger 2.0 keeps types, response schemas and shared schemas in other fields than OpenAPI 3. */
const isSwagger2 = (json: JsonObject): boolean => jsonField(json, "swagger") === "2.0";

/** The schemas of OpenAPI 3.1 and later follow JSON Schema 2020-12. */
const hasJsonSchema2020 = (json: JsonObject): boolean => {
  const version = jsonField(json, "openapi");
  return typeof version === "string" && !Str.startsWith(version, "3.0");
};

const jsonSchemaTypes: ReadonlySet<JsonValue> = new Set([
  "array",
  "boolean",
  "integer",
  "null",
  "number",
  "object",
  "string",
]);

/** A list of different JSON Schema type names. The length test comes first, so a long list costs nothing. */
const isTypeList = (type: JsonValue | undefined): boolean =>
  isJsonArray(type) &&
  type.length > 0 &&
  type.length <= jsonSchemaTypes.size &&
  new Set(type).size === type.length &&
  Arr.every(type, (name) => jsonSchemaTypes.has(name));

/** `type` is a type name, or from OpenAPI 3.1 also a list of type names. */
const hasTypeName = (schema: JsonObject, json: JsonObject): boolean => {
  const type = jsonField(schema, "type");
  return isNonEmpty(type) || (hasJsonSchema2020(json) && isTypeList(type));
};

/** `typed_schema?/2`. */
const isTypedSchema = (schema: JsonValue | undefined, json: JsonObject): boolean => {
  if (!isJsonObject(schema)) {
    return false;
  }
  const resolved = resolveObject(schema, json);
  return (
    resolved !== undefined &&
    (hasTypeName(resolved, json) ||
      (hasJsonSchema2020(json) && hasKey(resolved, "const")) ||
      Arr.some(["oneOf", "anyOf", "allOf", "enum", "items", "properties"], (key) =>
        hasKey(resolved, key),
      ))
  );
};

/** The map entries of a value that Elixir enumerates as `{key, value}` tuples. */
const mapEntries = (value: JsonValue | undefined): ReadonlyArray<readonly [string, JsonValue]> =>
  isJsonObject(value) ? Rec.toEntries(value) : [];

/** `content_has_schema?/2`. */
const contentHasSchema = (content: JsonValue | undefined, json: JsonObject): boolean =>
  Arr.some(
    mapEntries(content),
    ([, media]) =>
      isJsonObject(media) &&
      hasKey(media, "schema") &&
      isTypedSchema(jsonField(media, "schema"), json),
  );

const fieldOr = (object: JsonObject, key: string, fallback: JsonValue): JsonValue | undefined =>
  hasKey(object, key) ? jsonField(object, key) : fallback;

const parameterHasTypedInput = (parameter: JsonValue, json: JsonObject): boolean => {
  const resolved = resolveLocalRef(parameter, json);
  if (!isJsonObject(resolved)) {
    return false;
  }
  if (hasKey(resolved, "schema")) {
    return isTypedSchema(jsonField(resolved, "schema"), json);
  }
  if (isSwagger2(json)) {
    return jsonField(resolved, "in") !== "body" && hasTypeName(resolved, json);
  }
  const content = jsonField(resolved, "content");
  return isJsonObject(content) && contentHasSchema(content, json);
};

const hasTypedInputs = (json: JsonObject, { operation }: Operation): boolean => {
  const parameters = fieldOr(operation, "parameters", []);
  const requestBody = jsonField(operation, "requestBody");
  const parametersOk =
    (isJsonArray(parameters) &&
      Arr.every(
        parameters,
        (parameter) => isJsonObject(parameter) && parameterHasTypedInput(parameter, json),
      )) ||
    (isJsonObject(parameters) && Rec.isEmptyRecord(parameters));
  const requestOk =
    requestBody === undefined ||
    requestBody === null ||
    (isJsonObject(requestBody) &&
      (() => {
        const resolved = resolveObject(requestBody, json);
        return resolved !== undefined && contentHasSchema(fieldOr(resolved, "content", {}), json);
      })());
  return parametersOk && requestOk;
};

const responses = ({ operation }: Operation): ReadonlyArray<readonly [string, JsonValue]> =>
  mapEntries(fieldOr(operation, "responses", {}));

const documentsSuccess = (json: JsonObject, status: string, response: JsonObject): boolean => {
  const resolved = resolveObject(response, json);
  if (resolved === undefined) {
    return false;
  }
  if (status === "204") {
    return isNonEmpty(jsonField(resolved, "description"));
  }
  return isSwagger2(json)
    ? isTypedSchema(jsonField(resolved, "schema"), json)
    : contentHasSchema(fieldOr(resolved, "content", {}), json);
};

const documentsError = (json: JsonObject, response: JsonObject): boolean => {
  const resolved = resolveObject(response, json);
  return (
    resolved !== undefined &&
    (contentHasSchema(fieldOr(resolved, "content", {}), json) ||
      isNonEmpty(jsonField(resolved, "description")))
  );
};

const isErrorStatus = (status: string): boolean =>
  Str.startsWith(status, "4") || Str.startsWith(status, "5") || status === "default";

const hasResponseSchema = (json: JsonObject, operation: Operation): boolean =>
  Arr.some(
    responses(operation),
    ([status, response]) =>
      isJsonObject(response) &&
      Str.startsWith(status, "2") &&
      documentsSuccess(json, status, response),
  );

const hasErrorModel = (json: JsonObject, operation: Operation): boolean =>
  Arr.some(
    responses(operation),
    ([status, response]) =>
      isJsonObject(response) && isErrorStatus(status) && documentsError(json, response),
  );

/** `ratio_points/3`. */
const ratioPoints = (count: number, total: number, points: number): number =>
  total === 0 ? 0 : round((count / total) * points);

const propertiesDescribed = (schema: JsonObject): boolean => {
  const properties = fieldOr(schema, "properties", {});
  return (
    isJsonObject(properties) &&
    !Rec.isEmptyRecord(properties) &&
    Arr.some(
      Rec.values(properties),
      (property) => isJsonObject(property) && isNonEmpty(jsonField(property, "description")),
    )
  );
};

const reusableSchemaQuality = (json: JsonObject): number => {
  const components = jsonField(json, "components");
  const componentSchemas = isJsonObject(components) ? jsonField(components, "schemas") : undefined;
  const schemas = isSwagger2(json) ? jsonField(json, "definitions") : componentSchemas;
  if (!isJsonObject(schemas) || Rec.isEmptyRecord(schemas)) {
    return 0;
  }
  const values = Rec.values(schemas);
  const described = Arr.filter(
    values,
    (schema) =>
      isJsonObject(schema) &&
      (isNonEmpty(jsonField(schema, "description")) || propertiesDescribed(schema)),
  ).length;
  return ratioPoints(described, values.length, 2);
};

/**
 * The number of operations that pass `predicate`. Paths that reference one
 * path item share one operation object, so the predicate runs once for each
 * operation object.
 */
const countWhere = (
  operations: ReadonlyArray<Operation>,
  predicate: (operation: Operation) => boolean,
): number => {
  const known = new Map<JsonObject, boolean>();
  return Arr.filter(operations, (operation) => {
    const before = known.get(operation.operation);
    if (before !== undefined) {
      return before;
    }
    const result = predicate(operation);
    known.set(operation.operation, result);
    return result;
  }).length;
};

const scoreActionability = (
  json: JsonObject,
  operations: ReadonlyArray<Operation>,
  endpoint: string,
): Checkpoint => {
  const total = operations.length;
  const named = countWhere(operations, ({ operation }) =>
    isNonEmpty(jsonField(operation, "operationId")),
  );
  const described = countWhere(
    operations,
    ({ operation }) =>
      isNonEmpty(jsonField(operation, "summary")) ||
      isNonEmpty(jsonField(operation, "description")),
  );
  const typedInputs = countWhere(operations, (operation) => hasTypedInputs(json, operation));
  const responseSchemas = countWhere(operations, (operation) => hasResponseSchema(json, operation));
  const errorModels = countWhere(operations, (operation) => hasErrorModel(json, operation));
  const componentQuality = reusableSchemaQuality(json);
  const score =
    ratioPoints(named, total, 3) +
    ratioPoints(described, total, 2) +
    ratioPoints(typedInputs, total, 3) +
    ratioPoints(responseSchemas, total, 3) +
    ratioPoints(errorModels, total, 2) +
    componentQuality;
  const checks: ReadonlyArray<readonly [boolean, string]> = [
    [named < total, "missing operationId"],
    [described < total, "missing operation summaries or descriptions"],
    [typedInputs < total, "untyped parameters or request bodies"],
    [responseSchemas < total, "missing 2xx response schemas"],
    [errorModels < total, "missing typed 4xx or 5xx error responses"],
    [componentQuality === 0, "weak reusable schema descriptions"],
  ];
  const issues = Arr.map(
    Arr.filter(checks, ([failed]) => failed),
    ([, issue]) => issue,
  );
  const status = score >= 13 ? "pass" : score > 0 ? "partial" : "fail";
  return {
    id: "4.17",
    name: "OpenAPI actionability quality",
    status,
    score,
    max_score: 15,
    reason_code: reasonCode(status, "openapi_operations_not_actionable"),
    observed: {
      url: endpoint,
      operations: total,
      named,
      described,
      typed_inputs: typedInputs,
      response_schemas: responseSchemas,
      error_models: errorModels,
      // Elixir keeps the observed list in reverse order.
      issues: Arr.reverse(issues),
    },
    details:
      "Checked %{total} operation(s) at %{url}: operationId %{named}/%{total}, descriptions %{described}/%{total}, typed inputs %{typed_inputs}/%{total}, response schemas %{response_schemas}/%{total}, error models %{error_models}/%{total}. Issues: %{issues}.",
    details_bindings: {
      total: String(total),
      url: endpoint,
      named: String(named),
      described: String(described),
      typed_inputs: String(typedInputs),
      response_schemas: String(responseSchemas),
      error_models: String(errorModels),
      issues: issues.length === 0 ? "none" : Arr.join(issues, ", "),
    },
    recommendation:
      status === "pass"
        ? null
        : "Add stable operationId values, concise descriptions, typed request/response schemas, and reusable typed error models so agents can call the API without guessing.",
    why: actionabilityWhy,
    code_example: actionabilityExample,
    references: actionabilityReferences,
  };
};

/** `quality/2`: 4.17 from the document and the URL of 4.5. */
export const openApiQuality = (json: JsonObject | null, endpoint: string | null): Checkpoint => {
  if (json === null || endpoint === null) {
    return skipCheckpoint("4.17", "OpenAPI actionability quality", 0);
  }
  const operations = openapiOperations(json);
  if (operations.length === 0) {
    return {
      id: "4.17",
      name: "OpenAPI actionability quality",
      status: "fail",
      score: 0,
      max_score: 15,
      reason_code: "openapi_no_operations",
      observed: { url: endpoint, operations: 0 },
      details: "OpenAPI document at %{url} has no callable operations under paths.",
      details_bindings: { url: endpoint },
      recommendation:
        "Add concrete path operations with operationId, descriptions, typed parameters, and response schemas.",
      why: actionabilityWhy,
      code_example: actionabilityExample,
      references: actionabilityReferences,
    };
  }
  return scoreActionability(json, operations, endpoint);
};
