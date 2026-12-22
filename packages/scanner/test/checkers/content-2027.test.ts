/**
 * The content rules of methodology `2027-01`: the merged site identity and
 * semantic structure checkpoints, the deadline of 2.9, and the bound of the
 * 1.2 path rule. Each case also runs the rule of `2026-10-30`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { elixirCheckerRules } from "../../src/checker-rules.ts";
import type { Checkpoint } from "../../src/checkpoint.ts";
import { checkSemantics } from "../../src/checkers/semantics.ts";
import { checkStructuredData } from "../../src/checkers/structured-data.ts";
import { trustPagesCheckpoint } from "../../src/checkers/structured-data/trust-pages.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { makeStubFetcher } from "../support/stub-fetcher.ts";
import { repeat } from "../support/text.ts";
import { checkpoint, robotsOnly, robots, runCheck } from "./discovery-support.ts";

const elixir = elixirCheckerRules("2026-10-30");
const url = "https://example.com";

const withJsonLd = (json: string): string =>
  `<html><head><script type="application/ld+json">${json}</script></head><body><main><h1>x</h1></main></body></html>`;

const identity = (html: string) =>
  Effect.map(
    checkStructuredData({ url, finalUrl: url, html }, undefined, checkerRules202701),
    (result) =>
      Arr.findFirst(result.checkpoints, (entry) => entry.id === "ia.site-identity-schema"),
  );

describe("ia.site-identity-schema", () => {
  it.effect("passes an Organization with name and url", () =>
    Effect.gen(function* () {
      const found = yield* identity(
        withJsonLd(
          '{"@context":"https://schema.org","@type":"Organization","name":"Example","url":"https://example.com"}',
        ),
      );
      expect(found._tag === "Some" && [found.value.status, found.value.score]).toEqual(["pass", 2]);
    }),
  );

  it.effect("gives half the share and its own reason to an identity node of another origin", () =>
    Effect.gen(function* () {
      const other = yield* identity(
        withJsonLd(
          '{"@context":"https://schema.org","@type":"Organization","name":"x","url":"https://other.example"}',
        ),
      );
      const none = yield* identity(
        withJsonLd('{"@context":"https://schema.org","@type":"Article","headline":"x"}'),
      );
      const facts = (found: typeof other) =>
        found._tag === "Some"
          ? [found.value.status, found.value.score, found.value.max_score, found.value.reason_code]
          : [];
      expect(facts(other)).toEqual(["partial", 1, 2, "site_identity_other_origin"]);
      expect(facts(none)[3]).not.toBe("site_identity_other_origin");
    }),
  );

  it.effect("gives half the share to JSON-LD without a site identity node", () =>
    Effect.gen(function* () {
      const found = yield* identity(
        withJsonLd('{"@context":"https://schema.org","@type":"Article","headline":"x"}'),
      );
      expect(
        found._tag === "Some" && [found.value.status, found.value.score, found.value.max_score],
      ).toEqual(["partial", 1, 2]);
    }),
  );

  const statusOf = (found: Option.Option<Checkpoint>): ReadonlyArray<unknown> =>
    Option.match(found, {
      onNone: () => [],
      onSome: (value) => [value.status, value.score],
    });

  it.effect("passes a schema.org subtype of Organization", () =>
    Effect.gen(function* () {
      const corporation = yield* identity(
        withJsonLd(
          '{"@context":"https://schema.org","@type":"Corporation","name":"Example","url":"https://example.com"}',
        ),
      );
      const hotel = yield* identity(
        withJsonLd(
          '{"@context":"https://schema.org","@type":["Hotel"],"name":"Example","url":"https://example.com"}',
        ),
      );
      expect(statusOf(corporation)).toEqual(["pass", 2]);
      expect(statusOf(hotel)).toEqual(["pass", 2]);
    }),
  );

  it.effect("does not pass a type that is not an Organization", () =>
    Effect.gen(function* () {
      const museum = yield* identity(
        withJsonLd(
          '{"@context":"https://schema.org","@type":"Museum","name":"Example","url":"https://example.com"}',
        ),
      );
      expect(statusOf(museum)).toEqual(["partial", 1]);
    }),
  );

  it.effect("passes an identity node inside another node", () =>
    Effect.gen(function* () {
      const found = yield* identity(
        withJsonLd(
          '{"@context":"https://schema.org","@type":"WebPage","name":"Home","publisher":{"@type":"Organization","name":"Example","url":"https://example.com/"}}',
        ),
      );
      expect(statusOf(found)).toEqual(["pass", 2]);
    }),
  );

  it.effect("resolves a relative url against the page", () =>
    Effect.gen(function* () {
      const found = yield* identity(
        withJsonLd(
          '{"@context":"https://schema.org","@type":"Organization","name":"Example","url":"/"}',
        ),
      );
      expect(statusOf(found)).toEqual(["pass", 2]);
    }),
  );

  const page = (fields: string): string =>
    withJsonLd(`{"@context":"https://schema.org","@type":"WebPage","name":"Home",${fields}}`);
  const hotel = (nodeUrl: string): string => `{"@type":"Hotel","name":"Guest","url":"${nodeUrl}"}`;

  const notTheSite: ReadonlyArray<readonly [string, string]> = [
    [
      "a list entry with a query",
      page(`"mainEntity":{"@type":"ItemList","itemListElement":[${hotel("/?hotel=guest")}]}`),
    ],
    [
      "a publisher of a list entry",
      page(
        `"mainEntity":{"@type":"ItemList","itemListElement":[{"@type":"Book","publisher":${hotel("/publishers/press")}}]}`,
      ),
    ],
    [
      "a node with a type of its own context",
      page(
        `"publisher":{"@context":{"Hotel":"https://other.example/Hotel"},"@type":"Hotel","name":"x","url":"/"}`,
      ),
    ],
    ["a url with a tab", page(`"publisher":${hotel("/\\t/other.example/")}`)],
    [
      "a url with a backslash before the host",
      page(`"publisher":${hotel("https://other.example\\\\@example.com/")}`),
    ],
    ["a url with an invalid port", page(`"publisher":${hotel("https://example.com:bad/")}`)],
    ["a blank name in a list", page(`"publisher":{"@type":"Hotel","name":[" "],"url":"/"}`)],
    [
      "a blank name with a language",
      page(`"publisher":{"@type":"Hotel","name":{"@value":" ","@language":"en"},"url":"/"}`),
    ],
    ["a name that is false", page(`"publisher":{"@type":"Hotel","name":false,"url":"/"}`)],
    [
      "a list entry",
      page(`"mainEntity":{"@type":"ItemList","itemListElement":[${hotel("/hotels/guest")}]}`),
    ],
    [
      "a seller",
      page(`"offers":{"@type":"Offer","seller":${hotel("https://example.com/seller/1")}}`),
    ],
    [
      "a node with no context",
      page(`"publisher":{"@context":null,"@type":"Hotel","name":"x","url":"/"}`),
    ],
    [
      "a node of another vocabulary",
      page(
        `"publisher":{"@context":"https://other.example/","@type":"Hotel","name":"x","url":"/"}`,
      ),
    ],
    ["a JSON literal", page(`"publisher":{"@type":"@json","@value":${hotel("/")}}`)],
    ["a blank name", page(`"publisher":{"@type":"Hotel","name":" ","url":"/"}`)],
    ["an empty name list", page(`"publisher":{"@type":"Hotel","name":[],"url":"/"}`)],
    ["a url without a host", page(`"publisher":${hotel("//:80")}`)],
    ["a url with a backslash", page(`"publisher":${hotel("/\\\\other.example/")}`)],
  ];

  const theSite: ReadonlyArray<readonly [string, string]> = [
    [
      "a url as a node reference",
      page(`"publisher":{"@type":"Hotel","name":"x","url":{"@id":"https://example.com/"}}`),
    ],
    [
      "a url in a list",
      page(
        `"publisher":{"@type":"Hotel","name":"x","url":["https://other.example/","https://example.com/"]}`,
      ),
    ],
    [
      "a name with a language",
      page(`"publisher":{"@type":"Hotel","name":{"@value":"x","@language":"en"},"url":"/"}`),
    ],
    [
      "a seller with the url of the site root",
      page(`"offers":{"@type":"Offer","seller":${hotel("https://www.example.com/")}}`),
    ],
    ["a publisher with another url on the site", page(`"publisher":${hotel("/about")}`)],
    [
      "a publisher with a language context",
      page(`"publisher":{"@context":{"@language":"en"},"@type":"Hotel","name":"x","url":"/"}`),
    ],
  ];

  it.effect.each(notTheSite)("does not pass %s", ([, html]) =>
    Effect.gen(function* () {
      expect(statusOf(yield* identity(html))).toEqual(["partial", 1]);
    }),
  );

  it.effect.each(theSite)("passes %s", ([, html]) =>
    Effect.gen(function* () {
      expect(statusOf(yield* identity(html))).toEqual(["pass", 2]);
    }),
  );

  it.effect("does not read a very long url", () =>
    Effect.gen(function* () {
      for (const run of [repeat("/", 200_000), repeat("]", 200_000)]) {
        const long = hotel(`https://example.com${run}x`);
        expect(statusOf(yield* identity(page(`"publisher":${long}`)))).toEqual(["partial", 1]);
      }
    }),
  );

  it.effect("names only the nodes of the site in the evidence of a pass", () =>
    Effect.gen(function* () {
      const found = yield* identity(
        withJsonLd(
          `{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"x","url":"https://example.com"},{"@type":"Hotel","name":"Other","url":"https://other.example","logo":"https://other.example/logo.png"}]}`,
        ),
      );
      expect(Option.map(found, (value) => [value.status, value.details_bindings])).toEqual(
        Option.some(["pass", { types: "WebSite" }]),
      );
    }),
  );

  it.effect("asks for the name of the site before it reports a node of another site", () =>
    Effect.gen(function* () {
      const other = '{"@type":"Corporation","name":"Other","url":"https://other.example"}';
      const own = '{"@type":"WebSite","url":"https://example.com"}';
      const nested = yield* identity(page(`"publisher":${other},"isPartOf":${own}`));
      const graph = yield* identity(
        withJsonLd(`{"@context":"https://schema.org","@graph":[${other},${own}]}`),
      );
      const incomplete = yield* identity(
        withJsonLd(
          `{"@context":"https://schema.org","@graph":[{"@type":"Corporation","name":"Guest"},${own}]}`,
        ),
      );
      for (const found of [nested, graph, incomplete]) {
        expect(Option.map(found, (value) => [value.reason_code, value.details])).toEqual(
          Option.some([
            "organization_schema_missing_properties",
            "Found %{types} but the required property name is missing.",
          ]),
        );
        expect(Option.map(found, (value) => value.details_bindings)).toEqual(
          Option.some({ types: "WebSite" }),
        );
      }
    }),
  );

  it.effect("keeps checkpoint 2.2 of the old rule as it was", () =>
    Effect.gen(function* () {
      const old = yield* checkStructuredData(
        {
          url,
          finalUrl: url,
          html: withJsonLd(
            '{"@context":"https://schema.org","@type":"Corporation","name":"Example","url":"https://example.com"}',
          ),
        },
        undefined,
        elixir,
      );
      const found = Arr.findFirst(old.checkpoints, (entry) => entry.id === "2.2");
      expect(Option.map(found, (value) => value.status)).toEqual(Option.some("fail"));
    }),
  );

  it.effect("fails a page without JSON-LD, and the old rule keeps 2.1 and 2.2", () =>
    Effect.gen(function* () {
      const found = yield* identity("<html><body><main><h1>x</h1></main></body></html>");
      expect(found._tag === "Some" && found.value.status).toBe("fail");
      const old = yield* checkStructuredData(
        { url, finalUrl: url, html: "<html><body></body></html>" },
        undefined,
        elixir,
      );
      expect(Arr.map(old.checkpoints, (entry) => entry.id).slice(0, 2)).toEqual(["2.1", "2.2"]);
    }),
  );
});

describe("ia.semantic-structure", () => {
  const structure = (html: string) =>
    Arr.findFirst(
      checkSemantics(html, checkerRules202701).checkpoints,
      (entry) => entry.id === "ia.semantic-structure",
    );

  it("passes native regions with distinct labels and counts a landmark one time", () => {
    const found = structure(
      `<html><body><header><nav aria-label="Main"><a href="/">Home</a></nav></header><main><h1>Title</h1><p>${Str.repeat("Text. ", 40)}</p></main><footer><p>Footer text</p></footer></body></html>`,
    );
    expect(found._tag === "Some" && [found.value.status, found.value.score]).toEqual(["pass", 120]);
  });

  it("gives partial to a page with a header region and no main region", () => {
    const found = structure(
      "<html><body><header><p>x</p></header><div><h1>T</h1><p>text text text</p></div></body></html>",
    );
    expect(found._tag === "Some" && [found.value.status, found.value.score]).toEqual([
      "partial",
      60,
    ]);
  });

  it("fails a page without regions", () => {
    const found = structure("<html><body><div>text</div></body></html>");
    expect(found._tag === "Some" && [found.value.status, found.value.score]).toEqual(["fail", 0]);
  });

  it("keeps 3.3 and 3.4 under the old rule", () => {
    const ids = Arr.map(
      checkSemantics("<html><body></body></html>", elixir).checkpoints,
      (entry) => entry.id,
    );
    expect(Arr.contains(ids, "3.3") && Arr.contains(ids, "3.4")).toBe(true);
    expect(Arr.contains(ids, "ia.semantic-structure")).toBe(false);
  });
});

describe("2.9 with its own deadline", () => {
  it.effect(
    "is not measured when no trust page answers in time (old rule: counted as failed pages)",
    () =>
      Effect.gen(function* () {
        const stub = makeStubFetcher({
          pageSameOrigin: {
            "https://example.com/about": Effect.never,
            "https://example.com/contact": Effect.never,
            "https://example.com/privacy": Effect.never,
          },
        });
        const next = yield* Effect.forkChild(
          trustPagesCheckpoint(url, "", [], stub.fetcher, checkerRules202701),
        );
        const old = yield* Effect.forkChild(
          trustPagesCheckpoint(url, "", [], stub.fetcher, elixir),
        );
        yield* TestClock.adjust(5_000);
        expect(yield* Fiber.join(next)).toMatchObject({
          status: "skip",
          reason_code: "not_measured_timeout",
        });
        expect((yield* Fiber.join(old)).status).not.toBe("skip");
      }),
  );
});

describe("1.2 path rule bound", () => {
  const links = Arr.join(
    Arr.makeBy(500, (index) => `<a href="/${Str.repeat("a", 1_500)}-${index}">x</a>`),
    "",
  );
  const timed = (count: number, rules202x: typeof elixir) =>
    Effect.gen(function* () {
      const rules = Arr.join(
        Arr.makeBy(count, (index) => `Disallow: /private-${index}/*a*b*c*d*e`),
        "\n",
      );
      const started = yield* Clock.currentTimeMillis;
      const result = yield* runCheck(
        url,
        `<html><body>${links}</body></html>`,
        {},
        robotsOnly(robots(`User-agent: *\nAllow: /\n${rules}`)),
        { rules: rules202x },
      );
      return { result, millis: (yield* Clock.currentTimeMillis) - started };
    });

  it.live("reads a large hostile robots.txt in bounded time", () =>
    Effect.gen(function* () {
      // 1000 rules and 201 long paths with wildcards: below the rule limit.
      const old = yield* timed(1_000, elixir);
      const next = yield* timed(1_000, checkerRules202701);
      // No rule covers a linked page, so the restriction does not count.
      expect(checkpoint(next.result, "1.2").status).toBe("pass");
      expect(next.millis).toBeLessThan(old.millis * 2 + 1_500);
    }),
  );

  it.live("keeps the conservative partial result above the rule limit", () =>
    Effect.gen(function* () {
      const next = yield* timed(6_000, checkerRules202701);
      expect(checkpoint(next.result, "1.2")).toMatchObject({
        status: "partial",
        reason_code: "ai_crawlers_path_restricted",
      });
    }),
  );
});
