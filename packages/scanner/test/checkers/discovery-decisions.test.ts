// Decisions of the discovery checker that the ported Elixir tests do not
// reach. Each case follows the Elixir code for the same input.
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Exit from "effect/Exit";
import * as Str from "effect/String";
import { checkDnsAid } from "../../src/checkers/discovery/dns-aid.ts";
import { type Soft404Result, verifySoft404 } from "../../src/checkers/discovery/soft-404.ts";
import type { Checkpoint } from "../../src/checkpoint.ts";
import type { TextResult } from "../../src/fetcher.ts";
import { isIsoDate, isIsoDateTime, isIsoNaiveDateTime } from "../../src/iso8601.ts";
import { verifySitemapResponse } from "../../src/response-authenticity.ts";
import { makeStubFetcher } from "../support/stub-fetcher.ts";
import {
  type Mock,
  checkpoint,
  notFound,
  robots,
  robotsOnly,
  runCheck,
  text,
} from "./discovery-support.ts";

const site = "https://example.com";

const item = (
  id: string,
  responses: Readonly<Record<string, Mock>>,
  html = "",
  options: {
    readonly surfaces?: ReadonlyArray<string>;
    readonly pageStatus?: number;
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
): Effect.Effect<Checkpoint> =>
  Effect.map(
    runCheck(site, html, options.headers ?? {}, { ...robotsOnly(notFound), ...responses }, options),
    (result) => checkpoint(result, id),
  );

const apiLink = (target: string, rel: string, response: Mock): Effect.Effect<Checkpoint> =>
  item("1.9", { [`${site}${target}`]: response }, "", {
    surfaces: ["api"],
    headers: { link: `<${target}>; rel="${rel}"` },
  });

describe("1.9 API documents", () => {
  it.effect("follows a local $ref of a path item", () =>
    Effect.gen(function* () {
      const body =
        '{"openapi":"3.0.0","paths":{"/a":{"$ref":"#/components/pathItems/A"}},"components":{"pathItems":{"A":{"get":{}}}}}';
      expect(
        (yield* apiLink("/openapi.json", "service-desc", text(body, "application/json"))).status,
      ).toBe("pass");
    }),
  );

  it.effect("rejects a JSON document that is not an object", () =>
    Effect.gen(function* () {
      expect(
        (yield* apiLink("/openapi.json", "service-desc", text("[1]", "application/json"))).status,
      ).toBe("fail");
    }),
  );

  it.effect("accepts a service description up to status 299", () =>
    Effect.gen(function* () {
      const body = '{"openapi":"3.1.0","paths":{"/items":{"get":{}}}}';
      expect(
        (yield* apiLink("/openapi.json", "service-desc", text(body, "application/json", 299)))
          .status,
      ).toBe("pass");
    }),
  );

  it.effect.each<readonly [string, string]>([
    ['{"linkset":[{"anchor":"ftp://example.com","item":[{"href":"/a"}]}]}', "fail"],
    ['{"linkset":[{"anchor":"https://example.com/a b","item":[{"href":"/a"}]}]}', "fail"],
    [
      '{"linkset":[{"anchor":"https://example.com","item":[{"href":"javascript:alert(1)"}]}]}',
      "fail",
    ],
    ['{"linkset":[{"anchor":"https://example.com","item":[{"href":"/openapi.json"}]}]}', "pass"],
    [
      '{"linkset":[{"anchor":"https://example.com","item":[{"href":"//other.example/x"}]}]}',
      "fail",
    ],
  ])("grades the API catalog %s as %s", ([body, status]) =>
    Effect.gen(function* () {
      expect(
        (yield* apiLink(
          "/.well-known/api-catalog",
          "api-catalog",
          text(body, "application/linkset+json"),
        )).status,
      ).toBe(status);
    }),
  );

  it.effect("rejects service documentation with an error title", () =>
    Effect.gen(function* () {
      const body =
        "<html><head><title>404 API docs not found</title></head><body><h1>API reference</h1></body></html>";
      expect((yield* apiLink("/docs", "service-doc", text(body, "text/html"))).status).toBe("fail");
    }),
  );

  it.effect("gives the reason code and texts of unverified discovery links", () =>
    Effect.gen(function* () {
      const links = yield* item("1.9", {});
      expect(links).toMatchObject({
        status: "fail",
        reason_code: "discovery_resource_links_unverified",
        details: "No usable discovery resource was verified through links in visited content.",
        recommendation:
          "Link llms.txt, AGENTS.md, OpenAPI or well-known resources from page content, metadata or HTTP Link headers.",
      });
    }),
  );
});

describe("1.10 robots groups", () => {
  it.effect("ignores a Content-Usage line before any user-agent line", () =>
    Effect.gen(function* () {
      expect(
        (yield* item("1.10", {
          [`${site}/robots.txt`]: robots("Content-Usage: train-ai=n\nUser-agent: *\nAllow: /"),
        })).status,
      ).toBe("fail");
    }),
  );

  it.effect("starts a new group after a rule", () =>
    Effect.gen(function* () {
      const body = "User-agent: GPTBot\nAllow: /\nUser-agent: Googlebot\nContent-Usage: train-ai=n";
      expect((yield* item("1.10", { [`${site}/robots.txt`]: robots(body) })).status).toBe("fail");
    }),
  );
});

describe("1.7 Markdown bodies with another content type", () => {
  const plain = (body: string): Mock => ({
    status: 200,
    content_type: "text/plain",
    body,
    vary: "",
  });

  it.effect("needs at least 50 bytes before it reads Markdown", () =>
    Effect.gen(function* () {
      expect(yield* item("1.7", { [site]: plain("# a\n- b") })).toMatchObject({
        status: "fail",
        reason_code: "markdown_negotiation_missing",
      });
    }),
  );

  it.effect("counts one Markdown heading as a Markdown body", () =>
    Effect.gen(function* () {
      expect(
        yield* item("1.7", { [site]: plain(`# Heading here\n\n${Str.repeat("plain words ", 6)}`) }),
      ).toMatchObject({ status: "partial", score: 8, reason_code: "markdown_wrong_content_type" });
    }),
  );

  it.effect("fails plain text without Markdown", () =>
    Effect.gen(function* () {
      expect(yield* item("1.7", { [site]: plain(Str.repeat("plain words ", 8)) })).toMatchObject({
        status: "fail",
        reason_code: "markdown_negotiation_missing",
        details_bindings: { content_type: "text/plain" },
      });
    }),
  );
});

describe("1.11 and 1.12 content files", () => {
  it.effect("needs a text or Markdown type for AGENTS.md", () =>
    Effect.gen(function* () {
      const body = `# Guide\n\n${Str.repeat("Connect through the API. ", 4)}`;
      expect((yield* item("1.11", { [`${site}/AGENTS.md`]: text(body, "text/html") })).status).toBe(
        "fail",
      );
    }),
  );

  const contracts = (
    html: string,
    responses: Readonly<Record<string, Mock>> = {},
  ): Effect.Effect<Checkpoint> => item("1.12", responses, html);

  // `[$€£]` without the `u` flag is a class of bytes: see the methodology notes.
  it.effect.each<readonly [string, string]>([
    ["<p>Total $ 5</p>", "fail"],
    ["<p>Total x 5</p>", "skip"],
    ["<p>ã5</p>", "fail"],
    ["<p>¬ 5</p>", "fail"],
    ["<p>5 usd</p>", "fail"],
    ["<p>5 usdx</p>", "skip"],
    ["<p>Total $x5</p>", "skip"],
  ])("reads the pricing signal of %s as %s", ([html, status]) =>
    Effect.gen(function* () {
      expect((yield* contracts(html)).status).toBe(status);
    }),
  );

  const authMd = text(
    `# Auth\n\n${Str.repeat("Use OAuth with PKCE for each task. ", 3)}`,
    "text/markdown",
  );
  const pricingMd = text(
    `# Pricing\n\n${Str.repeat("Reads are free and paid actions ask first. ", 3)}`,
    "text/markdown",
  );
  const both = '<a href="/login">Login</a> <a href="/pricing">Pricing</a>';

  it.effect("lists the found contracts in Elixir order when all pass", () =>
    Effect.gen(function* () {
      const result = yield* contracts(both, {
        [`${site}/auth.md`]: authMd,
        [`${site}/pricing.md`]: pricingMd,
      });
      expect(result).toMatchObject({
        status: "pass",
        reason_code: null,
        details: "Found required agent content contract(s): %{contracts}.",
        details_bindings: { contracts: "pricing.md, auth.md" },
        recommendation: null,
      });
    }),
  );

  it.effect("lists the missing and found contracts when one fails", () =>
    Effect.gen(function* () {
      const result = yield* contracts(both, { [`${site}/auth.md`]: authMd });
      expect(result).toMatchObject({
        details_bindings: { missing: "pricing.md", found: "auth.md" },
        recommendation:
          "Add pricing.md at the site root with concise markdown that explains auth, pricing, limits, and support paths for agents.",
      });
    }),
  );

  it.effect("says none when no contract is found", () =>
    Effect.gen(function* () {
      const result = yield* contracts(both);
      expect(result.details_bindings).toEqual({ missing: "pricing.md, auth.md", found: "none" });
    }),
  );
});

describe("1.3 and 1.4 details", () => {
  it.effect("gives the texts of a sitemap that robots.txt names", () =>
    Effect.gen(function* () {
      const sitemap =
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc></url></urlset>';
      const result = yield* item("1.3", {
        [`${site}/robots.txt`]: robots(
          "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml",
        ),
        [`${site}/sitemap.xml`]: text(sitemap, "application/xml"),
      });
      expect(result).toMatchObject({
        status: "pass",
        reason_code: null,
        details: "Valid XML sitemap found at %{url} and referenced from robots.txt.",
        recommendation: null,
      });
    }),
  );

  it.effect("rejects an llms.txt that answers with another status", () =>
    Effect.gen(function* () {
      const result = yield* item("1.4", {
        [`${site}/llms.txt`]: text(
          "# Site\n\nSee https://example.com for docs.",
          "text/plain",
          404,
        ),
      });
      expect(result).toMatchObject({ status: "fail", reason_code: "llms_txt_missing" });
    }),
  );
});

describe("1.5 and 1.8 details", () => {
  it.effect("names the directives that pass", () =>
    Effect.gen(function* () {
      const result = yield* item("1.5", {}, '<meta name="robots" content="index, follow">');
      expect(result.details).toBe(
        "Directives found: %{directives}. No restrictive directives detected.",
      );
    }),
  );

  it.effect("passes a page after a recoverable fetch failure without a status binding", () =>
    Effect.gen(function* () {
      const result = yield* item("1.8", {}, "", { pageStatus: 0 });
      expect(result).toMatchObject({
        status: "pass",
        score: 15,
        details: "Page is accessible to bots.",
      });
      expect(result.details_bindings).toEqual({
        missing_path_result: "verification_unavailable",
        missing_path_status: "unknown",
      });
    }),
  );
});

describe("1.14 and 1.15 decisions", () => {
  it.effect("dies on DNS answer data that Elixir cannot print, as the Elixir lookup crashes", () =>
    Effect.gen(function* () {
      const answers = {
        "https://dns.google/resolve?name=_index._agents.example.com&type=SVCB": {
          Status: 0,
          Answer: [{ name: "x", type: 64, data: { nested: true } }],
        },
      };
      const exit = yield* Effect.exit(
        checkDnsAid("example.com").pipe(Effect.provide(makeStubFetcher({ json: answers }).layer)),
      );
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  it.effect("gives no recommendation or example for an SVCB pass", () =>
    Effect.gen(function* () {
      const result = yield* checkDnsAid("example.com").pipe(
        Effect.provide(
          makeStubFetcher({
            json: {
              "https://dns.google/resolve?name=_index._agents.example.com&type=SVCB": {
                Status: 0,
                Answer: [{ name: "x", type: 64, data: "1 example.com." }],
              },
            },
          }).layer,
        ),
      );
      expect(result).toMatchObject({
        details: "Found DNS-AID SVCB/HTTPS records for %{names}.",
        recommendation: null,
        code_example: null,
      });
    }),
  );

  it.effect("skips an anchor without href and takes the next pricing link", () =>
    Effect.gen(function* () {
      const result = yield* item(
        "1.15",
        { [`${site}/plans`]: { status: 200, body: "<p>$19 per month</p>" } },
        '<a>Pricing</a><a href="/plans">Plans</a>',
      );
      expect(result).toMatchObject({
        status: "pass",
        observed: { url: `${site}/plans`, source: "link" },
      });
    }),
  );

  it.effect("fails a linked pricing page that redirects to another origin", () =>
    Effect.gen(function* () {
      const result = yield* item(
        "1.15",
        {
          [`${site}/plans`]: {
            status: 200,
            body: "<p>$19</p>",
            final_url: "https://other.example/plans",
          },
        },
        '<a href="/plans">Plans</a>',
      );
      expect(result).toMatchObject({
        status: "fail",
        reason_code: "pricing_page_unreachable",
        observed: { final_url: "https://other.example/plans", http_status: 200 },
      });
    }),
  );
});

describe("1.13 probe", () => {
  it.effect("accepts a 410 for the unknown path, as a 404", () =>
    Effect.gen(function* () {
      const url = `${site}/isagentready-missing-t`;
      const result: Soft404Result = yield* verifySoft404(site, "home", Effect.succeed("t")).pipe(
        Effect.provide(
          makeStubFetcher({
            pageSameOrigin: { [url]: { body: "x", headers: {}, status: 410, final_url: url } },
          }).layer,
        ),
      );
      expect(result).toMatchObject({ _tag: "Missing", status: 410 });
    }),
  );

  it.effect("accepts a 404 for the unknown path", () =>
    Effect.gen(function* () {
      const url = `${site}/isagentready-missing-t`;
      const result: Soft404Result = yield* verifySoft404(site, "home", Effect.succeed("t")).pipe(
        Effect.provide(
          makeStubFetcher({
            pageSameOrigin: { [url]: { body: "x", headers: {}, status: 404, final_url: url } },
          }).layer,
        ),
      );
      expect(result).toEqual({
        _tag: "Missing",
        url,
        final_url: url,
        status: 404,
        request_count: 1,
      });
    }),
  );
});

describe("sitemap verification", () => {
  const sitemapUrl = `${site}/sitemap.xml`;
  const response = (body: string, overrides: Partial<TextResult> = {}): TextResult => ({
    body,
    status: 200,
    content_type: "application/xml",
    headers: {},
    final_url: sitemapUrl,
    ...overrides,
  });

  it.effect("rejects a supplied response that is not a success", () =>
    Effect.gen(function* () {
      const result = yield* verifySitemapResponse(
        site,
        sitemapUrl,
        response("<urlset><url><loc>https://example.com/</loc></url></urlset>", { status: 500 }),
      ).pipe(Effect.provide(makeStubFetcher().layer));
      expect(result).toEqual({ ok: false, reasons: ["cross_origin_url"] });
    }),
  );

  it.effect("rejects a supplied response that ends on another origin", () =>
    Effect.gen(function* () {
      const result = yield* verifySitemapResponse(
        site,
        sitemapUrl,
        response("<urlset><url><loc>https://example.com/</loc></url></urlset>", {
          final_url: "https://other.example/sitemap.xml",
        }),
      ).pipe(Effect.provide(makeStubFetcher().layer));
      expect(result).toEqual({ ok: false, reasons: ["cross_origin_url"] });
    }),
  );

  it.effect("fetches the root with an empty query, which is not the site root", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        textSameOrigin: {
          [`${site}/?`]: {
            body: "",
            status: 404,
            content_type: "",
            headers: {},
            final_url: `${site}/?`,
          },
        },
      });
      const result = yield* verifySitemapResponse(
        site,
        sitemapUrl,
        response("<urlset><url><loc>https://example.com/?</loc></url></urlset>"),
      ).pipe(Effect.provide(stub.layer));
      expect(result).toEqual({ ok: false, reasons: ["unreachable_url"] });
    }),
  );
});

describe("ISO 8601 offsets", () => {
  // Each row is [input, Date, DateTime, NaiveDateTime] on Elixir 1.20.5.
  it.each([
    ["2026-01-01T00:00:00+25:00", false, false, false],
    ["2026-01-01T00:00:00+24:00", false, false, false],
    ["2026-01-01T00:00:00+23:59", false, true, true],
    ["2026-01-01T00:00:00+ab", false, false, false],
    ["2026-01-01T00:00:00+00", false, true, true],
    ["2026-01-01T00:00:00-01", false, true, true],
  ] as const)("parses %s as Elixir does", (input, date, dateTime, naive) => {
    expect([isIsoDate(input), isIsoDateTime(input), isIsoNaiveDateTime(input)]).toEqual([
      date,
      dateTime,
      naive,
    ]);
  });
});

describe("decision boundaries", () => {
  it.effect.each<readonly [number, string, string | null]>([
    [200, "pass", null],
    [299, "pass", null],
    [400, "fail", "page_http_error"],
    [403, "fail", "bot_access_blocked"],
  ])("grades a page status of %s in 1.8 as %s", ([pageStatus, status, reasonCode]) =>
    Effect.gen(function* () {
      const result = yield* item("1.8", {}, "", { pageStatus });
      expect(result.status).toBe(status);
      expect(result.reason_code ?? null).toBe(reasonCode);
      if (status === "pass") {
        expect(result.details).toBe("Page returned HTTP %{status} - accessible to bots.");
      }
    }),
  );

  it.effect("counts an article element as an editorial page in 1.6", () =>
    Effect.gen(function* () {
      expect(
        yield* item("1.6", {}, "<html><body><article>Text</article></body></html>"),
      ).toMatchObject({
        status: "fail",
        reason_code: "freshness_dates_missing",
      });
    }),
  );

  it.effect("skips 1.6 on a page that is not editorial", () =>
    Effect.gen(function* () {
      expect((yield* item("1.6", {}, "<html><body><p>Text</p></body></html>")).status).toBe("skip");
    }),
  );

  const llmsText =
    "# Example\n\n> A short summary of the example site for agents.\n\n## Docs\n\n- [Guide](https://example.com/guide): the guide\n";

  it.effect("passes 1.9 without an API surface through a linked llms.txt", () =>
    Effect.gen(function* () {
      expect(
        yield* item(
          "1.9",
          { [`${site}/llms.txt`]: text(llmsText) },
          '<html><body><a href="/llms.txt">llms.txt</a></body></html>',
        ),
      ).toMatchObject({
        status: "pass",
        score: 10,
        reason_code: null,
        details: "Visited content links to a verified discovery resource.",
      });
    }),
  );

  it.effect.each([
    ['<a href="">llms</a>', "an empty target"],
    ['<a href="ftp://example.com/llms.txt">llms</a>', "another scheme"],
    ['<a href="https://other.example/llms.txt">llms</a>', "another origin"],
  ])("ignores a resource link with %s", ([html]) =>
    Effect.gen(function* () {
      const result = yield* item(
        "1.9",
        { [`${site}/llms.txt`]: text(llmsText) },
        `<html><body>${html}</body></html>`,
      );
      expect(result.status).toBe("fail");
    }),
  );

  it.effect("keeps a checkpoint without evidence or bindings free of those keys", () =>
    Effect.gen(function* () {
      const result = yield* item("1.8", {}, "", { pageStatus: 200 });
      expect(Rec.has<string, unknown>(result, "evidence")).toBe(false);
      expect(Rec.has<string, unknown>(result, "recommendation_bindings")).toBe(false);
    }),
  );
});
