/**
 * The errors of the monitoring domain. Each error carries a fixed reason
 * code, never text from a request, a site or a secret, so a caller can map
 * it to a response and a log line can hold it.
 */
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const tag = <Name extends string>(name: Name): `@isagentready/monitoring/${Name}` =>
  `@isagentready/monitoring/${name}`;

/**
 * The resource does not exist, or the caller may not know that it exists.
 * Port of `{:error, :not_found}`.
 */
export class NotFound extends Schema.TaggedError<NotFound>()(tag("NotFound"), {}) {}

/** The reasons of `AccessDenied`. */
export const AccessDeniedReason = Schema.Literals([
  "not_authorized",
  "expired",
  "invalid_or_expired",
  "reauthentication_required",
]);
export type AccessDeniedReason = typeof AccessDeniedReason.Type;

/** The session, the token or the link does not allow the action. */
export class AccessDenied extends Schema.TaggedError<AccessDenied>()(tag("AccessDenied"), {
  reason: AccessDeniedReason,
}) {}

/** The codes of `InvalidInput`. Each code is a fixed message identifier for the caller. */
export const InvalidInputCode = Schema.Literals([
  "invalid",
  "required",
  "too_long",
  "invalid_url",
  "invalid_email",
  "unchanged",
  "invalid_schedule",
  "invalid_locale",
  "not_https",
  "not_allowed",
  "does_not_exist",
  "wrong_website",
  "not_completed",
  "missing_methodology",
  "profile_not_applicable",
  "duplicate_ids",
  "not_stable",
  "invalid_minimum_status",
  "not_required",
  "reason_required",
  "invalid_expiry",
  "ownership_not_verified",
  "invalid_cursor",
  "invalid_params",
]);
export type InvalidInputCode = typeof InvalidInputCode.Type;

/** A value from outside fails validation. `field` names the input field, not its value. */
export class InvalidInput extends Schema.TaggedError<InvalidInput>()(tag("InvalidInput"), {
  field: Schema.String,
  code: InvalidInputCode,
}) {}

/** The reasons of `StateConflict`. */
export const StateConflictReason = Schema.Literals([
  "claim_pending",
  "domain_already_monitored",
  "already_active",
  "invalid_state_transition",
  "missing_policy",
  "missing_verified_email",
  "ownership_required",
  "channel_limit_exceeded",
  "subscription_limit",
  "membership_conflict",
  "changed",
]);
export type StateConflictReason = typeof StateConflictReason.Type;

/** The current state does not allow the action. `changed` means: read again and decide again. */
export class StateConflict extends Schema.TaggedError<StateConflict>()(tag("StateConflict"), {
  reason: StateConflictReason,
}) {}

/** The rate limit refused the request. */
export class RateLimited extends Schema.TaggedError<RateLimited>()(tag("RateLimited"), {
  retryAfterSeconds: Schema.Int,
}) {}

/** The counter of a rate limit did not answer, so the request is refused. */
export class LimitUnavailable extends Schema.TaggedError<LimitUnavailable>()(
  tag("LimitUnavailable"),
  {},
) {}

/** The reasons of `ProofFailed`. */
export const ProofFailureReason = Schema.Literals([
  "record_not_found",
  "file_not_found",
  "invalid_proof",
  "unsafe_target",
  "temporarily_unavailable",
  "resolvers_disagree",
  "expired",
  "wildcard_record",
]);
export type ProofFailureReason = typeof ProofFailureReason.Type;

/** An ownership proof did not pass. */
export class ProofFailed extends Schema.TaggedError<ProofFailed>()(tag("ProofFailed"), {
  reason: ProofFailureReason,
}) {}

/** The reasons of `CallbackRejected`. Port of the errors of `Events.Webhook.verify/4`. */
export const CallbackRejectionReason = Schema.Literals([
  "http_4xx",
  "http_5xx",
  "timeout",
  "tls_error",
  "challenge_failed",
  "connection_refused",
  "invalid_scheme",
]);
export type CallbackRejectionReason = typeof CallbackRejectionReason.Type;

/** An MCP callback did not prove control of its URL. */
export class CallbackRejected extends Schema.TaggedError<CallbackRejected>()(
  tag("CallbackRejected"),
  { reason: CallbackRejectionReason },
) {}

/** A key list or a secret of the configuration is not valid. The message holds no key material. */
export class InvalidSecrets extends Schema.TaggedError<InvalidSecrets>()(tag("InvalidSecrets"), {
  message: Schema.String,
}) {}

/** A stored ciphertext does not decrypt: tampered data or an unknown key. */
export class DecryptionFailed extends Schema.TaggedError<DecryptionFailed>()(
  tag("DecryptionFailed"),
  {},
) {}

/** The value of a lookup, or `NotFound`. */
export const orNotFound = <A, E, R>(
  lookup: Effect.Effect<Option.Option<A>, E, R>,
): Effect.Effect<A, E | NotFound, R> =>
  Effect.flatMap(lookup, (found) =>
    Effect.mapError(Effect.fromOption(found), () => new NotFound()),
  );

/** The reason of the first failed check, in order, or `null`. */
export const firstDenial = (
  checks: ReadonlyArray<readonly [boolean, AccessDeniedReason]>,
): AccessDeniedReason | null => {
  for (const [failed, reason] of checks) {
    if (failed) {
      return reason;
    }
  }
  return null;
};
