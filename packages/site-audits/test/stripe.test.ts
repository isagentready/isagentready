/** Port of `test/isagentready/site_audits/checkout_test.exs`, plus the bounds of the signature check. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import type { JsonValue } from "@isagentready/scanner/json";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { concat, utf8 } from "../src/Crypto.ts";
import { CheckoutUnavailable, InvalidSignature } from "../src/Errors.ts";
import { SiteAuditSettings } from "../src/Settings.ts";
import {
  checkoutSessionForm,
  classifyEvent,
  isTrustedCheckoutUrl,
  maxSignatureHeaderBytes,
  maxWebhookBodyBytes,
  StripeCheckout,
  stripeCheckoutLayer,
  verifyStripeEvent,
} from "../src/Stripe.ts";
import { jsonText, settings, signature, webhookSecret } from "./support/layers.ts";

const now = 1_790_000_000;
const secrets = [Redacted.make(webhookSecret)];
const body = utf8('{"id":"evt_paid","type":"checkout.session.completed"}');

const verify = (bytes: Uint8Array, header: string) =>
  Effect.andThen(TestClock.setTime(now * 1000), verifyStripeEvent(bytes, header, secrets));

describe("verifyStripeEvent", () => {
  it.effect("accepts a fresh signed event and refuses changed bytes or a stale signature", () =>
    Effect.gen(function* () {
      const header = yield* signature(body, now);
      expect(yield* verify(body, header)).toEqual({
        id: "evt_paid",
        type: "checkout.session.completed",
        object: null,
      });
      expect(yield* Effect.flip(verify(concat(body, utf8(" ")), header))).toEqual(
        new InvalidSignature(),
      );
      const digest = Str.split(header, "v1=")[1] ?? "";
      expect(yield* Effect.flip(verify(body, `t=1,v1=${digest}`))).toEqual(new InvalidSignature());
    }),
  );

  it.effect("accepts a timestamp up to 300 seconds from the clock, in both directions", () =>
    Effect.gen(function* () {
      for (const [offset, valid] of [
        [300, true],
        [-300, true],
        [301, false],
        [-301, false],
      ] as const) {
        const result = yield* Effect.result(verify(body, yield* signature(body, now + offset)));
        expect([offset, result._tag]).toEqual([offset, valid ? "Success" : "Failure"]);
      }
    }),
  );

  it.effect("accepts any of several v1 signatures and any of several secrets", () =>
    Effect.gen(function* () {
      const header = yield* signature(body, now);
      const digest = Str.split(header, "v1=")[1] ?? "";
      expect((yield* verify(body, `t=${now},v1=${Str.repeat("0", 64)},v1=${digest}`)).id).toBe(
        "evt_paid",
      );
      const rotated = yield* signature(body, now, "whsec_new");
      const both = [Redacted.make("whsec_new"), ...secrets];
      expect(
        (yield* Effect.andThen(
          TestClock.setTime(now * 1000),
          verifyStripeEvent(body, rotated, both),
        )).id,
      ).toBe("evt_paid");
    }),
  );

  it.effect("refuses a header without one integer t, without v1, or too long", () =>
    Effect.gen(function* () {
      const header = yield* signature(body, now);
      const digest = Str.split(header, "v1=")[1] ?? "";
      for (const bad of [
        `v1=${digest}`,
        `t=${now}`,
        `t=${now},t=${now},v1=${digest}`,
        `t=${now}x,v1=${digest}`,
        `t=${now},v1=${Str.toUpperCase(digest)}`,
        `${header},${Str.repeat("x", 4096)}`,
      ]) {
        expect(yield* Effect.flip(verify(body, bad))).toEqual(new InvalidSignature());
      }
    }),
  );

  it.effect("refuses a body over 256 KiB, invalid UTF-8 and a bad event shape", () =>
    Effect.gen(function* () {
      for (const bytes of [
        new Uint8Array(maxWebhookBodyBytes + 1),
        Uint8Array.of(0x7b, 0xff, 0x7d),
        utf8('{"id":"","type":"x"}'),
        utf8(`{"id":"${Str.repeat("e", 256)}","type":"x"}`),
        utf8('{"id":"evt","type":1}'),
        utf8("[1]"),
      ]) {
        expect(yield* Effect.flip(verify(bytes, yield* signature(bytes, now)))).toEqual(
          new InvalidSignature(),
        );
      }
    }),
  );

  it.effect("ignores a header element without a value", () =>
    Effect.gen(function* () {
      const header = yield* signature(body, now);
      expect((yield* verify(body, `t,${header},v1`)).id).toBe("evt_paid");
    }),
  );

  it.effect("accepts a body and a header at their size limits and refuses a larger body", () =>
    Effect.gen(function* () {
      const event = '{"id":"evt_paid","type":"checkout.session.completed"}';
      const largest = utf8(event + Str.repeat(" ", maxWebhookBodyBytes - event.length));
      expect(largest).toHaveLength(maxWebhookBodyBytes);
      const header = yield* signature(largest, now);
      expect((yield* verify(largest, header)).id).toBe("evt_paid");
      const padded = `${header},${Str.repeat("x", maxSignatureHeaderBytes - header.length - 1)}`;
      expect(padded).toHaveLength(maxSignatureHeaderBytes);
      expect((yield* verify(largest, padded)).id).toBe("evt_paid");
      const over = utf8(event + Str.repeat(" ", maxWebhookBodyBytes - event.length + 1));
      expect(yield* Effect.flip(verify(over, yield* signature(over, now)))).toEqual(
        new InvalidSignature(),
      );
    }),
  );

  it.effect("accepts an event id of 1 to 255 bytes and reads a missing data object as null", () =>
    Effect.gen(function* () {
      for (const [json, id] of [
        ['{"id":"e","type":"x","data":null}', "e"],
        [`{"id":"${Str.repeat("e", 255)}","type":"x","data":{"object":[1]}}`, Str.repeat("e", 255)],
      ] as const) {
        const bytes = utf8(json);
        expect(yield* verify(bytes, yield* signature(bytes, now))).toEqual({
          id,
          type: "x",
          object: null,
        });
      }
      const numeric = utf8('{"id":12345,"type":"x"}');
      expect(yield* Effect.flip(verify(numeric, yield* signature(numeric, now)))).toEqual(
        new InvalidSignature(),
      );
    }),
  );

  it.effect("skips an empty secret in the list of secrets", () =>
    Effect.gen(function* () {
      const header = yield* signature(body, now);
      const withEmpty = [Redacted.make(""), ...secrets];
      const verified = yield* Effect.andThen(
        TestClock.setTime(now * 1000),
        verifyStripeEvent(body, header, withEmpty),
      );
      expect(verified.id).toBe("evt_paid");
    }),
  );
});

describe("classifyEvent", () => {
  it("reads the session id and a payment intent of 1 to 255 bytes", () => {
    const object = { id: "cs_1", payment_status: "paid", mode: "payment", payment_intent: "pi" };
    expect(
      classifyEvent({ id: "evt", type: "checkout.session.async_payment_succeeded", object }),
    ).toEqual({
      kind: "paid_session",
      eventId: "evt",
      checkoutId: "cs_1",
      paymentIntentId: "pi",
      object,
    });
    expect(
      classifyEvent({ id: "evt", type: "checkout.session.expired", object: { id: 1 } }),
    ).toEqual({ kind: "ignored", eventId: "evt" });
    expect(classifyEvent({ id: "evt", type: "charge.refunded", object: null })).toEqual({
      kind: "ignored",
      eventId: "evt",
    });
  });
});

describe("classifyEvent rules", () => {
  const paid = { id: "cs_1", payment_status: "paid", mode: "payment" };
  const paidWith = (fields: Readonly<Record<string, JsonValue>>) =>
    classifyEvent({
      id: "evt",
      type: "checkout.session.completed",
      object: { ...paid, ...fields },
    });

  it("keeps a payment intent of 1 to 255 bytes and a text session id only", () => {
    for (const intent of ["p", Str.repeat("p", 255)]) {
      expect(paidWith({ payment_intent: intent })).toMatchObject({ paymentIntentId: intent });
    }
    for (const intent of [Str.repeat("p", 256), "", 7]) {
      expect(paidWith({ payment_intent: intent })).toMatchObject({ paymentIntentId: null });
    }
    expect(paidWith({ id: 1, payment_intent: "pi" })).toMatchObject({
      kind: "paid_session",
      checkoutId: null,
    });
  });

  it("reads a refund only from charge.refunded with a payment intent", () => {
    const ignored = { kind: "ignored", eventId: "evt" };
    expect(
      classifyEvent({ id: "evt", type: "charge.refunded", object: { payment_intent: "pi" } }),
    ).toEqual({ kind: "refunded", eventId: "evt", paymentIntentId: "pi" });
    expect(classifyEvent({ id: "evt", type: "charge.refunded", object: { id: "ch" } })).toEqual(
      ignored,
    );
    for (const type of ["payment_intent.succeeded", "charge.succeeded", "charge.dispute.created"]) {
      expect(classifyEvent({ id: "evt", type, object: { payment_intent: "pi" } })).toEqual(ignored);
    }
  });
});

describe("checkout session", () => {
  const order = {
    id: "92dcacaf-692c-4b19-b86a-55eb31ae716a",
    amount_cents: 3900,
    currency: "eur",
    max_pages: 100,
  };

  it("sends the server purchase snapshot and only trusted callback URLs", () => {
    const form = new Map(checkoutSessionForm(order, "nl", "https://isagentready.com", false));
    expect(form.get("mode")).toBe("payment");
    expect(form.get("line_items[0][price_data][unit_amount]")).toBe("3900");
    expect(form.get("line_items[0][price_data][tax_behavior]")).toBe("inclusive");
    expect(form.get("payment_method_types[0]")).toBe("card");
    expect(form.get("client_reference_id")).toBe(order.id);
    expect(form.get("metadata[brand]")).toBe("isagentready");
    expect(form.get("payment_intent_data[metadata][brand]")).toBe("isagentready");
    expect(form.get("payment_intent_data[statement_descriptor_suffix]")).toBe("ISAGENTREADY");
    expect(form.get("success_url")).toBe(`https://isagentready.com/nl/audits/${order.id}`);
    expect(form.get("line_items[0][price_data][product_data][name]")).toBe(
      "Site readiness audit, up to 100 pages",
    );
    expect(
      new Map(checkoutSessionForm(order, "de", "https://isagentready.com", true)).get("locale"),
    ).toBe("en");
  });

  it("trusts only https://checkout.stripe.com on port 443 without user info", () => {
    expect(isTrustedCheckoutUrl("https://checkout.stripe.com/c/pay/cs_1")).toBe(true);
    expect(isTrustedCheckoutUrl("https://checkout.stripe.com:443/c/pay/cs_1")).toBe(true);
    for (const url of [
      "http://checkout.stripe.com/c",
      "http://checkout.stripe.com:443/c",
      "https://checkout.stripe.com:8443/c",
      "https://user@checkout.stripe.com/c",
      "https://checkout.stripe.com.evil.example/c",
      "javascript:alert(1)",
    ]) {
      expect(isTrustedCheckoutUrl(url)).toBe(false);
    }
  });

  const client = (
    status: number,
    json: unknown,
    seen: Array<HttpClientRequest.HttpClientRequest>,
  ) =>
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.map(jsonText(json), (text) => {
          seen.push(request);
          return HttpClientResponse.fromWeb(
            request,
            new Response(text, { status, headers: { "content-type": "application/json" } }),
          );
        }),
      ),
    );

  const create = (
    status: number,
    json: unknown,
    seen: Array<HttpClientRequest.HttpClientRequest>,
  ) =>
    Effect.flatMap(Effect.service(StripeCheckout), (checkout) => checkout.create(order, "nl")).pipe(
      Effect.provide(
        stripeCheckoutLayer.pipe(
          Layer.provide(
            Layer.merge(client(status, json, seen), Layer.succeed(SiteAuditSettings, settings)),
          ),
        ),
      ),
    );

  it.effect("is unavailable when Stripe gives no answer within 15 seconds", () =>
    Effect.gen(function* () {
      const checkout = yield* StripeCheckout;
      const started = yield* Effect.forkChild(Effect.flip(checkout.create(order, "nl")));
      yield* TestClock.adjust("14999 millis");
      expect(started.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 millis");
      expect(yield* Fiber.join(started)).toEqual(new CheckoutUnavailable());
    }).pipe(
      Effect.provide(
        stripeCheckoutLayer.pipe(
          Layer.provide(
            Layer.merge(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.never),
              ),
              Layer.succeed(SiteAuditSettings, settings),
            ),
          ),
        ),
      ),
    ),
  );

  it.effect("posts an idempotent request and accepts only a trusted session URL", () =>
    Effect.gen(function* () {
      const seen: Array<HttpClientRequest.HttpClientRequest> = [];
      const ok = { id: "cs_fixture", url: "https://checkout.stripe.com/c/pay/cs_fixture" };
      expect(yield* create(200, ok, seen)).toEqual(ok);
      expect(seen[0]?.url).toBe("https://api.stripe.com/v1/checkout/sessions");
      expect(seen[0]?.headers["idempotency-key"]).toBe(`site-audit-${order.id}`);
      expect(seen[0]?.headers["authorization"]).toBe("Bearer sk_test_fixture");
      for (const [status, json] of [
        [200, { id: "cs", url: "https://evil.example/pay" }],
        [402, ok],
        [200, { id: 1 }],
      ] as const) {
        expect(yield* Effect.flip(create(status, json, []))).toEqual(new CheckoutUnavailable());
      }
    }),
  );
});
