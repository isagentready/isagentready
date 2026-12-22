/**
 * The rules of the audit engine service. The tests cover the run cache in the
 * runner, the wire schema of a crawl and the bound checks of a runner answer.
 */
import { describe, expect, it } from "@effect/vitest";
import type { Checker } from "@isagentready/scanner/checker";
import { Fetcher } from "@isagentready/scanner/fetcher";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  AuditEngine,
  CrawlStateWire,
  localAuditEngine,
  pageStepRefusal,
  type PrepareInput,
  preparedRefusal,
} from "../src/AuditEngine.ts";
import type { CrawlState } from "../src/Crawler.ts";
import type { AuditContext, PageStep } from "../src/Engine.ts";
import { buildReport, failedPage } from "../src/Report.ts";
import { fakeCheckers, fakeTraining, makeNetwork } from "./support/network.ts";

const html = (body: string) => ({
  body: `<!doctype html><html lang='en'><head><title>Fixture</title></head><body><main><h1>Page</h1>${body}</main></body></html>`,
  contentType: "text/html",
});

/** A checker that reads llms.txt on each page, as a real checker reads a site-level file. */
const llmsChecker: Checker = {
  category: "discovery",
  check: (input) =>
    Effect.gen(function* () {
      yield* Effect.result((yield* Fetcher).fetchText(`${new URL(input.url).origin}/llms.txt`));
      return { category: "discovery", score: 1, max_score: 1, checkpoints: [] };
    }),
};

const input: PrepareInput = {
  url: "https://example.com/",
  maxPages: 10,
  version: "2026-10-30",
  timeoutMillis: 60_000,
};

const context: AuditContext = {
  requested: input.url,
  target: input.url,
  version: input.version,
  deadline: 60_000,
  limit: 10,
};

/** A crawl after its first step: no attempted page yet. */
const fresh: CrawlState = {
  target: "https://example.com/",
  limit: 10,
  discoveredLimit: 50,
  queue: ["https://example.com/", "https://example.com/one"],
  seen: ["https://example.com/", "https://example.com/one"],
  rules: [["disallow", "/private"]],
  robotsState: "available",
  reasons: [],
  truncated: false,
  scanned: 0,
  failed: 0,
  blocked: 0,
  sitemapCount: 0,
  excluded: 0,
};

/** The URLs `https://example.com/p<index>` for `count` indexes. */
const urls = (count: number): ReadonlyArray<string> =>
  Array.from({ length: count }, (_, index) => `https://example.com/p${index}`);

/** A step that attempts the next URL of `before` with `status`, then applies `patch`. */
const stepOf = (
  before: CrawlState,
  status: "blocked" | "failed",
  patch: Partial<CrawlState> = {},
): PageStep => ({
  crawl: {
    ...before,
    queue: before.queue.slice(1),
    [status]: before[status] + 1,
    ...patch,
  },
  page: failedPage(before.queue[0] ?? "", status, "robots_excluded"),
  done: false,
});

describe("the cache of a run in the audit runner", () => {
  it.effect("keeps the cache for the steps of a run and starts a new one for another run", () => {
    const network = makeNetwork({
      "https://example.com/": html('<a href="/one">one</a>'),
      "https://example.com/one": html("<p>one</p>"),
      "https://example.com/llms.txt": { body: "# Example", contentType: "text/plain" },
    });
    const llmsReads = () =>
      Arr.filter(network.requests, (url) => url === "https://example.com/llms.txt").length;
    return Effect.gen(function* () {
      const engine = yield* AuditEngine;
      const prepared = yield* engine.prepare(input);
      if (prepared.kind !== "crawl") {
        return yield* Effect.die("expected a crawl");
      }
      const first = yield* engine.nextPage({ context: prepared.context, crawl: prepared.crawl });
      yield* engine.nextPage({ context: prepared.context, crawl: first.crawl });
      expect(llmsReads()).toBe(1);
      // Another run of the same target has another deadline.
      const other = { ...prepared.context, deadline: prepared.context.deadline + 1 };
      yield* engine.nextPage({ context: other, crawl: prepared.crawl });
      expect(llmsReads()).toBe(2);
    }).pipe(
      Effect.provide(
        localAuditEngine({ checkers: [llmsChecker], trainingExposure: fakeTraining }).pipe(
          Layer.provide(network.layer),
        ),
      ),
    );
  });

  it.effect("audits a page step that comes before any first step in the runner", () =>
    Effect.gen(function* () {
      const step = yield* (yield* AuditEngine).nextPage({ context, crawl: fresh });
      expect(step.page).toMatchObject({ url: "https://example.com/", status: "completed" });
    }).pipe(
      Effect.provide(
        localAuditEngine({ checkers: fakeCheckers, trainingExposure: fakeTraining }).pipe(
          Layer.provide(makeNetwork({ "https://example.com/": html("<p>home</p>") }).layer),
        ),
      ),
    ),
  );
});

describe("the wire of a crawl", () => {
  it.effect("decodes each robots state and each rule directive", () =>
    Effect.gen(function* () {
      for (const robotsState of ["missing", "available", "unavailable"] as const) {
        const crawl: CrawlState = {
          ...fresh,
          robotsState,
          rules: [
            ["allow", "/public"],
            ["disallow", "/private"],
          ],
        };
        expect(yield* Schema.decodeEffect(CrawlStateWire)(crawl)).toEqual(crawl);
      }
    }),
  );
});

describe("the bound check of a first step", () => {
  const report = (pages: number, limit: number) =>
    buildReport({
      target: input.url,
      requested: input.url,
      pages: Arr.map(urls(pages), (url) => failedPage(url, "blocked", "robots_excluded")),
      coverage: {
        scanned: 0,
        failed: 0,
        blocked: pages,
        discovered: pages,
        limit,
        truncated: false,
        reasons: [],
        scope: "Discovery unavailable",
      },
      version: input.version,
      auditedAt: "2026-12-22T00:00:00Z",
      infrastructureProbes: [],
    });

  it("accepts a failed report of at most one page with the page limit of the order", () => {
    expect(preparedRefusal(input, { kind: "failed", report: report(0, 10) })).toBeNull();
    expect(preparedRefusal(input, { kind: "failed", report: report(1, 10) })).toBeNull();
    expect(preparedRefusal(input, { kind: "failed", report: report(2, 10) })).toBe(
      "failed_report_out_of_bounds",
    );
    expect(preparedRefusal(input, { kind: "failed", report: report(1, 500) })).toBe(
      "failed_report_out_of_bounds",
    );
  });

  it("refuses a crawl that changes one fact of the order", () => {
    expect(preparedRefusal(input, { kind: "crawl", context, crawl: fresh })).toBeNull();
    for (const [changedContext, changedCrawl] of [
      [{ ...context, limit: 11 }, fresh],
      [{ ...context, version: "2027-01" }, fresh],
      [{ ...context, requested: "https://example.com/other" }, fresh],
      [{ ...context, target: "https://example.com/other" }, fresh],
      [context, { ...fresh, limit: 11 }],
      [context, { ...fresh, discoveredLimit: 51 }],
    ] as const) {
      expect(
        preparedRefusal(input, { kind: "crawl", context: changedContext, crawl: changedCrawl }),
      ).toBe("crawl_out_of_bounds");
    }
  });

  it("keeps the lists and the counters of a crawl inside its bounds", () => {
    const check = (crawl: CrawlState) => preparedRefusal(input, { kind: "crawl", context, crawl });
    const longest = `https://example.com/${Str.repeat("a", 2048 - 20)}`;
    expect(check({ ...fresh, seen: urls(50), queue: urls(50) })).toBeNull();
    expect(check({ ...fresh, seen: [longest], queue: [longest] })).toBeNull();
    for (const crawl of [
      { ...fresh, seen: urls(51), queue: urls(51) },
      { ...fresh, queue: urls(3) },
      { ...fresh, seen: [`${longest}b`], queue: [] },
      { ...fresh, scanned: -1, failed: 1 },
      { ...fresh, failed: -1, blocked: 1 },
      { ...fresh, blocked: -1, scanned: 1 },
    ]) {
      expect(check(crawl)).toBe("crawl_out_of_bounds");
    }
  });
});

describe("the bound check of a page step", () => {
  it("accepts a blocked page and the last attempted page of the limit", () => {
    expect(pageStepRefusal(fresh, stepOf(fresh, "blocked"))).toBeNull();
    const last = { ...fresh, limit: 2, discoveredLimit: 10, scanned: 1, queue: fresh.queue };
    expect(pageStepRefusal(last, stepOf(last, "failed"))).toBeNull();
    const full = { ...last, scanned: 2 };
    expect(pageStepRefusal(full, stepOf(full, "failed"))).toBe("page_step_out_of_bounds");
  });

  it("accepts a step without a page only when it attempts no page", () => {
    const end = { ...fresh, reasons: ["time_limit"] };
    expect(pageStepRefusal(fresh, { crawl: end, page: null, done: true })).toBeNull();
    expect(pageStepRefusal(fresh, { crawl: { ...end, failed: 1 }, page: null, done: true })).toBe(
      "page_step_out_of_bounds",
    );
  });

  it("refuses a step that changes the target, the discovery limit or a robots rule", () => {
    for (const patch of [
      { target: "https://example.com/one" },
      { discoveredLimit: 5000 },
      { rules: [...fresh.rules, ["disallow", "/admin"] as const] },
      { rules: [["allow", "/private"] as const] },
      { rules: [["disallow", "/privat"] as const] },
    ]) {
      expect(pageStepRefusal(fresh, stepOf(fresh, "blocked", patch))).toBe(
        "page_step_out_of_bounds",
      );
    }
  });
});
