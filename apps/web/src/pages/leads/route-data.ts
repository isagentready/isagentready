/**
 * Server-context data passed from POST handlers of lead routes to the
 * same-request render (`next({ context })`). Plain runtime checks keep Effect
 * out of the browser bundle.
 */

export type VerifyOutcome =
  | "verified"
  | "verified_legacy"
  | "expired"
  | "invalid"
  | "enqueue_failed"
  | "unavailable"
  | "rate_limited";

export type UnsubscribeOutcome = "unsubscribed" | "invalid" | "unavailable";

const VERIFY_OUTCOME_LOOKUP: Readonly<Record<string, VerifyOutcome>> = {
  verified: "verified",
  verified_legacy: "verified_legacy",
  expired: "expired",
  invalid: "invalid",
  enqueue_failed: "enqueue_failed",
  unavailable: "unavailable",
  rate_limited: "rate_limited",
};

const UNSUBSCRIBE_OUTCOME_LOOKUP: Readonly<Record<string, UnsubscribeOutcome>> = {
  unsubscribed: "unsubscribed",
  invalid: "invalid",
  unavailable: "unavailable",
};

const readServerField = (loaderOptions: object, field: string): unknown => {
  if (!("serverContext" in loaderOptions)) {
    return undefined;
  }
  const bag = loaderOptions.serverContext;
  return typeof bag === "object" && bag !== null ? Reflect.get(bag, field) : undefined;
};

/** Reads the verification POST outcome from loader options, or `null` on GET. */
export const postedVerifyOutcome = (loaderOptions: object): VerifyOutcome | null => {
  const value = readServerField(loaderOptions, "leadVerifyOutcome");
  return typeof value === "string" && Object.hasOwn(VERIFY_OUTCOME_LOOKUP, value)
    ? (VERIFY_OUTCOME_LOOKUP[value] ?? null)
    : null;
};

/** Reads the unsubscribe POST outcome from loader options, or `null` on GET. */
export const postedUnsubscribeOutcome = (loaderOptions: object): UnsubscribeOutcome | null => {
  const value = readServerField(loaderOptions, "leadUnsubscribeOutcome");
  return typeof value === "string" && Object.hasOwn(UNSUBSCRIBE_OUTCOME_LOOKUP, value)
    ? (UNSUBSCRIBE_OUTCOME_LOOKUP[value] ?? null)
    : null;
};
