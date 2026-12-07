/**
 * The policy of the outbound host object. It checks one call of the
 * transport wire against its purpose and gives the call with the limits of
 * the purpose. A caller can narrow a limit. A wider limit, a header that the
 * purpose does not need, or a call that the purpose does not use is a
 * refusal.
 */
import { proofUrl } from "@isagentready/monitoring/Ownership";
import { crawlerSourceUrls } from "@isagentready/outcomes/sources";
import {
  RequestBodyNotAllowed,
  RequestBodyTooLarge,
} from "@isagentready/outbound-transport/errors";
import type { WireCall } from "@isagentready/outbound-transport/wire";
import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import {
  type BodyRead,
  isOutboundPurpose,
  type OutboundPurpose,
  PURPOSE_LIMITS,
  type PurposeLimits,
} from "./purposes.ts";

/** The reason of a refusal. It crosses back as the reason of a `TransportError`. */
export type RefusalReason =
  | RequestBodyNotAllowed
  | RequestBodyTooLarge
  | "unknown_purpose"
  | "invalid_call"
  | "invalid_url"
  | "call_not_allowed"
  | "method_not_allowed"
  | "scheme_not_allowed"
  | "header_not_allowed"
  | "limit_exceeded"
  | "rate_limited"
  | "unavailable";

type Request = Extract<WireCall, { readonly _tag: "Request" }>;
type WireOptions = WireCall["options"];

const bodyRank = (value: BodyRead): number => (value === false ? 0 : value === "success" ? 1 : 2);

/** The limits that a caller can only narrow, with the value of the purpose. */
const countLimits = (limits: PurposeLimits) =>
  [
    ["connectTimeoutMillis", limits.connectTimeoutMillis],
    ["receiveTimeoutMillis", limits.receiveTimeoutMillis],
    ["maxBodySize", limits.maxBodySize],
    ["maxRequestBodySize", limits.maxRequestBodySize],
    ["maxRedirects", 0],
    ["maxRetries", 0],
  ] as const;

const sameOrigin = (left: string, right: URL): boolean =>
  URL.canParse(left) && new URL(left).origin === right.origin;

/** True when an option asks for more than the purpose allows. */
const widens = (options: WireOptions, limits: PurposeLimits, url: URL): boolean =>
  Arr.some(
    countLimits(limits),
    ([name, limit]) => options[name] !== undefined && (options[name] ?? 0) > limit,
  ) ||
  options.totalTimeoutMillis === null ||
  (options.totalTimeoutMillis ?? 0) > limits.totalTimeoutMillis ||
  bodyRank(options.readResponseBody ?? false) > bodyRank(limits.readResponseBody) ||
  options.allowHttpsDowngrade === true ||
  (options.sameOrigin !== undefined && !sameOrigin(options.sameOrigin, url));

/** The options of an accepted request: the narrower of the caller value and the limit. */
const effectiveOptions = (
  options: WireOptions,
  limits: PurposeLimits,
  url: string,
): WireOptions => ({
  ...(options.body === undefined ? {} : { body: options.body }),
  headers: options.headers ?? [],
  connectTimeoutMillis: options.connectTimeoutMillis ?? limits.connectTimeoutMillis,
  receiveTimeoutMillis: options.receiveTimeoutMillis ?? limits.receiveTimeoutMillis,
  totalTimeoutMillis: options.totalTimeoutMillis ?? limits.totalTimeoutMillis,
  maxBodySize: options.maxBodySize ?? limits.maxBodySize,
  maxRequestBodySize: options.maxRequestBodySize ?? limits.maxRequestBodySize,
  maxRedirects: 0,
  maxRetries: 0,
  readResponseBody: options.readResponseBody ?? limits.readResponseBody,
  // A redirect to another origin is never followed, also if a purpose allows redirects later.
  sameOrigin: url,
  allowHttpsDowngrade: false,
});

const bodyError = (call: Request, limits: PurposeLimits): RefusalReason | null => {
  const body = call.options.body;
  if (body !== undefined) {
    const bytes = Base64.decode(body);
    if (Result.isFailure(bytes)) {
      return "invalid_call";
    }
    const size = bytes.success.byteLength;
    if (call.method !== "POST" && size > 0) {
      return new RequestBodyNotAllowed();
    }
    const limit = call.options.maxRequestBodySize ?? limits.maxRequestBodySize;
    if (size > limit) {
      return new RequestBodyTooLarge({ limit });
    }
  }
  return null;
};

const checkRequest = (
  call: Request,
  limits: PurposeLimits,
  url: URL,
): Result.Result<WireCall, RefusalReason> => {
  if (call.method !== limits.method) {
    return Result.fail("method_not_allowed");
  }
  const headers = call.options.headers ?? [];
  if (!Arr.every(headers, ([name]) => limits.headers.includes(Str.toLowerCase(name)))) {
    return Result.fail("header_not_allowed");
  }
  if (widens(call.options, limits, url)) {
    return Result.fail("limit_exceeded");
  }
  const error = bodyError(call, limits);
  if (error !== null) {
    return Result.fail(error);
  }
  return Result.succeed({ ...call, options: effectiveOptions(call.options, limits, call.url) });
};

const allowedCrawlerSourceUrls: ReadonlySet<string> = new Set(crawlerSourceUrls);

/** The parsed URL of a call, when its scheme and target match the purpose. */
const checkUrl = (
  call: WireCall,
  limits: PurposeLimits,
  purpose: OutboundPurpose,
): Result.Result<URL, RefusalReason> => {
  if (!URL.canParse(call.url)) {
    return Result.fail("invalid_url");
  }
  const url = new URL(call.url);
  if (!Arr.some(limits.schemes, (scheme) => scheme === url.protocol)) {
    return Result.fail("scheme_not_allowed");
  }
  if (purpose === "ownership_file" && url.href !== proofUrl(url.hostname)) {
    return Result.fail("invalid_url");
  }
  if (purpose === "crawler_sources" && !allowedCrawlerSourceUrls.has(url.href)) {
    return Result.fail("invalid_url");
  }
  return Result.succeed(url);
};

/** Checks one call against its purpose. The success is the call with the limits of the purpose. */
export const checkCall = (
  purpose: unknown,
  call: WireCall,
): Result.Result<WireCall, RefusalReason> => {
  if (!isOutboundPurpose(purpose)) {
    return Result.fail("unknown_purpose");
  }
  const limits = PURPOSE_LIMITS[purpose];
  const allowed =
    (call._tag === "Request" && limits.method !== null) ||
    (call._tag === "ValidateUrl" && limits.validateUrl);
  if (!allowed) {
    return Result.fail("call_not_allowed");
  }
  return Result.flatMap(checkUrl(call, limits, purpose), (url) =>
    call._tag === "Request"
      ? checkRequest(call, limits, url)
      : Result.succeed<WireCall>({ ...call, options: {} }),
  );
};
