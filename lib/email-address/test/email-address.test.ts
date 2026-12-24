import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { emailKey, mailboxOf, parseEmailAddress } from "../src/EmailAddress.ts";

const key = (input: string): string =>
  Result.getOrElse(emailKey(input), (error) => `!${error.reason}`);

describe("emailKey", () => {
  it.each([
    // Mixed case and surrounding white space.
    [" Owner@Example.NL ", "owner@example.nl"],
    // Non-ASCII local part: lower case per code point, NFC.
    ["ÉLISE@example.nl", "élise@example.nl"],
    ["ÉLISE@example.nl", "élise@example.nl"],
    ["ΟΔΟΣ@example.gr", "οδοσ@example.gr"],
    // Unicode against punycode domains (UTS 46), one trailing dot.
    ["info@Bücher.example", "info@xn--bcher-kva.example"],
    ["info@xn--bcher-kva.example", "info@xn--bcher-kva.example"],
    ["info@example.com.", "info@example.com"],
    // Dots and plus tags stay: they can be other mailboxes.
    ["first.last+news@example.com", "first.last+news@example.com"],
    ["firstlast@example.com", "firstlast@example.com"],
    // Numeric labels are valid when the host is not an IPv4 address.
    ["info@1.2.3.4.example", "info@1.2.3.4.example"],
    // The longest local part (64 octets) and the longest address (254 octets).
    [`${Str.repeat("a", 64)}@example.com`, `${Str.repeat("a", 64)}@example.com`],
    [`${Str.repeat("é", 32)}@example.com`, `${Str.repeat("é", 32)}@example.com`],
    [
      `${Str.repeat("a", 60)}@${Arr.join(Arr.replicate("abcdefghij", 17), ".")}.abcdef`,
      `${Str.repeat("a", 60)}@${Arr.join(Arr.replicate("abcdefghij", 17), ".")}.abcdef`,
    ],
  ])("%s has the key %s", (input, expected) => {
    expect(key(input)).toBe(expected);
  });

  it("keeps the entered form for delivery", () => {
    expect(Result.map(parseEmailAddress(" ÉLISE@Bücher.example\n"), (a) => a.entered)).toEqual(
      Result.succeed("ÉLISE@Bücher.example"),
    );
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    ["a b@example.com", "whitespace_or_control"],
    ["a\u0000b@example.com", "whitespace_or_control"],
    ["ab@exam​ple.com", "whitespace_or_control"],
    ["example.com", "at_sign"],
    ["a@b@example.com", "at_sign"],
    ['"ab"@example.com', "local_part"],
    ["a(comment)@example.com", "local_part"],
    [".a@example.com", "local_part"],
    ["a.@example.com", "local_part"],
    ["a..b@example.com", "local_part"],
    ["@example.com", "local_part"],
    [`${Str.repeat("a", 65)}@example.com`, "local_part_too_long"],
    // The limit counts UTF-8 octets: 33 characters of 2 octets each.
    [`${Str.repeat("é", 33)}@example.com`, "local_part_too_long"],
    ["a@localhost", "domain"],
    ["a@exa_mple.com", "domain"],
    ["a@-example.com", "domain"],
    ["a@example.com:25", "domain"],
    // Characters that the URL parser refuses in a host.
    ["a@exa<mple.com", "domain"],
    ["a@exa^mple.com", "domain"],
    // A domain name of 254 characters is over the limit of a domain name. One of 253 is valid,
    // but the address is then over 254 octets.
    [`a@${Arr.join(Arr.replicate("abcdefghi", 25), ".")}.abcd`, "domain"],
    [`a@${Arr.join(Arr.replicate("abcdefghi", 25), ".")}.abc`, "too_long"],
    ["a@[127.0.0.1]", "ip_literal"],
    ["a@127.0.0.1", "ip_literal"],
    ["a@127.1", "ip_literal"],
    ["a@192.168.10.20", "ip_literal"],
    // 60 + 1 + 211 octets: each part is valid, the address is over 254.
    [
      `${Str.repeat("a", 60)}@${Arr.join(Arr.replicate("abcdefghij", 19), ".")}.example`,
      "too_long",
    ],
  ])("refuses %j with %s", (input, reason) => {
    expect(key(input)).toBe(`!${reason}`);
  });
});

/** A small deterministic generator (mulberry32), so a failure reproduces. */
const generator = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const ALPHABET = Array.from("aZ09.+-_ÉéİıΣσςßẞÅǻİBücher@ ");

describe("emailKey properties", () => {
  // The key of a key is the key, for every accepted input.
  it("is idempotent", () => {
    const next = generator(20_261_202);
    let accepted = 0;
    for (let run = 0; run < 20_000; run += 1) {
      const local = Arr.join(
        Arr.makeBy(
          1 + Math.floor(next() * 8),
          () => ALPHABET[Math.floor(next() * ALPHABET.length)] ?? "a",
        ),
        "",
      );
      const domains = ["example.com", "Bücher.Example", "xn--bcher-kva.example.", "ÉXAMPLE.org"];
      const input = `${local}@${domains[Math.floor(next() * domains.length)] ?? "example.com"}`;
      const first = emailKey(input);
      if (Result.isSuccess(first)) {
        accepted += 1;
        expect([input, emailKey(first.success)]).toEqual([input, Result.succeed(first.success)]);
      }
    }
    expect(accepted).toBeGreaterThan(1_000);
  });
});

describe("mailboxOf", () => {
  const gmail = (local: string): string => `${local}@gmail.com`;
  const example = (local: string): string => `${local}@example.com`;

  it("drops a + tag and the dots of a Gmail local part", () => {
    expect(mailboxOf(gmail("sam.ple+news"))).toBe(gmail("sample"));
    expect(mailboxOf(Arr.join(["sam.ple", "googlemail.com"], "@"))).toBe(gmail("sample"));
    expect(mailboxOf(example("first.last+x"))).toBe(example("first.last"));
    expect(mailboxOf(example("plain"))).toBe(example("plain"));
  });
});
