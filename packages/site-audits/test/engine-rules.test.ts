/**
 * The rules of the audit steps. The first step reads the first page and its
 * robots.txt, and applies the redirect policy. A page step scores a page
 * answer within the deadline and the page limit.
 */
import { describe, expect, it } from "@effect/vitest";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import type { CrawlState } from "../src/Crawler.ts";
import {
  type AuditContext,
  auditNextPage,
  finishAudit,
  type Prepared,
  prepareAudit,
  skipNextPage,
} from "../src/Engine.ts";
import { fakeCheckers, fakeTraining, makeNetwork, type Routes } from "./support/network.ts";

const scanOptions = { checkers: fakeCheckers, trainingExposure: fakeTraining };

const html = (body = "<p>Content</p>") => ({
  body: `<!doctype html><html lang='en'><head><title>Fixture</title></head><body><main><h1>Page</h1>${body}</main></body></html>`,
  contentType: "text/html",
});

const robots = (status: number, body: string) => ({ status, body, contentType: "text/plain" });

/** The first step of an audit of `url` on a network of `routes`. */
const prepare = (routes: Routes, url = "https://example.com/start", maxPages = 3) => {
  const network = makeNetwork(routes);
  return Effect.map(
    prepareAudit({ url, maxPages, version: methodologyVersion }).pipe(
      Effect.provide(network.layer),
    ),
    (prepared) => ({ prepared, requests: network.requests }),
  );
};

/** The first page of the failed report, or `undefined` for a crawl. */
const failedPageOf = (prepared: Prepared) =>
  prepared.kind === "failed" ? prepared.report.pages[0] : undefined;

const crawlOf = (patch: Partial<CrawlState> = {}): CrawlState => ({
  target: "https://example.com/",
  limit: 10,
  discoveredLimit: 50,
  queue: ["https://example.com/page"],
  seen: ["https://example.com/", "https://example.com/page"],
  rules: [],
  robotsState: "missing",
  reasons: [],
  truncated: false,
  scanned: 1,
  failed: 0,
  blocked: 0,
  sitemapCount: 0,
  excluded: 0,
  ...patch,
});

const contextOf = (deadline: number, version = methodologyVersion): AuditContext => ({
  requested: "https://example.com/",
  target: "https://example.com/",
  version,
  deadline,
  limit: 10,
});

/** One page step for the page `https://example.com/page` on a network of `routes`. */
const pageStep = (routes: Routes, version = methodologyVersion) => {
  const network = makeNetwork(routes);
  return Effect.map(
    auditNextPage({ context: contextOf(10_000_000, version), crawl: crawlOf(), scanOptions }).pipe(
      Effect.provide(network.layer),
    ),
    (step) => ({ step, requests: network.requests }),
  );
};

describe("the report of an audit that cannot start", () => {
  it.effect("counts a blocked first page and a failed first page", () =>
    Effect.gen(function* () {
      const blocked = yield* prepare({
        "https://example.com/robots.txt": robots(200, "User-agent: *\nDisallow: /"),
      });
      expect(blocked.prepared.kind === "failed" ? blocked.prepared.report.coverage : null).toEqual({
        scanned: 0,
        failed: 0,
        blocked: 1,
        discovered: 1,
        limit: 3,
        truncated: false,
        reasons: ["robots_excluded"],
        scope: "Discovery unavailable",
      });
      const failed = yield* prepare({ "https://example.com/start": "down" });
      expect(failed.prepared.kind === "failed" ? failed.prepared.report.coverage : null).toEqual({
        scanned: 0,
        failed: 1,
        blocked: 0,
        discovered: 1,
        limit: 3,
        truncated: false,
        reasons: ["initial_fetch_failed"],
        scope: "Discovery unavailable",
      });
      expect(failedPageOf(failed.prepared)).toMatchObject({
        url: "https://example.com/start",
        status: "failed",
        error: "econnrefused",
      });
    }),
  );

  it.effect("names a failed first page when the first step reaches the deadline", () => {
    const network = makeNetwork({
      "https://example.com/robots.txt": { delay: "5 seconds", status: 404 },
    });
    return Effect.gen(function* () {
      // The clock is not at zero, so the deadline is a time and not a duration.
      yield* TestClock.adjust("1 hour");
      const fiber = yield* Effect.forkChild(
        prepareAudit({
          url: "https://example.com/",
          maxPages: 2,
          version: methodologyVersion,
          timeoutMillis: 20,
        }),
      );
      yield* TestClock.adjust("10 seconds");
      const prepared = yield* Fiber.join(fiber);
      expect(failedPageOf(prepared)).toMatchObject({
        status: "failed",
        error: "initialization_timeout",
      });
      expect(prepared.kind === "failed" ? prepared.report.coverage.failed : null).toBe(1);
      expect(network.requests).not.toContain("https://example.com/");
    }).pipe(Effect.provide(network.layer));
  });

  it.effect("names a failed first page when the discovery reaches the deadline", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        prepareAudit({
          url: "https://example.com/",
          maxPages: 10,
          version: methodologyVersion,
          timeoutMillis: 1_000,
        }),
      );
      yield* TestClock.adjust("2 seconds");
      const prepared = yield* Fiber.join(fiber);
      expect(failedPageOf(prepared)).toMatchObject({ status: "failed", error: "page_timeout" });
      expect(prepared.kind === "failed" ? prepared.report.coverage.failed : null).toBe(1);
    }).pipe(
      Effect.provide(
        makeNetwork({
          "https://example.com/": html(),
          "https://example.com/sitemap.xml": { body: "", delay: "10 seconds" },
        }).layer,
      ),
    ),
  );

  it.effect("accepts a page limit of 500", () =>
    Effect.gen(function* () {
      const { prepared } = yield* prepare(
        { "https://example.com/": html() },
        "https://example.com/",
        500,
      );
      expect(prepared.kind === "crawl" ? prepared.crawl.limit : null).toBe(500);
    }),
  );
});

describe("robots.txt of the first origin", () => {
  it.effect("allows the first page for a 4xx answer and blocks it for other answers", () =>
    Effect.gen(function* () {
      for (const [answer, allowed] of [
        [robots(400, ""), true],
        [robots(499, ""), true],
        [robots(500, ""), false],
        [robots(204, ""), false],
        [robots(200, "<!doctype html><html><body>Not robots</body></html>"), false],
        [robots(200, Str.repeat("#", 2_000_000)), true],
        [robots(200, Str.repeat("#", 2_000_001)), false],
        ["down", false],
      ] as const) {
        const { prepared, requests } = yield* prepare({
          "https://example.com/robots.txt": answer,
          "https://example.com/start": html(),
        });
        expect(prepared.kind).toBe(allowed ? "crawl" : "failed");
        expect(Arr.contains(requests, "https://example.com/start")).toBe(allowed);
        if (!allowed) {
          expect(failedPageOf(prepared)).toMatchObject({
            status: "blocked",
            error: "robots_unavailable",
          });
          expect(prepared.kind === "failed" ? prepared.report.coverage.reasons : []).toEqual([
            "robots_unavailable",
          ]);
        }
      }
    }),
  );

  it.effect("does not follow a redirect of robots.txt to another origin or to a query", () =>
    Effect.gen(function* () {
      for (const location of [
        "https://other.example/robots.txt",
        "/robots.txt?mirror=1",
        "http://example.com/robots.txt",
      ]) {
        const { prepared, requests } = yield* prepare({
          "https://example.com/robots.txt": { location },
          "https://example.com/start": html(),
        });
        expect(failedPageOf(prepared)).toMatchObject({ error: "robots_unavailable" });
        expect(requests).toEqual(["https://example.com/robots.txt"]);
      }
    }),
  );

  it.effect("follows a redirect of robots.txt to the same URL with an empty query", () =>
    Effect.gen(function* () {
      const { prepared, requests } = yield* prepare({
        "https://example.com/robots.txt": { location: "/robots.txt?" },
        "https://example.com/start": html(),
      });
      expect(prepared.kind).toBe("crawl");
      expect(requests).toContain("https://example.com/robots.txt?");
    }),
  );
});

describe("the redirect policy of the first page", () => {
  it.effect("blocks a redirect to a query, to http and to another scheme", () =>
    Effect.gen(function* () {
      for (const location of [
        "/landing?page=2",
        "http://example.com/start",
        "http://www.example.com/start",
        "ftp://example.com/start",
      ]) {
        const { prepared, requests } = yield* prepare({
          "https://example.com/start": { location },
        });
        expect([location, failedPageOf(prepared)?.status, failedPageOf(prepared)?.error]).toEqual([
          location,
          "blocked",
          "cross_origin_redirect",
        ]);
        expect(requests).toEqual(["https://example.com/robots.txt", "https://example.com/start"]);
      }
    }),
  );

  it.effect("checks robots.txt on the final URL of a fetcher that follows redirects itself", () =>
    Effect.gen(function* () {
      const { prepared } = yield* prepare({
        "https://example.com/robots.txt": robots(200, "User-agent: *\nDisallow: /private"),
        "https://example.com/start": { ...html(), finalUrl: "https://example.com/private" },
      });
      expect(failedPageOf(prepared)).toMatchObject({ status: "blocked", error: "robots_excluded" });
    }),
  );
});

describe("the answer of a crawl page", () => {
  it.effect("scores a successful HTML answer and fails any other answer", () =>
    Effect.gen(function* () {
      const bare = "<html lang='en'><head><title>T</title></head><body><h1>Page</h1></body></html>";
      for (const [route, scored] of [
        [{ body: "<h1>Page</h1><p>Text</p>", contentType: "text/html; charset=utf-8" }, true],
        [{ body: "<h1>Page</h1><p>Text</p>", contentType: "application/xhtml+xml" }, true],
        [{ body: Str.toUpperCase(bare) }, true],
        [{ body: "Plain text without markup" }, false],
        [{ body: bare, contentType: "application/json" }, false],
        [{ ...html(), status: 101 }, false],
        [{ ...html(), status: 201 }, true],
        [{ ...html(), status: 299 }, true],
        [{ ...html(), status: 404 }, false],
      ] as const) {
        const { step } = yield* pageStep({ "https://example.com/page": route });
        expect([route, step.page?.status, step.page?.error]).toEqual(
          scored
            ? [route, "completed", null]
            : [route, "failed", "non_html_or_unsuccessful_response"],
        );
        expect(step.crawl[scored ? "scanned" : "failed"]).toBe(scored ? 2 : 1);
      }
    }),
  );

  it.effect("records a failed scan as a failed page with the error name, and continues", () =>
    Effect.gen(function* () {
      const { step } = yield* pageStep({ "https://example.com/page": html() }, "1999-01");
      expect(step.page).toMatchObject({
        url: "https://example.com/page",
        status: "failed",
        error: "UnsupportedMethodologyVersion",
      });
      expect([step.crawl.failed, step.done]).toEqual([1, false]);
    }),
  );

  it.effect("applies the crawl rules to a redirect of a crawl page", () =>
    Effect.gen(function* () {
      const { step, requests } = yield* pageStep({
        "https://example.com/page": { location: "/logout" },
        "https://example.com/logout": html(),
      });
      expect(step.page).toMatchObject({ status: "failed", error: "excluded_crawl_redirect" });
      expect(requests).not.toContain("https://example.com/logout");
    }),
  );
});

describe("the deadline of a page step", () => {
  it.effect("ends the crawl with the time limit at and after the deadline", () =>
    Effect.gen(function* () {
      yield* TestClock.adjust(1_000);
      for (const deadline of [1_000, 999]) {
        const step = yield* auditNextPage({ context: contextOf(deadline), crawl: crawlOf() });
        expect(step).toEqual({
          crawl: crawlOf({ reasons: ["time_limit"] }),
          page: null,
          done: true,
        });
      }
    }).pipe(Effect.provide(makeNetwork({ "https://example.com/page": html() }).layer)),
  );

  it.effect("gives the page only the time that is left before the deadline", () =>
    Effect.gen(function* () {
      yield* TestClock.adjust("1 hour");
      const fiber = yield* Effect.forkChild(
        auditNextPage({ context: contextOf(3_600_000 + 100), crawl: crawlOf(), scanOptions }),
      );
      yield* TestClock.adjust("2 seconds");
      const step = yield* Fiber.join(fiber);
      expect(step.page).toMatchObject({ status: "failed", error: "page_timeout" });
      expect([step.crawl.failed, step.done]).toEqual([1, false]);
    }).pipe(
      Effect.provide(
        makeNetwork({ "https://example.com/page": { ...html(), delay: "1 second" } }).layer,
      ),
    ),
  );
});

describe("the page limit of a step", () => {
  it.effect("audits no page when the attempted pages reach or pass the limit", () =>
    Effect.gen(function* () {
      for (const crawl of [
        crawlOf({ limit: 2, scanned: 0, failed: 1, blocked: 1 }),
        crawlOf({ limit: 1, scanned: 2 }),
      ]) {
        expect(yield* auditNextPage({ context: contextOf(10_000_000), crawl })).toEqual({
          crawl,
          page: null,
          done: true,
        });
        expect(skipNextPage(crawl, "runner_stopped")).toEqual({ crawl, page: null, done: true });
      }
    }).pipe(Effect.provide(makeNetwork({ "https://example.com/page": html() }).layer)),
  );

  it("skips the next URL as a failed page, and ends when no URL is left", () => {
    expect(skipNextPage(crawlOf(), "runner_stopped")).toEqual({
      crawl: crawlOf({ queue: [], failed: 1 }),
      page: {
        url: "https://example.com/page",
        status: "failed",
        overall_score: null,
        letter_grade: null,
        surfaces: [],
        categories: [],
        error: "runner_stopped",
      },
      done: false,
    });
    const empty = crawlOf({ queue: [] });
    expect(skipNextPage(empty, "runner_stopped")).toEqual({ crawl: empty, page: null, done: true });
  });
});

describe("the report of a finished crawl", () => {
  it.effect("names the infrastructure probe of the audit", () =>
    Effect.gen(function* () {
      const report = yield* finishAudit({
        context: contextOf(10_000_000),
        crawl: crawlOf(),
        pages: [],
      });
      expect(report.infrastructure_probes).toEqual([
        "Constrained DNS-AID queries for the audited domain via https://dns.google/resolve",
      ]);
    }),
  );
});
