/**
 * The rules of a subscription request.
 * They cover the accepted parameters, the signing key and the limit of 64.
 * They also cover the change by a concurrent request and the reuse of a callback check.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { OutboundTransport } from "@isagentready/outbound-transport";
import {
  checkSubscribe,
  listEvents,
  subscribe,
  subscriptionId,
  unsubscribe,
} from "../src/McpSubscriptions.ts";
import { DAY, type VerifiedSite, verifiedSite } from "./fixtures.ts";
import { CALLBACK, SECRET, subscribeParams, unsubscribeParams } from "./mcp-helpers.ts";
import { flowLayer, Harness } from "./support.ts";

const MINUTE = 60_000;
const OTHER_CALLBACK = "https://other.example/events";

const secretOf = (bytes: number, fill = 5): string =>
  `whsec_${Base64.encode(new Uint8Array(bytes).fill(fill))}`;

/** A verified site at day 10. Both callbacks echo the challenge. */
const owner = (domain: string) =>
  Effect.gen(function* () {
    const setup = yield* verifiedSite(domain);
    yield* TestClock.setTime(10 * DAY);
    yield* Ref.set(
      (yield* Harness).replies,
      new Map([
        [CALLBACK, [{ echo: true }]],
        [OTHER_CALLBACK, [{ echo: true }]],
      ]),
    );
    return setup;
  });

const requestCount = Effect.gen(function* () {
  return (yield* Ref.get((yield* Harness).requests)).length;
});

/** The parameters with another delivery object. */
const withDelivery = (siteId: string, delivery: unknown) => subscribeParams(siteId, { delivery });

const invalid = { reason: "invalid_params" };

/** Adds active subscriptions of the owner, each with its own callback URL. */
const fillSubscriptions = ({ site }: VerifiedSite, count: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* Effect.forEach(
      Arr.range(1, count),
      (index) =>
        sql`INSERT INTO mcp_event_subscriptions (id, monitored_site_id, event_name, callback_url,
            principal_digest, secret_ciphertext, expires_at, activated_at, verified_at, status, inserted_at, updated_at)
          VALUES (${uuidV4Unsafe()}, ${site.id}, 'monitoring.regression', ${`https://filler.example/${index}`},
            ${site.management_token_digest}, ${new Uint8Array(61)}, ${100 * DAY}, 0, 0, 'active', 0, 0)`,
      { discard: true },
    );
  });

describe("Subscription parameters", () => {
  it.effect("derives the id from the site, the token digest, the URL and the event", () =>
    Effect.gen(function* () {
      // The SHA-256 of the canonical JSON text, computed outside this code.
      expect(
        yield* subscriptionId({
          siteId: "00000000-0000-4000-8000-000000000001",
          tokenDigest: new Uint8Array(32).fill(0xab),
          url: CALLBACK,
          name: "monitoring.recovery",
        }),
      ).toBe("abe59b5c-5563-5ab6-aecf-d9d7628bca92");
    }),
  );

  it.effect("stores the named event and accepts an empty cursor and a `_meta` object", () =>
    Effect.gen(function* () {
      const { site, token } = yield* owner("rules-names.example.com");
      const sql = yield* SqlClient.SqlClient;
      const accepted = [
        subscribeParams(site.id, { name: "monitoring.recovery", cursor: null }),
        subscribeParams(site.id, { _meta: { progressToken: 1 } }),
        subscribeParams(site.id, { _meta: null }),
      ];
      for (const params of accepted) {
        yield* subscribe({ params, token });
      }
      expect(
        yield* sql`SELECT event_name FROM mcp_event_subscriptions ORDER BY event_name`,
      ).toEqual([{ event_name: "monitoring.recovery" }, { event_name: "monitoring.regression" }]);
      expect(
        yield* unsubscribe({ params: { ...unsubscribeParams(site.id), _meta: {} }, token }),
      ).toEqual({});
      expect(yield* sql`SELECT status FROM mcp_event_subscriptions ORDER BY event_name`).toEqual([
        { status: "active" },
        { status: "revoked" },
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses parameters of another shape before a request", () =>
    Effect.gen(function* () {
      const { site, token } = yield* owner("rules-shape.example.com");
      const url = (text: string) =>
        withDelivery(site.id, { mode: "webhook", url: text, secret: SECRET });
      const refused = [
        "text",
        subscribeParams(site.id, { arguments: { site_id: site.id, extra: 1 } }),
        subscribeParams(site.id, { arguments: { site_id: 7 } }),
        subscribeParams(site.id, { arguments: "text" }),
        subscribeParams(site.id, { _meta: "text" }),
        subscribeParams(site.id, { name: 7 }),
        withDelivery(site.id, "webhook"),
        withDelivery(site.id, { mode: 7, url: CALLBACK, secret: SECRET }),
        withDelivery(site.id, { mode: "webhook", url: CALLBACK, secret: SECRET, extra: 1 }),
        withDelivery(site.id, { mode: "webhook", url: 7, secret: SECRET }),
        url("https://user@agent.example/events"),
        url("https://:password@agent.example/events"),
      ];
      for (const params of refused) {
        expect(yield* Effect.flip(subscribe({ params, token }))).toMatchObject(invalid);
      }
      // An unknown event name of 255 bytes is valid text.
      expect(
        yield* Effect.flip(
          subscribe({ params: subscribeParams(site.id, { name: Str.repeat(255)("m") }), token }),
        ),
      ).toMatchObject({ reason: "event_not_found" });
      expect(yield* requestCount).toBe(0);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses the subscribe fields in an unsubscribe", () =>
    Effect.gen(function* () {
      const { site, token } = yield* owner("rules-unsubscribe.example.com");
      const base = unsubscribeParams(site.id);
      for (const params of [
        { ...base, ttlMs: 1 },
        { ...base, cursor: null },
        { ...base, delivery: { mode: "webhook", url: CALLBACK, secret: SECRET } },
      ]) {
        expect(yield* Effect.flip(unsubscribe({ params, token }))).toMatchObject(invalid);
      }
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("accepts a signing key of 24 to 64 bytes in base64 with the prefix only", () =>
    Effect.gen(function* () {
      const { site, token } = yield* owner("rules-key.example.com");
      const check = (secret: unknown) =>
        checkSubscribe({
          params: withDelivery(site.id, { mode: "webhook", url: CALLBACK, secret }),
          token,
        });
      yield* check(secretOf(24));
      yield* check(secretOf(64));
      const encoded = Str.slice(6)(secretOf(32));
      for (const secret of [
        undefined,
        7,
        encoded,
        `secret${encoded}`,
        secretOf(23),
        secretOf(65),
        // The padding is absent.
        Str.replace(/=+$/, "")(secretOf(32)),
        "whsec_****************************************",
      ]) {
        expect(yield* Effect.flip(check(secret))).toMatchObject(invalid);
      }
      expect(yield* requestCount).toBe(0);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("checks the request of `checkSubscribe` as `subscribe` does", () =>
    Effect.gen(function* () {
      const { site, token } = yield* owner("rules-check.example.com");
      expect(yield* checkSubscribe({ params: subscribeParams(site.id), token })).toBeUndefined();
      expect(
        (yield* Effect.flip(
          checkSubscribe({ params: subscribeParams(site.id), token: "iar_mgmt_wrong" }),
        ))._tag,
      ).toBe("@isagentready/monitoring/NotFound");
      expect(
        yield* Effect.flip(
          checkSubscribe({ params: subscribeParams(site.id, { ttlMs: 0 }), token }),
        ),
      ).toMatchObject(invalid);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Event catalog", () => {
  it.effect("refuses a cursor and an owner whose ownership expired", () =>
    Effect.gen(function* () {
      const { token } = yield* owner("rules-list.example.com");
      expect((yield* listEvents({ token, cursor: null })).events).toHaveLength(2);
      expect(yield* Effect.flip(listEvents({ token, cursor: "x" }))).toMatchObject(invalid);
      yield* TestClock.setTime(100 * DAY);
      expect((yield* Effect.flip(listEvents({ token })))._tag).toBe(
        "@isagentready/monitoring/NotFound",
      );
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("describes the input and the payload of an event as JSON Schema", () =>
    Effect.gen(function* () {
      const { token } = yield* owner("rules-schema.example.com");
      const { events } = yield* listEvents({ token });
      const text = { type: "string" };
      const schemas = {
        delivery: ["webhook"],
        inputSchema: {
          type: "object",
          properties: { site_id: { type: "string", format: "uuid" } },
          required: ["site_id"],
          additionalProperties: false,
        },
        payloadSchema: {
          type: "object",
          properties: {
            site_id: text,
            run_id: text,
            conclusion: text,
            severity: text,
            report_url: text,
          },
          required: ["site_id", "run_id", "conclusion", "severity", "report_url"],
          additionalProperties: false,
        },
      };
      expect(events).toMatchObject([schemas, schemas]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Subscription limit and concurrent requests", () => {
  it.effect("refuses the 65th subscription without a request and refreshes one of 64", () =>
    Effect.gen(function* () {
      const setup = yield* owner("rules-limit.example.com");
      const { site, token } = setup;
      yield* fillSubscriptions(setup, 63);
      yield* subscribe({ params: subscribeParams(site.id), token });
      const before = yield* requestCount;
      // No earlier check covers this URL, so only the limit prevents a request.
      const other = withDelivery(site.id, { mode: "webhook", url: OTHER_CALLBACK, secret: SECRET });
      expect(yield* Effect.flip(subscribe({ params: other, token }))).toMatchObject({
        reason: "subscription_limit",
      });
      expect(yield* requestCount).toBe(before);
      const refreshed = yield* subscribe({ params: subscribeParams(site.id), token });
      expect(refreshed["id"]).toBeTypeOf("string");
    }).pipe(Effect.provide(flowLayer)),
  );

  /** Subscribes while `change` runs between the callback check and the write. */
  const subscribeDuring = (
    { site, token }: VerifiedSite,
    change: Effect.Effect<unknown, unknown>,
    secret = SECRET,
  ) =>
    Effect.gen(function* () {
      const transport = yield* OutboundTransport;
      const params = withDelivery(site.id, { mode: "webhook", url: CALLBACK, secret });
      return yield* Effect.flip(subscribe({ params, token })).pipe(
        Effect.provideService(OutboundTransport, {
          ...transport,
          request: (url, method, options) =>
            Effect.tap(transport.request(url, method, options), () => Effect.orDie(change)),
        }),
      );
    });

  it.effect("names the limit when other requests filled it during the callback check", () =>
    Effect.gen(function* () {
      const context = yield* Effect.context<SqlClient.SqlClient>();
      const setup = yield* owner("rules-race-limit.example.com");
      const fill = fillSubscriptions(setup, 64).pipe(Effect.provideContext(context));
      expect(yield* subscribeDuring(setup, fill)).toMatchObject({ reason: "subscription_limit" });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("names a change when another request wrote the subscription first", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const setup = yield* owner("rules-race-change.example.com");
      yield* fillSubscriptions(setup, 63);
      yield* subscribe({ params: subscribeParams(setup.site.id), token: setup.token });
      // The site holds 64 active subscriptions. The subscription itself does not count.
      const touch = sql`UPDATE mcp_event_subscriptions SET updated_at = updated_at + 1
        WHERE callback_url = ${CALLBACK}`;
      expect(yield* subscribeDuring(setup, touch, secretOf(32, 9))).toMatchObject({
        reason: "changed",
      });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Callback check reuse and key rotation", () => {
  it.effect("reuses a check for another event of the same URL and key, for 5 minutes", () =>
    Effect.gen(function* () {
      const { site, token } = yield* owner("rules-reuse.example.com");
      yield* subscribe({ params: subscribeParams(site.id), token });
      expect(yield* requestCount).toBe(1);
      yield* subscribe({
        params: subscribeParams(site.id, { name: "monitoring.recovery" }),
        token,
      });
      expect(yield* requestCount).toBe(1);
      // Another URL with the same key proves nothing about this URL.
      const other = withDelivery(site.id, { mode: "webhook", url: OTHER_CALLBACK, secret: SECRET });
      yield* subscribe({ params: other, token });
      expect(yield* requestCount).toBe(2);
      // Exactly 5 minutes after the check, the receiver must answer again.
      yield* TestClock.adjust(5 * MINUTE);
      yield* subscribe({ params: subscribeParams(site.id), token });
      expect(yield* requestCount).toBe(3);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("checks the callback for a new key, also when another subscription holds the key", () =>
    Effect.gen(function* () {
      const { site, token } = yield* owner("rules-new-key.example.com");
      const newKey = { mode: "webhook", url: CALLBACK, secret: secretOf(32, 9) };
      yield* subscribe({ params: subscribeParams(site.id), token });
      yield* subscribe({
        params: subscribeParams(site.id, { name: "monitoring.recovery", delivery: newKey }),
        token,
      });
      expect(yield* requestCount).toBe(2);
      yield* subscribe({ params: withDelivery(site.id, newKey), token });
      expect(yield* requestCount).toBe(3);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("drops the previous key at the end of its 5 minutes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site, token } = yield* owner("rules-rotation.example.com");
      const previous = sql`SELECT previous_secret_ciphertext IS NULL AS no_key, previous_secret_expires_at
        FROM mcp_event_subscriptions`;
      const rotated = withDelivery(site.id, {
        mode: "webhook",
        url: CALLBACK,
        secret: secretOf(32, 9),
      });
      yield* subscribe({ params: subscribeParams(site.id), token });
      yield* subscribe({ params: rotated, token });
      expect(yield* previous).toEqual([
        { no_key: 0, previous_secret_expires_at: 10 * DAY + 5 * MINUTE },
      ]);
      const kept = yield* sql`SELECT previous_secret_ciphertext FROM mcp_event_subscriptions`;
      const dropped = [{ no_key: 1, previous_secret_expires_at: null }];
      yield* TestClock.adjust(5 * MINUTE);
      yield* subscribe({ params: rotated, token });
      expect(yield* previous).toEqual(dropped);
      // A key that expired some time ago does not come back.
      yield* sql`UPDATE mcp_event_subscriptions SET previous_secret_expires_at = ${10 * DAY},
        previous_secret_ciphertext = ${kept[0]?.["previous_secret_ciphertext"]}`;
      yield* subscribe({ params: rotated, token });
      expect(yield* previous).toEqual(dropped);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps no previous key when the stored key does not open", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site, token } = yield* owner("rules-broken-key.example.com");
      yield* subscribe({ params: subscribeParams(site.id), token });
      yield* sql`UPDATE mcp_event_subscriptions SET secret_ciphertext = ${new Uint8Array(61)}`;
      yield* subscribe({ params: subscribeParams(site.id), token });
      expect(
        yield* sql`SELECT previous_secret_ciphertext, previous_secret_expires_at FROM mcp_event_subscriptions`,
      ).toEqual([{ previous_secret_ciphertext: null, previous_secret_expires_at: null }]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("starts a new activation when the subscription expired or was revoked", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site, token } = yield* owner("rules-activation.example.com");
      const activated = sql`SELECT activated_at FROM mcp_event_subscriptions`;
      yield* subscribe({ params: subscribeParams(site.id, { ttlMs: MINUTE }), token });
      // The grant ends exactly at its expiry.
      yield* TestClock.adjust(MINUTE);
      yield* subscribe({ params: subscribeParams(site.id), token });
      expect(yield* activated).toEqual([{ activated_at: 10 * DAY + MINUTE }]);
      yield* unsubscribe({ params: unsubscribeParams(site.id), token });
      yield* TestClock.adjust(MINUTE);
      yield* subscribe({ params: subscribeParams(site.id), token });
      expect(yield* activated).toEqual([{ activated_at: 10 * DAY + 2 * MINUTE }]);
      // A grant that ended some time ago is not a refresh.
      yield* sql`UPDATE mcp_event_subscriptions SET expires_at = ${10 * DAY}`;
      yield* TestClock.adjust(MINUTE);
      yield* subscribe({ params: subscribeParams(site.id), token });
      expect(yield* activated).toEqual([{ activated_at: 10 * DAY + 3 * MINUTE }]);
    }).pipe(Effect.provide(flowLayer)),
  );
});
