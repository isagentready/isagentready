/**
 * 5.7 CORS configuration (10 bonus points): a credential-free CORS probe of
 * the same-origin API endpoint that checkpoint 4.19 verified.
 *
 * The fetcher sends the preflight and the request (`fetchCorsProbe`). This
 * module grades the response headers of the scanned API. Each header value
 * is untrusted: the evidence keeps only the CORS headers of a fixed list.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import type { Surfaces } from "../../checker.ts";
import {
  type CheckerRules,
  isTransient,
  notMeasuredCheckpoint,
  probeFaultOf,
} from "../../checker-rules.ts";
import { type Checkpoint, type CheckpointStatus, reasonCode } from "../../checkpoint.ts";
import { downcase, elixirMapEntries } from "../../elixir.ts";
import { type FetchError, inspectReason } from "../../fetch-errors.ts";
import {
  type CorsMetadata,
  type CorsProbe,
  type CorsProbeOptions,
  Fetcher,
  type FetcherShape,
  type Headers,
  corsHeaderTokens,
} from "../../fetcher.ts";
import { reasonSlug } from "../../helpers.ts";
import { sameOrigin } from "../../origin.ts";
import { emptyRecord, setOwn } from "../../record.ts";
import { headerValue } from "./headers.ts";
import { limitText } from "../../site-values.ts";
import { points } from "./definitions.ts";
import { isValidHttpUrl } from "./urls.ts";

const probeOrigin = "https://isagentready.com";
const comparisonOrigin = "https://cors-probe.invalid";
const probeMethod = "GET";
const probeHeaders: ReadonlyArray<readonly [string, string]> = [
  ["content-type", "application/json"],
];

const probeOptions = (origin: string): CorsProbeOptions => ({
  origin,
  method: probeMethod,
  headers: probeHeaders,
});

const evidenceHeaders = [
  "access-control-allow-origin",
  "access-control-allow-credentials",
  "access-control-allow-methods",
  "access-control-allow-headers",
  "vary",
];

const corsWhy =
  "CORS determines whether browser-based agents can call a verified API endpoint from another origin. It is useful evidence only for an API that intentionally exposes cross-origin access.";

const corsReferences = [
  {
    title: "MDN: Cross-Origin Resource Sharing (CORS)",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS",
  },
];

type ProbeOutcome = Result.Result<CorsProbe, FetchError>;

/**
 * `normalize_header_map/1`: lowercase names. Elixir builds the map in key
 * order, so for two names with the same lowercase form the later key in
 * byte order wins.
 */
const normalizeHeaderMap = (headers: Headers): Headers => {
  const normalized = emptyRecord<string>();
  for (const [key, value] of elixirMapEntries(Rec.toEntries(headers))) {
    setOwn(normalized, downcase(key), value);
  }
  return normalized;
};

const headerTokens = corsHeaderTokens;

const isSuccess = (status: number): boolean =>
  Number.isInteger(status) && status >= 200 && status <= 299;

/** `valid_cors_origin?/2`: the wildcard without credentials, or the exact probe origin. */
const permitsOrigin = (headers: Headers, expected: string): boolean => {
  const origin = headerValue(headers, "access-control-allow-origin");
  const credentials =
    downcase(headerValue(headers, "access-control-allow-credentials") ?? "") === "true";
  return (origin === "*" && !credentials) || origin === expected;
};

const varyCoversOrigin = (headers: Headers): boolean => {
  const vary = headerTokens(headerValue(headers, "vary") ?? "");
  return Arr.contains(vary, "origin") || Arr.contains(vary, "*");
};

const methodPermitted = (value: string): boolean => {
  const allowed = headerTokens(value);
  return Arr.contains(allowed, "*") || Arr.contains(allowed, downcase(probeMethod));
};

const headerPermitted = (value: string, requested: string): boolean => {
  const allowed = headerTokens(value);
  const name = downcase(requested);
  return Arr.contains(allowed, name) || (name !== "authorization" && Arr.contains(allowed, "*"));
};

/** `valid_preflight?/3`. */
const validPreflight = (preflight: CorsMetadata, endpoint: string, origin: string): boolean => {
  if (!isSuccess(preflight.status)) {
    return false;
  }
  const headers = normalizeHeaderMap(preflight.headers);
  return (
    sameOrigin(endpoint, preflight.final_url) &&
    permitsOrigin(headers, origin) &&
    methodPermitted(headerValue(headers, "access-control-allow-methods") ?? "") &&
    Arr.every(probeHeaders, ([requested]) =>
      headerPermitted(headerValue(headers, "access-control-allow-headers") ?? "", requested),
    )
  );
};

type OriginBehavior = "safe" | "static" | "dynamic_without_vary" | "uncertain";

/** A specific allowed origin that is not the probe origin, as `origin_behavior/2` reads it. */
const comparisonBehavior = (allowOrigin: string | undefined): OriginBehavior => {
  if (
    allowOrigin === undefined ||
    allowOrigin === "" ||
    allowOrigin === "*" ||
    allowOrigin === comparisonOrigin
  ) {
    return "dynamic_without_vary";
  }
  return allowOrigin === probeOrigin ? "static" : "uncertain";
};

/** `origin_behavior/2`: what the comparison probe shows about a specific allowed origin. */
const originBehavior = (
  comparison: ProbeOutcome | "not_needed",
  endpoint: string,
): OriginBehavior => {
  if (comparison === "not_needed") {
    return "safe";
  }
  const response = Result.isSuccess(comparison) ? comparison.success.response : null;
  if (
    response === null ||
    !sameOrigin(endpoint, response.final_url) ||
    !isSuccess(response.status)
  ) {
    return "uncertain";
  }
  return comparisonBehavior(
    headerValue(normalizeHeaderMap(response.headers), "access-control-allow-origin"),
  );
};

const headerSubset = (headers: Headers): Headers => {
  const subset = emptyRecord<string>();
  for (const name of evidenceHeaders) {
    const value = headerValue(headers, name);
    if (value !== undefined) {
      setOwn(subset, name, limitText(value, "description"));
    }
  }
  return subset;
};

/** `cors_skip/1`: a skip without score, with the reason as evidence. */
export const corsSkip = (reason: string): Checkpoint => ({
  id: "5.7",
  name: "CORS configuration",
  status: "skip",
  score: 0,
  max_score: 0,
  details: "CORS was not assessed because no verified cross-origin API probe was available.",
  details_bindings: { skip_reason: limitText(reason, "errorText") },
  recommendation: null,
  why: null,
  code_example: null,
  references: null,
  evidence: { skip_reason: limitText(reason, "errorText") },
});

const corsCheckpoint = (
  status: Extract<CheckpointStatus, "pass" | "fail">,
  reason: string | null,
  endpoint: string,
  headers: Headers,
  preflight: CorsMetadata,
  domain: string,
): Checkpoint => ({
  id: "5.7",
  name: "CORS configuration",
  status,
  score: status === "pass" ? points.cors.max : 0,
  max_score: points.cors.max,
  reason_code: reasonCode(status, reasonSlug("cors", reason)),
  observed: { url: limitText(endpoint, "url") },
  details:
    status === "pass"
      ? "The verified API endpoint permits the credential-free cross-origin probe."
      : "The verified API endpoint failed CORS validation: %{reason}.",
  details_bindings: { reason: reason ?? "none" },
  recommendation:
    status === "pass"
      ? null
      : "Return a valid Access-Control-Allow-Origin value for the intended browser clients. Never combine wildcard origin with credentials, include Vary: Origin for dynamic origins, and allow every requested preflight method and header.",
  why: corsWhy,
  code_example: `# Credential-free public API
Access-Control-Allow-Origin: *

# Dynamic allowlisted origin
Access-Control-Allow-Origin: https://${domain}
Vary: Origin`,
  references: corsReferences,
  evidence: {
    endpoint: limitText(endpoint, "url"),
    reason,
    response_headers: headerSubset(headers),
    preflight_headers: headerSubset(normalizeHeaderMap(preflight.headers)),
    preflight_status: preflight.status,
  },
});

/** `grade_cors_probe/6` for a refused preflight: no request was sent. */
const gradeRefusedPreflight = (
  preflight: CorsMetadata,
  endpoint: string,
  domain: string,
  probeTimeout: CheckerRules["probeTimeout"],
): Checkpoint => {
  if (!sameOrigin(endpoint, preflight.final_url)) {
    return corsSkip("invalid_probe_response");
  }
  return isTransient(preflight.status)
    ? notMeasuredCheckpoint({ probeTimeout }, corsSkip("api_response_unavailable"), "unstable")
    : corsCheckpoint(
        "fail",
        "preflight_constraints_not_permitted",
        endpoint,
        {},
        preflight,
        domain,
      );
};

/** The reason of a response that gives no CORS evidence, or `undefined`. */
const unusableResponse = (
  response: CorsMetadata,
  headers: Headers,
  endpoint: string,
): string | undefined => {
  if (!sameOrigin(endpoint, response.final_url)) {
    return "invalid_probe_response";
  }
  if (!isSuccess(response.status)) {
    return "api_response_unavailable";
  }
  const allowOrigin = headerValue(headers, "access-control-allow-origin");
  return allowOrigin === undefined || allowOrigin === ""
    ? "no_cross_origin_api_evidence"
    : undefined;
};

/** The failure reason of a usable response, or `undefined` when CORS passes. */
const corsFailure = (
  headers: Headers,
  preflight: CorsMetadata,
  behavior: OriginBehavior,
  endpoint: string,
): string | undefined => {
  if (!permitsOrigin(headers, probeOrigin)) {
    return "origin_not_permitted";
  }
  // The Elixir checker skips a missing preflight here ("preflight_evidence_unavailable").
  // The fetcher type always carries a preflight, as the Elixir fetcher does.
  if (!validPreflight(preflight, endpoint, probeOrigin)) {
    return "preflight_constraints_not_permitted";
  }
  return behavior === "dynamic_without_vary" ? "missing_vary_origin" : undefined;
};

/** `grade_cors_probe/6`. */
const gradeProbe = (
  outcome: ProbeOutcome,
  comparison: ProbeOutcome | "not_needed",
  endpoint: string,
  domain: string,
  probeTimeout: CheckerRules["probeTimeout"],
): Checkpoint => {
  if (Result.isFailure(outcome)) {
    const skip = corsSkip(`probe_failed:${inspectReason(outcome.failure)}`);
    const fault = probeFaultOf({ ok: false, error: outcome.failure });
    return fault === undefined ? skip : notMeasuredCheckpoint({ probeTimeout }, skip, fault);
  }
  const { response, preflight } = outcome.success;
  if (response === null) {
    return gradeRefusedPreflight(preflight, endpoint, domain, probeTimeout);
  }
  const headers = normalizeHeaderMap(response.headers);
  const unusable = unusableResponse(response, headers, endpoint);
  if (unusable !== undefined) {
    const skip = corsSkip(unusable);
    return unusable === "api_response_unavailable" && isTransient(response.status)
      ? notMeasuredCheckpoint({ probeTimeout }, skip, "unstable")
      : skip;
  }
  const behavior = originBehavior(comparison, endpoint);
  const failure = corsFailure(headers, preflight, behavior, endpoint);
  if (failure !== undefined) {
    return corsCheckpoint("fail", failure, endpoint, headers, preflight, domain);
  }
  return behavior === "uncertain"
    ? corsSkip("origin_behavior_unavailable")
    : corsCheckpoint("pass", null, endpoint, headers, preflight, domain);
};

/** `cors_comparison_probe/3`: a second probe when a specific origin comes back without `Vary: Origin`. */
const comparisonProbe = (
  fetcher: FetcherShape,
  outcome: ProbeOutcome,
  endpoint: string,
): Effect.Effect<ProbeOutcome | "not_needed"> => {
  if (Result.isFailure(outcome) || outcome.success.response === null) {
    return Effect.succeed("not_needed");
  }
  const headers = normalizeHeaderMap(outcome.success.response.headers);
  if (
    headerValue(headers, "access-control-allow-origin") !== probeOrigin ||
    varyCoversOrigin(headers)
  ) {
    return Effect.succeed("not_needed");
  }
  return Effect.result(fetcher.fetchCorsProbe(endpoint, probeOptions(comparisonOrigin)));
};

const includesApi = (surfaces: Surfaces): boolean =>
  Arr.isArray(surfaces) && Arr.some(surfaces, (surface) => surface === "api");

/** 5.7 CORS configuration. `pageUrl` is the final URL of the page. */
export const checkCors = (
  pageUrl: string,
  domain: string,
  surfaces: Surfaces,
  apiEndpoint: string | null,
  probeTimeout: CheckerRules["probeTimeout"] = "fail",
): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.gen(function* () {
    if (!includesApi(surfaces)) {
      return corsSkip("no_api_surface_detected");
    }
    if (apiEndpoint === null || !isValidHttpUrl(apiEndpoint)) {
      return corsSkip("no_verified_api_endpoint");
    }
    if (!sameOrigin(pageUrl, apiEndpoint)) {
      return corsSkip("untrusted_api_endpoint");
    }
    const fetcher = yield* Fetcher;
    if (!fetcher.supports("fetchCorsProbe")) {
      return corsSkip("unsupported_fetcher_operation");
    }
    const outcome = yield* Effect.result(
      fetcher.fetchCorsProbe(apiEndpoint, probeOptions(probeOrigin)),
    );
    const comparison = yield* comparisonProbe(fetcher, outcome, apiEndpoint);
    return gradeProbe(outcome, comparison, apiEndpoint, domain, probeTimeout);
  });
