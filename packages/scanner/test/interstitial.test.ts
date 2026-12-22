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
import { discoveryChecker } from "../src/checkers/discovery.ts";
import { interstitialHost } from "../src/interstitial.ts";
import { runScan } from "../src/scanner.ts";
import { makeStubFetcher, page } from "./support/stub-fetcher.ts";

const url = "https://example.com";
const back = encodeURIComponent("https://example.com/confirm?to=%2F");
const wall = `https://privacy.consent.test/consent?key=1&callbackUrl=${back}`;

const gateUnder = (version: string, finalUrl: string, status = 200) =>
  Effect.gen(function* () {
    const stub = makeStubFetcher({
      page: {
        [url]: page("<title>Privacy gate</title>", { status, final_url: finalUrl }),
      },
    });
    const run = yield* runScan(url, {
      methodologyVersion: version,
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

  it.effect("keeps the reason of an error status", () =>
    Effect.gen(function* () {
      const gate = yield* gateUnder("2027-01", wall, 403);
      expect(gate?.reason_code).toBe("bot_access_blocked");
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
    ["a URL that does not parse", "not a url"],
  ])("does not take %s", (_name, final) => {
    expect(interstitialHost(url, final)).toBeUndefined();
  });

  it(
    "reads a long query in linear time",
    () => {
      expectLinearTime(
        4_000,
        (size) => `https://host.test/login?${Str.repeat(size)("next=%2525https://a.test/&")}`,
        (final) => interstitialHost(url, final),
      );
    },
    heavyTestTimeout,
  );
});
