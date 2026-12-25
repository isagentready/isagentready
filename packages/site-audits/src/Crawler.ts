/**
 * Port of `Isagentready.SiteAudits.Crawler`: bounded, same-origin discovery
 * for a site audit.
 *
 * The crawl state is plain JSON, so a workflow step can store it and a later
 * step can continue from it. Every function that changes the state returns
 * a new state.
 */
import { downcase, trim } from "@isagentready/scanner/elixir";
import type { TextResult } from "@isagentready/scanner/fetcher";
import {
  effectiveRobotAccess,
  extractBaseUrl,
  isHtmlDocument,
  parseRobotsBlocks,
  type RobotRule,
  robotGroupForAgent,
} from "@isagentready/scanner/helpers";
import { parseDocument } from "@isagentready/scanner/html/parser";
import { attribute, find, text } from "@isagentready/scanner/html/query";
import { sameOrigin } from "@isagentready/scanner/origin";
import { mergeUri, newUri, parseUri, uriToString } from "@isagentready/scanner/uri";
import { sanitizeUtf8 } from "@isagentready/scanner/utf8";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { FetchError } from "@isagentready/scanner/fetch-errors";

/** The robots agent token of the audit crawler. */
export const auditAgent = "IsAgentReady";

const excludedSegments: ReadonlySet<string> = new Set([
  "login",
  "logout",
  "signin",
  "signout",
  "signup",
  "register",
  "admin",
  "cart",
  "checkout",
  "delete",
  "remove",
  "unsubscribe",
]);

const assetExtensions = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".ico",
  ".pdf",
  ".zip",
  ".gz",
  ".mp4",
  ".mp3",
  ".css",
  ".js",
  ".xml",
  ".txt",
  ".woff",
  ".woff2",
];

/** `@max_sitemaps`: the most sitemap documents of one crawl. */
const maxSitemaps = 8;

/**
 * The most bytes of a discovered URL. Elixir had no bound; the data layer
 * stores each URL in one row with this limit, so a longer link is excluded.
 */
const maxUrlBytes = 2048;

/** `@max_body_bytes`: the most bytes of a robots.txt, a sitemap or a page that discovery reads. */
export const maxBodyBytes = 2_000_000;

export type RobotsState = "missing" | "available" | "unavailable";

/** The crawl frontier and its counters. */
export interface CrawlState {
  readonly target: string;
  readonly limit: number;
  /** Five times the page limit: the most URLs that discovery keeps. */
  readonly discoveredLimit: number;
  readonly queue: ReadonlyArray<string>;
  readonly seen: ReadonlyArray<string>;
  readonly rules: ReadonlyArray<RobotRule>;
  readonly robotsState: RobotsState;
  readonly reasons: ReadonlyArray<string>;
  readonly truncated: boolean;
  readonly scanned: number;
  readonly failed: number;
  readonly blocked: number;
  readonly sitemapCount: number;
  readonly excluded: number;
}

/** The coverage of a crawl, as the report and the progress show it. */
export interface Coverage {
  readonly scanned: number;
  readonly failed: number;
  readonly blocked: number;
  readonly discovered: number;
  readonly limit: number;
  readonly truncated: boolean;
  readonly reasons: ReadonlyArray<string>;
  /** Absent in the report of an audit that never reached its first page. */
  readonly excluded_candidates?: number;
  readonly robots?: RobotsState;
  readonly sitemap_documents?: number;
  readonly scope: string;
}

/** A text fetch as a value: a response, or a fetch error. */
export type TextFetch = (url: string) => Effect.Effect<Result.Result<TextResult, FetchError>>;

const encoder = new TextEncoder();
const bodySize = (body: string): number =>
  body.length > maxBodyBytes ? body.length : encoder.encode(body).length;

/**
 * `URI.decode/1` of a path. A `%` without two hex digits fails, as Elixir
 * raises. Bytes that are not UTF-8 become U+FFFD: the exclusion words and the
 * extensions are ASCII, so the result of the checks does not change.
 */
const decodePath = (path: string): string | undefined => {
  if (/%(?![0-9A-Fa-f]{2})/.test(path)) {
    return undefined;
  }
  const characters = Array.from(path);
  const bytes: Array<number> = [];
  let index = 0;
  while (index < characters.length) {
    const character = characters[index] ?? "";
    if (character === "%") {
      bytes.push(Number.parseInt(`${characters[index + 1]}${characters[index + 2]}`, 16));
      index += 3;
    } else {
      bytes.push(...encoder.encode(character));
      index += 1;
    }
  }
  return sanitizeUtf8(Uint8Array.from(bytes));
};

/** `crawlable_path?/1`: no action segment and no asset extension. */
const crawlablePath = (path: string): boolean | undefined => {
  const decoded = decodePath(path);
  if (decoded === undefined) {
    return undefined;
  }
  const lowered = downcase(decoded);
  const segments = Arr.filter(Str.split(lowered, "/"), (segment) => segment !== "");
  return (
    !Arr.some(segments, (segment) => excludedSegments.has(segment)) &&
    !Arr.some(assetExtensions, (extension) => Str.endsWith(lowered, extension))
  );
};

/**
 * `normalize/2`: a public crawl candidate as an absolute URL on the origin
 * of `base`, without query and fragment, with a lower-case host. `null` for
 * every other candidate.
 */
export const normalizeCandidate = (candidate: string, base: string): string | null => {
  const reference = newUri(trim(candidate));
  if (!reference.ok) {
    return null;
  }
  const merged = mergeUri(parseUri(base), reference.uri);
  if (merged === undefined || !sameOrigin(merged, base)) {
    return null;
  }
  if (merged.query !== undefined && merged.query !== "") {
    return null;
  }
  const path = merged.path ?? "/";
  if (crawlablePath(path) !== true || merged.host === undefined) {
    return null;
  }
  return (
    uriToString({
      ...merged,
      path,
      fragment: undefined,
      query: undefined,
      host: downcase(merged.host),
    }) ?? null
  );
};

/** `reason/2`: adds a coverage limitation once. */
export const addReason = (state: CrawlState, message: string): CrawlState =>
  Arr.contains(state.reasons, message) ? state : { ...state, reasons: [message, ...state.reasons] };

const discoveryBound = (state: CrawlState, candidates: number, message: string): CrawlState =>
  candidates > state.discoveredLimit ? addReason({ ...state, truncated: true }, message) : state;

/** The mutable form of the frontier while a batch of URLs joins it. */
interface Frontier {
  readonly state: CrawlState;
  readonly queue: Array<string>;
  readonly seen: Set<string>;
}

const openFrontier = (state: CrawlState): Frontier => ({
  state,
  queue: [...state.queue],
  seen: new Set(state.seen),
});

const closeFrontier = (frontier: Frontier): CrawlState => ({
  ...frontier.state,
  queue: frontier.queue,
  seen: [...frontier.seen],
});

/** `add_url/3`. */
const addUrl = (frontier: Frontier, candidate: string, base: string): Frontier => {
  const url = normalizeCandidate(candidate, base);
  const { state } = frontier;
  if (url === null || encoder.encode(url).length > maxUrlBytes || !sameOrigin(url, state.target)) {
    return { ...frontier, state: { ...state, excluded: state.excluded + 1 } };
  }
  if (frontier.seen.has(url)) {
    return frontier;
  }
  if (frontier.seen.size >= state.discoveredLimit) {
    return { ...frontier, state: addReason({ ...state, truncated: true }, "discovery_limit") };
  }
  frontier.queue.push(url);
  frontier.seen.add(url);
  return frontier;
};

const addUrls = (state: CrawlState, candidates: ReadonlyArray<string>, base: string): CrawlState =>
  closeFrontier(
    Arr.reduce(candidates, openFrontier(state), (frontier, candidate) =>
      addUrl(frontier, candidate, base),
    ),
  );

/** `add_links/3`: the same-origin public links of a page, under the discovery cap. */
export const addLinks = (state: CrawlState, html: string, base: string): CrawlState => {
  if (bodySize(html) > maxBodyBytes) {
    return addReason(state, "html_discovery_failed");
  }
  const links = Arr.take(find(parseDocument(html), "a[href]"), state.discoveredLimit + 1);
  const bounded = discoveryBound(state, links.length, "html_link_limit");
  return addUrls(bounded, attribute(Arr.take(links, bounded.discoveredLimit), "href"), base);
};

/** The next URL and its robots decision, or `null` when the queue is empty. */
export const nextUrl = (
  state: CrawlState,
): { readonly url: string; readonly allowed: boolean; readonly state: CrawlState } | null => {
  const [url, ...rest] = state.queue;
  if (url === undefined) {
    return null;
  }
  const allowed =
    state.robotsState !== "unavailable" &&
    effectiveRobotAccess(state.rules, parseUri(url).path ?? "/", "rfc9309") !== "disallow";
  return { url, allowed, state: { ...state, queue: rest } };
};

type PageOutcome = "completed" | "blocked" | "failed";

/** `record/2`: counts an attempted page. */
export const recordPage = (state: CrawlState, status: PageOutcome): CrawlState => {
  switch (status) {
    case "completed":
      return { ...state, scanned: state.scanned + 1 };
    case "blocked":
      return { ...state, blocked: state.blocked + 1 };
    case "failed":
      return { ...state, failed: state.failed + 1 };
  }
};

/** `coverage/1`: honest, JSON-safe coverage of the discovered sample. */
export const coverage = (state: CrawlState): Coverage => {
  const attempted = state.scanned + state.failed + state.blocked;
  const reasons =
    state.queue.length > 0 && attempted >= state.limit
      ? ["page_limit", ...state.reasons]
      : state.reasons;
  return {
    scanned: state.scanned,
    failed: state.failed,
    blocked: state.blocked,
    discovered: state.seen.length,
    limit: state.limit,
    truncated: state.truncated || state.queue.length > 0,
    reasons: Arr.sort(Arr.dedupe(reasons), Order.String),
    excluded_candidates: state.excluded,
    robots: state.robotsState,
    sitemap_documents: state.sitemapCount,
    scope:
      "Discovered same-origin public HTML without query strings; not proof of complete site coverage",
  };
};

const sitemapDirective = /^[\t\n\v\f\r ]*Sitemap:[\t\n\v\f\r ]*([^\t\n\v\f\r ]+)[\t\n\v\f\r ]*$/gim;

const whiteSpace = new Set(["\t", "\n", "\v", "\f", "\r", " "]);

const isWhiteAt = (text: string, index: number): boolean => whiteSpace.has(text[index] ?? "");

/** The end of the run of white space at `start`, and whether the run holds a line break. */
const whiteRun = (
  text: string,
  start: number,
): { readonly end: number; readonly lineBreak: boolean } => {
  let end = start;
  let lineBreak = false;
  while (isWhiteAt(text, end)) {
    lineBreak ||= text[end] === "\n" || text[end] === "\r";
    end += 1;
  }
  return { end, lineBreak };
};

/**
 * The body with each run of white space that holds a line break and is longer
 * than 2 characters as one line feed. The pattern gives the same values on
 * that text, and no run holds many line starts, at each of which
 * `^[\t\n\v\f\r ]*` would read to the end of the run (quadratic time). The
 * result shares the text of the body where nothing changes.
 */
const collapseLineRuns = (body: string): string => {
  let collapsed = "";
  let copied = 0;
  let index = 0;
  while (index < body.length) {
    if (!isWhiteAt(body, index)) {
      index += 1;
      continue;
    }
    const run = whiteRun(body, index);
    if (run.lineBreak && run.end - index > 2) {
      collapsed += `${Str.slice(body, copied, index)}\n`;
      copied = run.end;
    }
    index = run.end;
  }
  return copied === 0 ? body : collapsed + Str.slice(body, copied);
};

/** The first `limit` `Sitemap:` values of a robots.txt body, in order. */
export const robotsSitemaps = (body: string, limit: number): ReadonlyArray<string> => {
  const values: Array<string> = [];
  for (const match of Str.matchAll(collapseLineRuns(body), sitemapDirective)) {
    if (values.length >= limit) {
      break;
    }
    values.push(match[1] ?? "");
  }
  return values;
};

interface Robots {
  readonly rules: ReadonlyArray<RobotRule>;
  readonly state: RobotsState;
  readonly reasons: ReadonlyArray<string>;
  readonly sitemaps: ReadonlyArray<string>;
}

/** `robots/2`: the rules of the audit agent and the sitemaps of robots.txt. */
const readRobots = (origin: string, fetchText: TextFetch): Effect.Effect<Robots> =>
  Effect.map(fetchText(`${origin}/robots.txt`), (result): Robots => {
    const unavailable: Robots = {
      rules: [],
      state: "unavailable",
      reasons: ["robots_unavailable"],
      sitemaps: [],
    };
    if (Result.isFailure(result)) {
      return unavailable;
    }
    const { status, body } = result.success;
    if (status >= 400 && status <= 499) {
      return { rules: [], state: "missing", reasons: [], sitemaps: [] };
    }
    if (status !== 200 || bodySize(body) > maxBodyBytes) {
      return unavailable;
    }
    if (isHtmlDocument(body)) {
      return { rules: [], state: "unavailable", reasons: ["robots_invalid"], sitemaps: [] };
    }
    const [, rules] = robotGroupForAgent(parseRobotsBlocks(body, "rfc9309"), auditAgent);
    const sitemaps = robotsSitemaps(body, maxSitemaps);
    return { rules, state: "available", reasons: [], sitemaps };
  });

type SitemapRead =
  | {
      readonly kind: "index";
      readonly locations: ReadonlyArray<string>;
      readonly state: CrawlState;
    }
  | { readonly kind: "done"; readonly state: CrawlState };

/** One sitemap document: an index gives more sitemaps, a URL set gives pages. */
const readSitemap = (
  state: CrawlState,
  url: string,
  fetchText: TextFetch,
): Effect.Effect<SitemapRead> =>
  Effect.map(fetchText(url), (result): SitemapRead => {
    if (Result.isFailure(result)) {
      return { kind: "done", state: addReason(state, "sitemap_discovery_failed") };
    }
    const { status, body } = result.success;
    if (status === 404 || status === 410) {
      return { kind: "done", state };
    }
    if (status !== 200 || bodySize(body) > maxBodyBytes) {
      return { kind: "done", state: addReason(state, "sitemap_discovery_failed") };
    }
    const document = parseDocument(body);
    const found = Arr.take(find(document, "loc"), state.discoveredLimit + 1);
    const bounded = discoveryBound(state, found.length, "sitemap_location_limit");
    const locations = Arr.map(Arr.take(found, bounded.discoveredLimit), (element) => text(element));
    if (find(document, "sitemapindex").length > 0) {
      return { kind: "index", locations, state: bounded };
    }
    if (find(document, "urlset").length > 0) {
      return { kind: "done", state: addUrls(bounded, locations, bounded.target) };
    }
    return { kind: "done", state: addReason(bounded, "sitemap_invalid") };
  });

/** `load_sitemaps/4`: reads same-origin sitemaps once each, at most 8 documents. */
const loadSitemaps = (
  initial: CrawlState,
  urls: ReadonlyArray<string>,
  fetchText: TextFetch,
): Effect.Effect<CrawlState> =>
  Effect.gen(function* () {
    let state = initial;
    const pending = [...urls];
    const visited = new Set<string>();
    while (pending.length > 0 && state.robotsState !== "unavailable") {
      if (state.sitemapCount >= maxSitemaps) {
        return addReason({ ...state, truncated: true }, "sitemap_document_limit");
      }
      const url = pending.shift() ?? "";
      if (!sameOrigin(url, state.target)) {
        state = addReason(state, "external_sitemap_excluded");
      } else if (!visited.has(url)) {
        visited.add(url);
        const read = yield* readSitemap(
          { ...state, sitemapCount: state.sitemapCount + 1 },
          url,
          fetchText,
        );
        state = read.state;
        if (read.kind === "index") {
          pending.push(...read.locations);
        }
      }
    }
    return state;
  });

/** `new/3`: the first crawl state, from robots.txt and the same-origin sitemaps. */
export const startCrawl = (
  target: string,
  limit: number,
  fetchText: TextFetch,
): Effect.Effect<CrawlState> =>
  Effect.gen(function* () {
    const origin = extractBaseUrl(target);
    const robots = yield* readRobots(origin, fetchText);
    const state: CrawlState = {
      target,
      limit,
      discoveredLimit: limit * 5,
      queue: [target],
      seen: [target],
      rules: robots.rules,
      robotsState: robots.state,
      reasons: robots.reasons,
      truncated: false,
      scanned: 0,
      failed: 0,
      blocked: 0,
      sitemapCount: 0,
      excluded: 0,
    };
    return yield* loadSitemaps(
      state,
      Arr.dedupe([`${origin}/sitemap.xml`, ...robots.sitemaps]),
      fetchText,
    );
  });
