/**
 * Port of the remaining cases of `events_test.exs` and
 * `events/delivery_test.exs`: the owner check before network work, the
 * lifetime of a grant, a failed callback check, and the outcomes of one
 * event delivery.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { deliverMcpEvent } from "../src/Deliveries.ts";
import { listEvents, subscribe, unsubscribe } from "../src/McpSubscriptions.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import {
  CALLBACK,
  queuedRegression,
  SECRET,
  subscribeParams,
  unsubscribeParams,
} from "./mcp-helpers.ts";
import { flowLayer, Harness } from "./support.ts";

const MINUTE = 60_000;

const echoCallback = Effect.gen(function* () {
  yield* Ref.set((yield* Harness).replies, new Map([[CALLBACK, [{ echo: true }]]]));
});

const requestCount = Effect.gen(function* () {
  return (yield* Ref.get((yield* Harness).requests)).length;
});

describe("Subscription checks before network work", () => {
  it.effect("refuses a wrong token, a lost ownership and bad input without a request", () =>
    Effect.gen(function* () {
      const { site, token } = yield* verifiedSite("mcp-owner.example.com");
      yield* TestClock.setTime(10 * DAY);
      yield* echoCallback;
      const refused = (params: unknown, presented: unknown) =>
        Effect.flip(subscribe({ params, token: presented }));
      expect((yield* refused(subscribeParams(site.id), "iar_mgmt_wrong"))._tag).toBe(
        "@isagentready/monitoring/NotFound",
      );
      for (const url of [
        "https://agent.example:99999/e",
        "https://user:pw@agent.example/e",
        "https://agent.example/e#part",
        `https://agent.example/${Str.repeat(2100)("a")}`,
      ]) {
        const params = {
          ...subscribeParams(site.id),
          delivery: { mode: "webhook", url, secret: SECRET },
        };
        expect(yield* refused(params, token)).toMatchObject({ reason: "invalid_params" });
      }
      for (const ttlMs of [0, -5, 1.5, "60000"]) {
        expect(yield* refused(subscribeParams(site.id, { ttlMs }), token)).toMatchObject({
          reason: "invalid_params",
        });
      }
      expect(yield* refused(subscribeParams(site.id, { cursor: "x" }), token)).toMatchObject({
        reason: "invalid_params",
      });
      // After the ownership expiry the owner is not current.
      yield* TestClock.setTime(100 * DAY);
      expect((yield* refused(subscribeParams(site.id), token))._tag).toBe(
        "@isagentready/monitoring/NotFound",
      );
      expect(yield* requestCount).toBe(0);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("grants 24 hours by default, at least one minute and at most 7 days", () =>
    Effect.gen(function* () {
      const { site, token } = yield* verifiedSite("mcp-ttl.example.com");
      yield* TestClock.setTime(10 * DAY);
      yield* echoCallback;
      const refreshBefore = (extra: Readonly<Record<string, unknown>>) =>
        Effect.map(
          subscribe({ params: subscribeParams(site.id, extra), token }),
          (result) => result["refreshBefore"],
        );
      expect(yield* refreshBefore({})).toBe("1970-01-12T00:00:00.000000Z");
      expect(yield* refreshBefore({ ttlMs: 10 })).toBe("1970-01-11T00:01:00.000000Z");
      expect(yield* refreshBefore({ ttlMs: 30 * DAY })).toBe("1970-01-18T00:00:00.000000Z");
      expect(yield* refreshBefore({ ttlMs: null })).toBe("1970-01-18T00:00:00.000000Z");
      expect(yield* refreshBefore({ ttlMs: 5 * MINUTE })).toBe("1970-01-11T00:05:00.000000Z");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps the active subscription when the callback check of a new key fails", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const sql = yield* SqlClient.SqlClient;
      const { site, token } = yield* verifiedSite("mcp-keep.example.com");
      yield* TestClock.setTime(10 * DAY);
      yield* echoCallback;
      const first = yield* subscribe({ params: subscribeParams(site.id), token });
      const before = yield* sql`SELECT id, status, secret_ciphertext FROM mcp_event_subscriptions`;
      yield* Ref.set(harness.replies, new Map([[CALLBACK, [{ status: 500 }]]]));
      const otherSecret = `whsec_${Base64.encode(new Uint8Array(32).fill(6))}`;
      const failed = yield* Effect.flip(
        subscribe({
          params: {
            ...subscribeParams(site.id),
            delivery: { mode: "webhook", url: CALLBACK, secret: otherSecret },
          },
          token,
        }),
      );
      expect(failed).toMatchObject({ reason: "http_5xx" });
      expect(yield* sql`SELECT id, status, secret_ciphertext FROM mcp_event_subscriptions`).toEqual(
        before,
      );
      expect(before).toMatchObject([{ id: first["id"], status: "active" }]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Event delivery outcomes", () => {
  it.effect("fails a client error at once and retries a server error", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const client = yield* queuedRegression("mcp-client.example.com");
      yield* Ref.set(harness.replies, new Map([[CALLBACK, [{ status: 400 }]]]));
      expect(yield* deliverMcpEvent({ deliveryId: client.deliveryId, attempt: 1 })).toEqual({
        kind: "done",
        status: "failed",
      });

      const server = yield* queuedRegression("mcp-server.example.com");
      yield* Ref.set(
        harness.replies,
        new Map([[CALLBACK, [{ status: 503 }, { fail: "timeout" }]]]),
      );
      expect(yield* deliverMcpEvent({ deliveryId: server.deliveryId, attempt: 1 })).toMatchObject({
        kind: "retry",
      });
      expect(yield* deliverMcpEvent({ deliveryId: server.deliveryId, attempt: 2 })).toMatchObject({
        kind: "retry",
      });
      // A private address is final.
      yield* Ref.set(harness.replies, new Map([[CALLBACK, [{ fail: "private" }]]]));
      expect(yield* deliverMcpEvent({ deliveryId: server.deliveryId, attempt: 3 })).toEqual({
        kind: "done",
        status: "failed",
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("skips the event after an unsubscribe without a request", () =>
    Effect.gen(function* () {
      const queued = yield* queuedRegression("mcp-revoked.example.com");
      expect(
        yield* unsubscribe({
          params: unsubscribeParams(queued.setup.site.id),
          token: queued.setup.token,
        }),
      ).toEqual({});
      const before = yield* requestCount;
      expect(yield* deliverMcpEvent({ deliveryId: queued.deliveryId, attempt: 1 })).toMatchObject({
        kind: "done",
      });
      expect(yield* requestCount).toBe(before);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("revokes a subscription whose signing key does not decrypt", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const queued = yield* queuedRegression(
        "mcp-tampered.example.com",
        new Uint8Array(64).fill(1),
      );
      expect(yield* deliverMcpEvent({ deliveryId: queued.deliveryId, attempt: 1 })).toEqual({
        kind: "done",
        status: "failed",
      });
      expect(yield* sql`SELECT status FROM mcp_event_subscriptions`).toEqual([
        { status: "revoked" },
      ]);
      expect(yield* requestCount).toBe(0);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("fails the event at the last permitted attempt", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const queued = yield* queuedRegression("mcp-last.example.com");
      yield* Ref.set(harness.replies, new Map([[CALLBACK, [{ status: 503 }]]]));
      expect(yield* deliverMcpEvent({ deliveryId: queued.deliveryId, attempt: 8 })).toEqual({
        kind: "done",
        status: "failed",
      });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Subscription limits and refreshes", () => {
  it.effect("accepts a callback URL of 2048 bytes and an event name of 255 bytes at most", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { site, token } = yield* verifiedSite("mcp-limits.example.com");
      yield* TestClock.setTime(10 * DAY);
      const prefix = "https://agent.example/";
      const url = (bytes: number) => `${prefix}${Str.repeat(bytes - prefix.length)("a")}`;
      yield* Ref.set(harness.replies, new Map([[url(2048), [{ echo: true }]]]));
      const withUrl = (bytes: number) => ({
        ...subscribeParams(site.id),
        delivery: { mode: "webhook", url: url(bytes), secret: SECRET },
      });
      const accepted = yield* subscribe({ params: withUrl(2048), token });
      expect(accepted["id"]).toBeTypeOf("string");
      expect(yield* Effect.flip(subscribe({ params: withUrl(2049), token }))).toMatchObject({
        reason: "invalid_params",
      });
      for (const name of ["", Str.repeat(256)("m")]) {
        expect(
          yield* Effect.flip(subscribe({ params: subscribeParams(site.id, { name }), token })),
        ).toMatchObject({ reason: "invalid_params" });
      }
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("lists two events with closed input and payload schemas", () =>
    Effect.gen(function* () {
      const { token } = yield* verifiedSite("mcp-catalog.example.com");
      yield* TestClock.setTime(10 * DAY);
      const { events } = yield* listEvents({ token });
      expect(events).toMatchObject([
        {
          name: "monitoring.regression",
          description: "Selected monitoring checks got worse for an owned site.",
          inputSchema: { additionalProperties: false, required: ["site_id"] },
          payloadSchema: { additionalProperties: false },
        },
        {
          name: "monitoring.recovery",
          description: "Selected monitoring checks recovered for an owned site.",
          inputSchema: { additionalProperties: false },
          payloadSchema: { additionalProperties: false },
        },
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps the activation and the previous key of a refresh as Elixir does", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site, token } = yield* verifiedSite("mcp-refresh.example.com");
      yield* TestClock.setTime(10 * DAY);
      yield* echoCallback;
      const row = sql<{
        readonly activated_at: number;
        readonly previous_secret_expires_at: number | null;
      }>`SELECT activated_at, previous_secret_expires_at FROM mcp_event_subscriptions`;
      yield* subscribe({ params: subscribeParams(site.id), token });
      // A refresh with the same key keeps the activation and sets no previous key.
      yield* TestClock.adjust(MINUTE);
      yield* subscribe({ params: subscribeParams(site.id), token });
      expect(yield* row).toEqual([{ activated_at: 10 * DAY, previous_secret_expires_at: null }]);
      // A new key keeps the old key for 5 minutes; a refresh with the new key keeps that window.
      const newSecret = `whsec_${Base64.encode(new Uint8Array(32).fill(8))}`;
      const rotated = {
        ...subscribeParams(site.id),
        delivery: { mode: "webhook", url: CALLBACK, secret: newSecret },
      };
      yield* subscribe({ params: rotated, token });
      const window = 10 * DAY + MINUTE + 5 * MINUTE;
      expect(yield* row).toEqual([{ activated_at: 10 * DAY, previous_secret_expires_at: window }]);
      yield* TestClock.adjust(MINUTE);
      yield* subscribe({ params: rotated, token });
      expect(yield* row).toEqual([{ activated_at: 10 * DAY, previous_secret_expires_at: window }]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("checks the callback again after 5 minutes", () =>
    Effect.gen(function* () {
      const { site, token } = yield* verifiedSite("mcp-cache.example.com");
      yield* TestClock.setTime(10 * DAY);
      yield* echoCallback;
      yield* subscribe({ params: subscribeParams(site.id), token });
      const first = yield* requestCount;
      yield* TestClock.adjust(4 * MINUTE);
      yield* subscribe({ params: subscribeParams(site.id), token });
      expect(yield* requestCount).toBe(first);
      yield* TestClock.adjust(2 * MINUTE);
      yield* subscribe({ params: subscribeParams(site.id), token });
      expect(yield* requestCount).toBe(first + 1);
    }).pipe(Effect.provide(flowLayer)),
  );
});
