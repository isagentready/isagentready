/**
 * The network part of an audit step as a service.
 *
 * `Runs.ts` reads and writes the crawl in D1 and R2. The network part of a
 * step (the first page and the discovery, or one page scan) runs where the
 * pinned outbound transport runs: in the audit runner container. The Worker
 * supplies a layer that calls the container; tests and the container use
 * `localAuditEngine`.
 *
 * The container reads hostile pages. Its answer is data from outside: the
 * Worker decodes it with the schemas of this module and refuses an answer
 * that changes a bound of the crawl (`preparedRefusal`, `pageStepRefusal`).
 */
import { Fetcher, OutboundTransport } from "@isagentready/scanner/fetcher";
import { sameOrigin } from "@isagentready/scanner/origin";
import type { ScanWithScoreOptions } from "@isagentready/scanner/scanner";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type { CrawlState } from "./Crawler.ts";
import { newRunCache, type RunCache } from "./AuditFetcher.ts";
import { utf8 } from "./Crypto.ts";
import {
  type AuditContext,
  auditNextPage,
  type PageStep,
  type Prepared,
  prepareAudit,
} from "./Engine.ts";
import type { AuditEngineUnavailable, InvalidAuditUrl } from "./Errors.ts";
import { AuditPage, AuditReportWire } from "./ReportWire.ts";

/** The input of the first step of an audit. */
export interface PrepareInput {
  readonly url: string;
  readonly maxPages: number;
  readonly version: string;
  readonly timeoutMillis: number;
}

/** The input of one page step. */
export interface NextPageInput {
  readonly context: AuditContext;
  readonly crawl: CrawlState;
}

export interface AuditEngineShape {
  readonly prepare: (
    input: PrepareInput,
  ) => Effect.Effect<Prepared, InvalidAuditUrl | AuditEngineUnavailable>;
  readonly nextPage: (input: NextPageInput) => Effect.Effect<PageStep, AuditEngineUnavailable>;
}

export class AuditEngine extends Context.Service<AuditEngine, AuditEngineShape>()(
  "@isagentready/site-audits/AuditEngine",
) {}

/** The engine on a local network: the audit runner container and the tests. */
export const localAuditEngine = (
  scanOptions: Omit<ScanWithScoreOptions, "methodologyVersion"> = {},
): Layer.Layer<AuditEngine, never, Fetcher | OutboundTransport> =>
  Layer.effect(
    AuditEngine,
    Effect.gen(function* () {
      const network = Context.make(Fetcher, yield* Fetcher).pipe(
        Context.add(OutboundTransport, yield* OutboundTransport),
      );
      // The cache of the current run. The runner container serves one run, and its
      // steps come one after the other; a new run (a new deadline) gets a new cache.
      const run = yield* Ref.make<{ readonly key: string; readonly cache: RunCache } | null>(null);
      const keyOf = (context: AuditContext): string => `${context.target}\u0000${context.deadline}`;
      const cacheFor = (context: AuditContext) =>
        Ref.modify(run, (current) => {
          if (current !== null && current.key === keyOf(context)) {
            return [current.cache, current] as const;
          }
          const fresh = { key: keyOf(context), cache: newRunCache() };
          return [fresh.cache, fresh] as const;
        });
      return AuditEngine.of({
        prepare: (input) => {
          const cache = newRunCache();
          return Effect.provideContext(prepareAudit({ ...input, cache }), network).pipe(
            Effect.tap((prepared) =>
              Ref.set(
                run,
                prepared.kind === "crawl" ? { key: keyOf(prepared.context), cache } : null,
              ),
            ),
          );
        },
        nextPage: (input) =>
          Effect.flatMap(cacheFor(input.context), (cache) =>
            Effect.provideContext(auditNextPage({ ...input, scanOptions, cache }), network),
          ),
      });
    }),
  );

const Rule = Schema.Tuple([Schema.Literals(["allow", "disallow"]), Schema.String]);

/** `CrawlState` on the wire. */
export const CrawlStateWire = Schema.Struct({
  target: Schema.String,
  limit: Schema.Int,
  discoveredLimit: Schema.Int,
  queue: Schema.Array(Schema.String),
  seen: Schema.Array(Schema.String),
  rules: Schema.Array(Rule),
  robotsState: Schema.Literals(["missing", "available", "unavailable"]),
  reasons: Schema.Array(Schema.String),
  truncated: Schema.Boolean,
  scanned: Schema.Int,
  failed: Schema.Int,
  blocked: Schema.Int,
  sitemapCount: Schema.Int,
  excluded: Schema.Int,
});

/** `AuditContext` on the wire. */
export const AuditContextWire = Schema.Struct({
  requested: Schema.String,
  target: Schema.String,
  version: Schema.String,
  deadline: Schema.Int,
  limit: Schema.Int,
});

/** `Prepared` on the wire. */
export const PreparedWire = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("crawl"),
    context: AuditContextWire,
    crawl: CrawlStateWire,
  }),
  Schema.Struct({ kind: Schema.Literal("failed"), report: AuditReportWire }),
]);

/** `PageStep` on the wire. */
export const PageStepWire = Schema.Struct({
  crawl: CrawlStateWire,
  page: Schema.NullOr(AuditPage),
  done: Schema.Boolean,
});

const maxUrlBytes = 2048;

const attempted = (crawl: CrawlState): number => crawl.scanned + crawl.failed + crawl.blocked;

const validUrls = (target: string, urls: ReadonlyArray<string>): boolean =>
  Arr.every(urls, (url) => utf8(url).length <= maxUrlBytes && sameOrigin(target, url));

/** The same robots rules in the same order. */
const sameRules = (left: CrawlState["rules"], right: CrawlState["rules"]): boolean =>
  left.length === right.length &&
  Arr.every(left, ([directive, pattern], index) => {
    const other = right[index];
    return other !== undefined && other[0] === directive && other[1] === pattern;
  });

/** The fields of a crawl that only the first step sets. */
const sameBounds = (before: CrawlState, after: CrawlState): boolean =>
  after.target === before.target &&
  after.limit === before.limit &&
  after.discoveredLimit === before.discoveredLimit &&
  after.robotsState === before.robotsState &&
  sameRules(before.rules, after.rules);

/** A crawl whose lists and counters stay inside its bounds. */
const crawlInBounds = (crawl: CrawlState): boolean =>
  crawl.seen.length <= crawl.discoveredLimit &&
  crawl.queue.length <= crawl.seen.length &&
  attempted(crawl) <= crawl.limit &&
  crawl.scanned >= 0 &&
  crawl.failed >= 0 &&
  crawl.blocked >= 0 &&
  validUrls(crawl.target, crawl.seen);

/**
 * Why the answer of a first step is not acceptable, or `null`. The answer
 * must keep the page limit, the methodology and the requested URL of the
 * order, and start with no attempted page.
 */
export const preparedRefusal = (input: PrepareInput, prepared: Prepared): string | null => {
  if (prepared.kind === "failed") {
    const { report } = prepared;
    return report.pages.length <= 1 && report.coverage.limit === input.maxPages
      ? null
      : "failed_report_out_of_bounds";
  }
  const { context, crawl } = prepared;
  const valid =
    context.limit === input.maxPages &&
    context.version === input.version &&
    context.requested === input.url &&
    context.target === crawl.target &&
    crawl.limit === input.maxPages &&
    crawl.discoveredLimit === input.maxPages * 5 &&
    attempted(crawl) === 0 &&
    crawlInBounds(crawl);
  return valid ? null : "crawl_out_of_bounds";
};

/**
 * Why the answer of a page step is not acceptable, or `null`. A page step
 * keeps the bounds, keeps the known URLs as a prefix, attempts at most the
 * next URL of the frontier and records it once.
 */
export const pageStepRefusal = (before: CrawlState, step: PageStep): string | null => {
  const after = step.crawl;
  const added = attempted(after) - attempted(before);
  const prefix = Arr.every(before.seen, (url, index) => after.seen[index] === url);
  const pageMatches =
    step.page === null ? added === 0 : added === 1 && step.page.url === before.queue[0];
  const valid = sameBounds(before, after) && crawlInBounds(after) && prefix && pageMatches;
  return valid ? null : "page_step_out_of_bounds";
};

/** The time budget of one audit (`@default_timeout_ms`). */
export { auditTimeoutMillis } from "./Engine.ts";
