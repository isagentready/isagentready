/**
 * The rules of the alert channels.
 * They cover the receiver of a webhook, the confirmation link of an e-mail channel
 * and the rotation of a secret. They also cover the recovery of the management token.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import {
  confirmRecovery,
  createChannel,
  deleteChannel,
  deliverChannelEmail,
  requestRecovery,
  rotateWebhookSecret,
  verifyEmailChannel,
} from "../src/Channels.ts";
import { alertsUpdatedEvent } from "../src/EventData.ts";
import { deriveChallenge } from "../src/Ownership.ts";
import { recheckOwnership } from "../src/OwnershipChecks.ts";
import { MonitoringSecrets } from "../src/Secrets.ts";
import { ConfirmationLimiter, MonitoringConfig, Throttle } from "../src/Services.ts";
import { authorizeManagementToken } from "../src/Sites.ts";
import { signLink } from "../src/Tokens.ts";
import { encodedChannelSecret, signedEvent } from "../src/Webhook.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

const NOW = 10 * DAY;
const HOOK = "https://receiver.example/hook";
const UNKNOWN = "00000000-0000-4000-8000-000000000000";
const notFound = { _tag: "@isagentready/monitoring/NotFound" };
const invalidLink = { reason: "invalid_or_expired" };

/** A verified site at day 10 and the actor of its management token. */
const owner = (domain: string) =>
  Effect.gen(function* () {
    const setup = yield* verifiedSite(domain);
    yield* TestClock.setTime(NOW);
    const { actor } = yield* authorizeManagementToken({
      siteId: setup.site.id,
      token: setup.token,
      requirement: "current",
    });
    return { ...setup, actor, siteId: setup.site.id };
  });

type Owner = Effect.Success<ReturnType<typeof owner>>;

const add = ({ actor, siteId }: Owner, kind: string, target: string) =>
  createChannel({ actor, siteId, body: { request_id: uuidV4Unsafe(), kind, target } });

/** The answer of the webhook receiver. */
const receiver = (reply: { readonly status: number } | { readonly fail: "timeout" }) =>
  Effect.gen(function* () {
    yield* Ref.set((yield* Harness).replies, new Map([[HOOK, [reply]]]));
  });

const lastRequest = Effect.gen(function* () {
  return (yield* Ref.get((yield* Harness).requests)).at(-1);
});

const channelsOf = (siteId: string) =>
  Effect.gen(function* () {
    return yield* (yield* Monitoring).channels(siteId);
  });

/** Replaces the management token, as a recovery does. */
const replaceToken = (siteId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE monitored_sites SET management_token_digest = ${new Uint8Array(32)}
      WHERE id = ${siteId}`;
  });

/** The link of the last e-mail. */
const lastLink = Effect.gen(function* () {
  const text = (yield* Ref.get((yield* Harness).mail)).at(-1)?.text ?? "";
  return decodeURIComponent(/[?#]token=([^\s]+)/.exec(text)?.[1] ?? "");
});

describe("Channel request", () => {
  it.effect("refuses a wrong shape and a bad address before a write", () =>
    Effect.gen(function* () {
      const site = yield* owner("channel-input.example.com");
      const { actor, siteId } = site;
      const valid = { request_id: uuidV4Unsafe(), kind: "email", target: "a@example.com" };
      for (const body of [
        "text",
        { ...valid, target: 7 },
        { ...valid, target: Str.repeat(2049)("a") },
        { kind: "email", target: "a@example.com" },
      ]) {
        expect(yield* Effect.flip(createChannel({ actor, siteId, body }))).toMatchObject({
          field: "params",
          code: "invalid_params",
        });
      }
      expect(yield* Effect.flip(add(site, "email", "no at sign"))).toMatchObject({
        field: "target",
        code: "invalid_email",
      });
      expect(yield* channelsOf(siteId)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("takes a confirmation unit only for a new e-mail channel", () =>
    Effect.gen(function* () {
      const units = yield* Ref.make(0);
      const change = (step: number) => Ref.update(units, (count) => count + step);
      const site = yield* owner("channel-units.example.com");
      const create = (kind: string, target: string, requestId = uuidV4Unsafe()) =>
        createChannel({
          actor: site.actor,
          siteId: site.siteId,
          body: { request_id: requestId, kind, target },
        }).pipe(
          Effect.provideService(ConfirmationLimiter, {
            take: () => Effect.as(change(1), { giveBack: change(-1) }),
          }),
        );
      const requestId = uuidV4Unsafe();
      yield* create("email", "a@example.com", requestId);
      yield* create("email", "a@example.com", requestId);
      yield* create("webhook", HOOK);
      expect(yield* Ref.get(units)).toBe(1);
      for (const index of Arr.range(1, 8)) {
        yield* create("email", `a${index}@example.com`);
      }
      expect(yield* Effect.flip(create("email", "last@example.com"))).toMatchObject({
        reason: "channel_limit_exceeded",
      });
      expect(yield* Ref.get(units)).toBe(9);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("names the target for a receiver that is no web address", () =>
    Effect.gen(function* () {
      const site = yield* owner("channel-target.example.com");
      const refused = (target: string, allowHttpWebhooks: boolean) =>
        add(site, "webhook", target).pipe(
          Effect.provideService(MonitoringConfig, {
            baseUrl: "https://isagentready.com",
            allowHttpWebhooks,
          }),
          Effect.flip,
        );
      const invalid = { field: "target", code: "invalid_url" };
      expect(yield* refused("no url", false)).toMatchObject(invalid);
      expect(yield* refused("http://receiver.example/hook", false)).toMatchObject({
        field: "target",
        code: "not_https",
      });
      expect(yield* refused("ftp://receiver.example/hook", true)).toMatchObject(invalid);
      expect(yield* refused("https://private.example/hook", false)).toMatchObject({
        field: "target",
        code: "not_allowed",
      });
      expect(yield* channelsOf(site.siteId)).toEqual([]);
      // Only a test setup permits a receiver without TLS.
      const { channel } = yield* add(site, "webhook", "http://receiver.example/hook").pipe(
        Effect.provideService(MonitoringConfig, {
          baseUrl: "https://isagentready.com",
          allowHttpWebhooks: true,
        }),
      );
      expect(channel.target).toBe("http://receiver.example/hook");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("adds no channel after the ownership expired or a recovery replaced the token", () =>
    Effect.gen(function* () {
      const replaced = yield* owner("channel-replaced.example.com");
      yield* replaceToken(replaced.siteId);
      expect((yield* Effect.flip(add(replaced, "email", "a@example.com")))._tag).toBe(
        "@isagentready/monitoring/StateConflict",
      );
      const expired = yield* owner("channel-expired.example.com");
      yield* TestClock.setTime(100 * DAY);
      expect(yield* Effect.flip(add(expired, "email", "a@example.com"))).toMatchObject({
        field: "monitored_site_id",
        code: "ownership_not_verified",
      });
      expect(yield* channelsOf(replaced.siteId)).toEqual([]);
      expect(yield* channelsOf(expired.siteId)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Webhook receiver check", () => {
  it.effect("sends a signed verification event with the channel id", () =>
    Effect.gen(function* () {
      const site = yield* owner("hook-event.example.com");
      yield* receiver({ status: 200 });
      const { channel, webhookSecret } = yield* add(site, "webhook", HOOK);
      const { webhookKey } = yield* MonitoringSecrets;
      expect(webhookSecret).toBe(yield* encodedChannelSecret(webhookKey, channel));
      const expected = yield* signedEvent({
        eventId: channel.id,
        kind: "verification",
        payload: { channel_id: channel.id },
        channel,
        key: webhookKey,
        unixSeconds: NOW / 1000,
      });
      expect(yield* lastRequest).toMatchObject({
        url: HOOK,
        method: "POST",
        options: { body: expected.body, headers: expected.headers, readResponseBody: false },
      });
      expect(expected.body).toBe(
        `{"channel_id":"${channel.id}","event":"verification","event_id":"${channel.id}"}`,
      );
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("verifies on 200 to 299, disables on 410 and waits on another answer", () =>
    Effect.gen(function* () {
      const site = yield* owner("hook-status.example.com");
      const { actor, siteId } = site;
      yield* receiver({ status: 500 });
      const channelId = (yield* add(site, "webhook", HOOK)).channel.id;
      const statusAfter = (reply: Parameters<typeof receiver>[0]) =>
        Effect.gen(function* () {
          yield* receiver(reply);
          const { channel } = yield* rotateWebhookSecret({ actor, siteId, channelId });
          return channel.status;
        });
      const statuses = yield* Effect.forEach([199, 200, 299, 300, 409, 410, 411], (status) =>
        statusAfter({ status }),
      );
      expect(statuses).toEqual([
        "pending",
        "verified",
        "verified",
        "pending",
        "pending",
        "disabled",
        "pending",
      ]);
      expect(yield* statusAfter({ fail: "timeout" })).toBe("pending");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("rotates only a webhook of the site, and only for the current token", () =>
    Effect.gen(function* () {
      const site = yield* owner("hook-rotate.example.com");
      const other = yield* owner("hook-rotate-other.example.com");
      yield* receiver({ status: 200 });
      const hook = (yield* add(site, "webhook", HOOK)).channel;
      const email = (yield* add(site, "email", "a@example.com")).channel;
      const rotate = (from: Owner, channelId: unknown) =>
        rotateWebhookSecret({ actor: from.actor, siteId: from.siteId, channelId });
      const { channel, webhookSecret } = yield* rotate(site, hook.id);
      expect(channel.secret_version).toBe(2);
      expect(webhookSecret).toBe(
        yield* encodedChannelSecret((yield* MonitoringSecrets).webhookKey, channel),
      );
      for (const id of [email.id, UNKNOWN, "x", 7]) {
        expect(yield* Effect.flip(rotate(site, id))).toMatchObject(notFound);
      }
      expect(yield* Effect.flip(rotate(other, hook.id))).toMatchObject(notFound);
      yield* replaceToken(site.siteId);
      expect(yield* Effect.flip(rotate(site, hook.id))).toMatchObject(notFound);
      expect(
        Arr.map(yield* channelsOf(site.siteId), (row) => [row.id, row.secret_version]),
      ).toEqual(
        expect.arrayContaining([
          [hook.id, 2],
          [email.id, 1],
        ]),
      );
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Channel deletion", () => {
  it.effect("deletes the named channel and records the add and the removal of it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const site = yield* owner("delete-named.example.com");
      const { actor, siteId } = site;
      const first = (yield* add(site, "email", "a@example.com")).channel;
      const second = (yield* add(site, "email", "b@example.com")).channel;
      yield* deleteChannel({ actor, siteId, channelId: second.id });
      expect(Arr.map(yield* channelsOf(siteId), (channel) => channel.id)).toEqual([first.id]);
      const events = yield* sql<{ readonly event_key: string }>`SELECT event_key
        FROM monitoring_events WHERE monitored_site_id = ${siteId} AND kind = 'alerts_updated'`;
      const key = (channel: typeof first, action: "added" | "removed") =>
        Effect.map(
          alertsUpdatedEvent({ ...channel, id: channel.request_id }, action),
          (event) => event.eventKey,
        );
      const expected = [
        yield* key(first, "added"),
        yield* key(second, "added"),
        yield* key(second, "removed"),
      ];
      expect(new Set(Arr.map(events, (event) => event.event_key))).toEqual(new Set(expected));
      expect(events).toHaveLength(expected.length);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps the channel for a malformed id and for a replaced token", () =>
    Effect.gen(function* () {
      const site = yield* owner("delete-refused.example.com");
      const { actor, siteId } = site;
      const { id } = (yield* add(site, "email", "a@example.com")).channel;
      expect(yield* Effect.flip(deleteChannel({ actor, siteId, channelId: 7 }))).toMatchObject(
        notFound,
      );
      yield* replaceToken(siteId);
      expect(yield* Effect.flip(deleteChannel({ actor, siteId, channelId: id }))).toMatchObject(
        notFound,
      );
      expect(Arr.map(yield* channelsOf(siteId), (channel) => channel.id)).toEqual([id]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Confirmation link of an e-mail channel", () => {
  it.effect("confirms the named channel for one day", () =>
    Effect.gen(function* () {
      const site = yield* owner("confirm-day.example.com");
      const created = yield* add(site, "email", "a@example.com");
      if (created.email === null) {
        return yield* Effect.die("no confirmation message");
      }
      yield* deliverChannelEmail(created.email);
      const link = yield* lastLink;
      yield* TestClock.adjust(DAY);
      expect(yield* Effect.flip(verifyEmailChannel(link))).toMatchObject(invalidLink);
      yield* TestClock.setTime(NOW + DAY - 1);
      expect(yield* verifyEmailChannel(link)).toMatchObject({
        id: created.channel.id,
        status: "verified",
        verified_at: NOW + DAY - 1,
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses a signed link that names no confirmed e-mail channel of the site", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const site = yield* owner("confirm-refused.example.com");
      const other = yield* owner("confirm-other.example.com");
      yield* receiver({ status: 200 });
      const email = (yield* add(site, "email", "a@example.com")).channel;
      const hook = (yield* add(site, "webhook", HOOK)).channel;
      // A confirmed channel of the site does not confirm another id.
      const confirmed = (yield* add(site, "email", "b@example.com")).channel;
      yield* sql`UPDATE monitoring_channels SET status = 'verified', verified_at = 1 WHERE id = ${confirmed.id}`;
      const { linkKeys } = yield* MonitoringSecrets;
      const refused = (subject: string, version = 1) =>
        Effect.gen(function* () {
          const link = yield* signLink(linkKeys, {
            purpose: "channel_verification",
            subject,
            version,
            expiresAt: NOW + 1,
          });
          return yield* Effect.flip(verifyEmailChannel(link));
        });
      for (const subject of [
        site.siteId,
        `${site.siteId}/${UNKNOWN}`,
        // A verified webhook has another confirmation.
        `${site.siteId}/${hook.id}`,
      ]) {
        expect(yield* refused(subject)).toMatchObject(invalidLink);
      }
      // The version of the link is not the version of the channel.
      expect(yield* refused(`${site.siteId}/${email.id}`, 2)).toMatchObject(invalidLink);
      yield* sql`UPDATE monitoring_channels SET status = 'disabled' WHERE id = ${email.id}`;
      expect(yield* refused(`${site.siteId}/${email.id}`)).toMatchObject(invalidLink);
      yield* sql`UPDATE monitoring_channels SET status = 'verified', verified_at = 1 WHERE id = ${email.id}`;
      expect(yield* refused(`${other.siteId}/${email.id}`)).toMatchObject(invalidLink);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Recovery of the management token", () => {
  /** A site with one verified e-mail channel. */
  const recoverable = (domain: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const site = yield* owner(domain);
      const { id } = (yield* add(site, "email", "owner@example.com")).channel;
      yield* sql`UPDATE monitoring_channels SET status = 'verified', verified_at = 1 WHERE id = ${id}`;
      return { ...site, channelId: id };
    });

  it.effect("asks for one message per 5 minutes for a channel and a token version", () =>
    Effect.gen(function* () {
      const { siteId, channelId } = yield* recoverable("recovery-window.example.com");
      const asked = yield* Ref.make<ReadonlyArray<readonly [string, number]>>([]);
      const request = (admitted: boolean) =>
        requestRecovery(siteId).pipe(
          Effect.provideService(Throttle, {
            admit: (key, windowMs) =>
              Effect.as(
                Ref.update(asked, (list) => [...list, [key, windowMs] as const]),
                admitted,
              ),
          }),
        );
      expect(yield* request(true)).toEqual({
        purpose: "recovery",
        siteId,
        channelId,
        channelUpdatedAt: NOW,
        ownershipTokenVersion: 1,
        outboxId: null,
      });
      expect(yield* request(false)).toBeNull();
      const window = [`monitoring-recovery:${siteId}:${channelId}:${NOW}:1`, 300_000];
      expect(yield* Ref.get(asked)).toEqual([window, window]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("queues nothing for a bad id, a paused site or an expired ownership", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { siteId } = yield* recoverable("recovery-state.example.com");
      expect(yield* requestRecovery("x")).toBeNull();
      expect(yield* requestRecovery(7)).toBeNull();
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${siteId}`;
      expect(yield* requestRecovery(siteId)).toBeNull();
      yield* sql`UPDATE monitored_sites SET status = 'verified', ownership_expires_at = ${NOW}
        WHERE id = ${siteId}`;
      expect(yield* requestRecovery(siteId)).toBeNull();
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the link only to the access address, and never to a webhook", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const site = yield* owner("recovery-target.example.com");
      const { siteId } = site;
      yield* receiver({ status: 200 });
      const hook = (yield* add(site, "webhook", HOOK)).channel;
      expect(hook.status).toBe("verified");
      const request = requestRecovery(siteId).pipe(
        Effect.provideService(Throttle, { admit: () => Effect.succeed(true) }),
      );
      expect(yield* request).toBeNull();

      const { id } = (yield* add(site, "email", "team@example.com")).channel;
      yield* sql`UPDATE monitoring_channels SET status = 'verified', verified_at = 1 WHERE id = ${id}`;
      expect(yield* request).toMatchObject({ channelId: id });
      // The site now has an access address, and that address has no channel.
      yield* sql`UPDATE monitored_sites SET access_email = 'owner@example.com',
        access_email_key = 'owner@example.com', access_email_digest = ${new Uint8Array(32)},
        access_email_digest_key_id = 'k1' WHERE id = ${siteId}`;
      expect(yield* request).toBeNull();
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends no queued link after the ownership expired", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { siteId } = yield* recoverable("recovery-late.example.com");
      const message = yield* requestRecovery(siteId);
      if (message === null) {
        return yield* Effect.die("no recovery message");
      }
      yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${NOW} WHERE id = ${siteId}`;
      expect(yield* deliverChannelEmail(message)).toBe("stale");
      expect(yield* Ref.get((yield* Harness).mail)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  /** Requests, sends and reads the recovery link. */
  const recoveryLink = (siteId: string) =>
    Effect.gen(function* () {
      const message = yield* requestRecovery(siteId);
      if (message === null) {
        return yield* Effect.die("no recovery message");
      }
      yield* deliverChannelEmail(message);
      return yield* lastLink;
    });

  it.effect("accepts the link for 30 minutes while the ownership is current", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { siteId } = yield* recoverable("recovery-lifetime.example.com");
      const link = yield* recoveryLink(siteId);
      yield* TestClock.adjust(30 * 60_000);
      expect(yield* Effect.flip(confirmRecovery(link))).toMatchObject(invalidLink);
      yield* TestClock.setTime(NOW + 30 * 60_000 - 1);
      yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${NOW + 1} WHERE id = ${siteId}`;
      expect(yield* Effect.flip(confirmRecovery(link))).toMatchObject(invalidLink);
      yield* sql`UPDATE monitored_sites SET ownership_expires_at = ${20 * DAY} WHERE id = ${siteId}`;
      const recovered = yield* confirmRecovery(link);
      const authorized = yield* authorizeManagementToken({
        siteId,
        token: recovered.managementToken,
        requirement: "current",
      });
      expect(authorized.site.ownership_token_version).toBe(2);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses a signed link of another version or of an unknown site", () =>
    Effect.gen(function* () {
      const { siteId } = yield* recoverable("recovery-version.example.com");
      const { linkKeys } = yield* MonitoringSecrets;
      for (const [subject, version] of [
        [siteId, 2],
        [UNKNOWN, 1],
      ] as const) {
        const link = yield* signLink(linkKeys, {
          purpose: "recovery",
          subject,
          version,
          expiresAt: NOW + 1,
        });
        expect(yield* Effect.flip(confirmRecovery(link))).toMatchObject(invalidLink);
      }
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps the stored proof, and stores a file proof for a site without one", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const stored = yield* recoverable("recovery-proof.example.com");
      yield* sql`UPDATE monitored_sites SET ownership_method = 'dns' WHERE id = ${stored.siteId}`;
      const kept = yield* confirmRecovery(yield* recoveryLink(stored.siteId));
      expect([kept.site.ownership_method, kept.site.ownership_challenge]).toEqual([
        "dns",
        stored.site.ownership_challenge,
      ]);

      const { siteId } = yield* recoverable("recovery-no-proof.example.com");
      yield* sql`UPDATE monitored_sites SET ownership_method = NULL, ownership_challenge = NULL
        WHERE id = ${siteId}`;
      // The proof file that the owner published for version 1 still counts after the recovery.
      const harness = yield* Harness;
      const { challengeKey } = yield* MonitoringSecrets;
      const published = yield* deriveChallenge(challengeKey, {
        kind: "site",
        id: siteId,
        version: 1,
      });
      const link = yield* recoveryLink(siteId);
      const { site } = yield* confirmRecovery(link);
      expect([site.ownership_method, site.ownership_token_version]).toEqual(["file", 2]);
      const file =
        "https://recovery-no-proof.example.com/.well-known/isagentready-verification.txt";
      yield* Ref.set(harness.replies, new Map([[file, [{ status: 200, body: published }]]]));
      expect(yield* recheckOwnership(siteId)).toMatchObject({ outcome: { kind: "verified" } });
    }).pipe(Effect.provide(flowLayer)),
  );
});
