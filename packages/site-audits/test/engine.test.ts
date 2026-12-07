/**
 * Port of `engine_test.exs`, `initial_access_test.exs` and `fetcher_test.exs`
 * of the site audits.
 */
import { describe, expect, it } from "@effect/vitest";
import { Fetcher, OutboundTransport } from "@isagentready/scanner/fetcher";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { makeAuditFetcher } from "../src/AuditFetcher.ts";
import { InvalidAuditUrl } from "../src/Errors.ts";
import { auditNextPage, finishAudit, prepareAudit } from "../src/Engine.ts";
import type { AuditReport } from "../src/Report.ts";
import type { AuditPage } from "../src/ReportWire.ts";
import { fakeCheckers, fakeTraining, makeNetwork, type Routes } from "./support/network.ts";

const html = (extra = ""): { readonly body: string; readonly contentType: string } => ({
  body: `<!doctype html><html lang='en'><head><title>Example</title></head><body><main><h1>Products</h1>Short content${extra}</main></body></html>`,
  contentType: "text/html",
});

const scanOptions = { checkers: fakeCheckers, trainingExposure: fakeTraining };

/** Runs every step of an audit in memory, as the workflow does with storage. */
const runAudit = (url: string, maxPages: number, timeoutMillis?: number) =>
  Effect.gen(function* () {
    const prepared = yield* prepareAudit({
      url,
      maxPages,
      version: methodologyVersion,
      ...(timeoutMillis === undefined ? {} : { timeoutMillis }),
    });
    if (prepared.kind === "failed") {
      return prepared.report;
    }
    let crawl = prepared.crawl;
    const pages: Array<AuditPage> = [];
    for (;;) {
      const step = yield* auditNextPage({ context: prepared.context, crawl, scanOptions });
      crawl = step.crawl;
      if (step.page !== null) {
        pages.push(step.page);
      }
      if (step.done) {
        return yield* finishAudit({ context: prepared.context, crawl, pages });
      }
    }
  });

const pageOf = (report: AuditReport, url: string): AuditPage | undefined =>
  Arr.findFirst(report.pages, (page) => page.url === url).pipe((found) =>
    found._tag === "Some" ? found.value : undefined,
  );

describe("prepareAudit and the page steps", () => {
  it.effect("audits page paths, reports exclusions and never scores a failed redirect", () => {
    const network = makeNetwork({
      "http://example.com/products/a": {
        ...html("<a href='/overflow'>More</a><a href='/products/b?sort=price'>Sort</a>"),
        finalUrl: "https://www.example.com/products/a",
      },
      "https://www.example.com/products/a": html(
        "<a href='/overflow'>More</a><a href='/products/b?sort=price'>Sort</a>",
      ),
      "https://www.example.com/products/b": html("<h1>Duplicate heading</h1>"),
      "https://www.example.com/redirect": { location: "https://unrelated.example/landing" },
      "https://www.example.com/broken": "down",
      "https://www.example.com/robots.txt": {
        body: "User-agent: *\nAllow: /\n\nUser-agent: IsAgentReady\nDisallow: /private\nSitemap: https://www.example.com/sitemap.xml",
        contentType: "text/plain",
      },
      "https://www.example.com/sitemap.xml": {
        body: "<urlset><url><loc>https://www.example.com/products/b</loc></url><url><loc>https://www.example.com/private</loc></url><url><loc>https://www.example.com/broken</loc></url><url><loc>https://www.example.com/redirect</loc></url></urlset>",
        contentType: "application/xml",
      },
    });
    return Effect.gen(function* () {
      const report = yield* runAudit("http://example.com/products/a", 5);
      expect(report.target_url).toBe("https://www.example.com/products/a");
      expect(report.requested_url).toBe("http://example.com/products/a");
      expect(report.methodology_version).toBe(methodologyVersion);
      expect([
        report.coverage.scanned,
        report.coverage.failed,
        report.coverage.blocked,
        report.coverage.truncated,
      ]).toEqual([2, 2, 1, true]);
      expect(report.overall_score).toBeNull();
      expect(pageOf(report, "https://www.example.com/products/b")?.status).toBe("completed");
      expect(pageOf(report, "https://www.example.com/private")?.status).toBe("blocked");
      expect(pageOf(report, "https://www.example.com/redirect")?.overall_score).toBeNull();
      expect(pageOf(report, "https://www.example.com/redirect")?.error).toContain("cross_origin");
      const finding = Arr.findFirst(report.findings, (item) => item.id === "3.1");
      expect(finding._tag === "Some" ? finding.value.affected_urls : []).toEqual([
        "https://www.example.com/products/a",
        "https://www.example.com/products/b",
      ]);
      expect(network.requests).not.toContain("https://www.example.com/private");
      expect(network.requests).not.toContain("https://unrelated.example/landing");
    }).pipe(Effect.provide(network.layer));
  });

  it.effect("refuses page limits outside 1 to 500 and a URL that is not an audit page", () =>
    Effect.gen(function* () {
      for (const [url, maxPages] of [
        ["https://example.com", 0],
        ["https://example.com", 501],
        ["https://example.com", 1.5],
        ["https://example.com/logout", 10],
        ["ftp://example.com", 10],
      ] as const) {
        expect(
          yield* Effect.flip(prepareAudit({ url, maxPages, version: methodologyVersion })),
        ).toEqual(new InvalidAuditUrl());
      }
    }).pipe(Effect.provide(makeNetwork({}).layer)),
  );

  it.effect("stops a stalled robots.txt at the deadline of the audit", () => {
    const network = makeNetwork({
      "https://www.example.com/robots.txt": { delay: "5 seconds", status: 404 },
    });
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(runAudit("https://www.example.com/products/a", 2, 20));
      yield* TestClock.adjust(20);
      const report = yield* Fiber.join(fiber);
      expect(report.overall_score).toBeNull();
      expect(report.coverage.reasons).toEqual(["initialization_timeout"]);
      expect(report.coverage.scanned).toBe(0);
    }).pipe(Effect.provide(network.layer));
  });

  it.effect("checks robots.txt before the first page body", () => {
    const network = makeNetwork({
      "https://example.com/robots.txt": {
        body: "User-agent: IsAgentReady\nDisallow: /private",
        contentType: "text/plain",
      },
      "https://example.com/private": html(),
    });
    return Effect.gen(function* () {
      const report = yield* runAudit("https://example.com/private", 1);
      expect(report.coverage.blocked).toBe(1);
      expect(network.requests).toEqual(["https://example.com/robots.txt"]);
    }).pipe(Effect.provide(network.layer));
  });

  it.effect("refuses an unrelated first redirect before the destination request", () => {
    const network = makeNetwork({
      "https://example.com/start": { location: "https://other.example/landing" },
    });
    return Effect.gen(function* () {
      const report = yield* runAudit("https://example.com/start", 1);
      expect(report.pages[0]?.status).toBe("blocked");
      expect(network.requests).toContain("https://example.com/start");
      expect(network.requests).not.toContain("https://other.example/landing");
    }).pipe(Effect.provide(network.layer));
  });

  it.effect("reads robots.txt of a canonical destination before its page body", () => {
    const network = makeNetwork({
      "https://example.com/private": { location: "https://www.example.com/private" },
      "https://www.example.com/robots.txt": {
        body: "User-agent: *\nDisallow: /private",
        contentType: "text/plain",
      },
      "https://www.example.com/private": html(),
    });
    return Effect.gen(function* () {
      const report = yield* runAudit("https://example.com/private", 1);
      expect(report.pages[0]?.status).toBe("blocked");
      expect(network.requests).toContain("https://www.example.com/robots.txt");
      expect(network.requests).not.toContain("https://www.example.com/private");
    }).pipe(Effect.provide(network.layer));
  });

  it.effect("follows a canonical redirect when robots.txt of the destination allows it", () => {
    const network = makeNetwork({
      "https://example.com/": { location: "https://www.example.com/" },
      "https://www.example.com/": html(),
    });
    return Effect.gen(function* () {
      const report = yield* runAudit("https://example.com/", 1);
      expect(report.target_url).toBe("https://www.example.com/");
      expect(report.coverage.scanned).toBe(1);
    }).pipe(Effect.provide(network.layer));
  });

  it.effect("refuses a canonical switch to a port that is not the default", () => {
    const network = makeNetwork({
      "https://example.com/start": { location: "https://www.example.com:80/landing" },
    });
    return Effect.gen(function* () {
      const report = yield* runAudit("https://example.com/start", 1);
      expect(report.pages[0]?.error).toBe("cross_origin_redirect");
      expect(network.requests).not.toContain("https://www.example.com:80/landing");
    }).pipe(Effect.provide(network.layer));
  });

  it.effect("refuses a first redirect to an action or a media page", () =>
    Effect.gen(function* () {
      for (const path of ["/logout", "/manual.pdf"]) {
        const network = makeNetwork({ "https://example.com/start": { location: path } });
        const report = yield* runAudit("https://example.com/start", 1).pipe(
          Effect.provide(network.layer),
        );
        expect(report.pages[0]?.error).toBe("excluded_crawl_redirect");
        expect(network.requests).not.toContain(`https://example.com${path}`);
      }
    }),
  );
});

describe("the audit fetcher of a page step", () => {
  const scoped = (routes: Routes, rules: string) => {
    const network = makeNetwork(routes);
    return Effect.gen(function* () {
      const audit = makeAuditFetcher({
        upstream: yield* Effect.service(Fetcher),
        transport: yield* Effect.service(OutboundTransport),
        origin: "https://example.com",
        robots: { state: "available", rules: [["disallow", rules]] },
      });
      return { audit, network };
    }).pipe(Effect.provide(network.layer));
  };

  it.effect("caches each requested JSON representation separately", () =>
    Effect.gen(function* () {
      const url = "https://example.com/card";
      const upstream = yield* Fetcher;
      const media: string[] = [];
      const audit = makeAuditFetcher({
        upstream: {
          ...upstream,
          fetchJsonResponse: (u, accept) =>
            Effect.sync(() => {
              media.push(accept ?? "application/json");
              return { status: 200, final_url: u, headers: {}, body: accept ?? "application/json" };
            }),
        },
        transport: yield* OutboundTransport,
        origin: "https://example.com",
        robots: { state: "missing", rules: [] },
      });
      const card = "application/mcp-server-card+json";
      const bodies = [];
      for (const accept of [undefined, card, card] as const) {
        bodies.push((yield* audit.fetcher.fetchJsonResponse(url, accept)).body);
      }
      expect(bodies).toEqual(["application/json", card, card]);
      expect(media).toEqual(["application/json", card]);
    }).pipe(Effect.provide(makeNetwork({}).layer)),
  );

  it.effect("keeps redirects of a crawl page within robots and the crawl exclusions", () =>
    Effect.gen(function* () {
      for (const [destination, allowed] of [
        ["/public", true],
        ["/private", false],
        ["/landing?page=2", false],
        ["/logout", false],
        ["/manual.pdf", false],
      ] as const) {
        const { audit, network } = yield* scoped(
          {
            "https://example.com/open": { location: destination },
            [`https://example.com${destination}`]: html(),
          },
          "/private",
        );
        audit.markCrawlPage("https://example.com/open");
        const result = yield* Effect.result(audit.fetcher.fetchPage("https://example.com/open"));
        expect([destination, result._tag]).toEqual([destination, allowed ? "Success" : "Failure"]);
        expect(network.requests.includes(`https://example.com${destination}`)).toBe(allowed);
      }
    }),
  );

  it.effect("lets an ancillary read keep its query URL and its same-origin redirect", () =>
    Effect.gen(function* () {
      const { audit } = yield* scoped(
        {
          "https://example.com/api/redirect": { location: "/api/items?page=2" },
          "https://example.com/api/items?page=2": {
            body: '{"items":[]}',
            contentType: "application/json",
          },
        },
        "/private",
      );
      const direct = yield* audit.fetcher.fetchPage("https://example.com/api/items?page=2");
      expect(direct.final_url).toBe("https://example.com/api/items?page=2");
      const redirected = yield* audit.fetcher.fetchPage("https://example.com/api/redirect");
      expect(redirected.final_url).toBe("https://example.com/api/items?page=2");
    }),
  );

  it.effect("lets only a constrained DNS-AID query of the audited domain leave the origin", () =>
    Effect.gen(function* () {
      const ok = "https://dns.google/resolve?name=_index._agents.example.com&type=SVCB";
      const { audit } = yield* scoped({ [ok]: { status: 200 } }, "/private");
      expect(yield* audit.fetcher.fetchJson(ok)).toEqual({ probe: "available" });
      for (const url of [
        "https://dns.google/resolve?name=_index._agents.other.example&type=SVCB",
        "https://dns.google/resolve?name=_index._agents.example.com&type=SVCB&edns_client_subnet=8.8.8.8",
        "https://dns.google/resolve?name=_index._agents.example.com&type=A",
      ]) {
        expect((yield* Effect.flip(audit.fetcher.fetchJson(url)))._tag).toBe(
          "@isagentready/scanner/RequestRefused",
        );
      }
      expect(
        (yield* Effect.flip(audit.fetcher.fetchText("https://other.example/robots.txt")))._tag,
      ).toBe("@isagentready/scanner/RequestRefused");
    }),
  );

  it.effect("caches a response within one step and starts empty in the next step", () =>
    Effect.gen(function* () {
      const routes = { "https://example.com/robots.txt": { body: "x", contentType: "text/plain" } };
      const first = yield* scoped(routes, "/private");
      yield* first.audit.fetcher.fetchText("https://example.com/robots.txt");
      yield* first.audit.fetcher.fetchText("https://example.com/robots.txt");
      expect(first.network.requests).toHaveLength(1);
      const second = yield* scoped(routes, "/private");
      yield* second.audit.fetcher.fetchText("https://example.com/robots.txt");
      expect(second.network.requests).toHaveLength(1);
    }),
  );

  it.effect("refuses a body over 2 MB", () =>
    Effect.gen(function* () {
      const { audit } = yield* scoped(
        {
          "https://example.com/big": {
            body: Str.repeat("a", 2_000_001),
            contentType: "text/plain",
          },
        },
        "/private",
      );
      expect(yield* Effect.flip(audit.fetcher.fetchText("https://example.com/big"))).toMatchObject({
        reason: "invalid_or_oversized_body",
      });
    }),
  );
});
