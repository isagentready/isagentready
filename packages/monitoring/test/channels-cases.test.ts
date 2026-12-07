/**
 * The decisions of the channel functions, each with the input that changes
 * it: request checks, webhook answers, deletion, recovery and the checks
 * of a queued channel e-mail. A mutation sample showed these cases missing.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import {
  type ChannelEmailMessage,
  confirmRecovery,
  createChannel,
  deleteChannel,
  deliverChannelEmail,
  requestRecovery,
} from "../src/Channels.ts";
import { MonitoringConfig } from "../src/Services.ts";
import { authorizeManagementToken } from "../src/Sites.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

const HOOK = "https://receiver.example/hook";

const allowHttp = Layer.succeed(MonitoringConfig, {
  baseUrl: "https://isagentready.test",
  allowHttpWebhooks: true,
});

/** A verified site at day 10 and its management actor. */
const owner = (domain: string) =>
  Effect.gen(function* () {
    const setup = yield* verifiedSite(domain);
    yield* TestClock.setTime(10 * DAY);
    const { actor } = yield* authorizeManagementToken({
      siteId: setup.site.id,
      token: setup.token,
      requirement: "current",
    });
    return { ...setup, actor };
  });

/** Inserts a channel row and returns it. */
const insertChannel = (
  siteId: string,
  kind: "email" | "webhook",
  target: string,
  status: "pending" | "verified",
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = uuidV4Unsafe();
    yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
        status, secret_version, access_managed, verified_at, inserted_at, updated_at)
      VALUES (${id}, ${siteId}, ${uuidV4Unsafe()}, ${kind}, ${target}, ${target}, ${status}, 1, 0,
        ${status === "verified" ? 1 : null}, 1, 1)`;
    return id;
  });

const message = (
  fields: Partial<ChannelEmailMessage> & Pick<ChannelEmailMessage, "siteId" | "channelId">,
): ChannelEmailMessage => ({
  purpose: "verification",
  channelUpdatedAt: 1,
  ownershipTokenVersion: 1,
  outboxId: null,
  ...fields,
});

describe("Channel requests", () => {
  it.effect("refuses a bad request id, an unknown kind and a URL that is not web", () =>
    Effect.gen(function* () {
      const { site, actor } = yield* owner("requests.example.com");
      const create = (body: Record<string, unknown>) =>
        Effect.flip(createChannel({ actor, siteId: site.id, body }));
      const valid = { request_id: uuidV4Unsafe(), kind: "webhook", target: HOOK };
      expect(yield* create({ ...valid, request_id: "x" })).toMatchObject({
        field: "request_id",
        code: "invalid",
      });
      expect(yield* create({ ...valid, kind: "sms" })).toMatchObject({
        field: "kind",
        code: "invalid",
      });
      expect(yield* create({ ...valid, target: "ftp://receiver.example/x" })).toMatchObject({
        field: "target",
        code: "invalid_url",
      });
    }).pipe(Effect.provide(Layer.merge(flowLayer, allowHttp))),
  );

  it.effect("refuses a new channel of a paused site with the ownership code", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site, actor } = yield* owner("paused-channel.example.com");
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site.id}`;
      const body = { request_id: uuidV4Unsafe(), kind: "email", target: "a@example.com" };
      expect(yield* Effect.flip(createChannel({ actor, siteId: site.id, body }))).toMatchObject({
        field: "monitored_site_id",
        code: "ownership_not_verified",
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps a webhook pending on a 404 and signs the time in seconds", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { site, actor } = yield* owner("hook-404.example.com");
      yield* Ref.set(harness.replies, new Map([[HOOK, [{ status: 404 }]]]));
      const body = { request_id: uuidV4Unsafe(), kind: "webhook", target: HOOK };
      const created = yield* createChannel({ actor, siteId: site.id, body });
      expect(created.channel.status).toBe("pending");
      const [request] = yield* Ref.get(harness.requests);
      const headers = new Map(request?.options?.headers ?? []);
      expect(headers.get("x-isagentready-timestamp")).toBe(`${(10 * DAY) / 1000}`);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("deletes only the named channel", () =>
    Effect.gen(function* () {
      const { site, actor } = yield* owner("delete-one.example.com");
      const first = yield* insertChannel(site.id, "email", "first@example.com", "verified");
      const second = yield* insertChannel(site.id, "webhook", HOOK, "verified");
      yield* deleteChannel({ actor, siteId: site.id, channelId: second });
      const monitoring = yield* Monitoring;
      const left = yield* monitoring.channels(site.id);
      expect(Arr.map(left, (channel) => channel.id)).toEqual([first]);
      // The event names the deleted channel.
      const [event] = yield* monitoring.events(site.id);
      expect(event?.data).toMatchObject({ action: "removed", delivery_method: "webhook" });
      expect(
        (yield* Effect.flip(deleteChannel({ actor, siteId: site.id, channelId: uuidV4Unsafe() })))
          ._tag,
      ).toBe("@isagentready/monitoring/NotFound");
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Recovery", () => {
  it.effect("sends no recovery link without a verified e-mail channel", () =>
    Effect.gen(function* () {
      const { site } = yield* owner("no-recovery.example.com");
      expect(yield* requestRecovery(site.id)).toBeNull();
      const pending = yield* insertChannel(site.id, "email", "p@example.com", "pending");
      expect(yield* requestRecovery(site.id)).toBeNull();
      // A queued recovery e-mail of a channel that is not verified sends nothing.
      expect(
        yield* deliverChannelEmail(
          message({ purpose: "recovery", siteId: site.id, channelId: pending }),
        ),
      ).toBe("stale");
      expect(yield* Ref.get((yield* Harness).mail)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses a bad token and a paused site", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* owner("recovery-paused.example.com");
      yield* insertChannel(site.id, "email", "owner@example.com", "verified");
      expect((yield* Effect.flip(confirmRecovery("v1.bad")))._tag).toBe(
        "@isagentready/monitoring/AccessDenied",
      );
      const queued = yield* requestRecovery(site.id);
      if (queued === null) {
        return yield* Effect.die("no recovery message");
      }
      yield* deliverChannelEmail(queued);
      const text = (yield* Ref.get(harness.mail))[0]?.text ?? "";
      const link = decodeURIComponent(/[?#]token=([^\s]+)/.exec(text)?.[1] ?? "");
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site.id}`;
      expect((yield* Effect.flip(confirmRecovery(link)))._tag).toBe(
        "@isagentready/monitoring/AccessDenied",
      );
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Queued channel e-mail", () => {
  it.effect("mails the named e-mail channel of the current site version only", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { site } = yield* owner("queued.example.com");
      yield* insertChannel(site.id, "email", "first@example.com", "pending");
      const second = yield* insertChannel(site.id, "email", "second@example.com", "pending");
      const hook = yield* insertChannel(site.id, "webhook", HOOK, "pending");
      const send = (fields: Partial<ChannelEmailMessage>) =>
        deliverChannelEmail(message({ siteId: site.id, channelId: second, ...fields }));
      expect(yield* send({ ownershipTokenVersion: 2 })).toBe("stale");
      expect(yield* send({ channelId: hook })).toBe("stale");
      expect(yield* send({ channelUpdatedAt: 2 })).toBe("stale");
      expect(yield* send({})).toBe("sent");
      expect(Arr.map(yield* Ref.get(harness.mail), (mail) => mail.to)).toEqual([
        "second@example.com",
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );
});
