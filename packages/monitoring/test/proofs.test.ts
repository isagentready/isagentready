import { describe, expect, it } from "@effect/vitest";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { hmacSha256, utf8 } from "../src/Crypto.ts";
import {
  type DnsAnswer,
  DnsLookupFailed,
  DnsResolver,
  lookupProofFailure,
  parseDnsJson,
  recordName,
  txtValues,
  verifyDnsProof,
} from "../src/DnsOwnership.ts";
import { isSafeEventData, maskEmail, opaqueKey } from "../src/EventData.ts";
import { decryptSigningKey, encryptSigningKey } from "../src/EventSecret.ts";
import { standardSignature } from "../src/McpWebhook.ts";
import { subscriptionId } from "../src/McpSubscriptions.ts";
import { checkProofResponse, deriveChallenge, recheckChange } from "../src/Ownership.ts";
import {
  activationNextRunAt,
  advancedSlot,
  alarmAt,
  failureRetryAt,
  isDue,
  ownershipRecheckAt,
  quotaRetryAt,
  RECHECK_INTERVAL_MS,
} from "../src/Schedule.ts";
import { testSecrets } from "../src/Secrets.ts";
import { presentedTokenDigest, signLink, verifyLink, issueToken } from "../src/Tokens.ts";
import { classifyWebhookResponse, retryDelaySeconds, signedEvent } from "../src/Webhook.ts";

const random = SecureRandom.layerWebCrypto;
const DAY = 86_400_000;

describe("Webhook channels", () => {
  // Port of webhook_test.exs "signs the exact stable JSON bytes with the stable event id".
  it.effect("signs the exact JSON bytes with the event id", () =>
    Effect.gen(function* () {
      const key = testSecrets.webhookKey;
      const channel = { id: "channel-id", secret_version: 2 };
      const request = yield* signedEvent({
        eventId: "alert-id",
        kind: "regression",
        payload: { conclusion: "failure", site_id: "site-id", email: "x@example.com" },
        channel,
        key,
        unixSeconds: 1_700_000_000,
      });
      expect(request.body).toBe(
        '{"conclusion":"failure","event":"regression","event_id":"alert-id","site_id":"site-id"}',
      );
      const secret = yield* hmacSha256(key.secret, "monitoring-webhook:channel-id:2");
      const expected = Hex.encode(yield* hmacSha256(secret, `1700000000.${request.body}`));
      expect(request.headers).toContainEqual(["x-isagentready-signature", `v1=${expected}`]);
      expect(request.headers).toContainEqual(["x-isagentready-event-id", "alert-id"]);
    }),
  );

  // Port of "classifies safe retries, permanent failures, and receiver removal".
  it("classifies the responses of a receiver", () => {
    const of = (status: number, retryAfter?: string) =>
      classifyWebhookResponse({
        status,
        headers: retryAfter === undefined ? {} : { "retry-after": retryAfter },
      });
    expect(of(204)).toEqual({ kind: "delivered" });
    expect(of(410)).toEqual({ kind: "disable" });
    expect(of(400)).toEqual({ kind: "failed" });
    expect(of(429, "30")).toEqual({ kind: "retry", retryAfterSeconds: 30 });
    expect(of(503, "999999")).toEqual({ kind: "retry", retryAfterSeconds: 3600 });
    expect(of(500, "12abc")).toEqual({ kind: "retry", retryAfterSeconds: null });
    expect(of(500, "0")).toEqual({ kind: "retry", retryAfterSeconds: null });
    expect(of(302)).toEqual({ kind: "retry", retryAfterSeconds: null });
  });

  it("backs off from 30 seconds to one hour", () => {
    expect(Arr.map([1, 2, 3, 8, 20], (attempt) => retryDelaySeconds(attempt, null))).toEqual([
      30, 60, 120, 3600, 3600,
    ]);
    expect(retryDelaySeconds(5, 7)).toBe(7);
  });
});

describe("MCP callbacks", () => {
  // Port of "Standard Webhooks signs the event id, timestamp and exact bytes".
  it.effect("signs the id, the timestamp and the exact bytes", () =>
    Effect.gen(function* () {
      const key = new Uint8Array(32).fill(7);
      const signature = yield* standardSignature("evt", 1_700_000_000, '{"a":1}', key);
      const tag = yield* hmacSha256(key, 'evt.1700000000.{"a":1}');
      expect(signature).toBe(`v1,${Base64.encode(tag)}`);
    }),
  );

  // Port of `subscription_id/3`: a UUID v5 layout from SHA-256 of the canonical JSON.
  it.effect("derives a stable subscription id from the identity", () =>
    Effect.gen(function* () {
      const input = {
        siteId: "11111111-1111-4111-8111-111111111111",
        tokenDigest: new Uint8Array(32).fill(171),
        url: "https://hooks.example/a",
        name: "monitoring.regression",
      };
      const first = yield* subscriptionId(input);
      expect(first).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
      expect(yield* subscriptionId(input)).toBe(first);
      expect(yield* subscriptionId({ ...input, url: "https://hooks.example/b" })).not.toBe(first);
      expect(yield* subscriptionId({ ...input, tokenDigest: new Uint8Array(32) })).not.toBe(first);
    }),
  );

  it.effect("encrypts a signing key and fails closed on tamper or an unknown key", () =>
    Effect.gen(function* () {
      const ring = testSecrets.eventSecretKeys;
      const raw = new Uint8Array(32).fill(9);
      const sealed = yield* encryptSigningKey(ring, raw);
      expect(yield* decryptSigningKey(ring, sealed)).toEqual(raw);
      const tampered = Uint8Array.from(sealed);
      tampered[tampered.length - 1] = (tampered.at(-1) ?? 0) ^ 1;
      expect((yield* Effect.flip(decryptSigningKey(ring, tampered)))._tag).toBe(
        "@isagentready/monitoring/DecryptionFailed",
      );
      const otherRing = { keys: [{ id: "e2", secret: new Uint8Array(32).fill(6) }] as const };
      expect((yield* Effect.flip(decryptSigningKey(otherRing, sealed)))._tag).toBe(
        "@isagentready/monitoring/DecryptionFailed",
      );
      // A rotated ring still opens the value of its old key.
      const rotated = {
        keys: [{ id: "e2", secret: new Uint8Array(32).fill(6) }, ...ring.keys] as const,
      };
      expect(yield* decryptSigningKey(rotated, sealed)).toEqual(raw);
      expect((yield* Effect.flip(encryptSigningKey(ring, new Uint8Array(23))))._tag).toBe(
        "@isagentready/monitoring/InvalidInput",
      );
    }).pipe(Effect.provide(random)),
  );
});

describe("Tokens", () => {
  it.effect("issues 256-bit tokens and accepts only their exact form", () =>
    Effect.gen(function* () {
      const token = yield* issueToken("session");
      expect(token.raw).toMatch(/^iar_session_[A-Za-z0-9_-]{43}$/);
      expect(Option.getOrThrow(yield* presentedTokenDigest("session", token.raw))).toEqual(
        token.digest,
      );
      for (const bad of [
        Str.slice(token.raw, 1),
        `${token.raw}x`,
        Str.replace("iar_session_", "iar_access_")(token.raw),
        5,
        null,
      ]) {
        expect(Option.isNone(yield* presentedTokenDigest("session", bad))).toBe(true);
      }
    }).pipe(Effect.provide(random)),
  );

  it.effect("signs a link for one purpose, one version and a deadline", () =>
    Effect.gen(function* () {
      const ring = testSecrets.linkKeys;
      const claims = {
        purpose: "recovery",
        subject: "site-1",
        version: 3,
        expiresAt: 10_000,
      } as const;
      const link = yield* signLink(ring, claims);
      expect(Option.getOrThrow(yield* verifyLink(ring, "recovery", link, 9_999))).toEqual(claims);
      expect(Option.isNone(yield* verifyLink(ring, "recovery", link, 10_000))).toBe(true);
      expect(Option.isNone(yield* verifyLink(ring, "channel_verification", link, 1))).toBe(true);
      const [version, keyId, payload, tag = ""] = Str.split(".")(link);
      const forged = `${version}.${keyId}.${payload}.${Str.startsWith("A")(tag) ? "B" : "A"}${Str.slice(tag, 1)}`;
      expect(Option.isNone(yield* verifyLink(ring, "recovery", forged, 1))).toBe(true);
      const rotated = {
        keys: [{ id: "l2", secret: new Uint8Array(32).fill(8) }, ...ring.keys] as const,
      };
      expect(Option.isSome(yield* verifyLink(rotated, "recovery", link, 1))).toBe(true);
      expect(Option.isNone(yield* verifyLink(ring, "recovery", Str.repeat(600)("x"), 1))).toBe(
        true,
      );
    }),
  );
});

describe("Ownership by file", () => {
  const domain = "exact-proof.example.com";
  const response = (
    body: string,
    extra: Partial<{ status: number; finalUrl: string; type: string }> = {},
  ) => ({
    status: extra.status ?? 200,
    headers: { "content-type": extra.type ?? "text/plain; charset=utf-8" },
    body: utf8(body),
    finalUrl: extra.finalUrl ?? `https://${domain}/.well-known/isagentready-verification.txt`,
  });
  const check = (
    body: string,
    extra: Parameters<typeof response>[1] = {},
    expiresAt: number | null = 100,
  ) =>
    checkProofResponse({
      challengeExpiresAt: expiresAt,
      domain,
      response: response(body, extra),
      now: 10,
      expected: "isagentready-domain-verification=abc",
    });

  // Port of "proof validation requires an exact single-line non-HTML response on the expected host".
  it("accepts only the exact proof on the claimed host", () => {
    expect(check("isagentready-domain-verification=abc\n")).toBeUndefined();
    expect(check("prefix isagentready-domain-verification=abc")).toBe("invalid_proof");
    expect(
      check("isagentready-domain-verification=abc\nisagentready-domain-verification=abc"),
    ).toBe("invalid_proof");
    expect(check("isagentready-domain-verification=abc", { type: "text/html" })).toBe(
      "invalid_content_type",
    );
    expect(check("isagentready-domain-verification=abc", { status: 301 })).toBe("invalid_status");
    expect(check("isagentready-domain-verification=abc", {}, 10)).toBe("challenge_expired");
    expect(check("isagentready-domain-verification=abc", {}, null)).toBe("challenge_expired");
  });

  it("refuses a redirect to another host, a query and another path", () => {
    expect(
      check("isagentready-domain-verification=abc", {
        finalUrl: "https://evil.example/.well-known/isagentready-verification.txt",
      }),
    ).toBe("cross_host_redirect");
    expect(
      check("isagentready-domain-verification=abc", {
        finalUrl: `https://${domain}/.well-known/isagentready-verification.txt?`,
      }),
    ).toBe("invalid_proof_url");
    expect(
      check("isagentready-domain-verification=abc", { finalUrl: `https://${domain}/other.txt` }),
    ).toBe("invalid_proof_url");
    expect(
      check("isagentready-domain-verification=abc", {
        finalUrl: `http://${domain}/.well-known/isagentready-verification.txt`,
      }),
    ).toBe("invalid_proof_url");
  });

  it("refuses a body that is not UTF-8 and trims only Unicode white space", () => {
    const invalid = {
      status: 200,
      headers: { "content-type": "text/plain" },
      body: Uint8Array.from([0xff, ...utf8("isagentready-domain-verification=abc")]),
      finalUrl: `https://${domain}/.well-known/isagentready-verification.txt`,
    };
    expect(
      checkProofResponse({
        challengeExpiresAt: 100,
        domain,
        response: invalid,
        now: 10,
        expected: "isagentready-domain-verification=abc",
      }),
    ).toBe("invalid_proof");
    // U+FEFF is not White_Space: Elixir `String.trim/1` keeps it.
    expect(check("﻿isagentready-domain-verification=abc")).toBe("invalid_proof");
    expect(check(" isagentready-domain-verification=abc ")).toBeUndefined();
  });

  it.effect("binds a challenge to the subject and its version", () =>
    Effect.gen(function* () {
      const key = testSecrets.challengeKey;
      const v1 = yield* deriveChallenge(key, { kind: "site", id: "s", version: 1 });
      const v2 = yield* deriveChallenge(key, { kind: "site", id: "s", version: 2 });
      const pending = yield* deriveChallenge(key, { kind: "pending_setup", id: "s", version: 1 });
      expect(v1).toMatch(/^isagentready-domain-verification=[A-Za-z0-9_-]{43}$/);
      expect(new Set([v1, v2, pending]).size).toBe(3);
    }),
  );

  it.effect("loses the ownership on the third exact failure only", () =>
    Effect.gen(function* () {
      const site = {
        id: "s",
        status: "verified" as const,
        ownership_token_version: 1,
        ownership_method: "file" as const,
        ownership_checked_at: 5,
        ownership_verified_at: 1,
        challenge_expires_at: 1000,
        ownership_failure_count: 1,
        ownership_failed_at: 5,
      };
      const second = yield* recheckChange(
        site,
        { kind: "exact_failure", reason: "file_not_found" },
        5 + RECHECK_INTERVAL_MS,
      );
      expect(second).toEqual({
        kind: "update",
        changes: {
          ownership_checked_at: 5 + RECHECK_INTERVAL_MS,
          ownership_failure_count: 2,
          ownership_failed_at: 5 + RECHECK_INTERVAL_MS,
        },
        events: [],
      });
      const third = yield* recheckChange(
        { ...site, ownership_failure_count: 2 },
        { kind: "exact_failure", reason: "invalid_proof" },
        5 + RECHECK_INTERVAL_MS,
      );
      expect(third.kind).toBe("ownership_lost");
      expect(third).toMatchObject({
        changes: { status: "ownership_lost", schedule: null, next_run_at: null },
      });
      const operational = yield* recheckChange(
        { ...site, ownership_failure_count: 2 },
        { kind: "operational", reason: "timeout" },
        70,
      );
      expect(operational).toEqual({
        kind: "update",
        changes: { ownership_checked_at: 70 },
        events: [],
      });
      const regained = yield* recheckChange(
        { ...site, status: "ownership_lost" },
        { kind: "verified" },
        80,
      );
      expect(
        regained.kind === "update" ? Arr.map(regained.events, (event) => event.kind) : [],
      ).toEqual(["ownership_verified"]);
      const paused = yield* recheckChange({ ...site, status: "paused" }, { kind: "verified" }, 80);
      expect(paused).toMatchObject({
        changes: {
          status: "paused",
          ownership_failure_count: 0,
          ownership_failed_at: null,
          ownership_expires_at: 80 + 30 * DAY,
        },
      });
    }),
  );
});

describe("the pause between counted failures", () => {
  const site = {
    id: "s",
    status: "verified" as const,
    ownership_token_version: 1,
    ownership_method: "file" as const,
    ownership_checked_at: 1000,
    ownership_verified_at: 1,
    challenge_expires_at: 1000,
    ownership_failure_count: 2,
    ownership_failed_at: 1000,
  };
  const failed = { kind: "exact_failure", reason: "file_not_found" } as const;

  it.effect("does not count a failure soon after a counted failure", () =>
    Effect.gen(function* () {
      const early = yield* recheckChange(site, failed, 999 + RECHECK_INTERVAL_MS);
      expect(early).toEqual({ kind: "ignored" });
      const due = yield* recheckChange(site, failed, 1000 + RECHECK_INTERVAL_MS);
      expect(due.kind).toBe("ownership_lost");
    }),
  );

  it.effect("counts the first failure at once, and accepts a proof at once", () =>
    Effect.gen(function* () {
      const first = yield* recheckChange(
        { ...site, ownership_failure_count: 0, ownership_failed_at: null },
        failed,
        1001,
      );
      expect(first).toMatchObject({
        changes: {
          ownership_checked_at: 1001,
          ownership_failure_count: 1,
          ownership_failed_at: 1001,
        },
      });
      const verified = yield* recheckChange(site, { kind: "verified" }, 1001);
      expect(verified).toMatchObject({
        changes: { status: "verified", ownership_failure_count: 0, ownership_failed_at: null },
      });
    }),
  );
});

describe("Ownership by DNS", () => {
  const txt = (name: string, ...chunks: ReadonlyArray<string>) => ({
    name,
    type: 16,
    class: 1,
    data: Arr.map(chunks, utf8),
  });
  const noerror = (...records: ReadonlyArray<DnsAnswer["records"][number]>): DnsAnswer => ({
    rcode: "noerror",
    records,
  });
  const query = "_isagentready.example.com";

  // Port of the record name cases of dns_ownership_test.exs.
  it("names the exact TXT record of the host", () => {
    expect(recordName("Example.COM.")).toBe(query);
    expect(recordName("bücher.example")).toBe("_isagentready.xn--bcher-kva.example");
    expect(recordName("123.example")).toBe("_isagentready.123.example");
    expect(recordName("a..example")).toBeUndefined();
    expect(recordName("a。example")).toBeUndefined();
    expect(recordName("bad_label.example")).toBeUndefined();
    expect(recordName("-bad.example")).toBeUndefined();
  });

  it("joins the chunks of exact TXT records and ignores aliases", () => {
    expect(txtValues(query, noerror(txt(query, "isagentready-", "domain")))).toEqual({
      ok: true,
      values: ["isagentready-domain"],
    });
    // A CNAME and the TXT record of its target never prove the name.
    const cname = { name: query, type: 5, class: 1, data: [] };
    expect(txtValues(query, noerror(cname, txt("_isagentready.attacker.example", "x")))).toEqual({
      ok: true,
      values: [],
    });
    expect(txtValues(query, noerror(txt("Example.com", "x")))).toEqual({ ok: true, values: [] });
    expect(txtValues(query, { rcode: "nxdomain", records: [] })).toEqual({
      ok: false,
      reason: "nxdomain",
    });
    expect(txtValues(query, { rcode: "servfail", records: [] })).toEqual({
      ok: false,
      reason: "resolver_failure",
    });
  });

  it("bounds the answers, the chunks and the record size", () => {
    const many = Array.from({ length: 33 }, () => txt(query, "x"));
    expect(txtValues(query, noerror(...many))).toEqual({ ok: false, reason: "too_many_answers" });
    expect(txtValues(query, noerror(txt(query, ...Array.from({ length: 33 }, () => "x"))))).toEqual(
      { ok: false, reason: "too_many_chunks" },
    );
    expect(txtValues(query, noerror(txt(query, Str.repeat(256)("x"))))).toEqual({
      ok: false,
      reason: "malformed_response",
    });
    const big = Array.from({ length: 5 }, () => Str.repeat(255)("x"));
    expect(txtValues(query, noerror(txt(query, ...big)))).toEqual({
      ok: false,
      reason: "answer_too_large",
    });
    expect(txtValues(query, noerror(txt("bad name", "x")))).toEqual({
      ok: false,
      reason: "malformed_response",
    });
  });

  const resolver = (answers: ReadonlyArray<readonly [string, DnsAnswer | DnsLookupFailed]>) =>
    Layer.merge(DnsResolver.fixed(new Map(answers)), random);
  const verify = (expected: string, now = 10) =>
    verifyDnsProof({ domain: "example.com", challengeExpiresAt: 100, expected, now });

  it.effect("accepts one exact value among bounded answers", () =>
    Effect.gen(function* () {
      expect(yield* verify("proof-v2")).toEqual({ ok: true });
      // The record of an earlier owner or version never matches.
      expect(yield* verify("proof-v3")).toEqual({ ok: false, reason: "invalid_proof" });
      expect(yield* verify("proof")).toEqual({ ok: false, reason: "invalid_proof" });
      expect(yield* verify("proof-v2", 100)).toEqual({ ok: false, reason: "expired" });
    }).pipe(
      Effect.provide(resolver([[query, noerror(txt(query, "other"), txt(query, "proof-v2"))]])),
    ),
  );

  it.effect("keeps an absent record apart from a mismatch and from an outage", () =>
    Effect.gen(function* () {
      expect(yield* verify("proof")).toEqual({ ok: false, reason: "record_not_found" });
    }).pipe(Effect.provide(resolver([[query, noerror()]]))),
  );

  it.effect("treats NXDOMAIN and a timeout as temporary", () =>
    Effect.gen(function* () {
      expect(yield* verify("proof")).toEqual({ ok: false, reason: "temporarily_unavailable" });
    }).pipe(Effect.provide(resolver([[query, new DnsLookupFailed({ reason: "timeout" })]]))),
  );

  it.effect("names a disagreement of the resolvers apart from an outage", () =>
    Effect.gen(function* () {
      expect(yield* verify("proof")).toEqual({ ok: false, reason: "resolvers_disagree" });
    }).pipe(
      Effect.provide(resolver([[query, new DnsLookupFailed({ reason: "resolver_disagreement" })]])),
    ),
  );

  it("counts a disagreement of the resolvers as no pass and no loss", () => {
    expect(lookupProofFailure("resolver_disagreement")).toBe("resolvers_disagree");
    expect(lookupProofFailure("resolver_failure")).toBe("temporarily_unavailable");
  });

  it.effect("refuses a proof that a wildcard record gives", () =>
    Effect.gen(function* () {
      const wildcard: DnsResolver["Service"] = {
        lookupTxt: (name) => Effect.succeed(noerror(txt(name, "proof-v2"))),
      };
      const result = yield* verify("proof-v2").pipe(Effect.provideService(DnsResolver, wildcard));
      expect(result).toEqual({ ok: false, reason: "wildcard_record" });
    }).pipe(Effect.provide(random)),
  );

  it.effect("decodes a DNS over HTTPS JSON answer", () =>
    Effect.gen(function* () {
      const answer = yield* parseDnsJson(
        `{"Status":0,"Answer":[{"name":"${query}.","type":5,"data":"_isagentready.other.example."},` +
          `{"name":"${query}.","type":16,"data":"\\"isagentready-\\" \\"domain\\\\\\"x\\\\092\\\\233\\""}]}`,
      );
      expect(answer?.rcode).toBe("noerror");
      expect(txtValues(query, answer ?? noerror())).toEqual({
        ok: true,
        values: ['isagentready-domain"x\\�'],
      });
      expect(yield* parseDnsJson('{"Status":3}')).toEqual({ rcode: "nxdomain", records: [] });
      expect(yield* parseDnsJson("not json")).toBeUndefined();
      expect(
        yield* parseDnsJson('{"Status":0,"Answer":[{"name":"x","type":16,"data":"unquoted"}]}'),
      ).toBeUndefined();
    }),
  );
});

describe("Event data", () => {
  // Port of event_test.exs "event changesets reject private, opaque, nested, and oversized presentation data".
  it("accepts only the presentation data of each kind", () => {
    expect(isSafeEventData("ownership_verified", { method: "dns" })).toBe(true);
    expect(isSafeEventData("ownership_verified", { method: "dns", extra: "x" })).toBe(false);
    expect(isSafeEventData("ownership_lost", {})).toBe(true);
    expect(
      isSafeEventData("baseline_updated", { baseline_date: "2026-08-13", policy_version: 2 }),
    ).toBe(true);
    expect(
      isSafeEventData("baseline_updated", { baseline_date: "yesterday", policy_version: 2 }),
    ).toBe(false);
    expect(
      isSafeEventData("alerts_updated", {
        action: "added",
        delivery_method: "email",
        masked_recipient: "o***@example.com",
      }),
    ).toBe(true);
    expect(
      isSafeEventData("alerts_updated", {
        action: "added",
        delivery_method: "email",
        masked_recipient: "owner@example.com",
      }),
    ).toBe(false);
    expect(
      isSafeEventData("alerts_updated", {
        action: "added",
        delivery_method: "webhook",
        target: "https://x",
      }),
    ).toBe(false);
    expect(isSafeEventData("schedule_updated", { schedule: { nested: true } })).toBe(false);
    expect(
      isSafeEventData("access_email_changed", { masked_recipient: `o***@${Str.repeat(400)("a")}` }),
    ).toBe(false);
  });

  it("masks an address to its first character and its domain, within 320 bytes", () => {
    expect(maskEmail("owner@example.com")).toBe("o***@example.com");
    expect(maskEmail("émile@example.com")).toBe("é***@example.com");
    expect(maskEmail("@example.com")).toBe("hidden");
    const long = maskEmail(`a@${Str.repeat(400)("é")}`);
    expect(utf8(long).length).toBeLessThanOrEqual(320);
    expect(isSafeEventData("access_email_changed", { masked_recipient: long })).toBe(true);
  });

  it.effect("makes opaque keys from a digest", () =>
    Effect.gen(function* () {
      const key = yield* opaqueKey("alerts-added", "abc");
      expect(key).toMatch(/^alerts-added:[A-Za-z0-9_-]{43}$/);
      expect(yield* opaqueKey("alerts-added", "abc")).toBe(key);
    }),
  );
});

describe("Schedule", () => {
  const site = {
    id: "site-1",
    status: "verified" as const,
    schedule: "daily" as const,
    current_policy_version: 1,
    ownership_expires_at: 100 * DAY,
    next_run_at: 10 * DAY,
    deferred_scheduled_for: null,
    ownership_checked_at: null,
  };

  // Port of scheduler_test.exs "drift-free next date" and activation_test.exs.
  it("advances the logical slot without drift", () => {
    expect(advancedSlot(site)).toBe(11 * DAY);
    expect(
      advancedSlot({ ...site, deferred_scheduled_for: 10 * DAY, next_run_at: 10 * DAY + 3600_000 }),
    ).toBe(11 * DAY);
    expect(advancedSlot({ ...site, schedule: "weekly" })).toBe(17 * DAY);
    expect(activationNextRunAt("weekly", 5)).toBe(5 + 7 * DAY);
  });

  it("is due only for a verified, scheduled site with a policy and a current ownership", () => {
    expect(isDue(site, 10 * DAY)).toBe(true);
    expect(isDue(site, 10 * DAY - 1)).toBe(false);
    expect(isDue({ ...site, status: "paused" }, 10 * DAY)).toBe(false);
    expect(isDue({ ...site, current_policy_version: 0 }, 10 * DAY)).toBe(false);
    expect(isDue({ ...site, ownership_expires_at: 10 * DAY }, 10 * DAY)).toBe(false);
  });

  it("bounds the quota and failure delays", () => {
    expect(quotaRetryAt(0, 0)).toBe(1000);
    expect(quotaRetryAt(0, 99_999)).toBe(3_600_000);
    expect(failureRetryAt(site, 10 * DAY)).toBe(10 * DAY + 300_000);
    expect(failureRetryAt(site, 10 * DAY + 1_200_000)).toBe(10 * DAY + 2_400_000);
    expect(failureRetryAt(site, 12 * DAY)).toBe(12 * DAY + 3_600_000);
  });

  it("spreads alarms by site and keeps the recheck window", () => {
    const alarm = alarmAt(site) ?? 0;
    expect(alarm).toBeGreaterThanOrEqual(10 * DAY);
    expect(alarm).toBeLessThan(10 * DAY + 300_000);
    expect(alarmAt({ ...site, schedule: null })).toBeNull();
    expect(ownershipRecheckAt(site, 0)).toBe(93 * DAY);
    expect(ownershipRecheckAt({ ...site, ownership_checked_at: 94 * DAY }, 94 * DAY)).toBe(
      94 * DAY + 300_000,
    );
    expect(ownershipRecheckAt({ ...site, status: "paused" }, 0)).toBeNull();
  });
});
