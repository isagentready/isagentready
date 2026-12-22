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
import { interstitialHost } from "../src/interstitial.ts";
import { runScan } from "../src/scanner.ts";
import { makeStubFetcher, page } from "./support/stub-fetcher.ts";

const url = "https://example.com";
const back = encodeURIComponent("https://example.com/confirm?to=%2F");
const wall = `https://privacy.consent.test/consent?key=1&callbackUrl=${back}`;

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
    ["a step in the subdomain", `https://consent.host.test/m?continue=${back}`],
    ["a step on the root page of a subdomain", `https://login.host.test/?return=${back}`],
    ["a step name with a separator", `https://host.test/en/Sign-In?return=${back}`],
    ["a step name with a file extension", `https://host.test/wp-login.php?redirect_to=${back}`],
    ["a step name with a separator and an extension", `https://host.test/log-in.aspx?next=${back}`],
    ["an escaped step name", `https://host.test/%6Cogin/?next=${back}`],
    [
      "a return through three steps",
      `https://host.test/login?next=${encodeURIComponent(`/a?next=${encodeURIComponent(`/b?next=${encodeURIComponent(`/c?next=${back}`)}`)}`)}`,
    ],
    [
      "a step below a version and an account part",
      `https://host.test/v2/accounts/login?next=${back}`,
    ],
    ["a step below another step", `https://host.test/oauth2/v2.0/authorize?redirect_uri=${back}`],
    [
      "a step below a login host",
      `https://login.host.test/common/oauth2/authorize?redirect_uri=${back}`,
    ],
    ["a login host with a country suffix", `https://login.host.co.uk/in?return=${back}`],
    ["a broken escape beside it", `https://host.test/login?next=%E0%A4%A&continue=${back}`],
  ])("finds %s", (_name, final) => {
    expect(interstitialHost(url, final)).toBe(new URL(final).hostname);
  });

  it.each([
    ["the site itself", "https://example.com/login?next=https://example.com/"],
    ["a subdomain of the site", "https://login.example.com/in?next=https://example.com/"],
    ["a move without a query", "https://new.test/home"],
    ["a move to a root page", "https://new.test/?redirect=https://example.com/"],
    ["the old address as a source", "https://new.test/login?from=https://example.com/"],
    ["the old address as a campaign", "https://new.test/home?utm_source=https://example.com/"],
    ["a return address of the new site", "https://new.test/login?next=https://new.test/account"],
    ["a longer host", "https://new.test/login?next=https://example.com.other.test/"],
    ["a host name without a URL", "https://new.test/login?next=example.com"],
    [
      "the old address inside the return address",
      `https://new.test/login?next=${encodeURIComponent(`https://new.test/cart?ref=${encodeURIComponent("https://example.com/")}`)}`,
    ],
    [
      "the old address inside a relative address",
      "https://new.test/login?next=/a%3Fref=https://example.com",
    ],
    ["the root page of a language", "https://new.test/nl?next=https://example.com/"],
    ["the root page of a country", "https://new.test/nl-be/?next=https://example.com/"],
    [
      "the old address as the page to share",
      `https://new.test/login?next=${encodeURIComponent(`/share?url=${encodeURIComponent("https://example.com/")}`)}`,
    ],
    ["a shop with a link back", "https://new.test/shop?next=https://example.com/"],
    ["a step name inside a word", "https://new.test/accessories?next=https://example.com/"],
    ["a step name inside a name", "https://new.test/authors/blogin?next=https://example.com/"],
    [
      "an article about consent",
      "https://new.test/posts/informed-consent-in-medicine?next=https://example.com/",
    ],
    [
      "a product with a step name",
      "https://new.test/products/cookie-consent-kit?next=https://example.com/",
    ],
    ["a page below a step name", "https://new.test/consent/research?next=https://example.com/"],
    ["a step name with another letter", "https://new.test/consent\u00e9?next=https://example.com/"],
    ["a broken escape in the path", "https://new.test/%E0%A4%A?next=https://example.com/"],
    [
      "the old address as the page to share on a login host",
      `https://login.new.test/in?next=${encodeURIComponent(`/share?url=${encodeURIComponent("https://example.com/")}`)}`,
    ],
    [
      "a subdomain that holds a step name",
      "https://consent-blog.new.test/?next=https://example.com/",
    ],
    [
      "a return through more than three steps",
      `https://new.test/login?next=${encodeURIComponent(`/a?next=${encodeURIComponent(`/b?next=${encodeURIComponent(`/c?next=${encodeURIComponent(`/d?next=${back}`)}`)}`)}`)}`,
    ],
    ["a brand with a step name", "https://consent.test/home?back=https://example.com/"],
    ["a page of a documentation", `https://docs.new.test/guides/authentication?return_url=${back}`],
    [
      "an article with a step as its name",
      `https://new.test/ethics/consent.html?return_url=${back}`,
    ],
    ["a product with a step as its name", `https://new.test/products/cookie-consent?next=${back}`],
    ["a link back on a page with a step name", `https://new.test/consent?back=${back}`],
    ["a brand below a country suffix", `https://consent.co.uk/news?next=${back}`],
    ["a brand below a country suffix with www", `https://www.consent.co.uk/news?next=${back}`],
    ["a page of a project with a step name", `https://auth.new.test/docs/start?next=${back}`],
    ["a brand with a step name", "https://consent.test/home?next=https://example.com/"],
    ["the host as user name", "https://new.test/login?next=https://example.com:443@other.test/"],
    ["a port that does not exist", "https://new.test/login?next=https://example.com:99999/"],
    ["a URL of another scheme", "https://new.test/login?next=ftp://example.com/"],
    ["a URL that does not parse", "not a url"],
  ])("does not take %s", (_name, final) => {
    expect(interstitialHost(url, final)).toBeUndefined();
  });

  it("takes a subdomain of a short domain as the site", () => {
    const shop = "https://nl.abc.nl/login?next=https://abc.nl/";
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
