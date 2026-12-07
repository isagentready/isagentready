/**
 * The failures of the outbound transport. Each Elixir error term of
 * `Isagentready.OutboundTransport` maps to one tagged error.
 * `docs/development/outbound-transport.md` has the table, and `elixirTerm`
 * gives the Elixir text of each failure.
 */
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

const tag = <Name extends string>(name: Name): `@isagentready/outbound-transport/${Name}` =>
  `@isagentready/outbound-transport/${name}`;

/** `:invalid_url`: an empty DNS label, or a URL that is not a string. */
export class InvalidUrl extends Schema.TaggedError<InvalidUrl>()(tag("InvalidUrl"), {}) {}

/** `:invalid_scheme`: the scheme is not `http` or `https`. */
export class InvalidScheme extends Schema.TaggedError<InvalidScheme>()(tag("InvalidScheme"), {}) {}

/** `:missing_host`: the URL has no host or an empty host. */
export class MissingHost extends Schema.TaggedError<MissingHost>()(tag("MissingHost"), {}) {}

/** `:url_has_credentials`: the URL has a userinfo part. */
export class UrlHasCredentials extends Schema.TaggedError<UrlHasCredentials>()(
  tag("UrlHasCredentials"),
  {},
) {}

/** `:invalid_port`: the port is outside 1 to 65535, or `URI.new/1` refuses the text. */
export class InvalidPort extends Schema.TaggedError<InvalidPort>()(tag("InvalidPort"), {}) {}

/** `:private_ip`: the host is `localhost`, or an address is not globally routable. */
export class PrivateAddress extends Schema.TaggedError<PrivateAddress>()(
  tag("PrivateAddress"),
  {},
) {}

/**
 * `:dns_resolution_failed`: no address family returned an address.
 * `request` reports it as `TransportError` with the reason `nxdomain`.
 */
export class DnsResolutionFailed extends Schema.TaggedError<DnsResolutionFailed>()(
  tag("DnsResolutionFailed"),
  {},
) {}

/** `:redirect_loop`: a redirect goes to a URL of the same request again. */
export class RedirectLoop extends Schema.TaggedError<RedirectLoop>()(tag("RedirectLoop"), {}) {}

/** `:too_many_redirects`: the redirect count reached `maxRedirects`. */
export class TooManyRedirects extends Schema.TaggedError<TooManyRedirects>()(
  tag("TooManyRedirects"),
  {},
) {}

/** `:invalid_redirect`: the `Location` value is not UTF-8 or not a URI reference. */
export class InvalidRedirect extends Schema.TaggedError<InvalidRedirect>()(
  tag("InvalidRedirect"),
  {},
) {}

/** `:redirect_downgrade`: a redirect from HTTPS to HTTP. */
export class RedirectDowngrade extends Schema.TaggedError<RedirectDowngrade>()(
  tag("RedirectDowngrade"),
  {},
) {}

/** `:cross_origin_redirect`: a redirect outside the `sameOrigin` origin. */
export class CrossOriginRedirect extends Schema.TaggedError<CrossOriginRedirect>()(
  tag("CrossOriginRedirect"),
  {},
) {}

/** `:post_redirect_not_allowed`: a POST request got a redirect. */
export class PostRedirectNotAllowed extends Schema.TaggedError<PostRedirectNotAllowed>()(
  tag("PostRedirectNotAllowed"),
  {},
) {}

/** `{:error, reason}` from the redirect validator. `reason` is the text of the refusal. */
export class RedirectRefused extends Schema.TaggedError<RedirectRefused>()(tag("RedirectRefused"), {
  reason: Schema.String,
}) {}

/** `:redirect_policy_failed`: the redirect validator raised an exception. */
export class RedirectPolicyFailed extends Schema.TaggedError<RedirectPolicyFailed>()(
  tag("RedirectPolicyFailed"),
  {},
) {}

/** `{:body_too_large, limit}`: the response body, or its decoded form, is over `limit` bytes. */
export class BodyTooLarge extends Schema.TaggedError<BodyTooLarge>()(tag("BodyTooLarge"), {
  limit: Schema.Int,
}) {}

/** `:invalid_content_length`: a `content-length` value that is not an integer. */
export class InvalidContentLength extends Schema.TaggedError<InvalidContentLength>()(
  tag("InvalidContentLength"),
  {},
) {}

/** `{:unsupported_content_encoding, encoding}`: an encoding other than gzip or identity. */
export class UnsupportedContentEncoding extends Schema.TaggedError<UnsupportedContentEncoding>()(
  tag("UnsupportedContentEncoding"),
  { encoding: Schema.String },
) {}

/** `:invalid_content_encoding`: a gzip body that does not decode. */
export class InvalidContentEncoding extends Schema.TaggedError<InvalidContentEncoding>()(
  tag("InvalidContentEncoding"),
  {},
) {}

/** `{:request_body_too_large, limit}`: the POST body is over `limit` bytes. */
export class RequestBodyTooLarge extends Schema.TaggedError<RequestBodyTooLarge>()(
  tag("RequestBodyTooLarge"),
  { limit: Schema.Int },
) {}

/** `:request_body_not_allowed`: a body for a method other than POST. */
export class RequestBodyNotAllowed extends Schema.TaggedError<RequestBodyNotAllowed>()(
  tag("RequestBodyNotAllowed"),
  {},
) {}

/** `:invalid_total_timeout`: the total timeout is not a positive integer. */
export class InvalidTotalTimeout extends Schema.TaggedError<InvalidTotalTimeout>()(
  tag("InvalidTotalTimeout"),
  {},
) {}

/**
 * `%Req.TransportError{reason: reason}`: DNS, connection, TLS, protocol and
 * timeout failures. `reason` is the atom name, for example `timeout`,
 * `nxdomain`, `econnrefused`, `closed`, `tls_error` or `transport_error`.
 */
export class TransportError extends Schema.TaggedError<TransportError>()(tag("TransportError"), {
  reason: Schema.String,
}) {}

/** A failure of URL and address validation. */
export type DestinationError =
  | InvalidUrl
  | InvalidScheme
  | MissingHost
  | UrlHasCredentials
  | InvalidPort
  | PrivateAddress
  | DnsResolutionFailed;

/** A failure of `request`. */
export type RequestError =
  | Exclude<DestinationError, DnsResolutionFailed>
  | RedirectLoop
  | TooManyRedirects
  | InvalidRedirect
  | RedirectDowngrade
  | CrossOriginRedirect
  | PostRedirectNotAllowed
  | RedirectRefused
  | RedirectPolicyFailed
  | BodyTooLarge
  | InvalidContentLength
  | UnsupportedContentEncoding
  | InvalidContentEncoding
  | RequestBodyTooLarge
  | RequestBodyNotAllowed
  | InvalidTotalTimeout
  | TransportError;

const atomTerms = {
  [tag("InvalidUrl")]: ":invalid_url",
  [tag("InvalidScheme")]: ":invalid_scheme",
  [tag("MissingHost")]: ":missing_host",
  [tag("UrlHasCredentials")]: ":url_has_credentials",
  [tag("InvalidPort")]: ":invalid_port",
  [tag("PrivateAddress")]: ":private_ip",
  [tag("DnsResolutionFailed")]: ":dns_resolution_failed",
  [tag("RedirectLoop")]: ":redirect_loop",
  [tag("TooManyRedirects")]: ":too_many_redirects",
  [tag("InvalidRedirect")]: ":invalid_redirect",
  [tag("RedirectDowngrade")]: ":redirect_downgrade",
  [tag("CrossOriginRedirect")]: ":cross_origin_redirect",
  [tag("PostRedirectNotAllowed")]: ":post_redirect_not_allowed",
  [tag("RedirectPolicyFailed")]: ":redirect_policy_failed",
  [tag("InvalidContentLength")]: ":invalid_content_length",
  [tag("InvalidContentEncoding")]: ":invalid_content_encoding",
  [tag("RequestBodyNotAllowed")]: ":request_body_not_allowed",
  [tag("InvalidTotalTimeout")]: ":invalid_total_timeout",
} as const satisfies Record<string, string>;

/** `inspect/1` of a printable Elixir string: quotes, with `"` and `\\` escaped. */
const elixirString = (value: string): string =>
  `"${Str.replace(Str.replace(value, /\\/g, "\\\\"), /"/g, '\\"')}"`;

/** The Elixir `inspect/1` text of the error term of a failure. */
export const elixirTerm = (error: RequestError | DnsResolutionFailed): string => {
  switch (error._tag) {
    case "@isagentready/outbound-transport/RedirectRefused":
      return error.reason;
    case "@isagentready/outbound-transport/BodyTooLarge":
      return `{:body_too_large, ${error.limit}}`;
    case "@isagentready/outbound-transport/UnsupportedContentEncoding":
      return `{:unsupported_content_encoding, ${elixirString(error.encoding)}}`;
    case "@isagentready/outbound-transport/RequestBodyTooLarge":
      return `{:request_body_too_large, ${error.limit}}`;
    case "@isagentready/outbound-transport/TransportError":
      return `%Req.TransportError{reason: :${error.reason}}`;
    default:
      return atomTerms[error._tag];
  }
};
