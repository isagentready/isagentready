/**
 * The typed errors of the site audits. No error carries a token, a secret,
 * a request body or text from the audited site.
 */
import * as Schema from "effect/Schema";

const tag = <const Name extends string>(name: Name): `@isagentready/site-audits/${Name}` =>
  `@isagentready/site-audits/${name}`;

/** Checkout is off, or a payment credential is missing. */
export class AuditsUnavailable extends Schema.TaggedError<AuditsUnavailable>()(
  tag("AuditsUnavailable"),
  {},
) {}

/** The owner token is shorter than 32 bytes or longer than 4 096 bytes. */
export class InvalidOwnerToken extends Schema.TaggedError<InvalidOwnerToken>()(
  tag("InvalidOwnerToken"),
  {},
) {}

/** The URL is not a valid scan target (`:invalid_url`). */
export class InvalidUrl extends Schema.TaggedError<InvalidUrl>()(tag("InvalidUrl"), {}) {}

/** The URL is a scan target, but not a crawlable audit page (`:invalid_audit_url`). */
export class InvalidAuditUrl extends Schema.TaggedError<InvalidAuditUrl>()(
  tag("InvalidAuditUrl"),
  {},
) {}

/** The destination check refused the URL: a private address or a failed lookup. */
export class DestinationRefused extends Schema.TaggedError<DestinationRefused>()(
  tag("DestinationRefused"),
  {},
) {}

/** No plan has this identifier. */
export class InvalidPlan extends Schema.TaggedError<InvalidPlan>()(tag("InvalidPlan"), {}) {}

/** Stripe did not give a trusted hosted checkout. */
export class CheckoutUnavailable extends Schema.TaggedError<CheckoutUnavailable>()(
  tag("CheckoutUnavailable"),
  {},
) {}

/** No order exists for this identifier and this owner. Also for a malformed identifier. */
export class OrderNotFound extends Schema.TaggedError<OrderNotFound>()(tag("OrderNotFound"), {}) {}

/** The order is not pending, so its checkout cannot resume. */
export class OrderNotPending extends Schema.TaggedError<OrderNotPending>()(
  tag("OrderNotPending"),
  {},
) {}

/** The access link is not valid, has expired, or names another order. */
export class InvalidAccessToken extends Schema.TaggedError<InvalidAccessToken>()(
  tag("InvalidAccessToken"),
  {},
) {}

/** A recheck is not possible. The reason is the Elixir rollback reason. */
export class RecheckRefused extends Schema.TaggedError<RecheckRefused>()(tag("RecheckRefused"), {
  reason: Schema.Literals(["not_paid", "initial_not_completed", "recheck_expired", "recheck_used"]),
}) {}

/** A retry is not possible. The reason is the Elixir rollback reason. */
export class RetryRefused extends Schema.TaggedError<RetryRefused>()(tag("RetryRefused"), {
  reason: Schema.Literals(["not_paid", "not_retryable", "retry_limit"]),
}) {}

/** The webhook signature, its timestamp or the event shape is not valid. */
export class InvalidSignature extends Schema.TaggedError<InvalidSignature>()(
  tag("InvalidSignature"),
  {},
) {}

/** A paid event does not match the stored purchase. Stripe delivers it again later. */
export class PaymentMismatch extends Schema.TaggedError<PaymentMismatch>()(
  tag("PaymentMismatch"),
  {},
) {}

/**
 * The audit runner did not give a result. `not_ready`: no runner started, so
 * the step can run again later. `page_failed`: the runner stopped on the
 * page of the step (a crash or the hard deadline). `replaced`: a later
 * attempt of the run uses the runner, so this attempt must end.
 */
export class AuditEngineUnavailable extends Schema.TaggedError<AuditEngineUnavailable>()(
  tag("AuditEngineUnavailable"),
  { reason: Schema.Literals(["not_ready", "page_failed", "replaced"]) },
) {}
