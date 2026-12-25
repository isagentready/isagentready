/**
 * The evidence texts of methodology `2027-01` (`evidenceTexts: "plain"`):
 * each text names the cause in words that a site owner can act on. The rules
 * of `2026-10-30` keep their text, and the status, the score and the reason
 * code are the same under both texts.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { elixirCheckerRules } from "../../src/checker-rules.ts";
import type { Checkpoint } from "../../src/checkpoint.ts";
import {
  robotsFailureTexts,
  sitemapReasonTexts,
  unreadSitemapTexts,
} from "../../src/checkers/discovery/plain-texts.ts";
import { checkStructuredData } from "../../src/checkers/structured-data.ts";
import {
  BodyTooLarge,
  type FetchError,
  InvalidResponse,
  RequestRefused,
  TransportError,
} from "../../src/fetch-errors.ts";
import { interpolate } from "../../src/messages.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { repeat } from "../support/text.ts";
import { checkpoint, robotsOnly, runCheck, text } from "./discovery-support.ts";

const url = "https://example.com";
const sitemapUrl = `${url}/sitemap.xml`;
const home = "<html><head><title>Home</title></head><body><main><h1>Home</h1></main></body></html>";
const elixir = elixirCheckerRules("2026-10-30");

const both = (
  responses: Parameters<typeof runCheck>[3],
  options: Parameters<typeof runCheck>[4] = {},
) =>
  Effect.all([
    runCheck(url, home, {}, responses, { ...options, rules: checkerRules202701 }),
    runCheck(url, home, {}, responses, { ...options, rules: elixir }),
  ]);

const shown = (item: Checkpoint): string =>
  interpolate(item.details ?? "", item.details_bindings ?? {});

const verdict = (item: Checkpoint) => [item.status, item.score, item.max_score, item.reason_code];

const internalTerm = /%\{|%Req|\{:|(?:^|\s):[a-z]/;

describe("1.1 without a response", () => {
  const cases: ReadonlyArray<readonly [FetchError, string]> = [
    [new TransportError({ reason: "tls_error" }), "TLS"],
    [new TransportError({ reason: "closed" }), "closed the connection"],
    [new TransportError({ reason: "nxdomain" }), "did not receive a usable response"],
    [new RequestRefused({ reason: "invalid_redirect" }), "did not receive a usable response"],
    [
      new InvalidResponse({ reason: "unsupported_content_encoding" }),
      "an unsupported content encoding",
    ],
    [new RequestRefused({ reason: "redirect_downgrade" }), "from HTTPS to HTTP"],
    [new BodyTooLarge({ limit: 2_000_000 }), "2000000 bytes"],
  ];

  it.effect.each(cases)("names the cause without an internal term (%#)", ([error, words]) =>
    Effect.gen(function* () {
      const [next, old] = yield* both({ [`${url}/robots.txt`]: error });
      const plain = checkpoint(next, "1.1");
      expect(shown(plain)).toContain(words);
      expect(shown(plain)).not.toMatch(internalTerm);
      expect(shown(checkpoint(old, "1.1"))).toMatch(internalTerm);
      expect(verdict(plain)).toEqual(verdict(checkpoint(old, "1.1")));
    }),
  );

  it.effect("says that the Content-Type header is absent", () =>
    Effect.gen(function* () {
      const [next] = yield* both(robotsOnly(text("User-agent: *\nAllow: /", "")));
      expect(shown(checkpoint(next, "1.1"))).toContain("Content-Type header is missing or empty");
    }),
  );
});

describe("1.3 for a sitemap that fails a check", () => {
  const urlset = (entries: string): string =>
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</urlset>`;
  const entry = (loc: string, extra = ""): string => `<url><loc>${loc}</loc>${extra}</url>`;
  const withSitemap = (body: string) => ({
    ...robotsOnly(text(`User-agent: *\nAllow: /\nSitemap: ${sitemapUrl}`, "text/plain")),
    [sitemapUrl]: text(body, "application/xml"),
  });
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["<!DOCTYPE html><html></html>", "HTML page"],
    ["\u001f\u008b", "cannot read the response"],
    [urlset(""), "no entries with a URL"],
    [urlset(entry("https://other.example/")), "without a valid full URL on this origin"],
    [urlset("<url></url>"), "without a valid full URL on this origin"],
    [urlset(entry(`${url}/bad path`)), "without a valid full URL on this origin"],
    ["<sitemapindex><sitemap><loc/></sitemap></sitemapindex>", "no entries with a URL"],
    [`<!-- <!DOCTYPE -->${urlset(entry(`${url}/`))}`, "also in a comment"],
    [urlset(entry(`${url}/`, "<lastmod>soon</lastmod>")), "lastmod"],
    [urlset(entry(`${url}/gone`)), "did not give a complete HTTP 2xx response"],
  ];

  it.effect.each(cases)("names the failed check (%#)", ([body, words]) =>
    Effect.gen(function* () {
      const [next, old] = yield* both(withSitemap(body));
      const plain = checkpoint(next, "1.3");
      expect(shown(plain)).toContain(words);
      expect(shown(plain)).toContain(sitemapUrl);
      expect(shown(plain)).not.toMatch(/[a-z]+_[a-z]+/);
      expect(shown(checkpoint(old, "1.3"))).toContain("bounded integrity checks failed");
      expect(verdict(plain)).toEqual(verdict(checkpoint(old, "1.3")));
    }),
  );

  it.effect("names the protocol limit for a file with too many entries", () =>
    Effect.gen(function* () {
      const [next] = yield* both(withSitemap(urlset(repeat("<url/>", 50_001))));
      expect(shown(checkpoint(next, "1.3"))).toContain("more than 50,000 url or sitemap elements");
    }),
  );

  it.effect("names the possible problems when more than one check fails", () =>
    Effect.gen(function* () {
      const [next] = yield* both(
        withSitemap(
          urlset(entry("https://other.example/") + entry(`${url}/`, "<lastmod>soon</lastmod>")),
        ),
      );
      expect(shown(checkpoint(next, "1.3"))).toBe(
        `The sitemap at ${sitemapUrl} has more than one problem with its entries: entries without a valid full URL on this origin, invalid lastmod values, or pages without a complete HTTP 2xx response.`,
      );
    }),
  );
});

describe("1.13 for a redirect", () => {
  const missing = `${url}/isagentready-missing-tok`;

  const redirects = [
    `${url}/`,
    `${url}/login/alice@example.org;session=secret?state=secret#secret`,
    `${missing}?state=secret`,
  ];

  it.effect.each(redirects)("names the redirect but not its target (%#)", (finalUrl) =>
    Effect.gen(function* () {
      const [next, old] = yield* both(
        { [missing]: { status: 200, body: home, final_url: finalUrl } },
        { token: "tok" },
      );
      const plain = checkpoint(next, "1.13");
      expect(shown(plain)).toBe(
        `A randomized unknown path (${missing}) redirected to another URL on this origin, which returned HTTP 200. The final response for a missing page must be HTTP 404 or 410 (soft 404).`,
      );
      expect(plain.recommendation).toContain("the last status line must read 404 or 410");
      expect(plain).toEqual({
        ...checkpoint(old, "1.13"),
        details: plain.details,
        recommendation: plain.recommendation,
      });
    }),
  );

  it.effect("sees no redirect when only the case of the host differs", () =>
    Effect.gen(function* () {
      const [next] = yield* both(
        {
          [missing]: {
            status: 200,
            body: home,
            final_url: "https://EXAMPLE.com/isagentready-missing-tok",
          },
        },
        { token: "tok" },
      );
      expect(shown(checkpoint(next, "1.13"))).toContain(`(${missing}) returned HTTP 200`);
    }),
  );

  it.effect("keeps the text of a path that answers without a redirect", () =>
    Effect.gen(function* () {
      const [next] = yield* both({ [missing]: { status: 200, body: home } }, { token: "tok" });
      expect(shown(checkpoint(next, "1.13"))).toContain(`(${missing}) returned HTTP 200`);
    }),
  );
});

describe("site identity with one missing property", () => {
  const identityCheckpoints = (nodes: string) =>
    Effect.map(
      checkStructuredData(
        {
          url,
          finalUrl: url,
          html: `<html><head><script type="application/ld+json">${nodes}</script></head></html>`,
        },
        undefined,
        checkerRules202701,
      ),
      (result) => Arr.filter(result.checkpoints, (item) => item.id === "ia.site-identity-schema"),
    );
  const identity = (nodes: string) =>
    Effect.map(identityCheckpoints(nodes), (items) =>
      Arr.map(items, (item) => [item.score, shown(item)]),
    );
  const node = (fields: string): string =>
    `{"@context":"https://schema.org","@type":"Organization"${fields}}`;

  it.effect("names only the property that is missing", () =>
    Effect.gen(function* () {
      expect(yield* identity(node(',"name":"Example"'))).toEqual([
        [1, "Found Organization but the required property url is missing."],
      ]);
      expect(yield* identity(node(',"url":"https://example.com"'))).toEqual([
        [1, "Found Organization but the required property name is missing."],
      ]);
    }),
  );

  it.effect("names only the missing property of a subtype and of a nested node", () =>
    Effect.gen(function* () {
      const corporation =
        '{"@context":"https://schema.org","@type":"Corporation","name":"Example"}';
      expect(yield* identity(corporation)).toEqual([
        [1, "Found Corporation but the required property url is missing."],
      ]);
      const nested = `{"@context":"https://schema.org","@type":"WebPage","publisher":${node(',"name":"Example"')}}`;
      expect(yield* identity(nested)).toEqual([
        [1, "Found Organization but the required property url is missing."],
      ]);
    }),
  );

  it.effect("keeps the recorded observation of the checkpoint", () =>
    Effect.gen(function* () {
      const items = yield* identityCheckpoints(node(',"name":"Example"'));
      expect(Arr.map(items, (item) => item.observed)).toEqual([
        { types: "Organization", missing: ["name", "url"] },
      ]);
    }),
  );

  it.effect(
    "names both when both are missing, or when two nodes of no known site each lack one",
    () =>
      Effect.gen(function* () {
        const both = "Found Organization but missing required properties (name, url).";
        expect(yield* identity(node(""))).toEqual([[1, both]]);
        expect(
          yield* identity(
            `[${node(',"name":"Example"')},${node(',"url":"https://other.example"')}]`,
          ),
        ).toEqual([[1, both]]);
      }),
  );

  it.effect("asks for the name of the node of the site when another node has only a name", () =>
    Effect.gen(function* () {
      expect(
        yield* identity(`[${node(',"name":"Example"')},${node(',"url":"https://example.com"')}]`),
      ).toEqual([[1, "Found Organization but the required property name is missing."]]);
    }),
  );
});

describe("the text tables", () => {
  it("use only bindings that the checkpoint has", () => {
    const names = (value: string) =>
      Arr.map(Arr.fromIterable(Str.matchAll(value, /%\{([a-z_]+)\}/g)), (match) => match[1]);
    for (const row of Rec.values(sitemapReasonTexts)) {
      expect(names(row.details)).toEqual(["url"]);
      expect(names(row.recommendation)).toEqual([]);
    }
    for (const details of Rec.values(unreadSitemapTexts)) {
      expect(names(details)).toEqual(["url"]);
    }
    for (const [cause, row] of Rec.toEntries(robotsFailureTexts)) {
      expect(names(row.details)).toEqual(cause === "body_too_large" ? ["limit"] : []);
      expect(names(row.recommendation)).toEqual([]);
    }
  });
});
