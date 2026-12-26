/**
 * The answers that the handlers of site scans and of page scans share: the
 * problem documents with `Retry-After`, the poll interval and the language
 * of a report.
 */
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import { POLL_INTERVAL_SECONDS } from "../../scans/report.ts";
import { queryParams } from "../frame/params.ts";
import { problem, requestPath } from "../frame/problem.ts";
import { quotaHeaders } from "../frame/rateLimit.ts";

export const scanProblem = (
  request: HttpServerRequest.HttpServerRequest,
  status: number,
  code: string,
  detail: string,
  extra: Readonly<Record<string, number | string>> = {},
  headers: Readonly<Record<string, string>> = {},
): HttpServerResponse.HttpServerResponse =>
  problem(requestPath(request.url), status, code, { detail, extra, headers });

export const pollHeaders = { "retry-after": String(POLL_INTERVAL_SECONDS) };
const UNAVAILABLE_RETRY_AFTER_SECONDS = POLL_INTERVAL_SECONDS;

export const tooManyRequests = (
  request: HttpServerRequest.HttpServerRequest,
  detail: string,
  seconds: number,
  quota?: {
    readonly limit: number;
    readonly policy: "hourly" | "daily";
    readonly extra?: Readonly<Record<string, string>>;
  },
): HttpServerResponse.HttpServerResponse =>
  scanProblem(
    request,
    429,
    "rate_limited",
    detail,
    { retry_after: seconds, ...quota?.extra },
    // `RateLimiter.put_rate_limit_headers/3` with the bucket of the limit.
    {
      "retry-after": String(seconds),
      ...(quota === undefined ? {} : quotaHeaders(quota.limit, 0, seconds, quota.policy)),
    },
  );

export const serviceUnavailable = (
  request: HttpServerRequest.HttpServerRequest,
  detail: string,
): HttpServerResponse.HttpServerResponse =>
  scanProblem(
    request,
    503,
    "unavailable",
    detail,
    { retry_after: UNAVAILABLE_RETRY_AFTER_SECONDS },
    { "retry-after": String(UNAVAILABLE_RETRY_AFTER_SECONDS) },
  );

/** The `locale` query of the report: `nl`, else `en`. */
export const reportLocale: Effect.Effect<"en" | "nl", never, HttpServerRequest.HttpServerRequest> =
  Effect.map(Effect.service(HttpServerRequest.HttpServerRequest), (request): "en" | "nl" =>
    queryParams(
      Option.getOrElse(HttpServerRequest.toURL(request), () => new URL("http://localhost/")),
    ).text("locale") === "nl"
      ? "nl"
      : "en",
  );
