/** Port of `test/isagentready/site_audits/checkout_test.exs`, plus the bounds of the signature check. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { concat, utf8 } from "../src/Crypto.ts";
import { CheckoutUnavailable, InvalidSignature } from "../src/Errors.ts";
import { SiteAuditSettings } from "../src/Settings.ts";
import {
  checkoutSessionForm,
  classifyEvent,
  isTrustedCheckoutUrl,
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
