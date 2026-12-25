/** The bounds of the crawl, and its robots.txt and sitemap rules. */
import { describe, expect, it } from "@effect/vitest";
import type { TextResult } from "@isagentready/scanner/fetcher";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import {
  addLinks,
  addReason,
  coverage,
  type CrawlState,
  nextUrl,
  normalizeCandidate,
  recordPage,
  startCrawl,
  type TextFetch,
} from "../src/Crawler.ts";

const origin = "https://example.com";

const text = (status: number, body: string): TextResult => ({
  status,
  body,
  final_url: "",
  headers: {},
  content_type: "text/plain",
});

/** A text fetch from a map of path to answer. A missing path answers 404. */
const network =
  (answers: Readonly<Record<string, TextResult>>, calls: Array<string> = []): TextFetch =>
  (url) =>
    Effect.sync(() => {
      calls.push(url);
      return Result.succeed(answers[new URL(url).pathname] ?? text(404, ""));
    });

/** `body` with spaces after it, to exactly `bytes` UTF-8 bytes. */
const padded = (body: string, bytes: number): string =>
  `${body}${Str.repeat(" ", bytes - body.length)}`;

/** The crawl state after the first page, with an empty queue. */
const afterFirstPage = (limit: number): Effect.Effect<CrawlState> =>
  Effect.map(startCrawl(origin, limit, network({})), (state) =>
    recordPage(nextUrl(state)?.state ?? state, "completed"),
  );

const links = (count: number, href: (index: number) => string): string =>
  Arr.join(
    Arr.makeBy(count, (index) => `<a href="${href(index)}">link</a>`),
    "",
  );

describe("robots.txt", () => {
  it.effect("counts the size bound in UTF-8 bytes, not in characters", () =>
    Effect.gen(function* () {
      for (const body of [`${Str.repeat("#", 1_999_999)}é`, Str.repeat("é", 1_000_001)]) {
        const calls: Array<string> = [];
        const state = yield* startCrawl(
          origin,
          2,
          network({ "/robots.txt": text(200, body) }, calls),
        );
        expect(coverage(state).robots).toBe("unavailable");
        expect(coverage(state).reasons).toEqual(["robots_unavailable"]);
        expect(calls).toEqual([`${origin}/robots.txt`]);
      }
    }),
  );

  it.effect("treats each 4xx status as a missing robots.txt and a 5xx status as unavailable", () =>
    Effect.gen(function* () {
      const states: Array<string | undefined> = [];
      for (const status of [400, 499, 500]) {
        const state = yield* startCrawl(origin, 2, network({ "/robots.txt": text(status, "") }));
        states.push(coverage(state).robots);
      }
      expect(states).toEqual(["missing", "missing", "unavailable"]);
    }),
  );

  it.effect("reads a Sitemap line only when the line holds the directive and one URL", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      yield* startCrawl(
        origin,
        2,
        network(
          {
            "/robots.txt": text(
              200,
              `# Sitemap: ${origin}/commented.xml\nSitemap: ${origin}/extra.xml trailing\nSitemap: ${origin}/listed.xml\n`,
            ),
          },
          calls,
        ),
      );
      expect(calls).toEqual([
        `${origin}/robots.txt`,
        `${origin}/sitemap.xml`,
        `${origin}/listed.xml`,
      ]);
    }),
  );

  it.effect("blocks the bare origin when robots.txt disallows /", () =>
    Effect.gen(function* () {
      const state = yield* startCrawl(
        origin,
        2,
        network({ "/robots.txt": text(200, "User-agent: *\nDisallow: /") }),
      );
      expect([nextUrl(state)?.url, nextUrl(state)?.allowed]).toEqual([origin, false]);
    }),
  );

  it.effect.each([
    ["User-agent: *\nAllow: /\nDisallow: /*", false],
    ["User-agent: *\nDisallow: /a\n\nUser-agent: MJ12bot\nDisallow: /", true],
  ] as const)("reads the groups and the longest rule of %j", ([body, allowed]) =>
    Effect.gen(function* () {
      const state = yield* startCrawl(origin, 2, network({ "/robots.txt": text(200, body) }));
      expect(nextUrl(state)?.allowed).toBe(allowed);
    }),
  );
});

describe("sitemaps", () => {
  it.effect("ignores a gone sitemap and names a failed one", () =>
    Effect.gen(function* () {
      const urlset = `<urlset><url><loc>${origin}/page</loc></url></urlset>`;
      const gone = yield* startCrawl(origin, 2, network({ "/sitemap.xml": text(410, urlset) }));
      expect([coverage(gone).reasons, coverage(gone).discovered]).toEqual([[], 1]);
      const failed = yield* startCrawl(origin, 2, network({ "/sitemap.xml": text(500, urlset) }));
      expect([coverage(failed).reasons, coverage(failed).discovered]).toEqual([
        ["sitemap_discovery_failed"],
        1,
      ]);
    }),
  );

  it.effect("reads a sitemap of exactly 2 000 000 bytes", () =>
    Effect.gen(function* () {
      const body = padded(`<urlset><url><loc>${origin}/page</loc></url></urlset>`, 2_000_000);
      const state = yield* startCrawl(origin, 2, network({ "/sitemap.xml": text(200, body) }));
      expect([coverage(state).reasons, coverage(state).discovered]).toEqual([[], 2]);
    }),
  );

  it.effect(
    "marks the crawl as truncated at the sitemap document limit, also with an empty queue",
    () =>
      Effect.gen(function* () {
        const children = Arr.join(
          Arr.makeBy(10, (index) => `<sitemap><loc>${origin}/s${index}.xml</loc></sitemap>`),
          "",
        );
        const state = yield* startCrawl(
          origin,
          2,
          network({ "/sitemap.xml": text(200, `<sitemapindex>${children}</sitemapindex>`) }),
        );
        const result = coverage(nextUrl(state)?.state ?? state);
        expect([result.truncated, result.reasons]).toEqual([true, ["sitemap_document_limit"]]);
      }),
  );
});

describe("coverage", () => {
  it.effect("is complete when every discovered page was audited", () =>
    Effect.gen(function* () {
      const result = coverage(yield* afterFirstPage(1));
      expect([result.truncated, result.reasons, result.scanned]).toEqual([false, [], 1]);
      expect(result.scope).toBe(
        "Discovered same-origin public HTML without query strings; not proof of complete site coverage",
      );
    }),
  );

  it.effect("adds a reason once", () =>
    Effect.gen(function* () {
      const state = yield* afterFirstPage(1);
      expect(addReason(addReason(state, "time_limit"), "time_limit").reasons).toEqual([
        "time_limit",
      ]);
    }),
  );
});

describe("the discovery bounds", () => {
  it.effect(
    "reads exactly five times the page limit of links from a page without the link limit",
    () =>
      Effect.gen(function* () {
        const state = yield* afterFirstPage(1);
        const result = coverage(
          addLinks(
            state,
            links(5, (index) => `/p${index}`),
            origin,
          ),
        );
        expect([result.discovered, result.reasons]).toEqual([5, ["discovery_limit", "page_limit"]]);
      }),
  );

  it.effect("marks the crawl as truncated at the discovery limit, also with an empty queue", () =>
    Effect.gen(function* () {
      let state = addLinks(
        yield* afterFirstPage(1),
        links(4, (index) => `/p${index}`),
        origin,
      );
      for (let next = nextUrl(state); next !== null; next = nextUrl(state)) {
        state = next.state;
      }
      const result = coverage(addLinks(state, '<a href="/new">new</a>', origin));
      expect([result.discovered, result.truncated, result.reasons]).toEqual([
        5,
        true,
        ["discovery_limit"],
      ]);
    }),
  );

  it.effect(
    "marks the crawl as truncated when a page has too many links, also with an empty queue",
    () =>
      Effect.gen(function* () {
        const state = yield* afterFirstPage(1);
        const result = coverage(
          addLinks(
            state,
            links(6, (index) => `mailto:p${index}@example.com`),
            origin,
          ),
        );
        expect([result.discovered, result.truncated, result.reasons]).toEqual([
          1,
          true,
          ["html_link_limit"],
        ]);
      }),
  );

  it.effect("keeps a URL of exactly 2 048 bytes and reads a page of exactly 2 000 000 bytes", () =>
    Effect.gen(function* () {
      const state = yield* afterFirstPage(2);
      const longest = `/${Str.repeat("a", 2048 - origin.length - 1)}`;
      const html = padded(`<a href="${longest}">a</a><a href="${longest}b">b</a>`, 2_000_000);
      const result = coverage(addLinks(state, html, origin));
      expect([result.discovered, result.excluded_candidates, result.reasons]).toEqual([2, 1, []]);
      expect(nextUrl(addLinks(state, html, origin))?.url).toBe(`${origin}${longest}`);
    }),
  );

  it.effect("excludes a link that resolves against a page of another origin", () =>
    Effect.gen(function* () {
      const state = yield* afterFirstPage(2);
      const result = coverage(
        addLinks(state, '<a href="/page">page</a>', "https://other.example/"),
      );
      expect([result.discovered, result.excluded_candidates]).toEqual([1, 1]);
    }),
  );
});

describe("normalizeCandidate", () => {
  it("gives the bare origin its root path", () => {
    expect(normalizeCandidate(origin, `${origin}/page`)).toBe(`${origin}/`);
  });
});
