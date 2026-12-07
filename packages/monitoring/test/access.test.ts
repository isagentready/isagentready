import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import {
  authorizeSession,
  cancelPendingSetup,
  consumeRequest,
  deliverAccessEmail,
  processWorkspaceAccess,
  requestSensitiveLink,
  requestSetup,
  revokeSession,
  saveSiteToWorkspace,
  selectProofMethod,
} from "../src/Access.ts";
import { verifyPendingSetup } from "../src/OwnershipChecks.ts";
import { lastLink, sessionId, setupSession, tag, verifiedBrowserSite } from "./access-helpers.ts";
import { flowLayer, Harness } from "./support.ts";

describe("Setup by e-mail link and file proof", () => {
  // Port of access_test.exs setup and pending_ownership_verification_test.exs.
  it.effect("confirms the e-mail, proves the file and opens a site session", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { verified, setupSessionId, setupToken } =
        yield* verifiedBrowserSite("setup.example.com");
      const access = yield* authorizeSession(verified.sessionToken);
      expect(access.capability).toBe("manage");
      const site = Option.getOrThrow(yield* (yield* Monitoring).getSite(verified.siteId));
      expect([site.status, site.access_email, site.ownership_method]).toEqual([
        "verified",
        "Owner@Example.com",
        "file",
      ]);
      // The setup session ends with the setup.
      expect(tag(yield* Effect.flip(authorizeSession(setupToken)))).toBe("NotFound");
      expect(tag(yield* Effect.flip(verifyPendingSetup(setupSessionId)))).toBe("AccessDenied");
      expect(verified.securityNotice).toBeNull();
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("consumes a link once and refuses a malformed token without a read", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const requested = yield* requestSetup({
        url: "https://once.example.com",
        email: "o@example.com",
        locale: "en",
        ip: "1",
      });
      if (requested.issuance === null) {
        return;
      }
      // A link whose e-mail did not go out is not active.
      expect(
        tag(
          yield* Effect.flip(consumeRequest({ token: requested.issuance.rawToken, locale: "en" })),
        ),
      ).toBe("AccessDenied");
      yield* deliverAccessEmail(requested.issuance);
      const link = yield* lastLink;
      yield* consumeRequest({ token: link, locale: "en" });
      expect(yield* Effect.flip(consumeRequest({ token: link, locale: "en" }))).toMatchObject({
        reason: "invalid_or_expired",
      });
      expect(tag(yield* Effect.flip(consumeRequest({ token: "x", locale: "en" })))).toBe(
        "AccessDenied",
      );
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("expires a link after 30 minutes", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const requested = yield* requestSetup({
        url: "https://late.example.com",
        email: "o@example.com",
        locale: "en",
        ip: "1",
      });
      if (requested.issuance === null) {
        return;
      }
      yield* deliverAccessEmail(requested.issuance);
      yield* TestClock.setTime(1_000_000 + 30 * 60_000);
      expect(
        tag(yield* Effect.flip(consumeRequest({ token: yield* lastLink, locale: "en" }))),
      ).toBe("AccessDenied");
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of pending_ownership_verification_test.exs DNS cases.
  it.effect("proves a DNS record of the exact name and refuses a wrong value", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      yield* TestClock.setTime(1_000_000);
      const consumed = yield* setupSession("dns.example.com");
      const id = yield* sessionId(consumed.sessionToken);
      const selected = yield* selectProofMethod({ sessionId: id, method: "dns" });
      expect(selected.instructions.recordName).toBe("_isagentready.dns.example.com");
      const record = (value: string) =>
        Ref.set(
          harness.dns,
          new Map([
            [
              "_isagentready.dns.example.com",
              {
                rcode: "noerror" as const,
                records: [
                  {
                    name: "_isagentready.dns.example.com.",
                    type: 16,
                    class: 1,
                    data: [new TextEncoder().encode(value)],
                  },
                ],
              },
            ],
          ]),
        );
      yield* record("isagentready-domain-verification=wrong");
      expect(yield* Effect.flip(verifyPendingSetup(id))).toMatchObject({ reason: "invalid_proof" });
      yield* record(selected.instructions.challenge);
      const verified = yield* verifyPendingSetup(id);
      expect(
        Option.getOrThrow(yield* (yield* Monitoring).getSite(verified.siteId)).ownership_method,
      ).toBe("dns");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("cancels a setup for its own session", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const consumed = yield* setupSession("cancel.example.com");
      const id = yield* sessionId(consumed.sessionToken);
      yield* cancelPendingSetup(id);
      expect(tag(yield* Effect.flip(authorizeSession(consumed.sessionToken)))).toBe("NotFound");
      expect(tag(yield* Effect.flip(cancelPendingSetup(id)))).toBe("AccessDenied");
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Access to an existing site", () => {
  // Port of access_test.exs uniform responses: only the access e-mail gets a link.
  it.effect("sends a site link only to the access e-mail", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      yield* verifiedBrowserSite("existing.example.com");
      const other = yield* requestSetup({
        url: "https://existing.example.com",
        email: "stranger@example.com",
        locale: "en",
        ip: "1",
      });
      expect(other.issuance).toBeNull();
      const owner = yield* requestSetup({
        url: "https://existing.example.com",
        email: "OWNER@example.com",
        locale: "nl",
        ip: "1",
      });
      // The link goes to the stored form of the address, in the locale of the site.
      expect([
        owner.issuance?.request.email,
        owner.issuance?.request.purpose,
        owner.issuance?.locale,
      ]).toEqual(["Owner@Example.com", "access", "en"]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("ends a session on revoke", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { verified } = yield* verifiedBrowserSite("logout.example.com");
      yield* revokeSession(verified.sessionToken);
      expect(tag(yield* Effect.flip(authorizeSession(verified.sessionToken)))).toBe("NotFound");
      yield* revokeSession("not a token");
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of access_email_test.exs: a change of the access e-mail needs a fresh sign-in, moves
  // the site to the new address and ends the old sessions.
  it.effect("changes the access e-mail after a fresh sign-in only", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { verified } = yield* verifiedBrowserSite("change.example.com");
      const id = yield* sessionId(verified.sessionToken);
      const request = yield* requestSensitiveLink({
        sessionId: id,
        siteId: verified.siteId,
        purpose: "change_email",
        email: "New@Example.com",
        locale: "en",
        ip: "1",
      });
      if (request.issuance === null) {
        return;
      }
      yield* deliverAccessEmail(request.issuance);
      const consumed = yield* consumeRequest({ token: yield* lastLink, locale: "en" });
      expect(consumed.destination).toEqual({ kind: "site", id: verified.siteId });
      expect(consumed.securityNotice).toEqual({ to: "Owner@Example.com", locale: "en" });
      const site = Option.getOrThrow(yield* (yield* Monitoring).getSite(verified.siteId));
      expect(site.access_email).toBe("New@Example.com");
      expect(tag(yield* Effect.flip(authorizeSession(verified.sessionToken)))).toBe("NotFound");
      const account = yield* authorizeSession(consumed.sessionToken);
      expect(
        account.capability === "workspace" ? Arr.map(account.sites, (row) => row.id) : [],
      ).toEqual([verified.siteId]);
      // Twenty minutes later the account session is not fresh.
      yield* TestClock.setTime(1_000_000 + 20 * 60_000);
      const stale = yield* Effect.flip(
        requestSensitiveLink({
          sessionId: yield* sessionId(consumed.sessionToken),
          siteId: verified.siteId,
          purpose: "change_email",
          email: "third@example.com",
          locale: "en",
          ip: "1",
        }),
      );
      expect(stale).toMatchObject({ reason: "reauthentication_required" });
    }).pipe(Effect.provide(flowLayer)),
  );

  // Port of accounts_test.exs: a fresh site session moves to the workspace of its access e-mail.
  it.effect("saves a site to the workspace of the access e-mail", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const { verified } = yield* verifiedBrowserSite("workspace.example.com");
      const saved = yield* saveSiteToWorkspace(yield* sessionId(verified.sessionToken));
      const account = yield* authorizeSession(saved.sessionToken);
      expect(account.capability).toBe("workspace");
      expect(tag(yield* Effect.flip(authorizeSession(verified.sessionToken)))).toBe("NotFound");
      const link = yield* processWorkspaceAccess({ email: "owner@example.com", locale: "en" });
      expect(link.issuance?.request.purpose).toBe("workspace");
      expect(
        (yield* processWorkspaceAccess({ email: "nobody@example.com", locale: "en" })).issuance,
      ).toBeNull();
    }).pipe(Effect.provide(flowLayer)),
  );
});
