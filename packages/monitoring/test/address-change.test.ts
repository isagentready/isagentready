/**
 * The credentials of a site around a change of its access e-mail: the open
 * change links, the recovery links, the management token, the proof and the
 * queued confirmations.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { McpEvents } from "@isagentready/db/McpEvents";
import { Monitoring } from "@isagentready/db/Monitoring";
import {
  consumeRequest,
  deliverAccessEmail,
  type LinkRequestResult,
  requestLegacyMigration,
  requestSensitiveLink,
  revokeSession,
  saveSiteToWorkspace,
  sessionActor,
} from "../src/Access.ts";
import {
  confirmRecovery,
  createChannel,
  deliverChannelEmail,
  requestRecovery,
  verifyEmailChannel,
} from "../src/Channels.ts";
import { siteChallenge } from "../src/Ownership.ts";
import { MonitoringSecrets } from "../src/Secrets.ts";
import { authorizeManagementToken } from "../src/Sites.ts";
import { lastLink, sessionId, tag, verifiedBrowserSite } from "./access-helpers.ts";
import { verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

const MINUTE = 60_000;
const START = 1_000_000;

const siteOf = (id: string) =>
  Effect.flatMap(Monitoring, (monitoring) => Effect.map(monitoring.getSite(id), Option.getOrThrow));

/** Sends the link of a request and returns its token. */
const sentLink = (request: LinkRequestResult) =>
  Effect.gen(function* () {
    if (request.issuance === null) {
      return yield* Effect.die("no access link");
    }
    expect(yield* deliverAccessEmail(request.issuance)).toBe("sent");
    return yield* lastLink;
  });

/** Asks for a sensitive link in a session and returns the token of the link. */
const sensitiveLink = (
  siteId: string,
  sessionToken: string,
  input:
    | { readonly purpose: "reauth" }
    | { readonly purpose: "change_email"; readonly email: string },
) =>
  Effect.gen(function* () {
    const request = yield* requestSensitiveLink({
      ...input,
      sessionId: yield* sessionId(sessionToken),
      siteId,
      locale: "en",
      ip: "203.0.113.1",
    });
    return yield* sentLink(request);
  });

const NEXT = { purpose: "change_email", email: "Next@Example.org" } as const;

/** Asks for a recovery of the management token and returns the token of the link. */
const recoveryLink = (siteId: string) =>
  Effect.gen(function* () {
    const message = yield* requestRecovery(siteId);
    if (message === null) {
      return yield* Effect.die("no recovery message");
    }
    expect(yield* deliverChannelEmail(message)).toBe("sent");
    return yield* lastLink;
  });

const authorize = (siteId: string, token: string) =>
  authorizeManagementToken({ siteId, token, requirement: "current" });

const use = (link: string) => consumeRequest({ token: link, locale: "en" });

/** The link gives no session, and the site keeps its access e-mail. */
const expectEnded = (siteId: string, link: string) =>
  Effect.gen(function* () {
    expect(tag(yield* Effect.flip(use(link)))).toBe("AccessDenied");
    expect((yield* siteOf(siteId)).access_email).toBe("Owner@Example.com");
  });

const addEmail = (siteId: string, sessionToken: string, target: string) =>
  Effect.gen(function* () {
    const { actor } = yield* sessionActor({ sessionId: yield* sessionId(sessionToken), siteId });
    const created = yield* createChannel({
      actor,
      siteId,
      body: { kind: "email", request_id: uuidV4Unsafe(), target },
    });
    return created.email === null ? yield* Effect.die("no channel e-mail") : created.email;
  });

describe("an open change of the access e-mail", () => {
  it.effect("ends when a recovery replaces the management token", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("rotated.example.com");
      const first = yield* confirmRecovery(yield* recoveryLink(verified.siteId));
      const request = yield* requestLegacyMigration({
        authorized: yield* authorize(verified.siteId, first.managementToken),
        email: NEXT.email,
        locale: "en",
        ip: "203.0.113.1",
      });
      const change = yield* sentLink(request);
      yield* TestClock.adjust(6 * MINUTE);
      yield* confirmRecovery(yield* recoveryLink(verified.siteId));
      yield* expectEnded(verified.siteId, change);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("ends when its site session logs out", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("logout.example.com");
      const change = yield* sensitiveLink(verified.siteId, verified.sessionToken, NEXT);
      yield* revokeSession(verified.sessionToken);
      yield* expectEnded(verified.siteId, change);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("ends when its workspace session logs out", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("workspace.example.com");
      const saved = yield* saveSiteToWorkspace(yield* sessionId(verified.sessionToken));
      const change = yield* sensitiveLink(verified.siteId, saved.sessionToken, NEXT);
      yield* revokeSession(saved.sessionToken);
      yield* expectEnded(verified.siteId, change);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("stays open when a session of another site logs out", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("kept.example.com");
      const other = yield* verifiedBrowserSite("other.example.com");
      const change = yield* sensitiveLink(verified.siteId, verified.sessionToken, NEXT);
      yield* revokeSession(other.verified.sessionToken);
      yield* use(change);
      expect((yield* siteOf(verified.siteId)).access_email).toBe(NEXT.email);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("ends when a new confirmation replaces the site sessions", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("again.example.com");
      const change = yield* sensitiveLink(verified.siteId, verified.sessionToken, NEXT);
      const again = yield* sensitiveLink(verified.siteId, verified.sessionToken, {
        purpose: "reauth",
      });
      yield* use(again);
      yield* expectEnded(verified.siteId, change);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("an open change of a workspace session", () => {
  it.effect("ends when a new confirmation replaces the session", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("renewed.example.com");
      const saved = yield* saveSiteToWorkspace(yield* sessionId(verified.sessionToken));
      const change = yield* sensitiveLink(verified.siteId, saved.sessionToken, NEXT);
      const again = yield* sensitiveLink(verified.siteId, saved.sessionToken, {
        purpose: "reauth",
      });
      yield* use(again);
      yield* expectEnded(verified.siteId, change);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("a changed access e-mail", () => {
  it.effect("ends the MCP event subscriptions of the previous token", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("events.example.com");
      const { siteId } = verified;
      const events = yield* McpEvents;
      const digest = (yield* siteOf(siteId)).management_token_digest;
      if (digest === null) {
        return yield* Effect.die("no token digest");
      }
      yield* events.persistSubscription({
        id: uuidV4Unsafe(),
        siteId,
        principalDigest: digest,
        eventName: "monitoring.regression",
        callbackUrl: "https://hooks.example.com/1",
        secretCiphertext: new Uint8Array(60).fill(1),
        previousSecretCiphertext: null,
        previousSecretExpiresAt: null,
        expiresAt: START + 60 * MINUTE,
        activatedAt: START,
        verifiedAt: START,
        expectedUpdatedAt: null,
      });
      expect(yield* events.activeSubscriptions(siteId, digest)).toHaveLength(1);
      yield* use(yield* sensitiveLink(siteId, verified.sessionToken, NEXT));
      expect(yield* events.activeSubscriptions(siteId, digest)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("ends an earlier recovery link and a queued recovery", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("recovery.example.com");
      const queued = yield* requestRecovery(verified.siteId);
      if (queued === null) {
        return yield* Effect.die("no queued recovery");
      }
      expect(yield* deliverChannelEmail(queued)).toBe("sent");
      const earlier = yield* lastLink;
      yield* use(yield* sensitiveLink(verified.siteId, verified.sessionToken, NEXT));
      expect(tag(yield* Effect.flip(confirmRecovery(earlier)))).toBe("AccessDenied");
      expect(yield* deliverChannelEmail(queued)).toBe("stale");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("replaces the management token, and a recovery gives the next one", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("token.example.com");
      const { siteId } = verified;
      const former = yield* confirmRecovery(yield* recoveryLink(siteId));
      yield* authorize(siteId, former.managementToken);
      yield* use(yield* sensitiveLink(siteId, verified.sessionToken, NEXT));
      expect(tag(yield* Effect.flip(authorize(siteId, former.managementToken)))).toBe("NotFound");
      yield* TestClock.adjust(6 * MINUTE);
      const next = yield* confirmRecovery(yield* recoveryLink(siteId));
      const mail = yield* Ref.get((yield* Harness).mail);
      expect(mail.at(-1)?.to).toBe(NEXT.email);
      expect((yield* authorize(siteId, next.managementToken)).site.id).toBe(siteId);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses the present access e-mail as the new one", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("same.example.com");
      const refused = yield* Effect.flip(
        sensitiveLink(verified.siteId, verified.sessionToken, {
          purpose: "change_email",
          email: "OWNER@example.com",
        }),
      );
      expect(refused).toMatchObject({ field: "email", code: "unchanged" });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("signs in the present access e-mail with a management token and keeps the token", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("signin.example.com");
      const { siteId } = verified;
      const { managementToken } = yield* confirmRecovery(yield* recoveryLink(siteId));
      const before = yield* siteOf(siteId);
      const request = yield* requestLegacyMigration({
        authorized: yield* authorize(siteId, managementToken),
        email: "owner@example.com",
        locale: "en",
        ip: "203.0.113.1",
      });
      const consumed = yield* use(yield* sentLink(request));
      expect(consumed).toMatchObject({
        destination: { kind: "site", id: siteId },
        securityNotice: null,
      });
      const after = yield* authorize(siteId, managementToken);
      expect(after.site.ownership_token_version).toBe(before.ownership_token_version);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses a change link when the site already has its address", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const sql = yield* SqlClient.SqlClient;
      const { verified } = yield* verifiedBrowserSite("already.example.com");
      const { siteId } = verified;
      const { managementToken } = yield* confirmRecovery(yield* recoveryLink(siteId));
      const change = yield* sentLink(
        yield* requestLegacyMigration({
          authorized: yield* authorize(siteId, managementToken),
          email: NEXT.email,
          locale: "en",
          ip: "203.0.113.1",
        }),
      );
      yield* sql`UPDATE monitored_sites SET access_email = 'Next@Example.org',
        access_email_key = 'next@example.org' WHERE id = ${siteId}`;
      expect(tag(yield* Effect.flip(use(change)))).toBe("AccessDenied");
      yield* authorize(siteId, managementToken);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps the token and the proof of a site that gets its first access e-mail", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site, token } = yield* verifiedSite("first.example.com");
      yield* sql`UPDATE monitored_sites SET ownership_method = NULL, ownership_challenge = NULL
        WHERE id = ${site.id}`;
      const { challengeKey } = yield* MonitoringSecrets;
      const before = yield* siteOf(site.id);
      const published = yield* siteChallenge(challengeKey, before);
      const request = yield* requestLegacyMigration({
        authorized: yield* authorize(site.id, token),
        email: NEXT.email,
        locale: "en",
        ip: "203.0.113.1",
      });
      yield* use(yield* sentLink(request));
      const after = yield* siteOf(site.id);
      expect(after.ownership_token_version).toBe(before.ownership_token_version + 1);
      expect([after.ownership_method, after.ownership_challenge]).toEqual(["file", published]);
      expect((yield* authorize(site.id, token)).site.access_email).toBe(NEXT.email);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps the stored proof of the site", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("proof.example.com");
      const before = yield* siteOf(verified.siteId);
      yield* use(yield* sensitiveLink(verified.siteId, verified.sessionToken, NEXT));
      const after = yield* siteOf(verified.siteId);
      expect(after.ownership_challenge).toBe(before.ownership_challenge);
      expect(after.ownership_token_version).toBe(before.ownership_token_version + 1);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the queued confirmation of a channel, and that of a new channel", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { verified } = yield* verifiedBrowserSite("channels.example.com");
      const { siteId } = verified;
      const queued = yield* addEmail(siteId, verified.sessionToken, "alerts@example.com");
      const owner = yield* use(yield* sensitiveLink(siteId, verified.sessionToken, NEXT));
      expect(yield* deliverChannelEmail(queued)).toBe("sent");
      expect((yield* verifyEmailChannel(yield* lastLink)).status).toBe("verified");
      const added = yield* addEmail(siteId, owner.sessionToken, "more@example.org");
      expect(yield* deliverChannelEmail(added)).toBe("sent");
      expect((yield* verifyEmailChannel(yield* lastLink)).status).toBe("verified");
      const channels = yield* (yield* Monitoring).channels(siteId);
      expect(Arr.every(channels, (channel) => channel.status === "verified")).toBe(true);
    }).pipe(Effect.provide(flowLayer)),
  );
});
