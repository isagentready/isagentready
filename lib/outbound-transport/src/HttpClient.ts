/**
 * The seam between the transport policy and the socket: one request attempt
 * to one pinned address. A port of `Isagentready.OutboundTransport.MintClient`.
 *
 * The transport keeps every decision: address pinning, redirects, retries,
 * the body limit and gzip decoding. A client only moves bytes. It reports the
 * response as the events of Mint (`status`, `headers`, `data`, `done`,
 * `error`), one batch for each read of the socket.
 */
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** One request header, as sent. */
export type RequestHeader = readonly [name: string, value: string];

/** One response header: the lower case name and the value bytes as received. */
export type ResponseHeader = readonly [name: string, value: Uint8Array];

/** One request attempt to one pinned address. */
export interface RequestSpec {
  readonly scheme: "http" | "https";
  /** The pinned address in the `inet:ntoa/1` form. The client does not resolve a name. */
  readonly address: string;
  readonly family: "inet" | "inet6";
  readonly port: number;
  /** The host of the URL. HTTPS uses it for SNI and for the certificate check. */
  readonly hostname: string;
  readonly connectTimeoutMillis: number;
  readonly method: "GET" | "HEAD" | "OPTIONS" | "POST";
  /** Path and query, as sent. */
  readonly path: string;
  readonly headers: ReadonlyArray<RequestHeader>;
  readonly body: Uint8Array | null;
  /**
   * The transport request and the attempt inside it, from 0. A replay uses
   * them to keep the attempts of one request together.
   */
  readonly exchange: { readonly request: number; readonly attempt: number };
}

/** A POSIX or socket reason of Mint (`%Mint.TransportError{reason: atom}`), for example `closed`. */
export class PosixReason extends Schema.TaggedClass<PosixReason>()("Posix", {
  name: Schema.String,
}) {}

/** A TLS failure (`{:tls_alert, _}` or `{:bad_cert, _}`). */
export class TlsReason extends Schema.TaggedClass<TlsReason>()("Tls", { detail: Schema.String }) {}

/** A protocol error of the HTTP/1 client (`%Mint.HTTPError{}`). `name` is the reason atom. */
export class ProtocolReason extends Schema.TaggedClass<ProtocolReason>()("Protocol", {
  name: Schema.String,
}) {}

/** Any other client failure. */
export class OtherReason extends Schema.TaggedClass<OtherReason>()("Other", {
  detail: Schema.String,
}) {}

export const ClientReason = Schema.Union([PosixReason, TlsReason, ProtocolReason, OtherReason]);
export type ClientReason = typeof ClientReason.Type;

/** The stage of an attempt that failed. */
export type ClientStage = "connect" | "request" | "recv";

/** A failure of the client: the connection, the send of the request, or a read. */
export class HttpClientError extends Schema.TaggedError<HttpClientError>()(
  "@isagentready/outbound-transport/HttpClientError",
  {
    stage: Schema.Literals(["connect", "request", "recv"]),
    reason: ClientReason,
  },
) {}

export type ResponseEvent =
  | { readonly type: "status"; readonly status: number }
  | { readonly type: "headers"; readonly headers: ReadonlyArray<ResponseHeader> }
  | { readonly type: "data"; readonly data: Uint8Array }
  | { readonly type: "done" }
  | { readonly type: "error"; readonly reason: ClientReason }
  | { readonly type: "other" };

/** An open connection with the request sent. */
export interface Connection {
  /**
   * Reads once from the socket and returns the events of that read. Fails
   * with the reason `timeout` when no byte arrives in `timeoutMillis`. Mint
   * drops the events of a read that fails, and so does a client.
   */
  readonly recv: (
    timeoutMillis: number,
  ) => Effect.Effect<ReadonlyArray<ResponseEvent>, HttpClientError>;
  /** Closes the connection. A second close does nothing. */
  readonly close: Effect.Effect<void>;
}

export interface HttpClientShape {
  /** Opens a connection to the pinned address and sends the request. */
  readonly open: (spec: RequestSpec) => Effect.Effect<Connection, HttpClientError>;
}

export class HttpClient extends Context.Service<HttpClient, HttpClientShape>()(
  "@isagentready/outbound-transport/HttpClient",
) {}

/**
 * The scanner reason of a client failure (`transport_error/1` of the Elixir
 * transport and the table in the recording format).
 */
export const transportReason = (reason: ClientReason): string => {
  switch (reason._tag) {
    case "Posix":
      return reason.name;
    case "Tls":
      return "tls_error";
    case "Protocol":
    case "Other":
      return "transport_error";
  }
};
