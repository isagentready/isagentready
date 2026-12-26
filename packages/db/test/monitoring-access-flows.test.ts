import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { Monitoring } from "../src/Monitoring.ts";
import { MonitoringAccess } from "../src/MonitoringAccess.ts";
import { MonitoringAccessFlows, type NewSession } from "../src/MonitoringAccessFlows.ts";
import { Scanning } from "../src/Scanning.ts";
import { address, monitoredSite, website } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";

const layer = withDatabase(
  Layer.mergeAll(
    MonitoringAccessFlows.layer.pipe(Layer.provideMerge(MonitoringAccess.layer)),
    Scanning.layer,
    Monitoring.layer,
  ),
);
const digest = (byte: number) => new Uint8Array(32).fill(byte);
/** A digest with the key identifier of the test key ring. */
const keyed = (byte: number) => ({ keyId: "k1", digest: digest(byte) });
const CONFLICT = "@isagentready/db/BatchConflict";

const services = Effect.gen(function* () {
  const access = yield* MonitoringAccess;
  const flows = yield* MonitoringAccessFlows;
  const sql = yield* SqlClient.SqlClient;
  const newSession = (byte: number): Effect.Effect<NewSession> =>
    Effect.map(access.newId, (id) => ({
      id,
      tokenDigest: digest(byte),
      idleExpiresAt: 900_000,
      expiresAt: 900_000,
    }));
  /** An activated request of a site, as the e-mail step leaves it. */
  const siteRequest = (
    siteId: string,
    purpose: "access" | "recovery" | "reauth" | "change_email",
    email: string,
    token: number,
  ) =>
    Effect.gen(function* () {
      const request = yield* access.issueSubjectRequest({
        subject: { kind: "site", id: siteId },
        purpose,
        email,
        emailDigest: keyed(token),
        tokenDigest: digest(token),
        expiresAt: 800_000,
      });
      yield* access.activateRequest(request.id);
      return request.id;
    });
  const siteWithEmail = (domain: string, email: string | null, emailByte: number) =>
    Effect.gen(function* () {
      const web = yield* website(domain);
      const siteId = yield* monitoredSite(web.id);
      yield* sql`UPDATE monitored_sites SET access_email = ${email}, access_email_key = ${email},
        access_email_digest = ${email === null ? null : digest(emailByte)},
        access_email_digest_key_id = ${email === null ? null : "k1"} WHERE id = ${siteId}`;
      return { web, siteId };
    });
  const siteSession = (siteId: string, byte: number) =>
    Effect.gen(function* () {
      const id = yield* access.newId;
      yield* access.transact("test.session", [
        access.statements.insertSession(
          id,
          {
            subject: { kind: "site", id: siteId },
            emailDigest: keyed(1),
            tokenDigest: digest(byte),
            idleExpiresAt: 900_000,
            expiresAt: 900_000,
          },
          0,
        ),
      ]);
      return id;
    });
  const account = (email: string, byte: number, siteId: string | null) =>
    Effect.gen(function* () {
      const id = yield* access.newId;
      const membership = yield* access.newId;
      yield* access.transact("test.account", [
        access.statements.upsertAccount(id, address(email), keyed(byte), 0),
        ...(siteId === null
          ? []
          : access.statements.linkSite(membership, siteId, keyed(byte), true, 0)),
      ]);
      return id;
    });
  const one = (rows: ReadonlyArray<Readonly<Record<string, unknown>>>) => rows[0] ?? {};
  return { access, flows, sql, newSession, siteRequest, siteWithEmail, siteSession, account, one };
});

describe("MonitoringAccessFlows channel merge", () => {
  // Port of `merge_access_managed_channel/3`: match, retarget, or insert.
  it.effect("makes the channel of the address the one access-managed channel", () =>
    Effect.gen(function* () {
      const { access, flows, sql } = yield* services;
      const channel = (siteId: string, id: string, target: string, managed: number) =>
        sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key, status,
          secret_version, access_managed, inserted_at, updated_at)
          VALUES (${id}, ${siteId}, ${id}, 'email', ${target}, ${target}, 'verified', 1, ${managed}, 0, 0)`;
      const merge = (siteId: string, channelId: string) =>
        access.transact(
          "test.merge",
          flows.statements.mergeAccessManagedChannel(
            siteId,
            address("owner@example.com"),
            { id: channelId, requestId: channelId },
            5,
          ),
        );
      const state = (siteId: string) =>
        sql`SELECT id, target, status, access_managed FROM monitoring_channels
          WHERE monitored_site_id = ${siteId} ORDER BY id`;

      const matched = yield* monitoredSite((yield* website("a.example")).id);
      yield* channel(matched, "c-1", "owner@example.com", 0);
      yield* channel(matched, "c-2", "old@example.com", 1);
      yield* merge(matched, "c-new-1");
      expect(yield* state(matched)).toEqual([
        { id: "c-1", target: "owner@example.com", status: "verified", access_managed: 1 },
        { id: "c-2", target: "old@example.com", status: "disabled", access_managed: 0 },
      ]);

      const managedOnly = yield* monitoredSite((yield* website("b.example")).id);
      yield* channel(managedOnly, "c-3", "old@example.com", 1);
      yield* merge(managedOnly, "c-new-2");
      expect(yield* state(managedOnly)).toEqual([
        { id: "c-3", target: "owner@example.com", status: "verified", access_managed: 1 },
      ]);

      const none = yield* monitoredSite((yield* website("c.example")).id);
      yield* merge(none, "c-new-3");
      expect(yield* state(none)).toEqual([
        { id: "c-new-3", target: "owner@example.com", status: "verified", access_managed: 1 },
      ]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("MonitoringAccessFlows consume", () => {
  it.effect("confirms a pending setup once and creates its session", () =>
    Effect.gen(function* () {
      const { access, flows, sql, newSession, one } = yield* services;
      const web = yield* website("a.example");
      const { request, setup } = yield* access.issueSetupRequest({
        websiteId: web.id,
        email: "owner@example.com",
        emailDigest: keyed(1),
        locale: "en",
        purpose: "setup",
        setupExpiresAt: 100_000,
        tokenDigest: digest(10),
        requestExpiresAt: 50_000,
      });
      yield* access.activateRequest(request.id);
      const consume = (byte: number) =>
        Effect.flatMap(newSession(byte), (session) =>
          flows.consume({
            requestId: request.id,
            email: "owner@example.com",
            emailDigest: keyed(1),
            digests: [keyed(1)],
            session,
            clause: { kind: "pending_setup", setup },
          }),
        );
      yield* consume(30);
      expect(
        one(yield* sql`SELECT state FROM monitoring_pending_setups WHERE id = ${setup.id}`),
      ).toEqual({ state: "email_confirmed" });
      expect(
        one(
          yield* sql`SELECT count(*) AS n FROM monitoring_browser_sessions
          WHERE pending_setup_id = ${setup.id}`,
        ),
      ).toEqual({ n: 1 });
      expect((yield* Effect.flip(consume(31)))._tag).toBe(CONFLICT);
    }).pipe(Effect.provide(layer)),
  );

  // The use of a link must not take the visitor back to the step before the proof.
  it.effect("keeps a setup at the proof step when the visitor uses the link", () =>
    Effect.gen(function* () {
      const { access, flows, sql, newSession, one } = yield* services;
      const web = yield* website("a.example");
      const issued = yield* access.issueSetupRequest({
        websiteId: web.id,
        email: "owner@example.com",
        emailDigest: keyed(1),
        locale: "en",
        purpose: "setup",
        setupExpiresAt: 100_000,
        tokenDigest: digest(10),
        requestExpiresAt: 50_000,
      });
      yield* access.activateRequest(issued.request.id);
      yield* sql`UPDATE monitoring_pending_setups SET state = 'proof_pending', proof_method = 'file',
        challenge_expires_at = 90_000 WHERE id = ${issued.setup.id}`;
      const setup = Option.getOrThrow(yield* access.pendingSetup(issued.setup.id));
      yield* flows.consume({
        requestId: issued.request.id,
        email: "owner@example.com",
        emailDigest: keyed(1),
        digests: [keyed(1)],
        session: yield* newSession(30),
        clause: { kind: "pending_setup", setup },
      });
      expect(
        one(yield* sql`SELECT state FROM monitoring_pending_setups WHERE id = ${setup.id}`),
      ).toEqual({ state: "proof_pending" });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("moves the access digest of a site to the newest key on a sign-in", () =>
    Effect.gen(function* () {
      const { flows, sql, newSession, siteRequest, siteWithEmail, one } = yield* services;
      const { siteId } = yield* siteWithEmail("a.example", "owner@example.com", 1);
      const newest = { keyId: "k2", digest: digest(2) };
      yield* flows.consume({
        requestId: yield* siteRequest(siteId, "access", "owner@example.com", 1),
        email: "owner@example.com",
        emailDigest: newest,
        digests: [newest, keyed(1)],
        session: yield* newSession(30),
        clause: { kind: "site_access", siteId, legacy: null, account: null },
      });
      expect(
        one(
          yield* sql`SELECT access_email_digest_key_id AS key_id, hex(access_email_digest) AS digest
            FROM monitored_sites WHERE id = ${siteId}`,
        ),
      ).toEqual({ key_id: "k2", digest: Str.repeat(32)("02") });
    }).pipe(Effect.provide(layer)),
  );

  // Port of the `:change_email` clause: the new address gets the site, the
  // access-managed channel and an account session. The old sessions end.
  it.effect("moves a site to the account of a new access e-mail", () =>
    Effect.gen(function* () {
      const { flows, sql, newSession, siteRequest, siteWithEmail, siteSession, account, one } =
        yield* services;
      const { siteId } = yield* siteWithEmail("a.example", "old@example.com", 1);
      const oldAccount = yield* account("old@example.com", 1, siteId);
      const oldSession = yield* siteSession(siteId, 40);
      const requestId = yield* siteRequest(siteId, "change_email", "new@example.com", 2);
      const site = one(yield* sql`SELECT id, updated_at FROM monitored_sites WHERE id = ${siteId}`);
      const session = yield* newSession(41);
      yield* flows.consume({
        requestId,
        email: "new@example.com",
        emailDigest: keyed(2),
        digests: [keyed(2)],
        session,
        clause: {
          kind: "change_email",
          site: { id: siteId, updated_at: Number(site["updated_at"]) },
          accountId: "account-new",
          membershipId: "membership-new",
          channel: { id: "channel-new", requestId: "channel-request" },
          proof: { method: "file", challenge: "challenge" },
          managementDigest: digest(99),
          event: {
            kind: "access_email_changed",
            eventKey: "access-email:test",
            data: { masked_recipient: "n***@example.com" },
          },
        },
      });
      expect(
        one(
          yield* sql`SELECT access_email, hex(management_token_digest) AS digest
            FROM monitored_sites WHERE id = ${siteId}`,
        ),
      ).toEqual({ access_email: "new@example.com", digest: Str.repeat(32)("63") });
      expect(
        one(
          yield* sql`SELECT account_id FROM monitoring_memberships WHERE monitored_site_id = ${siteId}`,
        ),
      ).toEqual({ account_id: "account-new" });
      expect(oldAccount).not.toBe("account-new");
      expect(
        one(
          yield* sql`SELECT revoked_at FROM monitoring_browser_sessions WHERE id = ${oldSession}`,
        ),
      ).toEqual({ revoked_at: 0 });
      expect(
        one(
          yield* sql`SELECT account_id, monitored_site_id FROM monitoring_browser_sessions
          WHERE id = ${session.id}`,
        ),
      ).toEqual({ account_id: "account-new", monitored_site_id: null });
      expect(
        one(
          yield* sql`SELECT target, access_managed FROM monitoring_channels WHERE id = 'channel-new'`,
        ),
      ).toEqual({ target: "new@example.com", access_managed: 1 });
      expect(
        one(
          yield* sql`SELECT count(*) AS n FROM monitoring_events WHERE monitored_site_id = ${siteId}
          AND kind = 'access_email_changed'`,
        ),
      ).toEqual({ n: 1 });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("sets the access e-mail from a legacy channel, and refuses a foreign owner", () =>
    Effect.gen(function* () {
      const { flows, sql, newSession, siteRequest, siteWithEmail, account, one } = yield* services;
      const legacy = yield* siteWithEmail("a.example", null, 0);
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
        status, secret_version, access_managed, inserted_at, updated_at)
        VALUES ('c-1', ${legacy.siteId}, 'r-1', 'email', 'owner@example.com', 'owner@example.com', 'verified', 1, 0, 0, 0)`;
      const legacyRequest = yield* siteRequest(legacy.siteId, "access", "owner@example.com", 1);
      const session = yield* newSession(30);
      yield* flows.consume({
        requestId: legacyRequest,
        email: "owner@example.com",
        emailDigest: keyed(1),
        digests: [keyed(1)],
        session,
        clause: {
          kind: "site_access",
          siteId: legacy.siteId,
          legacy: {
            event: { kind: "access_email_changed", eventKey: "access-email:legacy", data: {} },
          },
          account: null,
        },
      });
      expect(
        one(yield* sql`SELECT access_email FROM monitored_sites WHERE id = ${legacy.siteId}`),
      ).toEqual({ access_email: "owner@example.com" });
      expect(
        one(
          yield* sql`SELECT monitored_site_id FROM monitoring_browser_sessions WHERE id = ${session.id}`,
        ),
      ).toEqual({ monitored_site_id: legacy.siteId });

      // The matching account exists, but another account owns the site.
      const owned = yield* siteWithEmail("b.example", "owner@example.com", 1);
      yield* account("other@example.com", 9, owned.siteId);
      const matching = yield* account("owner@example.com", 1, null);
      const ownedRequest = yield* siteRequest(owned.siteId, "access", "owner@example.com", 3);
      const conflict = yield* Effect.flip(
        Effect.flatMap(newSession(31), (next) =>
          flows.consume({
            requestId: ownedRequest,
            email: "owner@example.com",
            emailDigest: keyed(1),
            digests: [keyed(1)],
            session: next,
            clause: {
              kind: "site_access",
              siteId: owned.siteId,
              legacy: null,
              account: { id: matching, membershipId: "membership-x" },
            },
          }),
        ),
      );
      expect(conflict._tag).toBe(CONFLICT);
      expect(
        one(
          yield* sql`SELECT consumed_at FROM monitoring_access_requests WHERE id = ${ownedRequest}`,
        ),
      ).toEqual({ consumed_at: null });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("ends the sessions of a site on a site reauthentication", () =>
    Effect.gen(function* () {
      const { flows, sql, newSession, siteRequest, siteWithEmail, siteSession, one } =
        yield* services;
      const { siteId } = yield* siteWithEmail("a.example", "owner@example.com", 1);
      const old = yield* siteSession(siteId, 40);
      const requestId = yield* siteRequest(siteId, "reauth", "owner@example.com", 1);
      const session = yield* newSession(41);
      const consume = (
        digests: ReadonlyArray<{ readonly keyId: string; readonly digest: Uint8Array }>,
      ) =>
        flows.consume({
          requestId,
          email: "owner@example.com",
          emailDigest: keyed(1),
          digests,
          session,
          clause: { kind: "site_reauth", siteId },
        });
      // A digest that the site does not have fails the batch.
      expect((yield* Effect.flip(consume([keyed(7)])))._tag).toBe(CONFLICT);
      yield* consume([keyed(1)]);
      expect(
        one(yield* sql`SELECT revoked_at FROM monitoring_browser_sessions WHERE id = ${old}`),
      ).toEqual({ revoked_at: 0 });
      expect(
        one(
          yield* sql`SELECT revoked_at FROM monitoring_browser_sessions WHERE id = ${session.id}`,
        ),
      ).toEqual({ revoked_at: null });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("moves an account reauthentication to a new account session", () =>
    Effect.gen(function* () {
      const { access, flows, sql, newSession, siteWithEmail, account, one } = yield* services;
      const { siteId } = yield* siteWithEmail("a.example", "owner@example.com", 1);
      const accountId = yield* account("owner@example.com", 1, siteId);
      const source = yield* access.newId;
      yield* access.transact("test.session", [
        access.statements.insertSession(
          source,
          {
            subject: { kind: "account", id: accountId },
            emailDigest: keyed(1),
            tokenDigest: digest(40),
            idleExpiresAt: 900_000,
            expiresAt: 900_000,
          },
          0,
        ),
      ]);
      const request = yield* access.issueSubjectRequest({
        subject: { kind: "account", id: accountId },
        purpose: "reauth",
        email: "owner@example.com",
        emailDigest: keyed(1),
        tokenDigest: digest(20),
        expiresAt: 800_000,
        sourceSessionId: source,
        selectedSiteId: siteId,
      });
      yield* access.activateRequest(request.id);
      const session = yield* newSession(41);
      yield* flows.consume({
        requestId: request.id,
        email: "owner@example.com",
        emailDigest: keyed(2),
        digests: [keyed(1)],
        session,
        clause: { kind: "account_reauth", accountId, siteId, sourceSessionId: source },
      });
      expect(
        one(yield* sql`SELECT revoked_at FROM monitoring_browser_sessions WHERE id = ${source}`),
      ).toEqual({ revoked_at: 0 });
      expect(
        one(
          yield* sql`SELECT account_id FROM monitoring_browser_sessions WHERE id = ${session.id}`,
        ),
      ).toEqual({ account_id: accountId });
      // The account digest moved to the write key.
      expect(
        one(
          yield* sql`SELECT hex(email_digest) AS d FROM monitoring_accounts WHERE id = ${accountId}`,
        ),
      ).toEqual({ d: Str.repeat("02", 32) });
    }).pipe(Effect.provide(layer)),
  );
});

describe("MonitoringAccessFlows workspace and verification", () => {
  it.effect("saves a site to the workspace of its access e-mail once", () =>
    Effect.gen(function* () {
      const { flows, sql, newSession, siteWithEmail, siteSession, account, one } = yield* services;
      const { siteId } = yield* siteWithEmail("a.example", "owner@example.com", 1);
      const sessionId = yield* siteSession(siteId, 40);
      const save = (byte: number) =>
        Effect.flatMap(newSession(byte), (session) =>
          flows.saveSiteToWorkspace({
            sessionId,
            freshSince: 0,
            authority: { siteId, accessEmail: "owner@example.com", digests: [keyed(1)] },
            email: "owner@example.com",
            emailDigest: keyed(1),
            accountId: "account-1",
            membershipId: "membership-1",
            session,
          }),
        );
      yield* save(41);
      expect(
        one(
          yield* sql`SELECT account_id FROM monitoring_memberships WHERE monitored_site_id = ${siteId}`,
        ),
      ).toEqual({ account_id: "account-1" });
      // The site session ended with the save.
      expect((yield* Effect.flip(save(42)))._tag).toBe(CONFLICT);

      // Another account owns the second site.
      const other = yield* siteWithEmail("b.example", "owner@example.com", 1);
      yield* account("other@example.com", 9, other.siteId);
      const otherSession = yield* siteSession(other.siteId, 43);
      const refused = yield* Effect.flip(
        Effect.flatMap(newSession(44), (session) =>
          flows.saveSiteToWorkspace({
            sessionId: otherSession,
            freshSince: 0,
            authority: {
              siteId: other.siteId,
              accessEmail: "owner@example.com",
              digests: [keyed(1)],
            },
            email: "owner@example.com",
            emailDigest: keyed(1),
            accountId: "account-2",
            membershipId: "membership-2",
            session,
          }),
        ),
      );
      expect(refused._tag).toBe(CONFLICT);
      expect(
        one(
          yield* sql`SELECT revoked_at FROM monitoring_browser_sessions WHERE id = ${otherSession}`,
        ),
      ).toEqual({ revoked_at: null });
    }).pipe(Effect.provide(layer)),
  );

  const proofPending = (purpose: "setup" | "recovery") =>
    Effect.gen(function* () {
      const { access, sql } = yield* services;
      const web = yield* website("a.example");
      const { setup } = yield* access.issueSetupRequest({
        websiteId: web.id,
        email: "owner@example.com",
        emailDigest: keyed(1),
        locale: "en",
        purpose,
        setupExpiresAt: 100_000,
        tokenDigest: digest(10),
        requestExpiresAt: 50_000,
      });
      yield* sql`UPDATE monitoring_pending_setups SET state = 'proof_pending', proof_method = 'file',
      challenge_expires_at = 90_000 WHERE id = ${setup.id}`;
      const sessionId = yield* access.newId;
      yield* access.transact("test.session", [
        access.statements.insertSession(
          sessionId,
          {
            subject: { kind: "pending_setup", id: setup.id },
            emailDigest: keyed(1),
            tokenDigest: digest(30),
            idleExpiresAt: 900_000,
            expiresAt: 900_000,
          },
          0,
        ),
      ]);
      return {
        web,
        sessionId,
        setup: Option.getOrThrow(yield* access.pendingSetup(setup.id)),
      };
    });

  it.effect("activates a new site after a passed proof, once", () =>
    Effect.gen(function* () {
      const { flows, sql, newSession, one } = yield* services;
      const { web, sessionId, setup } = yield* proofPending("recovery");
      const finalize = (byte: number) =>
        Effect.flatMap(newSession(byte), (session) =>
          flows.finalizePendingVerification({
            sessionId,
            setup,
            website: { id: web.id, url: web.url, domain: web.domain },
            site: { kind: "new", id: "site-new" },
            challenge: "challenge",
            managementDigest: digest(50),
            emailDigest: keyed(1),
            channel: { id: "channel-new", requestId: "channel-request" },
            accessEmailEvent: null,
            session,
          }),
        );
      yield* finalize(41);
      expect(
        one(
          yield* sql`SELECT status, ownership_token_version, access_email FROM monitored_sites
          WHERE id = 'site-new'`,
        ),
      ).toEqual({
        status: "verified",
        ownership_token_version: 1,
        access_email: "owner@example.com",
      });
      expect(
        one(yield* sql`SELECT state FROM monitoring_pending_setups WHERE id = ${setup.id}`),
      ).toEqual({ state: "consumed" });
      expect(
        one(yield* sql`SELECT revoked_at FROM monitoring_browser_sessions WHERE id = ${sessionId}`),
      ).toEqual({ revoked_at: 0 });
      expect(
        one(
          yield* sql`SELECT event_key FROM monitoring_events WHERE monitored_site_id = 'site-new'`,
        ),
      ).toEqual({ event_key: "ownership:1:verified" });
      expect((yield* Effect.flip(finalize(42)))._tag).toBe(CONFLICT);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("replaces only a pending claim without a previous proof in the setup batch", () =>
    Effect.gen(function* () {
      const { flows, sql, newSession } = yield* services;
      const monitoring = yield* Monitoring;
      const { web, sessionId, setup } = yield* proofPending("setup");
      const siteId = yield* monitoredSite(web.id, { status: "pending", ownershipExpiresAt: null });
      const claim = Option.getOrThrow(yield* monitoring.getSite(siteId));
      const finalize = flows.finalizePendingVerification({
        sessionId,
        setup,
        website: web,
        site: { kind: "existing", row: claim },
        challenge: "challenge",
        managementDigest: digest(50),
        emailDigest: keyed(1),
        channel: { id: "channel-new", requestId: "channel-request" },
        accessEmailEvent: null,
        session: yield* newSession(41),
      });
      for (const status of ["verified", "paused", "ownership_lost", "pending"]) {
        yield* sql`UPDATE monitored_sites SET status = ${status}, ownership_verified_at = 1
          WHERE id = ${siteId}`;
        expect((yield* Effect.flip(finalize))._tag).toBe(CONFLICT);
      }
      yield* sql`UPDATE monitored_sites SET ownership_verified_at = NULL WHERE id = ${siteId}`;
      yield* finalize;
      expect(Option.getOrThrow(yield* monitoring.getSite(siteId))).toMatchObject({
        status: "verified",
        ownership_token_version: 2,
        management_token_digest: digest(50),
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("recovers an existing site only with an unchanged authority snapshot", () =>
    Effect.gen(function* () {
      const { flows, sql, newSession, one } = yield* services;
      const { web, sessionId, setup } = yield* proofPending("recovery");
      const siteId = yield* monitoredSite(web.id);
      yield* sql`UPDATE monitored_sites SET access_email = 'old@example.com', access_email_key = 'old@example.com',
        access_email_digest = ${digest(5)}, access_email_digest_key_id = 'k1', management_token_digest = ${digest(60)} WHERE id = ${siteId}`;
      const snapshot = {
        id: siteId,
        status: "verified" as const,
        management_token_digest: digest(60),
        ownership_token_version: 1,
        access_email: "old@example.com",
        access_email_key: "old@example.com",
        access_email_digest: digest(5),
        access_email_digest_key_id: "k1",
      };
      const finalize = (accessEmail: string) =>
        Effect.flatMap(newSession(41), (session) =>
          flows.finalizePendingVerification({
            sessionId,
            setup,
            website: { id: web.id, url: web.url, domain: web.domain },
            site: {
              kind: "existing",
              row: { ...snapshot, access_email: accessEmail, access_email_key: accessEmail },
            },
            challenge: "challenge",
            managementDigest: digest(50),
            emailDigest: keyed(1),
            channel: { id: "channel-new", requestId: "channel-request" },
            accessEmailEvent: null,
            session,
          }),
        );
      expect((yield* Effect.flip(finalize("changed@example.com")))._tag).toBe(CONFLICT);
      yield* finalize("old@example.com");
      expect(
        one(
          yield* sql`SELECT ownership_token_version, access_email FROM monitored_sites
          WHERE id = ${siteId}`,
        ),
      ).toEqual({ ownership_token_version: 2, access_email: "owner@example.com" });
    }).pipe(Effect.provide(layer)),
  );
});

describe("MonitoringAccessFlows checks of the stored rows", () => {
  // Only an explicit recovery can replace the authority of a verified site.
  it.effect("refuses a finalize whose setup purpose differs from the stored purpose", () =>
    Effect.gen(function* () {
      const { access, flows, sql, newSession, one } = yield* services;
      const web = yield* website("a.example");
      const { setup } = yield* access.issueSetupRequest({
        websiteId: web.id,
        email: "attacker@example.com",
        emailDigest: keyed(1),
        locale: "en",
        purpose: "setup",
        setupExpiresAt: 100_000,
        tokenDigest: digest(10),
        requestExpiresAt: 50_000,
      });
      yield* sql`UPDATE monitoring_pending_setups SET state = 'proof_pending', proof_method = 'file',
        challenge_expires_at = 90_000 WHERE id = ${setup.id}`;
      const row = one(
        yield* sql`SELECT updated_at FROM monitoring_pending_setups WHERE id = ${setup.id}`,
      );
      const sessionId = yield* access.newId;
      yield* access.transact("test.session", [
        access.statements.insertSession(
          sessionId,
          {
            subject: { kind: "pending_setup", id: setup.id },
            emailDigest: keyed(1),
            tokenDigest: digest(30),
            idleExpiresAt: 900_000,
            expiresAt: 900_000,
          },
          0,
        ),
      ]);
      const siteId = yield* monitoredSite(web.id);
      yield* sql`UPDATE monitored_sites SET access_email = 'owner@example.com', access_email_key = 'owner@example.com',
        access_email_digest = ${digest(5)}, access_email_digest_key_id = 'k1', management_token_digest = ${digest(60)} WHERE id = ${siteId}`;
      const session = yield* newSession(41);
      const refused = yield* Effect.flip(
        flows.finalizePendingVerification({
          sessionId,
          setup: {
            ...setup,
            purpose: "recovery",
            state: "proof_pending",
            proof_method: "file",
            updated_at: Number(row["updated_at"]),
          },
          website: { id: web.id, url: web.url, domain: web.domain },
          site: {
            kind: "existing",
            row: {
              id: siteId,
              status: "verified",
              management_token_digest: digest(60),
              ownership_token_version: 1,
              access_email: "owner@example.com",
              access_email_key: "owner@example.com",
              access_email_digest: digest(5),
              access_email_digest_key_id: "k1",
            },
          },
          challenge: "challenge",
          managementDigest: digest(50),
          emailDigest: keyed(1),
          channel: { id: "channel-new", requestId: "channel-request" },
          accessEmailEvent: null,
          session,
        }),
      );
      expect(refused._tag).toBe(CONFLICT);
      expect(
        one(yield* sql`SELECT access_email FROM monitored_sites WHERE id = ${siteId}`),
      ).toEqual({
        access_email: "owner@example.com",
      });
    }).pipe(Effect.provide(layer)),
  );

  // Port of `save_locked_site_to_workspace/2`: the account is the account of
  // `site.access_email`, and the site digest matches the session digests.
  it.effect("refuses a workspace save for an address that is not the access e-mail", () =>
    Effect.gen(function* () {
      const { flows, sql, newSession, siteWithEmail, siteSession, one } = yield* services;
      const { siteId } = yield* siteWithEmail("a.example", "owner@example.com", 1);
      const sessionId = yield* siteSession(siteId, 40);
      const save = (
        email: string,
        digests: ReadonlyArray<{ readonly keyId: string; readonly digest: Uint8Array }>,
      ) =>
        Effect.flatMap(newSession(41), (session) =>
          flows.saveSiteToWorkspace({
            sessionId,
            freshSince: 0,
            authority: { siteId, accessEmail: "owner@example.com", digests },
            email,
            emailDigest: keyed(9),
            accountId: "account-x",
            membershipId: "membership-x",
            session,
          }),
        );
      expect((yield* Effect.flip(save("attacker@example.com", [keyed(1)])))._tag).toBe(CONFLICT);
      // A site digest that is not one of the session digests.
      yield* sql`UPDATE monitored_sites SET access_email_digest = ${digest(3)}, access_email_digest_key_id = 'k1' WHERE id = ${siteId}`;
      yield* sql`UPDATE monitoring_browser_sessions SET email_digest = ${digest(1)} WHERE id = ${sessionId}`;
      expect((yield* Effect.flip(save("owner@example.com", [keyed(1)])))._tag).toBe(CONFLICT);
      expect(
        one(
          yield* sql`SELECT count(*) AS n FROM monitoring_memberships WHERE monitored_site_id = ${siteId}`,
        ),
      ).toEqual({ n: 0 });
    }).pipe(Effect.provide(layer)),
  );

  // Port of `valid_pending_setup?(setup, request.purpose, now)`.
  it.effect("refuses a setup request whose purpose differs from the setup purpose", () =>
    Effect.gen(function* () {
      const { access, flows, sql, newSession, one } = yield* services;
      const web = yield* website("a.example");
      const { setup } = yield* access.issueSetupRequest({
        websiteId: web.id,
        email: "owner@example.com",
        emailDigest: keyed(1),
        locale: "en",
        purpose: "setup",
        setupExpiresAt: 100_000,
        tokenDigest: digest(10),
        requestExpiresAt: 50_000,
      });
      const other = yield* access.issueSubjectRequest({
        subject: { kind: "pending_setup", id: setup.id },
        purpose: "recovery",
        email: "owner@example.com",
        emailDigest: keyed(1),
        tokenDigest: digest(11),
        expiresAt: 50_000,
      });
      yield* access.activateRequest(other.id);
      const session = yield* newSession(30);
      const refused = yield* Effect.flip(
        flows.consume({
          requestId: other.id,
          email: "owner@example.com",
          emailDigest: keyed(1),
          digests: [keyed(1)],
          session,
          clause: { kind: "pending_setup", setup },
        }),
      );
      expect(refused._tag).toBe(CONFLICT);
      expect(
        one(yield* sql`SELECT consumed_at FROM monitoring_access_requests WHERE id = ${other.id}`),
      ).toEqual({ consumed_at: null });
    }).pipe(Effect.provide(layer)),
  );

  // The key is a column: an address in any form finds the channel of its key,
  // also when the row was inserted in its entered form.
  it.effect("keeps one channel for an address with a non-ASCII capital", () =>
    Effect.gen(function* () {
      const { access, flows, sql } = yield* services;
      const monitoring = yield* Monitoring;
      const merge = (siteId: string, email: string) =>
        access.transact(
          "test.merge",
          flows.statements.mergeAccessManagedChannel(
            siteId,
            address(email),
            { id: `new-${siteId}`, requestId: `new-${siteId}` },
            5,
          ),
        );
      const state = (siteId: string) =>
        sql`SELECT target, target_key, access_managed FROM monitoring_channels
          WHERE monitored_site_id = ${siteId}`;
      const created = yield* monitoring.createChannel({
        siteId: yield* monitoredSite((yield* website("a.example")).id),
        requestId: "r-1",
        kind: "email",
        target: " ÉLISE@Example.nl",
        accessManaged: false,
        event: null,
      });
      expect([created.target, created.target_key]).toEqual([
        "ÉLISE@Example.nl",
        "élise@example.nl",
      ]);
      yield* merge(created.monitored_site_id, "élise@example.nl");
      expect(yield* state(created.monitored_site_id)).toEqual([
        { target: "élise@example.nl", target_key: "élise@example.nl", access_managed: 1 },
      ]);
      // A row in the entered form with its key, as the conversion writes it.
      const other = yield* monitoredSite((yield* website("b.example")).id);
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target,
        target_key, status, secret_version, access_managed, inserted_at, updated_at)
        VALUES ('c-2', ${other}, 'r-2', 'email', 'ÉLISE@example.nl', ${address("ÉLISE@example.nl").key},
          'verified', 1, 0, 0, 0)`;
      yield* merge(other, "E\u0301lise@EXAMPLE.nl");
      expect(yield* state(other)).toHaveLength(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a site session when an account of the address appeared after the read", () =>
    Effect.gen(function* () {
      const { flows, sql, newSession, siteRequest, siteWithEmail, siteSession, one } =
        yield* services;
      const first = yield* siteWithEmail("a.example", "owner@example.com", 1);
      const requestId = yield* siteRequest(first.siteId, "access", "owner@example.com", 1);
      // The read of the consume flow finds no account. Then another flow runs.
      const second = yield* siteWithEmail("b.example", "owner@example.com", 1);
      const sessionId = yield* siteSession(second.siteId, 40);
      yield* flows.saveSiteToWorkspace({
        sessionId,
        freshSince: 0,
        authority: {
          siteId: second.siteId,
          accessEmail: "owner@example.com",
          digests: [keyed(1)],
        },
        email: "owner@example.com",
        emailDigest: keyed(1),
        accountId: "account-1",
        membershipId: "membership-1",
        session: yield* newSession(41),
      });
      const refused = yield* Effect.flip(
        flows.consume({
          requestId,
          email: "owner@example.com",
          emailDigest: keyed(1),
          digests: [keyed(1)],
          session: yield* newSession(42),
          clause: { kind: "site_access", siteId: first.siteId, legacy: null, account: null },
        }),
      );
      expect(refused._tag).toBe(CONFLICT);
      expect(
        one(yield* sql`SELECT consumed_at FROM monitoring_access_requests WHERE id = ${requestId}`),
      ).toEqual({ consumed_at: null });
    }).pipe(Effect.provide(layer)),
  );

  // Port of `legacy_channel_matches?/4`: the verified channel must have the
  // request address. A caller cannot name another channel.
  it.effect("refuses a legacy access through a channel of another address", () =>
    Effect.gen(function* () {
      const { sql, siteRequest, siteWithEmail, one } = yield* services;
      const { siteId } = yield* siteWithEmail("a.example", null, 0);
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
        status, secret_version, access_managed, inserted_at, updated_at)
        VALUES ('c-1', ${siteId}, 'r-1', 'email', 'other@example.com', 'other@example.com', 'verified', 1, 0, 0, 0)`;
      // The request has no stored address for this key: no access e-mail and no
      // verified channel of the address. Issuing it fails before any consume.
      const refused = yield* Effect.flip(siteRequest(siteId, "access", "owner@example.com", 1));
      expect(refused._tag).toBe(CONFLICT);
      expect(
        one(yield* sql`SELECT access_email FROM monitored_sites WHERE id = ${siteId}`),
      ).toEqual({
        access_email: null,
      });
    }).pipe(Effect.provide(layer)),
  );

  // The rule of `changeSite`: `updated_at` moves forward on every write, so a
  // compare-and-set on `updated_at` cannot pass after a write in the same
  // millisecond.
  it.effect("moves updated_at of a site forward within one millisecond", () =>
    Effect.gen(function* () {
      const { flows, sql, newSession, siteRequest, siteWithEmail, one } = yield* services;
      const { siteId } = yield* siteWithEmail("a.example", null, 0);
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
        status, secret_version, access_managed, inserted_at, updated_at)
        VALUES ('c-1', ${siteId}, 'r-1', 'email', 'owner@example.com', 'owner@example.com', 'verified', 1, 0, 0, 0)`;
      const requestId = yield* siteRequest(siteId, "access", "owner@example.com", 1);
      // The fixture row and the batch both have the time 0.
      yield* flows.consume({
        requestId,
        email: "owner@example.com",
        emailDigest: keyed(1),
        digests: [keyed(1)],
        session: yield* newSession(30),
        clause: {
          kind: "site_access",
          siteId,
          legacy: { event: { kind: "access_email_changed", eventKey: "access-email:t", data: {} } },
          account: null,
        },
      });
      expect(one(yield* sql`SELECT updated_at FROM monitored_sites WHERE id = ${siteId}`)).toEqual({
        updated_at: 1,
      });
    }).pipe(Effect.provide(layer)),
  );

  // Port of `with_locked_owned_site/4`: the authorization runs in the batch of
  // the action, so a session revoked after the read changes nothing.
  it.effect("deletes an owned site only with a live session of its owner", () =>
    Effect.gen(function* () {
      const { access, sql, siteWithEmail, siteSession, account, one } = yield* services;
      const monitoring = yield* Monitoring;
      const { siteId } = yield* siteWithEmail("a.example", "owner@example.com", 1);
      const authority = { siteId, accessEmail: "owner@example.com", digests: [keyed(1)] };
      const remove = (sessionId: string) =>
        monitoring.deleteSite(
          siteId,
          access.statements.authorizeOwnedSite(
            { sessionId, authority, requirement: "fresh_manage", freshSince: 0 },
            0,
          ),
        );
      // An account session without the membership of the site.
      yield* account("owner@example.com", 1, null);
      const accountId = one(yield* sql`SELECT id FROM monitoring_accounts`)["id"];
      const accountSession = yield* access.newId;
      yield* access.transact("test.session", [
        access.statements.insertSession(
          accountSession,
          {
            subject: { kind: "account", id: String(accountId) },
            emailDigest: keyed(1),
            tokenDigest: digest(50),
            idleExpiresAt: 900_000,
            expiresAt: 900_000,
          },
          0,
        ),
      ]);
      expect((yield* Effect.flip(remove(accountSession)))._tag).toBe(CONFLICT);
      // A site session that was revoked after the read.
      const revoked = yield* siteSession(siteId, 51);
      yield* sql`UPDATE monitoring_browser_sessions SET revoked_at = 0 WHERE id = ${revoked}`;
      expect((yield* Effect.flip(remove(revoked)))._tag).toBe(CONFLICT);
      expect(
        one(yield* sql`SELECT count(*) AS n FROM monitored_sites WHERE id = ${siteId}`),
      ).toEqual({
        n: 1,
      });
      expect(yield* remove(yield* siteSession(siteId, 52))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );
});

describe("MonitoringAccessFlows removal of the former access", () => {
  /** A site of `old@example.com` whose owner account also owns a second site. */
  const recoveredSetup = Effect.gen(function* () {
    const { access, sql, account, one } = yield* services;
    const webA = yield* website("a.example");
    const webB = yield* website("b.example");
    const siteA = yield* monitoredSite(webA.id);
    const siteB = yield* monitoredSite(webB.id);
    yield* sql`UPDATE monitored_sites SET access_email = 'old@example.com', access_email_key = 'old@example.com',
      access_email_digest = ${digest(5)}, access_email_digest_key_id = 'k1', management_token_digest = ${digest(60)} WHERE id = ${siteA}`;
    yield* sql`UPDATE monitored_sites SET access_email = 'old@example.com', access_email_key = 'old@example.com',
      access_email_digest = ${digest(5)}, access_email_digest_key_id = 'k1' WHERE id = ${siteB}`;
    const oldAccount = yield* account("old@example.com", 5, siteA);
    yield* access.transact(
      "test.link",
      access.statements.linkSite("m-b", siteB, keyed(5), false, 0),
    );
    const oldSession = yield* access.newId;
    yield* access.transact("test.session", [
      access.statements.insertSession(
        oldSession,
        {
          subject: { kind: "account", id: oldAccount },
          emailDigest: keyed(5),
          tokenDigest: digest(70),
          idleExpiresAt: 900_000,
          expiresAt: 900_000,
        },
        0,
      ),
    ]);
    // An open reauthentication of the old account for site A.
    const reauth = yield* access.issueSubjectRequest({
      subject: { kind: "account", id: oldAccount },
      purpose: "reauth",
      email: "old@example.com",
      emailDigest: keyed(5),
      tokenDigest: digest(71),
      expiresAt: 800_000,
      sourceSessionId: oldSession,
      selectedSiteId: siteA,
    });
    const recovery = (email: string, byte: number) =>
      Effect.gen(function* () {
        const { setup } = yield* access.issueSetupRequest({
          websiteId: webA.id,
          email,
          emailDigest: keyed(byte),
          locale: "en",
          purpose: "recovery",
          setupExpiresAt: 100_000,
          tokenDigest: digest(byte + 100),
          requestExpiresAt: 50_000,
        });
        yield* sql`UPDATE monitoring_pending_setups SET state = 'proof_pending', proof_method = 'file',
          challenge_expires_at = 90_000 WHERE id = ${setup.id}`;
        const row = one(
          yield* sql`SELECT updated_at FROM monitoring_pending_setups WHERE id = ${setup.id}`,
        );
        const sessionId = yield* access.newId;
        yield* access.transact("test.session", [
          access.statements.insertSession(
            sessionId,
            {
              subject: { kind: "pending_setup", id: setup.id },
              emailDigest: keyed(byte),
              tokenDigest: digest(byte + 120),
              idleExpiresAt: 900_000,
              expiresAt: 900_000,
            },
            0,
          ),
        ]);
        return {
          sessionId,
          setup: {
            ...setup,
            state: "proof_pending" as const,
            proof_method: "file" as const,
            updated_at: Number(row["updated_at"]),
          },
        };
      });
    const finalize = (pending: Effect.Success<ReturnType<typeof recovery>>, byte: number) =>
      Effect.gen(function* () {
        const { flows, newSession } = yield* services;
        return yield* flows.finalizePendingVerification({
          sessionId: pending.sessionId,
          setup: pending.setup,
          website: { id: webA.id, url: webA.url, domain: webA.domain },
          site: {
            kind: "existing",
            row: {
              id: siteA,
              status: "verified",
              management_token_digest: digest(60),
              ownership_token_version: 1,
              access_email: "old@example.com",
              access_email_key: "old@example.com",
              access_email_digest: digest(5),
              access_email_digest_key_id: "k1",
            },
          },
          challenge: "challenge",
          managementDigest: digest(50),
          emailDigest: keyed(byte),
          channel: { id: `channel-${byte}`, requestId: `channel-request-${byte}` },
          accessEmailEvent: null,
          session: yield* newSession(byte + 140),
        });
      });
    return { siteA, siteB, oldAccount, oldSession, reauth, recovery, finalize };
  });

  // Deliberate difference from Elixir, 2026-12-02: a recovery to a new access
  // e-mail removes the access of the old account to this site.
  it.effect("removes the access of the old account after a recovery, for this site only", () =>
    Effect.gen(function* () {
      const { access, flows, sql, newSession } = yield* services;
      const monitoring = yield* Monitoring;
      const { siteA, siteB, oldAccount, oldSession, reauth, recovery, finalize } =
        yield* recoveredSetup;
      yield* finalize(yield* recovery("new@example.com", 1), 1);
      // The event has the new token version. An event with an older version can exist already.
      expect(
        yield* sql`SELECT event_key FROM monitoring_events
          WHERE monitored_site_id = ${siteA} AND kind = 'ownership_verified'`,
      ).toEqual([{ event_key: "ownership:2:verified" }]);
      // The authority of the new address, so only the membership decides.
      const authorize = (siteId: string, requirement: "owner" | "manage" | "fresh_manage") =>
        access.statements.authorizeOwnedSite(
          {
            sessionId: oldSession,
            authority: { siteId, accessEmail: "new@example.com", digests: [keyed(5)] },
            requirement,
            freshSince: 0,
          },
          0,
        );
      // Reads.
      expect(Arr.map(yield* access.sitesOfAccount(oldAccount), (row) => row.id)).toEqual([siteB]);
      expect(Option.isNone(yield* access.membershipOfSite(siteA))).toBe(true);
      expect((yield* monitoring.latestRunsForAccount(oldAccount)).has(siteA)).toBe(false);
      // Writes that take a session or an account.
      const site = Option.getOrThrow(yield* monitoring.getSite(siteA));
      expect(
        (yield* Effect.flip(
          monitoring.changeSite(
            { id: site.id, updated_at: site.updated_at },
            { locale: "nl" },
            [],
            authorize(siteA, "manage"),
          ),
        ))._tag,
      ).toBe(CONFLICT);
      expect(
        (yield* Effect.flip(monitoring.deleteSite(siteA, authorize(siteA, "fresh_manage"))))._tag,
      ).toBe(CONFLICT);
      expect(
        (yield* Effect.flip(
          access.issueSubjectRequest({
            subject: { kind: "account", id: oldAccount },
            purpose: "reauth",
            email: "old@example.com",
            emailDigest: keyed(5),
            tokenDigest: digest(72),
            expiresAt: 800_000,
            session: { id: oldSession },
            sourceSessionId: oldSession,
            selectedSiteId: siteA,
          }),
        ))._tag,
      ).toBe(CONFLICT);
      // The open reauthentication for site A was revoked with the recovery.
      const revoked =
        yield* sql`SELECT revoked_at FROM monitoring_access_requests WHERE id = ${reauth.id}`;
      expect(revoked).toEqual([{ revoked_at: 0 }]);
      yield* access.activateRequest(reauth.id);
      expect(
        (yield* Effect.flip(
          flows.consume({
            requestId: reauth.id,
            email: "old@example.com",
            emailDigest: keyed(5),
            digests: [keyed(5)],
            session: yield* newSession(73),
            clause: {
              kind: "account_reauth",
              accountId: oldAccount,
              siteId: siteA,
              sourceSessionId: oldSession,
            },
          }),
        ))._tag,
      ).toBe(CONFLICT);
      // The same session still works for the other site of the account.
      expect(
        yield* monitoring.deleteSite(
          siteB,
          access.statements.authorizeOwnedSite(
            {
              sessionId: oldSession,
              authority: { siteId: siteB, accessEmail: "old@example.com", digests: [keyed(5)] },
              requirement: "fresh_manage",
              freshSince: 0,
            },
            0,
          ),
        ),
      ).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("leaves one recovery of two that run against each other", () =>
    Effect.gen(function* () {
      const { sql } = yield* services;
      const { siteA, recovery, finalize } = yield* recoveredSetup;
      const first = yield* recovery("first@example.com", 1);
      const second = yield* recovery("second@example.com", 2);
      const results = yield* Effect.all(
        [Effect.result(finalize(first, 1)), Effect.result(finalize(second, 2))],
        { concurrency: 2 },
      );
      expect(Arr.filter(results, (result) => result._tag === "Success")).toHaveLength(1);
      const rows = yield* sql`SELECT access_email, ownership_token_version FROM monitored_sites
        WHERE id = ${siteA}`;
      expect(rows).toHaveLength(1);
      expect(["first@example.com", "second@example.com"]).toContain(rows[0]?.["access_email"]);
      expect(rows[0]?.["ownership_token_version"]).toBe(2);
      expect(
        yield* sql`SELECT account_id FROM monitoring_memberships WHERE monitored_site_id = ${siteA}`,
      ).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  // The change of the access e-mail follows the same rule: the new account
  // owns the site, and the old account keeps nothing for it.
  it.effect("removes the access of the old account after an e-mail change", () =>
    Effect.gen(function* () {
      const { access, flows, sql, newSession, siteRequest } = yield* services;
      const { siteA, siteB, oldAccount, reauth } = yield* recoveredSetup;
      const requestId = yield* siteRequest(siteA, "change_email", "new@example.com", 2);
      const site = (yield* sql`SELECT updated_at FROM monitored_sites WHERE id = ${siteA}`)[0];
      yield* flows.consume({
        requestId,
        email: "new@example.com",
        emailDigest: keyed(2),
        digests: [keyed(2)],
        session: yield* newSession(41),
        clause: {
          kind: "change_email",
          site: { id: siteA, updated_at: Number(site?.["updated_at"]) },
          accountId: "account-new",
          membershipId: "membership-new",
          channel: { id: "channel-new", requestId: "channel-request" },
          proof: { method: "file", challenge: "challenge" },
          managementDigest: digest(99),
          event: null,
        },
      });
      expect(
        yield* sql`SELECT account_id FROM monitoring_memberships WHERE monitored_site_id = ${siteA}`,
      ).toEqual([{ account_id: "account-new" }]);
      expect(
        yield* sql`SELECT hex(management_token_digest) AS digest FROM monitored_sites WHERE id = ${siteA}`,
      ).toEqual([{ digest: Str.repeat(32)("63") }]);
      expect(Arr.map(yield* access.sitesOfAccount(oldAccount), (row) => row.id)).toEqual([siteB]);
      expect(
        yield* sql`SELECT revoked_at FROM monitoring_access_requests WHERE id = ${reauth.id}`,
      ).toEqual([{ revoked_at: 0 }]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("MonitoringAccessFlows cancel", () => {
  // Port of `cancel_locked_pending_setup/1`.
  it.effect("cancels an open setup for its own session and ends its requests and sessions", () =>
    Effect.gen(function* () {
      const { access, flows, sql, newSession, one } = yield* services;
      const web = yield* website("cancel.example");
      const issue = (byte: number) =>
        access.issueSetupRequest({
          websiteId: web.id,
          email: "owner@example.com",
          emailDigest: keyed(1),
          locale: "en",
          purpose: "setup",
          setupExpiresAt: 100_000,
          tokenDigest: digest(byte),
          requestExpiresAt: 50_000,
        });
      const { request, setup } = yield* issue(10);
      yield* access.activateRequest(request.id);
      const session = yield* newSession(30);
      yield* flows.consume({
        requestId: request.id,
        email: "owner@example.com",
        emailDigest: keyed(1),
        digests: [keyed(1)],
        session,
        clause: { kind: "pending_setup", setup },
      });
      const { request: open } = yield* issue(11);
      const current = () =>
        Effect.map(
          sql`SELECT id, purpose, state, proof_version, updated_at FROM monitoring_pending_setups
            WHERE id = ${setup.id}`,
          (rows) => ({
            id: setup.id,
            purpose: setup.purpose,
            state: one(rows)["state"] === "email_confirmed" ? "email_confirmed" : setup.state,
            proof_version: setup.proof_version,
            updated_at: Number(one(rows)["updated_at"]),
          }),
        );
      // A session of another setup cannot cancel it.
      const otherWeb = yield* website("cancel-other.example");
      const other = yield* access.issueSetupRequest({
        websiteId: otherWeb.id,
        email: "owner@example.com",
        emailDigest: keyed(1),
        locale: "en",
        purpose: "setup",
        setupExpiresAt: 100_000,
        tokenDigest: digest(12),
        requestExpiresAt: 50_000,
      });
      yield* access.activateRequest(other.request.id);
      const otherSession = yield* newSession(31);
      yield* flows.consume({
        requestId: other.request.id,
        email: "owner@example.com",
        emailDigest: keyed(1),
        digests: [keyed(1)],
        session: otherSession,
        clause: { kind: "pending_setup", setup: other.setup },
      });
      const foreign = yield* Effect.flip(
        flows.cancelPendingSetup({ sessionId: otherSession.id, setup: yield* current() }),
      );
      expect(foreign._tag).toBe(CONFLICT);

      yield* flows.cancelPendingSetup({ sessionId: session.id, setup: yield* current() });
      expect(
        one(yield* sql`SELECT state FROM monitoring_pending_setups WHERE id = ${setup.id}`),
      ).toEqual({ state: "cancelled" });
      expect(
        one(
          yield* sql`SELECT revoked_at IS NOT NULL AS revoked FROM monitoring_access_requests
          WHERE id = ${open.id}`,
        ),
      ).toEqual({ revoked: 1 });
      expect(
        one(
          yield* sql`SELECT count(*) AS n FROM monitoring_browser_sessions
          WHERE pending_setup_id = ${setup.id} AND revoked_at IS NULL`,
        ),
      ).toEqual({ n: 0 });
      // A second cancel fails: the setup is no longer open.
      const again = yield* Effect.flip(
        flows.cancelPendingSetup({ sessionId: session.id, setup: yield* current() }),
      );
      expect(again._tag).toBe(CONFLICT);
    }).pipe(Effect.provide(layer)),
  );
});
