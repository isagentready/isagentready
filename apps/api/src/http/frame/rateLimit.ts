/**
 * The hourly request quota per client address. Port of
 * `IsagentreadyWeb.Plugs.RateLimiter` for the paths of the API Worker.
 *
 * The counters are the quota Durable Objects of the scan pipeline
 * (`ScanQuotaCounter`), with one request bucket per path class and address.
 * The machine-facing classes (`api`, `mcp`) advertise the quota on each
 * response, as Phoenix does.
 */
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { rateLimitedBadge } from "../../badge/badgeSvg.ts";
import type { HitResult } from "../../scans/quota.ts";
import { isUnroutedApiPath } from "../unrouted.ts";
import { problemBody } from "./problem.ts";
import { routePath } from "./routePath.ts";

type RequestBucket = "api" | "mcp" | "discovery" | "badge";

/** The `@default_limits` of `RateLimit` for each request bucket. */
export const requestLimits: Readonly<Record<RequestBucket, number>> = {
  api: 100,
  mcp: 1000,
  discovery: 1000,
  badge: 3000,
};

/**
 * The hourly limits of the request buckets of this Worker. The default is `requestLimits`. A
 * stage can set the limit of the `api` bucket (`API_REQUESTS_PER_IP_PER_HOUR` in `ApiRuntime.ts`),
 * for example for the shadow scans of a preview stage.
 */
export const RequestLimits = Context.Reference<Readonly<Record<RequestBucket, number>>>(
  "@isagentready/api/RequestLimits",
  { defaultValue: () => requestLimits },
);

/** The counters of the request buckets. The Worker implements it with the quota Durable Objects. */
export class RequestQuota extends Context.Service<
  RequestQuota,
  { readonly hit: (key: string, limit: number) => Effect.Effect<HitResult> }
>()("@isagentready/api/RequestQuota") {}

interface RateRule {
  readonly bucket: RequestBucket;
  /** The response carries the `RateLimit-*` headers of the quota. */
  readonly advertise: boolean;
}

/** True when `path` is `prefix` or a subpath beneath `prefix/`. */
const underPrefix = (prefix: string, path: string): boolean =>
  path === prefix || Str.startsWith(`${prefix}/`)(path);

/**
 * `rate_check/2` and `rate_check_path/2` of `RateLimiter`. Uses the same
 * canonical path as the router so letter case, trailing slashes, repeated
 * slashes, percent escapes and `;` suffixes cannot bypass a bucket.
 *
 * Without page scans, the internal start of a page scan is an unknown path: it
 * has no quota, so its answer is always 404.
 */
export const rateRule = (path: string, pageScans: boolean): RateRule | undefined => {
  const matched = routePath(path);
  if (Option.isNone(matched)) {
    return isUnroutedApiPath(path) ? { bucket: "api", advertise: true } : undefined;
  }
  const canonical = matched.value;
  if (Str.startsWith("/health")(canonical)) {
    return undefined;
  }
  if (
    underPrefix("/.well-known", canonical) ||
    canonical === "/sitemap.xml" ||
    canonical === "/feed.xml"
  ) {
    return { bucket: "discovery", advertise: false };
  }
  if (
    underPrefix("/api", canonical) ||
    underPrefix("/a2a", canonical) ||
    canonical === "/internal/web/scans" ||
    (pageScans && canonical === "/internal/web/page-scans")
  ) {
    return { bucket: "api", advertise: true };
  }
  if (canonical === "/mcp") {
    return { bucket: "mcp", advertise: true };
  }
  if (underPrefix("/og", canonical)) {
    return { bucket: "api", advertise: false };
  }
  if (underPrefix("/badge", canonical)) {
    return { bucket: "badge", advertise: false };
  }
  return undefined;
};

const windowSeconds = { hourly: 3600, daily: 86_400 };

/** `put_quota_headers/2`: the structured fields and the widely deployed triple. */
export const quotaHeaders = (
  limit: number,
  remaining: number,
  reset: number,
  policy: keyof typeof windowSeconds = "hourly",
): Readonly<Record<string, string>> => ({
  "ratelimit-policy": `"${policy}";q=${limit};w=${windowSeconds[policy]}`,
  ratelimit: `"${policy}";r=${remaining};t=${reset}`,
  "ratelimit-limit": String(limit),
  "ratelimit-remaining": String(remaining),
  "ratelimit-reset": String(reset),
});

/** `put_rate_limit_headers/3`. */
const limitedHeaders = (limit: number, retryAfter: number): Readonly<Record<string, string>> => ({
  "retry-after": String(retryAfter),
  ...quotaHeaders(limit, 0, retryAfter),
});

const acceptHeaders = (headers: Readonly<Record<string, string | undefined>>): string =>
  headers["accept"] ?? "";

const rateLimitHtml = (retryAfter: number): string => {
  const minutes = Math.max(Math.floor(retryAfter / 60), 1);
  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>429 - Too Many Requests</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0d1117; color: #e6edf3; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .container { text-align: center; padding: 2rem; max-width: 28rem; }
    h1 { font-size: 3rem; font-weight: 800; letter-spacing: 0.05em; margin: 0; }
    p { opacity: 0.6; margin-top: 1rem; line-height: 1.6; }
    a { display: inline-block; margin-top: 2rem; padding: 0.75rem 1.5rem; background: #238636; color: #fff; text-decoration: none; border-radius: 0.75rem; font-weight: 600; font-size: 0.875rem; }
    a:hover { filter: brightness(1.1); }
  </style>
</head>
<body>
  <div class="container">
    <h1>429</h1>
    <p>You've made too many requests. Please try again in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}.</p>
    <a href="/">Back to Home</a>
  </div>
</body>
</html>
`;
};

/** `A2aError.body/4` of a quota denial. */
const a2aLimited = (retryAfter: number): Record<string, unknown> => ({
  error: {
    code: 429,
    status: "RESOURCE_EXHAUSTED",
    message: "Too many requests",
    details: [
      {
        "@type": "type.googleapis.com/google.rpc.ErrorInfo",
        reason: "RATE_LIMIT_EXCEEDED",
        domain: "a2a-protocol.org",
        metadata: { retryAfter },
      },
    ],
  },
});

/**
 * `send_rate_limit_response/2`: an SVG, an A2A error, a problem document or
 * an HTML page. `put_resp_content_type/2` of Plug adds the charset.
 */
export const limitedResponse = (
  path: string,
  headers: Readonly<Record<string, string | undefined>>,
  limit: number,
  retryAfter: number,
): HttpServerResponse.HttpServerResponse => {
  const canonical = routePath(path);
  const accept = acceptHeaders(headers);
  const responseHeaders = limitedHeaders(limit, retryAfter);
  const under = (prefix: string): boolean =>
    Option.exists(canonical, (matched) => underPrefix(prefix, matched));
  if (under("/badge")) {
    return HttpServerResponse.text(rateLimitedBadge(), {
      status: 429,
      contentType: "image/svg+xml; charset=utf-8",
      headers: { ...responseHeaders, "cache-control": "no-store" },
    });
  }
  if (under("/a2a") || Str.includes("application/a2a+json")(accept)) {
    return HttpServerResponse.jsonUnsafe(a2aLimited(retryAfter), {
      status: 429,
      contentType: "application/a2a+json; charset=utf-8",
      headers: responseHeaders,
    });
  }
  if (under("/api") || isUnroutedApiPath(path) || Str.includes("application/json")(accept)) {
    return HttpServerResponse.jsonUnsafe(
      problemBody(path, 429, "rate_limited", {
        detail: "Rate limit exceeded. Retry after the number of seconds in Retry-After.",
        legacy: { error: "Too many requests", message: "Too many requests" },
        extra: { retry_after: retryAfter },
      }),
      { status: 429, contentType: "application/json; charset=utf-8", headers: responseHeaders },
    );
  }
  return HttpServerResponse.text(rateLimitHtml(retryAfter), {
    status: 429,
    contentType: "text/html; charset=utf-8",
    headers: responseHeaders,
  });
};
