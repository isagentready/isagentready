import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Hex from "effect/encoding/Hex";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { MonitoringAccess } from "../src/MonitoringAccess.ts";
import { Scanning } from "../src/Scanning.ts";
import { address, monitoredSite, website } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";

const layer = withDatabase(Layer.merge(MonitoringAccess.layer, Scanning.layer));
const digest = (byte: number) => new Uint8Array(32).fill(byte);
/** A digest with the key identifier of the test key ring. */
const keyed = (byte: number) => ({ keyId: "k1", digest: digest(byte) });

const setupInput = (websiteId: string, tokenByte: number) => ({
  websiteId,
  email: "owner@example.com",
  emailDigest: keyed(1),
  locale: "en" as const,
  purpose: "setup" as const,
  setupExpiresAt: 100_000,
  tokenDigest: digest(tokenByte),
  requestExpiresAt: 50_000,
});

describe("MonitoringAccess setup requests", () => {
  // Two setup requests at the same moment share one setup, and one open request remains.
  it.effect("shares one setup between two racing requests and keeps one open request", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const sql = yield* SqlClient.SqlClient;
      const web = yield* website("a.example");
      const results = yield* Effect.all(
        [
          access.issueSetupRequest(setupInput(web.id, 10)),
          access.issueSetupRequest(setupInput(web.id, 11)),
        ],
        { concurrency: 2 },
      );
      expect(results[0]?.setup.id).toBe(results[1]?.setup.id);
      const open = yield* sql`SELECT count(*) AS n FROM monitoring_access_requests
        WHERE consumed_at IS NULL AND revoked_at IS NULL`;
      expect(open[0]?.["n"]).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("starts a new setup after the old one expired", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const web = yield* website("a.example");
      const first = yield* access.issueSetupRequest(setupInput(web.id, 10));
      yield* TestClock.setTime(100_000);
      const second = yield* access.issueSetupRequest({
        ...setupInput(web.id, 11),
        setupExpiresAt: 300_000,
      });
      expect(second.setup.id).not.toBe(first.setup.id);
    }).pipe(Effect.provide(layer)),
  );
});

describe("MonitoringAccess setup link limits", () => {
  it.effect("caps a setup link at its setup and finds the setup under an older key", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const web = yield* website("a.example");
      const first = yield* access.issueSetupRequest(setupInput(web.id, 10));
      yield* TestClock.setTime(80_000);
      // The ring has a new write key; the old digest is a read digest.
      const second = yield* access.issueSetupRequest({
        ...setupInput(web.id, 11),
        emailDigest: { keyId: "k2", digest: digest(2) },
        readDigests: [keyed(1)],
        requestExpiresAt: 80_000 + 1_800_000,
      });
      expect(second.setup.id).toBe(first.setup.id);
      expect(second.request.expires_at).toBe(first.setup.expires_at);
    }).pipe(Effect.provide(layer)),
  );
});

describe("MonitoringAccess consumption and sessions", () => {
  // Two clicks on one link: the first consumer wins, the second batch rolls back.
  it.effect("consumes a request once when two consumers race", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const web = yield* website("a.example");
      const { request, setup } = yield* access.issueSetupRequest(setupInput(web.id, 10));
      // The e-mail with the link went out.
      expect(yield* access.activateRequest(request.id)).toBe(true);
      const consume = (tokenByte: number) =>
        Effect.gen(function* () {
          const id = yield* access.newId;
          return yield* access.transact("test.consume", [
            ...access.statements.consumeRequest(request.id, 1),
            access.statements.setupState(setup.id, "email_confirmed", 1),
            access.statements.insertSession(
              id,
              {
                subject: { kind: "pending_setup", id: setup.id },
                emailDigest: keyed(1),
                tokenDigest: digest(tokenByte),
                idleExpiresAt: 10_000,
                expiresAt: 20_000,
              },
              1,
            ),
          ]);
        });
      yield* TestClock.setTime(1);
      const results = yield* Effect.all([Effect.result(consume(20)), Effect.result(consume(21))], {
        concurrency: 2,
      });
      expect(Arr.filter(results, (result) => result._tag === "Success")).toHaveLength(1);
      expect(Option.isSome(yield* access.sessionByToken(digest(20)))).toBe(true);
      expect(Option.isNone(yield* access.sessionByToken(digest(21)))).toBe(true);
      expect(Option.getOrThrow(yield* access.pendingSetup(setup.id)).state).toBe("email_confirmed");
    }).pipe(Effect.provide(layer)),
  );

  // A link whose e-mail never went out cannot sign anyone in (`Request.valid?/2`).
  it.effect("refuses to consume a request that was never activated, or that expired", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const web = yield* website("a.example");
      const { request } = yield* access.issueSetupRequest(setupInput(web.id, 10));
      const consume = (now: number) =>
        access.transact("test.consume", access.statements.consumeRequest(request.id, now));
      expect((yield* Effect.flip(consume(1)))._tag).toBe("@isagentready/db/BatchConflict");
      yield* access.activateRequest(request.id);
      expect((yield* Effect.flip(consume(50_000)))._tag).toBe("@isagentready/db/BatchConflict");
      yield* consume(1);
      expect(Option.getOrThrow(yield* access.requestByToken(digest(10))).consumed_at).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  // `Session.fresh?/3`: a change of the access e-mail needs a recent sign-in.
  it.effect("refuses a request that needs a fresh session when the sign-in is old", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const web = yield* website("a.example");
      const siteId = yield* monitoredSite(web.id);
      const sessionId = yield* access.newId;
      yield* access.transact("test.session", [
        access.statements.insertSession(
          sessionId,
          {
            subject: { kind: "site", id: siteId },
            emailDigest: keyed(1),
            tokenDigest: digest(30),
            idleExpiresAt: 900_000,
            expiresAt: 900_000,
          },
          0,
        ),
      ]);
      yield* TestClock.setTime(600_000);
      const request = (freshSince: number, token: number) =>
        access.issueSubjectRequest({
          subject: { kind: "site", id: siteId },
          purpose: "change_email",
          email: "new@example.com",
          emailDigest: keyed(2),
          tokenDigest: digest(token),
          expiresAt: 800_000,
          session: { id: sessionId, freshSince },
        });
      expect((yield* Effect.flip(request(300_000, 40)))._tag).toBe(
        "@isagentready/db/BatchConflict",
      );
      expect((yield* request(0, 41)).purpose).toBe("change_email");
    }).pipe(Effect.provide(layer)),
  );

  // The access e-mail of the site changed after the read. The session belongs to
  // the old address and lost its authority (`session_authority_current?/3`).
  it.effect("refuses a site request when the access e-mail changed after the read", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const sql = yield* SqlClient.SqlClient;
      const web = yield* website("a.example");
      const siteId = yield* monitoredSite(web.id);
      yield* sql`UPDATE monitored_sites SET access_email = 'owner@example.com', access_email_key = 'owner@example.com',
        access_email_digest = ${digest(1)}, access_email_digest_key_id = 'k1' WHERE id = ${siteId}`;
      const sessionId = yield* access.newId;
      yield* access.transact("test.session", [
        access.statements.insertSession(
          sessionId,
          {
            subject: { kind: "site", id: siteId },
            emailDigest: keyed(1),
            tokenDigest: digest(30),
            idleExpiresAt: 900_000,
            expiresAt: 900_000,
          },
          0,
        ),
      ]);
      const authority = {
        siteId,
        accessEmail: "owner@example.com",
        digests: [keyed(9), keyed(1)],
      };
      const request = (token: number) =>
        access.issueSubjectRequest({
          subject: { kind: "site", id: siteId },
          purpose: "access",
          email: "owner@example.com",
          emailDigest: keyed(1),
          tokenDigest: digest(token),
          expiresAt: 800_000,
          session: { id: sessionId, authority },
        });
      expect((yield* request(40)).purpose).toBe("access");
      // A digest list without the session digest also fails.
      const foreign = yield* Effect.flip(
        access.issueSubjectRequest({
          subject: { kind: "site", id: siteId },
          purpose: "access",
          email: "owner@example.com",
          emailDigest: keyed(1),
          tokenDigest: digest(42),
          expiresAt: 800_000,
          session: { id: sessionId, authority: { ...authority, digests: [keyed(9)] } },
        }),
      );
      expect(foreign._tag).toBe("@isagentready/db/BatchConflict");
      yield* sql`UPDATE monitored_sites SET access_email = 'new@example.com', access_email_key = 'new@example.com',
        access_email_digest = ${digest(2)}, access_email_digest_key_id = 'k1' WHERE id = ${siteId}`;
      expect((yield* Effect.flip(request(41)))._tag).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );

  // Port of `Accounts.ensure_account/3`: a known address gets the new digest
  // and a new verification time.
  it.effect("marks an existing account as verified again", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const sql = yield* SqlClient.SqlClient;
      yield* access.transact("test.account", [
        access.statements.upsertAccount("account-1", address("owner@example.com"), keyed(1), 0),
      ]);
      yield* access.transact("test.account", [
        access.statements.upsertAccount("account-2", address("owner@example.com"), keyed(2), 5_000),
      ]);
      const rows =
        yield* sql`SELECT id, verified_at, hex(email_digest) AS d FROM monitoring_accounts`;
      expect(rows).toEqual([
        { id: "account-1", verified_at: 5_000, d: Str.toUpperCase(Hex.encode(digest(2))) },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  // The stored source session decides which session a reauthentication ends.
  // It must be a live session of the account.
  it.effect("refuses a reauth request whose source session is not live", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const sql = yield* SqlClient.SqlClient;
      const web = yield* website("a.example");
      const siteId = yield* monitoredSite(web.id);
      const sessionId = yield* access.newId;
      yield* access.transact("test.setup", [
        access.statements.upsertAccount("account-1", address("owner@example.com"), keyed(1), 0),
        ...access.statements.linkSite("membership-1", siteId, keyed(1), false, 0),
        access.statements.insertSession(
          sessionId,
          {
            subject: { kind: "account", id: "account-1" },
            emailDigest: keyed(1),
            tokenDigest: digest(30),
            idleExpiresAt: 900_000,
            expiresAt: 900_000,
          },
          0,
        ),
      ]);
      yield* sql`UPDATE monitoring_browser_sessions SET revoked_at = 0 WHERE id = ${sessionId}`;
      const refused = yield* Effect.flip(
        access.issueSubjectRequest({
          subject: { kind: "account", id: "account-1" },
          purpose: "reauth",
          email: "owner@example.com",
          emailDigest: keyed(1),
          tokenDigest: digest(40),
          expiresAt: 800_000,
          sourceSessionId: sessionId,
          selectedSiteId: siteId,
        }),
      );
      expect(refused._tag).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );

  // Port of `authorize_pending_proof_selection/2` and `update_proof_selection/3`:
  // only a setup or a recovery selects a proof, and the challenge ends with the setup.
  it.effect("selects a proof only for a setup or a recovery, within the setup lifetime", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const sql = yield* SqlClient.SqlClient;
      const web = yield* website("a.example");
      const { setup } = yield* access.issueSetupRequest(setupInput(web.id, 10));
      yield* sql`UPDATE monitoring_pending_setups SET state = 'email_confirmed' WHERE id = ${setup.id}`;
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
      const select = (version: number) =>
        access.selectProofMethod({
          sessionId,
          setupId: setup.id,
          expectedProofVersion: version,
          method: "file",
          challengeExpiresAt: 999_999_999,
        });
      const selected = yield* select(setup.proof_version);
      expect(selected.challenge_expires_at).toBe(setup.expires_at);
      yield* sql`UPDATE monitoring_pending_setups SET purpose = 'access' WHERE id = ${setup.id}`;
      expect((yield* Effect.flip(select(selected.proof_version)))._tag).toBe(
        "@isagentready/db/BatchConflict",
      );
    }).pipe(Effect.provide(layer)),
  );

  // Two entered forms can share a key but be two mailboxes. A mail for an
  // existing identity goes to its stored form, never to a new variant.
  it.effect("sends a request for an existing identity to its stored address", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const sql = yield* SqlClient.SqlClient;
      const web = yield* website("a.example");
      const siteId = yield* monitoredSite(web.id);
      yield* sql`UPDATE monitored_sites SET access_email = 'Owner@Example.com',
        access_email_key = 'owner@example.com', access_email_digest = ${digest(1)}, access_email_digest_key_id = 'k1' WHERE id = ${siteId}`;
      const request = (email: string, token: number) =>
        access.issueSubjectRequest({
          subject: { kind: "site", id: siteId },
          purpose: "access",
          email,
          emailDigest: keyed(1),
          tokenDigest: digest(token),
          expiresAt: 800_000,
        });
      expect((yield* request("OWNER@example.COM", 40)).email).toBe("Owner@Example.com");
      expect((yield* Effect.flip(request("other@example.com", 41)))._tag).toBe(
        "@isagentready/db/BatchConflict",
      );
      // A setup keeps the form of its first request.
      const first = yield* access.issueSetupRequest({
        ...setupInput(web.id, 10),
        email: "New@Example.com",
      });
      const second = yield* access.issueSetupRequest({
        ...setupInput(web.id, 11),
        email: "NEW@example.com",
      });
      expect([first.setup.id, second.request.email]).toEqual([second.setup.id, "New@Example.com"]);
      // An account keeps its stored form when a variant upserts it.
      yield* access.transact("test.account", [
        access.statements.upsertAccount("account-1", address("First@Example.com"), keyed(1), 0),
        access.statements.upsertAccount("account-2", address("FIRST@example.com"), keyed(1), 5),
      ]);
      expect(yield* sql`SELECT id, email FROM monitoring_accounts`).toEqual([
        { id: "account-1", email: "First@Example.com" },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a pending setup snapshot that expired or changed", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const web = yield* website("a.example");
      const { setup } = yield* access.issueSetupRequest(setupInput(web.id, 10));
      const check = (now: number) =>
        access.transact("test.setup", access.statements.assertPendingSetup(setup, now));
      yield* check(1);
      expect((yield* Effect.flip(check(100_000)))._tag).toBe("@isagentready/db/BatchConflict");
      expect(
        (yield* Effect.flip(
          access.transact(
            "test.setup",
            access.statements.assertPendingSetup({ ...setup, purpose: "access" }, 1),
          ),
        ))._tag,
      ).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("touches a live session, and a revoked session fails a sensitive request", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const web = yield* website("a.example");
      const siteId = yield* monitoredSite(web.id);
      const sessionId = yield* access.newId;
      yield* access.transact("test.session", [
        access.statements.insertSession(
          sessionId,
          {
            subject: { kind: "site", id: siteId },
            emailDigest: keyed(1),
            tokenDigest: digest(30),
            idleExpiresAt: 5_000,
            expiresAt: 20_000,
          },
          0,
        ),
      ]);
      yield* TestClock.setTime(1_000);
      const touched = Option.getOrThrow(yield* access.touchSession(sessionId, 30_000));
      expect(touched.idle_expires_at).toBe(20_000);
      const request = {
        subject: { kind: "site" as const, id: siteId },
        purpose: "change_email" as const,
        email: "new@example.com",
        emailDigest: keyed(2),
        tokenDigest: digest(40),
        expiresAt: 9_000,
      };
      const first = yield* access.issueSubjectRequest(request);
      const second = yield* access.issueSubjectRequest({ ...request, tokenDigest: digest(41) });
      expect(Option.getOrThrow(yield* access.requestByToken(first.token_digest)).revoked_at).toBe(
        1_000,
      );
      expect(second.revoked_at).toBeNull();
      const otherSite = yield* monitoredSite((yield* website("b.example")).id);
      const foreign = yield* Effect.flip(
        access.issueSubjectRequest({
          ...request,
          subject: { kind: "site", id: otherSite },
          tokenDigest: digest(42),
          session: { id: sessionId },
        }),
      );
      expect(foreign._tag).toBe("@isagentready/db/BatchConflict");
      expect(yield* access.revokeSession(sessionId)).toBe(true);
      expect(Option.isNone(yield* access.touchSession(sessionId, 30_000))).toBe(true);
      const blocked = yield* Effect.flip(
        access.transact("test.sensitive", [
          ...access.statements.assertLiveSession(sessionId, 1_000),
        ]),
      );
      expect(blocked._tag).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );
});

describe("MonitoringAccess reauthentication", () => {
  // Two browser sessions of one account ask for a reauthentication link. The
  // second request must not cancel the open link of the first session.
  it.effect("revokes only the open reauth requests of the same source session", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const web = yield* website("a.example");
      const siteId = yield* monitoredSite(web.id);
      const accountId = yield* access.newId;
      const [sessionA, sessionB] = [yield* access.newId, yield* access.newId];
      const session = (id: string, token: number) =>
        access.statements.insertSession(
          id,
          {
            subject: { kind: "account", id: accountId },
            emailDigest: keyed(1),
            tokenDigest: digest(token),
            idleExpiresAt: 1_000_000,
            expiresAt: 1_000_000,
          },
          0,
        );
      yield* access.transact("test.setup", [
        access.statements.upsertAccount(accountId, address("owner@example.com"), keyed(1), 0),
        ...access.statements.linkSite(yield* access.newId, siteId, keyed(1), false, 0),
        session(sessionA, 2),
        session(sessionB, 3),
      ]);
      const reauth = (sessionId: string, token: number) =>
        access.issueSubjectRequest({
          subject: { kind: "account", id: accountId },
          purpose: "reauth",
          email: "owner@example.com",
          emailDigest: keyed(1),
          tokenDigest: digest(token),
          expiresAt: 500_000,
          session: { id: sessionId },
          sourceSessionId: sessionId,
          selectedSiteId: siteId,
        });
      const firstOfA = yield* reauth(sessionA, 20);
      const ofB = yield* reauth(sessionB, 21);
      expect(Option.getOrThrow(yield* access.requestByToken(digest(20))).revoked_at).toBeNull();
      // A new request of the same session replaces its own open request.
      yield* reauth(sessionA, 22);
      expect(Option.getOrThrow(yield* access.requestByToken(digest(20))).revoked_at).not.toBeNull();
      expect(Option.getOrThrow(yield* access.requestByToken(digest(21))).revoked_at).toBeNull();
      expect([firstOfA.source_session_id, ofB.source_session_id]).toEqual([sessionA, sessionB]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("MonitoringAccess accounts and memberships", () => {
  it.effect("links a site to one owner and transfers it only when asked", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const web = yield* website("a.example");
      const siteId = yield* monitoredSite(web.id);
      const link = (email: string, byte: number, transfer: boolean) =>
        Effect.gen(function* () {
          const accountId = yield* access.newId;
          const membershipId = yield* access.newId;
          return yield* access.transact("test.link", [
            access.statements.upsertAccount(accountId, address(email), keyed(byte), 0),
            ...access.statements.linkSite(membershipId, siteId, keyed(byte), transfer, 0),
          ]);
        });
      yield* link("one@example.com", 1, false);
      yield* link("one@example.com", 1, false);
      const owner = Option.getOrThrow(yield* access.accountByDigest(keyed(1)));
      expect(Arr.map(yield* access.sitesOfAccount(owner.id), (site) => site.id)).toEqual([siteId]);
      const refused = yield* Effect.flip(link("two@example.com", 2, false));
      expect(refused._tag).toBe("@isagentready/db/BatchConflict");
      expect(Option.isNone(yield* access.accountByDigest(keyed(2)))).toBe(true);
      yield* link("two@example.com", 2, true);
      const next = Option.getOrThrow(yield* access.accountByDigest(keyed(2)));
      expect(Option.getOrThrow(yield* access.membershipOfSite(siteId)).account_id).toBe(next.id);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("selects the proof method once per version, and retention removes expired rows", () =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const web = yield* website("a.example");
      const { setup } = yield* access.issueSetupRequest(setupInput(web.id, 10));
      const sessionId = yield* access.newId;
      yield* access.transact("test.session", [
        access.statements.setupState(setup.id, "email_confirmed", 0),
        access.statements.insertSession(
          sessionId,
          {
            subject: { kind: "pending_setup", id: setup.id },
            emailDigest: keyed(1),
            tokenDigest: digest(50),
            idleExpiresAt: 90_000,
            expiresAt: 90_000,
          },
          0,
        ),
      ]);
      const select = access.selectProofMethod({
        sessionId,
        setupId: setup.id,
        expectedProofVersion: 1,
        method: "dns",
        challengeExpiresAt: 80_000,
      });
      const otherSetup = yield* access.issueSetupRequest({
        ...setupInput(web.id, 12),
        purpose: "access",
      });
      const foreign = yield* Effect.flip(
        access.selectProofMethod({
          sessionId,
          setupId: otherSetup.setup.id,
          expectedProofVersion: 1,
          method: "dns",
          challengeExpiresAt: 80_000,
        }),
      );
      expect(foreign._tag).toBe("@isagentready/db/BatchConflict");
      expect((yield* select).proof_version).toBe(2);
      expect((yield* Effect.flip(select))._tag).toBe("@isagentready/db/BatchConflict");
      // A row whose expiry equals the current time is expired (`expires_at <= now`).
      yield* TestClock.setTime(99_999);
      expect(yield* access.applyRetention).toEqual({ requests: 2, setups: 0 });
      yield* TestClock.setTime(100_000);
      expect(yield* access.applyRetention).toEqual({ requests: 0, setups: 2 });
    }).pipe(Effect.provide(layer)),
  );
});
