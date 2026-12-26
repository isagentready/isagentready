import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type { PageResult, TextResult } from "../src/fetcher.ts";
import {
  authenticResource,
  markdownLinkTargets,
  sameOriginLinks,
  verifyLlmsLinks,
  verifyMissingPath,
  verifySitemap,
  verifySitemapResponse,
} from "../src/response-authenticity.ts";
import { makeStubFetcher } from "./support/stub-fetcher.ts";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";

const base = "https://example.com";
const missingUrl = "https://example.com/.well-known/isagentready-missing-fixed";
const fixedToken = { token: Effect.succeed("fixed") };

const page = (status: number, body: string, finalUrl: string): PageResult => ({
  status,
  body,
  headers: {},
  final_url: finalUrl,
});

const text = (status: number, body: string, finalUrl: string): TextResult => ({
  status,
  body,
  content_type: "text/plain",
  headers: {},
  final_url: finalUrl,
});

describe("verifyMissingPath", () => {
  it.effect("uses one injectable token and accepts a genuine 404", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        pageSameOrigin: { [missingUrl]: page(404, "not found", missingUrl) },
      });
      const result = yield* verifyMissingPath(base, "home", fixedToken).pipe(
        Effect.provide(stub.layer),
      );
      expect(result).toEqual({
        _tag: "Missing",
        url: missingUrl,
        final_url: missingUrl,
        status: 404,
        request_count: 1,
      });
      expect(stub.calls).toEqual([{ operation: "fetchPageSameOrigin", url: missingUrl }]);
    }),
  );

  it.effect("removes unsafe characters from the token", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        pageSameOrigin: { [missingUrl]: page(410, "", missingUrl) },
      });
      const result = yield* verifyMissingPath(base, "home", {
        token: Effect.succeed("fi/x.e?d"),
      }).pipe(Effect.provide(stub.layer));
      expect(result._tag).toBe("Missing");
    }),
  );

  it.effect("rejects a cross-origin final redirect", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        pageSameOrigin: { [missingUrl]: page(404, "not found", "https://other.example/missing") },
      });
      const result = yield* verifyMissingPath(base, "home", fixedToken).pipe(
        Effect.provide(stub.layer),
      );
      expect(result).toEqual({ _tag: "CrossOriginRedirect" });
    }),
  );

  it.effect("bounds soft-404 comparison evidence", () =>
    Effect.gen(function* () {
      const body = Str.repeat("landing page ", 2_000);
      const stub = makeStubFetcher({
        pageSameOrigin: { [missingUrl]: page(200, body, missingUrl) },
      });
      const result = yield* verifyMissingPath(base, body, fixedToken).pipe(
        Effect.provide(stub.layer),
      );
      expect(result._tag === "Soft404" && result.compared_bytes).toBe(8_192);
      expect(result._tag === "Soft404" && result.similar_to_home).toBe(true);
    }),
  );

  // Elixir passes raw bytes here. The fetcher of the port gives a string in
  // which each invalid byte is U+FFFD, so the test uses that form.
  it.effect("compares bodies with replaced invalid bytes", () =>
    Effect.gen(function* () {
      const body = '<meta content="404����">';
      const stub = makeStubFetcher({
        pageSameOrigin: { [missingUrl]: page(200, body, missingUrl) },
      });
      const result = yield* verifyMissingPath(base, body, fixedToken).pipe(
        Effect.provide(stub.layer),
      );
      expect(result._tag === "Soft404" && result.similar_to_home).toBe(true);
    }),
  );

  it.effect("reports another status and a failed request", () =>
    Effect.gen(function* () {
      const unexpected = yield* verifyMissingPath(base, "home", fixedToken).pipe(
        Effect.provide(
          makeStubFetcher({ pageSameOrigin: { [missingUrl]: page(403, "no", missingUrl) } }).layer,
        ),
      );
      expect(unexpected).toEqual({ _tag: "UnexpectedStatus", status: 403 });
      const failed = yield* verifyMissingPath(base, "home", fixedToken).pipe(
        Effect.provide(makeStubFetcher().layer),
      );
      expect(failed._tag).toBe("RequestFailed");
      const unsupported = yield* verifyMissingPath(base, "home", fixedToken).pipe(
        Effect.provide(makeStubFetcher({ unsupported: ["fetchPageSameOrigin"] }).layer),
      );
      expect(unsupported._tag).toBe("RequestFailed");
    }),
  );
});

describe("verifySitemap", () => {
  const sitemapUrl = "https://example.com/sitemap.xml";

  it.effect("validates lastmod and only fetches a bounded same-origin sample", () =>
    Effect.gen(function* () {
      const sitemap = `<?xml version="1.0"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/a</loc><lastmod>2026-08-24</lastmod></url>
  <url><loc>https://example.com/b</loc><lastmod>2026-08-24T10:30:00Z</lastmod></url>
  <url><loc>https://example.com/c</loc></url>
  <url><loc>https://example.com/d</loc></url>
</urlset>
`;
      const pages = Rec.fromEntries(
        Arr.map(["a", "b", "c"], (path) => [`${base}/${path}`, text(200, path, `${base}/${path}`)]),
      );
      const stub = makeStubFetcher({
        textSameOrigin: { [sitemapUrl]: text(200, sitemap, sitemapUrl), ...pages },
      });
      const result = yield* verifySitemap(base, sitemapUrl).pipe(Effect.provide(stub.layer));
      expect(result).toEqual({
        ok: true,
        evidence: {
          entry_limit: 1_000,
          sampled_urls: 3,
          successful_urls: 3,
          total_urls: 4,
          valid_lastmods: 2,
        },
      });
      expect(stub.count("fetchTextSameOrigin", `${base}/d`)).toBe(0);
    }),
  );

  it.effect("rejects cross-origin entries and invalid lastmod", () =>
    Effect.gen(function* () {
      const sitemap = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://other.example/a</loc><lastmod>yesterday</lastmod></url>
</urlset>`;
      const stub = makeStubFetcher({
        textSameOrigin: { [sitemapUrl]: text(200, sitemap, sitemapUrl) },
      });
      const result = yield* verifySitemap(base, sitemapUrl).pipe(Effect.provide(stub.layer));
      expect(result).toEqual({ ok: false, reasons: ["invalid_lastmod", "cross_origin_url"] });
    }),
  );

  it.effect("rejects DTD and entity declarations before XML parsing", () =>
    Effect.gen(function* () {
      const sitemap = `<!DOCTYPE urlset [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/&xxe;</loc></url>
</urlset>`;
      const stub = makeStubFetcher({
        textSameOrigin: { [sitemapUrl]: text(200, sitemap, sitemapUrl) },
      });
      const result = yield* verifySitemap(base, sitemapUrl).pipe(Effect.provide(stub.layer));
      expect(result).toEqual({ ok: false, reasons: ["unsafe_xml_declaration"] });
    }),
  );

  it.effect("rejects a malformed sitemap", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        textSameOrigin: { [sitemapUrl]: text(200, "<urlset><url></urlset>", sitemapUrl) },
      });
      const result = yield* verifySitemap(base, sitemapUrl).pipe(Effect.provide(stub.layer));
      expect(result).toEqual({ ok: false, reasons: ["invalid_xml"] });
    }),
  );

  it.effect("rejects namespace-prefixed entries above the bound before building a DOM", () =>
    Effect.gen(function* () {
      const entries = Arr.join(
        Arr.makeBy(
          1_001,
          (index) => `<sm:url><sm:loc>https://example.com/${index + 1}</sm:loc></sm:url>`,
        ),
        "",
      );
      const sitemap = `<sm:urlset xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</sm:urlset>`;
      const stub = makeStubFetcher({
        textSameOrigin: { [sitemapUrl]: text(200, sitemap, sitemapUrl) },
      });
      const result = yield* verifySitemap(base, sitemapUrl).pipe(Effect.provide(stub.layer));
      expect(result).toEqual({ ok: false, reasons: ["sitemap_entry_limit_exceeded"] });
    }),
  );

  it.effect("parses an already guarded sitemap response without refetching it", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        textSameOrigin: { [`${base}/a`]: text(200, "ok", `${base}/a`) },
      });
      const result = yield* verifySitemapResponse(
        base,
        sitemapUrl,
        text(
          200,
          `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/a</loc></url>
</urlset>`,
          sitemapUrl,
        ),
      ).pipe(Effect.provide(stub.layer));
      expect(result.ok && result.evidence).toMatchObject({ sampled_urls: 1, successful_urls: 1 });
      expect(stub.calls).toEqual([{ operation: "fetchTextSameOrigin", url: `${base}/a` }]);
    }),
  );

  it.effect("still requires a same-origin requested URL for a supplied response", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher();
      const result = yield* verifySitemapResponse(
        base,
        "https://other.example/sitemap.xml",
        text(200, "<urlset><url><loc>https://example.com/a</loc></url></urlset>", sitemapUrl),
      ).pipe(Effect.provide(stub.layer));
      expect(result).toEqual({ ok: false, reasons: ["cross_origin_url"] });
      expect(stub.calls).toEqual([]);
    }),
  );

  it.effect("does not let an apex sitemap redirect authorize www entries", () =>
    Effect.gen(function* () {
      const result = yield* verifySitemapResponse(
        base,
        sitemapUrl,
        text(
          200,
          "<urlset><url><loc>https://www.example.com/en</loc></url></urlset>",
          "https://www.example.com/sitemap.xml",
        ),
      ).pipe(Effect.provide(makeStubFetcher().layer));
      expect(result).toEqual({ ok: false, reasons: ["cross_origin_url"] });
    }),
  );

  it.effect("marks an unreachable sampled URL first and counts the root without a fetch", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        textSameOrigin: { [`${base}/gone`]: text(404, "gone", `${base}/gone`) },
      });
      const result = yield* verifySitemapResponse(
        base,
        sitemapUrl,
        text(
          200,
          "<urlset><url><loc>https://example.com/</loc></url><url><loc>https://example.com/gone</loc><lastmod>x</lastmod></url></urlset>",
          sitemapUrl,
        ),
      ).pipe(Effect.provide(stub.layer));
      expect(result).toEqual({ ok: false, reasons: ["unreachable_url", "invalid_lastmod"] });
      expect(stub.count("fetchTextSameOrigin", `${base}/`)).toBe(0);
    }),
  );

  it.effect("verifies at most two same-origin child sitemaps of an index", () =>
    Effect.gen(function* () {
      const child = (name: string): string => `${base}/${name}.xml`;
      const childBody = "<urlset><url><loc>https://example.com/</loc></url></urlset>";
      const stub = makeStubFetcher({
        textSameOrigin: {
          [child("one")]: text(200, childBody, child("one")),
          [child("two")]: text(200, childBody, child("two")),
        },
      });
      const index = `<sitemapindex>
  <sitemap><loc>https://other.example/x.xml</loc></sitemap>
  <sitemap><loc>${child("one")}</loc></sitemap>
  <sitemap><loc>${child("two")}</loc></sitemap>
  <sitemap><loc>${child("three")}</loc></sitemap>
</sitemapindex>`;
      const result = yield* verifySitemapResponse(
        base,
        sitemapUrl,
        text(200, index, sitemapUrl),
      ).pipe(Effect.provide(stub.layer));
      expect(result).toEqual({
        ok: true,
        evidence: { entry_limit: 1_000, sampled_sitemaps: 2, total_sitemaps: 4 },
      });
      expect(stub.count("fetchTextSameOrigin", child("three"))).toBe(0);
    }),
  );

  it.effect("rejects a nested index and an index without same-origin children", () =>
    Effect.gen(function* () {
      const nested = `${base}/nested.xml`;
      const stub = makeStubFetcher({
        textSameOrigin: {
          [nested]: text(
            200,
            `<sitemapindex><sitemap><loc>${nested}</loc></sitemap></sitemapindex>`,
            nested,
          ),
        },
      });
      const deep = yield* verifySitemapResponse(
        base,
        sitemapUrl,
        text(
          200,
          `<sitemapindex><sitemap><loc>${nested}</loc></sitemap></sitemapindex>`,
          sitemapUrl,
        ),
      ).pipe(Effect.provide(stub.layer));
      expect(deep).toEqual({ ok: false, reasons: ["invalid_child_sitemap"] });
      const foreign = yield* verifySitemapResponse(
        base,
        sitemapUrl,
        text(
          200,
          "<sitemapindex><sitemap><loc>https://other.example/a.xml</loc></sitemap></sitemapindex>",
          sitemapUrl,
        ),
      ).pipe(Effect.provide(stub.layer));
      expect(foreign).toEqual({ ok: false, reasons: ["cross_origin_url"] });
    }),
  );
});

describe("verifyLlmsLinks", () => {
  it.effect("resolves relative targets and only fetches successful same-origin samples", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        textSameOrigin: { [`${base}/docs`]: text(200, "# Docs", `${base}/docs`) },
      });
      const result = yield* verifyLlmsLinks(
        base,
        "# Product\n\n- [Docs](/docs)\n- [External](https://outside.example/docs)",
      ).pipe(Effect.provide(stub.layer));
      expect(result).toEqual({
        ok: true,
        evidence: { declared_links: 2, failed_links: 0, sampled_links: 1, successful_links: 1 },
      });
      expect(stub.count("fetchTextSameOrigin", "https://outside.example/docs")).toBe(0);
    }),
  );

  it.effect("reports missing same-origin targets", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        textSameOrigin: { [`${base}/missing`]: text(404, "missing", `${base}/missing`) },
      });
      const result = yield* verifyLlmsLinks(base, "# Product\n\n- [Docs](/missing)").pipe(
        Effect.provide(stub.layer),
      );
      expect(result.ok).toBe(false);
      expect(result.evidence.failed_links).toBe(1);
    }),
  );

  const docs = (count: number): Record<string, TextResult> =>
    Rec.fromEntries(
      Arr.makeBy(count, (index) => {
        const url = `${base}/docs/${index + 1}`;
        return [url, text(200, "ok", url)];
      }),
    );

  it.effect("stops link extraction at the sampling bound", () =>
    Effect.gen(function* () {
      const body = Arr.join(
        Arr.makeBy(5_000, (index) => `- [Doc ${index + 1}](/docs/${index + 1})`),
        "\n",
      );
      const result = yield* verifyLlmsLinks(base, body).pipe(
        Effect.provide(makeStubFetcher({ textSameOrigin: docs(3) }).layer),
      );
      expect(result.evidence).toEqual({
        declared_links: 3,
        failed_links: 0,
        sampled_links: 3,
        successful_links: 3,
      });
    }),
  );

  it.effect("does not spend sample slots on external and duplicate leading links", () =>
    Effect.gen(function* () {
      const body = `- [External 1](https://one.invalid/docs)
- [External 2](https://two.invalid/docs)
- [External 3](https://three.invalid/docs)
- [Duplicate](/docs/1)
- [Duplicate again](/docs/1)
- [Docs 2](/docs/2)
- [Docs 3](/docs/3)
`;
      const result = yield* verifyLlmsLinks(base, body).pipe(
        Effect.provide(makeStubFetcher({ textSameOrigin: docs(3) }).layer),
      );
      expect(result.evidence).toEqual({
        declared_links: 7,
        failed_links: 0,
        sampled_links: 3,
        successful_links: 3,
      });
    }),
  );

  it.effect("stops at the candidate and byte budgets", () =>
    Effect.gen(function* () {
      const local = `${base}/after-budget`;
      const layer = makeStubFetcher({ textSameOrigin: { [local]: text(200, "ok", local) } }).layer;
      const external = Arr.join(
        Arr.makeBy(64, (index) => `- [External](https://${index + 1}.invalid/docs)`),
        "\n",
      );
      const candidates = yield* verifyLlmsLinks(base, `${external}\n- [Local](/after-budget)`).pipe(
        Effect.provide(layer),
      );
      expect(candidates.ok).toBe(false);
      expect(candidates.evidence).toMatchObject({ declared_links: 64, sampled_links: 0 });
      const bytes = yield* verifyLlmsLinks(
        base,
        `${Str.repeat("x", 65_536)}\n- [Local](/after-budget)`,
      ).pipe(Effect.provide(layer));
      expect(bytes.evidence).toMatchObject({ declared_links: 0, sampled_links: 0 });
    }),
  );

  it.effect("does not split a multibyte character at the byte boundary", () =>
    Effect.gen(function* () {
      const result = yield* verifyLlmsLinks(base, `${Str.repeat("x", 65_535)}é`).pipe(
        Effect.provide(makeStubFetcher().layer),
      );
      expect(result).toEqual({
        ok: false,
        evidence: { declared_links: 0, failed_links: 0, sampled_links: 0, successful_links: 0 },
      });
    }),
  );

  // Elixir stops at the first invalid byte. The fetcher of the port and of
  // the Elixir scanner replaces each invalid byte with U+FFFD before a
  // checker reads the body, so the scan reads on, as Elixir does in production.
  it.effect("reads on after a replaced invalid byte", () =>
    Effect.gen(function* () {
      const result = yield* verifyLlmsLinks(base, "valid prefix�\n- [Docs](/docs)").pipe(
        Effect.provide(makeStubFetcher().layer),
      );
      expect(result).toEqual({
        ok: false,
        evidence: { declared_links: 1, failed_links: 1, sampled_links: 1, successful_links: 0 },
      });
    }),
  );

  it.effect("keeps an early link when a large body ends its budget mid-character", () =>
    Effect.gen(function* () {
      const link = "- [Docs](/docs)\n";
      const body = `${link}${Str.repeat("x", 65_535 - link.length)}é${Str.repeat("trailing", 10_000)}`;
      const result = yield* verifyLlmsLinks(base, body).pipe(
        Effect.provide(
          makeStubFetcher({ textSameOrigin: { [`${base}/docs`]: text(200, "ok", `${base}/docs`) } })
            .layer,
        ),
      );
      expect(result).toEqual({
        ok: true,
        evidence: { declared_links: 1, failed_links: 0, sampled_links: 1, successful_links: 1 },
      });
    }),
  );
});

describe("markdownLinkTargets", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Each expectation is `Regex.scan/3` with `@markdown_link_pattern` on Elixir 1.20.5.
  it.each([
    ["[Docs](/docs)", ["/docs"]],
    ['[Docs](/docs "Title")', ["/docs"]],
    ['[Docs](/docs  "Title" )', []],
    ["[[a](/x)", ["/x"]],
    ["[[](/x)", ["/x"]],
    ["[[](bad )[ok](/y)", ["/y"]],
    ["[](/x)", []],
    ["[a]()", []],
    ["[a]( /x)[b](/y)", ["/y"]],
    ["[a](/x y)", []],
    ['[a](/x "t1" "t2")', []],
    ['[a](/x "unclosed[b](/y "t")', ["/y"]],
    ['[a](foo[b](/y "t"x) "z")', []],
    ['[a](foo[b](/y) "t"x)', ["foo[b](/y"]],
    ['[a](/x\u0085"t")', ["/x"]],
    ['[😀](/x "🎉")', ["/x"]],
    ["[a]\n(/x)", []],
    ["[a\n](/x)[b](/y)", ["/x", "/y"]],
  ])("scans %j", (input, expected) => {
    expect(markdownLinkTargets(input)).toEqual(expected);
  });

  it("scans links without allocating Int32Array position tables", () => {
    const int32Spy = vi.spyOn(globalThis, "Int32Array");
    expect(markdownLinkTargets('[Docs](/docs "Title")\n[API](/api)')).toEqual(["/docs", "/api"]);
    expect(int32Spy).not.toHaveBeenCalled();
  });

  it.each([
    ["unclosed link brackets", 12_500, (size: number) => Str.repeat("[", size)],
    ["unclosed link targets", 6_250, (size: number) => Str.repeat("[a](x", size)],
    [
      "nested brackets before a target",
      6_250,
      (size: number) => `${Str.repeat("[a", size)}](${Str.repeat("x", size)}`,
    ],
    ["unclosed link titles", 6_250, (size: number) => Str.repeat('[a](x "', size)],
  ] as const)(
    "scans hostile input (%s) in linear time",
    scalingTestOptions,
    (_name, size, make) => {
      expectLinearTime(size, make, markdownLinkTargets);
    },
  );
});

describe("authenticResource and sameOriginLinks", () => {
  it("accepts a distinct same-origin 2xx body", () => {
    const response = { status: 200, body: "# Guide", final_url: `${base}/llms.txt` };
    expect(authenticResource(base, `${base}/llms.txt`, "<html>home</html>", response)).toBe(true);
    expect(authenticResource(base, `${base}/llms.txt`, "  # Guide\n", response)).toBe(false);
    expect(authenticResource(base, `${base}/x`, "home", { ...response, status: 302 })).toBe(false);
    expect(authenticResource(base, `${base}/x`, "home", { ...response, body: " \n" })).toBe(false);
    expect(
      authenticResource(base, `${base}/x`, "home", {
        ...response,
        final_url: "https://other.example/",
      }),
    ).toBe(false);
  });

  it("lists same-origin anchors once, without fragments, userinfo or long URLs", () => {
    const html = `<a href="/a#top">A</a><a href=" /a ">A again</a><a href="https://other.example/b">B</a>
<a href="https://user@example.com/c">C</a><a href="/${Str.repeat("x", 2_100)}">long</a><a href="docs/d?q=1">D</a>`;
    expect(sameOriginLinks(`${base}/guide/`, html)).toEqual([
      ["/a", `${base}/a`],
      ["/guide/docs/d", `${base}/guide/docs/d?q=1`],
    ]);
  });
});
