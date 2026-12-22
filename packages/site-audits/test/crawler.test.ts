/** Port of `test/isagentready/site_audits/crawler_test.exs`, plus the robots and sitemap rules. */
import { describe, expect, it } from "@effect/vitest";
import type { TextResult } from "@isagentready/scanner/fetcher";
import { TransportError } from "@isagentready/scanner/fetch-errors";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import {
  addLinks,
  addReason,
  coverage,
  nextUrl,
  normalizeCandidate,
  recordPage,
  robotsSitemaps,
  startCrawl,
  type TextFetch,
} from "../src/Crawler.ts";

const text = (status: number, body: string): TextResult => ({
  status,
  body,
  final_url: "",
  headers: {},
  content_type: "text/plain",
});

/** A text fetch from a map of path to answer. A missing path answers 404. */
const network =
  (answers: Readonly<Record<string, TextResult | "down">>, calls: Array<string> = []): TextFetch =>
  (url) =>
    Effect.sync(() => {
      calls.push(url);
      const path = new URL(url).pathname;
      const answer = answers[path];
      if (answer === "down") {
        return Result.fail(new TransportError({ reason: "econnrefused" }));
      }
      return Result.succeed(answer ?? text(404, ""));
    });

describe("normalizeCandidate", () => {
  it("keeps page paths and refuses query traps, actions, other origins and assets", () => {
    const base = "https://example.com/articles/one";
    expect(normalizeCandidate("../two#heading", base)).toBe("https://example.com/two");
    expect(normalizeCandidate("/products/item", base)).toBe("https://example.com/products/item");
    expect(normalizeCandidate("/products?sort=price", base)).toBeNull();
    expect(normalizeCandidate("https://other.example/products", base)).toBeNull();
    expect(normalizeCandidate("/logout", base)).toBeNull();
    expect(normalizeCandidate("/delete/account", base)).toBeNull();
    expect(normalizeCandidate("mailto:help@example.com", base)).toBeNull();
    expect(normalizeCandidate("/image.png", base)).toBeNull();
    expect(normalizeCandidate("https://user@example.com/products", base)).toBeNull();
  });

  it("decodes the path for the checks, keeps the escapes in the URL, and refuses a broken escape", () => {
    const base = "https://Example.com/";
    expect(normalizeCandidate("/LOG%4Fut", base)).toBeNull();
    expect(normalizeCandidate("/caf%C3%A9", base)).toBe("https://example.com/caf%C3%A9");
    expect(normalizeCandidate("/%FF", base)).toBe("https://example.com/%FF");
    expect(normalizeCandidate("/100%", base)).toBeNull();
    expect(normalizeCandidate("  /x?  ", base)).toBe("https://example.com/x");
    expect(normalizeCandidate("", base)).toBe("https://example.com/");
  });
});

describe("startCrawl", () => {
  it.effect("reads each sitemap of a cyclic index once and keeps the discovered pages", () =>
    Effect.gen(function* () {
      const state = yield* startCrawl(
        "https://example.com",
        10,
        network({
          "/robots.txt": text(200, "User-agent: *\nAllow: /"),
          "/sitemap.xml": text(
            200,
            "<sitemapindex><sitemap><loc>https://example.com/sitemap.xml</loc></sitemap><sitemap><loc>https://example.com/pages.xml</loc></sitemap><sitemap><loc>https://example.com/pages.xml</loc></sitemap></sitemapindex>",
          ),
          "/pages.xml": text(
            200,
            "<urlset><url><loc>https://example.com/about</loc></url></urlset>",
          ),
        }),
      );
      expect(coverage(state).sitemap_documents).toBe(2);
      expect(coverage(state).reasons).not.toContain("sitemap_document_limit");
      const first = nextUrl(state);
      expect([first?.url, first?.allowed]).toEqual(["https://example.com", true]);
      const second = nextUrl(first?.state ?? state);
      expect([second?.url, second?.allowed]).toEqual(["https://example.com/about", true]);
      expect(nextUrl(second?.state ?? state)).toBeNull();
    }),
  );

  it.effect("applies the IsAgentReady group and reads the sitemaps that robots.txt names", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      const state = yield* startCrawl(
        "https://example.com/",
        10,
        network(
          {
            "/robots.txt": text(
              200,
              "User-agent: *\nAllow: /\n\nUser-agent: IsAgentReady\nDisallow: /private\n  sitemap:  https://example.com/extra.xml  \nSitemap: https://other.example/s.xml\n",
            ),
            "/extra.xml": text(
              200,
              "<urlset><url><loc>https://example.com/private/page</loc></url></urlset>",
            ),
          },
          calls,
        ),
      );
      expect(calls).toEqual([
        "https://example.com/robots.txt",
        "https://example.com/sitemap.xml",
        "https://example.com/extra.xml",
      ]);
      expect(coverage(state).reasons).toEqual(["external_sitemap_excluded"]);
      const first = nextUrl(state);
      const second = nextUrl(first?.state ?? state);
      expect([second?.url, second?.allowed]).toEqual(["https://example.com/private/page", false]);
    }),
  );

  it.effect("blocks every page when robots.txt is unavailable or HTML, and reads no sitemap", () =>
    Effect.gen(function* () {
      for (const [robots, reason] of [
        ["down", "robots_unavailable"],
        [text(500, ""), "robots_unavailable"],
        [text(200, "<!doctype html><p>"), "robots_invalid"],
      ] as const) {
        const calls: Array<string> = [];
        const state = yield* startCrawl(
          "https://example.com",
          2,
          network({ "/robots.txt": robots }, calls),
        );
        expect(calls).toHaveLength(1);
        expect(coverage(state).robots).toBe("unavailable");
        expect(coverage(state).reasons).toEqual([reason]);
        expect(nextUrl(state)?.allowed).toBe(false);
      }
    }),
  );

  it.effect("stops after 8 sitemap documents and names the failures", () =>
    Effect.gen(function* () {
      const children = Arr.join(
        Arr.makeBy(
          12,
          (index) => `<sitemap><loc>https://example.com/s${index}.xml</loc></sitemap>`,
        ),
        "",
      );
      const state = yield* startCrawl(
        "https://example.com",
        10,
        network({
          "/sitemap.xml": text(200, `<sitemapindex>${children}</sitemapindex>`),
          "/s0.xml": "down",
          "/s1.xml": text(500, ""),
          "/s2.xml": text(200, "<feed></feed>"),
          "/s3.xml": text(410, ""),
        }),
      );
      const result = coverage(state);
      expect(result.sitemap_documents).toBe(8);
      expect(result.truncated).toBe(true);
      expect(result.reasons).toEqual([
        "sitemap_discovery_failed",
        "sitemap_document_limit",
        "sitemap_invalid",
      ]);
    }),
  );
});

describe("coverage", () => {
  it.effect("names the actual stop reason and every capped discovery source", () =>
    Effect.gen(function* () {
      const state = yield* startCrawl("https://example.com", 2, network({}));
      expect(coverage(addReason(state, "time_limit")).reasons).toEqual(["time_limit"]);
      const limited = coverage(recordPage(recordPage(state, "completed"), "failed"));
      expect(limited.reasons).toContain("page_limit");
      const html = Arr.join(
        Arr.makeBy(12, (index) => `<a href='mailto:person${index}@example.com'>Contact</a>`),
        "",
      );
      const htmlCoverage = coverage(addLinks(state, html, "https://example.com"));
      expect(htmlCoverage.reasons).toContain("html_link_limit");
      expect(htmlCoverage.truncated).toBe(true);
      const many = yield* startCrawl(
        "https://example.com",
        2,
        network({
          "/robots.txt": text(200, "User-agent: *\nAllow: /"),
          "/sitemap.xml": text(
            200,
            `<urlset>${Arr.join(
              Arr.makeBy(12, (index) => `<url><loc>https://other.example/page${index}</loc></url>`),
              "",
            )}</urlset>`,
          ),
        }),
      );
      expect(coverage(many).reasons).toContain("sitemap_location_limit");
      expect(coverage(many).truncated).toBe(true);
    }),
  );

  it.effect("keeps at most five times the page limit and counts the excluded links", () =>
    Effect.gen(function* () {
      const state = yield* startCrawl("https://example.com", 1, network({}));
      const links = Arr.join(
        Arr.makeBy(8, (index) => `<a href="/p${index}">p</a>`),
        "",
      );
      const added = addLinks(state, `${links}<a href="/logout">out</a>`, "https://example.com");
      const result = coverage(added);
      expect(result.discovered).toBe(5);
      expect(result.reasons).toContain("discovery_limit");
      expect(result.reasons).toContain("html_link_limit");
      const small = addLinks(
        state,
        '<a href="/a">a</a><a href="/logout">x</a><a href="/a">a</a>',
        "https://example.com",
      );
      expect([coverage(small).discovered, coverage(small).excluded_candidates]).toEqual([2, 1]);
      expect(
        coverage(addLinks(state, Str.repeat("a", 2_000_001), "https://example.com")).reasons,
      ).toEqual(["html_discovery_failed"]);
    }),
  );
});

describe("robotsSitemaps", () => {
  /** The earlier multiline pattern, as the reference for short inputs. */
  const reference = /^[\t\n\v\f\r ]*Sitemap:[\t\n\v\f\r ]*([^\t\n\v\f\r ]+)[\t\n\v\f\r ]*$/gim;
  const pieces = [
    "Sitemap:",
    "sitemap:",
    " ",
    "\t",
    "\v",
    "\f",
    "\n",
    "\r",
    "\r\n",
    "\u2028",
    "a",
    "/x",
    "#",
  ];

  const referenceValues = (body: string): ReadonlyArray<string> =>
    Arr.map([...Str.matchAll(body, reference)], (match) => match[1] ?? "");

  it("reads the same values as the multiline pattern", () => {
    let seed = 7;
    // A 32-bit linear congruential generator; the upper bits pick the pieces.
    const next = (): number => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
      return seed >>> 16;
    };
    for (let round = 0; round < 20_000; round += 1) {
      const body = Arr.join(
        Arr.makeBy(1 + (next() % 24), () => pieces[next() % pieces.length] ?? ""),
        "",
      );
      expect(robotsSitemaps(body, 1_000)).toEqual(referenceValues(body));
    }
  });

  it.each([
    "x\rSitemap: y",
    "Sitemap:\n\n\ny",
    "Sitemap:   \r\n  \r\n /a",
    "a\r\n\r\nSITEMAP: /b \f\r\n",
    "Sitemap: /c\u2028Sitemap: /d",
    " \t\v\f \n Sitemap:\t/e\v\n\n",
  ])("reads %j as the multiline pattern does", (body) => {
    expect(robotsSitemaps(body, 1_000)).toEqual(referenceValues(body));
  });

  it("stops at the limit", () => {
    expect(robotsSitemaps("Sitemap: /a\nSitemap: /b\nSitemap: /c\n", 2)).toEqual(["/a", "/b"]);
  });

  it("reads a large body of short words in linear time", () => {
    const body = `# ${Str.repeat("a ", 999_999)}`;
    const started = performance.now();
    expect(robotsSitemaps(body, 1_000)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it.each(["\n", "\r", " \r\n"])("reads a large body of %j runs in linear time", (run) => {
    const body = `${Str.repeat(run, 2_000_000 / run.length)}x`;
    const started = performance.now();
    expect(robotsSitemaps(body, 1_000)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
