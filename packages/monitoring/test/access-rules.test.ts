/**
 * The access rules of a browser session on a monitored site.
 * They cover sign-in, a change of the access e-mail and a conflict of two accounts.
 * They also cover a site with only an alert channel, and a new ownership proof.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { BatchConflict } from "@isagentready/db/Errors";
import { Monitoring } from "@isagentready/db/Monitoring";
import { MonitoringAccessFlows } from "@isagentready/db/MonitoringAccessFlows";
import {
  authorizeSession,
  authorizeSessionId,
  cancelPendingSetup,
  consumeRequest,
  deliverAccessEmail,
  type LinkRequestResult,
  processWorkspaceAccess,
  requestOwnedRecheck,
  requestSensitiveLink,
  requestSetup,
  revokeSession,
  saveSiteToWorkspace,
  selectProofMethod,
  selectSiteProofMethod,
  sessionActor,
} from "../src/Access.ts";
import type { SiteActor } from "../src/Actors.ts";
import { recheckOwnership } from "../src/OwnershipChecks.ts";
import { TOKEN_PREFIX } from "../src/Tokens.ts";
import { lastLink, sessionId, setupSession, tag, verifiedBrowserSite } from "./access-helpers.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

const START = 1_000_000;
const MINUTE = 60_000;

const notAuthorized = { reason: "not_authorized" };

/** Sends the link of a request and returns its token. */
const sendLink = (result: LinkRequestResult) =>
  Effect.gen(function* () {
    if (result.issuance === null) {
      return yield* Effect.die("no issuance");
    }
    expect(yield* deliverAccessEmail(result.issuance)).toBe("sent");
    return yield* lastLink;
  });

const setupInput = (domain: string, email: string) => ({
  url: `https://${domain}`,
  email,
  locale: "en",
  ip: "1",
});

/** A site session of a new verified site at `START`. */
const siteSession = (domain: string, email?: string) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(START);
    const { verified } = yield* verifiedBrowserSite(domain, email);
    return {
      siteId: verified.siteId,
      token: verified.sessionToken,
      id: yield* sessionId(verified.sessionToken),
    };
  });

/** An account session of a new verified site at `START`. */
const accountSession = (domain: string, email?: string) =>
  Effect.gen(function* () {
    const site = yield* siteSession(domain, email);
    const saved = yield* saveSiteToWorkspace(site.id);
    return {
      siteId: site.siteId,
      accountId: saved.accountId,
      token: saved.sessionToken,
      id: yield* sessionId(saved.sessionToken),
    };
  });

const siteRow = (siteId: string) =>
  Effect.gen(function* () {
    return Option.getOrThrow(yield* (yield* Monitoring).getSite(siteId));
  });

const eventKinds = (siteId: string) =>
  Effect.gen(function* () {
    return Arr.map(yield* (yield* Monitoring).events(siteId), (event) => event.kind);
  });

describe("New sign-in", () => {
  it.effect("replaces the site sessions after a link to the access e-mail", () =>
    Effect.gen(function* () {
      const site = yield* siteSession("reauth-site.example.com");
      yield* TestClock.adjust(20 * MINUTE);
      const request = yield* requestSensitiveLink({
        sessionId: site.id,
        siteId: site.siteId,
        purpose: "reauth",
        locale: "nl",
        ip: "1",
      });
      expect(request.issuance).toMatchObject({
        locale: "nl",
        request: {
          email: "Owner@Example.com",
          purpose: "reauth",
          monitored_site_id: site.siteId,
          account_id: null,
        },
      });
      const consumed = yield* consumeRequest({ token: yield* sendLink(request), locale: "en" });
      expect(consumed.destination).toEqual({ kind: "site", id: site.siteId });
      expect(consumed.securityNotice).toBeNull();
      expect((yield* authorizeSession(consumed.sessionToken)).capability).toBe("manage");
      expect(tag(yield* Effect.flip(authorizeSession(site.token)))).toBe("NotFound");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("replaces only the account session that asked for the link", () =>
    Effect.gen(function* () {
      const account = yield* accountSession("reauth-account.example.com");
      const signIn = yield* processWorkspaceAccess({ email: "owner@example.com", locale: "en" });
      const other = yield* consumeRequest({ token: yield* sendLink(signIn), locale: "en" });
      const request = yield* requestSensitiveLink({
        sessionId: account.id,
        siteId: account.siteId,
        purpose: "reauth",
        locale: "en",
        ip: "1",
      });
      expect(request.issuance?.request).toMatchObject({
        account_id: account.accountId,
        monitored_site_id: null,
        source_session_id: account.id,
        selected_site_id: account.siteId,
      });
      const consumed = yield* consumeRequest({ token: yield* sendLink(request), locale: "en" });
      expect(consumed.destination).toEqual({ kind: "site", id: account.siteId });
      expect(yield* authorizeSession(consumed.sessionToken)).toMatchObject({
        capability: "workspace",
        accountId: account.accountId,
      });
      expect(tag(yield* Effect.flip(authorizeSession(account.token)))).toBe("NotFound");
      // The session of another browser stays.
      expect(yield* authorizeSession(other.sessionToken)).toMatchObject({
        accountId: account.accountId,
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends no link for a session of another site or an unknown session", () =>
    Effect.gen(function* () {
      const own = yield* siteSession("reauth-own.example.com");
      const other = yield* siteSession("reauth-other.example.com", "other@example.com");
      const refused = (id: string) =>
        Effect.map(
          Effect.flip(
            requestSensitiveLink({
              sessionId: id,
              siteId: own.siteId,
              purpose: "reauth",
              locale: "en",
              ip: "1",
            }),
          ),
          tag,
        );
      expect(yield* refused(other.id)).toBe("NotFound");
      expect(yield* refused(uuidV4Unsafe())).toBe("NotFound");
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Change of the access e-mail", () => {
  const change = (site: { readonly id: string; readonly siteId: string }, email: string) =>
    requestSensitiveLink({
      sessionId: site.id,
      siteId: site.siteId,
      purpose: "change_email",
      email,
      locale: "en",
      ip: "1",
    });

  it.effect("accepts a site session for 15 minutes after its sign-in", () =>
    Effect.gen(function* () {
      const site = yield* siteSession("change-fresh.example.com");
      yield* TestClock.adjust(15 * MINUTE);
      expect((yield* change(site, "new@example.com")).issuance?.request.email).toBe(
        "new@example.com",
      );
      yield* TestClock.adjust(1);
      expect(yield* Effect.flip(change(site, "new@example.com"))).toMatchObject({
        reason: "reauthentication_required",
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("records a change event only for another address", () =>
    Effect.gen(function* () {
      const site = yield* siteSession("change-event.example.com");
      const consumed = yield* consumeRequest({
        token: yield* sendLink(yield* change(site, "OWNER@example.com")),
        locale: "en",
      });
      expect(yield* eventKinds(site.siteId)).not.toContain("access_email_changed");
      const next = { siteId: site.siteId, id: yield* sessionId(consumed.sessionToken) };
      yield* consumeRequest({
        token: yield* sendLink(yield* change(next, "new@example.com")),
        locale: "en",
      });
      expect(yield* eventKinds(site.siteId)).toContain("access_email_changed");
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Session access", () => {
  it.effect("reads the same access by the session id as by its token", () =>
    Effect.gen(function* () {
      const site = yield* siteSession("by-id.example.com");
      expect(yield* authorizeSessionId(site.id)).toEqual(yield* authorizeSession(site.token));
      for (const id of [uuidV4Unsafe(), "not-a-session", 7]) {
        expect(tag(yield* Effect.flip(authorizeSessionId(id)))).toBe("NotFound");
      }
      const unknown = `${TOKEN_PREFIX.session}${Str.repeat(43)("A")}`;
      expect(tag(yield* Effect.flip(authorizeSession(unknown)))).toBe("NotFound");
      // The end of an unknown session changes nothing.
      yield* revokeSession(unknown);
      expect((yield* authorizeSession(site.token)).capability).toBe("manage");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("asks for a new proof when the ownership of the site expired", () =>
    Effect.gen(function* () {
      const site = yield* siteSession("reverify.example.com");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${START} WHERE id = ${site.siteId}`;
      expect((yield* authorizeSession(site.token)).capability).toBe("reverify");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gives a setup session its setup until the setup expires", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const consumed = yield* setupSession("setup-access.example.com");
      expect(yield* authorizeSession(consumed.sessionToken)).toMatchObject({
        capability: "setup",
        pendingSetup: { id: consumed.destination.id },
      });
      yield* TestClock.adjust(DAY);
      expect(tag(yield* Effect.flip(authorizeSession(consumed.sessionToken)))).toBe("NotFound");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("cancels no setup for a site session or an unknown session", () =>
    Effect.gen(function* () {
      const site = yield* siteSession("cancel-site.example.com");
      expect(yield* Effect.flip(cancelPendingSetup(site.id))).toMatchObject(notAuthorized);
      expect(yield* Effect.flip(cancelPendingSetup(uuidV4Unsafe()))).toMatchObject(notAuthorized);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Site of a session", () => {
  it.effect("gives an actor for the site of the session only", () =>
    Effect.gen(function* () {
      const site = yield* siteSession("actor.example.com");
      const second = yield* siteSession("actor-second.example.com");
      const input = { sessionId: site.id, siteId: site.siteId };
      expect((yield* sessionActor(input)).site.id).toBe(site.siteId);
      expect(yield* requestOwnedRecheck(input)).toEqual({ siteId: site.siteId });
      // The same access e-mail holds both sites, but a site session acts on one.
      for (const refused of [
        { ...input, siteId: second.siteId },
        { ...input, siteId: uuidV4Unsafe() },
        { ...input, sessionId: uuidV4Unsafe() },
      ]) {
        expect(yield* Effect.flip(sessionActor(refused))).toMatchObject(notAuthorized);
        expect(yield* Effect.flip(requestOwnedRecheck(refused))).toMatchObject(notAuthorized);
      }
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses a session whose address is no longer the access e-mail", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const site = yield* siteSession("actor-address.example.com");
      const input = { sessionId: site.id, siteId: site.siteId };
      yield* sql`UPDATE monitored_sites SET access_email = 'new@example.com', access_email_key = 'new@example.com'
        WHERE id = ${site.siteId}`;
      expect(yield* Effect.flip(sessionActor(input))).toMatchObject(notAuthorized);
      yield* sql`UPDATE monitored_sites SET access_email = NULL, access_email_key = NULL,
        access_email_digest = NULL, access_email_digest_key_id = NULL WHERE id = ${site.siteId}`;
      expect(yield* Effect.flip(sessionActor(input))).toMatchObject(notAuthorized);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("needs the membership of the account, not only the same access e-mail", () =>
    Effect.gen(function* () {
      const account = yield* accountSession("member.example.com");
      const other = yield* siteSession("not-member.example.com");
      expect(
        yield* Effect.flip(sessionActor({ sessionId: account.id, siteId: other.siteId })),
      ).toMatchObject(notAuthorized);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Site without an access e-mail", () => {
  /** A verified site of an API token with one e-mail channel, at day 10. */
  const channelSite = (domain: string, status: "verified" | "pending") =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* verifiedSite(domain);
      yield* TestClock.setTime(10 * DAY);
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
          status, secret_version, access_managed, verified_at, inserted_at, updated_at)
        VALUES (${uuidV4Unsafe()}, ${site.id}, ${uuidV4Unsafe()}, 'email', 'Ops@example.com', 'ops@example.com',
          ${status}, 1, 0, ${status === "verified" ? 1 : null}, 1, 1)`;
      return site.id;
    });

  it.effect("makes the address of a verified e-mail channel the access e-mail", () =>
    Effect.gen(function* () {
      const domain = "legacy-channel.example.com";
      const siteId = yield* channelSite(domain, "verified");
      expect((yield* requestSetup(setupInput(domain, "stranger@example.com"))).issuance).toBeNull();
      const token = yield* sendLink(yield* requestSetup(setupInput(domain, "ops@example.com")));
      const consumed = yield* consumeRequest({ token, locale: "en" });
      expect(consumed.destination).toEqual({ kind: "site", id: siteId });
      expect((yield* siteRow(siteId)).access_email_key).toBe("ops@example.com");
      expect(yield* eventKinds(siteId)).toContain("access_email_changed");
      expect((yield* authorizeSession(consumed.sessionToken)).capability).toBe("manage");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends no link to a pending channel, and refuses a link of a removed channel", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* channelSite("legacy-pending.example.com", "pending");
      expect(
        (yield* requestSetup(setupInput("legacy-pending.example.com", "ops@example.com"))).issuance,
      ).toBeNull();
      const domain = "legacy-removed.example.com";
      const siteId = yield* channelSite(domain, "verified");
      const token = yield* sendLink(yield* requestSetup(setupInput(domain, "ops@example.com")));
      yield* sql`DELETE FROM monitoring_channels WHERE monitored_site_id = ${siteId}`;
      expect(yield* Effect.flip(consumeRequest({ token, locale: "en" }))).toMatchObject({
        reason: "invalid_or_expired",
      });
      expect((yield* siteRow(siteId)).access_email).toBeNull();
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Conflict of two accounts", () => {
  /** A site of `owner@example.com` that the account of another address holds. */
  const conflictedSite = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const owner = yield* accountSession("conflict-own.example.com");
    const foreign = yield* accountSession("conflict-other.example.com", "other@example.com");
    const site = yield* siteSession("conflict.example.com");
    yield* sql`INSERT INTO monitoring_memberships (id, account_id, monitored_site_id, role, inserted_at, updated_at)
      VALUES (${uuidV4Unsafe()}, ${foreign.accountId}, ${site.siteId}, 'owner', 1, 1)`;
    return { owner, site, conflict: `${owner.accountId}:${site.siteId}` };
  });

  it.effect("gives no actor to an account with the access e-mail but without the site", () =>
    Effect.gen(function* () {
      const { owner, site } = yield* conflictedSite;
      expect(
        yield* Effect.flip(sessionActor({ sessionId: owner.id, siteId: site.siteId })),
      ).toMatchObject(notAuthorized);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("reports no conflict when the write fails for the account of the site", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const flows = yield* MonitoringAccessFlows;
      const { accountId } = yield* accountSession("no-conflict-own.example.com");
      const site = yield* siteSession("no-conflict.example.com");
      yield* sql`INSERT INTO monitoring_memberships (id, account_id, monitored_site_id, role, inserted_at, updated_at)
        VALUES (${uuidV4Unsafe()}, ${accountId}, ${site.siteId}, 'owner', 1, 1)`;
      const token = yield* sendLink(
        yield* requestSetup(setupInput("no-conflict.example.com", "owner@example.com")),
      );
      const writes = yield* Ref.make<ReadonlyArray<string>>([]);
      const refuse = (operation: string) => () =>
        Effect.andThen(
          Ref.update(writes, (list) => [...list, operation]),
          Effect.fail(new BatchConflict({ operation })),
        );
      const failing = {
        ...flows,
        consume: refuse("consume"),
        saveSiteToWorkspace: refuse("save"),
      };
      yield* Effect.gen(function* () {
        expect(yield* Effect.flip(consumeRequest({ token, locale: "en" }))).toMatchObject({
          reason: "invalid_or_expired",
        });
        expect(yield* Effect.flip(saveSiteToWorkspace(site.id))).toMatchObject(notAuthorized);
      }).pipe(Effect.provideService(MonitoringAccessFlows, failing));
      expect(yield* Ref.get(writes)).toEqual(["consume", "save"]);
      expect(yield* Ref.get((yield* Harness).conflicts)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses and reports a workspace save", () =>
    Effect.gen(function* () {
      const { site, conflict } = yield* conflictedSite;
      expect(yield* Effect.flip(saveSiteToWorkspace(site.id))).toMatchObject(notAuthorized);
      expect(yield* Ref.get((yield* Harness).conflicts)).toEqual([conflict]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses and reports a site link", () =>
    Effect.gen(function* () {
      const { conflict } = yield* conflictedSite;
      const token = yield* sendLink(
        yield* requestSetup(setupInput("conflict.example.com", "owner@example.com")),
      );
      expect(yield* Effect.flip(consumeRequest({ token, locale: "en" }))).toMatchObject({
        reason: "invalid_or_expired",
      });
      expect(yield* Ref.get((yield* Harness).conflicts)).toEqual([conflict]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Link request input", () => {
  it.effect("refuses a URL that is not text or is over 2048 characters", () =>
    Effect.gen(function* () {
      const input = setupInput("input-url.example.com", "owner@example.com");
      const long = (length: number) => Str.padEnd(length, "a")("https://input-url.example.com/");
      for (const url of [7, null, long(2049)]) {
        expect(yield* Effect.flip(requestSetup({ ...input, url }))).toMatchObject({
          field: "url",
          code: "invalid_url",
        });
      }
      const accepted = yield* requestSetup({ ...input, url: long(2048), locale: "nl" });
      expect(accepted.issuance?.locale).toBe("nl");
      expect((yield* requestSetup({ ...input, locale: "de" })).issuance?.locale).toBe("en");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("reports a failed delivery for a link that a later link replaced", () =>
    Effect.gen(function* () {
      yield* siteSession("replaced.example.com");
      const input = setupInput("replaced.example.com", "owner@example.com");
      const first = yield* requestSetup(input);
      yield* requestSetup(input);
      if (first.issuance === null) {
        return yield* Effect.die("no issuance");
      }
      expect(yield* deliverAccessEmail(first.issuance)).toBe("failed");
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Proof method of a setup", () => {
  it.effect("names only the location of the selected method", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const consumed = yield* setupSession("location.example.com");
      const id = yield* sessionId(consumed.sessionToken);
      const file = yield* selectProofMethod({ sessionId: id, method: "file" });
      expect(file.instructions).toMatchObject({
        method: "file",
        proofUrl: expect.stringContaining("https://location.example.com/"),
        recordName: null,
        expiresAt: START + DAY,
      });
      const dns = yield* selectProofMethod({ sessionId: id, method: "dns" });
      expect(dns.instructions).toMatchObject({ method: "dns", proofUrl: null });
      expect(dns.setup.proof_version).toBe(file.setup.proof_version + 1);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses the DNS method for a domain that is too long for the record name", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      // "_isagentready." and 240 characters pass the limit of 253.
      const labels = Arr.map(["a", "b", "c"], Str.repeat(63));
      const domain = Arr.join([...labels, Str.repeat(48)("d")], ".");
      const consumed = yield* setupSession(domain);
      const id = yield* sessionId(consumed.sessionToken);
      expect(yield* Effect.flip(selectProofMethod({ sessionId: id, method: "dns" }))).toMatchObject(
        notAuthorized,
      );
      const file = yield* selectProofMethod({ sessionId: id, method: "file" });
      expect(file.setup.proof_method).toBe("file");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("names an expired setup apart from a session that may not select", () =>
    Effect.gen(function* () {
      const site = yield* siteSession("reasons-site.example.com");
      const consumed = yield* setupSession("reasons.example.com");
      const id = yield* sessionId(consumed.sessionToken);
      const refused = (session: string) =>
        Effect.flip(selectProofMethod({ sessionId: session, method: "file" }));
      expect(yield* refused(site.id)).toMatchObject(notAuthorized);
      expect(yield* refused(uuidV4Unsafe())).toMatchObject(notAuthorized);
      const cancelled = yield* setupSession("reasons-cancelled.example.com");
      const cancelledId = yield* sessionId(cancelled.sessionToken);
      yield* cancelPendingSetup(cancelledId);
      expect(yield* refused(cancelledId)).toMatchObject(notAuthorized);
      yield* TestClock.adjust(DAY);
      expect(yield* refused(id)).toMatchObject({ reason: "expired" });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("shows no challenge again for a setup that ended or has another purpose", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.setTime(START);
      const consumed = yield* setupSession("ended-setup.example.com");
      const id = yield* sessionId(consumed.sessionToken);
      const select = selectProofMethod({ sessionId: id, method: "file" });
      yield* select;
      const [setup] = yield* sql<{ expires_at: number }>`SELECT expires_at
        FROM monitoring_pending_setups`;
      const expiresAt = setup?.expires_at ?? 0;
      const reason = (fields: {
        readonly cancelled?: number;
        readonly consumed?: number;
        readonly expires?: number;
        readonly purpose?: string;
      }) =>
        Effect.gen(function* () {
          yield* sql`UPDATE monitoring_pending_setups SET cancelled_at = ${fields.cancelled ?? null},
            consumed_at = ${fields.consumed ?? null}, expires_at = ${fields.expires ?? expiresAt},
            purpose = ${fields.purpose ?? "setup"}`;
          return yield* Effect.match(select, {
            onFailure: (error) => ("reason" in error ? error.reason : tag(error)),
            onSuccess: () => "selected",
          });
        });
      expect(yield* reason({ cancelled: START })).toBe("expired");
      expect(yield* reason({ consumed: START })).toBe("expired");
      expect(yield* reason({ expires: START })).toBe("expired");
      expect(yield* reason({ expires: START - 1 })).toBe("expired");
      expect(yield* reason({ purpose: "access" })).toBe("not_authorized");
      expect(yield* reason({ purpose: "recovery" })).toBe("selected");
      expect(yield* reason({})).toBe("selected");
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("New ownership proof of a site", () => {
  /** A site whose ownership expires at day 100, and its management actor, at day 100. */
  const expiredSite = (domain: string) =>
    Effect.gen(function* () {
      const { site } = yield* verifiedSite(domain);
      yield* TestClock.setTime(100 * DAY);
      const actor: SiteActor = {
        kind: "management_token",
        siteId: site.id,
        tokenDigest: site.management_token_digest,
      };
      return { site, actor, siteId: site.id };
    });

  it.effect("starts a new challenge that proves the ownership again", () =>
    Effect.gen(function* () {
      const { site, actor, siteId } = yield* expiredSite("proof-again.example.com");
      const selected = yield* selectSiteProofMethod({ actor, siteId, method: "file" });
      expect(selected.site.ownership_token_version).toBe(site.ownership_token_version + 1);
      expect(selected.instructions).toMatchObject({
        method: "file",
        challenge: selected.site.ownership_challenge,
        recordName: null,
        expiresAt: 101 * DAY,
      });
      expect(selected.instructions.challenge).not.toBe(site.ownership_challenge);
      yield* Ref.set(
        (yield* Harness).replies,
        new Map([
          [
            selected.instructions.proofUrl ?? "",
            [{ status: 200, body: selected.instructions.challenge }],
          ],
        ]),
      );
      expect(yield* recheckOwnership(siteId)).toMatchObject({ outcome: { kind: "verified" } });
      // A current ownership needs no new proof.
      expect(
        yield* Effect.flip(selectSiteProofMethod({ actor, siteId, method: "dns" })),
      ).toMatchObject(notAuthorized);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps an unexpired challenge of the same method and replaces another one", () =>
    Effect.gen(function* () {
      const { actor, siteId } = yield* expiredSite("proof-keep.example.com");
      const select = (method: string) => selectSiteProofMethod({ actor, siteId, method });
      const first = yield* select("file");
      yield* TestClock.adjust(DAY - 1);
      expect((yield* select("file")).instructions).toEqual(first.instructions);
      yield* TestClock.adjust(1);
      const second = yield* select("file");
      expect(second.instructions.challenge).not.toBe(first.instructions.challenge);
      const dns = yield* select("dns");
      expect(dns.instructions).toMatchObject({
        method: "dns",
        proofUrl: null,
        recordName: "_isagentready.proof-keep.example.com",
      });
      expect(dns.instructions.challenge).not.toBe(second.instructions.challenge);
      // A challenge that ended some time ago is not shown again.
      yield* TestClock.adjust(2 * DAY);
      const last = yield* select("dns");
      expect(last.instructions.challenge).not.toBe(dns.instructions.challenge);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("offers only the file for a domain that is too long for the record name", () =>
    Effect.gen(function* () {
      const labels = Arr.map(["a", "b", "c"], Str.repeat(63));
      const { actor, siteId } = yield* expiredSite(Arr.join([...labels, Str.repeat(48)("d")], "."));
      expect(
        yield* Effect.flip(selectSiteProofMethod({ actor, siteId, method: "dns" })),
      ).toMatchObject(notAuthorized);
      const file = yield* selectSiteProofMethod({ actor, siteId, method: "file" });
      expect(file.instructions.method).toBe("file");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses another method, another site and a replaced token", () =>
    Effect.gen(function* () {
      const { site, actor, siteId } = yield* expiredSite("proof-refused.example.com");
      const refused = (input: Partial<Parameters<typeof selectSiteProofMethod>[0]>) =>
        Effect.flip(selectSiteProofMethod({ actor, siteId, method: "file", ...input }));
      expect(yield* refused({ method: "http" })).toMatchObject(notAuthorized);
      expect(yield* refused({ siteId: uuidV4Unsafe() })).toMatchObject(notAuthorized);
      const unknown = uuidV4Unsafe();
      expect(
        yield* refused({ siteId: unknown, actor: { ...actor, siteId: unknown } }),
      ).toMatchObject(notAuthorized);
      expect(
        yield* refused({ actor: { ...actor, tokenDigest: new Uint8Array(32) } }),
      ).toMatchObject(notAuthorized);
      expect((yield* siteRow(siteId)).ownership_token_version).toBe(site.ownership_token_version);
    }).pipe(Effect.provide(flowLayer)),
  );
});
