/**
 * Port of `Checkers.ResponseAuthenticity`: bounded authenticity checks for
 * the public responses that the scanner samples.
 *
 * The discovery checker uses every function. The structured data checker
 * uses `sameOriginLinks` for its trust pages, and the llms.txt generator
 * uses `parseSitemap`. The module is therefore shared, next to the
 * foundation. Every sampled target is same-origin and goes through the
 * `Fetcher` service.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { byteSize, takeBytes, trim } from "./elixir.ts";
import { BodyTooLarge, type FetchError, UnsupportedFetcherOperation } from "./fetch-errors.ts";
import { Fetcher, type FetcherShape } from "./fetcher.ts";
import { type HtmlNode, parseDocument } from "./html/parser.ts";
import { attributeOf } from "./html/query.ts";
import { randomToken } from "./nondeterminism.ts";
import { origin, sameOrigin } from "./origin.ts";
import { unicodeSpace } from "./regex.ts";
import { indexFrom } from "./text-scan.ts";
import {
  isLastmod,
  readSitemapSource,
  sitemapLimitsOf,
  type SitemapReading,
} from "./sitemap-reading.ts";
import type { SitemapError } from "./sitemap-xml.ts";
import { mergeUri, newUri, uriToString } from "./uri.ts";

const comparisonBytes = 8_192;
const maxSitemapChildren = 2;
const maxSitemapUrls = 3;
const maxLlmsLinks = 3;
const maxLlmsCandidates = 64;
const maxLlmsScanBytes = 65_536;
const maxLinkUrlBytes = 2_048;

/** The parts of a fetch result that the checks read. Page and text results fit. */
export interface SampledResponse {
  readonly status: number;
  readonly body?: string;
  readonly final_url?: string;
  readonly gzip?: Uint8Array;
}

// ── Body comparison ───────────────────────────────────────────────────────

// One class with one quantifier: each character is read once.
const spaceRun = new RegExp(`${unicodeSpace}+`, "gu");

/** `bounded/1`: the first 8 KiB. A split character at the end is dropped, as `sanitize_utf8/1` does. */
const bounded = (value: string | undefined): string => takeBytes(value ?? "", comparisonBytes);

/** `normalized_body/1`: whitespace runs collapse to one space, then `String.trim/1`. */
const normalizedBody = (body: string): string => trim(Str.replace(body, spaceRun, " "));

/** True when the two bodies have the same normalized first 8 KiB. */
export const similarBodies = (left: string | undefined, right: string | undefined): boolean =>
  normalizedBody(bounded(left)) === normalizedBody(bounded(right));

const isSuccess = (status: number): boolean =>
  Number.isInteger(status) && status >= 200 && status <= 299;

/**
 * `authentic_resource?/4`: the response is a 2xx, same-origin, non-empty
 * body that differs from the page baseline.
 */
export const authenticResource = (
  baseUrl: string,
  requestedUrl: string,
  baselineBody: string,
  response: SampledResponse,
): boolean => {
  const finalUrl = response.final_url ?? requestedUrl;
  const body = response.body ?? "";
  return (
    isSuccess(response.status) &&
    sameOrigin(baseUrl, finalUrl) &&
    trim(body) !== "" &&
    !similarBodies(body, baselineBody)
  );
};

// ── Links ─────────────────────────────────────────────────────────────────

/** `resolve_url/2`: `URI.new/1` on both, no userinfo, then `URI.merge/2`. */
export const resolveUrl = (baseUrl: string, target: string): string | undefined => {
  const targetUri = newUri(target);
  const baseUri = newUri(baseUrl);
  if (!targetUri.ok || targetUri.uri.userinfo !== undefined || !baseUri.ok) {
    return undefined;
  }
  const merged = mergeUri(baseUri.uri, targetUri.uri);
  return merged === undefined ? undefined : uriToString(merged);
};

/** One same-origin link: its path and its absolute URL without the fragment. */
export type SameOriginLink = readonly [path: string, url: string];

const sameOriginLink = (baseUrl: string, href: string): SameOriginLink | undefined => {
  const resolved = resolveUrl(baseUrl, trim(href));
  const parsed = resolved === undefined ? undefined : newUri(resolved);
  if (parsed === undefined || !parsed.ok) {
    return undefined;
  }
  const url = uriToString({ ...parsed.uri, fragment: undefined });
  return url !== undefined && byteSize(url) <= maxLinkUrlBytes && sameOrigin(baseUrl, url)
    ? [parsed.uri.path ?? "/", url]
    : undefined;
};

/**
 * `same_origin_links/2`: the same-origin `<a href>` targets of a page as
 * `[path, url]` pairs, in document order and without duplicates.
 */
export const sameOriginLinks = (
  baseUrl: string,
  html: string | ReadonlyArray<HtmlNode>,
): ReadonlyArray<SameOriginLink> => {
  const document = typeof html === "string" ? parseDocument(html) : html;
  const seen = new Set<string>();
  const readHrefs = new Set<string>();
  const links: Array<SameOriginLink> = [];
  for (const href of attributeOf(document, "a[href]", "href")) {
    // The same href gives the same link, which the loop already kept or dropped.
    if (readHrefs.has(href)) {
      continue;
    }
    readHrefs.add(href);
    const link = sameOriginLink(baseUrl, href);
    const key = link === undefined ? "" : `${link[0]}\u0000${link[1]}`;
    if (link !== undefined && !seen.has(key)) {
      seen.add(key);
      links.push(link);
    }
  }
  return links;
};

// ── Fetches ───────────────────────────────────────────────────────────────

/** `safe_fetch/4`: the preferred operation, or `UnsupportedFetcherOperation`. */
const fetchPage = (
  fetcher: FetcherShape,
  url: string,
): Effect.Effect<SampledResponse, FetchError> =>
  fetcher.supports("fetchPageSameOrigin")
    ? fetcher.fetchPageSameOrigin(url)
    : Effect.fail(new UnsupportedFetcherOperation({}));

const fetchText = (
  fetcher: FetcherShape,
  url: string,
): Effect.Effect<SampledResponse, FetchError> =>
  fetcher.supports("fetchTextSameOrigin")
    ? fetcher.fetchTextSameOrigin(url)
    : Effect.fail(new UnsupportedFetcherOperation({}));

// ── Missing path ──────────────────────────────────────────────────────────

/** The result of a missing-path probe, as the Elixir tuples. */
export type MissingPathResult =
  | {
      readonly _tag: "Missing";
      readonly url: string;
      readonly final_url: string;
      readonly status: number;
      readonly request_count: 1;
    }
  | { readonly _tag: "CrossOriginRedirect" }
  | {
      readonly _tag: "Soft404";
      readonly url: string;
      readonly status: number;
      readonly request_count: 1;
      readonly compared_bytes: number;
      readonly similar_to_home: boolean;
    }
  | { readonly _tag: "UnexpectedStatus"; readonly status: number }
  | { readonly _tag: "RequestFailed"; readonly reason: FetchError };

const tokenCharacters = /[^a-zA-Z0-9_-]/g;

/** The token without characters that are unsafe in a path. */
export const sanitizeToken = (token: string): string => Str.replace(token, tokenCharacters, "");

const classifyMissingResponse = (
  baseUrl: string,
  url: string,
  baselineBody: string,
  response: SampledResponse,
): MissingPathResult => {
  const finalUrl = response.final_url ?? url;
  if (!sameOrigin(baseUrl, finalUrl)) {
    return { _tag: "CrossOriginRedirect" };
  }
  if (response.status === 404 || response.status === 410) {
    return { _tag: "Missing", url, final_url: finalUrl, status: response.status, request_count: 1 };
  }
  if (isSuccess(response.status)) {
    const baseline = bounded(baselineBody);
    const candidate = bounded(response.body);
    return {
      _tag: "Soft404",
      url,
      status: response.status,
      request_count: 1,
      compared_bytes: Math.max(byteSize(baseline), byteSize(candidate)),
      similar_to_home: normalizedBody(baseline) === normalizedBody(candidate),
    };
  }
  return { _tag: "UnexpectedStatus", status: response.status };
};

export interface MissingPathOptions {
  /** The token source. Default: a 12-byte random token. */
  readonly token?: Effect.Effect<string>;
  readonly pathPrefix?: string;
}

/**
 * `verify_missing_path/4`: fetches a random path under `/.well-known/` and
 * classifies the answer.
 */
export const verifyMissingPath = (
  baseUrl: string,
  baselineBody: string,
  options: MissingPathOptions = {},
): Effect.Effect<MissingPathResult, never, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const token = yield* options.token ?? randomToken("response_authenticity.missing_path", 12);
    const url = `${baseUrl}${options.pathPrefix ?? "/.well-known/isagentready-missing-"}${sanitizeToken(token)}`;
    const response = yield* Effect.result(fetchPage(fetcher, url));
    return Result.isSuccess(response)
      ? classifyMissingResponse(baseUrl, url, baselineBody, response.success)
      : { _tag: "RequestFailed", reason: response.failure };
  });

// ── Sitemaps ──────────────────────────────────────────────────────────────

export type SitemapReason =
  | SitemapError
  | "cross_origin_url"
  | "invalid_lastmod"
  | "unreachable_url"
  | "invalid_child_sitemap"
  | "sitemap_depth_exceeded"
  | "request_failed";

export type SitemapEvidence =
  | {
      readonly entry_limit: number;
      readonly sampled_urls: number;
      readonly successful_urls: number;
      readonly total_urls: number;
      readonly valid_lastmods: number;
    }
  | {
      readonly entry_limit: number;
      readonly sampled_sitemaps: number;
      readonly total_sitemaps: number;
    };

export type SitemapVerification =
  | { readonly ok: true; readonly evidence: SitemapEvidence }
  | { readonly ok: false; readonly reasons: ReadonlyArray<SitemapReason> };

const failed = (reasons: ReadonlyArray<SitemapReason>): SitemapVerification => ({
  ok: false,
  reasons,
});

/** `canonical_root/1`: the origin, whether the path is the root, and the query. */
const canonicalRoot = (url: string): string | undefined => {
  const parsed = newUri(url);
  const tuple = parsed.ok ? origin(parsed.uri) : undefined;
  if (!parsed.ok || tuple === undefined) {
    return undefined;
  }
  const path = parsed.uri.path;
  // A NUL separator cannot occur in a parsed URI part. `\u0001` marks an absent query.
  return Arr.join(
    [
      tuple.scheme,
      tuple.host,
      String(tuple.port),
      String(path === undefined || path === "" || path === "/"),
      parsed.uri.query ?? "\u0001",
    ],
    "\u0000",
  );
};

const sameCanonicalRoot = (url: string, baseUrl: string): boolean => {
  const root = canonicalRoot(url);
  return root !== undefined && root === canonicalRoot(baseUrl);
};

/** `successful_same_origin_fetch?/3`. The site root counts as reachable without a fetch. */
const successfulSameOriginFetch = (
  baseUrl: string,
  url: string,
): Effect.Effect<boolean, never, Fetcher> =>
  Effect.gen(function* () {
    if (sameCanonicalRoot(url, baseUrl)) {
      return true;
    }
    const fetcher = yield* Fetcher;
    return yield* Effect.match(fetchText(fetcher, url), {
      onFailure: () => false,
      onSuccess: (response) =>
        isSuccess(response.status) && sameOrigin(baseUrl, response.final_url ?? url),
    });
  });

const countSuccessful = (
  baseUrl: string,
  urls: ReadonlyArray<string>,
): Effect.Effect<number, never, Fetcher> =>
  Effect.map(
    Effect.forEach(urls, (url) => successfulSameOriginFetch(baseUrl, url)),
    (results) => Arr.filter(results, (ok) => ok).length,
  );

/** `entry_errors/2`: each new error goes to the front, as `[error | errors]`. */
const entryErrors = (
  baseUrl: string,
  entry: { readonly loc: string; readonly lastmod: string },
  reading: SitemapReading,
): ReadonlyArray<SitemapReason> => {
  const errors: Array<SitemapReason> = [];
  if (!sameOrigin(baseUrl, entry.loc)) {
    errors.unshift("cross_origin_url");
  }
  if (entry.lastmod !== "" && !isLastmod(entry.lastmod, reading)) {
    errors.unshift("invalid_lastmod");
  }
  return errors;
};

const verifyUrlset = (
  baseUrl: string,
  entries: ReadonlyArray<{ readonly loc: string; readonly lastmod: string }>,
  reading: SitemapReading,
): Effect.Effect<SitemapVerification, never, Fetcher> =>
  Effect.gen(function* () {
    const errors = Arr.dedupe(
      Arr.flatMap(entries, (entry) => entryErrors(baseUrl, entry, reading)),
    );
    const sample = Arr.filter(
      Arr.map(entries, (entry) => entry.loc),
      (loc) => sameOrigin(baseUrl, loc),
    ).slice(0, maxSitemapUrls);
    const successful = yield* countSuccessful(baseUrl, sample);
    const allErrors: ReadonlyArray<SitemapReason> =
      successful === sample.length ? errors : ["unreachable_url", ...errors];
    return allErrors.length === 0
      ? {
          ok: true,
          evidence: {
            entry_limit: sitemapLimitsOf(reading).entries,
            sampled_urls: sample.length,
            successful_urls: successful,
            total_urls: entries.length,
            valid_lastmods: Arr.filter(entries, (entry) => isLastmod(entry.lastmod, reading))
              .length,
          },
        }
      : failed(Arr.dedupe(allErrors));
  });

/** A sitemap index in a sitemap index: Elixir allows one level (`@max_sitemap_depth 1`). */
const nestedIndex = (): Effect.Effect<SitemapVerification> =>
  Effect.succeed(failed(["sitemap_depth_exceeded"]));

/**
 * Verifies a fetched sitemap. A urlset is verified here, and an index goes to
 * `onIndex`. The top level and the children pass a different `onIndex`, so
 * the walk has a fixed depth and no recursion.
 */
const verifyResponseWith = (
  baseUrl: string,
  sitemapUrl: string,
  response: SampledResponse,
  reading: SitemapReading,
  onIndex: (children: ReadonlyArray<string>) => Effect.Effect<SitemapVerification, never, Fetcher>,
): Effect.Effect<SitemapVerification, never, Fetcher> => {
  if (
    !sameOrigin(baseUrl, sitemapUrl) ||
    !isSuccess(response.status) ||
    !sameOrigin(baseUrl, response.final_url ?? sitemapUrl)
  ) {
    return Effect.succeed(failed(["cross_origin_url"]));
  }
  return Effect.flatMap(readSitemapSource(response, reading), (parsed) => {
    if (!parsed.ok) {
      return Effect.succeed(failed(parsed.reasons));
    }
    return parsed.sitemap.kind === "urlset"
      ? verifyUrlset(baseUrl, parsed.sitemap.entries, reading)
      : onIndex(parsed.sitemap.children);
  });
};

/** Whether the fetcher refused a body because of its size. */
export const isTooLarge: (error: FetchError) => boolean = Schema.is(BodyTooLarge);

/**
 * Whether the scanner could not read a sitemap because of its own size limit.
 * The protocol allows 50 MB, so the sitemap can be valid.
 */
export const isUnreadSitemap = (
  reasons: ReadonlyArray<SitemapReason>,
  reading: SitemapReading,
): boolean => {
  switch (reading) {
    case "elixir":
      return false;
    case "protocol":
      return Arr.contains(reasons, "sitemap_too_large");
    default: {
      const exhaustive: never = reading;
      return exhaustive;
    }
  }
};

/** Fetches a sitemap and verifies it with `onIndex` for an index. */
const verifySitemapWith = (
  baseUrl: string,
  sitemapUrl: string,
  reading: SitemapReading,
  onIndex: (children: ReadonlyArray<string>) => Effect.Effect<SitemapVerification, never, Fetcher>,
): Effect.Effect<SitemapVerification, never, Fetcher> =>
  Effect.gen(function* () {
    if (!sameOrigin(baseUrl, sitemapUrl)) {
      return failed(["cross_origin_url"]);
    }
    const fetcher = yield* Fetcher;
    const response = yield* Effect.result(fetchText(fetcher, sitemapUrl));
    return Result.isSuccess(response)
      ? yield* verifyResponseWith(baseUrl, sitemapUrl, response.success, reading, onIndex)
      : failed([
          reading === "protocol" && isTooLarge(response.failure)
            ? "sitemap_too_large"
            : "request_failed",
        ]);
  });

/**
 * The children of a top-level sitemap index. A child index fails. A child
 * above the size limit of the scanner is not judged. An index without a
 * judged child is `sitemap_too_large` too.
 */
const verifyIndex = (
  baseUrl: string,
  children: ReadonlyArray<string>,
  reading: SitemapReading,
): Effect.Effect<SitemapVerification, never, Fetcher> =>
  Effect.gen(function* () {
    const selected = Arr.filter(children, (url) => sameOrigin(baseUrl, url)).slice(
      0,
      maxSitemapChildren,
    );
    if (selected.length === 0) {
      return failed(["cross_origin_url"]);
    }
    let unread = 0;
    // `Enum.all?/2` stops at the first invalid child.
    for (const url of selected) {
      const child = yield* verifySitemapWith(baseUrl, url, reading, nestedIndex);
      if (!child.ok && !isUnreadSitemap(child.reasons, reading)) {
        return failed(["invalid_child_sitemap"]);
      }
      unread += child.ok ? 0 : 1;
    }
    if (unread === selected.length) {
      return failed(["sitemap_too_large"]);
    }
    return {
      ok: true,
      evidence: {
        entry_limit: sitemapLimitsOf(reading).entries,
        sampled_sitemaps: selected.length - unread,
        total_sitemaps: children.length,
      },
    };
  });

/** The `onIndex` of a top-level sitemap. */
const topLevelIndex =
  (
    baseUrl: string,
    reading: SitemapReading,
  ): ((children: ReadonlyArray<string>) => Effect.Effect<SitemapVerification, never, Fetcher>) =>
  (children) =>
    verifyIndex(baseUrl, children, reading);

/**
 * `verify_sitemap/3`: fetches and verifies a sitemap. A fetch failure gives
 * `request_failed`, where Elixir returns the fetch reason itself. The callers
 * only test for success.
 */
export const verifySitemap = (
  baseUrl: string,
  sitemapUrl: string,
): Effect.Effect<SitemapVerification, never, Fetcher> =>
  verifySitemapWith(baseUrl, sitemapUrl, "elixir", topLevelIndex(baseUrl, "elixir"));

/** `verify_sitemap_response/4`: verifies a sitemap response that the caller fetched. */
export const verifySitemapResponse = (
  baseUrl: string,
  sitemapUrl: string,
  response: SampledResponse,
  reading: SitemapReading = "elixir",
): Effect.Effect<SitemapVerification, never, Fetcher> =>
  verifyResponseWith(baseUrl, sitemapUrl, response, reading, topLevelIndex(baseUrl, reading));

// ── llms.txt links ────────────────────────────────────────────────────────

export interface LlmsLinkEvidence {
  readonly declared_links: number;
  readonly failed_links: number;
  readonly sampled_links: number;
  readonly successful_links: number;
}

const unicodeSpaceInner = Str.slice(unicodeSpace, 1, -1);
const runEndPattern = new RegExp(`[)${unicodeSpaceInner}]`, "gu");
const nonSpacePattern = new RegExp(`[^${unicodeSpaceInner}]`, "gu");

const indexOrEnd = (body: string, literal: string, from: number): number => {
  const found = Str.indexOf(body, literal, from);
  return Option.isSome(found) ? found.value : body.length;
};

const patternOrEnd = (pattern: RegExp, body: string, from: number): number => {
  const found = indexFrom(pattern, body, from);
  return found === -1 ? body.length : found;
};

/**
 * Monotonic forward cursors for the Markdown link scan: the next `]`, the next
 * target terminator (`)` or Unicode space), the next non-space character, and
 * the next `"`. Because every query index advances monotonically, each cursor
 * moves across `body` at most once without allocating full-body index tables.
 */
interface LinkCursors {
  nextClose: number;
  nextRunEnd: number;
  nextNonSpace: number;
  nextQuote: number;
}

/** The end of `\s+"[^"]*"\)` after the target run that ends at `runEnd`, or `undefined`. */
const nextTitleEnd = (body: string, cursors: LinkCursors, runEnd: number): number | undefined => {
  if (cursors.nextNonSpace < runEnd) {
    cursors.nextNonSpace = patternOrEnd(nonSpacePattern, body, runEnd);
  }
  const title = cursors.nextNonSpace;
  if (body[title] !== '"') {
    return undefined;
  }
  if (cursors.nextQuote < title + 1) {
    cursors.nextQuote = indexOrEnd(body, '"', title + 1);
  }
  const closeQuote = cursors.nextQuote;
  return closeQuote < body.length && body[closeQuote + 1] === ")" ? closeQuote + 2 : undefined;
};

/**
 * The match of `\(([^\s)]+)(?:\s+"[^"]*")?\)` that starts at the `(` at
 * `openParen`, or `undefined`. The match is unique at a given `(`: the target
 * run stops at the first space or `)`.
 */
const nextLinkTail = (
  body: string,
  cursors: LinkCursors,
  openParen: number,
): { readonly end: number; readonly target: string } | undefined => {
  const runStart = openParen + 1;
  if (cursors.nextRunEnd < runStart) {
    cursors.nextRunEnd = patternOrEnd(runEndPattern, body, runStart);
  }
  const runEnd = cursors.nextRunEnd;
  if (runEnd === runStart || runEnd >= body.length) {
    return undefined;
  }
  const end = body[runEnd] === ")" ? runEnd + 1 : nextTitleEnd(body, cursors, runEnd);
  return end === undefined ? undefined : { end, target: Str.slice(body, runStart, runEnd) };
};

const nextClosingBracket = (body: string, cursors: LinkCursors, from: number): number => {
  if (cursors.nextClose < from) {
    cursors.nextClose = indexOrEnd(body, "]", from);
  }
  return cursors.nextClose;
};

const linkAtBracket = (
  body: string,
  cursors: LinkCursors,
  open: number,
  close: number,
): { readonly end: number; readonly target: string } | undefined =>
  close > open + 1 && body[close + 1] === "(" ? nextLinkTail(body, cursors, close + 1) : undefined;

/**
 * Visits leftmost matches of `@markdown_link_pattern`
 * (`\[[^\]]+\]\(([^\s)]+)(?:\s+"[^"]*")?\)` with the `u` flag) in order.
 * Stops when `visit` returns `false`.
 */
const visitMarkdownLinks = (body: string, visit: (target: string) => boolean): void => {
  const cursors: LinkCursors = { nextClose: -1, nextRunEnd: -1, nextNonSpace: -1, nextQuote: -1 };
  let open = indexOrEnd(body, "[", 0);
  while (open < body.length) {
    const close = nextClosingBracket(body, cursors, open + 1);
    if (close >= body.length) {
      break;
    }
    const link = linkAtBracket(body, cursors, open, close);
    if (link !== undefined) {
      if (!visit(link.target)) {
        break;
      }
      open = indexOrEnd(body, "[", link.end);
      continue;
    }
    if (cursors.nextRunEnd >= body.length) {
      break;
    }
    open = indexOrEnd(body, "[", body[close + 1] === "(" ? close + 2 : close + 1);
  }
};

/** The targets of all Markdown links of `body`, as `Regex.scan/3` with the link pattern gives them. */
export const markdownLinkTargets = (body: string): ReadonlyArray<string> => {
  const targets: Array<string> = [];
  visitMarkdownLinks(body, (target) => {
    targets.push(target);
    return true;
  });
  return targets;
};

/** `markdown_targets/2`: same-origin targets in order, at most 3, from at most 64 links. */
const markdownTargets = (
  baseUrl: string,
  body: string,
): { readonly targets: ReadonlyArray<string>; readonly candidates: number } => {
  const targets: Array<string> = [];
  let candidates = 0;
  visitMarkdownLinks(takeBytes(body, maxLlmsScanBytes), (target) => {
    const resolved = resolveUrl(baseUrl, target);
    if (resolved !== undefined && sameOrigin(baseUrl, resolved) && !targets.includes(resolved)) {
      targets.push(resolved);
    }
    candidates += 1;
    return candidates < maxLlmsCandidates && targets.length < maxLlmsLinks;
  });
  return { targets, candidates };
};

/**
 * `verify_llms_links/3`: fetches the first same-origin Markdown link targets
 * of an llms.txt body. Success needs at least one target and no failure.
 */
export const verifyLlmsLinks = (
  baseUrl: string,
  body: string,
): Effect.Effect<{ readonly ok: boolean; readonly evidence: LlmsLinkEvidence }, never, Fetcher> =>
  Effect.gen(function* () {
    const { targets, candidates } = markdownTargets(baseUrl, body);
    const successful = yield* countSuccessful(baseUrl, targets);
    return {
      ok: targets.length > 0 && successful === targets.length,
      evidence: {
        declared_links: candidates,
        failed_links: targets.length - successful,
        sampled_links: targets.length,
        successful_links: successful,
      },
    };
  });
