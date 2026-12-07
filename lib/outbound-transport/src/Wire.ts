/**
 * The wire format of one transport call between a runtime without sockets
 * (a Worker) and a runtime that runs the pinned transport (a container).
 *
 * A Worker cannot pin the address of a `fetch`. It sends a `WireCall` to a
 * container, the container runs the call on its `OutboundTransport`, and the
 * Worker decodes the `WireOutcome`. `wireTransportLayer` gives the Worker an
 * `OutboundTransport` that does exactly this, so code above the transport
 * does not see the hop.
 *
 * Limits of the wire:
 * - A redirect validator is a function and cannot cross the wire. A call with
 *   one fails with `RedirectPolicyFailed`, so no redirect passes unchecked.
 * - `trustedAddresses` does not cross the wire. Only the container decides
 *   which addresses it trusts (the fixture address in a test lane).
 * - When the container is not reachable, `request` fails with the
 *   `TransportError` reason `unavailable`. `validateUrl` and
 *   `resolvePublicDestination` fail with `DnsResolutionFailed`, and
 *   `tcpReachable` gives `false`. A caller can retry each of them.
 */
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  BodyTooLarge,
  CrossOriginRedirect,
  DnsResolutionFailed,
  type DestinationError,
  InvalidContentEncoding,
  InvalidContentLength,
  InvalidPort,
  InvalidRedirect,
  InvalidScheme,
  InvalidTotalTimeout,
  InvalidUrl,
  MissingHost,
  PostRedirectNotAllowed,
  PrivateAddress,
  RedirectDowngrade,
  RedirectLoop,
  RedirectPolicyFailed,
  RedirectRefused,
  RequestBodyNotAllowed,
  RequestBodyTooLarge,
  type RequestError,
  TooManyRedirects,
  TransportError,
  UnsupportedContentEncoding,
  UrlHasCredentials,
} from "./Errors.ts";
import { format, parseAddress } from "./IpAddress.ts";
import {
  type Destination,
  type Method,
  OutboundTransport,
  type TransportOptions,
  type TransportResponse,
} from "./OutboundTransport.ts";

/** The longest URL on the wire, in UTF-16 code units. */
const MAX_URL_UNITS = 8192;

/** The largest body on the wire, in base64 characters (4 MiB of bytes). */
const MAX_BODY_UNITS = Math.ceil((4 * 1024 * 1024) / 3) * 4;

const Url = Schema.String.check(Schema.isMaxLength(MAX_URL_UNITS));
const Base64Text = Schema.String.check(Schema.isMaxLength(MAX_BODY_UNITS));
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** The options of a call that can cross the wire. */
const WireOptions = Schema.Struct({
  headers: Schema.optionalKey(
    Schema.Array(Schema.Tuple([Schema.String, Schema.String])).check(Schema.isMaxLength(64)),
  ),
  /** The request body in base64, so the bytes stay exact. */
  body: Schema.optionalKey(Base64Text),
  connectTimeoutMillis: Schema.optionalKey(Count),
  receiveTimeoutMillis: Schema.optionalKey(Count),
  totalTimeoutMillis: Schema.optionalKey(Schema.NullOr(Count)),
  maxBodySize: Schema.optionalKey(Count),
  maxRedirects: Schema.optionalKey(Count),
  maxRetries: Schema.optionalKey(Count),
  maxRequestBodySize: Schema.optionalKey(Count),
  readResponseBody: Schema.optionalKey(Schema.Union([Schema.Boolean, Schema.Literal("success")])),
  sameOrigin: Schema.optionalKey(Url),
  allowHttpsDowngrade: Schema.optionalKey(Schema.Boolean),
});
type WireOptions = typeof WireOptions.Type;

/** One call: a request, or a URL check without a socket. */
export const WireCall = Schema.Union([
  Schema.TaggedStruct("Request", {
    url: Url,
    method: Schema.Literals(["GET", "HEAD", "OPTIONS", "POST"]),
    options: WireOptions,
  }),
  Schema.TaggedStruct("ValidateUrl", { url: Url, options: WireOptions }),
  Schema.TaggedStruct("ResolveDestination", { url: Url, options: WireOptions }),
  Schema.TaggedStruct("TcpReachable", { url: Url, options: WireOptions }),
]);
export type WireCall = typeof WireCall.Type;

const WireRequestError = Schema.Union([
  InvalidUrl,
  InvalidScheme,
  MissingHost,
  UrlHasCredentials,
  InvalidPort,
  PrivateAddress,
  RedirectLoop,
  TooManyRedirects,
  InvalidRedirect,
  RedirectDowngrade,
  CrossOriginRedirect,
  PostRedirectNotAllowed,
  RedirectRefused,
  RedirectPolicyFailed,
  BodyTooLarge,
  InvalidContentLength,
  UnsupportedContentEncoding,
  InvalidContentEncoding,
  RequestBodyTooLarge,
  RequestBodyNotAllowed,
  InvalidTotalTimeout,
  TransportError,
]);

const WireDestinationError = Schema.Union([
  InvalidUrl,
  InvalidScheme,
  MissingHost,
  UrlHasCredentials,
  InvalidPort,
  PrivateAddress,
  DnsResolutionFailed,
]);

/** The outcome of one call. The errors keep their tags and fields. */
export const WireOutcome = Schema.Union([
  Schema.TaggedStruct("Response", {
    status: Schema.Int,
    headers: Schema.Record(Schema.String, Schema.String),
    body: Base64Text,
    finalUrl: Url,
  }),
  Schema.TaggedStruct("RequestFailed", { error: WireRequestError }),
  Schema.TaggedStruct("Valid", {}),
  Schema.TaggedStruct("DestinationFailed", { error: WireDestinationError }),
  /** The pinned destination. The address is in its text form. */
  Schema.TaggedStruct("Destination", {
    host: Url,
    port: Schema.Int,
    address: Schema.String.check(Schema.isMaxLength(64)),
  }),
  Schema.TaggedStruct("Reachable", { reachable: Schema.Boolean }),
]);
export type WireOutcome = typeof WireOutcome.Type;

/** The encoded form of a call or an outcome: plain JSON values for an RPC. */
export type WireCallJson = typeof WireCall.Encoded;
export type WireOutcomeJson = typeof WireOutcome.Encoded;

const encodeBase64 = (bytes: Uint8Array): string => Base64.encode(bytes);

/** The bytes of a base64 text. A text that does not decode gives `undefined`. */
const decodeBase64 = (text: string): Uint8Array | undefined =>
  Result.getOrUndefined(Base64.decode(text));

const bodyBytes = (body: string | Uint8Array): Uint8Array =>
  typeof body === "string" ? new TextEncoder().encode(body) : body;

/** The wire options of transport options. `null` when an option cannot cross the wire. */
export const toWireOptions = (options: TransportOptions | undefined): WireOptions | null => {
  if (options?.redirectValidator !== undefined) {
    return null;
  }
  const {
    body,
    headers,
    trustedAddresses: _trusted,
    redirectValidator: _validator,
    ...rest
  } = options ?? {};
  return {
    ...rest,
    ...(headers === undefined ? {} : { headers: [...headers] }),
    ...(body === undefined ? {} : { body: encodeBase64(bodyBytes(body)) }),
  };
};

/** The transport options of wire options, for the container. `null` for a body that does not decode. */
export const fromWireOptions = (options: WireOptions): TransportOptions | null => {
  const { body, ...rest } = options;
  if (body === undefined) {
    return rest;
  }
  const bytes = decodeBase64(body);
  return bytes === undefined ? null : { ...rest, body: bytes };
};

const invalidCall = new TransportError({ reason: "invalid_call" });

/** The wire outcome of a response. */
export const responseOutcome = (response: TransportResponse): WireOutcome => ({
  _tag: "Response",
  status: response.status,
  headers: response.headers,
  body: encodeBase64(response.body),
  finalUrl: response.finalUrl,
});

/**
 * Runs one decoded call on a transport. The container program calls it.
 * `trustedAddresses` comes from the container, never from the wire.
 */
export const serveWireCall = (
  call: WireCall,
  trusted: Pick<TransportOptions, "trustedAddresses">,
): Effect.Effect<WireOutcome, never, OutboundTransport> =>
  Effect.gen(function* () {
    const transport = yield* OutboundTransport;
    const wireOptions = fromWireOptions(call.options);
    if (wireOptions === null) {
      return { _tag: "RequestFailed", error: invalidCall } satisfies WireOutcome;
    }
    const options = { ...wireOptions, ...trusted };
    const destinationFailed = (error: DestinationError): Effect.Effect<WireOutcome> =>
      Effect.succeed({ _tag: "DestinationFailed", error });
    switch (call._tag) {
      case "Request":
        return yield* transport.request(call.url, call.method, options).pipe(
          Effect.map(responseOutcome),
          Effect.catch((error) => Effect.succeed<WireOutcome>({ _tag: "RequestFailed", error })),
        );
      case "ValidateUrl":
        return yield* transport
          .validateUrl(call.url, options)
          .pipe(Effect.as<WireOutcome>({ _tag: "Valid" }), Effect.catch(destinationFailed));
      case "ResolveDestination":
        return yield* transport.resolvePublicDestination(call.url, options).pipe(
          Effect.map((destination): WireOutcome => ({
            _tag: "Destination",
            host: destination.host,
            port: destination.port,
            address: format(destination.address),
          })),
          Effect.catch(destinationFailed),
        );
      case "TcpReachable":
        return yield* Effect.map(
          transport.tcpReachable(call.url, options),
          (reachable): WireOutcome => ({ _tag: "Reachable", reachable }),
        );
      default: {
        const unknownCall: never = call;
        return unknownCall;
      }
    }
  });

/** Decodes the JSON of a call. `undefined` for a value that is not a call. */
export const decodeWireCall = (value: unknown): Effect.Effect<WireCall | undefined> =>
  Schema.decodeUnknownEffect(WireCall)(value).pipe(Effect.orElseSucceed(() => undefined));

/** Encodes an outcome to JSON values. */
export const encodeWireOutcome = (outcome: WireOutcome): Effect.Effect<WireOutcomeJson> =>
  Schema.encodeEffect(WireOutcome)(outcome).pipe(Effect.orDie);

/** Encodes a call to JSON values. */
export const encodeWireCall = (call: WireCall): Effect.Effect<WireCallJson> =>
  Schema.encodeEffect(WireCall)(call).pipe(Effect.orDie);

/** The container could not answer the call: it did not start, or the call failed. */
export class WireUnavailable extends Schema.TaggedError<WireUnavailable>()(
  "@isagentready/outbound-transport/WireUnavailable",
  { reason: Schema.String },
) {}

/** The sender of one call: an RPC to the container. It returns the JSON of the outcome. */
export type WireSender = (call: WireCallJson) => Effect.Effect<unknown, WireUnavailable>;

const unavailable = new TransportError({ reason: "unavailable" });

const decodeOutcome = (value: unknown): Effect.Effect<WireOutcome | undefined> =>
  Schema.decodeUnknownEffect(WireOutcome)(value).pipe(Effect.orElseSucceed(() => undefined));

/** Sends one call and decodes its outcome. `undefined` when no valid outcome came back. */
const exchange = (send: WireSender, call: WireCall): Effect.Effect<WireOutcome | undefined> =>
  Effect.flatMap(encodeWireCall(call), (json) =>
    send(json).pipe(
      Effect.flatMap(decodeOutcome),
      Effect.orElseSucceed(() => undefined),
    ),
  );

/** The destination of an outcome, or `undefined` when the address text does not parse. */
const destinationOf = (outcome: WireOutcome | undefined): Destination | undefined => {
  if (outcome?._tag !== "Destination") {
    return undefined;
  }
  const address = parseAddress(outcome.address);
  return address === undefined ? undefined : { host: outcome.host, port: outcome.port, address };
};

/**
 * An `OutboundTransport` that sends each call over the wire. `beforeCall`
 * runs before each request and can refuse it, for example with a rate limit
 * per destination host.
 */
export const wireTransportLayer = (
  send: WireSender,
  beforeCall: (url: string) => Effect.Effect<void, TransportError> = () => Effect.void,
): Layer.Layer<OutboundTransport> =>
  Layer.succeed(OutboundTransport, {
    request: (
      url: string,
      method: Method,
      options?: TransportOptions,
    ): Effect.Effect<TransportResponse, RequestError> =>
      Effect.gen(function* () {
        const wireOptions = toWireOptions(options);
        if (wireOptions === null) {
          return yield* new RedirectPolicyFailed();
        }
        yield* beforeCall(url);
        const outcome = yield* exchange(send, {
          _tag: "Request",
          url,
          method,
          options: wireOptions,
        });
        const body = outcome?._tag === "Response" ? decodeBase64(outcome.body) : undefined;
        if (outcome?._tag === "Response" && body !== undefined) {
          return {
            status: outcome.status,
            headers: outcome.headers,
            body,
            finalUrl: outcome.finalUrl,
          };
        }
        return yield* outcome?._tag === "RequestFailed" ? outcome.error : unavailable;
      }),
    validateUrl: (url: string, options?: TransportOptions): Effect.Effect<void, DestinationError> =>
      Effect.gen(function* () {
        const outcome = yield* exchange(send, {
          _tag: "ValidateUrl",
          url,
          options: toWireOptions(options) ?? {},
        });
        if (outcome?._tag === "Valid") {
          return;
        }
        return yield* outcome?._tag === "DestinationFailed"
          ? outcome.error
          : new DnsResolutionFailed();
      }),
    resolvePublicDestination: (
      url: string,
      options?: TransportOptions,
    ): Effect.Effect<Destination, DestinationError> =>
      Effect.gen(function* () {
        const outcome = yield* exchange(send, {
          _tag: "ResolveDestination",
          url,
          options: toWireOptions(options) ?? {},
        });
        const destination = destinationOf(outcome);
        if (destination !== undefined) {
          return destination;
        }
        return yield* outcome?._tag === "DestinationFailed"
          ? outcome.error
          : new DnsResolutionFailed();
      }),
    tcpReachable: (url: string, options?: TransportOptions): Effect.Effect<boolean> =>
      Effect.map(
        exchange(send, { _tag: "TcpReachable", url, options: toWireOptions(options) ?? {} }),
        (outcome) => outcome?._tag === "Reachable" && outcome.reachable,
      ),
  });
