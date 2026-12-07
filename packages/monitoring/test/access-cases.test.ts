/**
 * Port of the remaining cases of `access_test.exs`, `access_email_test.exs`,
 * `access_security_test.exs` and `pending_ownership_test.exs`: address
 * input, link delivery, workspace links, session lifetimes and the routes
 * of an account session.
 */
import { describe, expect, it } from "@effect/vitest";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import {
  authorizeSession,
  consumeRequest,
  deliverAccessEmail,
  deliverSecurityNotice,
  processWorkspaceAccess,
  requestLegacyMigration,
  requestRecoveryLink,
  requestSetup,
  requestWorkspaceAccess,
  saveSiteToWorkspace,
  selectProofMethod,
  sessionActor,
} from "../src/Access.ts";
import { verifyPendingSetup } from "../src/OwnershipChecks.ts";
import { tokenDigest } from "../src/Tokens.ts";
import { lastLink, sessionId, setupSession, tag, verifiedBrowserSite } from "./access-helpers.ts";
import { flowLayer, Harness } from "./support.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Requests and sends a site access link for the access e-mail; returns its token. */
const siteLink = (domain: string, email = "owner@example.com") =>
  Effect.gen(function* () {
    const requested = yield* requestSetup({
      url: `https://${domain}`,
      email,
      locale: "en",
      ip: "1",
    });
    if (requested.issuance === null) {
      return yield* Effect.die("no issuance");
    }
    expect(yield* deliverAccessEmail(requested.issuance)).toBe("sent");
    return yield* lastLink;
  });

/** Issues and sends a workspace link; returns its token. */
const workspaceLink = (email: string) =>
  Effect.gen(function* () {
    const link = yield* processWorkspaceAccess({ email, locale: "en" });
    if (link.issuance === null) {
      return yield* Effect.die("no workspace issuance");
    }
    expect(yield* deliverAccessEmail(link.issuance)).toBe("sent");
    return yield* lastLink;
  });

describe("Address input", () => {
  it.effect("keeps the trimmed entered address and refuses a malformed one before a write", () =>
    Effect.gen(function* () {
      const requested = yield* requestSetup({
        url: "https://input.example.com",
        email: "  Owner@Example.COM ",
        locale: "en",
        ip: "1",
      });
      expect(requested.issuance?.request.email).toBe("Owner@Example.COM");
      for (const email of ["not an address", "a@b@c.example", "", 42, Str.repeat(321)("x")]) {
        const refused = yield* Effect.flip(
          requestSetup({ url: "https://input.example.com", email, locale: "en", ip: "1" }),
        );
        expect(refused).toMatchObject({ field: "email", code: "invalid_email" });
      }
      const workspace = yield* Effect.flip(
        requestWorkspaceAccess({ email: "no at sign", locale: "en", ip: "1" }),
      );
      expect(workspace).toMatchObject({ field: "email", code: "invalid_email" });
      expect(yield* Ref.get((yield* Harness).mail)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Link delivery", () => {
  it.effect("keeps a link unusable until its e-mail is sent", () =>
    Effect.gen(function* () {
      const requested = yield* requestSetup({
        url: "https://unsent.example.com",
        email: "owner@example.com",
        locale: "en",
        ip: "1",
      });
      const raw = requested.issuance?.rawToken ?? "";
      expect(yield* Effect.flip(consumeRequest({ token: raw, locale: "en" }))).toMatchObject({
        reason: "invalid_or_expired",
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("retries a retryable provider failure and keeps a failed link unusable", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      yield* Ref.set(harness.mailFailures, 2);
      const first = yield* requestSetup({
        url: "https://retry.example.com",
        email: "owner@example.com",
        locale: "en",
        ip: "1",
      });
      if (first.issuance === null) {
        return yield* Effect.die("no issuance");
      }
      const sent = yield* Effect.forkChild(deliverAccessEmail(first.issuance));
      yield* TestClock.adjust("2 seconds");
      expect(yield* Fiber.join(sent)).toBe("sent");

      yield* Ref.set(harness.mailFailures, 3);
      const second = yield* requestSetup({
        url: "https://retry-failed.example.com",
        email: "owner@example.com",
        locale: "en",
        ip: "1",
      });
      if (second.issuance === null) {
        return yield* Effect.die("no issuance");
      }
      const failed = yield* Effect.forkChild(deliverAccessEmail(second.issuance));
      yield* TestClock.adjust("2 seconds");
      expect(yield* Fiber.join(failed)).toBe("failed");
      const raw = second.issuance.rawToken;
      expect(tag(yield* Effect.flip(consumeRequest({ token: raw, locale: "en" })))).toBe(
        "AccessDenied",
      );
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "the total delivery deadline includes retry backoff" and "a never-returning
  // mailer times out and leaves its exact link unusable".
  it.effect("gives up after 15 seconds in total and keeps the link unusable", () =>
    Effect.gen(function* () {
      yield* Ref.set((yield* Harness).mailHangs, true);
      const requested = yield* requestSetup({
        url: "https://hang.example.com",
        email: "owner@example.com",
        locale: "en",
        ip: "1",
      });
      if (requested.issuance === null) {
        return yield* Effect.die("no issuance");
      }
      const delivery = yield* Effect.forkChild(deliverAccessEmail(requested.issuance));
      yield* TestClock.adjust("15 seconds");
      expect(yield* Fiber.join(delivery)).toBe("failed");
      const raw = requested.issuance.rawToken;
      expect(tag(yield* Effect.flip(consumeRequest({ token: raw, locale: "en" })))).toBe(
        "AccessDenied",
      );
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("lets a resend replace the earlier unconsumed link", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      yield* verifiedBrowserSite("resend.example.com");
      const first = yield* siteLink("resend.example.com");
      const second = yield* siteLink("resend.example.com");
      expect(yield* Effect.flip(consumeRequest({ token: first, locale: "en" }))).toMatchObject({
        reason: "invalid_or_expired",
      });
      const consumed = yield* consumeRequest({ token: second, locale: "en" });
      expect(consumed.destination.kind).toBe("site");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("always starts a recovery setup for a recovery link", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      yield* verifiedBrowserSite("recover.example.com");
      const requested = yield* requestRecoveryLink({
        url: "https://recover.example.com",
        email: "someone@example.com",
        locale: "en",
        ip: "1",
      });
      if (requested.issuance === null) {
        return yield* Effect.die("no issuance");
      }
      yield* deliverAccessEmail(requested.issuance);
      const consumed = yield* consumeRequest({ token: yield* lastLink, locale: "en" });
      expect(consumed.destination.kind).toBe("pending_setup");
      const setup = yield* (yield* MonitoringAccess).pendingSetup(consumed.destination.id);
      expect(Option.map(setup, (row) => row.purpose)).toEqual(Option.some("recovery"));
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Workspace links", () => {
  it.effect("consumes a workspace link once and revokes it on a resend", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { verified } = yield* verifiedBrowserSite("ws.example.com");
      yield* saveSiteToWorkspace(yield* sessionId(verified.sessionToken));
      const first = yield* workspaceLink("owner@example.com");
      const second = yield* workspaceLink("Owner@Example.com");
      expect(yield* Effect.flip(consumeRequest({ token: first, locale: "en" }))).toMatchObject({
        reason: "invalid_or_expired",
      });
      const consumed = yield* consumeRequest({ token: second, locale: "en" });
      expect(consumed.destination.kind).toBe("account");
      const access = yield* authorizeSession(consumed.sessionToken);
      expect(access.capability === "workspace" ? access.sites.length : 0).toBe(1);
      expect(yield* Effect.flip(consumeRequest({ token: second, locale: "en" }))).toMatchObject({
        reason: "invalid_or_expired",
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "an ordinary private link attaches its site only to an existing matching workspace".
  it.effect("gives an account session for a later site link of the address", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { verified } = yield* verifiedBrowserSite("again.example.com");
      const saved = yield* saveSiteToWorkspace(yield* sessionId(verified.sessionToken));
      const later = yield* consumeRequest({
        token: yield* siteLink("again.example.com"),
        locale: "en",
      });
      expect(later.destination).toEqual({ kind: "site", id: verified.siteId });
      const access = yield* authorizeSession(later.sessionToken);
      expect(access.capability === "workspace" ? access.accountId : null).toBe(saved.accountId);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses a save from a stale, an unknown or a setup session", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { verified, setupSessionId } = yield* verifiedBrowserSite("stale.example.com");
      const id = yield* sessionId(verified.sessionToken);
      expect(tag(yield* Effect.flip(saveSiteToWorkspace(setupSessionId)))).toBe("AccessDenied");
      yield* TestClock.adjust(15 * MINUTE + 1);
      expect(tag(yield* Effect.flip(saveSiteToWorkspace(id)))).toBe("AccessDenied");
      expect(tag(yield* Effect.flip(saveSiteToWorkspace("not-a-session")))).toBe("AccessDenied");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("routes an account session to its own sites only", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const own = yield* verifiedBrowserSite("own.example.com");
      const saved = yield* saveSiteToWorkspace(yield* sessionId(own.verified.sessionToken));
      const other = yield* verifiedBrowserSite("foreign.example.com", "other@example.com");
      const accountSession = yield* sessionId(saved.sessionToken);
      const actor = yield* sessionActor({ sessionId: accountSession, siteId: own.verified.siteId });
      expect(actor.site.id).toBe(own.verified.siteId);
      const refused = yield* Effect.flip(
        sessionActor({ sessionId: accountSession, siteId: other.verified.siteId }),
      );
      expect(refused).toMatchObject({ reason: "not_authorized" });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Session lifetimes", () => {
  it.effect("records the use of a session at most once an hour", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { verified } = yield* verifiedBrowserSite("touch.example.com");
      const access = yield* MonitoringAccess;
      const lastUsed = Effect.gen(function* () {
        const row = yield* access.sessionByToken(yield* tokenDigest(verified.sessionToken));
        return Option.getOrThrow(row).last_used_at;
      });
      const start = yield* lastUsed;
      yield* TestClock.adjust(59 * MINUTE);
      yield* authorizeSession(verified.sessionToken);
      expect(yield* lastUsed).toBe(start);
      yield* TestClock.adjust(2 * MINUTE);
      yield* authorizeSession(verified.sessionToken);
      expect(yield* lastUsed).toBe(start + 61 * MINUTE);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("ends a session after 7 idle days and 30 days in total with the same answer", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const idle = yield* verifiedBrowserSite("idle.example.com");
      yield* TestClock.adjust(7 * DAY);
      expect(tag(yield* Effect.flip(authorizeSession(idle.verified.sessionToken)))).toBe(
        "NotFound",
      );

      const used = yield* verifiedBrowserSite("absolute.example.com");
      // A use every 2 days keeps the session idle-fresh until day 30.
      for (const _step of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
        yield* TestClock.adjust(2 * DAY);
        yield* authorizeSession(used.verified.sessionToken);
      }
      yield* TestClock.adjust(2 * DAY);
      expect(tag(yield* Effect.flip(authorizeSession(used.verified.sessionToken)))).toBe(
        "NotFound",
      );
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Proof selection", () => {
  it.effect("keeps the challenge of the same method and rotates it on a switch", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const consumed = yield* setupSession("switch.example.com");
      const id = yield* sessionId(consumed.sessionToken);
      const file = yield* selectProofMethod({ sessionId: id, method: "file" });
      const again = yield* selectProofMethod({ sessionId: id, method: "file" });
      expect(again.instructions.challenge).toBe(file.instructions.challenge);
      expect(again.setup.proof_version).toBe(file.setup.proof_version);
      const dns = yield* selectProofMethod({ sessionId: id, method: "dns" });
      expect(dns.instructions.challenge).not.toBe(file.instructions.challenge);
      expect(dns.instructions.recordName).toBe("_isagentready.switch.example.com");
      expect(dns.instructions.expiresAt).toBeLessThanOrEqual(dns.setup.expires_at);
      expect(
        yield* Effect.flip(selectProofMethod({ sessionId: id, method: "http" })),
      ).toMatchObject({ reason: "not_authorized" });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses a selection after the setup expired or from a site session", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { verified } = yield* verifiedBrowserSite("selected.example.com");
      const siteSession = yield* sessionId(verified.sessionToken);
      expect(
        tag(yield* Effect.flip(selectProofMethod({ sessionId: siteSession, method: "file" }))),
      ).toBe("AccessDenied");
      const consumed = yield* setupSession("late.example.com");
      const id = yield* sessionId(consumed.sessionToken);
      yield* TestClock.adjust(DAY);
      expect(tag(yield* Effect.flip(selectProofMethod({ sessionId: id, method: "file" })))).toBe(
        "AccessDenied",
      );
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("More access rules", () => {
  // Port of "a designated access email excludes other verified operational channels".
  it.effect("sends no site link to a verified channel address that is not the access e-mail", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { verified } = yield* verifiedBrowserSite("designated.example.com");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
          status, secret_version, access_managed, verified_at, inserted_at, updated_at)
        VALUES (${uuidV4Unsafe()}, ${verified.siteId}, ${uuidV4Unsafe()}, 'email', 'ops@example.com',
          'ops@example.com', 'verified', 1, 0, 1, 1, 1)`;
      const other = yield* requestSetup({
        url: "https://designated.example.com",
        email: "ops@example.com",
        locale: "en",
        ip: "1",
      });
      expect(other.issuance).toBeNull();
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "legacy migration authorizes current ownership but returns a uniform accepted response".
  it.effect("gives a legacy migration link only for a site that the token found", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { verified } = yield* verifiedBrowserSite("legacy.example.com");
      const input = { email: "new@example.com", locale: "en", ip: "1" };
      expect((yield* requestLegacyMigration({ ...input, authorized: null })).issuance).toBeNull();
      const site = Option.getOrThrow(yield* (yield* Monitoring).getSite(verified.siteId));
      const actor = {
        kind: "management_token",
        siteId: site.id,
        tokenDigest: site.management_token_digest,
      } as const;
      const link = yield* requestLegacyMigration({ ...input, authorized: { site, actor } });
      expect([link.issuance?.request.purpose, link.issuance?.request.email]).toEqual([
        "change_email",
        "new@example.com",
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "a security-notice delivery error cannot roll back a confirmed email change".
  it.effect("ignores a failed security notice", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      yield* Ref.set(harness.mailFailures, 1);
      yield* deliverSecurityNotice({ to: "old@example.com", locale: "en" });
      expect(yield* Ref.get(harness.mail)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of "expired challenges are rejected before any network proof is requested".
  it.effect("refuses an expired setup before a proof request", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const consumed = yield* setupSession("expired-proof.example.com");
      const id = yield* sessionId(consumed.sessionToken);
      yield* selectProofMethod({ sessionId: id, method: "file" });
      yield* TestClock.adjust(DAY);
      expect(tag(yield* Effect.flip(verifyPendingSetup(id)))).toBe("AccessDenied");
      expect(yield* Ref.get((yield* Harness).requests)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );
});
