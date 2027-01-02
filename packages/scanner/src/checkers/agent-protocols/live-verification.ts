/**
 * Port of `AgentProtocols.LiveVerification`: read-only live verification of
 * a discovered OpenAPI document (4.19) and MCP server (4.20), and one
 * `resources/read` request for 4.25.
 *
 * The fetcher sends each request through the outbound transport. This module
 * also limits the requests to the scanned origin and to unauthenticated,
 * read-only operations. It never calls an MCP tool.
 *
 * Deliberate corrections: the Elixir code raises on some malformed values
 * (an `error` member that is not an object, a first `endpoints` or
 * `mcpServers` entry that is not an object, a `paths` value that is a list).
 * The raise kills the task of the check, so Elixir reports the timeout
 * checkpoint of 4.19, 4.20 or 4.25. The port reads such a value as absent
 * and reports the measured result.
 *
 * Known difference: `decodeJson` gives a JSON float with an integer value
 * (`1.0`) as an integer. Elixir rejects a response id `1.0` and a `ttlMs` of
 * `0.0`, and accepts a `ttlMs` above the double range. The port accepts the
 * first two and rejects the last one.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { type Checkpoint, reasonCode } from "../../checkpoint.ts";
import { byteSize, div, downcase, elixirMapEntries, trim, upcase } from "../../elixir.ts";
import { inspectReason } from "../../fetch-errors.ts";
import { Fetcher, type Headers, type JsonResponse, type PageResult } from "../../fetcher.ts";
import { reasonSlug } from "../../helpers.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { randomToken } from "../../nondeterminism.ts";
import { uriDecode } from "../../percent-decode.ts";
import { sameOrigin } from "../../origin.ts";
import { emptyRecord, setOwn } from "../../record.ts";
import { endAnchor } from "../../regex.ts";
import { mergeUri, strictUri, type Uri, uriToString } from "../../uri.ts";
import { atom, boundedFetchError, inspectTerm, type ReasonTerm } from "./inspect.ts";
import { decodeMcpResponse, isEventStream } from "./mcp-response.ts";
import type { JsonObject, McpSession, Probe } from "./module.ts";
import {
  elixirOr,
  fieldOr,
  isNonEmptyString,
  jsonField,
  rateLimitHeaderSubset,
  skipCheckpoint,
} from "./support.ts";
import { limitText, limitScalar } from "../../site-values.ts";
import { trimTrailingSlashes } from "../../text.ts";

const modernProtocolVersion = "2026-07-28";
const legacyProtocolVersion = "2025-11-25";
const clientInfo: JsonObject = { name: "IsAgentReady", version: "1" };
const maxMcpHeaderBytes = 256;
const maxMcpEntries = 100;
const maxOpenapiRefDepth = 16;
const allowedMcpTransports: ReadonlyArray<string> = [
  "streamable-http",
  "streamable_http",
  "http",
  "http+json",
];
const invalidMethodPrefix = "isagentready/invalid-";

type Outcome<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly reason: ReasonTerm };

const ok = <A>(value: A): Outcome<A> => ({ ok: true, value });
const failWith = <A>(reason: ReasonTerm): Outcome<A> => ({ ok: false, reason });
const failAtom = <A>(name: string): Outcome<A> => failWith(atom(name));

const hasKey = (object: JsonObject, key: string): boolean => jsonField(object, key) !== undefined;

const isNonEmpty = isNonEmptyString;

const orElse = elixirOr;

/** `List.wrap/1`. */
const wrap = (value: JsonValue | undefined): ReadonlyArray<JsonValue> =>
  value === undefined || value === null ? [] : isJsonArray(value) ? value : [value];

const isSuccessStatus = (status: number): boolean =>
  Number.isInteger(status) && status >= 200 && status <= 299;

const skip = (id: string, name: string, reason: string): Checkpoint => ({
  ...skipCheckpoint(id, name, 0),
  details_bindings: { skip_reason: reason },
  evidence: { skip_reason: reason },
});

// ── OpenAPI references ──────────────────────────────────────────────────────

/**
 * `decode_json_pointer_token/1`: rejects `~` without `0` or `1`, decodes
 * percent escapes (`URI.decode/1`), then `~1` and `~0`. `undefined` stands
 * for an error. A token that is not valid UTF-8 after the decode cannot
 * name a JSON key, so it is an error too.
 */
const decodePointerToken = (token: string): string | undefined => {
  if (/~(?![01])/.test(token)) {
    return undefined;
  }
  const decoded = uriDecode(token);
  return decoded === undefined
    ? undefined
    : Str.replace(Str.replace(decoded, /~1/g, "/"), /~0/g, "~");
};

const resolveJsonPointer = (spec: JsonObject, ref: string): JsonValue | undefined => {
  let current: JsonValue = spec;
  for (const raw of Str.split(Str.slice(ref, 2), "/")) {
    const token = decodePointerToken(raw);
    if (token === undefined || !isJsonObject(current)) {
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

const memoize = <K, V>(cache: Map<K, { readonly value: V }>, key: K, compute: () => V): V => {
  const known = cache.get(key);
  if (known !== undefined) {
    return known.value;
  }
  const value = compute();
  cache.set(key, { value });
  return value;
};

type PointerCache = Map<string, { readonly value: JsonValue | undefined }>;

/** `resolve_openapi_ref/2`: `{:ok, value}` or `undefined` for an error. */
const resolveRef = (
  value: JsonValue | undefined,
  spec: JsonObject,
  pointers: PointerCache,
): { readonly value: JsonValue | undefined } | undefined => {
  const seen = new Set<string>();
  let current = value;
  for (let depth = 0; ; depth += 1) {
    if (!isJsonObject(current) || !hasKey(current, "$ref")) {
      return { value: current };
    }
    const ref = jsonField(current, "$ref");
    if (
      typeof ref !== "string" ||
      depth >= maxOpenapiRefDepth ||
      !Str.startsWith(ref, "#/") ||
      seen.has(ref)
    ) {
      return undefined;
    }
    const resolved = memoize(pointers, ref, () => resolveJsonPointer(spec, ref));
    if (resolved === undefined) {
      return undefined;
    }
    seen.add(ref);
    current = resolved;
  }
};

const resolveObject = (
  value: JsonValue | undefined,
  spec: JsonObject,
  pointers: PointerCache,
): JsonObject | undefined => {
  const resolved = resolveRef(value, spec, pointers);
  return resolved !== undefined && isJsonObject(resolved.value) ? resolved.value : undefined;
};

// ── 4.19 Live OpenAPI verification ──────────────────────────────────────────

interface OpenapiOperation {
  readonly url: string;
  readonly path: string;
  readonly operationId: JsonValue | undefined;
  readonly responses: ReadonlyMap<string, JsonObject>;
  readonly produces: ReadonlyArray<string> | undefined;
}

const parametersSafe = (
  raw: JsonValue | undefined,
  spec: JsonObject,
  pointers: PointerCache,
): boolean => {
  for (const parameter of wrap(raw)) {
    const object = resolveObject(parameter, spec, pointers);
    if (
      object === undefined ||
      (jsonField(object, "required") ?? false) === true ||
      jsonField(object, "in") === "path"
    ) {
      return false;
    }
  }
  return true;
};

const successKeyPattern = new RegExp(`^2[0-9][0-9]${endAnchor}`);

const isSuccessResponseKey = (key: string): boolean =>
  successKeyPattern.test(key) || upcase(key) === "2XX";

const byKey = Order.mapInput(Order.String, ([key]: readonly [string, JsonValue]) => key);

const resolvedSuccessResponses = (
  operation: JsonObject,
  spec: JsonObject,
  pointers: PointerCache,
): ReadonlyMap<string, JsonObject> | undefined => {
  const responses = fieldOr(operation, "responses", {});
  if (!isJsonObject(responses)) {
    return undefined;
  }
  const success = Arr.sort(
    Arr.filter(Rec.toEntries(responses), ([key]) => isSuccessResponseKey(key)),
    byKey,
  );
  if (success.length === 0) {
    return undefined;
  }
  const resolved = new Map<string, JsonObject>();
  for (const [key, response] of success) {
    const object = resolveObject(response, spec, pointers);
    // `valid_response_boundary?/1`: a JSON `content` has string keys only.
    if (object === undefined || !isJsonObject(fieldOr(object, "content", {}))) {
      return undefined;
    }
    resolved.set(key, object);
  }
  return resolved;
};

const isSafePath = (path: string): boolean => !Str.includes(path, "{") && !Str.includes(path, "}");

const siteAddress = /^([a-z]+):\/\/([^/?#]*)/i;

/** Swagger 2.0 knows four schemes: `http`, `https`, `ws` and `wss`. */
const maxSwaggerSchemes = 4;

/**
 * The server URL of a Swagger 2.0 operation: `schemes`, `host` and `basePath`.
 * The operation can replace the `schemes` of the document. An absent `host`
 * or `schemes` is that of the scanned site. `undefined` stands for a `host`
 * or `basePath` that is no string.
 */
const swaggerServer = (
  baseUrl: string,
  spec: JsonObject,
  operation: JsonObject,
): string | undefined => {
  const host = fieldOr(spec, "host", "");
  const basePath = fieldOr(spec, "basePath", "");
  if (typeof host !== "string" || typeof basePath !== "string") {
    return undefined;
  }
  const [, siteScheme = "https", siteHost = ""] = siteAddress.exec(baseUrl) ?? [];
  const listed = wrap(jsonField(operation, "schemes") ?? jsonField(spec, "schemes"));
  const schemes = Arr.filter(Arr.take(listed, maxSwaggerSchemes), isNonEmpty);
  const scheme = Arr.contains(schemes, siteScheme) ? siteScheme : (schemes[0] ?? siteScheme);
  const path = Str.startsWith(basePath, "/") ? basePath : `/${basePath}`;
  return `${scheme}://${host === "" ? siteHost : host}${path}`;
};

/**
 * The documented response media types of a Swagger 2.0 operation.
 * Operation-level `produces` replaces document-level `produces`; an empty
 * list clears the document-level list.
 */
const swaggerProduces = (spec: JsonObject, operation: JsonObject): ReadonlyArray<string> => {
  const raw = hasKey(operation, "produces")
    ? jsonField(operation, "produces")
    : jsonField(spec, "produces");
  return isJsonArray(raw) ? Arr.filter(raw, isNonEmpty) : [];
};

/** Cached parts of a safe GET operation that depend only on the resolved operation. */
interface SafeGetOperation {
  readonly operationId: JsonValue | undefined;
  readonly responses: ReadonlyMap<string, JsonObject>;
  readonly produces: ReadonlyArray<string> | undefined;
}

/** Per-document caches so shared pointers, path items, operations, security lists and servers run once. */
interface OpenapiSelectionCache {
  readonly pointers: PointerCache;
  readonly pathItemParametersSafe: Map<JsonObject, { readonly value: boolean }>;
  readonly safeOperations: Map<JsonObject, { readonly value: SafeGetOperation | undefined }>;
  readonly securityEmpty: Map<JsonValue, { readonly value: boolean }>;
  readonly openApiServers: Map<JsonValue, { readonly value: string | undefined }>;
  readonly originServerUris: Map<string, { readonly value: Uri | undefined }>;
}

/** The first server URL of an OpenAPI 3 operation. */
const openApiServer = (
  baseUrl: string,
  spec: JsonObject,
  pathItem: JsonObject,
  operation: JsonObject,
  cache: OpenapiSelectionCache,
): string | undefined => {
  const servers =
    orElse(
      orElse(jsonField(operation, "servers"), jsonField(pathItem, "servers")),
      jsonField(spec, "servers"),
    ) ?? null;
  if (servers === null || servers === false) {
    return !Str.includes(baseUrl, "{") ? baseUrl : undefined;
  }
  return memoize(cache.openApiServers, servers, () => {
    if (!isJsonArray(servers) || servers.length === 0) {
      return undefined;
    }
    const server = resolveObject(servers[0], spec, cache.pointers);
    const url = server === undefined ? undefined : jsonField(server, "url");
    return typeof url === "string" && !Str.includes(url, "{") ? url : undefined;
  });
};

const operationServer = (
  baseUrl: string,
  spec: JsonObject,
  pathItem: JsonObject,
  operation: JsonObject,
  cache: OpenapiSelectionCache,
): string | undefined =>
  jsonField(spec, "swagger") === "2.0"
    ? swaggerServer(baseUrl, spec, operation)
    : openApiServer(baseUrl, spec, pathItem, operation, cache);

/** `join_url_paths/2`: the server path and the operation path with one slash. */
const joinUrlPaths = (basePath: string | undefined, operationPath: string): string => {
  const base = trimTrailingSlashes(basePath ?? "");
  const operation = Str.replace(operationPath, /^\/+/, "");
  if (base === "") {
    return `/${operation}`;
  }
  return operation === "" ? base : `${base}/${operation}`;
};

/**
 * A reference resolved against the base URL with `URI.merge/2`, when both
 * are strict URIs, the reference has no user info, and the result stays on
 * the origin of the base URL.
 */
const resolveOnOrigin = (baseUrl: string, reference: string): string | undefined => {
  const baseUri = strictUri(baseUrl);
  const uri = strictUri(reference);
  const merged =
    baseUri === undefined || uri === undefined || uri.userinfo !== undefined
      ? undefined
      : mergeUri(baseUri, uri);
  const resolved = merged === undefined ? undefined : uriToString(merged);
  return resolved !== undefined && sameOrigin(baseUrl, resolved) ? resolved : undefined;
};

const originServerUri = (
  baseUrl: string,
  server: string,
  cache: OpenapiSelectionCache,
): Uri | undefined =>
  memoize(cache.originServerUris, server, () => {
    const resolvedServer = resolveOnOrigin(baseUrl, server);
    return resolvedServer === undefined ? undefined : strictUri(resolvedServer);
  });

/** `resolve_same_origin/3`: the operation URL on the scanned origin. */
const resolveSameOrigin = (
  baseUrl: string,
  server: string,
  path: string,
  cache: OpenapiSelectionCache,
): string | undefined => {
  const resolvedUri = originServerUri(baseUrl, server, cache);
  const target =
    resolvedUri === undefined
      ? undefined
      : uriToString({
          ...resolvedUri,
          path: joinUrlPaths(resolvedUri.path, path),
          query: undefined,
        });
  return target !== undefined && sameOrigin(baseUrl, target) ? target : undefined;
};

const hasEmptySecurity = (
  operation: JsonObject,
  spec: JsonObject,
  cache: OpenapiSelectionCache,
): boolean => {
  const security = hasKey(operation, "security")
    ? jsonField(operation, "security")
    : fieldOr(spec, "security", []);
  if (security === undefined) {
    return false;
  }
  return memoize(cache.securityEmpty, security, () => {
    const resolved = resolveRef(security, spec, cache.pointers);
    return resolved !== undefined && isJsonArray(resolved.value) && resolved.value.length === 0;
  });
};

const safeOperationOf = (
  operation: JsonObject,
  spec: JsonObject,
  cache: OpenapiSelectionCache,
): SafeGetOperation | undefined =>
  memoize(cache.safeOperations, operation, () => {
    if (hasKey(operation, "requestBody") || !hasEmptySecurity(operation, spec, cache)) {
      return undefined;
    }
    if (!parametersSafe(jsonField(operation, "parameters"), spec, cache.pointers)) {
      return undefined;
    }
    const responses = resolvedSuccessResponses(operation, spec, cache.pointers);
    if (responses === undefined) {
      return undefined;
    }
    const produces =
      jsonField(spec, "swagger") === "2.0" ? swaggerProduces(spec, operation) : undefined;
    return { operationId: jsonField(operation, "operationId"), responses, produces };
  });

const operationOf = (
  baseUrl: string,
  spec: JsonObject,
  path: string,
  rawPathItem: JsonObject,
  cache: OpenapiSelectionCache,
): OpenapiOperation | undefined => {
  if (!isSafePath(path)) {
    return undefined;
  }
  const pathItem = resolveObject(rawPathItem, spec, cache.pointers);
  if (pathItem === undefined) {
    return undefined;
  }
  const operation = resolveObject(jsonField(pathItem, "get"), spec, cache.pointers);
  if (operation === undefined) {
    return undefined;
  }
  if (
    !memoize(cache.pathItemParametersSafe, pathItem, () =>
      parametersSafe(jsonField(pathItem, "parameters"), spec, cache.pointers),
    )
  ) {
    return undefined;
  }
  const safeOperation = safeOperationOf(operation, spec, cache);
  if (safeOperation === undefined) {
    return undefined;
  }
  const server = operationServer(baseUrl, spec, pathItem, operation, cache);
  const url = server === undefined ? undefined : resolveSameOrigin(baseUrl, server, path, cache);
  return url === undefined
    ? undefined
    : {
        url,
        path,
        operationId: safeOperation.operationId,
        responses: safeOperation.responses,
        produces: safeOperation.produces,
      };
};

/** `safe_openapi_operation/2`: the first safe GET in path order. */
const safeOpenapiOperation = (baseUrl: string, spec: JsonObject): OpenapiOperation | undefined => {
  const paths = fieldOr(spec, "paths", {});
  if (!isJsonObject(paths)) {
    return undefined;
  }
  const cache: OpenapiSelectionCache = {
    pointers: new Map(),
    pathItemParametersSafe: new Map(),
    safeOperations: new Map(),
    securityEmpty: new Map(),
    openApiServers: new Map(),
    originServerUris: new Map(),
  };
  for (const [path, pathItem] of elixirMapEntries(Rec.toEntries(paths))) {
    if (isJsonObject(pathItem)) {
      const operation = operationOf(baseUrl, spec, path, pathItem, cache);
      if (operation !== undefined) {
        return operation;
      }
    }
  }
  return undefined;
};

/** `response_class/1`. */
const responseClass = (status: number | null): string => {
  if (status === null) {
    return "transport_error";
  }
  return Number.isInteger(status) && status >= 100 && status <= 599
    ? `${div(status, 100)}xx`
    : "unknown";
};

interface MediaType {
  /** The type and the subtype, lowercased. */
  readonly essence: string;
  readonly parameters: ReadonlyMap<string, string>;
}

/** A parameter value without quotes and escapes. Only `charset` ignores the case. */
const parameterValue = (name: string, raw: string): string => {
  const value = Str.startsWith(raw, '"')
    ? Str.replace(Str.replace(raw, /^"|"$/g, ""), /\\(.)/g, "$1")
    : raw;
  return name === "charset" ? downcase(value) : value;
};

const readMediaType = (text: string): MediaType => {
  const [essence, ...parameters] = Str.split(text, ";");
  return {
    essence: downcase(trim(essence)),
    parameters: new Map(
      Arr.map(parameters, (parameter) => {
        const [key, ...rest] = Str.split(parameter, "=");
        const name = downcase(trim(key));
        return [name, parameterValue(name, trim(Arr.join(rest, "=")))] as const;
      }),
    ),
  };
};

// Two runs of token characters (RFC 9110, section 5.6.2) around one slash: linear.
const completeMediaType = /^[!#$%&'*+.^`|~\w-]+\/[!#$%&'*+.^`|~\w-]+$/;

const matchesRange = (range: string, actual: string): boolean =>
  range === "*/*" ||
  range === actual ||
  (Str.endsWith(range, "/*") && Str.startsWith(actual, Str.slice(range, 0, -1)));

/**
 * Whether a response has a documented media type. A key of `content` is a
 * media type or a range, for example `application/*`. A parameter counts only
 * when both sides give it: a server can leave out `charset`.
 */
const matchesMediaType = (documented: MediaType, actual: MediaType): boolean =>
  completeMediaType.test(actual.essence) &&
  matchesRange(documented.essence, actual.essence) &&
  Arr.every(
    [...documented.parameters],
    ([name, value]) => (actual.parameters.get(name) ?? value) === value,
  );

const isBodylessSuccess = (status: number): boolean => status === 204 || status === 205;

const documentedMediaTypes = (
  documented: JsonObject,
  produces: ReadonlyArray<string> | undefined,
  status: number,
): ReadonlyArray<string> => {
  if (produces !== undefined) {
    return isBodylessSuccess(status) ? [] : produces;
  }
  const content = fieldOr(documented, "content", {});
  return isJsonObject(content) ? Arr.map(Rec.toEntries(content), ([key]) => key) : [];
};

const responseMatchesSpec = (
  response: PageResult,
  responses: ReadonlyMap<string, JsonObject>,
  produces: ReadonlyArray<string> | undefined,
): boolean => {
  if (!isSuccessStatus(response.status)) {
    return false;
  }
  const status = String(response.status);
  const statusClass = `${Str.slice(status, 0, 1)}XX`;
  const documented =
    responses.get(status) ?? responses.get(statusClass) ?? responses.get(downcase(statusClass));
  if (documented === undefined) {
    return false;
  }
  const types = documentedMediaTypes(documented, produces, response.status);
  if (types.length === 0) {
    return true;
  }
  const actual = readMediaType(response.headers["content-type"] ?? "");
  return Arr.some(types, (type) => matchesMediaType(readMediaType(type), actual));
};

interface ObservedResponse {
  readonly status: number | null;
  readonly headers: Headers;
}

/** The site values of an operation as bounded output. */
const operationOutput = (operation: OpenapiOperation) => ({
  url: limitText(operation.url, "url"),
  path: limitText(operation.path, "url"),
  operationId: limitScalar(operation.operationId, "name"),
});

const openapiCheckpoint = (
  status: "pass" | "partial" | "fail",
  score: number,
  operation: OpenapiOperation,
  response: ObservedResponse,
  reason: string | null,
): Checkpoint => openapiCheckpointOf(status, score, operationOutput(operation), response, reason);

const openapiCheckpointOf = (
  status: "pass" | "partial" | "fail",
  score: number,
  operation: ReturnType<typeof operationOutput>,
  response: ObservedResponse,
  reason: string | null,
): Checkpoint => ({
  id: "4.19",
  name: "Live OpenAPI verification",
  status,
  score,
  max_score: 10,
  reason_code: reasonCode(status, reasonSlug("openapi_live", reason)),
  observed: { url: operation.url, http_status: response.status },
  details: "Sent one credential-free GET to %{url}; response class: %{response_class}.",
  details_bindings: {
    operation_id: orElse(operation.operationId, "unspecified") ?? "unspecified",
    path: operation.path,
    request_class: "unauthenticated_get",
    url: operation.url,
    response_class: responseClass(response.status),
    response_status: response.status,
    skip_reason: reason ?? "none",
  },
  recommendation:
    status === "pass"
      ? null
      : "Expose one safe unauthenticated GET whose documented response matches runtime behavior.",
  why: "A machine-readable API description is more useful when one demonstrably safe operation also behaves as documented.",
  code_example: null,
  references: [
    { title: "OpenAPI Specification", url: "https://spec.openapis.org/oas/latest.html" },
  ],
  evidence: {
    operation_id: operation.operationId,
    path: operation.path,
    request_class: "unauthenticated_get",
    response_class: responseClass(response.status),
    skip_reason: reason,
    // `null` when no HTTP response was observed, so 4.23 skips instead of failing.
    response_headers: response.status === null ? null : rateLimitHeaderSubset(response.headers),
  },
});

const runOpenapiRequest = (baseUrl: string, operation: OpenapiOperation): Probe<Checkpoint> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    if (!fetcher.supports("fetchPageSameOrigin")) {
      return openapiCheckpoint(
        "fail",
        0,
        operation,
        { status: null, headers: {} },
        ":unsupported_fetcher_operation",
      );
    }
    const result = yield* Effect.result(fetcher.fetchPageSameOrigin(operation.url));
    if (Result.isFailure(result)) {
      return openapiCheckpoint(
        "fail",
        0,
        operation,
        { status: null, headers: {} },
        inspectReason(boundedFetchError(result.failure)),
      );
    }
    const response = result.success;
    if (!sameOrigin(baseUrl, response.final_url)) {
      return openapiCheckpoint("fail", 0, operation, response, "cross_origin_redirect");
    }
    return responseMatchesSpec(response, operation.responses, operation.produces)
      ? openapiCheckpoint("pass", 10, operation, response, null)
      : openapiCheckpoint("partial", 5, operation, response, "response_status_not_documented");
  });

/** `verify_openapi/3`: 4.19 from the OpenAPI document of 4.5. */
export const verifyOpenapi = (baseUrl: string, spec: JsonObject | null): Probe<Checkpoint> => {
  if (spec === null) {
    return Effect.succeed(skip("4.19", "Live OpenAPI verification", "openapi_not_discovered"));
  }
  const operation = safeOpenapiOperation(baseUrl, spec);
  return operation === undefined
    ? Effect.succeed(skip("4.19", "Live OpenAPI verification", "no_safe_unauthenticated_get"))
    : runOpenapiRequest(baseUrl, operation);
};

// ── 4.20 Live MCP verification ──────────────────────────────────────────────

type Era = "modern" | "legacy";

interface RequestOptions {
  readonly modern: boolean;
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly allowHttp404: boolean;
}

const modernRequestOptions = (method: string, allowHttp404 = false): RequestOptions => ({
  modern: true,
  headers: [
    ["mcp-protocol-version", modernProtocolVersion],
    ["mcp-method", method],
  ],
  allowHttp404,
});

const legacyRequestOptions = (
  headers: ReadonlyArray<readonly [string, string]>,
): RequestOptions => ({
  modern: false,
  headers,
  allowHttp404: false,
});

const requestOptions = (
  era: Era,
  method: string,
  headers: ReadonlyArray<readonly [string, string]>,
): RequestOptions =>
  era === "modern" ? modernRequestOptions(method) : legacyRequestOptions(headers);

const modernParams = (params: JsonObject): JsonObject => {
  const result = emptyRecord<JsonValue>();
  for (const [key, value] of Rec.toEntries(params)) {
    setOwn(result, key, value);
  }
  setOwn(result, "_meta", {
    "io.modelcontextprotocol/protocolVersion": modernProtocolVersion,
    "io.modelcontextprotocol/clientInfo": clientInfo,
    "io.modelcontextprotocol/clientCapabilities": {},
  });
  return result;
};

const isJsonMediaType = (contentType: string): boolean => {
  const separator = Str.indexOf(";")(contentType);
  const media = trim(
    Option.isSome(separator) ? Str.slice(contentType, 0, separator.value) : contentType,
  );
  return (
    media === "application/json" || new RegExp(`^application/[^/]+\\+json${endAnchor}`).test(media)
  );
};

const isMethodNotFound = (body: JsonValue): boolean => {
  if (!isJsonObject(body)) {
    return false;
  }
  const error = jsonField(body, "error");
  return isJsonObject(error) && jsonField(error, "code") === -32_601;
};

/** `valid_protocol_response/3`. */
/** The reason of the first failing check, in order, or `undefined`. */
const firstFailing = (checks: ReadonlyArray<readonly [boolean, string]>): string | undefined =>
  Arr.findFirst(checks, ([passes]) => !passes).pipe(
    Option.map(([, reason]) => reason),
    Option.getOrUndefined,
  );

const isAllowedStatus = (response: JsonResponse, allowHttp404: boolean): boolean =>
  isSuccessStatus(response.status) ||
  (allowHttp404 && response.status === 404 && isMethodNotFound(response.body));

/** `valid_protocol_response/3`. */
const validProtocolResponse = (
  response: JsonResponse,
  id: number,
  allowHttp404: boolean,
): Outcome<JsonResponse> => {
  const contentType = downcase(response.headers["content-type"] ?? "");
  const body = isJsonObject(response.body) ? response.body : undefined;
  const reason = firstFailing([
    [isAllowedStatus(response, allowHttp404), "unexpected_http_status"],
    [isJsonMediaType(contentType) || isEventStream(contentType), "unexpected_media_type"],
    [body !== undefined, "invalid_json_rpc_envelope"],
    [body === undefined || jsonField(body, "jsonrpc") === "2.0", "invalid_json_rpc_version"],
    [body === undefined || jsonField(body, "id") === id, "mismatched_response_id"],
    [
      body === undefined || hasKey(body, "result") !== hasKey(body, "error"),
      "invalid_json_rpc_envelope",
    ],
  ]);
  return reason === undefined ? ok(response) : failAtom(reason);
};

/** `mcp_request/7`: one JSON-RPC request with the response checks. */
const authRequired = (response: JsonResponse, method: string): ReasonTerm => ({
  _tag: "AuthenticationRequired",
  status: response.status,
  method,
  challenge: response.status === 401 && trim(response.headers["www-authenticate"] ?? "") !== "",
});

const mcpRequest = (
  baseUrl: string,
  endpoint: string,
  id: number,
  method: string,
  params: JsonObject,
  options: RequestOptions,
): Probe<Outcome<JsonResponse>> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const payload: Record<string, JsonValue> = {
      jsonrpc: "2.0",
      id,
      method,
      params: options.modern ? modernParams(params) : params,
    };
    const result = yield* Effect.result(
      fetcher.postJson(endpoint, payload, { headers: options.headers }),
    );
    if (Result.isFailure(result)) {
      return failWith<JsonResponse>({ _tag: "RequestFailed", error: result.failure });
    }
    const response = result.success;
    if (!sameOrigin(baseUrl, response.final_url)) {
      return failAtom<JsonResponse>("cross_origin_redirect");
    }
    if (response.status === 401 || response.status === 403) {
      return failWith<JsonResponse>(authRequired(response, method));
    }
    const decoded = decodeMcpResponse(response, id);
    if (Result.isFailure(decoded)) {
      return failAtom<JsonResponse>(decoded.failure);
    }
    return validProtocolResponse(decoded.success, id, options.allowHttp404);
  });

const mcpCheckpoint = (
  status: "pass" | "partial" | "fail",
  score: number,
  endpoint: string,
  protocolVersion: string | null,
  resourcesListed: boolean,
  reason: string | null,
  era: string,
): Checkpoint =>
  mcpCheckpointOf(
    status,
    score,
    limitText(endpoint, "url"),
    protocolVersion === null ? null : limitText(protocolVersion, "name"),
    resourcesListed,
    reason,
    era,
  );

const mcpCheckpointOf = (
  status: "pass" | "partial" | "fail",
  score: number,
  endpoint: string,
  protocolVersion: string | null,
  resourcesListed: boolean,
  reason: string | null,
  era: string,
): Checkpoint => ({
  id: "4.20",
  name: "Live MCP verification",
  status,
  score,
  max_score: 10,
  reason_code: reasonCode(status, reasonSlug("mcp_live", reason)),
  observed: { url: endpoint, protocol_era: era },
  details:
    "Read-only MCP verification at %{url}; protocol %{protocol_version}; outcome %{skip_reason}. No tools were called.",
  details_bindings: {
    invalid_method_sent: status === "pass" ? true : null,
    url: endpoint,
    protocol_version: protocolVersion ?? "unknown",
    protocol_era: era,
    request_class: "read_only_handshake_and_listing",
    resources_listed: resourcesListed,
    response_class: status === "pass" ? "2xx" : "verification_failed",
    skip_reason: reason ?? "none",
    tools_called: false,
  },
  recommendation:
    status === "pass"
      ? null
      : "Support current stateless discovery or the legacy handshake, capability listing, valid schemas, and standard JSON-RPC errors without invoking tools.",
  why: "Live read-only negotiation proves that discovered MCP metadata maps to a usable protocol endpoint.",
  code_example: null,
  references: [
    { title: "MCP specification", url: "https://modelcontextprotocol.io/specification" },
  ],
  evidence: {
    invalid_method_sent: status === "pass" ? true : null,
    protocol_version: protocolVersion,
    protocol_era: era,
    request_class: "read_only_handshake_and_listing",
    resources_listed: resourcesListed,
    skip_reason: reason,
    tools_called: false,
  },
});

/** `mcp_failure/3`. */
const mcpFailure = (endpoint: string, reason: ReasonTerm, era: Era): Checkpoint => {
  if (reason._tag === "AuthenticationRequired") {
    const invalidSent = Str.startsWith(reason.method, invalidMethodPrefix);
    const checkpoint = mcpCheckpoint(
      "partial",
      0,
      endpoint,
      null,
      false,
      "authentication_required",
      era,
    );
    return {
      ...checkpoint,
      details_bindings: { ...checkpoint.details_bindings, invalid_method_sent: invalidSent },
      evidence: {
        ...checkpoint.evidence,
        authentication_required: true,
        response_status: reason.status,
        invalid_method_sent: invalidSent,
        task_success: "unknown",
      },
    };
  }
  if (
    reason._tag === "RequestFailed" &&
    reason.error._tag === "@isagentready/scanner/InvalidJson"
  ) {
    return mcpCheckpoint("partial", 0, endpoint, null, false, "unverified_non_json_response", era);
  }
  const checkpoint = mcpCheckpoint("fail", 0, endpoint, null, false, inspectTerm(reason), era);
  // The error code of the server is data, not part of the reason code.
  return reason._tag === "Coded"
    ? {
        ...checkpoint,
        observed: {
          url: limitText(endpoint, "url"),
          protocol_era: era,
          server_error_code: limitScalar(reason.code, "name"),
        },
      }
    : checkpoint;
};

const invalidProbeMethod = (endpoint: string, era: Era): Checkpoint =>
  mcpCheckpoint("fail", 0, endpoint, null, false, "invalid_probe_method", era);

const mcpSurface = (
  checkpoint: Checkpoint,
  tools: ReadonlyArray<JsonObject>,
  resources: ReadonlyArray<JsonObject>,
): Checkpoint => {
  const actionTools = Arr.filter(tools, (tool) => {
    const annotations = jsonField(tool, "annotations");
    return !(isJsonObject(annotations) && jsonField(annotations, "readOnlyHint") === true);
  }).length;
  const surface = {
    tools_count: tools.length,
    resources_count: resources.length,
    action_tools: actionTools,
  };
  const observed = emptyRecord<JsonValue>();
  const previous = checkpoint.observed ?? null;
  for (const [key, value] of isJsonObject(previous) ? Rec.toEntries(previous) : []) {
    setOwn(observed, key, value);
  }
  for (const [key, value] of Rec.toEntries(surface)) {
    setOwn(observed, key, value);
  }
  return {
    ...checkpoint,
    observed,
    evidence: { ...checkpoint.evidence, ...surface, protocol_valid: true, task_success: "unknown" },
  };
};

const isValidModernResultMetadata = (result: JsonValue | undefined): boolean => {
  if (!isJsonObject(result)) {
    return false;
  }
  const ttl = jsonField(result, "ttlMs");
  const scope = jsonField(result, "cacheScope");
  return (
    jsonField(result, "resultType") === "complete" &&
    typeof ttl === "number" &&
    Number.isInteger(ttl) &&
    ttl >= 0 &&
    (scope === "private" || scope === "public")
  );
};

const isValidTool = (tool: JsonValue): tool is JsonObject => {
  if (!isJsonObject(tool)) {
    return false;
  }
  const annotations = fieldOr(tool, "annotations", {});
  const schema = jsonField(tool, "inputSchema");
  const readOnly = isJsonObject(annotations) ? fieldOr(annotations, "readOnlyHint", false) : null;
  return (
    isNonEmpty(jsonField(tool, "name")) &&
    isNonEmpty(jsonField(tool, "description")) &&
    isJsonObject(schema) &&
    jsonField(schema, "type") === "object" &&
    isJsonObject(annotations) &&
    typeof readOnly === "boolean"
  );
};

const isValidResource = (resource: JsonValue): resource is JsonObject =>
  isJsonObject(resource) &&
  isNonEmpty(jsonField(resource, "uri")) &&
  isNonEmpty(jsonField(resource, "name")) &&
  isNonEmpty(jsonField(resource, "description"));

const resultOf = (response: JsonResponse): JsonObject | undefined => {
  const body = response.body;
  if (!isJsonObject(body) || jsonField(body, "jsonrpc") !== "2.0") {
    return undefined;
  }
  const result = jsonField(body, "result");
  return isJsonObject(result) ? result : undefined;
};

interface McpContext {
  readonly baseUrl: string;
  readonly endpoint: string;
}

const maybeListTools = (
  context: McpContext,
  capabilities: JsonObject,
  era: Era,
  headers: ReadonlyArray<readonly [string, string]>,
): Probe<Outcome<ReadonlyArray<JsonObject>>> =>
  Effect.gen(function* () {
    if (!hasKey(capabilities, "tools")) {
      return ok<ReadonlyArray<JsonObject>>([]);
    }
    const response = yield* mcpRequest(
      context.baseUrl,
      context.endpoint,
      2,
      "tools/list",
      {},
      requestOptions(era, "tools/list", headers),
    );
    if (!response.ok) {
      return response;
    }
    const result = resultOf(response.value);
    if (result === undefined) {
      return failAtom<ReadonlyArray<JsonObject>>("invalid_tools_list");
    }
    const tools = jsonField(result, "tools");
    const metadataValid = era === "legacy" || isValidModernResultMetadata(result);
    return isJsonArray(tools) &&
      tools.length <= maxMcpEntries &&
      metadataValid &&
      Arr.every(tools, isValidTool)
      ? ok(Arr.filter(tools, isValidTool))
      : failAtom<ReadonlyArray<JsonObject>>("invalid_tool_schema");
  });

/** The resources of a `resources/list` result, or `undefined` when they fail the checks. */
const listedResources = (
  response: JsonResponse,
  era: Era,
): ReadonlyArray<JsonObject> | undefined => {
  const result = resultOf(response);
  const resources = result === undefined ? undefined : jsonField(result, "resources");
  const valid =
    isJsonArray(resources) &&
    resources.length <= maxMcpEntries &&
    Arr.every(resources, isValidResource) &&
    (era === "legacy" || isValidModernResultMetadata(result));
  return valid ? Arr.filter(resources, isValidResource) : undefined;
};

const maybeListResources = (
  context: McpContext,
  capabilities: JsonObject,
  era: Era,
  headers: ReadonlyArray<readonly [string, string]>,
): Probe<Outcome<ReadonlyArray<JsonObject>>> =>
  Effect.gen(function* () {
    if (!hasKey(capabilities, "resources")) {
      return ok<ReadonlyArray<JsonObject>>([]);
    }
    const response = yield* mcpRequest(
      context.baseUrl,
      context.endpoint,
      3,
      "resources/list",
      {},
      requestOptions(era, "resources/list", headers),
    );
    if (!response.ok) {
      return response;
    }
    const resources = listedResources(response.value, era);
    return resources === undefined
      ? failAtom<ReadonlyArray<JsonObject>>("invalid_resources_list")
      : ok(resources);
  });

/** `valid_invalid_method_response/2`. */
const validInvalidMethodResponse = (response: JsonResponse, era: Era): Outcome<void> => {
  const body = response.body;
  const expectedStatus =
    era === "modern" ? response.status === 404 : isSuccessStatus(response.status);
  const valid =
    isJsonObject(body) &&
    Rec.toEntries(body).length >= 3 &&
    jsonField(body, "jsonrpc") === "2.0" &&
    isMethodNotFound(body) &&
    !hasKey(body, "result") &&
    expectedStatus;
  return valid ? ok(undefined) : failAtom("invalid_error_behavior");
};

/** `valid_invalid_method_name?/1`. */
const isValidInvalidMethodName = (name: string): boolean =>
  Str.startsWith(name, invalidMethodPrefix) && byteSize(name) <= 96;

const sessionOf = (
  context: McpContext,
  era: Era,
  headers: ReadonlyArray<readonly [string, string]>,
  tools: ReadonlyArray<JsonObject>,
  resources: ReadonlyArray<JsonObject>,
): McpSession => ({
  base_url: context.baseUrl,
  endpoint: context.endpoint,
  era,
  headers,
  tools,
  resources,
});

/** The result of `verify_mcp_session/4`: 4.20 and the session of a passed check. */
export interface McpVerification {
  readonly failureKind?: "auth_challenge" | "deadline";
  readonly checkpoint: Checkpoint;
  readonly session: McpSession | null;
}

const noSession = (checkpoint: Checkpoint): McpVerification => ({ checkpoint, session: null });

const failedSession = (endpoint: string, reason: ReasonTerm, era: Era): McpVerification => ({
  ...noSession(mcpFailure(endpoint, reason, era)),
  ...(reason._tag === "AuthenticationRequired" && reason.challenge
    ? { failureKind: "auth_challenge" }
    : reason._tag === "RequestFailed" &&
        reason.error._tag === "@isagentready/scanner/TransportError" &&
        (reason.error.reason === "timeout" || reason.error.reason === "etimedout")
      ? { failureKind: "deadline" }
      : {}),
});

/** The options of `verify_mcp_session/4`. */
export interface VerifyMcpOptions {
  readonly readAuthStatus?: boolean;
  /** `invalid_method_generator`: the method name of the invalid-method probe. */
  readonly invalidMethod?: Effect.Effect<string>;
}

const defaultInvalidMethod: Effect.Effect<string> = Effect.map(
  randomToken("live_verification.invalid_method", 12),
  (suffix) => invalidMethodPrefix + suffix,
);

/** The last steps of both eras: the invalid-method probe and the checkpoint. */
const finishSequence = (
  context: McpContext,
  era: Era,
  headers: ReadonlyArray<readonly [string, string]>,
  tools: ReadonlyArray<JsonObject>,
  resources: ReadonlyArray<JsonObject>,
  invalidMethod: Effect.Effect<string>,
  pass: () => Checkpoint,
): Probe<McpVerification> =>
  Effect.gen(function* () {
    const method = yield* invalidMethod;
    if (!isValidInvalidMethodName(method)) {
      return noSession(invalidProbeMethod(context.endpoint, era));
    }
    const options: RequestOptions =
      era === "modern" ? modernRequestOptions(method, true) : legacyRequestOptions(headers);
    const invalid = yield* mcpRequest(context.baseUrl, context.endpoint, 4, method, {}, options);
    if (!invalid.ok) {
      return failedSession(context.endpoint, invalid.reason, era);
    }
    const behavior = validInvalidMethodResponse(invalid.value, era);
    if (!behavior.ok) {
      return failedSession(context.endpoint, behavior.reason, era);
    }
    return {
      checkpoint: mcpSurface(pass(), tools, resources),
      session: sessionOf(context, era, headers, tools, resources),
    };
  });

const listAndFinish = (
  context: McpContext,
  era: Era,
  capabilities: JsonObject,
  headers: ReadonlyArray<readonly [string, string]>,
  invalidMethod: Effect.Effect<string>,
  pass: () => Checkpoint,
): Probe<McpVerification> =>
  Effect.gen(function* () {
    const tools = yield* maybeListTools(context, capabilities, era, headers);
    if (!tools.ok) {
      return failedSession(context.endpoint, tools.reason, era);
    }
    const resources = yield* maybeListResources(context, capabilities, era, headers);
    if (!resources.ok) {
      return failedSession(context.endpoint, resources.reason, era);
    }
    return yield* finishSequence(
      context,
      era,
      headers,
      tools.value,
      resources.value,
      invalidMethod,
      pass,
    );
  });

/** `validate_discover_result/2`. */
const isNonNegativeInteger = (value: JsonValue | undefined): boolean =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

/** `validate_discover_result/2`. */
const validateDiscoverResult = (
  response: JsonResponse,
  result: JsonObject,
): Outcome<JsonObject> => {
  const versions = jsonField(result, "supportedVersions");
  const capabilities = jsonField(result, "capabilities");
  const responseProtocol = response.headers["mcp-protocol-version"];
  const scope = jsonField(result, "cacheScope");
  const reason = firstFailing([
    [!Rec.has(response.headers, "mcp-session-id"), "modern_session_header_not_allowed"],
    [
      responseProtocol === undefined || responseProtocol === modernProtocolVersion,
      "modern_protocol_header_mismatch",
    ],
    [
      isJsonArray(versions) &&
        versions.length <= 16 &&
        Arr.some(versions, (version) => version === modernProtocolVersion),
      "unsupported_modern_version",
    ],
    [isJsonObject(capabilities), "invalid_modern_capabilities"],
    [isNonNegativeInteger(jsonField(result, "ttlMs")), "invalid_discover_cache_ttl"],
    [scope === "private" || scope === "public", "invalid_discover_cache_scope"],
    [jsonField(result, "resultType") === "complete", "invalid_discover_result_type"],
  ]);
  return reason === undefined && isJsonObject(capabilities)
    ? ok(capabilities)
    : failAtom(reason ?? "");
};

type Discovered =
  | { readonly _tag: "Modern"; readonly capabilities: JsonObject }
  | { readonly _tag: "Legacy" };

/** The meaning of a `server/discover` response body. */
const discoverOutcome = (response: JsonResponse): Outcome<Discovered> => {
  const body = isJsonObject(response.body) ? response.body : {};
  if (isMethodNotFound(body)) {
    return response.status === 200 || response.status === 404
      ? ok<Discovered>({ _tag: "Legacy" })
      : failAtom<Discovered>("invalid_legacy_fallback_status");
  }
  if (hasKey(body, "error")) {
    const error = jsonField(body, "error");
    return failWith<Discovered>({
      _tag: "Coded",
      name: "modern_discovery_error",
      code: isJsonObject(error) ? jsonField(error, "code") : undefined,
    });
  }
  const result = jsonField(body, "result");
  if (!isJsonObject(result)) {
    return failAtom<Discovered>("invalid_discover_result");
  }
  const validated = validateDiscoverResult(response, result);
  return validated.ok
    ? ok<Discovered>({ _tag: "Modern", capabilities: validated.value })
    : validated;
};

const modernDiscover = (context: McpContext): Probe<Outcome<Discovered>> =>
  Effect.map(
    mcpRequest(
      context.baseUrl,
      context.endpoint,
      1,
      "server/discover",
      {},
      modernRequestOptions("server/discover", true),
    ),
    (response) => (response.ok ? discoverOutcome(response.value) : response),
  );

const isSafeHeaderValue = (value: string | undefined): value is string =>
  value !== undefined &&
  value !== "" &&
  byteSize(value) <= maxMcpHeaderBytes &&
  !Str.includes(value, "\r") &&
  !Str.includes(value, "\n");

const legacyContextHeaders = (
  response: JsonResponse,
  protocolVersion: string,
): Outcome<ReadonlyArray<readonly [string, string]>> => {
  const sessionId = response.headers["mcp-session-id"];
  const responseProtocol = response.headers["mcp-protocol-version"];
  if (
    !isSafeHeaderValue(protocolVersion) ||
    (responseProtocol !== undefined && responseProtocol !== protocolVersion) ||
    (sessionId !== undefined && !isSafeHeaderValue(sessionId))
  ) {
    return failAtom("unsafe_legacy_context_headers");
  }
  const headers: Array<readonly [string, string]> = [["mcp-protocol-version", protocolVersion]];
  if (sessionId !== undefined) {
    headers.push(["mcp-session-id", sessionId]);
  }
  return ok(headers);
};

const initializedNotification = (
  context: McpContext,
  headers: ReadonlyArray<readonly [string, string]>,
): Probe<Outcome<void>> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const result = yield* Effect.result(
      fetcher.postJson(
        context.endpoint,
        { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
        { headers, expectResponse: false },
      ),
    );
    if (Result.isFailure(result)) {
      return failWith<void>({ _tag: "RequestFailed", error: result.failure });
    }
    const response = result.success;
    if (!sameOrigin(context.baseUrl, response.final_url)) {
      return failAtom<void>("cross_origin_redirect");
    }
    if (response.status === 401 || response.status === 403) {
      return failWith<void>(authRequired(response, "notifications/initialized"));
    }
    if (Str.includes(downcase(response.headers["content-type"] ?? ""), "text/event-stream")) {
      return failAtom<void>("sse_response");
    }
    return isSuccessStatus(response.status)
      ? ok(undefined)
      : failAtom<void>("initialized_notification_rejected");
  });

const initializeResult = (response: JsonResponse): Outcome<readonly [string, JsonObject]> => {
  const result = resultOf(response);
  if (result === undefined) {
    return failAtom("invalid_initialize_response");
  }
  const version = jsonField(result, "protocolVersion");
  const capabilities = hasKey(result, "capabilities") ? jsonField(result, "capabilities") : {};
  return typeof version === "string" && version !== "" && isJsonObject(capabilities)
    ? ok([version, capabilities] as const)
    : failAtom("missing_protocol_version");
};

const runLegacySequence = (
  context: McpContext,
  invalidMethod: Effect.Effect<string>,
): Probe<McpVerification> =>
  Effect.gen(function* () {
    const initialize = yield* mcpRequest(
      context.baseUrl,
      context.endpoint,
      1,
      "initialize",
      { protocolVersion: legacyProtocolVersion, capabilities: {}, clientInfo },
      legacyRequestOptions([]),
    );
    if (!initialize.ok) {
      return failedSession(context.endpoint, initialize.reason, "legacy");
    }
    const initialized = initializeResult(initialize.value);
    if (!initialized.ok) {
      return failedSession(context.endpoint, initialized.reason, "legacy");
    }
    const [protocolVersion, capabilities] = initialized.value;
    const headers = legacyContextHeaders(initialize.value, protocolVersion);
    if (!headers.ok) {
      return failedSession(context.endpoint, headers.reason, "legacy");
    }
    const notified = yield* initializedNotification(context, headers.value);
    if (!notified.ok) {
      return failedSession(context.endpoint, notified.reason, "legacy");
    }
    return yield* listAndFinish(context, "legacy", capabilities, headers.value, invalidMethod, () =>
      mcpCheckpoint(
        "pass",
        10,
        context.endpoint,
        protocolVersion,
        hasKey(capabilities, "resources"),
        null,
        "legacy",
      ),
    );
  });

const runMcpSequence = (
  context: McpContext,
  invalidMethod: Effect.Effect<string>,
): Probe<McpVerification> =>
  Effect.gen(function* () {
    const discovered = yield* modernDiscover(context);
    if (!discovered.ok) {
      return failedSession(context.endpoint, discovered.reason, "modern");
    }
    if (discovered.value._tag === "Legacy") {
      return yield* runLegacySequence(context, invalidMethod);
    }
    const capabilities = discovered.value.capabilities;
    return yield* listAndFinish(context, "modern", capabilities, [], invalidMethod, () =>
      mcpCheckpoint(
        "pass",
        10,
        context.endpoint,
        modernProtocolVersion,
        hasKey(capabilities, "resources"),
        null,
        "modern",
      ),
    );
  });

/** The first value of a JSON object in Elixir map order. */
const firstValue = (object: JsonObject): JsonValue | undefined =>
  elixirMapEntries(Rec.toEntries(object))[0]?.[1];

const objectOrEmpty = (value: JsonValue | undefined): JsonObject =>
  isJsonObject(value) ? value : {};

/** The endpoint value and the transport type of a discovery document, before resolution. */
const endpointFields = (
  discovery: JsonObject,
): { readonly endpoint: JsonValue | undefined; readonly type: JsonValue | undefined } => {
  const transport = fieldOr(discovery, "transport", {});
  const endpoints = jsonField(discovery, "endpoints");
  const servers = jsonField(discovery, "mcpServers");
  if (isJsonObject(transport)) {
    return {
      endpoint: orElse(jsonField(transport, "endpoint"), jsonField(transport, "url")),
      type: jsonField(transport, "type"),
    };
  }
  if (isJsonArray(endpoints)) {
    const first = objectOrEmpty(orElse(endpoints[0], {}));
    return { endpoint: jsonField(first, "url"), type: jsonField(first, "type") };
  }
  if (isJsonObject(servers)) {
    const first = objectOrEmpty(orElse(firstValue(servers), {}));
    return { endpoint: jsonField(first, "url"), type: jsonField(first, "transport") };
  }
  return { endpoint: undefined, type: undefined };
};

/** `mcp_endpoint/2`: the resolved endpoint and transport type of the discovery document. */
const mcpEndpoint = (
  baseUrl: string,
  discovery: JsonObject,
): { readonly endpoint: string; readonly type: JsonValue | undefined } | undefined => {
  const { endpoint, type } = endpointFields(discovery);
  const resolved = typeof endpoint === "string" ? resolveOnOrigin(baseUrl, endpoint) : undefined;
  return resolved === undefined ? undefined : { endpoint: resolved, type };
};

/** The reserved card location of a previously discovered local HTTP transport. */
export const reservedCardUrl = (baseUrl: string, card: JsonObject): string | undefined => {
  const found = mcpEndpoint(baseUrl, card);
  if (found === undefined || found.type !== "streamable-http") return undefined;
  const uri = strictUri(found.endpoint);
  return uri === undefined
    ? undefined
    : uriToString({
        ...uri,
        path: trimTrailingSlashes(uri.path ?? "") + "/server-card",
        query: undefined,
        fragment: undefined,
      });
};

const defaultDiscovery: JsonObject = {
  transport: { type: "streamable-http", endpoint: "/mcp" },
};

/**
 * `verify_mcp_session/4`: 4.20 and the read-only session of a passed check.
 * Without a discovery document, the check tries `/mcp`.
 */
export const verifyMcpSession = (
  baseUrl: string,
  discovery: JsonObject | null,
  options: VerifyMcpOptions = {},
): Probe<McpVerification> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const found = mcpEndpoint(baseUrl, discovery ?? defaultDiscovery);
    if (found === undefined) {
      return noSession(skip("4.20", "Live MCP verification", "unsafe_or_missing_endpoint"));
    }
    if (typeof found.type === "string" && Str.includes(downcase(found.type), "sse")) {
      return noSession(skip("4.20", "Live MCP verification", "sse_transport_not_safely_supported"));
    }
    if (
      typeof found.type !== "string" ||
      !Arr.contains(allowedMcpTransports, downcase(found.type)) ||
      !fetcher.supports("postJson")
    ) {
      return noSession(skip("4.20", "Live MCP verification", "unsupported_transport_or_fetcher"));
    }
    const sequence = runMcpSequence(
      { baseUrl, endpoint: found.endpoint },
      options.invalidMethod ?? defaultInvalidMethod,
    );
    return yield* sequence.pipe(
      Effect.provideService(Fetcher, {
        ...fetcher,
        postJson: (url, payload, config) =>
          fetcher.postJson(
            url,
            payload,
            options.readAuthStatus ? { ...config, readAuthStatus: true } : config,
          ),
      }),
    );
  });

/** `verify_mcp/3`: 4.20 only. */
export const verifyMcp = (
  baseUrl: string,
  discovery: JsonObject | null,
  options: VerifyMcpOptions = {},
): Probe<Checkpoint> =>
  Effect.map(verifyMcpSession(baseUrl, discovery, options), (result) => result.checkpoint);

// ── resources/read ──────────────────────────────────────────────────────────

/** The outcome of `read_resource/3`: the result, or the inspected reason. */
export type ResourceRead =
  | { readonly ok: true; readonly result: JsonObject }
  | { readonly ok: false; readonly reason: ReasonTerm };

/**
 * `read_resource/3`: one read-only `resources/read` request in a verified
 * session. A modern session also sends the URI in `Mcp-Name`.
 */
export const readResource = (session: McpSession, uri: string): Probe<ResourceRead> =>
  Effect.gen(function* () {
    const method = "resources/read";
    const options: RequestOptions =
      session.era === "modern"
        ? (() => {
            const modern = modernRequestOptions(method);
            return { ...modern, headers: [...modern.headers, ["mcp-name", uri] as const] };
          })()
        : legacyRequestOptions(session.headers);
    const response = yield* mcpRequest(
      session.base_url,
      session.endpoint,
      5,
      method,
      { uri },
      options,
    );
    if (!response.ok) {
      return { ok: false, reason: response.reason };
    }
    const body = response.value.body;
    const result = isJsonObject(body) ? jsonField(body, "result") : undefined;
    if (isJsonObject(result) && isJsonArray(jsonField(result, "contents"))) {
      return { ok: true, result };
    }
    if (isJsonObject(body) && hasKey(body, "error")) {
      const error = jsonField(body, "error");
      return {
        ok: false,
        reason: {
          _tag: "Coded",
          name: "resource_read_error",
          code: isJsonObject(error) ? jsonField(error, "code") : undefined,
        },
      };
    }
    return { ok: false, reason: atom("invalid_resource_read_result") };
  });
