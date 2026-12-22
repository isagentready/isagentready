/**
 * Port of `test/isagentready/site_audits_test.exs`: owner access, the
 * webhook, rechecks, retries and the checkout guard. The data layer rules
 * themselves have their tests in `packages/db/test/site-audits.test.ts`.
 */
import { describe, expect, it } from "@effect/vitest";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { ownerHash, signAccessLink } from "../src/Access.ts";
import { utf8 } from "../src/Crypto.ts";
import {
  AuditsUnavailable,
  CheckoutUnavailable,
  DestinationRefused,
  InvalidAccessToken,
  InvalidAuditUrl,
  InvalidOwnerToken,
  InvalidPlan,
  InvalidSignature,
  InvalidUrl,
  OrderNotFound,
  OrderNotPending,
  PaymentMismatch,
  RecheckRefused,
  RetryRefused,
} from "../src/Errors.ts";
import {
  accessToken,
  createCheckout,
  getOrder,
  handleWebhook,
  plans,
  redeemAccessToken,
  requestRecheck,
  resumeCheckout,
  retryRun,
} from "../src/Orders.ts";
import { SiteAuditSettings } from "../src/Settings.ts";
import { StripeCheckout } from "../src/Stripe.ts";
import {
  accessKeys,
  auditLayer,
  destinationCheck,
  jsonText,
  settings,
  signature,
  stripeStub,
} from "./support/layers.ts";

const owner = Str.repeat("c", 48);
const now = 1_790_000_000_000;

/** A pending order of `owner` with a checkout session. */
const pendingOrder = (
  checkoutId = "cs_fixture",
  checkoutUrl = `https://checkout.stripe.com/c/pay/${checkoutId}`,
) =>
  Effect.gen(function* () {
    const audits = yield* SiteAudits;
    const order = yield* audits.createOrder({
      url: "https://example.com/",
      ownerHash: yield* ownerHash(owner),
      plan: "standard",
      amountCents: 3900,
      currency: "eur",
      maxPages: 100,
    });
    yield* audits.attachCheckout(order.id, checkoutId, checkoutUrl);
    return order;
  });

const deliver = (id: string, type: string, object: unknown) =>
  Effect.gen(function* () {
    const body = utf8(yield* jsonText({ id, type, data: { object } }));
    const header = yield* signature(body, Math.floor(now / 1000));
    return yield* handleWebhook(body, header);
  });

const session = (orderId: string, checkoutId = "cs_fixture", intent = "pi_fixture") => ({
  id: checkoutId,
  mode: "payment",
  payment_status: "paid",
  status: "complete",
  client_reference_id: orderId,
  metadata: { order_id: orderId },
  amount_total: 3900,
  currency: "eur",
  payment_intent: intent,
});

const atNow = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.andThen(TestClock.setTime(now), effect);

describe("owner access", () => {
  it.effect("only the owner can read a private order, a malformed id stays private", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder();
        const found = yield* getOrder(order.id, owner);
        expect(found.order.id).toBe(order.id);
        expect(found.runs).toEqual([]);
        expect(yield* Effect.flip(getOrder(order.id, Str.repeat("b", 48)))).toEqual(
          new OrderNotFound(),
        );
        expect(yield* Effect.flip(getOrder("bad-uuid", owner))).toEqual(new OrderNotFound());
        expect(yield* Effect.flip(getOrder(order.id, "short"))).toEqual(new OrderNotFound());
        expect((yield* getOrder(Str.toUpperCase(order.id), owner)).order.id).toBe(order.id);
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("an access link opens its own order once, within 24 hours", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder();
        const other = yield* pendingOrder("cs_other");
        const link = yield* accessToken(order.id, owner);
        // The link in a URL proves nothing by itself: only its exchange gives a grant.
        expect(yield* Effect.flip(getOrder(order.id, link))).toEqual(new OrderNotFound());
        const redeemed = yield* redeemAccessToken(link);
        expect(redeemed.orderId).toBe(order.id);
        expect(redeemed.grant).not.toBe(link);
        expect((yield* getOrder(order.id, redeemed.grant)).order.id).toBe(order.id);
        expect(yield* Effect.flip(getOrder(other.id, redeemed.grant))).toEqual(new OrderNotFound());
        // A second exchange of the same link is refused.
        expect(yield* Effect.flip(redeemAccessToken(link))).toEqual(new InvalidAccessToken());
        expect(yield* Effect.flip(redeemAccessToken(`${link}x`))).toEqual(new InvalidAccessToken());
        const late = yield* accessToken(order.id, owner);
        yield* TestClock.adjust(86_400_001);
        expect(yield* Effect.flip(redeemAccessToken(late))).toEqual(new InvalidAccessToken());
        // The grant of the cookie stays valid for a year.
        expect((yield* getOrder(order.id, redeemed.grant)).order.id).toBe(order.id);
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("a link of another key ring or of a missing order is not valid", () =>
    atNow(
      Effect.gen(function* () {
        const missing = "00000000-0000-4000-8000-000000000000";
        const hash = yield* ownerHash(owner);
        const forged = yield* signAccessLink(
          { keys: [{ id: "k1", secret: new Uint8Array(32).fill(9) }] },
          missing,
          hash,
        );
        expect(yield* Effect.flip(redeemAccessToken(forged))).toEqual(new InvalidAccessToken());
        const valid = yield* signAccessLink(accessKeys, missing, hash);
        expect(yield* Effect.flip(redeemAccessToken(valid))).toEqual(new InvalidAccessToken());
      }),
    ).pipe(Effect.provide(auditLayer())),
  );
});

describe("the webhook", () => {
  it.effect("queues one run per paid order, ignores foreign sessions and refuses a mismatch", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder();
        const object = session(order.id);
        const foreign = yield* deliver("evt_foreign", "checkout.session.completed", {
          ...object,
          id: "cs_other_product",
        });
        expect(foreign).toEqual({ duplicate: false, orderId: null, startRun: null });
        expect(
          yield* Effect.flip(
            deliver("evt_bad", "checkout.session.completed", { ...object, amount_total: 1 }),
          ),
        ).toEqual(new PaymentMismatch());
        const paid = yield* deliver("evt_paid", "checkout.session.completed", object);
        expect(paid.orderId).toBe(order.id);
        expect(paid.startRun?.sequence).toBe(1);
        expect(yield* deliver("evt_paid", "checkout.session.completed", object)).toEqual({
          duplicate: true,
          orderId: null,
          startRun: null,
        });
        const again = yield* deliver("evt_paid_again", "checkout.session.completed", object);
        expect(again.startRun).toBeNull();
        const stored = yield* getOrder(order.id, owner);
        expect(stored.order.status).toBe("paid");
        expect(Arr.map(stored.runs, (run) => [run.sequence, run.status])).toEqual([[1, "queued"]]);
        expect(stored.order.recheck_deadline).toBeNull();
        // The mismatch recorded nothing: a later delivery of the same id still counts.
        expect((yield* deliver("evt_bad", "checkout.session.completed", object)).duplicate).toBe(
          false,
        );
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("refuses a paid session that differs from its order in any checked field", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder();
        const object = session(order.id);
        const other = "00000000-0000-4000-8000-000000000000";
        const mismatches = [
          { client_reference_id: other },
          { metadata: { order_id: other } },
          { metadata: null },
          { amount_total: 9900 },
          { currency: "usd" },
          { status: "open" },
          { payment_intent: 1 },
          { payment_intent: "" },
        ];
        yield* Effect.forEach(mismatches, (changed, index) =>
          Effect.gen(function* () {
            const refused = deliver(`evt_${index}`, "checkout.session.completed", {
              ...object,
              ...changed,
            });
            expect([changed, yield* Effect.flip(refused)]).toEqual([
              changed,
              new PaymentMismatch(),
            ]);
          }),
        );
        expect((yield* getOrder(order.id, owner)).order.status).toBe("pending");
        expect((yield* deliver("evt_paid", "checkout.session.completed", object)).orderId).toBe(
          order.id,
        );
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("is unavailable when each webhook secret is empty", () =>
    atNow(
      Effect.gen(function* () {
        const body = utf8(yield* jsonText({ id: "evt", type: "charge.refunded" }));
        const header = yield* signature(body, Math.floor(now / 1000));
        const unavailable = handleWebhook(body, header).pipe(
          Effect.provideService(SiteAuditSettings, {
            ...settings,
            webhookSecrets: [Redacted.make(""), Redacted.make("")],
          }),
        );
        expect(yield* Effect.flip(unavailable)).toEqual(new AuditsUnavailable());
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("a refund before the payment marks the order refunded and starts no run", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder("cs_early_refund");
        yield* deliver("evt_early_refund", "charge.refunded", { payment_intent: "pi_early" });
        const late = yield* deliver(
          "evt_late_paid",
          "checkout.session.completed",
          session(order.id, "cs_early_refund", "pi_early"),
        );
        expect(late.startRun).toBeNull();
        const stored = yield* getOrder(order.id, owner);
        expect(stored.order.status).toBe("refunded");
        expect(stored.runs).toEqual([]);
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("a refund after the payment blocks a recheck and keeps the runs", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder();
        const paid = yield* deliver("evt_paid", "checkout.session.completed", session(order.id));
        const audits = yield* SiteAudits;
        const runId = paid.startRun?.id ?? "";
        yield* audits.claimRun(runId, 1, 0);
        yield* audits.finishRun(runId, { status: "completed", reportSha256: new Uint8Array(32) });
        const completed = yield* getOrder(order.id, owner);
        expect(completed.order.recheck_deadline).toBe(now + 14 * 86_400_000);
        expect((yield* requestRecheck(order.id, owner)).sequence).toBe(2);
        expect(yield* Effect.flip(requestRecheck(order.id, owner))).toEqual(
          new RecheckRefused({ reason: "recheck_used" }),
        );
        yield* deliver("evt_refund", "charge.refunded", { payment_intent: "pi_fixture" });
        const refunded = yield* getOrder(order.id, owner);
        expect(refunded.order.status).toBe("refunded");
        expect(refunded.runs).toHaveLength(2);
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("an expired session expires a pending order", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder();
        const expired = yield* deliver("evt_expired", "checkout.session.expired", {
          id: "cs_fixture",
        });
        expect(expired.orderId).toBe(order.id);
        expect((yield* getOrder(order.id, owner)).order.status).toBe("expired");
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect(
    "ignores an unpaid session, another mode, an unknown type and a refund without intent",
    () =>
      atNow(
        Effect.gen(function* () {
          const order = yield* pendingOrder();
          const object = session(order.id);
          const deliveries: ReadonlyArray<readonly [string, string, unknown]> = [
            ["evt_1", "checkout.session.completed", { ...object, payment_status: "unpaid" }],
            ["evt_2", "checkout.session.completed", { ...object, mode: "subscription" }],
            ["evt_3", "customer.created", object],
            ["evt_4", "charge.refunded", { payment_intent: "" }],
          ];
          for (const [id, type, body] of deliveries) {
            expect(yield* deliver(id, type, body)).toEqual({
              duplicate: false,
              orderId: null,
              startRun: null,
            });
          }
          expect((yield* getOrder(order.id, owner)).order.status).toBe("pending");
        }),
      ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("refuses a paid session without a usable payment intent", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder();
        expect(
          yield* Effect.flip(
            deliver("evt_x", "checkout.session.completed", {
              ...session(order.id),
              payment_intent: Str.repeat("p", 256),
            }),
          ),
        ).toEqual(new PaymentMismatch());
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("refuses a bad signature and is unavailable without a secret", () =>
    atNow(
      Effect.gen(function* () {
        const body = utf8(yield* jsonText({ id: "evt", type: "charge.refunded" }));
        expect(yield* Effect.flip(handleWebhook(body, "t=1,v1=00"))).toEqual(
          new InvalidSignature(),
        );
        const header = yield* signature(body, Math.floor(now / 1000));
        const unavailable = handleWebhook(body, header).pipe(
          Effect.provideService(SiteAuditSettings, { ...settings, webhookSecrets: [] }),
        );
        expect(yield* Effect.flip(unavailable)).toEqual(new AuditsUnavailable());
      }),
    ).pipe(Effect.provide(auditLayer())),
  );
});

/** A paid order of `owner` whose first run failed once. */
const failedOrder = Effect.gen(function* () {
  const order = yield* pendingOrder();
  const paid = yield* deliver("evt_paid", "checkout.session.completed", session(order.id));
  const runId = paid.startRun?.id ?? "";
  const audits = yield* SiteAudits;
  yield* audits.claimRun(runId, 1, 0);
  yield* audits.finishRun(runId, { status: "failed", error: "x", reportSha256: null });
  return { order, runId };
});

describe("retries and rechecks", () => {
  it.effect("a failed run retries with a new generation and stops at its budget", () =>
    atNow(
      Effect.gen(function* () {
        const { order, runId } = yield* failedOrder;
        const retried = yield* retryRun(order.id, owner);
        expect([retried.id, retried.status, retried.generation]).toEqual([runId, "queued", 1]);
        const audits = yield* SiteAudits;
        expect(Option.isNone(yield* audits.claimRun(runId, 1, 0))).toBe(true);
        for (const generation of [1, 2]) {
          expect(Option.isSome(yield* audits.claimRun(runId, generation + 1, generation))).toBe(
            true,
          );
          yield* audits.finishRun(runId, { status: "failed", error: "x", reportSha256: null });
          if (generation === 1) {
            yield* retryRun(order.id, owner);
          }
        }
        expect(yield* Effect.flip(retryRun(order.id, owner))).toEqual(
          new RetryRefused({ reason: "retry_limit" }),
        );
        const stored = yield* getOrder(order.id, owner);
        expect(stored.order.recheck_deadline).toBeNull();
        expect(stored.runs).toHaveLength(1);
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("refuses a retry of a queued run, an early recheck and another owner", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder();
        yield* deliver("evt_paid", "checkout.session.completed", session(order.id));
        expect(yield* Effect.flip(retryRun(order.id, owner))).toEqual(
          new RetryRefused({ reason: "not_retryable" }),
        );
        expect(yield* Effect.flip(requestRecheck(order.id, owner))).toEqual(
          new RecheckRefused({ reason: "initial_not_completed" }),
        );
        expect(yield* Effect.flip(retryRun(order.id, Str.repeat("z", 48)))).toEqual(
          new OrderNotFound(),
        );
        expect(yield* Effect.flip(requestRecheck(order.id, Str.repeat("z", 48)))).toEqual(
          new OrderNotFound(),
        );
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("names a reason when the first run completes during a refused recheck", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder();
        const paid = yield* deliver("evt_paid", "checkout.session.completed", session(order.id));
        const runId = paid.startRun?.id ?? "";
        const audits = yield* SiteAudits;
        yield* audits.claimRun(runId, 1, 0);
        const complete = audits.finishRun(runId, {
          status: "completed",
          reportSha256: new Uint8Array(32),
        });
        const refused = requestRecheck(order.id, owner).pipe(
          Effect.provideService(
            SiteAudits,
            SiteAudits.of({
              ...audits,
              requestRecheck: (orderId, hash) =>
                Effect.tapError(audits.requestRecheck(orderId, hash), () => complete),
            }),
          ),
        );
        expect(yield* Effect.flip(refused)).toEqual(new RecheckRefused({ reason: "recheck_used" }));
        expect((yield* requestRecheck(order.id, owner)).sequence).toBe(2);
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("names a reason when the run fails during a refused retry", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder();
        const paid = yield* deliver("evt_paid", "checkout.session.completed", session(order.id));
        const runId = paid.startRun?.id ?? "";
        const audits = yield* SiteAudits;
        yield* audits.claimRun(runId, 1, 0);
        const fail = audits.finishRun(runId, { status: "failed", error: "x", reportSha256: null });
        const refused = retryRun(order.id, owner).pipe(
          Effect.provideService(
            SiteAudits,
            SiteAudits.of({
              ...audits,
              retryRun: (orderId, hash) =>
                Effect.tap(audits.retryRun(orderId, hash), () => Effect.orDie(fail)),
            }),
          ),
        );
        expect(yield* Effect.flip(refused)).toEqual(new RetryRefused({ reason: "not_retryable" }));
        expect((yield* retryRun(order.id, owner)).status).toBe("queued");
      }),
    ).pipe(Effect.provide(auditLayer())),
  );
});

describe("checkout", () => {
  it.effect("never resumes a stored checkout URL outside the hosted Stripe page", () =>
    atNow(
      Effect.gen(function* () {
        for (const url of [
          "https://pay.evil.example/c/pay/cs_stored",
          "http://checkout.stripe.com/c",
        ]) {
          const order = yield* pendingOrder(`cs_${url.length}`, url);
          expect(yield* Effect.flip(resumeCheckout(order.id, owner))).toEqual(
            new CheckoutUnavailable(),
          );
        }
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("only the owner resumes a pending checkout, and a paid order cannot resume", () =>
    atNow(
      Effect.gen(function* () {
        const order = yield* pendingOrder("cs_resume");
        expect(yield* resumeCheckout(order.id, owner)).toBe(
          "https://checkout.stripe.com/c/pay/cs_resume",
        );
        expect(yield* Effect.flip(resumeCheckout(order.id, Str.repeat("x", 48)))).toEqual(
          new OrderNotFound(),
        );
        yield* deliver("evt_paid", "checkout.session.completed", session(order.id, "cs_resume"));
        expect(yield* Effect.flip(resumeCheckout(order.id, owner))).toEqual(new OrderNotPending());
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("gives the created order when its checkout is already attached", () =>
    atNow(
      Effect.gen(function* () {
        const audits = yield* SiteAudits;
        const stub = yield* StripeCheckout;
        const started = yield* createCheckout({
          url: "https://1.1.1.1/",
          plan: "standard",
          ownerToken: owner,
          locale: "en",
        }).pipe(
          Effect.provideService(StripeCheckout, {
            create: (order, locale) =>
              Effect.tap(stub.create(order, locale), (created) =>
                Effect.orDie(audits.attachCheckout(order.id, created.id, created.url)),
              ),
          }),
        );
        expect(started.order.status).toBe("pending");
        expect((yield* getOrder(started.order.id, owner)).order.checkout_url).toBe(
          started.checkoutUrl,
        );
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("offers the plans of the settings", () =>
    Effect.gen(function* () {
      expect(yield* plans).toEqual(settings.plans);
    }).pipe(Effect.provide(auditLayer())),
  );

  it.effect("refuses excluded audit targets before payment and keeps an accepted page path", () =>
    atNow(
      Effect.gen(function* () {
        for (const path of ["/?token=abc", "/file.pdf", "/logout"]) {
          expect(
            yield* Effect.flip(
              createCheckout({
                url: `https://1.1.1.1${path}`,
                plan: "standard",
                ownerToken: owner,
                locale: "en",
              }),
            ),
          ).toEqual(new InvalidAuditUrl());
        }
        const started = yield* createCheckout({
          url: "https://1.1.1.1/products/item",
          plan: "standard",
          ownerToken: owner,
          locale: "en",
        });
        expect(started.order.url).toBe("https://1.1.1.1/products/item");
        expect(started.checkoutUrl).toBe(
          `https://checkout.stripe.com/c/pay/cs_${started.order.id}`,
        );
        expect([
          started.order.amount_cents,
          started.order.currency,
          started.order.max_pages,
        ]).toEqual([3900, "eur", 100]);
        const large = yield* createCheckout({
          url: "https://1.1.1.1/",
          plan: "large",
          ownerToken: owner,
          locale: "en",
        });
        expect([large.order.amount_cents, large.order.currency, large.order.max_pages]).toEqual([
          9900,
          "eur",
          500,
        ]);
        const stored = yield* getOrder(started.order.id, owner);
        expect([stored.order.status, stored.order.checkout_id, stored.runs]).toEqual([
          "pending",
          `cs_${started.order.id}`,
          [],
        ]);
      }),
    ).pipe(Effect.provide(auditLayer())),
  );

  it.effect("refuses a closed shop, a short token, a bad URL, a private host and a bad plan", () =>
    atNow(
      Effect.gen(function* () {
        const input = { url: "example.com", plan: "standard", ownerToken: owner, locale: "en" };
        expect(
          yield* Effect.flip(
            createCheckout(input).pipe(
              Effect.provideService(SiteAuditSettings, { ...settings, enabled: false }),
            ),
          ),
        ).toEqual(new AuditsUnavailable());
        for (const missing of [
          { stripeSecretKey: null },
          { stripeSecretKey: Redacted.make("") },
          { webhookSecrets: [Redacted.make("")] },
        ]) {
          const closed = createCheckout(input).pipe(
            Effect.provideService(SiteAuditSettings, { ...settings, ...missing }),
          );
          expect(yield* Effect.flip(closed)).toEqual(new AuditsUnavailable());
        }
        expect(yield* Effect.flip(createCheckout({ ...input, ownerToken: "short" }))).toEqual(
          new InvalidOwnerToken(),
        );
        expect(yield* Effect.flip(createCheckout({ ...input, url: "localhost" }))).toEqual(
          new InvalidUrl(),
        );
        expect(yield* Effect.flip(createCheckout({ ...input, plan: "gold" }))).toEqual(
          new InvalidPlan(),
        );
        expect(
          yield* Effect.flip(
            createCheckout({ ...input, url: "blocked.example" }).pipe(
              Effect.provide(destinationCheck(["blocked.example"])),
            ),
          ),
        ).toEqual(new DestinationRefused());
        expect(
          yield* Effect.flip(createCheckout(input).pipe(Effect.provide(stripeStub(true)))),
        ).toEqual(new CheckoutUnavailable());
      }),
    ).pipe(Effect.provide(auditLayer())),
  );
});
