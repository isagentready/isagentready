/**
 * WAF detection on a normal Cloudflare page. A site behind Cloudflare that loads a Turnstile
 * widget serves `challenges.cloudflare.com` in a 200 page; only a 403 with that marker is a
 * challenge.
 */
import { describe, expect, it } from "@effect/vitest";
import { detectWaf } from "../src/waf.ts";

const turnstilePage =
  '<html><head><title>Login</title><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></head><body><form></form></body></html>';

describe("detectWaf on a Cloudflare page with a Turnstile widget", () => {
  it("detects no challenge on a 200 page", () => {
    expect(
      detectWaf({ status: 200, headers: { "cf-ray": "abc-AMS" }, body: turnstilePage }),
    ).toEqual({ detected: false });
  });

  it("detects the challenge on a 403 page", () => {
    expect(
      detectWaf({ status: 403, headers: { "cf-ray": "abc-AMS" }, body: turnstilePage }),
    ).toMatchObject({ detected: true, provider: "Cloudflare" });
  });
});
