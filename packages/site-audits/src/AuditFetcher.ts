/**
 * Port of `Isagentready.SiteAudits.Fetcher`: the fetcher that the scanner
 * uses while it audits one page.
 *
 * - Every request stays on the audited origin. The one exception is a
 *   constrained DNS-AID query of the audited domain to `dns.google`.
 * - A page request checks the robots rules of the audit agent before it
 *   starts and before each redirect, and a crawl page must stay a crawlable
 *   page through its redirects.
 * - A body over 2 MB is refused.
 * - Responses are cached for the whole audit run (`RunCache`), with a bound
 *   on entries and bytes. A site-level resource (robots.txt, a sitemap,
 *   llms.txt, a well-known file, the home page) is fetched once per run, not
 *   once per page. A crawl page itself is fetched for its own step.
 *
 * The robots rules come from the crawl state, which read robots.txt at the
 * start of the audit. The audit runner container keeps the run cache between
 * the steps of a run; a new container starts with an empty cache.
 */
import {
  type FetchError,
  RequestRefused,
  UnexpectedStatus,
} from "@isagentready/scanner/fetch-errors";
import {
  type CorsProbe,
  defaultFetcherConfig,
  type FetcherShape,
  type HeadersResult,
  type JsonResponse,
  type MarkdownResult,
  type PageResult,
  type TextResult,
  normalizeHeaders,
  type OutboundTransportShape,
  sanitizeTextBody,
} from "@isagentready/scanner/fetcher";
import { effectiveRobotAccess, type RobotRule } from "@isagentready/scanner/helpers";
import { origin as originOf, sameOrigin } from "@isagentready/scanner/origin";
import { auditUserAgent } from "@isagentready/scanner/identity";
import { parseUri } from "@isagentready/scanner/uri";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import type * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { utf8 } from "./Crypto.ts";
import { maxBodyBytes, normalizeCandidate, type RobotsState } from "./Crawler.ts";

/** The bounds of the cache of one run. A response over them is not kept, and a next use fetches it again. */
const maxCacheEntries = 4_096;
const maxCacheBytes = 48_000_000;

type Entries<A> = Map<string, Exit.Exit<A, FetchError>>;

/** The responses of one audit run, by request. One bound on entries and bytes covers all maps. */
export interface RunCache {
  readonly pages: Entries<PageResult>;
  readonly texts: Entries<TextResult>;
  readonly jsons: Entries<Schema.Json>;
  readonly jsonResponses: Entries<JsonResponse>;
  readonly markdowns: Entries<MarkdownResult>;
  readonly probes: Entries<CorsProbe>;
  readonly heads: Entries<HeadersResult>;
  readonly budget: { entries: number; bytes: number };
}

/** An empty cache for a new run. */
export const newRunCache = (): RunCache => ({
  pages: new Map(),
  texts: new Map(),
  jsons: new Map(),
  jsonResponses: new Map(),
  markdowns: new Map(),
  probes: new Map(),
  heads: new Map(),
  budget: { entries: 0, bytes: 0 },
});

/** The least that a result other than a body text counts. */
const minResultBytes = 64;

/**
 * The UTF-8 bytes of a JSON value as compact JSON text, without the bytes of escapes. The
 * loop has no recursion, so a site cannot overflow the stack with a deep nesting.
 */
const jsonBytes = (json: unknown): number => {
  const open: Array<unknown> = [json];
  let bytes = 0;
  while (open.length > 0) {
    const value = open.pop();
    if (typeof value === "string") {
      bytes += utf8(value).length + 2;
    } else if (Arr.isArray(value)) {
      bytes += 2 + Math.max(0, value.length - 1);
      for (const item of value) {
        open.push(item);
      }
    } else if (Predicate.isReadonlyObject(value)) {
      const fields = Record.toEntries(value);
      bytes += 2 + Math.max(0, fields.length - 1);
      for (const [key, item] of fields) {
        bytes += utf8(key).length + 3;
        open.push(item);
      }
    } else {
      bytes += String(value).length;
    }
  }
  return bytes;
};

/** The bytes that a result counts: its body text, or its JSON value. A failure counts none. */
const sizeOf = <A>(
  cache: RunCache,
  entries: Entries<A>,
  exit: Exit.Exit<A, FetchError>,
): number => {
  if (Exit.isFailure(exit)) {
    return 0;
  }
  const value: unknown = exit.value;
  if (entries === cache.jsons) {
    return Math.max(minResultBytes, jsonBytes(value));
  }
  if (typeof value !== "object" || value === null || !("body" in value)) {
    return minResultBytes;
  }
  return typeof value.body === "string"
    ? utf8(value.body).length
    : Math.max(minResultBytes, jsonBytes(value.body));
};

/** Keeps a result in the cache when the bound allows it. */
const remember = <A>(
  cache: RunCache,
  entries: Entries<A>,
  key: string,
  exit: Exit.Exit<A, FetchError>,
) => {
  const bytes = sizeOf(cache, entries, exit);
  const fits =
    cache.budget.entries < maxCacheEntries && cache.budget.bytes + bytes <= maxCacheBytes;
  if (fits && !entries.has(key)) {
    entries.set(key, exit);
    cache.budget.entries += 1;
    cache.budget.bytes += bytes;
  }
};

/** Drops a kept result and gives its share of the bound back. */
const forget = <A>(cache: RunCache, entries: Entries<A>, key: string) => {
  const known = entries.get(key);
  if (known !== undefined) {
    entries.delete(key);
    cache.budget.entries -= 1;
    cache.budget.bytes -= sizeOf(cache, entries, known);
  }
};

/** A cached request: the kept result, or the request, whose result is then kept. */
export const cached = <A>(
  cache: RunCache,
  entries: Entries<A>,
  key: string,
  request: Effect.Effect<A, FetchError>,
): Effect.Effect<A, FetchError> =>
  Effect.suspend(() => {
    const known = entries.get(key);
    return (
      known ??
      Effect.onExit(request, (exit) => Effect.sync(() => remember(cache, entries, key, exit)))
    );
  });

/** The robots decision input of the audited origin. */
export interface AuditRobots {
  readonly state: RobotsState;
  readonly rules: ReadonlyArray<RobotRule>;
}

type Refusal = RequestRefused["reason"];

const refuse = (reason: Refusal): RequestRefused => new RequestRefused({ reason });

/** `initial_access/3` with the rules of the crawl state. */
export const robotsRefusal = (robots: AuditRobots, url: string): RequestRefused | undefined => {
  switch (robots.state) {
    case "missing":
      return undefined;
    case "unavailable":
      return refuse("robots_unavailable");
    case "available":
      return effectiveRobotAccess(robots.rules, parseUri(url).path ?? "/") === "allow"
        ? undefined
        : refuse("robots_excluded");
  }
};

/** `page_eligibility/3`: a crawl page must stay a crawlable page. */
export const eligibilityRefusal = (
  destination: string,
  crawl: boolean,
): RequestRefused | undefined =>
  !crawl || normalizeCandidate(destination, destination) !== null
    ? undefined
    : refuse("excluded_crawl_redirect");

/**
 * `resolver_query?/3`: a DNS-AID query of the audited domain to
 * `https://dns.google/resolve`, with only `name` and `type`.
 */
const isResolverEndpoint = (url: string): boolean => {
  const uri = parseUri(url);
  return Arr.every(
    [
      uri.scheme === "https",
      uri.host === "dns.google",
      uri.path === "/resolve",
      uri.userinfo === undefined,
      uri.port === undefined || uri.port === 443,
    ],
    (check) => check,
  );
};

/** The query of a resolver URL: exactly `name` and `type`, a DNS-AID name of the domain and `SVCB` or `TXT`. */
const isAgentQuery = (query: URLSearchParams, domain: string): boolean => {
  const keys = Arr.sort([...query.keys()], Order.String);
  const names = Arr.map(["_index", "_mcp", "_a2a"], (label) => `${label}._agents.${domain}`);
  return (
    Arr.join(keys, ",") === "name,type" &&
    Arr.contains(names, query.get("name") ?? "") &&
    Arr.contains(["SVCB", "TXT"], query.get("type") ?? "")
  );
};

const isResolverQuery = (url: string, auditOrigin: string): boolean => {
  const host = originOf(auditOrigin)?.host;
  if (host === undefined || !isResolverEndpoint(url)) {
    return false;
  }
  const domain = Str.startsWith(host, "www.") ? Str.slice(host, 4) : host;
  return isAgentQuery(new URLSearchParams(parseUri(url).query ?? ""), domain);
};

const bodySize = (body: string): number =>
  body.length > maxBodyBytes ? body.length : new TextEncoder().encode(body).length;

/** `validate_body/1`. */
const checkBody = <A extends { readonly body: unknown }>(
  response: A,
): Effect.Effect<A, FetchError> =>
  typeof response.body === "string" && bodySize(response.body) > maxBodyBytes
    ? Effect.fail(refuse("invalid_or_oversized_body"))
    : Effect.succeed(response);

/** `validate_response/2`: the response must end on the origin of the request. */
const checkResponse = <A extends { readonly body: unknown; readonly final_url: string }>(
  url: string,
  response: A,
): Effect.Effect<A, FetchError> =>
  response.final_url !== "" && !sameOrigin(url, response.final_url)
    ? Effect.fail(refuse("cross_origin_redirect"))
    : checkBody(response);

/** The fetcher of one page step, and the call that marks a URL as a crawl page. */
interface AuditFetcher {
  readonly fetcher: FetcherShape;
  readonly markCrawlPage: (url: string) => void;
}

/** Builds the fetcher of one page step on the upstream fetcher and the scanner transport. */
export const makeAuditFetcher = (input: {
  readonly upstream: FetcherShape;
  readonly transport: OutboundTransportShape;
  readonly origin: string;
  readonly robots: AuditRobots;
  /** The cache of the run. Without one, the fetcher caches for itself only. */
  readonly cache?: RunCache;
}): AuditFetcher => {
  const { upstream, transport, robots } = input;
  const cache = input.cache ?? newRunCache();
  const auditOrigin = input.origin;
  const crawlPages = new Set<string>();

  const cacheOf =
    <A>(entries: Entries<A>) =>
    (key: string, request: Effect.Effect<A, FetchError>): Effect.Effect<A, FetchError> =>
      cached(cache, entries, key, request);
  const texts = cacheOf(cache.texts);
  const jsons = cacheOf(cache.jsons);
  const jsonResponses = cacheOf(cache.jsonResponses);
  const markdowns = cacheOf(cache.markdowns);
  const probes = cacheOf(cache.probes);
  const heads = cacheOf(cache.heads);

  /**
   * A crawl page is fetched once for its own step with the crawl policy, and
   * its answer replaces a kept answer. Any other page request reads the cache.
   */
  const fresh = new Set<string>();
  const pages = (url: string, request: Effect.Effect<PageResult, FetchError>) => {
    if (!crawlPages.has(url) || fresh.has(url)) {
      return cached(cache, cache.pages, url, request);
    }
    fresh.add(url);
    forget(cache, cache.pages, url);
    return cached(cache, cache.pages, url, request);
  };

  const inScope = (url: string): Effect.Effect<void, FetchError> =>
    sameOrigin(url, auditOrigin)
      ? Effect.void
      : Effect.fail(refuse("cross_origin_or_missing_audit_scope"));

  /** The policy of `scoped_page/2` for a destination of a page request. */
  const pagePolicy =
    (crawl: boolean) =>
    (destination: string): RequestRefused | undefined =>
      !sameOrigin(auditOrigin, destination)
        ? refuse("cross_origin_redirect")
        : (eligibilityRefusal(destination, crawl) ?? robotsRefusal(robots, destination));

  const fetchPage = (url: string) =>
    Effect.andThen(
      inScope(url),
      pages(
        url,
        Effect.gen(function* () {
          const policy = pagePolicy(crawlPages.has(url));
          const before = policy(url);
          if (before !== undefined) {
            return yield* before;
          }
          const page = yield* upstream.fetchPage(url, { redirectValidator: policy });
          const after = policy(page.final_url);
          if (after !== undefined) {
            return yield* after;
          }
          return yield* checkResponse(url, page);
        }),
      ),
    );

  const fetchText = (url: string) =>
    Effect.andThen(
      inScope(url),
      texts(
        url,
        Effect.flatMap(upstream.fetchTextSameOrigin(url), (response) =>
          checkResponse(url, response),
        ),
      ),
    );

  const fetchJsonResponse: FetcherShape["fetchJsonResponse"] = (url, accept) =>
    Effect.andThen(
      inScope(url),
      jsonResponses(
        accept === undefined ? url : accept + "\u0000" + url,
        Effect.flatMap(upstream.fetchJsonResponse(url, accept), (response) =>
          checkResponse(url, response),
        ),
      ),
    );

  const exchange = (
    url: string,
    method: "GET" | "HEAD",
    headers: ReadonlyArray<readonly [string, string]>,
  ) =>
    transport.exchange({
      url,
      method,
      headers: [["user-agent", auditUserAgent], ...headers],
      body: undefined,
      sameOrigin: url,
      redirectValidator: undefined,
      connectTimeoutMillis: defaultFetcherConfig.connectTimeoutMillis,
      receiveTimeoutMillis: defaultFetcherConfig.receiveTimeoutMillis,
      totalTimeoutMillis: upstream.totalTimeoutMillis,
      maxBodySize: maxBodyBytes,
      maxRedirects: defaultFetcherConfig.maxRedirects,
      maxRetries: 0,
      allowHttpsDowngrade: false,
    });

  const fetcher: FetcherShape = {
    supports: () => true,
    fetchPage: (url) => fetchPage(url),
    fetchPageSameOrigin: fetchPage,
    fetchPageSameSite: (url) => fetchPage(url),
    fetchText: (url) => fetchText(url),
    fetchTextSameOrigin: fetchText,
    fetchJson: (url) =>
      sameOrigin(url, auditOrigin) || isResolverQuery(url, auditOrigin)
        ? jsons(
            url,
            Effect.flatMap(upstream.fetchJsonResponse(url), (response) =>
              response.status >= 200 && response.status <= 299
                ? Effect.succeed(response.body)
                : Effect.fail(new UnexpectedStatus({ status: response.status })),
            ),
          )
        : Effect.fail(refuse("cross_origin_or_missing_audit_scope")),
    fetchJsonResponse,
    fetchMarkdown: (url) =>
      Effect.andThen(
        inScope(url),
        markdowns(
          url,
          Effect.map(
            exchange(url, "GET", [["accept", "text/markdown, text/plain;q=0.8, */*;q=0.1"]]),
            (response): MarkdownResult => {
              const headers = normalizeHeaders(response.headers);
              return {
                body: sanitizeTextBody(response.body),
                status: response.status,
                content_type: headers["content-type"] ?? "",
                vary: headers["vary"] ?? "",
              };
            },
          ),
        ),
      ),
    fetchCorsProbe: (url, options) =>
      Effect.andThen(
        inScope(url),
        probes(
          `${url}\u0000${options.origin}\u0000${options.method}\u0000${Arr.join(
            Arr.map(options.headers, ([name, value]) => `${name}:${value}`),
            "\n",
          )}`,
          upstream.fetchCorsProbe(url, options),
        ),
      ),
    postJson: (url, payload, options) =>
      Effect.andThen(inScope(url), upstream.postJson(url, payload, options)),
    fetchHeaders: (url) =>
      Effect.andThen(
        inScope(url),
        heads(
          url,
          Effect.map(exchange(url, "HEAD", []), (response): HeadersResult => ({
            status: response.status,
            headers: normalizeHeaders(response.headers),
          })),
        ),
      ),
    tcpReachable: (url) =>
      sameOrigin(url, auditOrigin) ? upstream.tcpReachable(url) : Effect.succeed(false),
    totalTimeoutMillis: upstream.totalTimeoutMillis,
  };

  return { fetcher, markCrawlPage: (url) => crawlPages.add(url) };
};
