/**
 * Port of `AgentProtocols.AICatalog`: checkpoint 4.21, the emerging AI
 * Catalog discovery document.
 *
 * Catalog adoption is bonus evidence. It never changes the stable headline
 * denominator. The check validates the catalog and records the homepage
 * head and the HTTP Link advertisement separately.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint, CheckpointStatus } from "../../checkpoint.ts";
import { byteSize, downcase, trim } from "../../elixir.ts";
import { type FetchError, inspectReason } from "../../fetch-errors.ts";
import { Fetcher, type Headers, type JsonResponse } from "../../fetcher.ts";
import { reasonSlug } from "../../helpers.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { sameOrigin } from "../../origin.ts";
import { endAnchor } from "../../regex.ts";
import { mergeUri, strictUri, uriToString } from "../../uri.ts";
import { resolveResourceLink, resourceLinks } from "../discovery/resource-links.ts";
import { field, isNil, isStatusIn } from "./extended-support.ts";
import type { AiCatalogModule, Probe } from "./module.ts";

const fallbackPath = "/.well-known/ai-catalog.json";
const maxScore = 10;
/** The points of each outcome. The decision code reads them here. */
const points = { full: maxScore, partial: 5, none: 0 } as const;
const maxEntries = 100;
const maxIdentifierBytes = 100;
const maxResourceUrlBytes = 2_048;
const mediaTypes: ReadonlyArray<string> = ["application/json", "application/ai-catalog+json"];
// PCRE `$` also matches before a final newline. No nested repetition: linear.
const specVersionPattern = new RegExp(`^[0-9]+\\.[0-9]+(?:\\.[0-9]+)?${endAnchor}`);

/** The evidence of a valid catalog. */
type Evidence = Readonly<Record<string, JsonValue>>;

/** A failure reason: the text of the Elixir reason term. */
type Validation =
  | {
      readonly ok: true;
      readonly documentUrl: string;
      readonly evidence: Evidence;
      readonly entries: ReadonlyArray<JsonValue>;
    }
  | { readonly ok: false; readonly reason: string };

const failure = (reason: string): Validation => ({ ok: false, reason });

/** `reason_text/1`: an atom gives its name, any other term its `inspect/1` text. */
const reasonText = (error: FetchError): string => {
  const inspected = inspectReason(error);
  return Str.startsWith(inspected, ":") ? Str.slice(inspected, 1) : inspected;
};

const isBoundedString = (value: JsonValue | undefined): value is string =>
  typeof value === "string" && trim(value) !== "" && byteSize(value) <= maxIdentifierBytes;

const isBoundedUrl = (value: string): boolean =>
  trim(value) !== "" && byteSize(value) <= maxResourceUrlBytes;

const isValidSpecVersion = (value: JsonValue | undefined): boolean =>
  isBoundedString(value) && specVersionPattern.test(value);

/** `resolve_same_origin/2`: the merged URL when it stays on the origin of the base. */
const resolveSameOrigin = (baseUrl: string, target: string): string | undefined => {
  const base = strictUri(baseUrl);
  const reference = strictUri(target);
  if (base === undefined || reference === undefined || reference.userinfo !== undefined) {
    return undefined;
  }
  const merged = mergeUri(base, reference);
  const resolved = merged === undefined ? undefined : uriToString(merged);
  return resolved !== undefined && sameOrigin(baseUrl, resolved) ? resolved : undefined;
};

/** `value1 || value2` on JSON members: `nil` and `false` take the second value. */
const orElse = (
  first: JsonValue | undefined,
  second: JsonValue | undefined,
): JsonValue | undefined => (isNil(first) || first === false ? second : first);

/** `valid_entry_source?/3`: exactly one of a bounded same-origin `url` or inline `data`. */
const isValidEntrySource = (
  baseUrl: string,
  url: JsonValue | undefined,
  data: JsonValue | undefined,
): boolean => {
  if (typeof url === "string" && isNil(data)) {
    return isBoundedUrl(url) && resolveSameOrigin(baseUrl, url) !== undefined;
  }
  return isNil(url) && (isJsonObject(data) || isJsonArray(data) || typeof data === "string");
};

// ai-catalog 1.0 names the entry key `identifier`; pre-1.0 drafts used `id`.
const isValidEntry = (baseUrl: string, entry: JsonValue): boolean =>
  isJsonObject(entry) &&
  isBoundedString(orElse(field(entry, "identifier"), field(entry, "id"))) &&
  isBoundedString(field(entry, "type")) &&
  isValidEntrySource(baseUrl, field(entry, "url"), field(entry, "data"));

const isValidTrustManifest = (baseUrl: string, value: JsonValue | undefined): boolean =>
  isNil(value) || (typeof value === "string" && resolveSameOrigin(baseUrl, value) !== undefined);

/** `validate_catalog/2`. */
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const urnPart = /^(?:[a-z0-9._~!$&'()*+,;=@/-]|%[0-9a-f]{2})+$/i;
const mediaTypePattern = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

const isArdIdentifier = (value: JsonValue | undefined): boolean => {
  if (!isBoundedString(value) || !Str.startsWith(value, "urn:air:")) return false;
  const [publisher, ...parts] = Str.split(Str.slice(value, 8), ":");
  const labels = Str.split(publisher, ".");
  return (
    labels.length >= 2 &&
    Arr.every(labels, (label) => dnsLabel.test(label)) &&
    parts.length >= 1 &&
    parts.length <= 2 &&
    Arr.every(parts, (part) => urnPart.test(part))
  );
};

const isArdEntry = (entry: JsonValue): boolean => {
  const media = field(entry, "type");
  return (
    isBoundedString(field(entry, "displayName")) &&
    isArdIdentifier(field(entry, "identifier")) &&
    isBoundedString(media) &&
    mediaTypePattern.test(media)
  );
};

const validateCatalog = (baseUrl: string, catalog: JsonValue, ard: boolean): Validation => {
  if (!isJsonObject(catalog)) {
    return failure("invalid_document");
  }
  const specVersion = field(catalog, "specVersion");
  const entries = field(catalog, "entries");
  const trustManifest = orElse(field(catalog, "trustManifest"), field(catalog, "trust_manifest"));
  if (!ard && !isValidSpecVersion(specVersion)) {
    return failure("invalid_spec_version");
  }
  if (!isJsonArray(entries)) {
    return failure("invalid_entries");
  }
  if (entries.length > maxEntries) {
    return failure("too_many_entries");
  }
  if (!isValidTrustManifest(baseUrl, trustManifest)) {
    return failure("cross_origin_trust_manifest");
  }
  if (!Arr.every(entries, (entry) => isValidEntry(baseUrl, entry) && (!ard || isArdEntry(entry)))) {
    return failure("invalid_entry");
  }
  return {
    ok: true,
    entries,
    documentUrl: baseUrl,
    evidence: {
      entry_count: entries.length,
      entry_limit: maxEntries,
      spec_version: specVersion ?? null,
      trust_manifest: !isNil(trustManifest),
    },
  };
};

/** `valid_response_boundary/3`. */
const responseBoundary = (
  baseUrl: string,
  requestedUrl: string,
  response: JsonResponse,
): string | undefined => {
  const contentType = downcase(
    trim(Str.split(response.headers["content-type"] ?? "", ";")[0] ?? ""),
  );
  if (!isStatusIn(response.status, 200, 299)) {
    return `{:unexpected_status, ${response.status}}`;
  }
  if (!sameOrigin(baseUrl, response.final_url ?? requestedUrl)) {
    return "cross_origin_redirect";
  }
  return contentType !== "" && !Arr.contains(mediaTypes, contentType)
    ? "invalid_media_type"
    : undefined;
};

type MeasuredStatus = Exclude<CheckpointStatus, "skip">;

const details = (status: MeasuredStatus): string => {
  switch (status) {
    case "pass":
      return "Validated an AI Catalog at %{url}, advertised in the homepage head and HTTP Link header.";
    case "partial":
      return "Validated an AI Catalog at %{url}, but its homepage head or HTTP Link advertisement is missing.";
    case "fail":
      return "No valid AI Catalog was verified at %{url}; reason: %{reason}.";
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
};

const recommendation = (status: MeasuredStatus): string | null => {
  switch (status) {
    case "pass":
      return null;
    case "partial":
      return "Advertise the catalog from the homepage head with link rel=ai-catalog and an equivalent HTTP Link header.";
    case "fail":
      return "Publish a bounded same-origin AI Catalog at /.well-known/ai-catalog.json (Content-Type application/json) with specVersion and entries that each carry a urn:air identifier, a media type and exactly one url or inline data value.";
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
};

const checkpoint = (
  status: MeasuredStatus,
  score: number,
  url: string,
  reason: string | null,
  evidence: Evidence,
): Checkpoint => ({
  id: "4.21",
  name: "AI Catalog",
  status,
  score,
  max_score: maxScore,
  reason_code: status === "pass" ? null : reasonSlug("ai_catalog", reason),
  observed: status === "pass" ? {} : { ...evidence, url },
  details: details(status),
  details_bindings: { ...evidence, url, reason: reason ?? "none" },
  recommendation: recommendation(status),
  why: "An AI Catalog provides emerging machine-readable discovery metadata without affecting stable readiness scoring.",
  code_example: null,
  references: [],
  evidence: { ...evidence, reason },
});

export const mcpCardMediaType = "application/mcp-server-card+json";

export interface CatalogCard {
  readonly url: string;
  readonly data: JsonValue | undefined;
}

export interface CatalogDiscovery {
  readonly checkpoint: Checkpoint;
  readonly cards: ReadonlyArray<CatalogCard>;
}

interface CatalogLocation {
  readonly url: string;
  readonly ard: boolean;
}

const cardEntries = (
  location: string,
  entries: ReadonlyArray<JsonValue>,
): ReadonlyArray<CatalogCard> =>
  Arr.flatMap(entries, (entry): ReadonlyArray<CatalogCard> => {
    if (field(entry, "type") !== mcpCardMediaType) return [];
    const url = field(entry, "url");
    const data = field(entry, "data");
    // Validation already checked the URL, the origin and the exclusive value or reference.
    if (typeof url !== "string") return [{ url: location, data }];
    const resolved = resolveSameOrigin(location, url);
    return resolved === undefined ? [] : [{ url: resolved, data: undefined }];
  });

const readCatalog = (
  baseUrl: string,
  location: CatalogLocation,
  modern: boolean,
): Probe<Validation> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    if (!fetcher.supports("fetchJsonResponse")) return failure("unsupported_fetcher_operation");
    const result = yield* Effect.result(fetcher.fetchJsonResponse(location.url));
    if (Result.isFailure(result)) return failure(reasonText(result.failure));
    const boundary = responseBoundary(baseUrl, location.url, result.success);
    return boundary === undefined
      ? validateCatalog(
          modern ? (result.success.final_url ?? location.url) : baseUrl,
          result.success.body,
          location.ard,
        )
      : failure(boundary);
  });

const catalogLocations = (
  baseUrl: string,
  headers: Headers,
  html: string,
  pageUrl: string,
  modern: boolean,
) => {
  const links = Arr.filterMap(resourceLinks(html, headers), (entry) => {
    const ard = modern && Arr.contains(entry.rels, "ard");
    const resolved =
      ard || Arr.contains(entry.rels, "ai-catalog")
        ? resolveResourceLink(pageUrl, entry)
        : undefined;
    return resolved === undefined || (modern && !sameOrigin(baseUrl, resolved))
      ? Result.failVoid
      : Result.succeed({ source: entry.source, url: resolved, ard });
  });
  const ai = { url: baseUrl + fallbackPath, ard: false };
  const candidates: ReadonlyArray<CatalogLocation> = modern
    ? [
        ...Arr.filter(links, (link) => link.ard).slice(0, 1),
        ...Arr.filter(links, (link) => !link.ard).slice(0, 1),
        { url: baseUrl + "/.well-known/ard.json", ard: true },
        ai,
      ]
    : [links[0] ?? ai];
  const unique = new Map(
    Arr.map(
      candidates,
      (candidate) => [String(candidate.ard) + " " + candidate.url, candidate] as const,
    ),
  );
  return { links, candidates: Arr.fromIterable(unique.values()), ai };
};

const advertisedCatalog = (
  url: string,
  links: ReadonlyArray<{ url: string; source: string }>,
  facts: Evidence,
): Checkpoint => {
  const htmlHead = Arr.some(links, (link) => link.source === "html_head" && link.url === url);
  const httpLink = Arr.some(links, (link) => link.source === "http_header" && link.url === url);
  const evidence = {
    ...facts,
    html_head_advertised: htmlHead,
    http_link_advertised: httpLink,
  };
  return htmlHead && httpLink
    ? checkpoint("pass", points.full, url, null, evidence)
    : checkpoint("partial", points.partial, url, "not_advertised", evidence);
};
export const discoverCatalog = (
  baseUrl: string,
  headers: Headers,
  html: string,
  pageUrl: string,
  modern: boolean,
): Probe<CatalogDiscovery> =>
  Effect.gen(function* () {
    const { links, candidates, ai } = catalogLocations(baseUrl, headers, html, pageUrl, modern);
    let best = checkpoint("fail", points.none, ai.url, "invalid_document", {});
    let cards: ReadonlyArray<CatalogCard> = [];
    for (const [index, { url, ard }] of candidates.entries()) {
      const validation = yield* readCatalog(baseUrl, { url, ard }, modern);
      if (!validation.ok) {
        if (index === 0) best = checkpoint("fail", points.none, url, validation.reason, {});
        continue;
      }
      const candidate = advertisedCatalog(url, links, validation.evidence);
      if (candidate.score > best.score) best = candidate;
      if (modern && cards.length === 0)
        cards = cardEntries(validation.documentUrl, validation.entries);
      if (best.status === "pass" && cards.length > 0) break;
    }
    return {
      checkpoint: best,
      cards,
    };
  });

export const checkAiCatalog = (
  baseUrl: string,
  headers: Headers,
  html: string,
  pageUrl: string,
): Probe<Checkpoint> =>
  Effect.map(
    discoverCatalog(baseUrl, headers, html, pageUrl, false),
    (catalog) => catalog.checkpoint,
  );

export const aiCatalog: AiCatalogModule = { check: checkAiCatalog };
