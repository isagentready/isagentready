/**
 * Port of `Isagentready.SiteAudits.Engine`: the bounded audit pipeline, cut
 * into steps that a workflow can run and repeat.
 *
 * - `prepareAudit` checks robots.txt before the first page body, follows
 *   only canonical redirects (`www.` and `http` to `https` on default
 *   ports), and reads robots.txt and the sitemaps of the final origin.
 * - `auditNextPage` audits one URL of the frontier and adds its links.
 * - `finishAudit` builds the report.
 *
 * Each step takes its input as data and returns its output as data. The
 * caller stores the output (`Runs.ts`), so a repeated step gives the same
 * kind of result and a restart continues at the last stored step.
 */
import { RequestRefused, type FetchError } from "@isagentready/scanner/fetch-errors";
import {
  Fetcher,
  OutboundTransport,
  type FetcherShape,
  type PageResult,
} from "@isagentready/scanner/fetcher";
import {
  extractBaseUrl,
  isHtmlDocument,
  parseRobotsBlocks,
  robotGroupForAgent,
} from "@isagentready/scanner/helpers";
import { origin as originOf, sameOrigin } from "@isagentready/scanner/origin";
import {
  maxDurationMillis,
  scan,
  type ScanResult,
  type ScanWithScoreOptions,
} from "@isagentready/scanner/scanner";
import { defaultPort, parseUri } from "@isagentready/scanner/uri";
import { downcase } from "@isagentready/scanner/elixir";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import {
  cached,
  eligibilityRefusal,
  makeAuditFetcher,
  newRunCache,
  type RunCache,
  robotsRefusal,
  type AuditRobots,
} from "./AuditFetcher.ts";
import {
  addLinks,
  addReason,
  auditAgent,
  type Coverage,
  type CrawlState,
  coverage,
  maxBodyBytes,
  nextUrl,
  normalizeCandidate,
  recordPage,
  startCrawl,
  type TextFetch,
} from "./Crawler.ts";
import { InvalidAuditUrl } from "./Errors.ts";
import { type AuditReport, buildReport, failedPage } from "./Report.ts";
import { categoryRecords } from "./PageRecord.ts";
import type { AuditPage } from "./ReportWire.ts";

/** `@default_timeout_ms`: the time budget of one audit. */
export const auditTimeoutMillis = 3_600_000;

/** `@maximum_pages`. */
const maximumPages = 500;

const infrastructureProbes = [
  "Constrained DNS-AID queries for the audited domain via https://dns.google/resolve",
];

/** The fixed facts of one audit run. */
export interface AuditContext {
  readonly requested: string;
  readonly target: string;
  readonly version: string;
  readonly deadline: number;
  readonly limit: number;
}

/** The result of the first step: a crawl to continue, or the report of an audit that cannot start. */
export type Prepared =
  | { readonly kind: "crawl"; readonly context: AuditContext; readonly crawl: CrawlState }
  | { readonly kind: "failed"; readonly report: AuditReport };

/** The network of an audit: the upstream fetcher and the scanner transport, both on the pinned transport. */
type Network = Fetcher | OutboundTransport;

const isoTime = (millis: number): string => DateTime.formatIso(DateTime.makeUnsafe(millis));

/** `failed_report/6`: the report of an audit that never reached its first page. */
const failedReport = (
  target: string,
  status: "blocked" | "failed",
  error: string,
  limit: number,
  version: string,
  coverageReason: string,
): Effect.Effect<AuditReport> =>
  Effect.map(Clock.currentTimeMillis, (now) => {
    const report: Coverage = {
      scanned: 0,
      failed: status === "failed" ? 1 : 0,
      blocked: status === "blocked" ? 1 : 0,
      discovered: 1,
      limit,
      truncated: false,
      reasons: [coverageReason],
      scope: "Discovery unavailable",
    };
    return buildReport({
      target,
      requested: target,
      pages: [failedPage(target, status, error)],
      coverage: report,
      version,
      auditedAt: isoTime(now),
      infrastructureProbes: [],
    });
  });

const crossOrigin = (): RequestRefused => new RequestRefused({ reason: "cross_origin_redirect" });

/** The host without `www.`, in lower case. */
const bareHost = (host: string | undefined): string => {
  const lowered = downcase(host ?? "");
  return Str.startsWith(lowered, "www.") ? Str.slice(lowered, 4) : lowered;
};

const onDefaultPort = (uri: ReturnType<typeof parseUri>): boolean =>
  uri.port === undefined || uri.port === defaultPort(uri.scheme ?? "");

/** A switch between `www.` and the bare host, or from `http` to `https`, on default ports. */
const canonicalSwitch = (requested: string, effective: string): boolean => {
  const from = parseUri(requested);
  const to = parseUri(effective);
  const scheme = from.scheme === to.scheme || (from.scheme === "http" && to.scheme === "https");
  return (
    bareHost(from.host) === bareHost(to.host) && scheme && onDefaultPort(from) && onDefaultPort(to)
  );
};

/** `canonical_policy/2`: the same origin, or the canonical form of the same host on a default port. */
const canonicalRefusal = (requested: string, effective: string): RequestRefused | undefined => {
  const query = parseUri(effective).query;
  if (originOf(effective) === undefined || (query !== undefined && query !== "")) {
    return crossOrigin();
  }
  return sameOrigin(requested, effective) || canonicalSwitch(requested, effective)
    ? undefined
    : crossOrigin();
};

const reasonOf = (error: FetchError | { readonly _tag: string }): string => {
  if ("reason" in error && typeof error.reason === "string") {
    return error.reason;
  }
  return Str.replace(error._tag, /^.*\//, "");
};

/** The robots decision input of an origin, read once per origin through the upstream fetcher. */
const robotsOf = (
  upstream: FetcherShape,
  known: Map<string, AuditRobots>,
  url: string,
  cache: RunCache,
): Effect.Effect<AuditRobots> => {
  const base = extractBaseUrl(url);
  const decided = known.get(base);
  if (decided !== undefined) {
    return Effect.succeed(decided);
  }
  const robotsUrl = `${base}/robots.txt`;
  return Effect.map(
    Effect.result(
      // The run keeps the answer, so the page scans do not read robots.txt again.
      cached(
        cache,
        cache.texts,
        robotsUrl,
        upstream.fetchText(robotsUrl, {
          redirectValidator: (to) => canonicalRefusal(robotsUrl, to),
        }),
      ),
    ),
    (result): AuditRobots => {
      const robots = robotsDecision(result);
      known.set(base, robots);
      return robots;
    },
  );
};

/** `initial_access/3`: a 4xx answer allows all, a text file gives rules, anything else is unavailable. */
const robotsDecision = (
  result: Result.Result<{ readonly status: number; readonly body: string }, FetchError>,
): AuditRobots => {
  if (Result.isFailure(result)) {
    return { state: "unavailable", rules: [] };
  }
  const { status, body } = result.success;
  if (status >= 400 && status <= 499) {
    return { state: "missing", rules: [] };
  }
  if (status !== 200 || body.length > maxBodyBytes || isHtmlDocument(body)) {
    return { state: "unavailable", rules: [] };
  }
  return {
    state: "available",
    rules: robotGroupForAgent(parseRobotsBlocks(body, "rfc9309"), auditAgent)[1],
  };
};

/**
 * `prepare/2`: the first page of the audit. robots.txt of each origin on the
 * way is read before the page body of that origin. When a redirect reaches
 * an origin whose robots.txt is not read yet, the request stops at that hop,
 * the step reads that robots.txt and requests the page again.
 */
const preparePage = (
  url: string,
  upstream: FetcherShape,
  cache: RunCache,
): Effect.Effect<PageResult, FetchError> =>
  Effect.gen(function* () {
    const known = new Map<string, AuditRobots>();
    const policy = (destination: string): RequestRefused | undefined | "unknown" => {
      const refusal = canonicalRefusal(url, destination) ?? eligibilityRefusal(destination, true);
      if (refusal !== undefined) {
        return refusal;
      }
      const robots = known.get(extractBaseUrl(destination));
      return robots === undefined ? "unknown" : robotsRefusal(robots, destination);
    };
    yield* robotsOf(upstream, known, url, cache);
    // A canonical redirect can reach at most four origins: http or https, with or without `www.`.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      let pending: string | undefined;
      const validator = (destination: string): RequestRefused | undefined => {
        const decision = policy(destination);
        if (decision === "unknown") {
          pending = destination;
          return new RequestRefused({ reason: "redirect_policy_failed" });
        }
        return decision;
      };
      const before = validator(url);
      if (before !== undefined) {
        return yield* before;
      }
      const result = yield* Effect.result(
        upstream.fetchPage(url, { redirectValidator: validator }),
      );
      const after = Result.isSuccess(result) ? validator(result.success.final_url) : undefined;
      if (pending !== undefined) {
        yield* robotsOf(upstream, known, pending, cache);
      } else if (Result.isFailure(result)) {
        return yield* result.failure;
      } else {
        return after === undefined ? result.success : yield* after;
      }
    }
    return yield* new RequestRefused({ reason: "redirect_policy_failed" });
  });

const resultOf = (
  fetch: Effect.Effect<
    {
      readonly status: number;
      readonly body: string;
      readonly content_type: string;
      readonly final_url: string;
      readonly headers: Readonly<Record<string, string>>;
    },
    FetchError
  >,
) => Effect.result(fetch);

/** The target of a valid audit request, or `null`. */
const auditTarget = (url: string, maxPages: number): string | null => {
  const validLimit = Number.isInteger(maxPages) && maxPages >= 1 && maxPages <= maximumPages;
  const target = normalizeCandidate(url, url);
  return validLimit && originOf(url) !== undefined ? target : null;
};

type FirstPageOutcome =
  | { readonly kind: "page"; readonly effective: string }
  | {
      readonly kind: "fail";
      readonly status: "blocked" | "failed";
      readonly error: string;
      readonly reason: string;
    };

const blockingReasons = ["robots_excluded", "robots_unavailable", "cross_origin_redirect"];

/** What the first page fetch means for the audit: the final URL, or the failed report it gives. */
const firstPageOutcome = (
  target: string,
  first: Option.Option<Result.Result<PageResult, FetchError>>,
): FirstPageOutcome => {
  if (Option.isNone(first)) {
    return {
      kind: "fail",
      status: "failed",
      error: "initialization_timeout",
      reason: "initialization_timeout",
    };
  }
  if (Result.isFailure(first.value)) {
    const reason = reasonOf(first.value.failure);
    return Arr.contains(blockingReasons, reason)
      ? { kind: "fail", status: "blocked", error: reason, reason }
      : { kind: "fail", status: "failed", error: reason, reason: "initial_fetch_failed" };
  }
  const finalUrl = first.value.success.final_url;
  const effective = finalUrl === "" ? target : finalUrl;
  return canonicalRefusal(target, effective) === undefined
    ? { kind: "page", effective }
    : {
        kind: "fail",
        status: "blocked",
        error: "cross_origin_redirect",
        reason: "initial_fetch_failed",
      };
};

/**
 * `run/2` up to the crawl: validates the options and the URL, reads the
 * first page and starts the crawl of the final origin. An audit that cannot
 * start gives a failed report, as Elixir does.
 */
export const prepareAudit = (input: {
  readonly url: string;
  readonly maxPages: number;
  readonly version: string;
  readonly timeoutMillis?: number;
  /** The cache of the run. The page steps of the run get the same cache. */
  readonly cache?: RunCache;
}): Effect.Effect<Prepared, InvalidAuditUrl, Network> =>
  Effect.gen(function* () {
    const cache = input.cache ?? newRunCache();
    const target = auditTarget(input.url, input.maxPages);
    if (target === null) {
      return yield* new InvalidAuditUrl();
    }
    const upstream = yield* Effect.service(Fetcher);
    const transport = yield* Effect.service(OutboundTransport);
    const deadline = (yield* Clock.currentTimeMillis) + (input.timeoutMillis ?? auditTimeoutMillis);
    const remaining = Effect.map(Clock.currentTimeMillis, (now) => Math.max(deadline - now, 1));
    const fail = (status: "blocked" | "failed", error: string, reason: string) =>
      Effect.map(
        failedReport(target, status, error, input.maxPages, input.version, reason),
        (report): Prepared => ({
          kind: "failed",
          report,
        }),
      );
    const first = yield* Effect.timeoutOption(
      Effect.result(preparePage(target, upstream, cache)),
      yield* remaining,
    );
    const outcome = firstPageOutcome(target, first);
    if (outcome.kind === "fail") {
      return yield* fail(outcome.status, outcome.error, outcome.reason);
    }
    const effective = outcome.effective;
    const scoped = makeAuditFetcher({
      upstream,
      transport,
      origin: extractBaseUrl(effective),
      robots: { state: "missing", rules: [] },
      cache,
    });
    const fetchText: TextFetch = (url) => resultOf(scoped.fetcher.fetchText(url));
    const crawl = yield* Effect.timeoutOption(
      startCrawl(effective, input.maxPages, fetchText),
      yield* remaining,
    );
    if (Option.isNone(crawl)) {
      // Elixir builds this report on the final origin (`run_scoped/9`).
      return yield* Effect.map(
        failedReport(
          effective,
          "failed",
          "page_timeout",
          input.maxPages,
          input.version,
          "discovery_timeout",
        ),
        (report): Prepared => ({ kind: "failed", report }),
      );
    }
    return {
      kind: "crawl",
      context: {
        requested: input.url,
        target: effective,
        version: input.version,
        deadline,
        limit: input.maxPages,
      },
      crawl: crawl.value,
    };
  });

/** The compact page record of a scan. */
const pageRecord = (url: string, result: ScanResult): AuditPage => ({
  url,
  status: "completed",
  overall_score: result.overall_score,
  letter_grade: result.letter_grade,
  surfaces: result.surface_classification.surfaces,
  categories: categoryRecords(result.categories),
  error: null,
});

/** `html_response?/1`. */
const htmlResponse = (page: PageResult): boolean => {
  const type = downcase(page.headers["content-type"] ?? "");
  return (
    Str.includes(type, "text/html") ||
    Str.includes(type, "application/xhtml+xml") ||
    (type === "" && Str.includes(downcase(page.body), "<html"))
  );
};

/** `audit_page/2`: the page record and the HTML of one crawl page, or the reason it failed. */
const auditPage = (
  url: string,
  context: AuditContext,
  robots: AuditRobots,
  scanOptions: Omit<ScanWithScoreOptions, "methodologyVersion">,
  cache: RunCache,
): Effect.Effect<{ readonly page: AuditPage; readonly html: string | null }, never, Network> =>
  Effect.gen(function* () {
    const scoped = makeAuditFetcher({
      upstream: yield* Effect.service(Fetcher),
      transport: yield* Effect.service(OutboundTransport),
      origin: extractBaseUrl(context.target),
      robots,
      cache,
    });
    scoped.markCrawlPage(url);
    const fetched = yield* Effect.result(scoped.fetcher.fetchPage(url));
    if (Result.isFailure(fetched)) {
      return { page: failedPage(url, "failed", reasonOf(fetched.failure)), html: null };
    }
    const page = fetched.success;
    if (page.status < 200 || page.status > 299 || !htmlResponse(page)) {
      return { page: failedPage(url, "failed", "non_html_or_unsuccessful_response"), html: null };
    }
    const scanned = yield* Effect.result(
      scan(url, { ...scanOptions, methodologyVersion: context.version }).pipe(
        Effect.provideService(Fetcher, scoped.fetcher),
      ),
    );
    return Result.isFailure(scanned)
      ? { page: failedPage(url, "failed", reasonOf(scanned.failure)), html: null }
      : { page: pageRecord(url, scanned.success), html: page.body };
  });

/** The result of one page step. */
export interface PageStep {
  readonly crawl: CrawlState;
  /** The page of this step, or `null` when the crawl ends without one. */
  readonly page: AuditPage | null;
  /** `true` when the crawl has no more pages to audit. */
  readonly done: boolean;
}

/** `scan_pages/5` for one page: the page limit, the deadline, robots, the audit, the links. */
export const auditNextPage = (input: {
  readonly context: AuditContext;
  readonly crawl: CrawlState;
  readonly scanOptions?: Omit<ScanWithScoreOptions, "methodologyVersion">;
  /** The cache of the run, from its first step. */
  readonly cache?: RunCache;
}): Effect.Effect<PageStep, never, Network> =>
  Effect.gen(function* () {
    const { context, crawl } = input;
    if (crawl.scanned + crawl.failed + crawl.blocked >= crawl.limit) {
      return { crawl, page: null, done: true };
    }
    const now = yield* Clock.currentTimeMillis;
    if (now >= context.deadline) {
      return { crawl: addReason(crawl, "time_limit"), page: null, done: true };
    }
    const next = nextUrl(crawl);
    if (next === null) {
      return { crawl, page: null, done: true };
    }
    if (!next.allowed) {
      return {
        crawl: recordPage(next.state, "blocked"),
        page: failedPage(next.url, "blocked", "robots_excluded"),
        done: false,
      };
    }
    const upstream = yield* Effect.service(Fetcher);
    const budget = Math.min(maxDurationMillis(upstream), Math.max(context.deadline - now, 1));
    const robots: AuditRobots = { state: crawl.robotsState, rules: crawl.rules };
    const audited = yield* Effect.timeoutOption(
      auditPage(next.url, context, robots, input.scanOptions ?? {}, input.cache ?? newRunCache()),
      budget,
    );
    const result = Option.getOrElse(audited, () => ({
      page: failedPage(next.url, "failed", "page_timeout"),
      html: null,
    }));
    const linked = result.html === null ? next.state : addLinks(next.state, result.html, next.url);
    return { crawl: recordPage(linked, result.page.status), page: result.page, done: false };
  });

/** The report of a finished crawl. */
export const finishAudit = (input: {
  readonly context: AuditContext;
  readonly crawl: CrawlState;
  readonly pages: ReadonlyArray<AuditPage>;
}): Effect.Effect<AuditReport> =>
  Effect.map(Clock.currentTimeMillis, (now) =>
    buildReport({
      target: input.context.target,
      requested: input.context.requested,
      pages: input.pages,
      coverage: coverage(input.crawl),
      version: input.context.version,
      auditedAt: isoTime(now),
      infrastructureProbes,
    }),
  );

/**
 * Records the next URL of the frontier as a failed page without a fetch.
 * The caller uses it when the runner stops on a page (a crash or the hard
 * deadline), so a hostile page cannot stop the crawl on every retry.
 */
export const skipNextPage = (crawl: CrawlState, reason: string): PageStep => {
  const next = nextUrl(crawl);
  if (next === null || crawl.scanned + crawl.failed + crawl.blocked >= crawl.limit) {
    return { crawl, page: null, done: true };
  }
  return {
    crawl: recordPage(next.state, "failed"),
    page: failedPage(next.url, "failed", reason),
    done: false,
  };
};
