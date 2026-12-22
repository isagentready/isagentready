import { describe, expect, it } from "@effect/vitest";
import * as Rec from "effect/Record";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { checkPricingPage } from "../../../src/checkers/discovery/pricing-page.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import type { PageResult } from "../../../src/fetcher.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";
import { reasonMessage } from "../../../src/reason-messages.ts";

const base = "https://example.com";

const page = (
  url: string,
  body: string,
  status = 200,
  finalUrl?: string,
): readonly [string, PageResult] => [
  url,
  { body, headers: {}, status, final_url: finalUrl ?? url },
];

const run = (
  home: string,
  pages: ReadonlyArray<readonly [string, PageResult]> = [],
): Effect.Effect<{ readonly item: Checkpoint; readonly gets: ReadonlyArray<string> }> => {
  const stub = makeStubFetcher({ pageSameOrigin: Rec.fromEntries(pages) });
  return Effect.map(checkPricingPage(base, home).pipe(Effect.provide(stub.layer)), (item) => ({
    item,
    gets: Arr.map(stub.calls, (call) => call.url),
  }));
};

const homeWithLink = '<nav><a href="/plans">Plans</a></nav>';

describe("pricing page (1.15)", () => {
  it.effect("passes on a linked pricing page with prices in the server HTML", () =>
    Effect.gen(function* () {
      const { item, gets } = yield* run(homeWithLink, [
        page(
          "https://example.com/plans",
          '<h1>Plans</h1><p>Starter $19 per month</p><script type="application/ld+json">{"@type":"Offer","price":"19"}</script>',
        ),
      ]);
      expect(item).toMatchObject({ id: "1.15", status: "pass", score: 10, reason_code: null });
      expect(item.observed).toMatchObject({ offer_schema: true, url: "https://example.com/plans" });
      expect(gets).toEqual(["https://example.com/plans"]);
    }),
  );

  it.effect("finds the pricing link by its text", () =>
    Effect.gen(function* () {
      const { item } = yield* run('<a href="/buy">Pricing</a>', [
        page("https://example.com/buy", "<p>Pro: €49 / month</p>"),
      ]);
      expect(item.status).toBe("pass");
    }),
  );

  it.effect("is partial when the linked page has no prices in the server HTML", () =>
    Effect.gen(function* () {
      const { item } = yield* run(homeWithLink, [
        page("https://example.com/plans", '<div id="app"></div><script src="/p.js"></script>'),
      ]);
      expect(item).toMatchObject({
        status: "partial",
        score: 5,
        reason_code: "pricing_prices_not_in_html",
      });
    }),
  );

  it.effect("fails when the linked pricing page does not answer", () =>
    Effect.gen(function* () {
      const { item } = yield* run(homeWithLink, [page("https://example.com/plans", "gone", 404)]);
      expect(item).toMatchObject({
        status: "fail",
        max_score: 10,
        reason_code: "pricing_page_unreachable",
      });
      expect(item.observed).toMatchObject({ http_status: 404 });
      expect(reasonMessage("pricing_page_unreachable")).toBeDefined();
      expect(item.details_bindings).toEqual({ url: "https://example.com/plans", status: "404" });
    }),
  );

  it.effect("fails when the pricing link redirects to the home page", () =>
    Effect.gen(function* () {
      const { item } = yield* run(homeWithLink, [
        page("https://example.com/plans", "<p>$10</p>", 200, "https://example.com/"),
      ]);
      expect(item).toMatchObject({ status: "fail", reason_code: "pricing_page_unreachable" });
    }),
  );

  it.effect("probes /pricing without a link and passes when it shows prices", () =>
    Effect.gen(function* () {
      const { item } = yield* run("<p>No links</p>", [
        page("https://example.com/pricing", "<p>Team plan: 99 EUR per month</p>"),
      ]);
      expect(item.status).toBe("pass");
      expect(item.observed).toMatchObject({ source: "probe" });
    }),
  );

  it.effect("skips without a pricing link when /pricing shows no prices", () =>
    Effect.gen(function* () {
      const { item } = yield* run("<p>No links</p>", [
        page("https://example.com/pricing", "<p>Page not found</p>"),
      ]);
      expect(item).toMatchObject({ status: "skip", max_score: 0 });
    }),
  );

  it.effect("skips without a pricing link when /pricing is missing", () =>
    Effect.gen(function* () {
      const { item } = yield* run("<p>No links</p>");
      expect(item).toMatchObject({
        status: "skip",
        details_bindings: { skip_reason: "no_pricing_signal" },
      });
    }),
  );

  it.effect("ignores a pricing link on another origin", () =>
    Effect.gen(function* () {
      const { gets } = yield* run('<a href="https://other.example/pricing">Pricing</a>');
      expect(gets).toEqual(["https://example.com/pricing"]);
    }),
  );

  describe("soft 404 home shell", () => {
    const shopHome = "<html><body><h1>Shop</h1><p>Shoes from €49</p></body></html>";

    it.effect("a /pricing probe that returns the home page skips", () =>
      Effect.gen(function* () {
        const { item } = yield* run(shopHome, [page("https://example.com/pricing", shopHome)]);
        expect(item).toMatchObject({ status: "skip", max_score: 0 });
      }),
    );

    it.effect("a linked page with the home page text is partial, not a pass", () =>
      Effect.gen(function* () {
        const home = '<html><body><a href="/plans">Plans</a><p>Shoes from €49</p></body></html>';
        const { item } = yield* run(home, [page("https://example.com/plans", home)]);
        expect(item).toMatchObject({
          status: "partial",
          reason_code: "pricing_prices_not_in_html",
        });
        expect(item.observed).toMatchObject({ same_as_home: true, prices_in_html: false });
      }),
    );
  });

  // Each expectation is `Regex.match?(@price, text)` on Elixir 1.20.5 (OTP 29).
  it.effect.each([
    ["$ 19", true],
    ["€49", true],
    ["49 EUR per month", true],
    ["49EUR", true],
    ["49 EURO", false],
    ["49 €", false],
    ["49 €x", true],
    ["١٢ USD", true],
    ["12,50 CHF.", true],
    ["no price 12", false],
    ["¥ ٣", true],
  ])("reads the price in %j as Elixir does", ([text, expected]) =>
    Effect.gen(function* () {
      const { item } = yield* run("<p>No links</p>", [
        page("https://example.com/pricing", `<p>${text}</p>`),
      ]);
      expect(item.status === "pass").toBe(expected);
    }),
  );
});

describe("price spaces", () => {
  // PCRE `\s` with the `u` flag matches U+180E. JavaScript `\s` does not.
  it.effect("passes a price with U+180E as the space, as PCRE does", () =>
    Effect.gen(function* () {
      const { item } = yield* run(homeWithLink, [
        page("https://example.com/plans", `<p>Team: 49${String.fromCodePoint(0x180e)}EUR</p>`),
      ]);
      expect(item).toMatchObject({ status: "pass", score: 10 });
    }),
  );
});
