/**
 * Port of the order flows of `Isagentready.SiteAudits`: checkout, owner
 * access, private access links, rechecks, retries and the Stripe webhook.
 *
 * Each action for an owner proves the owner first: the data layer reads and
 * writes only the order whose `owner_hash` matches, in the same statement or
 * batch as the change. A caller cannot skip that check.
 *
 * An action that creates or requeues a run returns it. The caller then
 * starts the audit workflow for the run (see `Runs.ts`).
 */
import type { SiteAuditOrderRow, SiteAuditRunRow } from "@isagentready/db/Rows";
import {
  type OrderWithRuns,
  recheckRefusal,
  retryRefusal,
  SiteAudits,
} from "@isagentready/db/SiteAudits";
import type { QueryError } from "@isagentready/db/Errors";
import { parseTarget } from "@isagentready/tools/target";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";
import {
  authorizationHash,
  ownerHash,
  signAccessLink,
  signAccessToken,
  validTokenSize,
  verifyAccessLink,
} from "./Access.ts";
import { hex, sha256, utf8 } from "./Crypto.ts";
import { normalizeCandidate } from "./Crawler.ts";
import {
  AuditsUnavailable,
  CheckoutUnavailable,
  DestinationRefused,
  InvalidAccessToken,
  InvalidAuditUrl,
  InvalidOwnerToken,
  InvalidPlan,
  InvalidUrl,
  OrderNotFound,
  OrderNotPending,
  PaymentMismatch,
  RecheckRefused,
  RetryRefused,
  type InvalidSignature,
} from "./Errors.ts";
import { auditsAvailable, SiteAuditSettings } from "./Settings.ts";
import {
  classifyEvent,
  isTrustedCheckoutUrl,
  paymentMatches,
  StripeCheckout,
  verifyStripeEvent,
} from "./Stripe.ts";

/**
 * The DNS check of a destination (`OutboundTransport.validate_url/1`): it
 * resolves the host and refuses a private address. The caller supplies it on
 * the pinned outbound transport.
 */
export interface DestinationCheckShape {
  readonly validate: (url: string) => Effect.Effect<void, DestinationRefused>;
}

export class DestinationCheck extends Context.Service<DestinationCheck, DestinationCheckShape>()(
  "@isagentready/site-audits/DestinationCheck",
) {}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `Ecto.UUID.cast/1` of a text id: the lower-case form, or `None`. */
const orderIdOf = (id: string): Option.Option<string> =>
  uuidPattern.test(id) ? Option.some(Str.toLowerCase(id)) : Option.none();

/** `plans/0`. */
export const plans = Effect.map(Effect.service(SiteAuditSettings), (settings) => settings.plans);

/** `available?/0`. */
export const available = Effect.map(Effect.service(SiteAuditSettings), auditsAvailable);

/** The result of a started purchase. */
export interface CheckoutStarted {
  readonly order: SiteAuditOrderRow;
  readonly checkoutUrl: string;
}

/**
 * `create_checkout/3`: checks the target and the plan, stores a pending
 * order of the owner and starts a hosted Stripe payment. The browser return
 * never marks an order paid; only a verified webhook event does.
 */
export const createCheckout = (input: {
  readonly url: unknown;
  readonly plan: unknown;
  readonly ownerToken: string;
  readonly locale: string;
}): Effect.Effect<
  CheckoutStarted,
  | AuditsUnavailable
  | InvalidOwnerToken
  | InvalidUrl
  | InvalidAuditUrl
  | DestinationRefused
  | InvalidPlan
  | CheckoutUnavailable
  | QueryError,
  SiteAuditSettings | SiteAudits | StripeCheckout | DestinationCheck
> =>
  Effect.gen(function* () {
    const settings = yield* SiteAuditSettings;
    if (!auditsAvailable(settings)) {
      return yield* new AuditsUnavailable();
    }
    if (!validTokenSize(input.ownerToken)) {
      return yield* new InvalidOwnerToken();
    }
    const target = yield* Effect.mapError(parseTarget(input.url), () => new InvalidUrl());
    if (normalizeCandidate(target.url, target.url) === null) {
      return yield* new InvalidAuditUrl();
    }
    yield* (yield* DestinationCheck).validate(target.url);
    const plan = Arr.findFirst(settings.plans, (candidate) => candidate.id === input.plan);
    if (Option.isNone(plan)) {
      return yield* new InvalidPlan();
    }
    const audits = yield* SiteAudits;
    const order = yield* audits.createOrder({
      url: target.url,
      ownerHash: yield* ownerHash(input.ownerToken),
      plan: plan.value.id,
      amountCents: plan.value.amountCents,
      currency: plan.value.currency,
      maxPages: plan.value.maxPages,
    });
    const session = yield* (yield* StripeCheckout).create(order, input.locale);
    const attached = yield* audits.attachCheckout(order.id, session.id, session.url);
    return { order: Option.getOrElse(attached, () => order), checkoutUrl: session.url };
  });

/** The owner hash that a token proves for an order, or `OrderNotFound`. */
const ownerOf = (
  id: string,
  token: string,
): Effect.Effect<
  { readonly orderId: string; readonly hash: string },
  OrderNotFound,
  SiteAuditSettings
> =>
  Effect.gen(function* () {
    const orderId = orderIdOf(id);
    if (Option.isNone(orderId)) {
      return yield* new OrderNotFound();
    }
    const settings = yield* SiteAuditSettings;
    const hash = yield* Effect.mapError(
      authorizationHash(settings.accessKeys, orderId.value, token),
      () => new OrderNotFound(),
    );
    return { orderId: orderId.value, hash };
  });

/** `get_order/2`: the order and its runs, only for its owner or its access link. */
export const getOrder = (
  id: string,
  token: string,
): Effect.Effect<OrderWithRuns, OrderNotFound | QueryError, SiteAuditSettings | SiteAudits> =>
  Effect.gen(function* () {
    const owner = yield* ownerOf(id, token);
    const found = yield* (yield* SiteAudits).getOwnedOrder(owner.orderId, owner.hash);
    return Option.isSome(found) ? found.value : yield* new OrderNotFound();
  });

/**
 * `access_token/2`: a private access link for the owner of an order. The
 * link is valid for 24 hours and for one exchange (`redeemAccessToken`).
 */
export const accessToken = (
  id: string,
  token: string,
): Effect.Effect<string, OrderNotFound | QueryError, SiteAuditSettings | SiteAudits> =>
  Effect.gen(function* () {
    const { order } = yield* getOrder(id, token);
    const settings = yield* SiteAuditSettings;
    return yield* signAccessLink(settings.accessKeys, order.id, order.owner_hash);
  });

/** The result of an exchanged access link: the order and the access grant for a browser cookie. */
export interface RedeemedAccess {
  readonly orderId: string;
  readonly grant: string;
}

/**
 * `redeem_access_token/1`: exchanges a valid access link of an existing
 * order, one time, for an access grant. A second exchange, an expired link
 * and a link of a missing order give `InvalidAccessToken`.
 */
export const redeemAccessToken = (
  link: string,
): Effect.Effect<RedeemedAccess, InvalidAccessToken | QueryError, SiteAuditSettings | SiteAudits> =>
  Effect.gen(function* () {
    const settings = yield* SiteAuditSettings;
    const granted = yield* verifyAccessLink(settings.accessKeys, link);
    if (Option.isNone(granted)) {
      return yield* new InvalidAccessToken();
    }
    const { orderId, ownerHash: hash } = granted.value;
    const audits = yield* SiteAudits;
    if (Option.isNone(yield* audits.getOwnedOrder(orderId, hash))) {
      return yield* new InvalidAccessToken();
    }
    const digest = hex(yield* sha256(utf8(link)));
    if (!(yield* audits.consumeAccessLink(digest, orderId))) {
      return yield* new InvalidAccessToken();
    }
    return { orderId, grant: yield* signAccessToken(settings.accessKeys, orderId, hash) };
  });

/**
 * `request_recheck/2`: creates the included recheck run of a paid order in
 * its window, once. The caller starts the workflow of the returned run.
 */
export const requestRecheck = (
  id: string,
  token: string,
): Effect.Effect<
  SiteAuditRunRow,
  OrderNotFound | RecheckRefused | QueryError,
  SiteAuditSettings | SiteAudits
> =>
  Effect.gen(function* () {
    const owner = yield* ownerOf(id, token);
    const audits = yield* SiteAudits;
    return yield* audits.requestRecheck(owner.orderId, owner.hash).pipe(
      Effect.catchTag("@isagentready/db/BatchConflict", () =>
        Effect.gen(function* () {
          const found = yield* audits.getOwnedOrder(owner.orderId, owner.hash);
          if (Option.isNone(found)) {
            return yield* new OrderNotFound();
          }
          const now = yield* Clock.currentTimeMillis;
          const reason = Option.getOrElse(
            recheckRefusal(found.value, now),
            () => "recheck_used" as const,
          );
          return yield* new RecheckRefused({ reason });
        }),
      ),
    );
  });

/**
 * `retry_run/2`: queues the last failed run of a paid order again, under the
 * attempt limit, with a new generation. The caller starts its workflow.
 */
export const retryRun = (
  id: string,
  token: string,
): Effect.Effect<
  SiteAuditRunRow,
  OrderNotFound | RetryRefused | QueryError,
  SiteAuditSettings | SiteAudits
> =>
  Effect.gen(function* () {
    const owner = yield* ownerOf(id, token);
    const audits = yield* SiteAudits;
    const run = yield* audits.retryRun(owner.orderId, owner.hash);
    if (Option.isSome(run)) {
      return run.value;
    }
    const found = yield* audits.getOwnedOrder(owner.orderId, owner.hash);
    if (Option.isNone(found)) {
      return yield* new OrderNotFound();
    }
    const reason = Option.getOrElse(retryRefusal(found.value), () => "not_retryable" as const);
    return yield* new RetryRefused({ reason });
  });

/** `resume_checkout/2`: the trusted hosted payment URL of a pending order, for its owner. */
export const resumeCheckout = (
  id: string,
  token: string,
): Effect.Effect<
  string,
  OrderNotFound | OrderNotPending | CheckoutUnavailable | QueryError,
  SiteAuditSettings | SiteAudits
> =>
  Effect.gen(function* () {
    const { order } = yield* getOrder(id, token);
    if (order.status !== "pending") {
      return yield* new OrderNotPending();
    }
    const url = order.checkout_url ?? "";
    return isTrustedCheckoutUrl(url) ? url : yield* new CheckoutUnavailable();
  });

/** What a webhook delivery changed. */
export interface WebhookOutcome {
  /** `true` when the event id was processed before: nothing changed. */
  readonly duplicate: boolean;
  /** The order that changed, for the progress broadcast. */
  readonly orderId: string | null;
  /** A new first run. The caller starts its audit workflow. */
  readonly startRun: SiteAuditRunRow | null;
}

/**
 * `handle_webhook/2`: verifies the raw body, then applies the event once. A
 * paid session must match its stored order: amount, currency, references
 * and status. A mismatch records nothing, so Stripe delivers it again.
 */
export const handleWebhook = (
  body: Uint8Array,
  signature: string,
): Effect.Effect<
  WebhookOutcome,
  AuditsUnavailable | InvalidSignature | PaymentMismatch | QueryError,
  SiteAuditSettings | SiteAudits
> =>
  Effect.gen(function* () {
    const settings = yield* SiteAuditSettings;
    if (!Arr.some(settings.webhookSecrets, (secret) => Redacted.value(secret) !== "")) {
      return yield* new AuditsUnavailable();
    }
    const event = yield* verifyStripeEvent(body, signature, settings.webhookSecrets);
    const audits = yield* SiteAudits;
    const classified = classifyEvent(event);
    if (classified.kind !== "paid_session") {
      const result = yield* audits.applyEvent(classified);
      return {
        duplicate: result.duplicate,
        orderId: Option.getOrNull(Option.map(result.order, (order) => order.id)),
        startRun: null,
      };
    }
    if (classified.paymentIntentId === null) {
      return yield* new PaymentMismatch();
    }
    const order =
      classified.checkoutId === null
        ? Option.none()
        : yield* audits.getOrderByCheckout(classified.checkoutId);
    if (Option.isNone(order) || classified.checkoutId === null) {
      const result = yield* audits.applyEvent({ kind: "ignored", eventId: classified.eventId });
      return { duplicate: result.duplicate, orderId: null, startRun: null };
    }
    if (!paymentMatches(order.value, classified.object)) {
      return yield* new PaymentMismatch();
    }
    const result = yield* audits.applyEvent({
      kind: "paid",
      eventId: classified.eventId,
      checkoutId: classified.checkoutId,
      paymentIntentId: classified.paymentIntentId,
    });
    return {
      duplicate: result.duplicate,
      orderId: result.duplicate ? null : order.value.id,
      startRun: Option.getOrNull(result.run),
    };
  });
