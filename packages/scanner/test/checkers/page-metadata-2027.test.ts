/**
 * The robots directives (1.5) and the JSON-LD (site identity, 2.6 and 2.8) of
 * a page under methodology `2027-01`. Each case also runs the older rules.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { expectLinearTime, heavyTestTimeout } from "@isagentready/test-support/scaling";
import { elixirCheckerRules } from "../../src/checker-rules.ts";
import { checkMetaRobots } from "../../src/checkers/discovery/page-signals.ts";
import { checkStructuredData } from "../../src/checkers/structured-data.ts";
import type { JsonValue } from "../../src/json.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { generalRobotsDirectives, jsonLdTexts, pageJsonLd } from "../../src/page-metadata.ts";
import { checkpointOf, json, pageHtml, schema } from "./structured-data/support.ts";

const url = "https://example.com/post";

/** The status of 1.5 under the current and the older rules. */
const robotsOf = (head: string, header?: string): readonly [string, string] => {
  const html = `<!doctype html><html><head>${head}</head><body><p>Text</p></body></html>`;
  const headers = header === undefined ? {} : { "x-robots-tag": header };
  return [
    checkMetaRobots(html, headers, "document").status,
    checkMetaRobots(html, headers, "patterns").status,
  ];
};

describe("1.5 of the parsed page", () => {
  it.each<readonly [string, string, string]>([
    ["<meta name=robots content=noindex>", "fail", "pass"],
    ['<META CONTENT="NoIndex" NAME="Robots">', "fail", "fail"],
    ['<meta name=" robots " content="noindex">', "fail", "pass"],
    ["<meta name=robots content=nosnippet>", "partial", "pass"],
    ['<!-- <meta name="robots" content="noindex"> -->', "pass", "fail"],
    ['<template><meta name="robots" content="noindex"></template>', "pass", "fail"],
    [`<script>x = '<meta name="robots" content="noindex">'</script>`, "pass", "fail"],
    ['<meta data-name="robots" name="x" content="noindex">', "pass", "fail"],
    ['<meta name="robots" content="">', "pass", "pass"],
  ])("reads %s", (head, next, old) => {
    expect(robotsOf(head)).toEqual([next, old]);
  });

  it.each<readonly [string, string, string]>([
    ["noindex", "fail", "fail"],
    ["otherbot: noindex, nofollow", "pass", "partial"],
    ["nosnippet, otherbot: noindex, nofollow", "partial", "partial"],
    ["*: noindex", "fail", "pass"],
    ["max-snippet: 20, noindex", "fail", "fail"],
    ["unavailable_after: 25 Jun 2030 15:00:00 PST, noindex", "fail", "fail"],
  ])("reads the X-Robots-Tag %s", (header, next, old) => {
    expect(robotsOf("", header)).toEqual([next, old]);
  });

  it("keeps the value of a rule with a colon", () => {
    expect(generalRobotsDirectives("max-snippet:0, , a-bot: none, *: all")).toEqual([
      "max-snippet:0",
      "all",
    ]);
  });
});

const both = (id: string, html: string) => {
  const run = (rules: typeof checkerRules202701) =>
    checkpointOf(
      Effect.runSync(checkStructuredData({ url, finalUrl: url, html }, undefined, rules)),
      id,
    );
  return { next: run(checkerRules202701), old: run(elixirCheckerRules("2026-10-30")) };
};

const site = schema("WebSite", { name: "Example", url: "https://example.com/" });

describe("the JSON-LD scripts of the parsed page", () => {
  it.each([
    "<script type=application/ld+json>",
    '<script type="application/ld+json; charset=utf-8">',
    '<script type=" Application/LD+JSON ">',
  ])("reads %s", (tag) => {
    const { next, old } = both(
      "ia.site-identity-schema",
      `<!doctype html><html><head>${tag}${json(site)}</script></head><body></body></html>`,
    );
    expect(next?.status).toBe("pass");
    expect(old).toBeUndefined();
  });

  it.each([
    `<!-- <script type="application/ld+json">${json(site)}</script> -->`,
    `<template><script type="application/ld+json">${json(site)}</script></template>`,
    `<script data-type="application/ld+json">${json(site)}</script>`,
    `<script type="application/json">${json(site)}</script>`,
  ])("does not read %s", (html) => {
    expect(jsonLdTexts(html)).toEqual([]);
  });

  it("gives the position of each broken block and ignores an empty one", () => {
    const script = (body: string): string => `<script type="application/ld+json">${body}</script>`;
    expect(pageJsonLd(Str.concat(script(" "), script("{,}")) + script("{}"), "document")).toEqual({
      blocks: [{}],
      broken: [2],
    });
  });
});

describe("2.6", () => {
  const crumbs = (name: string): JsonValue => ({
    "@type": "BreadcrumbList",
    itemListElement: [{ "@type": "ListItem", position: 1, name }],
  });

  it("accepts two breadcrumb trails in one block", () => {
    const block = { "@context": "https://schema.org", "@graph": [crumbs("Books"), crumbs("Film")] };
    const { next, old } = both("2.6", pageHtml([block]));
    expect(next?.status).toBe("pass");
    expect(old?.status).toBe("partial");
  });

  it("names a block that is not JSON", () => {
    const broken = '<script type="application/ld+json">{"@type": "Article",}</script>';
    const { next, old } = both("2.6", pageHtml([site], broken));
    expect(next).toMatchObject({
      status: "partial",
      reason_code: "schema_validation_minor_issues",
      observed: { issues: ["JSON-LD block 2 is not valid JSON"] },
    });
    expect(old?.status).toBe("pass");
  });

  it("judges a page with only a broken block", () => {
    const { next, old } = both(
      "2.6",
      '<script type="application/ld+json">{"@type": "Article",}</script>',
    );
    expect(next?.status).toBe("partial");
    expect(old?.status).toBe("skip");
  });
});

const articleBody = "<article><h1>A</h1><p>Text of the article.</p></article>";

describe("2.8", () => {
  const person = { "@type": "Person", "@id": `${url}#ann`, name: "Ann Smith" };
  const article = (author: JsonValue): JsonValue => ({ "@type": "Article", headline: "A", author });
  const status = (...graph: ReadonlyArray<JsonValue>) => {
    const { next, old } = both(
      "2.8",
      pageHtml([{ "@context": "https://schema.org", "@graph": graph }], articleBody),
    );
    return [next?.status, old?.status];
  };

  it.each<readonly [string, JsonValue]>([
    ["a name and a reference", { name: "Ann Smith", "@id": `${url}#ann` }],
    ["a type and a reference", { "@type": "Person", "@id": `${url}#ann` }],
    ["a relative reference", { "@id": "#ann" }],
    ["a list with a relative reference", [{ "@id": "#ann" }]],
  ])("merges the nodes with one @id: %s", (_name, author) => {
    expect(status(article(author), person)).toEqual(["pass", "fail"]);
  });

  it("finds the author inside another node", () => {
    const page = { "@type": "WebPage", creator: person };
    expect(status(article({ "@id": `${url}#ann` }), page)).toEqual(["pass", "fail"]);
  });

  it.each<readonly [string, JsonValue]>([
    ["a reference without a node", { "@id": "#bob" }],
    ["a node without a type", { "@id": "#bob", name: "Bob" }],
    ["a node without a name", { "@type": "Person" }],
    ["a node of another vocabulary", { "@context": "https://other.example", "@id": "#ann" }],
    ["a text", "Ann Smith"],
  ])("still fails %s", (_name, author) => {
    expect(status(article(author), person)).toEqual(["fail", "fail"]);
  });

  it("does not use an author without a reference from the article", () => {
    expect(status(article({ name: "Ann Smith" }), person)).toEqual(["fail", "fail"]);
  });
});

describe("the time to read hostile metadata", () => {
  it.each([
    ["X-Robots-Tag names", (size: number) => generalRobotsDirectives(Str.repeat("a", size))],
    ["X-Robots-Tag parts", (size: number) => generalRobotsDirectives(Str.repeat("a:b,", size))],
  ])(
    "is linear for %s",
    (_name, read) => {
      expectLinearTime(
        20_000,
        (size) => size,
        (size) => read(size),
      );
    },
    heavyTestTimeout,
  );

  it(
    "is linear for many nodes with one @id",
    () => {
      expectLinearTime(
        1_000,
        (size) =>
          pageHtml(
            [
              {
                "@context": "https://schema.org",
                "@graph": Arr.makeBy(size, () => ({
                  "@type": "Article",
                  author: { "@id": "#ann" },
                })),
              },
            ],
            articleBody,
          ),
        (html) => both("2.8", html).next,
      );
    },
    heavyTestTimeout,
  );
});
