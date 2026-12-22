/**
 * Checkpoint 1.9 of `DiscoveryChecker`: discovery resource links, or
 * verified API Link discovery when an API surface is established.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { ScanTarget } from "../../checker.ts";
import type { Checkpoint } from "../../checkpoint.ts";
import { byteSize, downcase, trim } from "../../elixir.ts";
import type { Fetcher, Headers, TextResult } from "../../fetcher.ts";
import { extractBaseUrl, isHtmlDocument, visibleText } from "../../helpers.ts";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { type Link, linksFromHeaders } from "../../link-header.ts";
import { sameOrigin } from "../../origin.ts";
import { authenticResource } from "../../response-authenticity.ts";
import { mergeUri, parseUri, uriToString } from "../../uri.ts";
import { isValidApiCatalog } from "../agent-protocols/discovery.ts";
import { isUsableDocument, parseDocument } from "../agent-protocols/open-api.ts";
import { jsonField, parseJson } from "../agent-protocols/support.ts";
import { verifiedTarget } from "./content.ts";
import { guardedText } from "./fetch.ts";
import { resolveResourceLink, resourceLinks } from "./resource-links.ts";
import { validLlmsTxt } from "./sitemap-llms.ts";
import { indexFrom } from "../../text-scan.ts";
import { isHtmlErrorPage, isObviousErrorDocument, jsonObjectOf, mediaType } from "./text.ts";
import { discoveryPoints } from "./points.ts";

const why =
  "Links in visited content and HTTP Link headers help agents discover resources without guessing paths. API discovery is verified separately when an API surface is established.";
const references = [
  { title: "RFC 8288 - Web Linking", url: "https://www.rfc-editor.org/rfc/rfc8288" },
  {
    title: "IANA Link Relations registry",
    url: "https://www.iana.org/assignments/link-relations/link-relations.xhtml",
  },
  {
    title: "RFC 9727 - API Catalog (`api-catalog` link relation)",
    url: "https://datatracker.ietf.org/doc/rfc9727/",
  },
  { title: "RFC 9264 - Linkset media types", url: "https://www.rfc-editor.org/rfc/rfc9264" },
  { title: "OpenAPI Specification", url: "https://spec.openapis.org/oas/latest.html" },
];

const apiDiscoveryRels = ["api-catalog", "service-desc", "service-doc"];
const maxLinkEntries = 64;
const maxDiscoveryResources = 3;
const discoveryFiles = ["llms.txt", "llms-full.txt", "agents.md", "openapi.json"];

const linkHeadersCodeExample = (exampleUrl: string): string => `# Nginx
add_header Link '</.well-known/api-catalog>; rel="api-catalog", </openapi.json>; rel="service-desc", </sitemap.xml>; rel="sitemap"' always;

# Phoenix / Plug
plug :put_link_headers

defp put_link_headers(conn, _opts) do
  put_resp_header(
    conn,
    "link",
    "</.well-known/api-catalog>; rel=\\"api-catalog\\", " <>
      "</openapi.json>; rel=\\"service-desc\\", " <>
      "</sitemap.xml>; rel=\\"sitemap\\""
  )
end

# Test: curl -I ${exampleUrl} | grep -i '^link:'`;

/** `Path.basename/1`: the last segment, without trailing slashes. */
const basename = (path: string): string => {
  const segments = Arr.filter(Str.split(path, "/"), (segment) => segment !== "");
  return segments[segments.length - 1] ?? "";
};

const pathOf = (url: string): string => parseUri(url).path ?? "/";

/** `discovery_resource_url?/1`: a well-known path or a known discovery file. */
const isDiscoveryResourceUrl = (url: string): boolean => {
  const path = pathOf(url);
  return (
    Str.startsWith(path, "/.well-known/") || Arr.contains(discoveryFiles, downcase(basename(path)))
  );
};

const asciiSpace = /^[\t\n\v\f\r ]$/;
const hash = /#/g;

/**
 * `~r/^\s*#\s+\S/m` without the `u` flag. A `#` matches when the white space
 * before it holds a line start (the input start or a LF) and white space,
 * then a non-space character, follows it. The white space runs around
 * different `#` do not overlap, so the scan is linear.
 */
const hasMarkdownHeading = (body: string): boolean => {
  for (
    let index = indexFrom(hash, body, 0);
    index !== -1;
    index = indexFrom(hash, body, index + 1)
  ) {
    if (headingAt(body, index)) {
      return true;
    }
  }
  return false;
};

const isAsciiSpaceAt = (body: string, index: number): boolean => asciiSpace.test(body[index] ?? "");

/** The white space before `index` holds a line start: the input start or a LF. */
const lineStartBefore = (body: string, index: number): boolean => {
  let before = index;
  while (before > 0 && isAsciiSpaceAt(body, before - 1)) {
    before -= 1;
    if (body[before] === "\n") {
      return true;
    }
  }
  return before === 0;
};

/** A white space run after `index`, then a non-space character. */
const wordAfterSpace = (body: string, index: number): boolean => {
  let after = index + 1;
  while (isAsciiSpaceAt(body, after)) {
    after += 1;
  }
  return after > index + 1 && after < body.length;
};

const headingAt = (body: string, index: number): boolean =>
  lineStartBefore(body, index) && wordAfterSpace(body, index);

/** `Jason.decode/1` gives a non-empty object without `error`, or a non-empty list. */
const usefulJson = (body: string): boolean => {
  const decoded = decodeJson(body);
  if (!Result.isSuccess(decoded)) {
    return false;
  }
  const value = decoded.success;
  if (isJsonObject(value)) {
    return !Rec.isEmptyReadonlyRecord(value) && !Rec.has<string, JsonValue>(value, "error");
  }
  return isJsonArray(value) && value.length > 0;
};

const isTextType = (type: string): boolean => type === "text/plain" || type === "text/markdown";

/** The body check of each known discovery file, by lowercase file name. */
const fileChecks: Readonly<
  Record<string, (baseUrl: string, target: string, response: TextResult, type: string) => boolean>
> = {
  "llms.txt": (baseUrl, target, response) =>
    validLlmsTxt(baseUrl, target, { ok: true, value: response }),
  "llms-full.txt": (baseUrl, target, response) =>
    validLlmsTxt(baseUrl, target, { ok: true, value: response }),
  "agents.md": (_baseUrl, _target, response, type) =>
    isTextType(type) && hasMarkdownHeading(response.body),
  "openapi.json": (_baseUrl, _target, response, type) => isApiDescription(response.body, type),
};

/**
 * `api_description?/2`: a JSON or YAML media type and a usable OpenAPI
 * document. `parseDocument` reads JSON first, then YAML with a node limit,
 * as `OpenAPI.parse_document/1`.
 */
const isApiDescription = (body: string, type: string): boolean => {
  if (
    !Arr.contains(["application/json", "application/yaml", "text/yaml"], type) &&
    !Str.endsWith(type, "+json")
  ) {
    return false;
  }
  const document = parseDocument(body);
  return document !== undefined && isUsableDocument(document.value);
};

/** `api_catalog?/2`: a JSON media type and a valid API catalog. */
const isApiCatalog = (body: string, type: string): boolean => {
  if (type !== "application/json" && !Str.endsWith(type, "+json")) {
    return false;
  }
  const document = parseJson(body);
  const linkset =
    document !== undefined && isJsonObject(document.value)
      ? jsonField(document.value, "linkset")
      : undefined;
  return isJsonArray(linkset) && isValidApiCatalog(linkset);
};

/** The body check of another resource, by media type. */
const otherResourceBody = (body: string, type: string): boolean =>
  type === "application/json" || Str.endsWith(type, "+json")
    ? usefulJson(body)
    : isTextType(type) && byteSize(trim(body)) > 20;

/** `discovery_resource_body?/3`: the body is a real resource of its kind. */
const isDiscoveryResourceBody = (
  baseUrl: string,
  target: string,
  response: TextResult,
): boolean => {
  const body = response.body;
  if (isHtmlDocument(body) || isObviousErrorDocument(body)) {
    return false;
  }
  const type = mediaType(response.content_type);
  const file = downcase(basename(pathOf(target)));
  const check = Rec.has<
    string,
    (baseUrl: string, target: string, response: TextResult, type: string) => boolean
  >(fileChecks, file)
    ? fileChecks[file]
    : undefined;
  return check === undefined
    ? otherResourceBody(body, type)
    : check(baseUrl, target, response, type);
};

/** `discovery_link_evidence/4`: the advertised, sampled and verified discovery URLs. */
const discoveryLinkEvidence = (
  url: string,
  html: string,
  headers: Headers,
  scanTarget: ScanTarget,
): Effect.Effect<
  {
    readonly status: "pass" | "fail";
    readonly advertised_urls: ReadonlyArray<string>;
    readonly sampled_urls: ReadonlyArray<string>;
    readonly verified_urls: ReadonlyArray<string>;
  },
  never,
  Fetcher
> =>
  Effect.gen(function* () {
    const advertised = Arr.dedupe(
      Arr.flatMap(resourceLinks(html, headers, scanTarget === "page" ? url : undefined), (link) => {
        const resolved = resolveResourceLink(url, link);
        return resolved !== undefined && isDiscoveryResourceUrl(resolved) ? [resolved] : [];
      }),
    );
    const sampled = advertised.slice(0, maxDiscoveryResources);
    const verified: Array<string> = [];
    for (const target of sampled) {
      if (
        yield* verifiedTarget(url, html, target, (response) =>
          isDiscoveryResourceBody(url, target, response),
        )
      ) {
        verified.push(target);
      }
    }
    return {
      status: verified.length === 0 ? "fail" : "pass",
      advertised_urls: advertised,
      sampled_urls: sampled,
      verified_urls: verified,
    };
  });

/** `resolve_link_target/2`: `URI.merge/2` on the lenient parses, then an HTTP(S) URL. */
const resolveLinkTarget = (pageUrl: string, target: string): string | undefined => {
  const merged = mergeUri(parseUri(pageUrl), parseUri(target));
  return merged !== undefined &&
    (merged.scheme === "http" || merged.scheme === "https") &&
    merged.host !== undefined
    ? uriToString(merged)
    : undefined;
};

const serviceDocument = /\b(?:api|openapi|endpoint|developer|reference|documentation)\b/i;

/** `verified_link_body?/3` for one relation. */
const verifiedLinkBody = (rel: string, body: string, contentType: string): boolean => {
  const type = mediaType(contentType);
  switch (rel) {
    case "service-doc":
      return (
        Arr.contains(["text/html", "text/plain", "text/markdown", "text/x-markdown"], type) &&
        serviceDocument.test(visibleText(body)) &&
        !isObviousErrorDocument(body)
      );
    case "service-desc":
      return !isHtmlErrorPage(body) && isApiDescription(body, type);
    default:
      return !isHtmlErrorPage(body) && isApiCatalog(body, type);
  }
};

/** `verified_link_entry?/4`: a same-origin 2xx authentic target with a valid body for a relation. */
const verifiedLinkEntry = (
  pageUrl: string,
  pageHtml: string,
  link: Link,
  rels: ReadonlyArray<string>,
): Effect.Effect<boolean, never, Fetcher> => {
  const baseUrl = extractBaseUrl(pageUrl);
  const targetUrl = resolveLinkTarget(pageUrl, link.target);
  if (targetUrl === undefined || !sameOrigin(baseUrl, targetUrl)) {
    return Effect.succeed(false);
  }
  return Effect.map(guardedText(targetUrl), (result) => {
    const status = result.ok ? result.value.status : 0;
    return (
      result.ok &&
      Number.isInteger(status) &&
      status >= 200 &&
      status <= 299 &&
      authenticResource(baseUrl, targetUrl, pageHtml, result.value) &&
      Arr.some(rels, (rel) => verifiedLinkBody(rel, result.value.body, result.value.content_type))
    );
  });
};

/** `check_api_link_headers/6` when an API surface exists. */
const checkApiLinkHeaders = (
  url: string,
  html: string,
  headers: Headers,
  exampleUrl: string,
): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.gen(function* () {
    const candidates = Arr.flatMap(
      linksFromHeaders(headers, { maxEntries: maxLinkEntries }),
      (link) => {
        const rels = Arr.filter(link.rels, (rel) => Arr.contains(apiDiscoveryRels, rel));
        return rels.length === 0 ? [] : [{ link, rels }];
      },
    );
    const verified: Array<ReadonlyArray<string>> = [];
    for (const candidate of candidates) {
      if (yield* verifiedLinkEntry(url, html, candidate.link, candidate.rels)) {
        verified.push(candidate.rels);
      }
    }
    const base = {
      id: "1.9",
      name: "Verified API Link discovery",
      max_score: discoveryPoints["1.9"].max,
      why,
      references,
    };
    if (verified.length > 0) {
      return {
        ...base,
        status: "pass",
        score: discoveryPoints["1.9"].max,
        details: "Verified API discovery resources advertised through Link rels: %{rels}.",
        details_bindings: { rels: Arr.join(Arr.dedupe(Arr.flatten(verified)), ", ") },
        recommendation: null,
        code_example: null,
      };
    }
    return {
      ...base,
      status: "fail",
      score: 0,
      reason_code: "api_link_discovery_unverified",
      observed: { candidates: candidates.length },
      details:
        "An API surface is present, but no api-catalog, service-desc, or service-doc Link target could be verified.",
      recommendation:
        "Advertise a reachable API catalog, service description, or service documentation resource with an RFC 8288 Link header.",
      code_example: linkHeadersCodeExample(exampleUrl),
    };
  });

/** `check_link_headers/6`: checkpoint 1.9. `exampleUrl` is the URL argument of the example command. */
export const checkLinkHeaders = (
  url: string,
  html: string,
  headers: Headers,
  exampleUrl: string,
  apiSurface: boolean,
  target: ScanTarget = "site",
): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.gen(function* () {
    const evidence = yield* discoveryLinkEvidence(url, html, headers, target);
    if (apiSurface) {
      const checkpoint = yield* checkApiLinkHeaders(url, html, headers, exampleUrl);
      const observed = checkpoint.observed;
      return {
        ...checkpoint,
        observed: { ...jsonObjectOf(observed), discovery_links: evidence },
      };
    }
    const passed = evidence.status === "pass";
    return {
      id: "1.9",
      name: "Discovery resource links",
      status: passed ? "pass" : "fail",
      score: passed ? discoveryPoints["1.9"].max : 0,
      max_score: discoveryPoints["1.9"].max,
      reason_code: passed ? null : "discovery_resource_links_unverified",
      observed: { discovery_links: evidence },
      details: passed
        ? "Visited content links to a verified discovery resource."
        : "No usable discovery resource was verified through links in visited content.",
      recommendation: passed
        ? null
        : "Link llms.txt, AGENTS.md, OpenAPI or well-known resources from page content, metadata or HTTP Link headers.",
      why,
      code_example: null,
      references,
    };
  });
