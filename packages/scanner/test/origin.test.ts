/** Port of `test/isagentready/origin_test.exs`, including the doctests of `Origin`. */
import { describe, expect, it } from "@effect/vitest";
import { sameOrigin, sameSite } from "../src/origin.ts";
import { parseUri } from "../src/uri.ts";

const originCases: ReadonlyArray<readonly [string, string, string, boolean]> = [
  ["identical origin", "https://example.com/a", "https://example.com/b?q=1#x", true],
  ["host case", "https://Example.COM/", "https://example.com/path", true],
  ["scheme case", "HTTPS://example.com/", "https://example.com/", true],
  ["default https port", "https://example.com/", "https://example.com:443/x", true],
  ["default http port", "http://example.com:80/", "http://example.com/x", true],
  ["explicit equal port", "https://example.com:8443/", "https://example.com:8443/x", true],
  ["explicit other port", "https://example.com/", "https://example.com:8443/x", false],
  ["userinfo on target", "https://example.com/", "https://user:pw@example.com/", false],
  ["userinfo on base", "https://user@example.com/", "https://example.com/", false],
  ["scheme mismatch", "https://example.com/", "http://example.com/", false],
  ["https on port 80", "https://example.com:80/", "http://example.com/", false],
  ["host mismatch", "https://example.com/", "https://www.example.com/", false],
  ["relative target", "https://example.com/", "/path", false],
  ["both relative", "/a", "/b", false],
  ["non-http scheme", "ftp://example.com/", "ftp://example.com/", false],
  ["invalid target", "https://example.com/", "https://exa mple.com/", false],
  ["opaque origin", "https://example.com/", "null", false],
];

const siteCases: ReadonlyArray<readonly [string, string, string, boolean]> = [
  ["docs subdomain", "https://stripe.com/nl", "https://docs.stripe.com/development", true],
  ["same host", "https://huggingface.co/", "https://huggingface.co/docs", true],
  ["www and docs host", "https://www.example.com/", "https://developer.example.com/", true],
  ["scheme upgrade", "http://example.com/", "https://docs.example.com/", true],
  ["country second level", "https://shop.example.co.uk/", "https://docs.example.co.uk/", true],
  ["other country site", "https://example.co.uk/", "https://other.co.uk/", false],
  ["other site", "https://example.com/", "https://docs.other.example/", false],
  ["lookalike suffix", "https://example.com/", "https://docs.example.com.evil.test/", false],
  ["shared hosting", "https://acme.github.io/", "https://docs.github.io/", false],
  ["shared hosting app", "https://acme.vercel.app/", "https://evil.vercel.app/", false],
  ["ip address", "https://93.184.216.34/", "https://10.184.216.34/", false],
  ["userinfo", "https://example.com/", "https://user@docs.example.com/", false],
  ["non-http scheme", "https://example.com/", "ftp://docs.example.com/", false],
  ["relative target", "https://example.com/", "/docs", false],
];

describe("Origin.same_origin?/2", () => {
  it.each(originCases)("%s", (_name, left, right, expected) => {
    expect(sameOrigin(left, right)).toBe(expected);
    expect(sameOrigin(right, left)).toBe(expected);
  });

  it("accepts parsed URIs", () => {
    expect(sameOrigin(parseUri("https://EXAMPLE.com"), "https://example.com:443/")).toBe(true);
    expect(sameOrigin(parseUri("https://example.com"), parseUri("http://example.com"))).toBe(false);
  });

  it("rejects non-URL values", () => {
    expect(sameOrigin(null, "https://example.com/")).toBe(false);
    expect(sameOrigin("https://example.com/", 42)).toBe(false);
  });

  it("doctests", () => {
    expect(sameOrigin("https://Example.com", "https://example.com:443/a")).toBe(true);
    expect(sameOrigin("https://example.com", "https://user@example.com")).toBe(false);
  });
});

describe("Origin.same_site?/2", () => {
  it.each(siteCases)("%s", (_name, left, right, expected) => {
    expect(sameSite(left, right)).toBe(expected);
    expect(sameSite(right, left)).toBe(expected);
  });

  it("doctests", () => {
    expect(sameSite("https://stripe.com/nl", "https://docs.stripe.com/")).toBe(true);
    expect(sameSite("https://acme.github.io", "https://other.github.io")).toBe(false);
  });

  it("treats a lenient IPv4 form as an IP address, as `:inet.parse_address/1` does", () => {
    // `1.2.3` is 1.2.0.3 for Erlang, so it is its own site and not `2.3`.
    expect(sameSite("https://1.2.3/", "https://9.2.3/")).toBe(false);
  });
});
