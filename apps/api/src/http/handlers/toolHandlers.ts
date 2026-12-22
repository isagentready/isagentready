/**
 * The handlers of the tool group. Each handler reads the caller from the
 * request, applies the burst limit and runs the tool (`tools/run.ts`).
 *
 * The caller: `cf-connecting-ip` is the address that Cloudflare saw. On the
 * public network Cloudflare sets it; through the service binding the web
 * Worker sets it to the address of the visitor. `x-tool-session-token` is the
 * browser session of the visitor. A caller can choose any session id, but
 * the IP bucket counts each request, as in Phoenix, where a visitor could
 * also drop the session cookie.
 */
import type { ToolCaller } from "@isagentready/tools/quota";
import {
  failureStatus,
  LlmsDraftPayload,
  RobotsFetchPayload,
  RobotsPastePayload,
  StructuredDataFetchPayload,
  StructuredDataPastePayload,
  type ToolFailure,
} from "@isagentready/tools/wire";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Schema from "effect/Schema";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type { ScanQuota } from "../../scans/quota.ts";
import {
  llmsDraft,
  robotsFetch,
  robotsPaste,
  structuredDataFetch,
  structuredDataPaste,
  type ToolRunnerGateway,
} from "../../tools/run.ts";
import type { ToolRunLeases } from "../../tools/lease.ts";
import { IsAgentReadyApi } from "../Api.ts";
import { ParsedBody } from "../frame/body.ts";
import type { GroupLayer } from "../services.ts";
import type { ApiRateLimit } from "./scanHandlers.ts";
import { clientKey } from "../frame/clientKey.ts";

/** The services of a tool request. */
type ToolServices =
  | ScanQuota
  | SecureRandom.SecureRandom
  | ToolRunnerGateway
  | ToolRunLeases
  | ApiRateLimit;

/**
 * The header of the browser session that the web Worker forwards. The platform redacts the value
 * of a header with `token` in its name in the invocation logs.
 */
const TOOL_SESSION_HEADER = "x-tool-session-token";

/** The earlier name. A web Worker of the previous release still sends it during a deploy. */
const EARLIER_TOOL_SESSION_HEADER = "x-tool-session";

/** A session id is a UUID, as `ScanSessionId` makes it. Anything else counts as no session. */
const sessionPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const toolCaller = (headers: Readonly<Record<string, string | undefined>>): ToolCaller => {
  const session = headers[TOOL_SESSION_HEADER] ?? headers[EARLIER_TOOL_SESSION_HEADER] ?? "";
  return {
    clientIp: clientKey(headers["cf-connecting-ip"]),
    sessionId: sessionPattern.test(session) ? session : null,
  };
};

/** The seconds that a visitor waits after a burst refusal or a busy answer. */
const RETRY_SECONDS = 60;

type Reply<A> =
  | { readonly _tag: "Completed"; readonly result: A }
  | { readonly _tag: "Failed"; readonly failure: ToolFailure };

const retryAfter = (failure: ToolFailure): number | undefined => {
  switch (failure._tag) {
    case "ToolRateLimited":
      return failure.retryAfterSeconds;
    case "ToolsBusy":
      return RETRY_SECONDS;
    default:
      return undefined;
  }
};

/** The response of a reply: `200`, or the status of the failure with `retry-after` where it applies. */
export const replyResponse = <A>(reply: Reply<A>): HttpServerResponse.HttpServerResponse => {
  if (reply._tag === "Completed") {
    return HttpServerResponse.jsonUnsafe(reply);
  }
  const seconds = retryAfter(reply.failure);
  return HttpServerResponse.jsonUnsafe(reply, {
    status: failureStatus(reply.failure),
    headers: seconds === undefined ? {} : { "retry-after": String(seconds) },
  });
};

/** The body of a request that is not a payload of the endpoint: the web Worker then reports a failed request. */
const badRequest = HttpServerResponse.jsonUnsafe(
  { error: "bad_request", message: "The body is not a payload of this endpoint." },
  { status: 400 },
);

/**
 * One tool endpoint. The frame parsed the body before the router (`ParsedBody`),
 * so the handler decodes the payload from the parameters. The run applies
 * the limits (`tools/run.ts`).
 */
const handle = <P, A>(
  payload: Schema.Codec<P, unknown, never, never>,
  run: (caller: ToolCaller, payload: P) => Effect.Effect<Reply<A>, never, ToolServices>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  ToolServices | HttpServerRequest.HttpServerRequest | ParsedBody
> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* ParsedBody;
    const decoded = Schema.decodeExit(payload)(body.params);
    if (decoded._tag === "Failure") {
      return badRequest;
    }
    return replyResponse(yield* run(toolCaller(request.headers), decoded.value));
  });

/** The handlers of the tool group. The services come from the request, as for each group. */
export const toolHandlers: GroupLayer<"tools"> = HttpApiBuilder.group(
  IsAgentReadyApi,
  "tools",
  (group) =>
    group
      .handle("robotsFetch", () => handle(RobotsFetchPayload, robotsFetch))
      .handle("robotsPaste", () => handle(RobotsPastePayload, robotsPaste))
      .handle("llmsDraft", () => handle(LlmsDraftPayload, llmsDraft))
      .handle("structuredDataFetch", () => handle(StructuredDataFetchPayload, structuredDataFetch))
      .handle("structuredDataPaste", () => handle(StructuredDataPastePayload, structuredDataPaste)),
);
