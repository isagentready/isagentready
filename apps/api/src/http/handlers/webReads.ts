/**
 * What the internal endpoints of the web app share: the query, the hourly
 * bucket of the visitor, and the 404 answer.
 */
import type { Locale } from "@isagentready/report/routes";
import type { SiteKey } from "@isagentready/scan-page/build";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import { clientIp } from "../frame/frame.ts";
import { problem, requestPath } from "../frame/problem.ts";
import { RequestQuota } from "../frame/rateLimit.ts";

/** The hourly limits of the buckets of these endpoints. */
export const scanPageLimits = {
  read: 1_200,
  check: 600,
  emailLink: 100,
} as const;

/** The query of the request. */
export const searchParams = Effect.map(
  Effect.service(HttpServerRequest.HttpServerRequest),
  (request) =>
    Option.match(HttpServerRequest.toURL(request), {
      onNone: () => new URLSearchParams(),
      onSome: (url) => url.searchParams,
    }),
);

export const localeOf = (value: string | null): Locale => (value === "nl" ? "nl" : "en");

export const siteOf = (value: string | null): SiteKey =>
  value === "webmcpaudit" ? "webmcpaudit" : "isagentready";

/** Spends one unit of a bucket. The result is the `429` answer, or `None` when the unit is spent. */
const limited = (bucket: string, limit: number) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const quota = yield* RequestQuota;
    const hit = yield* quota.hit(`${bucket}:${clientIp(request)}`, limit);
    return hit._tag === "Denied"
      ? Option.some(
          problem(requestPath(request.url), 429, "rate_limited", {
            detail: "Too many requests",
            extra: { retry_after: hit.retryAfterSeconds },
            headers: {
              "retry-after": String(hit.retryAfterSeconds),
              "cache-control": "no-store",
            },
          }),
        )
      : Option.none();
  });

export const notFound = Effect.map(Effect.service(HttpServerRequest.HttpServerRequest), (request) =>
  problem(requestPath(request.url), 404, "not_found", { detail: "Not found" }),
);

/** Runs the handler after the bucket check. */
export const withLimit = <E, R>(
  bucket: string,
  limit: number,
  handler: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  E,
  R | HttpServerRequest.HttpServerRequest | RequestQuota
> =>
  Effect.flatMap(limited(bucket, limit), (denied) =>
    Option.match(denied, { onSome: Effect.succeed, onNone: () => handler }),
  );
