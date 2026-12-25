/**
 * The probes of the discovery checker under methodology `2027-01`: the origin
 * of the probes, the choice between sitemap candidates, gzip sitemaps, and a
 * bot challenge on a missing path. Each case also runs the older rules.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expectLinearTime, heavyTestTimeout } from "@isagentready/test-support/scaling";
import * as Str from "effect/String";
import { elixirCheckerRules } from "../../src/checker-rules.ts";
import { BodyTooLarge, type FetchError, StubFailure } from "../../src/fetch-errors.ts";
import { makeFetcher, type TransportResponse } from "../../src/fetcher.ts";
import { unpackGzip } from "../../src/gzip.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { isLastmod, isWebPage, readSitemapSource } from "../../src/sitemap-reading.ts";
import { checkpoint, type Mock, runCheckWith, text } from "./discovery-support.ts";

const site = "https://example.com";
const www = "https://www.example.com";
const missing = "/isagentready-missing-fixed";
const html = "<!DOCTYPE html><html lang='en'><title>Home</title><body><h1>Home</h1></body></html>";
const elixir = elixirCheckerRules("2026-10-30");
const encoder = new TextEncoder();

const both = (responses: Record<string, Mock>, finalUrl = site) =>
  Effect.all({
    next: runCheckWith(site, html, {}, responses, {
      finalUrl,
      token: "fixed",
      rules: checkerRules202701,
    }),
    old: runCheckWith(site, html, {}, responses, { finalUrl, token: "fixed", rules: elixir }),
  });

const gzip = (content: string) =>
  Stream.fromReadableStream({
    evaluate: () => new Blob([content]).stream().pipeThrough(new CompressionStream("gzip")),
    onError: () => new StubFailure({ reason: "gzip" }),
  }).pipe(
    Stream.runCollect,
    Effect.map((chunks) => Uint8Array.from(Arr.flatMap(chunks, (chunk) => [...chunk]))),
  );

const urlset = (...locs: ReadonlyArray<string>): string =>
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${Arr.join(
    Arr.map(locs, (loc) => `<url><loc>${loc}</loc></url>`),
    "",
  )}</urlset>`;
const index = (loc: string): string =>
  `<sitemapindex><sitemap><loc>${loc}</loc></sitemap></sitemapindex>`;
const xml = (body: string): Mock => text(body, "application/xml");
const webPage = text(html, "text/html");
const robotsWith = (...sitemaps: ReadonlyArray<string>): Mock =>
  text(
    Arr.join(["User-agent: *", "Allow: /", ...Arr.map(sitemaps, (url) => `Sitemap: ${url}`)], "\n"),
  );

describe("the origin of the discovery probes", () => {
  it.effect("reads robots.txt and the missing path on the origin of the final homepage", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both(
        {
          // The requested host sends every path to the homepage of the final host.
          [`${site}/robots.txt`]: { ...text(html, "text/html"), final_url: `${www}/` },
          [`${www}/robots.txt`]: robotsWith(),
          [`${www}${missing}`]: text("Not found", "text/html", 404),
        },
        `${www}/`,
      );
      expect(checkpoint(next.result, "1.1").status).toBe("pass");
      expect(checkpoint(next.result, "1.2").status).toBe("pass");
      expect(checkpoint(next.result, "1.1").code_example ?? "").not.toContain(`${site}/`);
      expect(checkpoint(next.result, "1.13")).toMatchObject({
        status: "pass",
        details_bindings: { url: `${www}${missing}` },
      });
      expect(next.mock.count(`${site}/robots.txt`)).toBe(0);
      expect(next.mock.count(`${www}/robots.txt`)).toBe(1);
      expect(checkpoint(old.result, "1.1").status).toBe("fail");
      expect(checkpoint(old.result, "1.13").status).toBe("skip");
    }),
  );
});

describe("the discovery probes of a homepage that ends on a login page of another site", () => {
  const login = `https://host.test/login?next=${encodeURIComponent(`${site}/`)}`;

  it.effect.each(["site", "page"] as const)("ask only the scanned host (%s)", (target) =>
    Effect.gen(function* () {
      const { result, mock } = yield* runCheckWith(
        site,
        '<a href="/pricing">Pricing</a><a href="/llms.txt">Docs</a><link rel="alternate" type="text/markdown" href="/read.md">',
        { link: '</openapi.json>; rel="service-desc"' },
        {
          [`${site}/robots.txt`]: text("User-agent: *\nDisallow: /signup\nDisallow: /login"),
          "https://host.test/robots.txt": text("User-agent: *\nDisallow: /"),
        },
        { finalUrl: login, token: "fixed", rules: checkerRules202701, target },
      );
      expect(checkpoint(result, "1.8").reason_code).toBe("homepage_interstitial");
      expect(checkpoint(result, "1.2").status).toBe("pass");
      // The links and headers of the login page do not count for the scanned host.
      expect(mock.count(`${site}/read.md`)).toBe(0);
      expect(checkpoint(result, "1.9").observed).toMatchObject({
        discovery_links: { advertised_urls: [] },
      });
      expect(
        Arr.filter(mock.calls, ([, called]) => URL.parse(called)?.host === "host.test"),
      ).toEqual([]);
    }),
  );
});

describe("1.3: the sitemap candidates", () => {
  const declared = `${site}/maps/`;
  const emptyChild = {
    [declared]: xml(index(`${site}/child.xml`)),
    [`${site}/child.xml`]: xml(urlset()),
  };

  it.effect("keeps the declared sitemap when a guessed path gives a web page", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both({
        [`${site}/robots.txt`]: robotsWith(declared),
        ...emptyChild,
        [`${site}/sitemap.xml`]: webPage,
        [`${site}/sitemap_index.xml`]: webPage,
      });
      expect(checkpoint(next.result, "1.3")).toMatchObject({
        status: "partial",
        observed: { url: declared, reasons: ["invalid_child_sitemap"] },
      });
      expect(checkpoint(old.result, "1.3")).toMatchObject({
        status: "fail",
        observed: { url: `${site}/sitemap_index.xml`, reasons: ["unsafe_xml_declaration"] },
      });
    }),
  );

  it.effect("keeps the better of two sitemaps, in each order", () =>
    Effect.gen(function* () {
      const broken = `${site}/broken.xml`;
      const responses = { ...emptyChild, [broken]: xml("<urlset>") };
      for (const order of [
        [declared, broken],
        [broken, declared],
      ]) {
        const { next } = yield* both({
          [`${site}/robots.txt`]: robotsWith(...order),
          ...responses,
        });
        expect(checkpoint(next.result, "1.3")).toMatchObject({
          status: "partial",
          observed: { url: declared },
        });
      }
    }),
  );

  it.effect("reports a missing sitemap when the guessed paths give web pages", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both({
        [`${site}/robots.txt`]: robotsWith(),
        [`${site}/sitemap.xml`]: webPage,
        [`${site}/sitemap_index.xml`]: text(" \n", "text/html"),
      });
      expect(checkpoint(next.result, "1.3")).toMatchObject({
        status: "fail",
        reason_code: "sitemap_missing",
      });
      expect(checkpoint(old.result, "1.3").reason_code).toBe("sitemap_invalid");
    }),
  );

  it.effect("still names a declared URL that gives a web page", () =>
    Effect.gen(function* () {
      const { next } = yield* both({
        [`${site}/robots.txt`]: robotsWith(declared),
        [declared]: webPage,
      });
      expect(checkpoint(next.result, "1.3")).toMatchObject({
        status: "fail",
        reason_code: "sitemap_invalid",
        observed: { url: declared, reasons: ["unsafe_xml_declaration"] },
      });
    }),
  );

  it.effect("reads a loc with characters outside ASCII on the same host", () =>
    Effect.gen(function* () {
      const encoded = `${site}/news/%ED%95%9C`;
      const { next, old } = yield* both({
        [`${site}/robots.txt`]: robotsWith(`${site}/sitemap.xml`),
        [`${site}/sitemap.xml`]: xml(urlset(`${site}/news/한`)),
        [encoded]: webPage,
      });
      expect(checkpoint(next.result, "1.3").status).toBe("pass");
      expect(next.mock.count(encoded)).toBe(1);
      expect(checkpoint(old.result, "1.3").observed).toMatchObject({
        reasons: ["cross_origin_url"],
      });
    }),
  );

  it.effect.each([
    "https://exämple.com/",
    "https://@example.com/é",
    "https://exam\nple.com/é",
    "https://example.com\\@other.example/é",
    "https://example.com．other.example/",
  ])("still refuses the malformed or foreign URL %j", (loc) =>
    Effect.gen(function* () {
      const { next } = yield* both({
        [`${site}/robots.txt`]: robotsWith(`${site}/sitemap.xml`),
        [`${site}/sitemap.xml`]: xml(urlset(loc)),
      });
      expect(checkpoint(next.result, "1.3").observed).toMatchObject({
        reasons: ["cross_origin_url"],
      });
    }),
  );

  it.effect("reads the Sitemap line of a robots.txt with a wrong media type", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both({
        [`${site}/robots.txt`]: text(
          `User-agent: *\nAllow: /\nSitemap: ${site}/custom.xml`,
          "application/octet-stream",
        ),
        [`${site}/custom.xml`]: xml(urlset(`${site}/`)),
      });
      expect(checkpoint(next.result, "1.3").status).toBe("pass");
      expect(checkpoint(old.result, "1.3").reason_code).toBe("sitemap_missing");
    }),
  );

  it.effect.each([
    `User-agent: *\nAllow: /\nSitemap : ${site}/custom.xml`,
    `User-agent: *\nAllow: /\nSitemap: ${site}/custom.xml # the main sitemap`,
    `User-agent: *\rAllow: /\rSitemap: ${site}/custom.xml\r`,
    `\uFEFFSitemap: ${site}/custom.xml\nUser-agent: *\nAllow: /`,
  ])("reads the Sitemap record of the robots.txt %j", (body) =>
    Effect.gen(function* () {
      const { next, old } = yield* both({
        [`${site}/robots.txt`]: text(body),
        [`${site}/custom.xml`]: xml(urlset(`${site}/`)),
      });
      expect(checkpoint(next.result, "1.3").status).toBe("pass");
      expect(checkpoint(old.result, "1.3").reason_code).toBe("sitemap_missing");
    }),
  );

  it.effect("ignores a Sitemap record in a comment", () =>
    Effect.gen(function* () {
      const { next } = yield* both({
        [`${site}/robots.txt`]: text(`User-agent: *\nAllow: /\n# Sitemap: ${site}/custom.xml`),
        [`${site}/custom.xml`]: xml(urlset(`${site}/`)),
      });
      expect(checkpoint(next.result, "1.3").reason_code).toBe("sitemap_missing");
    }),
  );

  it.effect("reads a guessed sitemap after much white space", () =>
    Effect.gen(function* () {
      const body = `${Str.repeat(" ", 5_000)}${urlset("https://other.example/")}`;
      const { next } = yield* both({ [`${site}/sitemap.xml`]: xml(body) });
      expect(checkpoint(next.result, "1.3").observed).toMatchObject({
        reasons: ["cross_origin_url"],
      });
    }),
  );

  it("knows a web page and an empty body from a sitemap", () => {
    const doctype = "<!DOCTYPE urlset>";
    expect(isWebPage({ body: '\uFEFF <?xml version="1.0"?>\n<!doctype HTML>' })).toBe(true);
    expect(isWebPage({ body: "<html lang='en'>" })).toBe(true);
    expect(isWebPage({ body: "" })).toBe(true);
    expect(isWebPage({ body: "<!-- a --> <!-- b -->\n<!DOCTYPE html>" })).toBe(true);
    expect(isWebPage({ body: `<!-- <html> -->${urlset()}` })).toBe(false);
    expect(isWebPage({ body: "<!-- a --!><!DOCTYPE html>" })).toBe(true);
    expect(isWebPage({ body: "<!--><!DOCTYPE html>" })).toBe(true);
    expect(isWebPage({ body: "<!-- <html>" })).toBe(false);
    expect(isWebPage({ body: `${doctype}${urlset()}` })).toBe(false);
    expect(isWebPage({ body: urlset() })).toBe(false);
    expect(isWebPage({ body: "", gzip: encoder.encode("x") })).toBe(false);
  });
});

describe("1.3: the limits of the sitemap protocol", () => {
  const url = `${site}/sitemap.xml`;
  const many = (count: number): string => urlset(...Arr.map(Arr.range(1, count), () => `${site}/`));
  const withLastmod = (lastmod: string): string =>
    `<urlset><url><loc>${site}/</loc><lastmod>${lastmod}</lastmod></url></urlset>`;

  it.effect("passes a sitemap with more than 1,000 URLs (old rule: fail)", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both({
        [`${site}/robots.txt`]: robotsWith(url),
        [url]: xml(many(1_001)),
      });
      expect(checkpoint(next.result, "1.3")).toMatchObject({
        status: "pass",
        observed: { entry_limit: 50_000, total_urls: 1_001 },
      });
      expect(checkpoint(old.result, "1.3").observed).toMatchObject({
        reasons: ["sitemap_entry_limit_exceeded"],
      });
    }),
  );

  it.effect("passes an index with a large child sitemap (old rule: partial)", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both({
        [`${site}/robots.txt`]: robotsWith(url),
        [url]: xml(index(`${site}/pages.xml`)),
        [`${site}/pages.xml`]: xml(many(2_000)),
      });
      expect(checkpoint(next.result, "1.3").status).toBe("pass");
      expect(checkpoint(old.result, "1.3").observed).toMatchObject({
        reasons: ["invalid_child_sitemap"],
      });
    }),
  );

  it.effect("fails a sitemap with more than 50,000 entries", () =>
    Effect.gen(function* () {
      const { next } = yield* both({
        [`${site}/robots.txt`]: robotsWith(url),
        [url]: xml(`<urlset>${Str.repeat("<url/>", 50_001)}</urlset>`),
      });
      expect(checkpoint(next.result, "1.3")).toMatchObject({
        status: "fail",
        observed: { reasons: ["sitemap_entry_limit_exceeded"] },
      });
    }),
  );

  it.effect.each([
    "2026",
    "2026-05",
    "2026-05-01",
    "2026-05-01T10:00Z",
    "2026-05-01T10:00+02:00",
    "2026-05-01T10:00:00Z",
    "2026-05-01T10:00:00.45-05:00",
    "2026-05-01T10:00:00-00:00",
    "2026-05-01T10:00-00:00",
  ])("accepts the W3C date %s", (lastmod) =>
    Effect.gen(function* () {
      const { next, old } = yield* both({
        [`${site}/robots.txt`]: robotsWith(url),
        [url]: xml(withLastmod(lastmod)),
      });
      expect(checkpoint(next.result, "1.3")).toMatchObject({
        status: "pass",
        observed: { valid_lastmods: 1 },
      });
      const isElixirDate = isLastmod(lastmod, "elixir");
      expect(checkpoint(old.result, "1.3").status).toBe(isElixirDate ? "pass" : "partial");
    }),
  );

  it("knew only a complete date in the older versions", () => {
    const dates = ["2026", "2026-05", "2026-05-01T10:00Z", "2026-05-01T10:00:00-00:00"];
    expect(Arr.filter(dates, (date) => isLastmod(date, "elixir"))).toEqual([]);
    expect(isLastmod("2026-05-01", "elixir")).toBe(true);
  });

  it.effect("reads a sitemap between 1,000,000 and 2,000,000 bytes, also as gzip", () =>
    Effect.gen(function* () {
      const body = urlset(...Arr.makeBy(1_000, (at) => `${site}/${Str.repeat("a", 1_200)}${at}`));
      expect(body.length).toBeGreaterThan(1_200_000);
      const plain = yield* both({ [`${site}/robots.txt`]: robotsWith(url), [url]: xml(body) });
      expect(checkpoint(plain.next.result, "1.3").reason_code).not.toBe("sitemap_invalid");
      expect(checkpoint(plain.old.result, "1.3").observed).toMatchObject({
        reasons: ["sitemap_too_large"],
      });
      const source = { gzip: yield* gzip(body) };
      expect((yield* readSitemapSource(source, "protocol")).ok).toBe(true);
    }),
  );

  it.effect("does not call a small file large when its bytes are not UTF-8", () =>
    Effect.gen(function* () {
      const bytes = Str.repeat("\uFFFD", 700_000);
      const page = yield* both({ [url]: text(`<!DOCTYPE html><html>${bytes}`, "text/html") });
      expect(checkpoint(page.next.result, "1.3").reason_code).toBe("sitemap_missing");
      const file = yield* both({ [`${site}/robots.txt`]: robotsWith(url), [url]: xml(bytes) });
      expect(checkpoint(file.next.result, "1.3").observed).toMatchObject({
        reasons: ["invalid_xml"],
      });
    }),
  );

  it.effect.each([
    "2026-13",
    "2026-02-30T10:00Z",
    "2026-05-01T25:00Z",
    "2026-05-01T10:00",
    "2026-05-01T10Z",
    "202",
    "20260501",
  ])("still refuses the lastmod %s", (lastmod) =>
    Effect.gen(function* () {
      const { next } = yield* both({
        [`${site}/robots.txt`]: robotsWith(url),
        [url]: xml(withLastmod(lastmod)),
      });
      expect(checkpoint(next.result, "1.3").observed).toMatchObject({
        reasons: ["invalid_lastmod"],
      });
    }),
  );
});

describe("1.3: a sitemap that the scanner does not read", () => {
  const url = `${site}/sitemap.xml`;
  const small = `${site}/small.xml`;
  const large = `${site}/large.xml`;
  const tooLarge = new BodyTooLarge({ limit: 2_000_000 });
  const twoChildren = `<sitemapindex>${Arr.join(
    Arr.map([large, small], (loc) => `<sitemap><loc>${loc}</loc></sitemap>`),
    "",
  )}</sitemapindex>`;
  const notMeasured = { status: "skip", max_score: 0, reason_code: "not_measured_unsupported" };

  it.effect("is not measured when the file is larger than the scanner reads", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both({
        [`${site}/robots.txt`]: robotsWith(url),
        [url]: tooLarge,
      });
      expect(checkpoint(next.result, "1.3")).toMatchObject({
        ...notMeasured,
        observed: { url },
      });
      expect(checkpoint(old.result, "1.3").reason_code).toBe("sitemap_missing");
    }),
  );

  it.effect("judges an index by the children that the scanner reads", () =>
    Effect.gen(function* () {
      const responses = {
        [`${site}/robots.txt`]: robotsWith(url),
        [url]: xml(twoChildren),
        [large]: tooLarge,
      };
      const good = yield* both({ ...responses, [small]: xml(urlset(`${site}/`)) });
      expect(checkpoint(good.next.result, "1.3")).toMatchObject({
        status: "pass",
        observed: { sampled_sitemaps: 1, total_sitemaps: 2 },
      });
      expect(checkpoint(good.old.result, "1.3").status).toBe("partial");
      const bad = yield* both({ ...responses, [small]: xml(urlset()) });
      expect(checkpoint(bad.next.result, "1.3").observed).toMatchObject({
        reasons: ["invalid_child_sitemap"],
      });
      const none = yield* both({ ...responses, [small]: tooLarge });
      expect(checkpoint(none.next.result, "1.3")).toMatchObject(notMeasured);
    }),
  );

  it.effect("prefers a sitemap that it reads, and an unread one to an invalid one", () =>
    Effect.gen(function* () {
      const declared = { [`${site}/robots.txt`]: robotsWith(large, small), [large]: tooLarge };
      const valid = yield* both({ ...declared, [small]: xml(urlset(`${site}/`)) });
      expect(checkpoint(valid.next.result, "1.3")).toMatchObject({
        status: "pass",
        observed: { url: small },
      });
      const invalid = yield* both({ ...declared, [small]: xml("<urlset>") });
      expect(checkpoint(invalid.next.result, "1.3")).toMatchObject({
        ...notMeasured,
        observed: { url: large },
      });
    }),
  );

  it.effect("is not measured when robots.txt names only a sitemap on another origin", () =>
    Effect.gen(function* () {
      const foreign = "https://files.example.net/sitemap.xml";
      const { next, old } = yield* both({ [`${site}/robots.txt`]: robotsWith(foreign) });
      expect(checkpoint(next.result, "1.3")).toMatchObject({
        ...notMeasured,
        observed: { url: foreign },
      });
      expect(next.mock.count(foreign)).toBe(0);
      expect(checkpoint(old.result, "1.3").reason_code).toBe("sitemap_missing");
      const own = yield* both({
        [`${site}/robots.txt`]: robotsWith(foreign),
        [url]: xml(urlset(`${site}/`)),
      });
      expect(checkpoint(own.next.result, "1.3").reason_code).toBe("sitemap_not_advertised");
      // A guessed path that answers with another file says nothing about the named sitemap.
      const other = yield* both({
        [`${site}/robots.txt`]: robotsWith(foreign),
        [url]: text('{"error":"not found"}', "application/json"),
      });
      expect(checkpoint(other.next.result, "1.3")).toMatchObject({
        ...notMeasured,
        observed: { url: foreign },
      });
      expect(checkpoint(other.old.result, "1.3").reason_code).toBe("sitemap_invalid");
      const entries = yield* both({
        [`${site}/robots.txt`]: robotsWith(foreign, url),
        [url]: xml(urlset("https://other.example/")),
      });
      expect(checkpoint(entries.next.result, "1.3").observed).toMatchObject({
        reasons: ["cross_origin_url"],
      });
    }),
  );

  it.effect.each([
    "/sitemap.xml",
    "ftp://files.example.net/sitemap.xml",
    "https://user@files.example.net/sitemap.xml",
    "https://files.example.net:99999/sitemap.xml",
    `https://files.example.net/${Str.repeat("a", 2_048)}`,
    "sitemap",
  ])("does not count the invalid Sitemap value %#", (value) =>
    Effect.gen(function* () {
      const { next } = yield* both({ [`${site}/robots.txt`]: robotsWith(value) });
      expect(checkpoint(next.result, "1.3").reason_code).toBe("sitemap_missing");
    }),
  );
});

describe("the time to find the content of a sitemap response", () => {
  it.each([
    ["white space", " "],
    ["comments", "<!-- -->"],
    ["open comments", "<!--"],
    ["declarations", "<?a?>"],
  ])(
    "is linear for many %s",
    (_name, unit) => {
      expectLinearTime(
        20_000,
        (size) => Str.repeat(unit, size),
        (body) => isWebPage({ body }),
      );
    },
    heavyTestTimeout,
  );
});

describe("1.3: gzip sitemaps", () => {
  const url = `${site}/sitemap.xml.gz`;
  const file = (bytes: Uint8Array): Mock => ({
    ...text("binary", "application/gzip"),
    gzip: bytes,
  });

  it.effect("unpacks an index and its children", () =>
    Effect.gen(function* () {
      const child = `${site}/pages.xml.gz`;
      const { next, old } = yield* both({
        [`${site}/robots.txt`]: robotsWith(url),
        [url]: file(yield* gzip(index(child))),
        [child]: file(yield* gzip(urlset(`${site}/`))),
      });
      expect(checkpoint(next.result, "1.3").status).toBe("pass");
      expect(checkpoint(old.result, "1.3").observed).toMatchObject({ reasons: ["invalid_xml"] });
    }),
  );

  it.effect("applies the size limit to the unpacked bytes", () =>
    Effect.gen(function* () {
      const bomb = yield* gzip(Str.repeat(" ", 5_000_000));
      expect(yield* unpackGzip(bomb, 1_000_000)).toEqual({ kind: "too_large" });
      expect((yield* unpackGzip(bomb, 5_000_000)).kind).toBe("ok");
      const { next } = yield* both({ [`${site}/robots.txt`]: robotsWith(url), [url]: file(bomb) });
      expect(checkpoint(next.result, "1.3").reason_code).toBe("not_measured_unsupported");
    }),
  );

  it.effect("reports a broken gzip file as unreadable", () =>
    Effect.gen(function* () {
      const whole = yield* gzip(urlset(`${site}/`));
      expect(yield* unpackGzip(whole.slice(0, -12), 1_000_000)).toEqual({ kind: "invalid" });
      expect(yield* unpackGzip(encoder.encode("text"), 1_000_000)).toEqual({ kind: "invalid" });
    }),
  );

  it.effect("gets the bytes from the fetcher, for a gzip file only", () =>
    Effect.gen(function* () {
      const bytes = yield* gzip(urlset(`${site}/`));
      const read = (body: Uint8Array) => {
        const response: TransportResponse = { status: 200, headers: {}, body, final_url: url };
        const exchange = (): Effect.Effect<TransportResponse, FetchError> =>
          Effect.succeed(response);
        return makeFetcher({
          exchange,
          tcpReachable: () => Effect.succeed(false),
        }).fetchTextSameOrigin(url);
      };
      expect((yield* read(bytes)).gzip).toEqual(bytes);
      expect(yield* read(encoder.encode("<urlset/>"))).not.toHaveProperty("gzip");
    }),
  );
});

describe("1.13: a bot challenge on the missing path", () => {
  it.effect("is an unexpected status, not a soft 404", () =>
    Effect.gen(function* () {
      const { next, old } = yield* both({
        [`${site}${missing}`]: {
          ...text("", "text/html", 202),
          headers: { "x-amzn-waf-action": "challenge" },
        },
      });
      expect(checkpoint(next.result, "1.13")).toMatchObject({
        status: "partial",
        reason_code: "missing_path_unexpected_status",
        observed: { http_status: 202 },
      });
      expect(checkpoint(old.result, "1.13").reason_code).toBe("soft_404_detected");
    }),
  );

  it.effect("is a soft 404 when the page says that it does not exist", () =>
    Effect.gen(function* () {
      const { next } = yield* both({
        [`${site}${missing}`]: text(
          '<h1>404</h1><script src="https://www.google.com/recaptcha/api.js"></script>',
          "text/html",
          202,
        ),
      });
      expect(checkpoint(next.result, "1.13").reason_code).toBe("soft_404_detected");
    }),
  );

  it.effect("still reports the homepage on a missing path as a soft 404", () =>
    Effect.gen(function* () {
      const { next } = yield* both({ [`${site}${missing}`]: webPage });
      expect(checkpoint(next.result, "1.13").reason_code).toBe("soft_404_detected");
    }),
  );
});
