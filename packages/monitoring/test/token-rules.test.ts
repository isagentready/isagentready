/**
 * The form of the tokens and the limits of a session and of a pending
 * setup, each with the value on both of its sides.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { hmacSha256 } from "../src/Crypto.ts";
import { testSecrets } from "../src/Secrets.ts";
import {
  isPendingSetupOpen,
  isSessionFresh,
  isTouchDue,
  touchedIdleExpiry,
} from "../src/SessionPolicy.ts";
import {
  issueToken,
  managementTokenFormat,
  presentedTokenDigest,
  signLink,
  verifyLink,
} from "../src/Tokens.ts";

const NOW = 1_000_000_000;
const MINUTE = 60_000;
const DAY = 86_400_000;

describe("Token form", () => {
  it.effect("keeps the published prefix of each kind and the format of a management token", () =>
    Effect.gen(function* () {
      expect((yield* issueToken("access")).raw).toMatch(/^iar_access_[\w-]{43}$/);
      expect((yield* issueToken("session")).raw).toMatch(/^iar_session_[\w-]{43}$/);
      expect((yield* issueToken("management")).raw).toMatch(
        new RegExp(managementTokenFormat.pattern),
      );
      expect(managementTokenFormat).toEqual({
        prefix: "iar_mon_",
        length: 51,
        pattern: "^iar_mon_[A-Za-z0-9_-]{43}$",
        bearerFormat: "iar_mon_<43-base64url-chars>",
      });
      const otherPrefix = `xar_session_${Str.repeat(43)("A")}`;
      expect(yield* presentedTokenDigest("session", otherPrefix)).toEqual(Option.none());
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto)),
  );
});

describe("Signed links", () => {
  const ring = testSecrets.linkKeys;
  const [key] = ring.keys;
  const claims = {
    purpose: "recovery" as const,
    subject: "site-1",
    version: 3,
    expiresAt: NOW + 1,
  };

  /** A link with a valid tag over any payload text, in the stored form of version 1. */
  const signed = (payload: string) =>
    Effect.gen(function* () {
      const encoded = Base64Url.encode(payload);
      const tag = yield* hmacSha256(
        key.secret,
        `isagentready:monitoring-link:v1.${key.id}.${encoded}`,
      );
      return `v1.${key.id}.${encoded}.${Base64Url.encode(tag)}`;
    });

  it.effect("reads the form of version 1 and refuses other claims with a valid tag", () =>
    Effect.gen(function* () {
      const verify = (token: unknown) => verifyLink(ring, "recovery", token, NOW);
      const text = `{"p":"recovery","s":"site-1","v":3,"e":${NOW + 1}}`;
      expect(yield* signLink(ring, claims)).toBe(yield* signed(text));
      expect(yield* verify(yield* signed(text))).toEqual(Option.some(claims));
      for (const payload of [
        "not json",
        `{"p":"recovery","s":"site-1","v":3,"e":${NOW}}`,
        `{"p":"recovery","s":"site-1","v":3,"e":${NOW - 1}}`,
        `{"p":"channel_verification","s":"site-1","v":3,"e":${NOW + 1}}`,
        `{"p":"recovery","s":"${Str.repeat(81)("s")}","v":3,"e":${NOW + 1}}`,
      ]) {
        expect([payload, yield* verify(yield* signed(payload))]).toEqual([payload, Option.none()]);
      }
    }),
  );

  it.effect("refuses a value that is not text, not complete or over 512 characters", () =>
    Effect.gen(function* () {
      const verify = (token: unknown) => verifyLink(ring, "recovery", token, NOW);
      for (const token of [7, null, "", "v1", `v1.${key.id}`, `v1.${key.id}.e30`]) {
        expect(yield* verify(token)).toEqual(Option.none());
      }
      // The tag of a long link is valid: only the length refuses it.
      const link = (idLength: number) => {
        const longRing = { keys: [{ ...key, id: Str.repeat(idLength)("k") }] as const };
        return Effect.gen(function* () {
          const token = yield* signLink(longRing, claims);
          return [token.length, yield* verifyLink(longRing, "recovery", token, NOW)] as const;
        });
      };
      const [base] = yield* link(1);
      expect(yield* link(1 + 512 - base)).toEqual([512, Option.some(claims)]);
      expect(yield* link(1 + 513 - base)).toEqual([513, Option.none()]);
    }),
  );
});

describe("Session limits", () => {
  const session = {
    revoked_at: null,
    idle_expires_at: NOW + DAY,
    expires_at: NOW + 30 * DAY,
    authenticated_at: NOW,
    last_used_at: NOW,
  };

  it("counts a sign-in as fresh for 15 minutes, and never before it happened", () => {
    const fresh = (now: number): boolean => isSessionFresh(session, now);
    expect([
      fresh(NOW - 1),
      fresh(NOW),
      fresh(NOW + 15 * MINUTE),
      fresh(NOW + 15 * MINUTE + 1),
    ]).toEqual([false, true, true, false]);
  });

  it("records the use after exactly one hour and never passes the absolute expiry", () => {
    expect(isTouchDue(session, NOW + 60 * MINUTE - 1)).toBe(false);
    expect(isTouchDue(session, NOW + 60 * MINUTE)).toBe(true);
    expect(touchedIdleExpiry(session, NOW + DAY)).toBe(NOW + 8 * DAY);
    expect(touchedIdleExpiry(session, NOW + 29 * DAY)).toBe(session.expires_at);
  });
});

describe("Pending setup", () => {
  const setup = {
    cancelled_at: null,
    consumed_at: null,
    state: "email_confirmed" as const,
    expires_at: NOW + 1,
  };

  it("is open in the three states before the proof, until its expiry", () => {
    const states = [
      "awaiting_email",
      "email_confirmed",
      "proof_pending",
      "consumed",
      "cancelled",
    ] as const;
    expect(Arr.map(states, (state) => isPendingSetupOpen({ ...setup, state }, NOW))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(isPendingSetupOpen({ ...setup, cancelled_at: NOW }, NOW)).toBe(false);
    expect(isPendingSetupOpen({ ...setup, consumed_at: NOW }, NOW)).toBe(false);
    expect(isPendingSetupOpen({ ...setup, expires_at: NOW }, NOW)).toBe(false);
    expect(isPendingSetupOpen({ ...setup, expires_at: NOW - 1 }, NOW)).toBe(false);
  });
});
