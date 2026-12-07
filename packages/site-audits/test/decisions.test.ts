/** Decisions that the mutation run of the site audits found without a test. */
import { describe, expect, it } from "@effect/vitest";
import type { TextResult } from "@isagentready/scanner/fetcher";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { signAccessToken, validTokenSize, verifyAccessToken } from "../src/Access.ts";
import { addLinks, coverage, normalizeCandidate, recordPage, startCrawl } from "../src/Crawler.ts";
import { concat, constantTimeEqual, hex } from "../src/Crypto.ts";
import * as Errors from "../src/Errors.ts";
import { checkoutSessionForm } from "../src/Stripe.ts";
import { accessKeys } from "./support/layers.ts";

const text = (status: number, body: string): TextResult => ({
  status,
  body,
  final_url: "",
  headers: {},
  content_type: "text/plain",
});

const network = (answers: Readonly<Record<string, TextResult>>) => (url: string) =>
  Effect.succeed(Result.succeed(answers[new URL(url).pathname] ?? text(404, "")));

describe("the checkout form", () => {
  it("is the exact form of the Elixir checkout", () => {
    const id = "92dcacaf-692c-4b19-b86a-55eb31ae716a";
    expect(
      checkoutSessionForm(
        { id, amount_cents: 9900, currency: "eur", max_pages: 500 },
        "en",
        "https://isagentready.com",
        true,
      ),
    ).toEqual([
      ["mode", "payment"],
      ["payment_method_types[0]", "card"],
      ["locale", "en"],
      ["client_reference_id", id],
      ["metadata[brand]", "isagentready"],
      ["metadata[order_id]", id],
      ["payment_intent_data[metadata][brand]", "isagentready"],
      ["payment_intent_data[metadata][order_id]", id],
      ["payment_intent_data[statement_descriptor_suffix]", "ISAGENTREADY"],
      ["success_url", `https://isagentready.com/en/audits/${id}`],
      ["cancel_url", `https://isagentready.com/en/audits/${id}`],
      ["line_items[0][quantity]", "1"],
      ["line_items[0][price_data][currency]", "eur"],
      ["line_items[0][price_data][unit_amount]", "9900"],
      ["line_items[0][price_data][tax_behavior]", "inclusive"],
      ["line_items[0][price_data][product_data][name]", "Site readiness audit, up to 500 pages"],
      ["automatic_tax[enabled]", "true"],
    ]);
  });
});

describe("the crypto helpers", () => {
  it("writes two hex digits per byte and joins bytes in order", () => {
    expect(hex(Uint8Array.of(0, 15, 16, 255))).toBe("000f10ff");
    expect(concat(Uint8Array.of(1, 2), Uint8Array.of(3))).toEqual(Uint8Array.of(1, 2, 3));
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("é", "ee")).toBe(false);
  });
});

describe("the access tokens", () => {
  it("accepts an owner token of 32 to 4 096 bytes", () => {
    expect(validTokenSize(Str.repeat("a", 31))).toBe(false);
    expect(validTokenSize(Str.repeat("a", 32))).toBe(true);
    expect(validTokenSize(Str.repeat("a", 4096))).toBe(true);
    expect(validTokenSize(Str.repeat("a", 4097))).toBe(false);
    expect(validTokenSize(Str.repeat("é", 16))).toBe(true);
  });

  it.effect("keeps a grant valid during its year and refuses one from the future or too long", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000_000_000);
      const grant = yield* signAccessToken(accessKeys, "order", "hash");
      expect(Str.startsWith(grant, "sa1.k1.")).toBe(true);
      yield* TestClock.adjust("1 day");
      expect(yield* verifyAccessToken(accessKeys, grant)).toEqual(
        Option.some({ orderId: "order", ownerHash: "hash" }),
      );
      yield* TestClock.setTime(999_999_000_000);
      expect(Option.isNone(yield* verifyAccessToken(accessKeys, grant))).toBe(true);
      yield* TestClock.setTime(1_000_000_000_000);
      expect(
        Option.isNone(yield* verifyAccessToken(accessKeys, `${grant}${Str.repeat("a", 4096)}`)),
      ).toBe(true);
      expect(
        Option.isNone(yield* verifyAccessToken(accessKeys, Str.replace(grant, /^sa1\./, "sa2."))),
      ).toBe(true);
    }),
  );
});

describe("the crawl rules", () => {
  it("refuses every action segment and keeps an ordinary page", () => {
    for (const segment of [
      "login",
      "logout",
      "signin",
      "signout",
      "signup",
      "register",
      "admin",
      "cart",
      "checkout",
      "delete",
      "remove",
      "unsubscribe",
    ]) {
      expect(
        normalizeCandidate(`/shop/${Str.toUpperCase(segment)}/x`, "https://example.com/"),
      ).toBeNull();
    }
    expect(normalizeCandidate("/shop/about/x", "https://example.com/")).toBe(
      "https://example.com/shop/about/x",
    );
    expect(normalizeCandidate("http://[", "https://example.com/")).toBeNull();
  });

  it.effect("treats a 400 robots.txt as missing and a robots.txt over 2 MB as unavailable", () =>
    Effect.gen(function* () {
      const missing = yield* startCrawl(
        "https://example.com",
        2,
        network({ "/robots.txt": text(400, "") }),
      );
      expect(coverage(missing).robots).toBe("missing");
      const exact = yield* startCrawl(
        "https://example.com",
        2,
        network({ "/robots.txt": text(200, Str.repeat("#", 2_000_000)) }),
      );
      expect(coverage(exact).robots).toBe("available");
      const large = yield* startCrawl(
        "https://example.com",
        2,
        network({ "/robots.txt": text(200, Str.repeat("#", 2_000_001)) }),
      );
      expect(coverage(large).robots).toBe("unavailable");
      const bigSitemap = yield* startCrawl(
        "https://example.com",
        2,
        network({ "/sitemap.xml": text(200, Str.repeat(" ", 2_000_001)) }),
      );
      expect(coverage(bigSitemap).reasons).toEqual(["sitemap_discovery_failed"]);
    }),
  );

  it.effect("keeps one entry per URL, counts blocked pages and stops at five times the limit", () =>
    Effect.gen(function* () {
      const state = yield* startCrawl(
        "https://example.com",
        1,
        network({
          "/sitemap.xml": text(
            200,
            "<urlset><url><loc>https://example.com/a</loc></url><url><loc>https://example.com/a</loc></url></urlset>",
          ),
        }),
      );
      expect(state.seen).toEqual(["https://example.com", "https://example.com/a"]);
      expect(coverage(state).truncated).toBe(true);
      expect(coverage(recordPage(state, "blocked")).reasons).toEqual(["page_limit"]);
      const links = Arr.join(
        Arr.makeBy(3, (index) => `<a href="/p${index}">p</a>`),
        "",
      );
      const full = addLinks(state, links, "https://example.com");
      expect(full.seen).toHaveLength(5);
      expect(full.reasons).toEqual([]);
      const over = addLinks(full, '<a href="/q">q</a>', "https://example.com");
      expect([over.seen.length, over.reasons]).toEqual([5, ["discovery_limit"]]);
    }),
  );
});

describe("the error tags", () => {
  it("namespaces every error with the package name", () => {
    for (const [name, error] of Rec.toEntries(Errors)) {
      const instance =
        name === "RecheckRefused"
          ? new Errors.RecheckRefused({ reason: "not_paid" })
          : name === "RetryRefused"
            ? new Errors.RetryRefused({ reason: "not_paid" })
            : name === "AuditEngineUnavailable"
              ? new Errors.AuditEngineUnavailable({ reason: "not_ready" })
              : Reflect.construct(error, [{}]);
      expect(instance._tag).toBe(`@isagentready/site-audits/${name}`);
    }
  });
});
