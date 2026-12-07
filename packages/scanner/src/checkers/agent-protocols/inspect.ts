/**
 * The reason terms of the live verification and their `inspect/1` text, as
 * the checks print them into a `skip_reason` and a reason code.
 *
 * Deliberate difference: a reason never holds text from a scanned site. The
 * Elixir code prints the error code of an MCP server into the reason, for
 * example `{:modern_discovery_error, "drop table users"}`, and the reason
 * code then holds the words of the site. The port prints the closed atom
 * (`:modern_discovery_error`), and the live check keeps the error code as
 * bounded data in `observed`. A transport reason that is not one word
 * prints as `transport_error`.
 */
import { type FetchError, inspectReason, TransportError } from "../../fetch-errors.ts";
import type { JsonValue } from "../../json.ts";

/** An Elixir reason term of the live verification. */
export type ReasonTerm =
  | { readonly _tag: "Atom"; readonly name: string }
  | { readonly _tag: "RequestFailed"; readonly error: FetchError }
  | {
      readonly _tag: "Coded";
      readonly name: "modern_discovery_error" | "resource_read_error";
      readonly code: JsonValue | undefined;
    }
  | {
      readonly _tag: "AuthenticationRequired";
      readonly challenge: boolean;
      readonly status: number;
      readonly method: string;
    };

export const atom = (name: string): ReasonTerm => ({ _tag: "Atom", name });

// One lowercase word, as the atom names of the transport errors. Linear.
const transportWord = /^[a-z][a-z0-9_]{0,63}$/;

/** The fetch error with a transport reason from the closed set of words. */
export const boundedFetchError = (error: FetchError): FetchError =>
  error._tag === "@isagentready/scanner/TransportError" && !transportWord.test(error.reason)
    ? new TransportError({ reason: "transport_error" })
    : error;

/** `inspect/1` of a reason term, without text from the site. */
export const inspectTerm = (term: ReasonTerm): string => {
  switch (term._tag) {
    case "Atom":
      return `:${term.name}`;
    case "RequestFailed":
      return `{:request_failed, ${inspectReason(boundedFetchError(term.error))}}`;
    case "Coded":
      return `:${term.name}`;
    case "AuthenticationRequired":
      return `{:authentication_required, ${term.status}}`;
  }
};
