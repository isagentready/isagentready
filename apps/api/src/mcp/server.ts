/**
 * `POST /mcp`: the MCP Streamable HTTP endpoint. Port of
 * `IsagentreadyWeb.McpController.handle/2` and `method_not_allowed/2`.
 *
 * The server serves legacy session-oriented requests and modern stateless
 * requests, and has no GET stream. The owner reads and the event methods
 * use the bearer token of the `Authorization` header (`monitoringTools.ts`).
 */
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type { ServerFeatures } from "../config/features.ts";
import { baseUrlOf, siteForHost } from "../discovery/sites.ts";
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import { type ParsedBody, readParams } from "../http/frame/body.ts";
import { clientIp } from "../http/frame/frame.ts";
import { jsonText } from "../http/frame/json.ts";
import { jsonResponse } from "../http/frame/problem.ts";
import type { RouteSettings } from "../http/services.ts";
import {
  isToolInQueryScope,
  mcpInstructions,
  type McpScope,
  parseToolsets,
  scopedMcpTools,
  serverName,
  serverVersion,
  toolOf,
} from "./agentContract.ts";
import { validateArguments } from "./inputValidator.ts";
import {
  capabilities,
  type Era,
  type Fields,
  isFields,
  LEGACY_PROTOCOL_VERSION,
  legacyCapabilities,
  MODERN_PROTOCOL_VERSION,
  modernErrorStatus,
  modernResult,
  requestEra,
  type RpcError,
  rpcError,
  rpcResult,
  sessionIdOf,
  supportedVersions,
} from "./protocol.ts";
import { eventMethod } from "./monitoringTools.ts";
import { toolError } from "./results.ts";
import type { ToolContext } from "./toolCall.ts";
import { callTool, type ToolServices } from "./tools.ts";
import { readTemplateResource, resourceTemplates } from "./resources.ts";
import { readUiResource, uiResources } from "./views.ts";

const EVENT_METHODS = ["events/list", "events/subscribe", "events/unsubscribe"];

type Outcome =
  | { readonly _tag: "Result"; readonly result: Fields }
  | { readonly _tag: "Error"; readonly error: RpcError }
  | { readonly _tag: "Ok" };

const result = (value: Fields): Outcome => ({ _tag: "Result", result: value });
const failure = (code: number, message: string, data?: unknown): Outcome => ({
  _tag: "Error",
  error: data === undefined ? { code, message } : { code, message, data },
});

type Handler = (
  params: unknown,
  context: ToolContext,
) => Effect.Effect<Outcome, QueryError | ScanDocumentError, ToolServices>;

const serverInfoOf = (context: ToolContext): Fields => ({
  name: serverName(context.site.host),
  version: serverVersion,
});

/** `resources/read`: a UI resource or a resource template. */
const readResource: Handler = (params, context) =>
  Effect.gen(function* () {
    const uri = isFields(params) ? params["uri"] : undefined;
    if (typeof uri !== "string") {
      return failure(-32_602, "A valid resource URI is required");
    }
    const content =
      readUiResource(uri, baseUrlOf(context.site), context.scope.features.mcpApp) ??
      (yield* readTemplateResource(uri));
    return content === undefined
      ? failure(-32_602, "Unknown resource URI")
      : result({ contents: [content] });
  });

/** The locale that ChatGPT gives with a tool call, or `undefined` for a value that is no language tag. */
const localeOf = (meta: unknown): string | undefined => {
  const locale = isFields(meta) ? meta["openai/locale"] : undefined;
  return typeof locale === "string" && /^[a-z]{2,3}(?:[-_][a-z\d]{1,8}){0,3}$/iu.test(locale)
    ? locale
    : undefined;
};

/** `tools/call`: an MCP tool after the validation of its arguments. */
const toolsCall: Handler = (params, context) =>
  Effect.gen(function* () {
    const name = isFields(params) ? params["name"] : undefined;
    if (!isFields(params) || typeof name !== "string") {
      return result(toolError("Invalid tool call parameters"));
    }
    const args = "arguments" in params ? params["arguments"] : {};
    const definition = toolOf(name, "mcp", context.scope.features);
    if (Option.isNone(definition)) {
      return result(toolError(`Unknown tool: ${name}`));
    }
    if (!isToolInQueryScope(definition.value, context.scope)) {
      return result(toolError(`Tool not enabled in this scope: ${name}`));
    }
    const errors = validateArguments(args, definition.value.inputSchema);
    if (errors.length > 0) {
      return result(toolError(`invalid_arguments: ${jsonText(errors)}`));
    }
    const callContext = { ...context, callLocale: localeOf(params["_meta"]) };
    return result(yield* callTool(name, isFields(args) ? args : {}, callContext));
  });

const eventHandler =
  (method: string): Handler =>
  (params, context) =>
    Effect.map(eventMethod(method, params, context.bearer), (outcome) =>
      outcome._tag === "Result" ? result(outcome.result) : outcome,
    );

/** The methods of one protocol era only. */
const ERA_METHODS: Readonly<Record<Era, Readonly<Record<string, Handler>>>> = {
  modern: {
    "server/discover": (_params, context) =>
      Effect.succeed(
        result({
          supportedVersions,
          capabilities,
          instructions: mcpInstructions(scopedMcpTools(context.scope)),
        }),
      ),
    "events/list": eventHandler("events/list"),
    "events/subscribe": eventHandler("events/subscribe"),
    "events/unsubscribe": eventHandler("events/unsubscribe"),
  },
  legacy: {
    initialize: (_params, context) =>
      Effect.succeed(
        result({
          protocolVersion: LEGACY_PROTOCOL_VERSION,
          capabilities: legacyCapabilities,
          serverInfo: serverInfoOf(context),
          instructions: mcpInstructions(scopedMcpTools(context.scope)),
        }),
      ),
    "notifications/initialized": () => Effect.succeed({ _tag: "Ok" } as const),
  },
};

/** The methods of both eras. */
const SHARED_METHODS: Readonly<Record<string, Handler>> = {
  "tools/list": (_params, context) =>
    Effect.succeed(result({ tools: scopedMcpTools(context.scope) })),
  "resources/list": (_params, context) =>
    Effect.succeed(
      result({ resources: uiResources(baseUrlOf(context.site), context.scope.features.mcpApp) }),
    ),
  "resources/templates/list": () => Effect.succeed(result({ resourceTemplates })),
  "resources/read": readResource,
  "tools/call": toolsCall,
};

/** `dispatch/4`. */
const dispatch = (method: string, params: unknown, era: Era, context: ToolContext) => {
  // Own keys only: a name such as `constructor` is no method.
  const handler = Option.orElse(Rec.get(ERA_METHODS[era], method), () =>
    Rec.get(SHARED_METHODS, method),
  );
  return Option.isNone(handler)
    ? Effect.succeed(failure(-32_601, `Method not found: ${method}`))
    : handler.value(params, context);
};

/** The JSON-RPC answer of an outcome of a request with an id. */
const respond = (
  outcome: Outcome,
  request: { readonly id: unknown; readonly method: string; readonly era: Era },
  context: ToolContext,
  headers: Readonly<Record<string, string>>,
): HttpServerResponse.HttpServerResponse => {
  switch (outcome._tag) {
    case "Error":
      return jsonResponse(rpcError(request.id, outcome.error), {
        status: request.era === "modern" ? modernErrorStatus(outcome.error.code) : 200,
        headers,
      });
    case "Ok":
      return jsonResponse(rpcResult(request.id, {}), { headers });
    case "Result":
      return jsonResponse(
        rpcResult(
          request.id,
          request.era === "modern"
            ? modernResult(outcome.result, request.method, serverInfoOf(context))
            : outcome.result,
        ),
        { headers },
      );
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

/** `handle_request/3` after the era check. */
const handleRequest = (
  request: Fields,
  era: Era,
  context: ToolContext,
  headers: Readonly<Record<string, string>>,
) =>
  Effect.gen(function* () {
    const method = request["method"];
    if (request["jsonrpc"] !== "2.0" || typeof method !== "string") {
      return jsonResponse(
        rpcError(request["id"], { code: -32_600, message: "Invalid JSON-RPC request" }),
        { status: era === "modern" ? 400 : 200, headers },
      );
    }
    const outcome = yield* dispatch(method, request["params"], era, context);
    if (!("id" in request)) {
      return HttpServerResponse.empty({ status: 204, headers });
    }
    const responseHeaders = EVENT_METHODS.includes(method)
      ? { ...headers, "cache-control": "private, no-store" }
      : headers;
    return respond(outcome, { id: request["id"], method, era }, context, responseHeaders);
  });

/** `bearer_token/1`: one `Bearer` value with a token, else `""`. */
const bearerOf = (header: string | undefined): string =>
  header !== undefined && Str.startsWith("Bearer ")(header) && header.length > 7
    ? Str.slice(7)(header)
    : "";

/** Parses per-caller scoping query parameters (`read_only`, `toolsets`) from the request URL. */
const scopeOf = (url: string, bearer: string, { mcpApp, pageScans }: ServerFeatures): McpScope => {
  const query = Option.match(Str.indexOf("?")(url), {
    onNone: () => new URLSearchParams(),
    onSome: (index) => new URLSearchParams(Str.slice(index + 1)(url)),
  });
  const rawReadOnly = Str.toLowerCase(query.get("read_only") ?? "");
  return {
    hasBearer: bearer !== "",
    readOnly: rawReadOnly === "true" || rawReadOnly === "1",
    toolsets: parseToolsets(query.get("toolsets")),
    features: { mcpApp, pageScans },
  };
};

/** `handle/2`. */
export const handleMcp = (
  settings: RouteSettings,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  QueryError | ScanDocumentError,
  ToolServices | HttpServerRequest.HttpServerRequest | ParsedBody
> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const params = yield* readParams;
    const headers = request.headers;
    const bearer = bearerOf(headers["authorization"]);
    const context: ToolContext = {
      site: siteForHost(headers["host"]),
      clientIp: clientIp(request),
      bearer,
      scope: scopeOf(request.url, bearer, settings),
      settings,
    };
    const era = requestEra(headers, params);
    if (!era.ok) {
      return jsonResponse(rpcError(params["id"], era.error), { status: 400 });
    }
    const eraHeaders =
      era.era === "legacy"
        ? {
            "mcp-session-id": sessionIdOf(
              headers["mcp-session-id"],
              yield* (yield* SecureRandom.SecureRandom).uuidV4(),
            ),
          }
        : { "mcp-protocol-version": MODERN_PROTOCOL_VERSION };
    return yield* handleRequest(params, era.era, context, eraHeaders);
  });
