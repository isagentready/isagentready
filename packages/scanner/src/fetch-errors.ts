/**
 * The failures of the `Fetcher` service. Each Elixir error term of the
 * fetcher and the outbound transport maps to one `Schema.TaggedError`. The
 * port guide has the full table.
 *
 * Checkers report some reasons as text: `Helpers.reason_slug/2` makes a
 * `reason_code` and `inspect/1` fills `observed` and the details bindings.
 * `elixirReasonWord` and `inspectReason` reproduce both for each error.
 */
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";

const tag = <Name extends string>(name: Name): `@isagentready/scanner/${Name}` =>
  `@isagentready/scanner/${name}`;

/**
 * `%Req.TransportError{reason: atom}`: DNS, connect, TLS and timeout failures.
 * `reason` is the atom name, for example `timeout`, `nxdomain`, `econnrefused`,
 * `closed` or `tls_error`.
 */
export class TransportError extends Schema.TaggedError<TransportError>()(tag("TransportError"), {
  reason: Schema.String,
}) {}

/**
 * The transport reasons that the scanner keeps: the atoms of the Elixir
 * transport that a recorded scan shows, and the common POSIX connection
 * errors. The fetcher maps any other reason to `transport_error`, so a
 * reason code that holds a transport reason stays in the closed list of
 * `reason-codes.ts`.
 */
export const transportReasons = [
  "timeout",
  "closed",
  "econnrefused",
  "econnreset",
  "econnaborted",
  "ehostunreach",
  "enetunreach",
  "etimedout",
  "epipe",
  "eaddrnotavail",
  "enotconn",
  "nxdomain",
  "tls_error",
  "transport_error",
] as const;

const knownTransportReasons: ReadonlySet<string> = new Set(transportReasons);

/** The error with a transport reason outside `transportReasons` as `transport_error`. */
const isTransportError = Schema.is(TransportError);

export const closedTransportReason = <E>(error: E): E | TransportError =>
  isTransportError(error) && !knownTransportReasons.has(error.reason)
    ? new TransportError({ reason: "transport_error" })
    : error;

/** `{:body_too_large, limit}`: the response body exceeded `limit` bytes. */
export class BodyTooLarge extends Schema.TaggedError<BodyTooLarge>()(tag("BodyTooLarge"), {
  limit: Schema.Int,
}) {}

/** `{:unexpected_status, status}`: `fetch_json` got a status outside 200 to 299. */
export class UnexpectedStatus extends Schema.TaggedError<UnexpectedStatus>()(
  tag("UnexpectedStatus"),
  {
    status: Schema.Int,
  },
) {}

/** `:invalid_json`: the body is not valid JSON. */
export class InvalidJson extends Schema.TaggedError<InvalidJson>()(tag("InvalidJson"), {}) {}

/**
 * A URL or redirect policy refusal of the outbound transport. `reason` is the
 * Elixir atom: `invalid_url`, `invalid_scheme`, `missing_host`, `invalid_port`,
 * `url_has_credentials`, `private_ip`, `cross_origin_redirect`,
 * `cross_site_redirect`, `cross_site_request`, `too_many_redirects`,
 * `redirect_loop`, `redirect_downgrade`, `invalid_redirect`,
 * `post_redirect_not_allowed`, `redirect_policy_failed`.
 *
 * The fetcher of a site audit adds its own refusals, as
 * `Isagentready.SiteAudits.Fetcher` returns them: `robots_excluded`,
 * `robots_unavailable`, `excluded_crawl_redirect`,
 * `cross_origin_or_missing_audit_scope` and `invalid_or_oversized_body`.
 */
export class RequestRefused extends Schema.TaggedError<RequestRefused>()(tag("RequestRefused"), {
  reason: Schema.Literals([
    "invalid_url",
    "invalid_scheme",
    "missing_host",
    "invalid_port",
    "url_has_credentials",
    "private_ip",
    "cross_origin_redirect",
    "cross_site_redirect",
    "cross_site_request",
    "too_many_redirects",
    "redirect_loop",
    "redirect_downgrade",
    "invalid_redirect",
    "post_redirect_not_allowed",
    "redirect_policy_failed",
    "robots_excluded",
    "robots_unavailable",
    "excluded_crawl_redirect",
    "cross_origin_or_missing_audit_scope",
    "invalid_or_oversized_body",
  ]),
}) {}

/**
 * A response that the transport could not read. `reason` is the Elixir atom:
 * `invalid_content_encoding`, `invalid_content_length` or
 * `unsupported_content_encoding`.
 */
export class InvalidResponse extends Schema.TaggedError<InvalidResponse>()(tag("InvalidResponse"), {
  reason: Schema.Literals([
    "invalid_content_encoding",
    "invalid_content_length",
    "unsupported_content_encoding",
  ]),
}) {}

/** `:invalid_cors_probe_options`: `fetch_cors_probe` got options it cannot send. */
export class InvalidCorsProbeOptions extends Schema.TaggedError<InvalidCorsProbeOptions>()(
  tag("InvalidCorsProbeOptions"),
  {},
) {}

/** `:unsafe_protocol_headers`: `post_json` got a header outside the MCP allowlist. */
export class UnsafeProtocolHeaders extends Schema.TaggedError<UnsafeProtocolHeaders>()(
  tag("UnsafeProtocolHeaders"),
  {},
) {}

/** `:unsupported_fetcher_operation`: the upstream fetcher lacks an optional operation. */
export class UnsupportedFetcherOperation extends Schema.TaggedError<UnsupportedFetcherOperation>()(
  tag("UnsupportedFetcherOperation"),
  {},
) {}

/**
 * `:not_found` and other atoms that test fetchers of the Elixir suite return.
 * Production code does not create it. The stub fetcher uses it for a URL
 * without a canned response.
 */
export class StubFailure extends Schema.TaggedError<StubFailure>()(tag("StubFailure"), {
  reason: Schema.String,
}) {}

export type FetchError =
  | TransportError
  | BodyTooLarge
  | UnexpectedStatus
  | InvalidJson
  | RequestRefused
  | InvalidResponse
  | InvalidCorsProbeOptions
  | UnsafeProtocolHeaders
  | UnsupportedFetcherOperation
  | StubFailure;

/**
 * The word that `Helpers.reason_slug/2` reads from the Elixir term: the atom,
 * or the tag of a tuple. A `%Req.TransportError{}` struct is neither, so it
 * gives `undefined` and the slug ends in `unknown`.
 */
export const elixirReasonWord = (error: FetchError): string | undefined => {
  switch (error._tag) {
    case "@isagentready/scanner/TransportError":
      return undefined;
    case "@isagentready/scanner/BodyTooLarge":
      return "body_too_large";
    case "@isagentready/scanner/UnexpectedStatus":
      return "unexpected_status";
    case "@isagentready/scanner/InvalidJson":
      return "invalid_json";
    case "@isagentready/scanner/RequestRefused":
    case "@isagentready/scanner/InvalidResponse":
    case "@isagentready/scanner/StubFailure":
      return error.reason;
    case "@isagentready/scanner/InvalidCorsProbeOptions":
      return "invalid_cors_probe_options";
    case "@isagentready/scanner/UnsafeProtocolHeaders":
      return "unsafe_protocol_headers";
    case "@isagentready/scanner/UnsupportedFetcherOperation":
      return "unsupported_fetcher_operation";
    default: {
      const exhaustive: never = error;
      return exhaustive;
    }
  }
};

/** `inspect/1` of the Elixir error term, as checkers print it into `observed`. */
export const inspectReason = (error: FetchError): string => {
  switch (error._tag) {
    case "@isagentready/scanner/TransportError":
      return `%Req.TransportError{reason: :${error.reason}}`;
    case "@isagentready/scanner/BodyTooLarge":
      return `{:body_too_large, ${error.limit}}`;
    case "@isagentready/scanner/UnexpectedStatus":
      return `{:unexpected_status, ${error.status}}`;
    default:
      return `:${elixirReasonWord(error) ?? "unknown"}`;
  }
};

const fetchErrorTags: ReadonlySet<string> = new Set([
  tag("TransportError"),
  tag("BodyTooLarge"),
  tag("UnexpectedStatus"),
  tag("InvalidJson"),
  tag("RequestRefused"),
  tag("InvalidResponse"),
  tag("InvalidCorsProbeOptions"),
  tag("UnsafeProtocolHeaders"),
  tag("UnsupportedFetcherOperation"),
  tag("StubFailure"),
]);

/** Returns true for a value that is one of the fetch errors above. */
export const isFetchError = (value: unknown): value is FetchError =>
  typeof value === "object" &&
  value !== null &&
  "_tag" in value &&
  typeof value._tag === "string" &&
  fetchErrorTags.has(value._tag);

/**
 * The cause of a recoverable homepage fetch failure, as the access gate (1.8)
 * names it. A closed list: the gate never shows the text of an error.
 */
export type PageFetchFailure =
  | "body_too_large"
  | "redirect_downgrade"
  | "redirect_limit"
  | "tls_error"
  | "connection_closed"
  | "unreadable_response"
  | "other";

/** The causes that a reason of a refused request or a transport error names. */
const causeOfReason: Readonly<Record<string, PageFetchFailure>> = {
  redirect_downgrade: "redirect_downgrade",
  too_many_redirects: "redirect_limit",
  redirect_loop: "redirect_limit",
  tls_error: "tls_error",
  closed: "connection_closed",
  econnreset: "connection_closed",
};

const pageFetchCause = (error: FetchError): PageFetchFailure => {
  switch (error._tag) {
    case "@isagentready/scanner/BodyTooLarge":
      return "body_too_large";
    case "@isagentready/scanner/InvalidResponse":
      return "unreadable_response";
    case "@isagentready/scanner/RequestRefused":
    case "@isagentready/scanner/TransportError":
      return Rec.has(causeOfReason, error.reason)
        ? (causeOfReason[error.reason] ?? "other")
        : "other";
    default:
      return "other";
  }
};

/** A recoverable homepage fetch failure: its cause, and the body limit for `body_too_large`. */
export interface PageFailure {
  readonly cause: PageFetchFailure;
  readonly bodyLimit: number | null;
}

/** The failure of a recoverable homepage fetch, for the access gate. */
export const pageFailure = (error: FetchError): PageFailure => ({
  cause: pageFetchCause(error),
  bodyLimit: error._tag === "@isagentready/scanner/BodyTooLarge" ? error.limit : null,
});
