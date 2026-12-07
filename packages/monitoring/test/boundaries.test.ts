/**
 * The exact limits of the decisions that guard access, tokens, DNS names,
 * the schedule and the sealed signing keys. A mutation sample showed that
 * the other tests do not pin these limits.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { sessionActor } from "../src/Access.ts";
import { utf8 } from "../src/Crypto.ts";
import { type DnsAnswer, recordName, txtValues } from "../src/DnsOwnership.ts";
import { decryptSigningKey, encryptSigningKey } from "../src/EventSecret.ts";
import { isDue } from "../src/Schedule.ts";
import { testSecrets } from "../src/Secrets.ts";
import { isSessionActive } from "../src/SessionPolicy.ts";
import { hasCurrentOwnership } from "../src/Sites.ts";
import { presentedTokenDigest, signLink, TOKEN_PREFIX, verifyLink } from "../src/Tokens.ts";
import { classifyWebhookResponse } from "../src/Webhook.ts";
import { sessionId, setupSession, verifiedBrowserSite } from "./access-helpers.ts";
import { flowLayer } from "./support.ts";

const NOW = 1_000_000;

describe("Schedule and ownership limits", () => {
  const due = {
    id: "site",
    status: "verified" as const,
    schedule: "daily" as const,
    current_policy_version: 1,
    ownership_expires_at: NOW + 1,
    next_run_at: NOW,
    deferred_scheduled_for: null,
  };

  it("is due at the slot and before the ownership expiry only", () => {
    expect(isDue(due, NOW)).toBe(true);
    expect(isDue({ ...due, next_run_at: NOW + 1 }, NOW)).toBe(false);
    expect(isDue({ ...due, ownership_expires_at: NOW }, NOW)).toBe(false);
    expect(isDue({ ...due, ownership_expires_at: NOW - 1 }, NOW)).toBe(false);
    expect(isDue({ ...due, next_run_at: NOW - 1 }, NOW)).toBe(true);
    expect(isDue({ ...due, ownership_expires_at: null }, NOW)).toBe(false);
    expect(isDue({ ...due, next_run_at: null }, NOW)).toBe(false);
    expect(isDue({ ...due, schedule: null }, NOW)).toBe(false);
    expect(isDue({ ...due, current_policy_version: 0 }, NOW)).toBe(false);
    expect(isDue({ ...due, status: "paused" }, NOW)).toBe(false);
  });

  it("holds a current ownership before the expiry, also when paused", () => {
    const site = { status: "verified" as const, ownership_expires_at: NOW + 1 };
    expect(hasCurrentOwnership(site, NOW)).toBe(true);
    expect(hasCurrentOwnership({ ...site, status: "paused" }, NOW)).toBe(true);
    expect(hasCurrentOwnership({ ...site, status: "pending" }, NOW)).toBe(false);
    expect(hasCurrentOwnership({ ...site, ownership_expires_at: NOW }, NOW)).toBe(false);
    expect(hasCurrentOwnership({ ...site, ownership_expires_at: NOW - 1 }, NOW)).toBe(false);
    expect(hasCurrentOwnership({ ...site, ownership_expires_at: null }, NOW)).toBe(false);
  });

  it("keeps a session active until its idle and absolute expiry", () => {
    const session = {
      revoked_at: null,
      idle_expires_at: NOW + 1,
      expires_at: NOW + 1,
      authenticated_at: NOW,
      last_used_at: NOW,
    };
    expect(isSessionActive(session, NOW)).toBe(true);
    expect(isSessionActive({ ...session, idle_expires_at: NOW }, NOW)).toBe(false);
    expect(isSessionActive({ ...session, expires_at: NOW }, NOW)).toBe(false);
    expect(isSessionActive({ ...session, idle_expires_at: NOW - 1 }, NOW)).toBe(false);
    expect(isSessionActive({ ...session, expires_at: NOW - 1 }, NOW)).toBe(false);
    expect(isSessionActive({ ...session, revoked_at: NOW }, NOW)).toBe(false);
  });
});

describe("Token and link limits", () => {
  it.effect("accepts a token of the exact length and prefix only", () =>
    Effect.gen(function* () {
      const body = Str.repeat(43)("A");
      const digest = (raw: unknown) =>
        Effect.map(presentedTokenDigest("session", raw), Option.isSome);
      expect(yield* digest(`${TOKEN_PREFIX.session}${body}`)).toBe(true);
      expect(yield* digest(`${TOKEN_PREFIX.session}${body}A`)).toBe(false);
      expect(yield* digest(`${TOKEN_PREFIX.session}${Str.slice(1)(body)}`)).toBe(false);
      expect(yield* digest(`${TOKEN_PREFIX.access}${body}`)).toBe(false);
      expect(yield* digest(`${TOKEN_PREFIX.session}${Str.repeat(42)("A")}*`)).toBe(false);
    }),
  );

  it.effect("refuses a link with another part count, version or key", () =>
    Effect.gen(function* () {
      const ring = testSecrets.linkKeys;
      const claims = { purpose: "recovery" as const, subject: "s", version: 1, expiresAt: NOW + 1 };
      const link = yield* signLink(ring, claims);
      const verify = (token: unknown) =>
        Effect.map(verifyLink(ring, "recovery", token, NOW), Option.isSome);
      expect(yield* verify(link)).toBe(true);
      expect(yield* verify(`${link}.x`)).toBe(false);
      expect(yield* verify(Str.replace("v1.", "v2.")(link))).toBe(false);
      const [, keyId = ""] = Str.split(".")(link);
      expect(yield* verify(Str.replace(`.${keyId}.`, ".other.")(link))).toBe(false);
      expect(yield* verifyLink(ring, "recovery", link, NOW + 1)).toEqual(Option.none());
    }),
  );
});

describe("DNS limits", () => {
  const txt = (name: string, value: string) => ({
    name,
    type: 16,
    class: 1,
    data: [utf8(value)],
  });
  const answer = (count: number): DnsAnswer => ({
    rcode: "noerror",
    records: Arr.makeBy(count, () => txt("_isagentready.example.com", "v")),
  });

  it("allows labels of 63 bytes and names of 253 bytes", () => {
    const label63 = Str.repeat(63)("a");
    expect(recordName(`${label63}.example`)).toBe(`_isagentready.${label63}.example`);
    expect(recordName(`${Str.repeat(64)("a")}.example`)).toBeUndefined();
    // "_isagentready." has 14 bytes; 14 + 239 = 253.
    const host = (length: number) =>
      `${Str.repeat(63)("a")}.${Str.repeat(63)("b")}.${Str.repeat(63)("c")}.${Str.repeat(length - 192)("d")}`;
    expect(recordName(host(239))).toBe(`_isagentready.${host(239)}`);
    expect(recordName(host(240))).toBeUndefined();
  });

  it("reads 32 answers and refuses 33", () => {
    expect(txtValues("_isagentready.example.com", answer(32))).toMatchObject({ ok: true });
    expect(txtValues("_isagentready.example.com", answer(33))).toEqual({
      ok: false,
      reason: "too_many_answers",
    });
  });
});

describe("Webhook and signing key limits", () => {
  // As `classify_response/1`: an answer outside 2xx, 410, 4xx and the retry list retries.
  it("delivers on 200 to 299 only", () => {
    const kind = (status: number) => classifyWebhookResponse({ status, headers: {} }).kind;
    expect([kind(199), kind(200), kind(299), kind(300), kind(399), kind(400), kind(499)]).toEqual([
      "retry",
      "delivered",
      "delivered",
      "retry",
      "retry",
      "failed",
      "failed",
    ]);
  });

  it.effect("seals keys of 24 and 64 bytes and refuses 23 and 65", () =>
    Effect.gen(function* () {
      const ring = testSecrets.eventSecretKeys;
      for (const size of [24, 64]) {
        const raw = new Uint8Array(size).fill(3);
        const sealed = yield* encryptSigningKey(ring, raw);
        expect(sealed.length).toBe(29 + size);
        expect(yield* decryptSigningKey(ring, sealed)).toEqual(raw);
      }
      for (const size of [23, 65]) {
        const refused = yield* Effect.flip(encryptSigningKey(ring, new Uint8Array(size)));
        expect(refused._tag).toBe("@isagentready/monitoring/InvalidInput");
      }
      const tooLong = new Uint8Array(29 + 65).fill(2);
      tooLong[0] = 2;
      expect((yield* Effect.flip(decryptSigningKey(ring, tooLong)))._tag).toBe(
        "@isagentready/monitoring/DecryptionFailed",
      );
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Session routes", () => {
  it.effect("gives no site actor to a setup session or a session of another site", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const { verified, setupSessionId } = yield* verifiedBrowserSite("route.example.com");
      const other = yield* verifiedBrowserSite("route-other.example.com", "other@example.com");
      const pending = yield* setupSession("route-pending.example.com");
      const refused = (id: string) =>
        Effect.map(
          Effect.flip(sessionActor({ sessionId: id, siteId: verified.siteId })),
          (error) => error._tag,
        );
      expect(yield* refused(setupSessionId)).toBe("@isagentready/monitoring/AccessDenied");
      expect(yield* refused(yield* sessionId(pending.sessionToken))).toBe(
        "@isagentready/monitoring/AccessDenied",
      );
      expect(yield* refused(yield* sessionId(other.verified.sessionToken))).toBe(
        "@isagentready/monitoring/AccessDenied",
      );
    }).pipe(Effect.provide(flowLayer)),
  );
});
