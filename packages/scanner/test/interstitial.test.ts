/**
 * A homepage that redirects to a page of another site, with the scanned site
 * as return address (a consent wall, a login of the host), is not the site.
 * Under 2027-01 the access gate fails, so the scan has no score.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { expectLinearTime, heavyTestTimeout } from "@isagentready/test-support/scaling";
import type { ScanTarget } from "../src/checker.ts";
import { discoveryChecker } from "../src/checkers/discovery.ts";
import { interstitialHost as hostOf } from "../src/interstitial.ts";
import { runScan } from "../src/scanner.ts";
import { makeStubFetcher, page } from "./support/stub-fetcher.ts";

const url = "https://example.com";
const back = encodeURIComponent("https://example.com/confirm?to=%2F");
const wall = `https://privacy.consent.test/consent?key=1&callbackUrl=${back}`;

const interstitialHost = (requested: string, final: string, body = "<p>Continue?</p>") =>
  hostOf(requested, { body, final_url: final });

const gateUnder = (
  version: string,
  finalUrl: string,
  status = 200,
  headers: Readonly<Record<string, string>> = {},
  target: ScanTarget = "site",
) =>
  Effect.gen(function* () {
    const stub = makeStubFetcher({
      page: {
        [url]: page("<title>Privacy gate</title>", { status, headers, final_url: finalUrl }),
      },
    });
    const run = yield* runScan(url, {
      methodologyVersion: version,
      target,
      checkers: [discoveryChecker],
      homepageRetryDelayMillis: 0,
    }).pipe(Effect.provide(stub.layer), Effect.orDie);
    const checkpoints = Arr.flatMap(run.categories, (category) => category.checkpoints);
    return Arr.findFirst(checkpoints, (checkpoint) => checkpoint.id === "1.8").pipe((found) =>
      found._tag === "Some" ? found.value : undefined,
    );
  });

describe("the access gate for a page of another site", () => {
  it.effect("fails a consent wall that sends the visitor back", () =>
    Effect.gen(function* () {
      const gate = yield* gateUnder("2027-01", wall);
      expect(gate).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "homepage_interstitial",
        observed: { http_status: 200, page_failure: "interstitial" },
        details_bindings: { host: "privacy.consent.test" },
        code_example: null,
      });
    }),
  );

  it.effect("names the page and not the homepage for a page target", () =>
    Effect.gen(function* () {
      const gate = yield* gateUnder("2027-01", wall, 200, {}, "page");
      expect(gate).toMatchObject({
        status: "fail",
        reason_code: "homepage_interstitial",
        details_bindings: { host: "privacy.consent.test" },
      });
      expect(`${gate?.details} ${gate?.recommendation}`).not.toMatch(/homepage|the site/iu);
    }),
  );

  it.effect("keeps the reason of an error status", () =>
    Effect.gen(function* () {
      const gate = yield* gateUnder("2027-01", wall, 403);
      expect(gate?.reason_code).toBe("bot_access_blocked");
    }),
  );

  it.effect("keeps the evidence of a bot challenge apart", () =>
    Effect.gen(function* () {
      const gate = yield* gateUnder("2027-01", wall, 200, { "cf-mitigated": "challenge" });
      expect(gate?.reason_code).toBe("bot_access_challenge");
      expect(gate?.observed).not.toHaveProperty("page_failure");
      expect(gate?.recommendation_bindings).toBeUndefined();
    }),
  );

  it.effect("keeps the older rule: a pass", () =>
    Effect.gen(function* () {
      const gate = yield* gateUnder("2026-10-30", wall);
      expect(gate?.status).toBe("pass");
    }),
  );

  it.effect("passes a move to a new domain", () =>
    Effect.gen(function* () {
      const gate = yield* gateUnder("2027-01", "https://new-name.test/en/home");
      expect(gate?.status).toBe("pass");
    }),
  );
});

describe("the host of an interstitial page", () => {
  it.each([
    ["a consent wall", wall],
    [
      "a login with a nested return address",
      `https://host.test/login?next=${encodeURIComponent(`/sso?url=${encodeURIComponent("https://example.com/")}&n=1`)}`,
    ],
    ["a return address with www", "https://host.test/login?returnTo=https://www.example.com/"],
    ["a parameter with a separator", "https://host.test/auth?redirect_uri=https://example.com/cb"],
    [
      "a return through the login host",
      `https://host.test/login?continue=${encodeURIComponent(`https://host.test/auth?redirect_uri=${encodeURIComponent("https://example.com/cb")}`)}`,
    ],
    ["a SAML login", `https://host.test/sso?SAMLRequest=abc&RelayState=${back}`],
    [
      "a return address with the dot of the DNS root",
      "https://host.test/login?return=https://example.com./",
    ],
    ["a broken escape beside it", `https://host.test/login?next=%E0%A4%A&continue=${back}`],
  ])("finds %s", (_name, final) => {
    expect(interstitialHost(url, final)).toBe(new URL(final).hostname);
  });

  it.each([
    ["the site itself", "https://example.com/login?next=https://example.com/"],
    ["a subdomain of the site", "https://login.example.com/in?next=https://example.com/"],
    ["a move without a query", "https://new.test/home"],
    ["a move to a root page", "https://new.test/?redirect=https://example.com/"],
    ["the old address as a source", "https://new.test/home?from=https://example.com/"],
    ["the old address as a campaign", "https://new.test/home?utm_source=https://example.com/"],
    ["a return address of the new site", "https://new.test/login?next=https://new.test/account"],
    ["a longer host", "https://new.test/login?next=https://example.com.other.test/"],
    ["a host name without a URL", "https://new.test/login?next=example.com"],
    [
      "the old address inside the return address",
      `https://new.test/home?next=${encodeURIComponent(`https://new.test/cart?ref=${encodeURIComponent("https://example.com/")}`)}`,
    ],
    [
      "the old address inside a relative address",
      "https://new.test/home?next=/a%3Fref=https://example.com",
    ],
    ["the root page of a language", "https://new.test/nl?back=https://example.com/"],
    ["the root page of a country", "https://new.test/nl-be/?back=https://example.com/"],
    [
      "the old address as the page to share",
      `https://new.test/shop?next=${encodeURIComponent(`/share?url=${encodeURIComponent("https://example.com/")}`)}`,
    ],
    ["the host as user name", "https://new.test/home?next=https://example.com:443@other.test/"],
    ["a port that does not exist", "https://new.test/home?next=https://example.com:99999/"],
    ["a URL of another scheme", "https://new.test/home?next=ftp://example.com/"],
    ["a URL that does not parse", "not a url"],
  ])("does not take %s", (_name, final) => {
    expect(interstitialHost(url, final)).toBeUndefined();
  });

  it("does not take a page with content of its own", () => {
    const shop = "https://new.test/shop?back=https://example.com/";
    const words = (count: number): string => `<main>${Str.repeat(count)("word ")}</main>`;
    expect(interstitialHost(url, shop, words(300))).toBeUndefined();
    expect(interstitialHost(url, shop, words(100))).toBe("new.test");
    // Scripts and styles are not content.
    expect(interstitialHost(url, shop, `<script>${Str.repeat(300)("word ")}</script>`)).toBe(
      "new.test",
    );
  });

  it("takes a subdomain of a short domain as the site", () => {
    const shop = "https://nl.abc.nl/shop?back=https://abc.nl/";
    expect(interstitialHost("https://abc.nl/", shop)).toBeUndefined();
    expect(interstitialHost("https://www.abc.nl/", shop)).toBeUndefined();
  });

  it("compares an international host in its ASCII form", () => {
    const login = `https://host.test/login?next=${encodeURIComponent("https://bücher.test/")}`;
    expect(interstitialHost("https://xn--bcher-kva.test/", login)).toBe("host.test");
  });

  it(
    "reads a long query in linear time",
    () => {
      expectLinearTime(
        4_000,
        (size) =>
          `https://host.test/login?${Str.repeat(size)("next=/a%3Fnext=%252Fb%253Fnext%253Dc&")}`,
        (final) => interstitialHost(url, final),
      );
    },
    heavyTestTimeout,
  );
});
