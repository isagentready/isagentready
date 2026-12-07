/**
 * The protocol rules of the MCP endpoint. Port of the private functions of
 * `IsagentreadyWeb.McpController`: the protocol era of a request (legacy
 * sessions or the modern stateless protocol), the checks of the modern
 * headers and metadata, and the JSON-RPC shapes.
 *
 * A web request joins repeated headers into one value, so the Worker cannot
 * see two `MCP-Protocol-Version` headers as Phoenix can. It checks the
 * joined value with the same rules.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import { encodeJson } from "../http/frame/json.ts";

export const MODERN_PROTOCOL_VERSION = "2026-07-28";
export const LEGACY_PROTOCOL_VERSION = "2025-03-26";

/** `supported_versions/0`, in preference order. */
export const supportedVersions: ReadonlyArray<string> = [
  MODERN_PROTOCOL_VERSION,
  LEGACY_PROTOCOL_VERSION,
];

/** `legacy_capabilities/0`. */
export const legacyCapabilities = { tools: {}, resources: {} };

/** `capabilities/0`: the capabilities of runtime and discovery. */
export const capabilities = { ...legacyCapabilities, events: {} };

const PROTOCOL_META = "io.modelcontextprotocol/protocolVersion";
const CLIENT_INFO_META = "io.modelcontextprotocol/clientInfo";
const CLIENT_CAPABILITIES_META = "io.modelcontextprotocol/clientCapabilities";
const SERVER_INFO_META = "io.modelcontextprotocol/serverInfo";
const MAX_HEADER_BYTES = 256;
const MAX_METADATA_BYTES = 4_096;
const MAX_CAPABILITIES = 64;

/** The methods whose modern results carry `ttlMs` and `cacheScope`. */
const CACHEABLE_MODERN_METHODS: ReadonlyArray<string> = [
  "server/discover",
  "tools/list",
  "resources/list",
  "resources/templates/list",
  "resources/read",
  "events/list",
];

export type Fields = Readonly<Record<string, unknown>>;

export type Era = "legacy" | "modern";

/** A JSON-RPC error: code, message and optional data. */
export interface RpcError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export const isFields = (value: unknown): value is Fields =>
  Predicate.isObject(value) && !Arr.isArray(value);

const encoder = new TextEncoder();

/** `safe_value?/1`: a short, non-empty value without a line break. */
const isSafe = (value: unknown): value is string =>
  typeof value === "string" &&
  value !== "" &&
  encoder.encode(value).length <= MAX_HEADER_BYTES &&
  !Str.includes("\r")(value) &&
  !Str.includes("\n")(value);

type Headers = Readonly<Record<string, string | undefined>>;

/** `single_safe_header/2`. */
const safeHeader = (headers: Headers, name: string): string | undefined => {
  const value = headers[name];
  return isSafe(value) ? value : undefined;
};

const protocolAgreement: RpcError = {
  code: -32_020,
  message: "MCP protocol headers and body metadata do not agree",
};

const unsupportedProtocol: RpcError = {
  code: -32_022,
  message: "Unsupported protocol version",
  data: { supportedVersions },
};

const invalidMetadata: RpcError = { code: -32_600, message: "Invalid modern MCP metadata" };

/** `get_in(params, ["params", "_meta", key])`. */
const metaValue = (params: Fields, key: string): unknown => {
  const inner = params["params"];
  const meta = isFields(inner) ? inner["_meta"] : undefined;
  return isFields(meta) ? meta[key] : undefined;
};

const isNil = (value: unknown): boolean => value === undefined || value === null;

/** `encoded_size/1`. */
const encodedSize = (value: unknown): number =>
  Option.match(encodeJson(value), {
    onNone: () => MAX_METADATA_BYTES + 1,
    onSome: (text) => encoder.encode(text).length,
  });

/** `validate_modern_meta/1`. */
const validModernMeta = (meta: Fields): boolean => {
  const clientInfo = meta[CLIENT_INFO_META];
  const clientCapabilities = meta[CLIENT_CAPABILITIES_META];
  const validClientInfo =
    isNil(clientInfo) ||
    (isFields(clientInfo) && isSafe(clientInfo["name"]) && isSafe(clientInfo["version"]));
  return (
    validClientInfo &&
    isFields(clientCapabilities) &&
    Record.size(clientCapabilities) <= MAX_CAPABILITIES &&
    encodedSize(meta) <= MAX_METADATA_BYTES
  );
};

/** `validate_name_header/3`. */
const validNameHeader = (headers: Headers, method: string, params: Fields): boolean => {
  const header = headers["mcp-name"];
  const matching = (expected: unknown): boolean =>
    safeHeader(headers, "mcp-name") === expected && expected !== undefined;
  if (method === "tools/call") {
    return typeof params["name"] === "string" && matching(params["name"]);
  }
  if (method === "resources/read") {
    return typeof params["uri"] === "string" && matching(params["uri"]);
  }
  if (method === "events/subscribe" || method === "events/unsubscribe") {
    return header === undefined || matching(params["name"]);
  }
  return header === undefined;
};

type EraResult =
  | { readonly ok: true; readonly era: Era }
  | { readonly ok: false; readonly error: RpcError };

/** `validate_protocol_headers/2`: the header and the metadata name the modern version. */
const protocolHeadersError = (headers: Headers, meta: Fields): RpcError | undefined => {
  const header = safeHeader(headers, "mcp-protocol-version");
  const declared = meta[PROTOCOL_META];
  if (header === MODERN_PROTOCOL_VERSION && declared === MODERN_PROTOCOL_VERSION) {
    return undefined;
  }
  return header !== undefined && header === declared ? unsupportedProtocol : protocolAgreement;
};

/** `validate_modern_request/2`. */
const modernRequest = (headers: Headers, request: Fields): EraResult => {
  const method = request["method"];
  const params = request["params"];
  const meta = isFields(params) ? params["_meta"] : undefined;
  if (typeof method !== "string" || !isFields(params) || !isFields(meta)) {
    return { ok: false, error: protocolAgreement };
  }
  const headerError = protocolHeadersError(headers, meta);
  if (headerError !== undefined) {
    return { ok: false, error: headerError };
  }
  if (safeHeader(headers, "mcp-method") !== method || !validNameHeader(headers, method, params)) {
    return { ok: false, error: protocolAgreement };
  }
  return validModernMeta(meta)
    ? { ok: true, era: "modern" }
    : { ok: false, error: invalidMetadata };
};

const LEGACY_HEADER_VERSIONS: ReadonlyArray<string> = [
  LEGACY_PROTOCOL_VERSION,
  "2025-06-18",
  "2025-11-25",
];

/** `request_era/2`: the protocol of a request, or the error of a disagreement. */
export const requestEra = (headers: Headers, request: Fields): EraResult => {
  const header = headers["mcp-protocol-version"];
  const declared = metaValue(request, PROTOCOL_META);
  const agreed = header !== undefined && header === declared;
  const modernSignal =
    agreed ||
    header === MODERN_PROTOCOL_VERSION ||
    declared === MODERN_PROTOCOL_VERSION ||
    headers["mcp-method"] !== undefined ||
    headers["mcp-name"] !== undefined;
  if (modernSignal) {
    return modernRequest(headers, request);
  }
  if (isNil(declared) && (header === undefined || Arr.contains(LEGACY_HEADER_VERSIONS, header))) {
    return { ok: true, era: "legacy" };
  }
  return { ok: false, error: protocolAgreement };
};

/** `jsonrpc_error/3,4`. */
export const rpcError = (id: unknown, error: RpcError): Fields => ({
  jsonrpc: "2.0",
  error:
    error.data === undefined
      ? { code: error.code, message: error.message }
      : { code: error.code, message: error.message, data: error.data },
  id: id ?? null,
});

/** `jsonrpc_result/2`. */
export const rpcResult = (id: unknown, result: Fields): Fields => ({
  jsonrpc: "2.0",
  result,
  id: id ?? null,
});

/** `modern_error_status/1`. */
export const modernErrorStatus = (code: number): number => {
  switch (code) {
    case -32_011:
    case -32_601:
      return 404;
    case -32_013:
      return 429;
    case -32_603:
      return 500;
    case -32_012:
      return 403;
    default:
      return 400;
  }
};

/** `modern_result/3`: the result type, the server info and the cache metadata. */
export const modernResult = (result: Fields, method: string, serverInfo: Fields): Fields => {
  const meta = result["_meta"];
  return {
    ...result,
    resultType: "complete",
    _meta: { ...(isFields(meta) ? meta : {}), [SERVER_INFO_META]: serverInfo },
    ...(Arr.contains(CACHEABLE_MODERN_METHODS, method) ? { ttlMs: 0, cacheScope: "private" } : {}),
  };
};

const SESSION_ID = /^[a-zA-Z0-9-]{1,64}$/u;

/**
 * `get_or_create_session_id/1`: the session id of the client, or a new one.
 * The whole header must match: two joined values (`a, b`) give a new id.
 */
export const sessionIdOf = (header: string | undefined, fresh: string): string =>
  header !== undefined && SESSION_ID.test(header) ? header : fresh;
