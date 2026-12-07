/**
 * E-mail addresses in the data layer. Each address column stores the
 * entered form, and its key column stores the canonical key of
 * `@isagentready/email-address`. SQL compares keys only.
 */
import {
  emailKey,
  type EmailAddress,
  InvalidEmailAddress,
  parseEmailAddress,
} from "@isagentready/email-address";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";

export { InvalidEmailAddress, type EmailAddress };

/** Parses an address at the boundary of a function. */
export const parseAddress = (input: string): Effect.Effect<EmailAddress, InvalidEmailAddress> =>
  Effect.fromResult(parseEmailAddress(input));

/**
 * The key of an address that a statement compares with a stored key. An
 * invalid address gets a key that no row has, so the comparison fails.
 */
export const keyOrNone = (input: string): string => Result.getOrElse(emailKey(input), () => "");

/** A channel target: an e-mail address, or a webhook URL whose key is the trimmed URL. */
export const parseChannelTarget = (
  kind: "email" | "webhook",
  target: string,
): Effect.Effect<EmailAddress, InvalidEmailAddress> =>
  kind === "email"
    ? parseAddress(target)
    : Effect.succeed({ entered: Str.trim(target), key: Str.trim(target) });
