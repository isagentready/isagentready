/** Regression tests of the findings of the review of the site audits. */
import { describe, expect, it } from "@effect/vitest";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { ownerHash } from "../src/Access.ts";
import type { CrawlState } from "../src/Crawler.ts";
import { sha256, utf8 } from "../src/Crypto.ts";
import { auditNextPage, prepareAudit } from "../src/Engine.ts";
import { buildReport } from "../src/Report.ts";
import type { AuditPage } from "../src/ReportWire.ts";
import {
  auditStep,
  claimAuditRun,
  memoryReportStore,
  ReportStore,
  rescueAuditRuns,
  workflowStart,
} from "../src/Runs.ts";
import { auditLayer, firstAttempt } from "./support/layers.ts";
import { localAuditEngine } from "../src/AuditEngine.ts";
import { fakeCheckers, fakeTraining, makeNetwork, type Routes } from "./support/network.ts";

const owner = Str.repeat("r", 48);
const scanOptions = { checkers: fakeCheckers, trainingExposure: fakeTraining };

const purchase = (url: string) =>
  Effect.gen(function* () {
    const audits = yield* SiteAudits;
    const order = yield* audits.createOrder({
      url,
      ownerHash: yield* ownerHash(owner),
      plan: "standard",
      amountCents: 3900,
      currency: "eur",
      maxPages: 100,
    });
    yield* audits.attachCheckout(order.id, `cs_${order.id}`, "https://checkout.stripe.com/c/1");
    const event = yield* audits.applyEvent({
      kind: "paid",
      eventId: `evt_${order.id}`,
      checkoutId: `cs_${order.id}`,
      paymentIntentId: `pi_${order.id}`,
    });
    return Option.getOrThrow(event.run).id;
  });

const layerWith = (routes: Routes) =>
  Layer.mergeAll(
    auditLayer(),
    memoryReportStore,
    localAuditEngine(scanOptions).pipe(Layer.provideMerge(makeNetwork(routes).layer)),
  );

const html = (body: string) => ({
  body: `<!doctype html><html lang='en'><head><title>Fixture</title></head><body><main><h1>Page</h1>${body}</main></body></html>`,
  contentType: "text/html",
});

const twoSteps = (id: string) =>
  Effect.gen(function* () {
    yield* claimAuditRun(id, 1, 0);
    expect(yield* auditStep(firstAttempt(id))).toEqual({ kind: "continue" });
    expect(yield* auditStep(firstAttempt(id))).toEqual({ kind: "continue" });
  });

describe("storage limits of the crawl", () => {
  it.effect("excludes a link longer than 2 048 bytes and continues", () =>
    Effect.gen(function* () {
      const id = yield* purchase("https://example.com/");
      yield* twoSteps(id);
      const crawl = Option.getOrThrow(yield* (yield* SiteAudits).loadCrawl(id));
      expect(crawl.urls).toEqual(["https://example.com/"]);
      expect(crawl.run.progress).toMatchObject({ excluded_candidates: 1 });
    }).pipe(
      Effect.provide(
        layerWith({ "https://example.com/": html(`<a href="/${Str.repeat("a", 2100)}">long</a>`) }),
      ),
    ),
  );

  it.effect("excludes a sitemap URL longer than 2 048 bytes", () =>
    Effect.gen(function* () {
      const id = yield* purchase("https://example.com/");
      yield* twoSteps(id);
    }).pipe(
      Effect.provide(
        layerWith({
          "https://example.com/": html("<p>ok</p>"),
          "https://example.com/sitemap.xml": {
            body: `<urlset><url><loc>https://example.com/${Str.repeat("b", 2100)}</loc></url></urlset>`,
            contentType: "application/xml",
          },
        }),
      ),
    ),
  );

  it.effect("stores the rules of a large robots.txt with control characters", () =>
    Effect.gen(function* () {
      const id = yield* purchase("https://example.com/");
      yield* claimAuditRun(id, 1, 0);
      for (let step = 0; step < 3; step += 1) {
        expect(yield* auditStep(firstAttempt(id))).toEqual({ kind: "continue" });
      }
      // The third step reads the stored rules and blocks the linked page.
      const pages = yield* (yield* SiteAudits).crawlPages(id, 0);
      expect(pages[1]).toMatchObject({ url: "https://example.com/deny", status: "blocked" });
    }).pipe(
      Effect.provide(
        layerWith({
          "https://example.com/": html('<a href="/deny">deny</a>'),
          "https://example.com/robots.txt": {
            body: `User-agent: *\nDisallow: /deny\n${Str.repeat(`Disallow: /x${Str.repeat("\u0001", 990)}\n`, 500)}`,
            contentType: "text/plain",
          },
        }),
      ),
    ),
  );
});

describe("the claim of an attempt", () => {
  it.effect("claims the same attempt again without a second count", () =>
    Effect.gen(function* () {
      const id = yield* purchase("https://example.com/");
      const first = yield* claimAuditRun(id, 1, 0);
      const again = yield* claimAuditRun(id, 1, 0);
      expect([first.kind, again.kind]).toEqual(["claimed", "claimed"]);
      expect(again.kind === "claimed" ? again.run.attempts : 0).toBe(1);
    }).pipe(Effect.provide(layerWith({}))),
  );

  it.effect("runs a rescued run again and fails it after three attempts", () =>
    Effect.gen(function* () {
      const id = yield* purchase("https://example.com/");
      const audits = yield* SiteAudits;
      const start = workflowStart(Option.getOrThrow(yield* audits.getRunWithOrder(id)).run);
      expect([start.attempt, start.instanceId]).toEqual([1, `${id}-0-1`]);
      yield* claimAuditRun(id, start.attempt, 0);
      const outcomes: Array<string> = [];
      for (let pass = 0; pass < 4; pass += 1) {
        yield* TestClock.adjust("66 minutes");
        for (const restart of (yield* rescueAuditRuns).restart) {
          const claim = yield* claimAuditRun(
            restart.run.id,
            restart.attempt,
            restart.run.generation,
          );
          outcomes.push(`${claim.kind}:${restart.instanceId}`);
        }
      }
      expect(outcomes).toEqual([`claimed:${id}-0-2`, `claimed:${id}-0-3`]);
      expect(Option.getOrThrow(yield* audits.getRunWithOrder(id)).run.status).toBe("failed");
    }).pipe(Effect.provide(layerWith({}))),
  );
});

describe("a rescued run with stored steps", () => {
  const twoPageRoutes: Routes = {
    "https://example.com/": html('<a href="/next">next</a>'),
    "https://example.com/next": html("<p>ok</p>"),
  };

  it.effect("continues the crawl at the stored step", () =>
    Effect.gen(function* () {
      const id = yield* purchase("https://example.com/");
      yield* twoSteps(id);
      yield* TestClock.adjust("66 minutes");
      const { restart } = yield* rescueAuditRuns;
      expect(restart).toHaveLength(1);
      const first = Option.getOrThrow(Arr.head(restart));
      expect(first.attempt).toBe(2);
      const claim = yield* claimAuditRun(first.run.id, first.attempt, first.run.generation);
      expect(claim.kind).toBe("claimed");
      expect(yield* auditStep({ runId: id, generation: 0, attempt: 2 })).toEqual({
        kind: "continue",
      });
      const pages = yield* (yield* SiteAudits).crawlPages(id, 0);
      expect(pages).toMatchObject([
        { url: "https://example.com/" },
        { url: "https://example.com/next" },
      ]);
    }).pipe(Effect.provide(layerWith(twoPageRoutes))),
  );

  it.effect("ends the crawl 60 minutes after the claim of the new attempt", () =>
    Effect.gen(function* () {
      const id = yield* purchase("https://example.com/");
      yield* twoSteps(id);
      yield* TestClock.adjust("66 minutes");
      const { restart } = yield* rescueAuditRuns;
      expect(restart).toHaveLength(1);
      const first = Option.getOrThrow(Arr.head(restart));
      expect(first.attempt).toBe(2);
      const claim = yield* claimAuditRun(first.run.id, first.attempt, first.run.generation);
      expect(claim.kind).toBe("claimed");
      yield* TestClock.adjust("61 minutes");
      expect(yield* auditStep({ runId: id, generation: 0, attempt: 2 })).toEqual({
        kind: "finished",
        status: "completed",
      });
      const pages = yield* (yield* SiteAudits).crawlPages(id, 0);
      expect(pages).toMatchObject([{ url: "https://example.com/" }]);
    }).pipe(Effect.provide(layerWith(twoPageRoutes))),
  );

  it.effect("keeps the 60 minutes of the first attempt", () =>
    Effect.gen(function* () {
      const id = yield* purchase("https://example.com/");
      yield* twoSteps(id);
      yield* TestClock.adjust("61 minutes");
      expect(yield* auditStep(firstAttempt(id))).toEqual({
        kind: "finished",
        status: "completed",
      });
    }).pipe(Effect.provide(layerWith(twoPageRoutes))),
  );
});

describe("the stored report", () => {
  it.effect("keeps the first report of an attempt, so its digest matches D1", () =>
    Effect.gen(function* () {
      const store = yield* ReportStore;
      const first = yield* store.putOnce("run", { generation: 0, attempt: 1 }, "first");
      const second = yield* store.putOnce("run", { generation: 0, attempt: 1 }, "second");
      const retry = yield* store.putOnce("run", { generation: 1, attempt: 2 }, "retry");
      expect(second).toEqual(first);
      expect(first).toEqual({ report: "first", sha256: yield* sha256(utf8("first")) });
      expect(retry).toEqual({ report: "retry", sha256: yield* sha256(utf8("retry")) });
    }).pipe(Effect.provide(memoryReportStore)),
  );
});

describe("report parity", () => {
  it("rounds the site score as Float.round/2 does", () => {
    const pages: ReadonlyArray<AuditPage> = Arr.map(Arr.range(1, 20), (index) => ({
      url: `https://example.com/${index}`,
      status: "completed",
      overall_score: index <= 7 ? 73 : 72,
      letter_grade: "B",
      surfaces: [],
      categories: [],
      error: null,
    }));
    const report = buildReport({
      target: "https://example.com/",
      requested: "https://example.com/",
      pages,
      coverage: {
        scanned: 20,
        failed: 0,
        blocked: 0,
        discovered: 20,
        limit: 100,
        truncated: false,
        reasons: [],
        scope: "x",
      },
      version: "2026-10-30",
      auditedAt: "2026-12-02T00:00:00Z",
      infrastructureProbes: [],
    });
    expect(report.overall_score).toBe(72.3);
  });

  it.effect("names the error of a blocked page and of a first page that times out", () =>
    Effect.gen(function* () {
      const crawl: CrawlState = {
        target: "https://example.com/",
        limit: 10,
        discoveredLimit: 50,
        queue: ["https://example.com/private"],
        seen: ["https://example.com/", "https://example.com/private"],
        rules: [["disallow", "/private"]],
        robotsState: "available",
        reasons: [],
        truncated: false,
        scanned: 1,
        failed: 0,
        blocked: 0,
        sitemapCount: 0,
        excluded: 0,
      };
      const step = yield* auditNextPage({
        context: {
          requested: "https://example.com/",
          target: "https://example.com/",
          version: "2026-10-30",
          deadline: 10_000_000,
          limit: 10,
        },
        crawl,
      });
      expect(step.page?.error).toBe("robots_excluded");
      const fiber = yield* Effect.forkChild(
        prepareAudit({
          url: "https://example.com/",
          maxPages: 10,
          version: "2026-10-30",
          timeoutMillis: 1_000,
        }),
      );
      yield* TestClock.adjust("2 seconds");
      const prepared = yield* Fiber.join(fiber);
      expect(prepared.kind === "failed" ? prepared.report.pages[0]?.error : null).toBe(
        "initialization_timeout",
      );
    }).pipe(
      Effect.provide(
        makeNetwork({ "https://example.com/": { body: "<html></html>", delay: "10 seconds" } })
          .layer,
      ),
    ),
  );

  it.effect("names the final origin in the report of a discovery timeout", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        prepareAudit({
          url: "http://example.com/",
          maxPages: 10,
          version: "2026-10-30",
          timeoutMillis: 1_000,
        }),
      );
      yield* TestClock.adjust("2 seconds");
      const prepared = yield* Fiber.join(fiber);
      const report = prepared.kind === "failed" ? prepared.report : undefined;
      expect(report?.coverage.reasons).toEqual(["discovery_timeout"]);
      expect([report?.target_url, report?.pages[0]?.url]).toEqual([
        "https://example.com/",
        "https://example.com/",
      ]);
    }).pipe(
      Effect.provide(
        makeNetwork({
          "http://example.com/": { status: 301, location: "https://example.com/" },
          "https://example.com/": { body: "<html></html>", contentType: "text/html" },
          "https://example.com/sitemap.xml": { body: "", delay: "10 seconds" },
        }).layer,
      ),
    ),
  );
});
