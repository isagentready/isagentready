/**
 * The Stripe webhook of the Worker, with synthetic events that the test
 * signs. Port of the webhook cases of `site_audits_test.exs` and
 * `flows_test.exs`, plus the cases of the Cloudflare design: a body over
 * the limit, a rotated secret, two deliveries at the same time.
 */
import { describe, expect, it } from "@effect/vitest";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { signature } from "../../../packages/site-audits/test/support/layers.ts";
import {
  auditServices,
  internal,
  makeAuditRecorder,
  readJson,
  serveAudits,
} from "./support/siteAudits.ts";

const owner = Str.repeat("o", 43);
const encodeJson = (value: unknown): Effect.Effect<string> =>
  Effect.orDie(Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(value));

/** A pending order through the checkout endpoint. */
const pendingOrder = Effect.gen(function* () {
  const response = yield* readJson(
    yield* serveAudits(
      internal("POST", "/checkout", {
        token: owner,
        body: yield* encodeJson({ url: "https://example.com/", plan: "standard", locale: "en" }),
      }),
    ),
  );
  expect(response.status).toBe(200);
  const checkoutUrl = Str.split(String(Reflect.get(Object(response.body), "checkoutUrl")), "cs_");
  const orderId = checkoutUrl[1] ?? "";
  return orderId;
});

const paidEvent = (orderId: string, eventId: string, type = "checkout.session.completed") =>
  encodeJson({
    id: eventId,
    type,
    data: {
      object: {
        id: `cs_${orderId}`,
        mode: "payment",
        payment_status: "paid",
        status: "complete",
        client_reference_id: orderId,
        metadata: { order_id: orderId, brand: "isagentready" },
        amount_total: 3900,
        currency: "eur",
        payment_intent: `pi_${orderId}`,
      },
    },
  });

const deliver = (body: string, header: string, extra: Readonly<Record<string, string>> = {}) =>
  Effect.flatMap(
    serveAudits(
      new Request("https://api.internal/billing/site-audits/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "stripe-signature": header, ...extra },
        body,
      }),
    ),
    readJson,
  );

const signed = (body: string, offsetSeconds = 0, secret?: string) =>
  Effect.gen(function* () {
    const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    return yield* signature(new TextEncoder().encode(body), now + offsetSeconds, secret);
  });

describe("the Stripe webhook", () => {
  it.effect("starts one audit for a signed paid event, and none for its replay", () =>
    Effect.gen(function* () {
      const recorder = yield* makeAuditRecorder;
      yield* Effect.gen(function* () {
        const orderId = yield* pendingOrder;
        const body = yield* paidEvent(orderId, "evt_paid_1");
        const first = yield* deliver(body, yield* signed(body));
        expect([first.status, first.body]).toEqual([200, { received: true }]);
        const replay = yield* deliver(body, yield* signed(body));
        expect([replay.status, replay.body]).toEqual([200, { received: true }]);
        const started = yield* Ref.get(recorder.started);
        expect(Arr.map(started, (run) => [run.sequence, run.status])).toEqual([[1, "queued"]]);
      }).pipe(Effect.provide(auditServices(recorder)));
    }),
  );

  it.effect("refuses a forged signature, an old timestamp and a future timestamp", () =>
    Effect.gen(function* () {
      const recorder = yield* makeAuditRecorder;
      yield* Effect.gen(function* () {
        const orderId = yield* pendingOrder;
        const body = yield* paidEvent(orderId, "evt_forged");
        const forged = yield* deliver(body, yield* signed(body, 0, "whsec_attacker"));
        const old = yield* deliver(body, yield* signed(body, -301));
        const future = yield* deliver(body, yield* signed(body, 301));
        const changedBody = yield* deliver(Str.replace("3900", "39")(body), yield* signed(body));
        const missing = yield* deliver(body, "");
        for (const response of [forged, old, future, changedBody, missing]) {
          expect([response.status, response.body]).toEqual([400, { error: "invalid_event" }]);
        }
        expect(yield* Ref.get(recorder.started)).toEqual([]);
        // The refused event id stays free: the genuine delivery still works.
        const genuine = yield* deliver(body, yield* signed(body));
        expect(genuine.status).toBe(200);
        expect((yield* Ref.get(recorder.started)).length).toBe(1);
      }).pipe(Effect.provide(auditServices(recorder)));
    }),
  );

  it.effect("accepts the previous secret during a rotation", () =>
    Effect.gen(function* () {
      const recorder = yield* makeAuditRecorder;
      yield* Effect.gen(function* () {
        const orderId = yield* pendingOrder;
        const body = yield* paidEvent(orderId, "evt_rotation");
        const response = yield* deliver(body, yield* signed(body, 0, "whsec_previous"));
        expect(response.status).toBe(200);
        expect((yield* Ref.get(recorder.started)).length).toBe(1);
      }).pipe(
        Effect.provide(
          auditServices(recorder, {
            webhookSecrets: [Redacted.make("whsec_next"), Redacted.make("whsec_previous")],
          }),
        ),
      );
    }),
  );

  it.effect("refuses a body over 262 144 bytes before it reads the body", () =>
    Effect.gen(function* () {
      const recorder = yield* makeAuditRecorder;
      yield* Effect.gen(function* () {
        const large = Str.repeat("x", 262_145);
        const declared = yield* deliver("{}", "t=1,v1=00", { "content-length": "262145" });
        const streamed = yield* deliver(large, yield* signed(large));
        expect([declared.status, streamed.status]).toEqual([413, 413]);
      }).pipe(Effect.provide(auditServices(recorder)));
    }),
  );

  it.effect("starts one audit when two deliveries of one event arrive at the same time", () =>
    Effect.gen(function* () {
      const recorder = yield* makeAuditRecorder;
      yield* Effect.gen(function* () {
        const orderId = yield* pendingOrder;
        const first = yield* paidEvent(orderId, "evt_twin");
        const second = yield* paidEvent(
          orderId,
          "evt_twin_async",
          "checkout.session.async_payment_succeeded",
        );
        const answers = yield* Effect.all(
          [
            deliver(first, yield* signed(first)),
            deliver(first, yield* signed(first)),
            deliver(second, yield* signed(second)),
          ],
          { concurrency: 3 },
        );
        expect(Arr.map(answers, (answer) => answer.status)).toEqual([200, 200, 200]);
        expect((yield* Ref.get(recorder.started)).length).toBe(1);
        const audits = yield* SiteAudits;
        expect((yield* audits.rescueRuns(0, 0)).length).toBe(1);
      }).pipe(Effect.provide(auditServices(recorder)));
    }),
  );

  it.effect(
    "keeps a refund that arrives before the payment, and expires only a pending order",
    () =>
      Effect.gen(function* () {
        const recorder = yield* makeAuditRecorder;
        yield* Effect.gen(function* () {
          const orderId = yield* pendingOrder;
          const refund = yield* encodeJson({
            id: "evt_refund_early",
            type: "charge.refunded",
            data: { object: { id: "ch_1", payment_intent: `pi_${orderId}` } },
          });
          expect((yield* deliver(refund, yield* signed(refund))).status).toBe(200);
          const paid = yield* paidEvent(orderId, "evt_paid_late");
          expect((yield* deliver(paid, yield* signed(paid))).status).toBe(200);
          const expired = yield* encodeJson({
            id: "evt_expired_late",
            type: "checkout.session.expired",
            data: { object: { id: `cs_${orderId}` } },
          });
          expect((yield* deliver(expired, yield* signed(expired))).status).toBe(200);
          const order = Option.getOrThrow(
            yield* (yield* SiteAudits).getOrderByCheckout(`cs_${orderId}`),
          );
          expect(order.status).toBe("refunded");
          expect(yield* Ref.get(recorder.started)).toEqual([]);
        }).pipe(Effect.provide(auditServices(recorder)));
      }),
  );

  it.effect("answers 503 without a webhook secret and 404 for another method", () =>
    Effect.gen(function* () {
      const recorder = yield* makeAuditRecorder;
      yield* Effect.gen(function* () {
        const body = yield* paidEvent("00000000-0000-4000-8000-000000000000", "evt_off");
        expect((yield* deliver(body, yield* signed(body))).status).toBe(503);
        const get = yield* readJson(
          yield* serveAudits(new Request("https://api.internal/billing/site-audits/webhook")),
        );
        expect(get.status).toBe(404);
      }).pipe(Effect.provide(auditServices(recorder, { webhookSecrets: [] })));
    }),
  );
});
