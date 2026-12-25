/**
 * Port of `AgentProtocols.ApiHygiene`: runtime API hygiene checkpoints that
 * complement the OpenAPI document checks.
 *
 * - 4.22 API error responses: an unknown path under the documented API base
 *   must answer with a structured JSON (problem details) error, never HTML.
 * - 4.23 API rate-limit headers: live API responses should carry RateLimit
 *   headers so agents can pace themselves.
 * - 4.24 Developer docs discoverability: a site with an API surface should
 *   link its developer documentation from the home page.
 *
 * The only probe is one credential-free GET to a random missing path on the
 * same origin. The module never writes.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { Bindings, Checkpoint, CheckpointStatus } from "../../checkpoint.ts";
import { reasonCode as reasonCodeOf } from "../../checkpoint.ts";
import type { CheckerRules } from "../../checker-rules.ts";
import { downcase, elixirMapEntries, trim } from "../../elixir.ts";
import { inspectReason } from "../../fetch-errors.ts";
import { Fetcher, type Headers, type JsonResponse } from "../../fetcher.ts";
import { reasonSlug } from "../../helpers.ts";
import { find, getAttribute, text } from "../../html/query.ts";
import type { HtmlDocument } from "../../html-analyzer.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { invalidValue, type LinkValue, linksFromHeaders } from "../../link-header.ts";
import { randomToken } from "../../nondeterminism.ts";
import { sameOrigin, sameSite } from "../../origin.ts";
import { asciiSpace, endAnchor } from "../../regex.ts";
import { type BareItem, type ListItem, parseList } from "../../structured-fields.ts";
import { mergeUri, parseUri, strictUri, type Uri, uriToString } from "../../uri.ts";
import { retryAfterValid } from "../discovery/http-status.ts";
import { field, isNil, isStatusIn, mergeUrlStrings } from "./extended-support.ts";
import type { ApiHygieneModule, JsonObject, Probe } from "./module.ts";
import {
  isValidHttpUrl,
  legacyRateLimitHeaderKeys,
  rateLimitHeaderSubset,
  skipCheckpoint,
} from "./support.ts";
import { limitText } from "../../site-values.ts";
import { trimTrailingSlashes } from "../../text.ts";

const errorId = "4.22";
const errorName = "API error responses";
const rateId = "4.23";
const rateName = "API rate-limit headers";
const docsId = "4.24";
const docsName = "Developer docs discoverability";

/** The maximum points of 4.22, 4.23 and 4.24. The grade tables give the points of each outcome. */
const errorMaxScore = 10;
const rateMaxScore = 5;
const docsMaxScore = 5;

const errorFields: ReadonlyArray<string> = [
  "title",
  "detail",
  "error",
  "errors",
  "message",
  "code",
  "type",
  "status",
];

// Both patterns run on one URL path or one link text. No nested repetition: linear.
const docsPath = new RegExp(
  `^(?:/[a-z]{2}(?:-[a-z]{2})?)?/(docs|developers?|dev|api-docs|api/docs|api/reference|documentation|reference|api-reference)(?:/|\\?|#|${endAnchor})`,
  "i",
);
const docsText = new RegExp(
  `\\b(api|developer)${asciiSpace}+(docs?|documentation|reference)\\b`,
  "i",
);
const docsHostLabels: ReadonlyArray<string> = [
  "api",
  "developer",
  "developers",
  "docs",
  "documentation",
];
// A host with one of these labels on the scanned site is a docs host, so any
// link to it is a docs link. An api host can serve the API itself, so it
// still needs a clear docs path or link text.
const docsPageHostLabels: ReadonlyArray<string> = [
  "developer",
  "developers",
  "docs",
  "documentation",
];
const maxRateObservations = 8;
const maxPolicyIdentifierLength = 128;

/** `skip/3`: a conditional skip with the reason as binding and evidence. */
const skip = (id: string, name: string, reason: string): Checkpoint => ({
  ...skipCheckpoint(id, name, 0),
  details_bindings: { skip_reason: reason },
  evidence: { skip_reason: reason },
});

// ── 4.22 ─────────────────────────────────────────────────────────────────

const errorWhy =
  "Agents call APIs programmatically and cannot recover from an HTML error page. A JSON problem-details body with a machine-readable code and a human-readable message lets them branch on failures instead of guessing.";

const errorReferences = [
  {
    title: "RFC 9457: Problem Details for HTTP APIs",
    url: "https://www.rfc-editor.org/rfc/rfc9457",
  },
];

/** The defect of an OpenAPI `paths` value that is not a map. `Map.keys/1` raises in Elixir. */
export class ApiPathsNotAMap extends Schema.TaggedError<ApiPathsNotAMap>()(
  "@isagentready/scanner/ApiPathsNotAMap",
  {},
) {}

const isParameter = (segment: string | undefined): boolean =>
  segment !== undefined && Str.startsWith(segment, "{");

/** `common_prefix/1`: the leading segments that every list shares. */
const commonPrefix = (lists: ReadonlyArray<ReadonlyArray<string>>): ReadonlyArray<string> => {
  const [first, ...rest] = lists;
  const prefix: Array<string> = [];
  for (const [index, segment] of (first ?? []).entries()) {
    if (!Arr.every(rest, (list) => list[index] === segment)) {
      break;
    }
    prefix.push(segment);
  }
  return prefix;
};

// The last segment of a web file, such as `llms.txt` or `search.json`.
const webFile =
  /^[^{}]*\.(?:atom|css|csv|gif|html?|ico|jpe?g|js|json|md|pdf|png|rss|svg|txt|webmanifest|webp|xml|ya?ml)$/i;

/**
 * The directories of the API paths. A file counts with its directory. On a
 * server at the root of the site, the root and `/.well-known` hold the files
 * of a website, not of an API.
 */
const apiDirectories = (
  paths: ReadonlyArray<ReadonlyArray<string>>,
  serverPath: string,
): ReadonlyArray<ReadonlyArray<string>> => {
  const directories = Arr.map(paths, (segments) =>
    webFile.test(segments.at(-1) ?? "") ? segments.slice(0, -1) : segments,
  );
  return serverPath === ""
    ? Arr.filter(directories, (segments) => segments.length > 0 && segments[0] !== ".well-known")
    : directories;
};

/**
 * The segments of each documented path. `undefined` stands for the raise of
 * `Map.keys/1` on a `paths` value that is not a map.
 */
const documentedPaths = (spec: JsonObject): ReadonlyArray<ReadonlyArray<string>> | undefined => {
  const paths = Rec.has<string, JsonValue>(spec, "paths") ? field(spec, "paths") : {};
  // A map of up to 32 keys iterates in key order: the `nil` key first, then the strings.
  return isJsonObject(paths)
    ? Arr.map(elixirMapEntries(Rec.toEntries(paths)), ([path]) =>
        Arr.filter(Str.split(path, "/"), (segment) => segment !== ""),
      )
    : undefined;
};

/**
 * `common_path_prefix/1`: the longest common directory prefix of the
 * largest group of documented paths that share a first segment, shortened
 * until no route has a path parameter right after it.
 */
const commonPathPrefix = (segmentLists: ReadonlyArray<ReadonlyArray<string>>): string => {
  const groups = new Map<string | undefined, Array<ReadonlyArray<string>>>();
  for (const segments of segmentLists) {
    const key = segments[0];
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [segments]);
    } else {
      group.push(segments);
    }
  }
  const ordered = [
    ...(groups.has(undefined) ? [groups.get(undefined) ?? []] : []),
    ...Arr.map(
      elixirMapEntries(
        Arr.filter(
          [...groups.entries()],
          (entry): entry is [string, Array<ReadonlyArray<string>>] => entry[0] !== undefined,
        ),
      ),
      ([, group]) => group,
    ),
  ];
  // `Enum.max_by/3` keeps the first of equal groups.
  const none: ReadonlyArray<ReadonlyArray<string>> = [];
  const largest = Arr.reduce(ordered, none, (best, group) =>
    group.length > best.length ? group : best,
  );
  let prefix = commonPrefix(
    Arr.map(largest, (segments) => Arr.takeWhile(segments, (segment) => !isParameter(segment))),
  );
  while (
    prefix.length > 0 &&
    Arr.some(largest, (segments) => isParameter(segments[prefix.length]))
  ) {
    prefix = prefix.slice(0, -1);
  }
  return Arr.join(
    Arr.map(prefix, (segment) => `/${segment}`),
    "",
  );
};

type ApiBase =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly reason: "cross_origin_api_server" | "invalid_server_url" }
  | { readonly ok: false; readonly reason: "paths_not_a_map" | "no_api_path" };

/** `api_base/2`: the same-origin server URL with the common path prefix. */
export const apiBase = (
  baseUrl: string,
  spec: JsonObject,
  probeBase: CheckerRules["errorProbeBase"] = "any_path",
): ApiBase => {
  const servers = field(spec, "servers");
  const firstUrl = isJsonArray(servers) ? field(servers[0], "url") : undefined;
  const server = typeof firstUrl === "string" ? firstUrl : "";
  const base = strictUri(baseUrl);
  const serverUri = strictUri(trim(server));
  const resolved =
    base === undefined || serverUri === undefined ? undefined : mergeUri(base, serverUri);
  const resolvedUrl = resolved === undefined ? undefined : uriToString(resolved);
  if (resolved === undefined || resolvedUrl === undefined) {
    return { ok: false, reason: "invalid_server_url" };
  }
  if (!sameOrigin(baseUrl, resolvedUrl)) {
    return { ok: false, reason: "cross_origin_api_server" };
  }
  const documented = documentedPaths(spec);
  if (documented === undefined) {
    return { ok: false, reason: "paths_not_a_map" };
  }
  const serverPath = trimTrailingSlashes(resolved.path ?? "");
  const paths = probeBase === "api_paths" ? apiDirectories(documented, serverPath) : documented;
  if (probeBase === "api_paths" && serverPath === "" && paths.length === 0) {
    return { ok: false, reason: "no_api_path" };
  }
  const prefix = commonPathPrefix(paths);
  const path = `${serverPath}${prefix}`;
  const url = uriToString({ ...resolved, path, query: undefined, fragment: undefined });
  return url === undefined ? { ok: false, reason: "invalid_server_url" } : { ok: true, url };
};

const errorCheckpoint = (
  status: CheckpointStatus,
  score: number,
  url: string,
  httpStatus: number | null,
  reason: string | null,
  headers: Headers | null,
): Checkpoint =>
  errorCheckpointAt(status, score, limitText(url, "url"), httpStatus, reason, headers);

/** The 4.22 checkpoint. The URL holds the API base of the site, so it is bounded. */
const errorCheckpointAt = (
  status: CheckpointStatus,
  score: number,
  url: string,
  httpStatus: number | null,
  reason: string | null,
  headers: Headers | null,
): Checkpoint => ({
  id: errorId,
  name: errorName,
  status,
  score,
  max_score: errorMaxScore,
  reason_code: reasonCodeOf(status, reasonSlug("api_error", reason)),
  observed: { url, http_status: httpStatus },
  details:
    status === "pass"
      ? "GET %{url} returned HTTP %{http_status} with a structured JSON error body."
      : "GET %{url} returned HTTP %{http_status}; reason: %{reason}.",
  details_bindings: {
    url,
    http_status: httpStatus === null ? "none" : String(httpStatus),
    reason: reason ?? "none",
  },
  recommendation:
    status === "pass"
      ? null
      : "Return structured JSON error responses for every API path, including unknown ones: HTTP 404 with an application/problem+json (RFC 9457) or application/json body carrying type, title, status and detail. Agents cannot parse HTML error pages.",
  why: errorWhy,
  code_example:
    '{"type": "https://example.com/problems/not-found", "title": "Not found", "status": 404, "detail": "No such resource", "instance": "/api/v1/missing"}',
  references: errorReferences,
  evidence: {
    url,
    response_status: httpStatus,
    reason,
    response_headers: headers === null ? null : rateLimitHeaderSubset(headers),
  },
});

/** The 4.22 grades: status, score and reason. */
const errorGrades = {
  crossOrigin: ["fail", 0, "cross_origin_redirect"],
  structured: ["pass", errorMaxScore, null],
  unstructured: ["partial", 5, "json_without_error_fields_or_wrong_status"],
  soft404: ["fail", 0, "soft_404_in_api"],
  nonJson: ["fail", 0, "non_json_error"],
} as const satisfies Readonly<Record<string, readonly [CheckpointStatus, number, string | null]>>;

const isStructuredError = (body: JsonValue): boolean =>
  isJsonObject(body) && Arr.some(errorFields, (key) => Rec.has<string, JsonValue>(body, key));

/** The grade of a same-origin answer to the missing path. */
const answerGrade = (
  status: number,
  json: boolean,
  body: JsonValue,
): (typeof errorGrades)[keyof typeof errorGrades] => {
  if ((status === 404 || status === 410) && json && isStructuredError(body)) {
    return errorGrades.structured;
  }
  if (isStatusIn(status, 400, 499) && json) {
    return errorGrades.unstructured;
  }
  return isStatusIn(status, 200, 299) ? errorGrades.soft404 : errorGrades.nonJson;
};

/** `grade_error_response/3`: the 4.22 grade of the answer to the missing path. */
const errorGrade = (
  baseUrl: string,
  response: JsonResponse,
): (typeof errorGrades)[keyof typeof errorGrades] =>
  sameOrigin(baseUrl, response.final_url)
    ? answerGrade(
        response.status,
        Str.includes(downcase(response.headers["content-type"] ?? ""), "json"),
        response.body,
      )
    : errorGrades.crossOrigin;

const gradeErrorResponse = (
  baseUrl: string,
  url: string,
  response: JsonResponse,
  texts: CheckerRules["evidenceTexts"],
): Checkpoint => {
  const [status, score, reason] = errorGrade(baseUrl, response);
  const checkpoint = errorCheckpoint(status, score, url, response.status, reason, response.headers);
  return texts === "plain" && reason === "non_json_error"
    ? {
        ...checkpoint,
        details:
          "GET %{url} returned HTTP %{http_status}. The scanner expects a 4xx response with a JSON content type.",
      }
    : checkpoint;
};

/** `ApiHygiene.error_responses/3`: 4.22 from the OpenAPI document of 4.5. */
export const errorResponses = (
  baseUrl: string,
  openapi: JsonObject | null,
  texts: CheckerRules["evidenceTexts"] = "elixir",
  probeBase: CheckerRules["errorProbeBase"] = "any_path",
): Probe<Checkpoint> =>
  Effect.gen(function* () {
    if (openapi === null) {
      return skip(errorId, errorName, "openapi_not_discovered");
    }
    const target = apiBase(baseUrl, openapi, probeBase);
    if (!target.ok) {
      return target.reason === "paths_not_a_map" && probeBase === "any_path"
        ? yield* Effect.die(new ApiPathsNotAMap({}))
        : skip(errorId, errorName, target.reason);
    }
    const fetcher = yield* Fetcher;
    if (!fetcher.supports("fetchJsonResponse")) {
      return skip(errorId, errorName, "unsupported_fetcher_operation");
    }
    const token = Str.replace(
      yield* randomToken("api_hygiene.missing_path", 9),
      /[^a-zA-Z0-9_-]/g,
      "",
    );
    const url = `${target.url}/isagentready-missing-${token}`;
    const result = yield* Effect.result(fetcher.fetchJsonResponse(url));
    if (Result.isSuccess(result)) {
      return gradeErrorResponse(baseUrl, url, result.success, texts);
    }
    // The fetcher drops headers on a non-JSON body, so no response is recorded.
    if (result.failure._tag === "@isagentready/scanner/InvalidJson") {
      const checkpoint = errorCheckpoint("fail", 0, url, null, "non_json_error", null);
      // The status is not known here, so the plain text does not name one.
      return texts === "plain"
        ? {
            ...checkpoint,
            details: "The scanner could not read the response to GET %{url} as JSON.",
          }
        : checkpoint;
    }
    return {
      ...skip(errorId, errorName, `request_failed:${inspectReason(result.failure)}`),
      evidence: { url: limitText(url, "url") },
    };
  });

// ── 4.23 ─────────────────────────────────────────────────────────────────

const rateWhy =
  "Rate-limit headers let agents pace themselves before they hit a 429, and document the quota alongside the API instead of in prose only.";

const rateReferences = [
  {
    title: "Active Internet-Draft: RateLimit header fields for HTTP",
    url: "https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/",
  },
  {
    title: "RFC 9651: Structured Field Values for HTTP",
    url: "https://www.rfc-editor.org/rfc/rfc9651",
  },
  {
    title: "RFC 6585 section 4: 429 Too Many Requests",
    url: "https://www.rfc-editor.org/rfc/rfc6585#section-4",
  },
];

/** One live response: its rate-limit headers and its HTTP status. */
interface Observation {
  readonly headers: JsonObject;
  readonly status: JsonValue;
}

type Kind = "retry_after" | "standard" | "legacy" | "mixed" | "invalid";

const integerPattern = /^-?[0-9]+$/;

/** `Integer.parse(value)` with nothing left over. */
const integerOf = (item: BareItem | undefined): number | undefined =>
  item?.kind === "number" && integerPattern.test(item.value)
    ? Number.parseInt(item.value, 10)
    : undefined;

const isNonNegativeInteger = (item: BareItem | undefined): boolean => (integerOf(item) ?? -1) >= 0;

const isPositiveInteger = (item: BareItem | undefined): boolean => (integerOf(item) ?? 0) > 0;

const isStringItem = (item: BareItem | undefined): boolean => item?.kind === "string";

const isBinaryItem = (item: BareItem | undefined): boolean => item?.kind === "binary";

interface FieldRules {
  readonly required: string;
  readonly optional: Readonly<Record<string, (item: BareItem | undefined) => boolean>>;
}

const fieldRules: Readonly<Record<"ratelimit" | "ratelimit-policy", FieldRules>> = {
  ratelimit: {
    required: "r",
    optional: { t: isNonNegativeInteger, pk: isBinaryItem },
  },
  "ratelimit-policy": {
    required: "q",
    optional: { w: isPositiveInteger, qu: isStringItem, pk: isBinaryItem },
  },
};

const parameter = (member: ListItem, key: string): BareItem | undefined =>
  Rec.has(member.params, key) ? member.params[key] : undefined;

/** `parse_valid_structured_list/4`: the list members when every member is a valid policy. */
const validStructuredList = (
  key: "ratelimit" | "ratelimit-policy",
  value: JsonValue | undefined,
): ReadonlyArray<ListItem> | undefined => {
  const rules = fieldRules[key];
  const items = typeof value === "string" ? parseList(value) : undefined;
  return items !== undefined &&
    Arr.every(
      items,
      (member) =>
        member.item.kind === "string" &&
        trim(member.item.value) !== "" &&
        isNonNegativeInteger(parameter(member, rules.required)) &&
        Arr.every(
          Rec.toEntries(rules.optional),
          ([name, validator]) =>
            !Rec.has(member.params, name) || validator(parameter(member, name)),
        ),
    )
    ? items
    : undefined;
};

const currentKeys = ["ratelimit", "ratelimit-policy"] as const;

const sortedUnique = (values: ReadonlyArray<string>): ReadonlyArray<string> =>
  Arr.sort(Arr.dedupe(values), (left: string, right: string) =>
    left < right ? -1 : left > right ? 1 : 0,
  );

const currentEvidence = (
  observed: ReadonlyArray<Observation>,
): { readonly valid: ReadonlyArray<string>; readonly invalid: ReadonlyArray<string> } => {
  const valid: Array<string> = [];
  const invalid: Array<string> = [];
  for (const observation of observed) {
    for (const key of currentKeys) {
      if (Rec.has<string, JsonValue>(observation.headers, key)) {
        (validStructuredList(key, field(observation.headers, key)) === undefined
          ? invalid
          : valid
        ).push(key);
      }
    }
  }
  return { valid: sortedUnique(valid), invalid: sortedUnique(invalid) };
};

const isLegacyNumber = (value: JsonValue | undefined): boolean =>
  typeof value === "string" && /^[0-9]+$/.test(trim(value));

const legacyNumericKeys = Arr.filter(legacyRateLimitHeaderKeys, (key) => key !== "retry-after");

const isUsefulRetryAfter = (observation: Observation): boolean =>
  observation.status === 429 && retryAfterValid(field(observation.headers, "retry-after"));

const legacyEvidence = (observed: ReadonlyArray<Observation>): ReadonlyArray<string> =>
  sortedUnique(
    Arr.flatMap(observed, (observation) => [
      ...Arr.filter(
        legacyNumericKeys,
        (key) =>
          Rec.has<string, JsonValue>(observation.headers, key) &&
          isLegacyNumber(field(observation.headers, key)),
      ),
      ...(isUsefulRetryAfter(observation) ? ["retry-after"] : []),
    ]),
  );

/** `rate_limit_policy_fact/1`: parsed facts without partition keys or extension values. */
const policyFact = (member: ListItem): JsonObject => {
  const facts: Record<string, JsonValue> = {
    policy:
      member.item.kind === "string"
        ? Str.slice(member.item.value, 0, maxPolicyIdentifierLength)
        : "",
    partitioned: Rec.has(member.params, "pk"),
  };
  for (const [factKey, name] of [
    ["quota", "q"],
    ["window_seconds", "w"],
    ["remaining", "r"],
    ["reset_seconds", "t"],
  ] as const) {
    const value = integerOf(parameter(member, name));
    if (value !== undefined) {
      facts[factKey] = value;
    }
  }
  return facts;
};

const rateLimitFacts = (observation: Observation): ReadonlyArray<JsonObject> => {
  const current = Arr.flatMap(currentKeys, (key): ReadonlyArray<JsonObject> => {
    if (!Rec.has<string, JsonValue>(observation.headers, key)) {
      return [];
    }
    const items = validStructuredList(key, field(observation.headers, key));
    return [
      items === undefined
        ? { header: key, valid: false }
        : { header: key, valid: true, policies: Arr.map(items, policyFact) },
    ];
  });
  const legacy = Arr.filterMap(legacyRateLimitHeaderKeys, (key) => {
    const present =
      key === "retry-after"
        ? isUsefulRetryAfter(observation)
        : isLegacyNumber(field(observation.headers, key));
    return present ? Result.succeed({ header: key, valid: true }) : Result.failVoid;
  });
  const headerOf = (fact: JsonObject): string => {
    const header = field(fact, "header");
    return typeof header === "string" ? header : "";
  };
  return Arr.sort([...current, ...legacy], (left: JsonObject, right: JsonObject) =>
    headerOf(left) < headerOf(right) ? -1 : headerOf(left) > headerOf(right) ? 1 : 0,
  );
};

const rateLimitObservations = (observed: ReadonlyArray<Observation>): ReadonlyArray<JsonObject> =>
  Arr.filter(
    Arr.map(observed, (observation) => ({
      response_status: observation.status,
      fields: [...rateLimitFacts(observation)],
    })),
    (observation) => observation.fields.length > 0,
  ).slice(0, maxRateObservations);

const rateDetails: Readonly<Record<Kind, string>> = {
  retry_after: "An observed HTTP 429 response has no standards-valid Retry-After header.",
  standard: "Live API responses carry RateLimit headers (%{found}).",
  legacy: "Live API responses carry only legacy rate-limit evidence (%{found}).",
  mixed: "Live API responses contain valid and malformed RateLimit fields (%{found}).",
  invalid: "Observed RateLimit fields are malformed and cannot guide an agent.",
};

/** The points of each 4.23 outcome. */
const ratePoints: Readonly<Record<Kind, number>> = {
  retry_after: 0,
  standard: rateMaxScore,
  legacy: 3,
  mixed: 3,
  invalid: 0,
};

const rateReasonCodes: Readonly<Record<Kind, string>> = {
  mixed: "rate_limit_headers_mixed",
  retry_after: "rate_limit_retry_after_missing_or_invalid",
  legacy: "rate_limit_headers_legacy_only",
  standard: "rate_limit_headers_invalid",
  invalid: "rate_limit_headers_invalid",
};

const rateCheckpoint = (
  status: CheckpointStatus,
  score: number,
  kind: Kind,
  found: ReadonlyArray<string>,
  invalid: ReadonlyArray<string>,
  observed: ReadonlyArray<Observation>,
): Checkpoint => ({
  id: rateId,
  name: rateName,
  status,
  score,
  max_score: rateMaxScore,
  reason_code: reasonCodeOf(status, rateReasonCodes[kind]),
  observed: { headers: [...found], invalid_headers: [...invalid] },
  details: rateDetails[kind],
  details_bindings: { found: Arr.join(found, ", ") },
  recommendation:
    status === "pass"
      ? null
      : "Return standards-valid RateLimit-Policy and RateLimit fields on responses where quota guidance is useful, such as near exhaustion. Use Retry-After on 429 responses and optionally retain legacy fields for older clients.",
  why: rateWhy,
  code_example:
    'RateLimit-Policy: "hourly";q=100;w=3600\nRateLimit: "hourly";r=42;t=1800\nRateLimit-Limit: 100\nRateLimit-Remaining: 42\nRateLimit-Reset: 1800',
  references: rateReferences,
  evidence: {
    headers: [...found],
    invalid_headers: [...invalid],
    observations: [...rateLimitObservations(observed)],
  },
});

const bindingValue = (bindings: Bindings | null | undefined, key: string): JsonValue | undefined =>
  bindings === null || bindings === undefined || !Rec.has(bindings, key)
    ? undefined
    : bindings[key];

/** `ApiHygiene.rate_limit_headers/1`: 4.23 from the live probes of 4.19 and 4.22. */
export const rateLimitHeaders = (probes: ReadonlyArray<Checkpoint>): Checkpoint => {
  const observed = Arr.filterMap(probes, (probe) => {
    const evidence = probe.evidence ?? undefined;
    const headers = evidence === undefined ? undefined : field(evidence, "response_headers");
    if (!isJsonObject(headers)) {
      return Result.failVoid;
    }
    const status = evidence === undefined ? undefined : field(evidence, "response_status");
    const fallback = bindingValue(probe.details_bindings, "response_status");
    return Result.succeed({
      headers,
      status: isNil(status) || status === false ? (fallback ?? null) : status,
    });
  });
  const current = currentEvidence(observed);
  const legacy = legacyEvidence(observed);

  if (observed.length === 0) {
    return skip(rateId, rateName, "no_live_api_response");
  }
  if (
    Arr.some(
      observed,
      (observation) =>
        observation.status === 429 && !retryAfterValid(field(observation.headers, "retry-after")),
    )
  ) {
    return rateCheckpoint(
      "fail",
      ratePoints.retry_after,
      "retry_after",
      current.valid,
      ["retry-after", ...current.invalid],
      observed,
    );
  }
  if (current.valid.length > 0) {
    return current.invalid.length === 0
      ? rateCheckpoint("pass", ratePoints.standard, "standard", current.valid, [], observed)
      : rateCheckpoint(
          "partial",
          ratePoints.mixed,
          "mixed",
          current.valid,
          current.invalid,
          observed,
        );
  }
  if (legacy.length > 0) {
    return rateCheckpoint(
      "partial",
      ratePoints.legacy,
      "legacy",
      legacy,
      current.invalid,
      observed,
    );
  }
  return current.invalid.length > 0
    ? rateCheckpoint("fail", ratePoints.invalid, "invalid", [], current.invalid, observed)
    : skip(rateId, rateName, "optional_headers_not_observed");
};

// ── 4.24 ─────────────────────────────────────────────────────────────────

const docsWhy =
  "Agents and developers look for /docs, /developers or /api links on the home page to find how to integrate. An API that is only discoverable through well-known files is easy to miss.";

interface DocsEvidence {
  readonly link: string;
  readonly source: "html-link" | "service-doc";
}

const firstLabel = (host: string | undefined): string => Str.split(host ?? "", ".")[0] ?? "";

/**
 * The part of `clear_docs_link?/3` that the target decides: `true` for a docs
 * host of the site or a clear docs path on the origin or a docs host, `false`
 * for a link off the origin and off a docs host, `undefined` when the link
 * text decides.
 */
const docsTargetDecision = (base: Uri, target: Uri): boolean | undefined => {
  const baseUrl = uriToString(base) ?? "";
  const targetUrl = uriToString(target) ?? "";
  const label = firstLabel(target.host);
  if (Arr.contains(docsPageHostLabels, label) && sameSite(baseUrl, targetUrl)) {
    return true;
  }
  if (!sameOrigin(baseUrl, targetUrl) && !Arr.contains(docsHostLabels, label)) {
    return false;
  }
  return docsPath.test(target.path ?? "/") ? true : undefined;
};

/** The URL of one `href` and the decision of its target, when the URL is a valid HTTP URL. */
interface DocsTarget {
  readonly url: string;
  readonly decision: boolean | undefined;
}

const docsTarget = (base: Uri, href: string): DocsTarget | undefined => {
  const target = mergeUri(base, parseUri(href));
  const url = target === undefined ? undefined : uriToString(target);
  return target !== undefined && url !== undefined && isValidHttpUrl(url)
    ? { url, decision: docsTargetDecision(base, target) }
    : undefined;
};

/**
 * `docs_link/3`: the first clear docs link of the home page that `accept`
 * takes. Many anchors of a page share one `href`, so the target of each
 * `href` is decided one time. The link text counts only when the target
 * does not decide.
 */
const docsLink = (
  doc: HtmlDocument,
  baseUrl: string,
  accept: (url: string) => boolean = () => true,
): DocsEvidence | undefined => {
  const base = parseUri(baseUrl);
  const targets = new Map<string, DocsTarget | undefined>();
  for (const anchor of find(doc, "a[href]")) {
    const href = getAttribute(anchor, "href") ?? "";
    const known = targets.has(href) ? targets.get(href) : docsTarget(base, href);
    targets.set(href, known);
    if (
      known !== undefined &&
      (known.decision ?? docsText.test(trim(text(anchor)))) &&
      accept(known.url)
    ) {
      return { link: known.url, source: "html-link" };
    }
  }
  return undefined;
};

const canonicalContext = (uri: Uri): string =>
  Arr.join(
    [
      downcase(uri.scheme ?? ""),
      downcase(uri.host ?? ""),
      String(uri.port ?? "nil"),
      uri.path ?? "/",
      uri.query ?? "\u0000nil",
      uri.fragment ?? "\u0000nil",
    ],
    "\u0001",
  );

/** The anchor of a Link, resolved against the page, as a valid HTTP URL. */
const resolvedAnchor = (base: Uri, anchor: string): Uri | undefined => {
  const reference = strictUri(anchor);
  const resolved = reference === undefined ? undefined : mergeUri(base, reference);
  const resolvedUrl = resolved === undefined ? undefined : uriToString(resolved);
  return resolvedUrl !== undefined && isValidHttpUrl(resolvedUrl) ? resolved : undefined;
};

/** `valid_link_context?/2`: a missing anchor, or an anchor that resolves to the page itself. */
const isValidLinkContext = (anchor: LinkValue | undefined, baseUrl: string): boolean => {
  if (anchor === undefined) {
    return true;
  }
  const base = strictUri(baseUrl);
  if (anchor === invalidValue || typeof anchor !== "string" || base === undefined) {
    return false;
  }
  const resolved = resolvedAnchor(base, anchor);
  return resolved !== undefined && canonicalContext(base) === canonicalContext(resolved);
};

/** `service_doc_link/2`: the first valid `service-doc` Link of the page context. */
const serviceDocLink = (headers: Headers, baseUrl: string): DocsEvidence | undefined => {
  for (const link of linksFromHeaders(headers)) {
    if (Arr.contains(link.rels, "service-doc") && isValidLinkContext(link.anchor, baseUrl)) {
      const resolved = mergeUrlStrings(baseUrl, link.target);
      if (resolved !== undefined && isValidHttpUrl(resolved)) {
        return { link: resolved, source: "service-doc" };
      }
    }
  }
  return undefined;
};

/**
 * `ApiHygiene.docs_discoverability/5`: 4.24. It skips when no API surface
 * (OpenAPI, MCP or A2A) was detected, so content sites are not penalized.
 */
export const docsDiscoverability = (
  doc: HtmlDocument | undefined,
  headers: Headers,
  pageUrl: string,
  apiSurface: boolean,
  pageAvailable: boolean,
): Checkpoint => {
  if (!apiSurface) {
    return skip(docsId, docsName, "no_api_surface_detected");
  }
  if (!pageAvailable) {
    return skip(docsId, docsName, "page_response_unavailable");
  }
  const evidence =
    serviceDocLink(headers, pageUrl) ?? (doc === undefined ? undefined : docsLink(doc, pageUrl));
  // The link and the page URL come from the site, so both are bounded.
  const link = evidence === undefined ? null : limitText(evidence.link, "url");
  return {
    id: docsId,
    name: docsName,
    status: link === null ? "fail" : "pass",
    score: link === null ? 0 : docsMaxScore,
    max_score: docsMaxScore,
    reason_code: link === null ? "developer_docs_link_missing" : null,
    observed: { page_url: limitText(pageUrl, "url") },
    details:
      link === null
        ? "The home page does not link to developer documentation (/docs, /developers or /api)."
        : "Developer documentation is linked from the home page (%{link}).",
    details_bindings: { link: link ?? "none" },
    recommendation:
      link === null
        ? "Publish developer documentation at a conventional path (/developers or /docs) covering authentication, endpoints, rate limits and example requests, and link it from the home page navigation or footer."
        : null,
    why: docsWhy,
    code_example: null,
    references: [
      {
        title: "RFC 8288 service-doc link relation",
        url: "https://www.iana.org/assignments/link-relations/link-relations.xhtml",
      },
    ],
    evidence: { link, source: evidence?.source ?? null },
  };
};

/**
 * `ApiHygiene.docs_link_url/3`: the developer docs page URL for 4.30, or
 * `null`. It prefers the HTML docs link, because a `service-doc` Link often
 * points at a machine contract. Only docs on the site of the page count.
 */
export const docsLinkUrl = (
  doc: HtmlDocument | undefined,
  headers: Headers,
  pageUrl: string,
): string | null => {
  const onSite = (url: string): boolean => sameSite(pageUrl, url);
  const htmlLink = doc === undefined ? undefined : docsLink(doc, pageUrl, onSite);
  if (htmlLink !== undefined) {
    return htmlLink.link;
  }
  const serviceDoc = serviceDocLink(headers, pageUrl);
  return serviceDoc !== undefined && onSite(serviceDoc.link) ? serviceDoc.link : null;
};

/** The API hygiene module of the composition. */
export const apiHygiene: ApiHygieneModule = {
  errorResponses,
  rateLimitHeaders,
  docsDiscoverability,
  docsLinkUrl,
};
