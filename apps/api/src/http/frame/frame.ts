/**
 * The request frame of the API Worker: the endpoint plugs and the pipeline
 * plugs of the Phoenix router that act on each request.
 *
 * In order, as in `IsagentreadyWeb.Endpoint`:
 * 1. `Plug.RequestId`: the `x-request-id` header.
 * 2. `RequestLogger`: method and redacted path, then status and duration.
 * 3. `RateLimiter`: the hourly request buckets (`rateLimit.ts`).
 * 4. The router. An unknown path under `/api` is a `404` problem.
 * 5. `LinkHeaders` of the `:api`, `:api_fallback`, `:well_known` and
 *    `:agent_markdown` pipelines.
 * 6. The default `cache-control` of `Plug.Conn`.
 *
 * Content negotiation (`accepts`) runs per endpoint (`negotiation.ts`),
 * because Phoenix runs it only in the pipelines of the matched routes.
 */
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpServerError from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { PageScansEnabled } from "../../scans/kind.ts";
import { captureApiRequestError } from "../../config/apiCoverage.ts";
import { linkHeader } from "../../discovery/agentResources.ts";
import { baseUrlOf, siteForHost } from "../../discovery/sites.ts";
import { ParsedBody, parseBody } from "./body.ts";
import { defectLogFields } from "./defect.ts";
import { errorFormat } from "./negotiation.ts";
import { isUnroutedApiPath, unroutedAnswer } from "../unrouted.ts";
import { apiNotFound, endpointError } from "./problem.ts";
import { redactPath } from "./privacy.ts";
import {
  limitedResponse,
  quotaHeaders,
  rateRule,
  RequestQuota,
  RequestLimits,
} from "./rateLimit.ts";
import { clientKey } from "./clientKey.ts";
import { REQUEST_ID_HEADER, requestId } from "./requestId.ts";
import { routePath } from "./routePath.ts";

/** The default of `Plug.Conn` for a response without its own `cache-control`. */
export const DEFAULT_CACHE_CONTROL = "max-age=0, private, must-revalidate";

/**
 * The limit key of the client address that Cloudflare saw
 * (`RateLimiter.client_ip/1` read `fly-client-ip`): an IPv6 address counts
 * by its /64 prefix (`clientKey.ts`).
 */
export const clientIp = (request: HttpServerRequest.HttpServerRequest): string =>
  clientKey(request.headers["cf-connecting-ip"]);

const isNotFound = (error: unknown): boolean =>
  error instanceof HttpServerError.HttpServerError && error.reason._tag === "RouteNotFound";

/** The path as the client sent it: `conn.request_path`, the `instance` of a problem. */
const pathOf = (request: HttpServerRequest.HttpServerRequest): string =>
  Option.match(HttpServerRequest.toURL(request), {
    onNone: () => request.url,
    onSome: (url) => url.pathname,
  });

const isApiPath = (path: string): boolean => Str.startsWith("/api/")(path) || path === "/api";

const fallbackApiPath = (path: string): boolean => {
  const withoutMatrix = Str.split(path, ";")[0] ?? path;
  const collapsed = Str.replaceAll(withoutMatrix, /\/{2,}/gu, "/");
  const trimmed = collapsed.length > 1 ? Str.replace(/\/+$/u, "")(collapsed) : collapsed;
  return isApiPath(Str.toLowerCase(trimmed));
};

/** The answer of the Phoenix endpoint to an exception in a controller. */
const internalError = (request: HttpServerRequest.HttpServerRequest) =>
  endpointError(500, "Internal Server Error", errorFormat(request.headers["accept"]) === "json");

/**
 * The response of the router. A path that no route takes gets the answer of
 * Phoenix; a defect gets the `500` of the endpoint, and the log names only
 * the kind of the defect.
 */
const route = <E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  request: HttpServerRequest.HttpServerRequest,
  path: string,
  matched: Option.Option<string>,
): Effect.Effect<HttpServerResponse.HttpServerResponse, E, R> =>
  app.pipe(
    Effect.catchIf(isNotFound, () =>
      Effect.succeed(
        Option.getOrElse(unroutedAnswer(request.method, path), () =>
          Option.match(matched, {
            onNone: () => fallbackApiPath(path),
            onSome: isApiPath,
          })
            ? apiNotFound(path)
            : HttpServerResponse.text("Not Found", {
                status: 404,
                contentType: "text/plain; charset=utf-8",
              }),
        ),
      ),
    ),
    Effect.catchDefect((defect) =>
      Effect.sync(() => {
        captureApiRequestError(defect, request.method, path);
      }).pipe(
        Effect.andThen(
          Effect.logError("Request failed").pipe(
            Effect.annotateLogs({ ...defectLogFields(defect), path: redactPath(path) }),
          ),
        ),
        Effect.as(internalError(request)),
      ),
    ),
  );

type Headers = Readonly<Record<string, string>>;

/** The paths whose Phoenix pipeline adds the `Link` header. */
const hasLinkHeader = (path: string): boolean =>
  isApiPath(path) ||
  Str.startsWith("/a2a/")(path) ||
  path === "/mcp" ||
  path === "/mcp/server-card" ||
  Str.startsWith("/.well-known/")(path) ||
  path === "/agents.md" ||
  path === "/auth.md";

const linkHeaders = (
  matched: Option.Option<string>,
  path: string,
  request: HttpServerRequest.HttpServerRequest,
): Headers =>
  Option.match(matched, {
    onNone: () => isUnroutedApiPath(path),
    onSome: hasLinkHeader,
  })
    ? { link: linkHeader(baseUrlOf(siteForHost(request.headers["host"]))) }
    : {};

/** The response of the router or of the quota, with the headers of the frame. */
const respond = <E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  request: HttpServerRequest.HttpServerRequest,
  path: string,
  matched: Option.Option<string>,
): Effect.Effect<
  { readonly response: HttpServerResponse.HttpServerResponse; readonly headers: Headers },
  E,
  R | RequestQuota
> =>
  Effect.gen(function* () {
    const rule = rateRule(path, yield* PageScansEnabled);
    if (rule === undefined) {
      return {
        response: yield* route(app, request, path, matched),
        headers: linkHeaders(matched, path, request),
      };
    }
    const quotas = yield* RequestQuota;
    const limit = (yield* RequestLimits)[rule.bucket];
    const quota = yield* quotas.hit(`${rule.bucket}:${clientIp(request)}`, limit);
    if (quota._tag === "Denied") {
      yield* Effect.logWarning(`Rate limited bucket=${rule.bucket} path=${redactPath(path)}`);
      return {
        response: limitedResponse(path, request.headers, limit, quota.retryAfterSeconds),
        headers: {},
      };
    }
    const response = yield* route(app, request, path, matched);
    // A 429 of a handler is another limit; the hourly quota headers would say that quota remains.
    const advertise = rule.advertise && response.status !== 429;
    return {
      response,
      headers: {
        ...(advertise ? quotaHeaders(limit, quota.remaining, quota.resetSeconds) : {}),
        // Phoenix runs `accepts` before `LinkHeaders`: a `406` has no `Link`.
        ...(response.status === 406 ? {} : linkHeaders(matched, path, request)),
      },
    };
  });

/** Adds the headers of the frame. A header of the handler wins, as a later `put_resp_header` does. */
const withHeaders = (
  response: HttpServerResponse.HttpServerResponse,
  headers: Headers,
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.setHeaders(
    response,
    Record.filter(headers, (_value, name) => response.headers[name] === undefined),
  );

/**
 * Wraps the HTTP app of the Worker with the frame. `Plug.Parsers` runs
 * before `RateLimiter` in the endpoint, so a body that the parsers refuse
 * gets its answer before the quota and without the pipeline headers.
 */
export const frame = <E, R>(
  app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  E,
  Exclude<R, ParsedBody> | HttpServerRequest.HttpServerRequest | RequestQuota
> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const started = yield* Clock.currentTimeMillis;
    const path = pathOf(request);
    const matched = routePath(path);
    const id = yield* requestId(request.headers[REQUEST_ID_HEADER]);
    yield* Effect.logInfo(`${request.method} ${redactPath(path)}`);
    const body = yield* parseBody(request, matched);
    const { response, headers } = Result.isFailure(body)
      ? { response: body.failure, headers: {} }
      : yield* respond(
          Effect.provideService(app, ParsedBody, { params: body.success }),
          request,
          path,
          matched,
        );
    const finished = yield* Clock.currentTimeMillis;
    yield* Effect.logInfo(`Sent ${response.status} in ${finished - started}ms`);
    if (response.status === 101) {
      // A WebSocket upgrade keeps the response of the Durable Object as it is.
      return response;
    }
    return withHeaders(response, {
      [REQUEST_ID_HEADER]: id,
      "cache-control": DEFAULT_CACHE_CONTROL,
      ...headers,
    });
  });
