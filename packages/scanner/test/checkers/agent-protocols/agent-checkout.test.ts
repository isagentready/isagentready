import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { agentCheckout } from "../../../src/checkers/agent-protocols/agent-checkout.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import type { JsonValue } from "../../../src/json.ts";
import type { PageResult } from "../../../src/fetcher.ts";
import { makeStubFetcher, page } from "../../support/stub-fetcher.ts";
import { repeat } from "../../support/text.ts";
import { expectLinearTimeEffect, scalingTestOptions } from "@isagentready/test-support/scaling";

const base = "https://shop.example";
const home =
  '<html><body><a href="/products">Shop</a><a href="/checkout">Checkout</a></body></html>';
const checkoutUrl = "https://shop.example/checkout";
const acpUrl = "https://shop.example/.well-known/acp.json";

interface Canned {
  readonly page?: Readonly<Record<string, PageResult>>;
  readonly json?: Readonly<Record<string, JsonValue>>;
}

const runWith = (canned: Canned, html = home, commerce = true) => {
  const stub = makeStubFetcher(canned);
  return Effect.gen(function* () {
    const builder = yield* agentCheckout.probe(base, html, commerce);
    return { checkpoint: builder(), stub };
  }).pipe(Effect.provide(stub.layer));
};

const run = (canned: Canned, html = home, commerce = true): Effect.Effect<Checkpoint> =>
  Effect.map(runWith(canned, html, commerce), ({ checkpoint }) => checkpoint);

const checkoutPage = (html: string): Canned => ({
  page: { [checkoutUrl]: page(html, { final_url: checkoutUrl }) },
});

describe("AgentCheckout (4.27)", () => {
  it.effect("skips without a request on a site with no commerce surface", () =>
    Effect.gen(function* () {
      const { checkpoint, stub } = yield* runWith({}, home, false);

      expect(checkpoint.id).toBe("4.27");
      expect(checkpoint.status).toBe("skip");
      expect(checkpoint.max_score).toBe(0);
      expect(checkpoint.details).toBe("Skipped because the site shows no commerce surface.");
      expect(checkpoint.details_bindings).toEqual({ skip_reason: "commerce_surface_not_detected" });
      expect(checkpoint.evidence).toEqual({ skip_reason: "commerce_surface_not_detected" });
      expect(stub.calls).toEqual([]);
      expect(agentCheckout.notCommerce()).toEqual(checkpoint);
    }),
  );

  it.effect("passes on a Stripe Link element on the checkout page", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        checkoutPage(
          '<script src="https://js.stripe.com/v3/"></script><div id="link-authentication-element"></div>',
        ),
      );

      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.score).toBe(5);
      expect(checkpoint.reason_code).toBeNull();
      expect(checkpoint.observed).toEqual({
        signals: ["stripe_link"],
        checkout_url: checkoutUrl,
        checkout_page_fetched: true,
        acp_manifest: false,
      });
      expect(checkpoint.evidence).toEqual({
        verification_scope: "markup_and_manifest_only",
        purchase_executed: false,
        task_success: "unknown",
      });
      expect(checkpoint.details_bindings).toEqual({
        signals: "stripe_link",
        checkout_url: checkoutUrl,
      });
    }),
  );

  it.effect("passes on a shared payment token marker", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        checkoutPage('<script>window.checkout = {flow: "shared_payment_token"}</script>'),
      );

      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.observed).toMatchObject({ signals: ["shared_payment_token"] });
    }),
  );

  it.effect("passes on a checkout_sessions endpoint in the ACP manifest", () =>
    Effect.gen(function* () {
      const { checkpoint, stub } = yield* runWith(
        {
          json: {
            [acpUrl]: {
              flows: ["checkout"],
              capabilities: {
                checkout: { endpoint: "https://shop.example/acp/checkout_sessions" },
              },
            },
          },
        },
        "<html><body>no links</body></html>",
      );

      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.observed).toMatchObject({
        signals: ["acp_checkout_sessions"],
        checkout_url: null,
        acp_manifest: true,
      });
      expect(checkpoint.details_bindings).toMatchObject({ checkout_url: "none" });
      expect(Arr.filter(stub.calls, (call) => call.operation === "fetchPageSameOrigin")).toEqual(
        [],
      );
    }),
  );

  it.effect("a checkout_sessions key deep in the manifest counts", () =>
    Effect.gen(function* () {
      let nested: JsonValue = { checkout_sessions: true };
      for (let depth = 0; depth < 20_000; depth += 1) {
        nested = [nested];
      }
      const checkpoint = yield* run({ json: { [acpUrl]: { capabilities: nested } } }, "<p></p>");

      expect(checkpoint.observed).toMatchObject({ signals: ["acp_checkout_sessions"] });
    }),
  );

  it.effect("fails on a commerce site without agent checkout markers", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        checkoutPage('<form action="/pay" method="post"><input name="card"></form>'),
      );

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.score).toBe(0);
      expect(checkpoint.max_score).toBe(5);
      expect(checkpoint.reason_code).toBe("agent_checkout_markers_missing");
      expect(checkpoint.observed).toMatchObject({ signals: [] });
      expect(checkpoint.recommendation).not.toBeNull();
      expect(checkpoint.code_example).not.toBeNull();
    }),
  );

  it.effect("never follows a checkout link on another origin", () =>
    Effect.gen(function* () {
      const { checkpoint, stub } = yield* runWith(
        {},
        '<a href="https://pay.other.example/checkout">Pay</a>',
      );

      expect(Arr.filter(stub.calls, (call) => call.operation === "fetchPageSameOrigin")).toEqual(
        [],
      );
      expect(checkpoint.observed).toMatchObject({
        checkout_url: null,
        checkout_page_fetched: false,
      });
    }),
  );

  it.effect("does not use a checkout page with an error status", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run({
        page: {
          [checkoutUrl]: page('<div id="link-authentication-element"></div>', { status: 404 }),
        },
      });

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.observed).toMatchObject({ checkout_page_fetched: false });
    }),
  );

  it.effect("reads all Stripe Link markers on the home page", () =>
    Effect.gen(function* () {
      for (const html of [
        "<script>stripe.elements().create('linkAuthenticationElement')</script>",
        '<script src="https://checkout.link.com/x.js"></script>',
        "<script>{payment_method_types: ['card', 'link']}</script>",
        '<script>{"paymentMethodTypes" : ["link"]}</script>',
      ]) {
        const checkpoint = yield* run({}, html);
        expect(checkpoint.observed, html).toMatchObject({ signals: ["stripe_link"] });
      }
    }),
  );

  it.effect("needs the link value within 200 characters and before a closing bracket", () =>
    Effect.gen(function* () {
      const near = `payment_method_types: [${repeat("x", 199)}'link']`;
      const far = `payment_method_types: [${repeat("x", 201)}'link']`;
      const closed = "payment_method_types: ['card'], other: ['link']";
      const longSeparator = `payment_method_types${repeat(" ", 500)}${repeat("x", 200)}"link"`;

      expect((yield* run({}, near)).status).toBe("pass");
      expect((yield* run({}, far)).status).toBe("fail");
      expect((yield* run({}, closed)).status).toBe("fail");
      expect((yield* run({}, longSeparator)).status).toBe("pass");
      expect((yield* run({}, "payment_method_types'link'")).status).toBe("fail");
    }),
  );

  it.effect("an spt_ token needs six characters", () =>
    Effect.gen(function* () {
      expect((yield* run({}, "<p>spt_abc123</p>")).status).toBe("pass");
      expect((yield* run({}, "<p>spt_abc12</p>")).status).toBe("fail");
      expect((yield* run({}, "<p>xspt_abc123</p>")).status).toBe("fail");
    }),
  );

  it.effect("finds cart and basket links and skips other paths", () =>
    Effect.gen(function* () {
      for (const [html, url] of [
        ['<a href="/cart?x=1">Cart</a>', "https://shop.example/cart?x=1"],
        ["<A HREF='/basket/'>Basket</A>", "https://shop.example/basket/"],
        ['<a href="/checkouts">x</a><a href="/carts">x</a>', null],
        ['<a href="http://shop.example/cart">x</a>', null],
      ] as const) {
        const checkpoint = yield* run({}, html);
        expect(checkpoint.observed, html).toMatchObject({ checkout_url: url });
      }
    }),
  );

  it.effect("fails payment method types on a page without a bracket", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run({}, repeat("payment_method_types: x ", 1_000));
      expect(checkpoint.status).toBe("fail");
    }),
  );

  it.effect(
    "scans payment method types in linear time on a page without a bracket",
    () =>
      // Before the fix, 2 MB took 11 s to 17 s (load average about 70).
      expectLinearTimeEffect((scale) => run({}, repeat("payment_method_types: x ", 5_000 * scale))),
    scalingTestOptions,
  );

  it.effect("an ACP manifest without checkout_sessions gives no signal", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        {
          json: {
            [acpUrl]: { flows: ["checkout"], capabilities: { checkout: { endpoint: "/x" } } },
          },
        },
        "<p></p>",
      );

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.observed).toMatchObject({ signals: [], acp_manifest: true });
    }),
  );
});
