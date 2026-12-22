import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { type AccessSubject, MonitoringAccess } from "../src/MonitoringAccess.ts";
import { Scanning } from "../src/Scanning.ts";
import { address, monitoredSite, website } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";

const layer = withDatabase(Layer.merge(MonitoringAccess.layer, Scanning.layer));
const digest = (byte: number) => new Uint8Array(32).fill(byte);
const keyed = (byte: number) => ({ keyId: "k1", digest: digest(byte) });
const CONFLICT = "@isagentready/db/BatchConflict";
const NOW = 1_000;

const services = Effect.gen(function* () {
  const access = yield* MonitoringAccess;
  const sql = yield* SqlClient.SqlClient;
  /** A live session of a subject that signed in at `signedInAt`. */
  const session = (subject: AccessSubject, byte: number, signedInAt = 0) =>
    Effect.gen(function* () {
      const id = yield* access.newId;
      yield* access.transact("test.session", [
        access.statements.insertSession(
          id,
          {
            subject,
            emailDigest: keyed(1),
            tokenDigest: digest(byte),
            idleExpiresAt: 900_000,
            expiresAt: 900_000,
          },
          signedInAt,
        ),
      ]);
      return id;
    });
  const account = (id: string, email: string, byte: number) =>
    access.transact("test.account", [
      access.statements.upsertAccount(id, address(email), keyed(byte), 0),
    ]);
  const setup = (domain: string, email: string, byte: number) =>
    Effect.gen(function* () {
      const web = yield* website(domain);
      const issued = yield* access.issueSetupRequest({
        websiteId: web.id,
        email,
        emailDigest: keyed(byte),
        locale: "en",
        purpose: "setup",
        setupExpiresAt: 100_000,
        tokenDigest: digest(byte),
        requestExpiresAt: 50_000,
      });
      return issued.setup.id;
    });
  return { access, sql, session, account, setup };
});

/** The result tag of an effect: `Success`, or the tag of its error. */
const outcome = <A, E extends { readonly _tag: string }, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<string, never, R> =>
  Effect.match(effect, { onFailure: (error) => error._tag, onSuccess: () => "Success" });

interface OwnedSiteCase {
  readonly requirement: "owner" | "manage" | "fresh_manage";
  readonly status: "verified" | "paused" | "ownership_lost";
  readonly ownershipExpiresAt: number;
  readonly signedInAt: number;
  readonly freshSince?: number | undefined;
}

/** A manage action on a verified site with an old sign-in. */
const manage: OwnedSiteCase = {
  requirement: "manage",
  status: "verified",
  ownershipExpiresAt: NOW + 1,
  signedInAt: 0,
};
const fresh: OwnedSiteCase = {
  ...manage,
  requirement: "fresh_manage",
  signedInAt: 500,
  freshSince: 500,
};

const authorizeCase = (input: OwnedSiteCase) =>
  Effect.gen(function* () {
    const { access, sql, session } = yield* services;
    const siteId = yield* monitoredSite((yield* website("a.example")).id, {
      status: input.status,
      ownershipExpiresAt: input.ownershipExpiresAt,
    });
    yield* sql`UPDATE monitored_sites SET access_email = 'owner@example.com',
      access_email_key = 'owner@example.com', access_email_digest = ${digest(1)},
      access_email_digest_key_id = 'k1' WHERE id = ${siteId}`;
    const sessionId = yield* session({ kind: "site", id: siteId }, 30, input.signedInAt);
    return yield* outcome(
      access.transact(
        "test.authorize",
        access.statements.authorizeOwnedSite(
          {
            sessionId,
            authority: { siteId, accessEmail: "owner@example.com", digests: [keyed(1)] },
            requirement: input.requirement,
            freshSince: input.freshSince,
          },
          NOW,
        ),
      ),
    );
  }).pipe(Effect.provide(layer));

describe("the authorization of an action on an owned site", () => {
  it.effect.each([
    ["manage with a current ownership", manage],
    ["manage on a paused site", { ...manage, status: "paused" }],
    [
      "owner after the site lost its ownership",
      { ...manage, requirement: "owner", status: "ownership_lost" },
    ],
    [
      "owner after the ownership ended",
      { ...manage, requirement: "owner", ownershipExpiresAt: NOW },
    ],
    ["fresh_manage with a sign-in at the start of the fresh period", fresh],
  ] satisfies ReadonlyArray<readonly [string, OwnedSiteCase]>)("allows %s", ([, input]) =>
    Effect.gen(function* () {
      expect(yield* authorizeCase(input)).toBe("Success");
    }),
  );

  it.effect.each([
    ["manage after the site lost its ownership", { ...manage, status: "ownership_lost" }],
    ["manage at the end of the ownership", { ...manage, ownershipExpiresAt: NOW }],
    ["fresh_manage at the end of the ownership", { ...fresh, ownershipExpiresAt: NOW }],
    ["fresh_manage with an older sign-in", { ...fresh, signedInAt: 499 }],
    ["fresh_manage without a fresh period", { ...fresh, freshSince: undefined }],
  ] satisfies ReadonlyArray<readonly [string, OwnedSiteCase]>)("refuses %s", ([, input]) =>
    Effect.gen(function* () {
      expect(yield* authorizeCase(input)).toBe(CONFLICT);
    }),
  );
});

describe("the session of a request", () => {
  it.effect("must belong to the account of the request", () =>
    Effect.gen(function* () {
      const { access, session, account } = yield* services;
      const siteId = yield* monitoredSite((yield* website("a.example")).id);
      yield* account("account-1", "owner@example.com", 1);
      yield* account("account-2", "other@example.com", 2);
      yield* access.transact(
        "test.link",
        access.statements.linkSite("membership-1", siteId, keyed(1), false, 0),
      );
      const own = yield* session({ kind: "account", id: "account-1" }, 30);
      const foreign = yield* session({ kind: "account", id: "account-2" }, 31);
      const reauth = (sessionId: string, sourceSessionId: string, token: number) =>
        outcome(
          access.issueSubjectRequest({
            subject: { kind: "account", id: "account-1" },
            purpose: "reauth",
            email: "owner@example.com",
            emailDigest: keyed(1),
            tokenDigest: digest(token),
            expiresAt: 800_000,
            session: { id: sessionId },
            sourceSessionId,
            selectedSiteId: siteId,
          }),
        );
      expect(yield* reauth(foreign, own, 40)).toBe(CONFLICT);
      expect(yield* reauth(own, foreign, 41)).toBe(CONFLICT);
      expect(yield* reauth(own, own, 42)).toBe("Success");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("selects the proof of its own setup only", () =>
    Effect.gen(function* () {
      const { access, session, setup } = yield* services;
      const own = yield* setup("a.example", "owner@example.com", 1);
      const foreign = yield* setup("b.example", "other@example.com", 2);
      yield* access.transact("test.confirm", [
        access.statements.setupState(own, "email_confirmed", 0),
      ]);
      const select = (sessionId: string) =>
        outcome(
          access.selectProofMethod({
            sessionId,
            setupId: own,
            expectedProofVersion: 1,
            method: "dns",
            challengeExpiresAt: 50_000,
          }),
        );
      const foreignSession = yield* session({ kind: "pending_setup", id: foreign }, 30);
      const ownSession = yield* session({ kind: "pending_setup", id: own }, 31);
      expect(yield* select(foreignSession)).toBe(CONFLICT);
      expect(yield* select(ownSession)).toBe("Success");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("ends once", () =>
    Effect.gen(function* () {
      const { access, session } = yield* services;
      const siteId = yield* monitoredSite((yield* website("a.example")).id);
      const id = yield* session({ kind: "site", id: siteId }, 30);
      expect(yield* access.revokeSession(id)).toBe(true);
      expect(yield* access.revokeSession(id)).toBe(false);
    }).pipe(Effect.provide(layer)),
  );
});

describe("the delivery address of a request", () => {
  // Two entered forms can share a key but be two mailboxes. The mail goes to the stored form.
  it.effect("is the stored form of the account or of the setup", () =>
    Effect.gen(function* () {
      const { access, sql, account, setup } = yield* services;
      yield* account("account-1", "Owner@Example.com", 1);
      const setupId = yield* setup("a.example", "Owner@Example.com", 2);
      yield* TestClock.setTime(NOW);
      const insert = (id: string, subject: AccessSubject, email: string, token: number) =>
        outcome(
          access.transact(
            "test.request",
            access.statements.insertRequest(
              id,
              {
                subject,
                purpose: subject.kind === "account" ? "access" : "setup",
                email,
                emailDigest: keyed(1),
                tokenDigest: digest(token),
                expiresAt: 40_000,
              },
              address(email),
              NOW,
            ),
          ),
        );
      const owner: AccessSubject = { kind: "account", id: "account-1" };
      const pending: AccessSubject = { kind: "pending_setup", id: setupId };
      yield* sql`UPDATE monitoring_access_requests SET revoked_at = 0`;
      expect(yield* insert("r-1", owner, "OWNER@example.com", 40)).toBe("Success");
      expect(yield* insert("r-2", pending, "OWNER@example.com", 41)).toBe("Success");
      expect(yield* insert("r-3", owner, "other@example.com", 42)).toBe(CONFLICT);
      expect(yield* insert("r-4", pending, "other@example.com", 43)).toBe(CONFLICT);
      expect(
        yield* sql`SELECT id, email FROM monitoring_access_requests
          WHERE revoked_at IS NULL ORDER BY id`,
      ).toEqual([
        { id: "r-1", email: "Owner@Example.com" },
        { id: "r-2", email: "Owner@Example.com" },
      ]);
    }).pipe(Effect.provide(layer)),
  );
});
