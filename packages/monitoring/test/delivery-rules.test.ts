/**
 * The rules of an alert delivery.
 * They cover the effect of each answer on the delivery row and the wait of a message.
 * They also cover the content and the signatures of an MCP event.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { McpEvents } from "@isagentready/db/McpEvents";
import { Monitoring } from "@isagentready/db/Monitoring";
import { deliverEmail, deliverMcpEvent, deliverWebhook } from "../src/Deliveries.ts";
import { evaluateRun } from "../src/Evaluation.ts";
import { encryptSigningKey } from "../src/EventSecret.ts";
import { parseJson } from "../src/Json.ts";
import { standardSignature } from "../src/McpWebhook.ts";
import { MonitoringSecrets } from "../src/Secrets.ts";
import { channels, deliveryId, HOOK, runWithScan } from "./delivery-helpers.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { CALLBACK, KEY, queuedRegression } from "./mcp-helpers.ts";
import { flowLayer, Harness } from "./support.ts";

const NOW = 10 * DAY;

/** A site with one regression that waits in both channels. The clock stands at day 10. */
const queuedAlert = (domain: string) =>
  Effect.gen(function* () {
    const setup = yield* verifiedSite(domain);
    yield* channels(setup.site.id);
    const run = yield* runWithScan(setup, 2 * DAY, [["1.1", "fail"]]);
    const evaluated = yield* evaluateRun({ siteId: setup.site.id, runId: run.id });
    yield* TestClock.setTime(NOW);
    return {
      siteId: setup.site.id,
      runId: run.id,
      email: deliveryId(evaluated, "email"),
      webhook: deliveryId(evaluated, "webhook"),
    };
  });

const deliveryRow = (id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT status, attempts, last_error, delivered_at
      FROM monitoring_deliveries WHERE id = ${id}`;
    return rows[0];
  });

/** The body text of the newest request. */
const lastText = Effect.gen(function* () {
  const request = Arr.last(yield* Ref.get((yield* Harness).requests));
  const body = Option.getOrUndefined(request)?.options?.body;
  return typeof body === "string" ? body : "";
});

/** The JSON body of the newest request. */
const lastBody = Effect.flatMap(lastText, parseJson);

/** The value of a header of the newest request. */
const lastHeader = (name: string) =>
  Effect.gen(function* () {
    const request = Arr.last(yield* Ref.get((yield* Harness).requests));
    const headers = Option.getOrUndefined(request)?.options?.headers ?? [];
    return Option.getOrUndefined(Arr.findFirst(headers, ([key]) => key === name))?.[1] ?? "";
  });

describe("E-mail deliveries", () => {
  it.effect("sends the alert to the channel with the delivery id as the idempotency key", () =>
    Effect.gen(function* () {
      const { email } = yield* queuedAlert("mail-content.example.com");
      expect(yield* deliverEmail(email)).toEqual({ kind: "done", status: "delivered" });
      const mail = yield* Ref.get((yield* Harness).mail);
      expect(mail).toHaveLength(1);
      expect(mail[0]).toMatchObject({ to: "owner@example.com", idempotencyKey: email });
      expect(mail[0]?.subject).toContain("mail-content.example.com");
      expect(yield* deliveryRow(email)).toEqual({
        status: "delivered",
        attempts: 1,
        last_error: null,
        delivered_at: NOW,
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("records each failed attempt and waits longer after each one", () =>
    Effect.gen(function* () {
      const { email } = yield* queuedAlert("mail-wait.example.com");
      yield* Ref.set((yield* Harness).mailFailures, 5);
      const delays = [];
      for (const attempt of Arr.range(1, 4)) {
        const step = yield* deliverEmail(email);
        delays.push(step.kind === "retry" ? step.delaySeconds : step.status);
        expect(yield* deliveryRow(email)).toEqual({
          status: "pending",
          attempts: attempt,
          last_error: "email_delivery_failed",
          delivered_at: null,
        });
      }
      expect(delays).toEqual([30, 60, 120, 240]);
      expect(yield* deliverEmail(email)).toEqual({ kind: "done", status: "failed" });
      expect(yield* deliveryRow(email)).toEqual({
        status: "failed",
        attempts: 5,
        last_error: "email_delivery_failed",
        delivered_at: null,
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("ends at a failed send after stopped workers used up the attempts", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { email } = yield* queuedAlert("mail-over.example.com");
      const { mailFailures } = yield* Harness;
      yield* Ref.set(mailFailures, 1);
      yield* sql`UPDATE monitoring_deliveries SET attempts = 5 WHERE id = ${email}`;
      expect(yield* deliverEmail(email)).toEqual({ kind: "done", status: "failed" });
      // The mailer received the message and refused it.
      expect(yield* Ref.get(mailFailures)).toBe(0);
      expect(yield* deliveryRow(email)).toMatchObject({ status: "failed", attempts: 6 });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("waits for the lease of a live claim and ends an unknown delivery", () =>
    Effect.gen(function* () {
      const { email, webhook } = yield* queuedAlert("mail-lease.example.com");
      const monitoring = yield* Monitoring;
      yield* monitoring.claimDelivery(email, "email");
      yield* monitoring.claimDelivery(webhook, "webhook");
      const wait = { kind: "retry", delaySeconds: 120 };
      expect([yield* deliverEmail(email), yield* deliverWebhook(webhook)]).toEqual([wait, wait]);
      expect(yield* Ref.get((yield* Harness).mail)).toEqual([]);
      expect(yield* deliverEmail("00000000-0000-4000-8000-000000000000")).toEqual({
        kind: "done",
        status: "final",
      });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Webhook deliveries", () => {
  it.effect("records the outcome of each answer and keeps the channel", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const sql = yield* SqlClient.SqlClient;
      const { siteId, webhook } = yield* queuedAlert("hook-answers.example.com");
      /** The step and the row after one answer to the attempt after `attempts`. */
      const after = (
        attempts: number,
        reply:
          | { readonly status: number; readonly headers?: Readonly<Record<string, string>> }
          | { readonly fail: "timeout" },
      ) =>
        Effect.gen(function* () {
          yield* sql`UPDATE monitoring_deliveries SET status = 'pending', attempts = ${attempts},
            last_error = NULL, delivered_at = NULL WHERE id = ${webhook}`;
          yield* Ref.set(harness.replies, new Map([[HOOK, [reply]]]));
          const step = yield* deliverWebhook(webhook);
          const row = yield* deliveryRow(webhook);
          return [
            step.kind === "retry" ? step.delaySeconds : step.status,
            row?.["status"],
            row?.["last_error"],
          ];
        });
      expect(yield* after(0, { status: 204 })).toEqual(["delivered", "delivered", null]);
      expect(yield* after(0, { status: 400 })).toEqual(["failed", "failed", "permanent_response"]);
      expect(yield* after(0, { status: 500 })).toEqual([30, "pending", "retryable_response"]);
      expect(yield* after(0, { status: 429, headers: { "retry-after": "45" } })).toEqual([
        45,
        "pending",
        "retryable_response",
      ]);
      expect(yield* after(2, { fail: "timeout" })).toEqual([120, "pending", "transport_failed"]);
      expect(yield* after(6, { status: 500 })).toEqual([1920, "pending", "retryable_response"]);
      expect(yield* after(7, { status: 500 })).toEqual(["failed", "failed", "retryable_response"]);
      expect(yield* after(7, { fail: "timeout" })).toEqual([
        "failed",
        "failed",
        "transport_failed",
      ]);
      // Workers that stopped after their claim used up the attempts.
      expect(yield* after(9, { status: 500 })).toEqual(["failed", "failed", "retryable_response"]);
      const verified = yield* (yield* Monitoring).channels(siteId);
      expect(Arr.map(verified, (channel) => channel.status)).toEqual(["verified", "verified"]);
      expect(yield* after(0, { status: 410 })).toEqual(["failed", "failed", "receiver_gone"]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the alert id, the kind and the payload", () =>
    Effect.gen(function* () {
      const { siteId, runId, webhook } = yield* queuedAlert("hook-body.example.com");
      yield* deliverWebhook(webhook);
      const [alert] = yield* (yield* Monitoring).alertsForRuns(siteId, [runId]);
      expect(yield* lastBody).toMatchObject({
        event: "regression",
        event_id: alert?.id,
        run_id: runId,
        conclusion: "failure",
      });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("MCP event deliveries", () => {
  /** Makes the delivery pending again, as before its first claim. */
  const reopen = (id: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE mcp_event_deliveries SET status = 'pending', updated_at = inserted_at
        WHERE id = ${id}`;
    });

  it.effect("sends the event name, the time and the public result of the run", () =>
    Effect.gen(function* () {
      const { setup, deliveryId: id } = yield* queuedRegression("mcp-body.example.com");
      yield* Ref.set((yield* Harness).replies, new Map([[CALLBACK, [{ status: 200 }]]]));
      const sql = yield* SqlClient.SqlClient;
      const alerts = yield* sql<{ id: string; run_id: string }>`SELECT id, run_id
        FROM monitoring_alerts`;
      yield* sql`UPDATE monitoring_alerts SET inserted_at = ${2 * DAY + 5}`;
      expect(yield* deliverMcpEvent({ deliveryId: id, attempt: 1 })).toEqual({
        kind: "done",
        status: "delivered",
      });
      expect(yield* lastBody).toEqual({
        eventId: alerts[0]?.id,
        name: "monitoring.regression",
        timestamp: "1970-01-03T00:00:00.005000Z",
        data: {
          site_id: setup.site.id,
          run_id: alerts[0]?.run_id,
          conclusion: "failure",
          severity: "critical",
          report_url: "https://isagentready.test/en/scan/mcp-body.example.com",
        },
        cursor: null,
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("classifies each status and waits longer after each attempt", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { deliveryId: id } = yield* queuedRegression("mcp-status.example.com");
      const after = (attempt: number, status: number) =>
        Effect.gen(function* () {
          yield* reopen(id);
          yield* Ref.set(harness.replies, new Map([[CALLBACK, [{ status }]]]));
          const step = yield* deliverMcpEvent({ deliveryId: id, attempt });
          const row = Option.getOrUndefined(yield* (yield* McpEvents).getDelivery(id));
          return [step.kind === "retry" ? step.delaySeconds : step.status, row?.status];
        });
      const delivered = ["delivered", "delivered"];
      const failed = ["failed", "failed"];
      for (const status of [200, 299]) {
        expect([status, yield* after(1, status)]).toEqual([status, delivered]);
      }
      for (const status of [199, 300, 404, 409, 499, 600]) {
        expect([status, yield* after(1, status)]).toEqual([status, failed]);
      }
      for (const status of [408, 425, 429, 500, 599]) {
        expect([status, yield* after(1, status)]).toEqual([status, [30, "pending"]]);
      }
      expect(yield* after(3, 503)).toEqual([120, "pending"]);
      expect(yield* after(7, 503)).toEqual([1920, "pending"]);
      expect(yield* after(8, 503)).toEqual(failed);
      expect(yield* after(9, 503)).toEqual(failed);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("waits for the lease of a live claim and ends an unknown delivery", () =>
    Effect.gen(function* () {
      const { deliveryId: id } = yield* queuedRegression("mcp-lease.example.com");
      yield* (yield* McpEvents).claimDelivery(id);
      expect(yield* deliverMcpEvent({ deliveryId: id, attempt: 1 })).toEqual({
        kind: "retry",
        delaySeconds: 120,
      });
      expect(
        yield* deliverMcpEvent({
          deliveryId: "00000000-0000-4000-8000-000000000000",
          attempt: 1,
        }),
      ).toEqual({ kind: "done", status: "final" });
      expect(yield* Ref.get((yield* Harness).requests)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("signs with the previous key only until that key expires", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { deliveryId: id } = yield* queuedRegression("mcp-keys.example.com");
      yield* Ref.set((yield* Harness).replies, new Map([[CALLBACK, [{ status: 200 }]]]));
      const oldKey = new Uint8Array(32).fill(6);
      const old = yield* encryptSigningKey((yield* MonitoringSecrets).eventSecretKeys, oldKey);
      const signatures = (expiresAt: number | null) =>
        Effect.gen(function* () {
          yield* reopen(id);
          yield* sql`UPDATE mcp_event_subscriptions SET previous_secret_ciphertext = ${old},
            previous_secret_expires_at = ${expiresAt}`;
          const { requests } = yield* Harness;
          yield* Ref.set(requests, []);
          yield* deliverMcpEvent({ deliveryId: id, attempt: 1 });
          expect(yield* Ref.get(requests)).toHaveLength(1);
          return yield* lastHeader("webhook-signature");
        });
      yield* TestClock.setTime(NOW);
      const both = yield* signatures(NOW + 1);
      const eventId = yield* lastHeader("webhook-id");
      const body = yield* lastText;
      const [current, previous] = yield* Effect.forEach([KEY, oldKey], (key) =>
        standardSignature(eventId, NOW / 1000, body, key),
      );
      expect(both).toBe(`${current} ${previous}`);
      expect(yield* signatures(NOW)).toBe(current);
      expect(yield* signatures(NOW - DAY)).toBe(current);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("skips an alert from before the subscription and an alert of another event", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { deliveryId: id } = yield* queuedRegression("mcp-other.example.com");
      yield* Ref.set((yield* Harness).replies, new Map([[CALLBACK, [{ status: 200 }]]]));
      yield* sql`UPDATE monitoring_alerts SET inserted_at = 500`;
      const stepFor = (activatedAt: number, kind: string) =>
        Effect.gen(function* () {
          yield* reopen(id);
          yield* sql`UPDATE mcp_event_subscriptions SET activated_at = ${activatedAt}`;
          yield* sql`UPDATE monitoring_alerts SET kind = ${kind}`;
          return yield* deliverMcpEvent({ deliveryId: id, attempt: 1 });
        });
      const skipped = { kind: "done", status: "skipped" };
      expect(yield* stepFor(501, "regression")).toEqual(skipped);
      expect(yield* stepFor(500, "recovery")).toEqual(skipped);
      expect(yield* Ref.get((yield* Harness).requests)).toEqual([]);
      expect(yield* stepFor(500, "regression")).toEqual({ kind: "done", status: "delivered" });
    }).pipe(Effect.provide(flowLayer)),
  );
});
