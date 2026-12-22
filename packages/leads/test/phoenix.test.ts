import * as Str from "effect/String";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Arr from "effect/Array";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import { makePhoenixVerifier } from "../src/PhoenixUnsubscribe.ts";
import fixture from "./fixtures/phoenix.json" with { type: "json" };

it.effect("accepts a Phoenix unsubscribe link through its last millisecond", () =>
  Effect.gen(function* () {
    const verify = yield* makePhoenixVerifier(Redacted.make(Str.repeat(8)("fixture:")));
    const signed = 1_798_761_600_000;
    const expires = signed + 3650 * 86_400_000;
    const id = "f295849a-846b-42ca-ac2f-f577ce0c4434";
    expect(yield* verify("unsubscribe", fixture.unsubscribe, signed)).toEqual({
      leadId: id,
      requestId: null,
    });
    expect(yield* verify("unsubscribe", fixture.unsubscribe, expires)).toEqual({
      leadId: id,
      requestId: null,
    });
    expect(yield* verify("unsubscribe", fixture.unsubscribe, signed - 1)).toBeNull();
    expect(yield* verify("unsubscribe", fixture.unsubscribe, expires + 1)).toBe("expired");
    expect(yield* verify("verify", fixture.request, signed)).toEqual({
      leadId: id,
      requestId: "164cd761-4abd-4c79-8ebc-28fa03d9b003",
    });
    expect(yield* verify("verify", fixture.verification, signed)).toEqual({
      leadId: id,
      requestId: null,
    });
    expect(yield* verify("verify", fixture.verification, signed + 86_400_001)).toBe("expired");
    for (const token of [
      fixture.verification,
      fixture.bad_subject,
      fixture.bad_tuple,
      fixture.bad_time_type,
      fixture.bad_age_type,
      fixture.unsubscribe + "x",
      null,
      Str.repeat(4096)("x"),
    ]) {
      expect(yield* verify("unsubscribe", token, signed)).toBeNull();
    }
  }),
);

const secret = Str.repeat(8)("fixture:");

/** A Phoenix token with a signature of the fixture secret, for a payload that Phoenix never signs. */
const signPhoenix = (salt: string, payload: string): Effect.Effect<string> =>
  Effect.gen(function* () {
    const encoder = new TextEncoder();
    const base = yield* Effect.promise(() =>
      crypto.subtle.importKey("raw", encoder.encode(secret), "PBKDF2", false, ["deriveKey"]),
    );
    const hmac = yield* Effect.promise(() =>
      crypto.subtle.deriveKey(
        { name: "PBKDF2", hash: "SHA-256", iterations: 1000, salt: encoder.encode(salt) },
        base,
        { name: "HMAC", hash: "SHA-256", length: 256 },
        false,
        ["sign"],
      ),
    );
    const tag = yield* Effect.promise(() =>
      crypto.subtle.sign("HMAC", hmac, encoder.encode(`SFMyNTY.${payload}`)),
    );
    return `SFMyNTY.${payload}.${Base64Url.encode(new Uint8Array(tag))}`;
  });

/** The term bytes of a fixture token. */
const termOf = (token: string): Uint8Array =>
  Result.getOrThrow(Base64Url.decode(Str.split(".")(token)[1] ?? ""));

/** The term with `replacement` at `offset`. */
const patch = (
  term: Uint8Array,
  offset: number,
  replacement: ReadonlyArray<number>,
): Uint8Array => {
  const copy = new Uint8Array(term);
  copy.set(replacement, offset);
  return copy;
};

it.effect("refuses a correctly signed Phoenix token with an unexpected term", () =>
  Effect.gen(function* () {
    const verify = yield* makePhoenixVerifier(Redacted.make(secret));
    const signed = 1_798_761_600_000;
    const expired = signed + 3650 * 86_400_000 + 1;
    const unsubscribeTerm = termOf(fixture.unsubscribe);
    const requestTerm = termOf(fixture.request);
    const notUuid = Arr.makeBy(36, () => 120);
    const unsubscribeToken = (term: Uint8Array) =>
      signPhoenix("lead-unsubscribe", Base64Url.encode(term));
    expect(yield* verify("unsubscribe", yield* unsubscribeToken(unsubscribeTerm), signed)).toEqual({
      leadId: "f295849a-846b-42ca-ac2f-f577ce0c4434",
      requestId: null,
    });
    const other = [
      // A max age of one hour instead of one day.
      yield* unsubscribeToken(patch(unsubscribeTerm, 54, [0, 0, 14, 16])),
      // A lead id that is not a UUID.
      yield* unsubscribeToken(patch(unsubscribeTerm, 8, notUuid)),
      // One more byte after the lead id.
      yield* unsubscribeToken(
        new Uint8Array([...unsubscribeTerm.subarray(0, 44), 0, ...unsubscribeTerm.subarray(44)]),
      ),
      // A report request term signed for the unsubscribe purpose.
      yield* unsubscribeToken(requestTerm),
      // A payload that is not valid base64url.
      yield* signPhoenix("lead-unsubscribe", `${Base64Url.encode(unsubscribeTerm)}AAA`),
      "x" + fixture.unsubscribe,
      [fixture.unsubscribe],
    ];
    for (const token of other) {
      expect(yield* verify("unsubscribe", token, signed)).toBeNull();
      expect(yield* verify("unsubscribe", token, expired)).toBeNull();
    }
    const badRequest = yield* signPhoenix(
      "lead-verification",
      Base64Url.encode(patch(requestTerm, 88, notUuid)),
    );
    expect(yield* verify("verify", badRequest, signed)).toBeNull();
  }),
);
