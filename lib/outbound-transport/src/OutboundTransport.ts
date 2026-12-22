/**
 * The security boundary for HTTP requests to destinations that a user
 * supplies. A port of `Isagentready.OutboundTransport`.
 *
 * The transport resolves each host name one time for each hop and validates
 * every address. It pins the connection to one validated address, so the
 * client never resolves the name again. It follows redirects itself, with a
 * new validation for each hop, and it reads the response body under a hard
 * byte limit. The client below the `HttpClient` seam only moves bytes.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Rec from "effect/Record";
import * as Ref from "effect/Ref";
import { globallyRoutable } from "./AddressPolicy.ts";
import {
  BodyTooLarge,
  CrossOriginRedirect,
  type DestinationError,
  DnsResolutionFailed,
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
import { bytesText, isValidUtf8 } from "./Bytes.ts";
import { gunzipFirstMember } from "./Gzip.ts";
import {
  type Connection,
  HttpClient,
  type HttpClientShape,
  type RequestHeader,
  type RequestSpec,
  type ResponseEvent,
  type ResponseHeader,
  transportReason,
} from "./HttpClient.ts";
import { equals, format, type IpAddress, parseAddress } from "./IpAddress.ts";
import { Resolver, type ResolverShape } from "./Resolver.ts";
import { TcpProbe } from "./TcpProbe.ts";
import { defaultPort, formatUri, mergeUri, parseUri, type Uri } from "./Uri.ts";

export type Method = "GET" | "HEAD" | "OPTIONS" | "POST";

/**
 * A redirect policy. It returns the reason of a refusal, or `undefined` to
 * allow the redirect. An exception becomes `RedirectPolicyFailed`.
 */
export type RedirectValidator = (url: string) => string | undefined;

/** The options of the Elixir `request/3`, `validate_url/2` and `tcp_reachable?/2`. */
export interface TransportOptions {
  readonly headers?: ReadonlyArray<RequestHeader>;
  /** The POST body. Other methods allow only an empty body. */
  readonly body?: string | Uint8Array;
  readonly connectTimeoutMillis?: number;
  readonly receiveTimeoutMillis?: number;
  /** A deadline for DNS, all hops, retries and the body. `null` (the default) means no deadline. */
  readonly totalTimeoutMillis?: number | null;
  readonly maxBodySize?: number;
  readonly maxRedirects?: number;
  readonly maxRetries?: number;
  readonly maxRequestBodySize?: number;
  /** `false` stops at the final headers. `"success"` reads the body of a 2xx response only. */
  readonly readResponseBody?: boolean | "success";
  /** Refuse a redirect outside the origin of this URL. */
  readonly sameOrigin?: string;
  readonly redirectValidator?: RedirectValidator;
  readonly allowHttpsDowngrade?: boolean;
  /** Addresses that pass the policy without a check, for local test fixtures. */
  readonly trustedAddresses?: ReadonlyArray<IpAddress>;
}

/** The response of `request`. */
export interface TransportResponse {
  readonly status: number;
  /** Lower case names. Repeated values are joined with `", "`. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
  readonly finalUrl: string;
}

/** The pinned destination of a URL. */
export interface Destination {
  readonly host: string;
  readonly port: number;
  readonly address: IpAddress;
}

export interface OutboundTransportShape {
  /** Performs a bounded HTTP request through the validated and pinned boundary. */
  readonly request: (
    url: string,
    method: Method,
    options?: TransportOptions,
  ) => Effect.Effect<TransportResponse, RequestError>;
  /** Validates the URL syntax and the complete address set without a socket. */
  readonly validateUrl: (
    url: string,
    options?: TransportOptions,
  ) => Effect.Effect<void, DestinationError>;
  /** Resolves and validates a destination and returns the one pinned address. */
  readonly resolvePublicDestination: (
    url: string,
    options?: TransportOptions,
  ) => Effect.Effect<Destination, DestinationError>;
  /** Checks whether a validated destination accepts a TCP connection. */
  readonly tcpReachable: (url: string, options?: TransportOptions) => Effect.Effect<boolean>;
}

export class OutboundTransport extends Context.Service<OutboundTransport, OutboundTransportShape>()(
  "@isagentready/outbound-transport/OutboundTransport",
) {}

const defaults = {
  connectTimeoutMillis: 5_000,
  receiveTimeoutMillis: 10_000,
  maxBodySize: 2_000_000,
  maxRedirects: 5,
  maxRetries: 1,
  maxRequestBodySize: 65_536,
} as const;

const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const retryableReasons = new Set(["timeout", "econnrefused", "closed"]);

interface Settings {
  readonly headers: ReadonlyArray<RequestHeader>;
  readonly body: Uint8Array;
  readonly connectTimeoutMillis: number;
  readonly receiveTimeoutMillis: number;
  readonly maxBodySize: number;
  readonly maxRedirects: number;
  readonly maxRetries: number;
  readonly readResponseBody: boolean | "success";
  readonly sameOrigin: string | undefined;
  readonly redirectValidator: RedirectValidator | undefined;
  readonly allowHttpsDowngrade: boolean;
  readonly trustedAddresses: ReadonlyArray<IpAddress>;
}

const encoder = new TextEncoder();

/** The limits and timeouts, with the defaults of the Elixir transport. */
const limits = (
  options: TransportOptions,
): Pick<
  Settings,
  "connectTimeoutMillis" | "receiveTimeoutMillis" | "maxBodySize" | "maxRedirects" | "maxRetries"
> => ({
  connectTimeoutMillis: options.connectTimeoutMillis ?? defaults.connectTimeoutMillis,
  receiveTimeoutMillis: options.receiveTimeoutMillis ?? defaults.receiveTimeoutMillis,
  maxBodySize: options.maxBodySize ?? defaults.maxBodySize,
  maxRedirects: options.maxRedirects ?? defaults.maxRedirects,
  maxRetries: options.maxRetries ?? defaults.maxRetries,
});

const requestBody = (body: string | Uint8Array | undefined): Uint8Array =>
  typeof body === "string" ? encoder.encode(body) : (body ?? new Uint8Array(0));

const settings = (options: TransportOptions): Settings => ({
  ...limits(options),
  headers: options.headers ?? [],
  body: requestBody(options.body),
  readResponseBody: options.readResponseBody ?? true,
  sameOrigin: options.sameOrigin,
  redirectValidator: options.redirectValidator,
  allowHttpsDowngrade: options.allowHttpsDowngrade ?? false,
  trustedAddresses: options.trustedAddresses ?? [],
});

// ── Bytes and header values ──────────────────────────────────────────────

const joinValues = (values: ReadonlyArray<Uint8Array>): Uint8Array => {
  if (values.length === 1) return values[0] ?? new Uint8Array(0);
  const separator = encoder.encode(", ");
  const total =
    Arr.reduce(values, 0, (sum, value) => sum + value.length) +
    separator.length * (values.length - 1);
  const joined = new Uint8Array(total);
  let offset = 0;
  Arr.forEach(values, (value, index) => {
    if (index > 0) {
      joined.set(separator, offset);
      offset += separator.length;
    }
    joined.set(value, offset);
    offset += value.length;
  });
  return joined;
};

type HeaderMap = ReadonlyMap<string, Uint8Array>;

/** `normalize_headers/1` for a list: lower case names, values of one name joined in order. */
const normalizeHeaders = (headers: ReadonlyArray<ResponseHeader>): HeaderMap => {
  const groups = new Map<string, Array<Uint8Array>>();
  for (const [name, value] of headers) {
    const key = Str.toLowerCase(name);
    const values = groups.get(key);
    if (values === undefined) groups.set(key, [value]);
    else values.push(value);
  }
  return new Map(Arr.map([...groups], ([name, values]) => [name, joinValues(values)]));
};

const headerRecord = (headers: HeaderMap): Readonly<Record<string, string>> =>
  Rec.fromEntries(Arr.map([...headers], ([name, value]) => [name, bytesText(value)] as const));

// ── Destinations ─────────────────────────────────────────────────────────

interface ResolvedDestination {
  readonly url: string;
  readonly uri: Uri;
  readonly host: string;
  readonly port: number;
  readonly address: IpAddress;
}

const portOf = (uri: Uri): number => uri.port ?? defaultPort(uri.scheme ?? "") ?? 0;

const cleanHost = (host: string): string => Str.replace(Str.replace(host, /^\[+/, ""), /\]+$/, "");

/** `validate_host_labels/1`: an IP literal, or labels that are not empty (one trailing dot allowed). */
const validHostLabels = (host: string): boolean => {
  if (parseAddress(cleanHost(host)) !== undefined) return true;
  const labels = Str.split(host, ".");
  const trimmed = labels.at(-1) === "" ? labels.slice(0, -1) : labels;
  return trimmed.length > 0 && Arr.every(trimmed, (label) => label !== "");
};

/** The name resolution of one transport, and its rule for the host name `localhost`. */
interface Names {
  readonly resolver: ResolverShape;
  readonly localhost: "refused" | "resolved";
}

/** The checks of `validate_uri/1`, in order. The first failed check decides. */
const uriChecks: ReadonlyArray<
  readonly [failed: (uri: Uri, names: Names) => boolean, error: () => DestinationError]
> = [
  [(uri) => uri.scheme !== "http" && uri.scheme !== "https", () => new InvalidScheme()],
  [(uri) => uri.host === null || uri.host === "", () => new MissingHost()],
  [
    (uri, { localhost }) =>
      localhost === "refused" && (uri.host === "localhost" || uri.host === "localhost."),
    () => new PrivateAddress(),
  ],
  [(uri) => uri.userinfo !== null, () => new UrlHasCredentials()],
  [(uri) => uri.port !== null && (uri.port < 1 || uri.port > 65_535), () => new InvalidPort()],
  [(uri) => !validHostLabels(uri.host ?? ""), () => new InvalidUrl()],
];

/** `validate_uri/1`: the host of a valid URL. */
const validateUri = (uri: Uri, names: Names): Effect.Effect<string, DestinationError> => {
  const failed = Arr.findFirst(uriChecks, ([check]) => check(uri, names));
  return failed._tag === "Some" ? Effect.fail(failed.value[1]()) : Effect.succeed(uri.host ?? "");
};

/** `system_resolver/2`: A then AAAA. A failed family adds no address. */
const systemResolve = (
  resolver: ResolverShape,
  host: string,
): Effect.Effect<ReadonlyArray<IpAddress>, DnsResolutionFailed> =>
  Effect.gen(function* () {
    const inet = yield* resolver.resolve(host, "inet").pipe(Effect.orElseSucceed(() => []));
    const inet6 = yield* resolver.resolve(host, "inet6").pipe(Effect.orElseSucceed(() => []));
    const unique = Arr.dedupeWith([...inet, ...inet6], equals);
    if (unique.length === 0) return yield* new DnsResolutionFailed();
    return unique;
  });

const resolveAddresses = (
  resolver: ResolverShape,
  host: string,
): Effect.Effect<ReadonlyArray<IpAddress>, DnsResolutionFailed> => {
  const clean = cleanHost(host);
  const literal = parseAddress(clean);
  return literal === undefined ? systemResolve(resolver, clean) : Effect.succeed([literal]);
};

const validateAddresses = (
  addresses: ReadonlyArray<IpAddress>,
  trusted: ReadonlyArray<IpAddress>,
): Effect.Effect<IpAddress, DestinationError> => {
  const [first] = addresses;
  if (first === undefined) return Effect.fail(new DnsResolutionFailed());
  const allowed = Arr.every(
    addresses,
    (address) => Arr.some(trusted, (entry) => equals(entry, address)) || globallyRoutable(address),
  );
  return allowed ? Effect.succeed(first) : Effect.fail(new PrivateAddress());
};

/** `resolve_destination/2`. Every parse failure of `URI.new/1` is `:invalid_port` in Elixir. */
const resolveDestination = (
  names: Names,
  url: string,
  trusted: ReadonlyArray<IpAddress>,
): Effect.Effect<ResolvedDestination, DestinationError> =>
  Effect.gen(function* () {
    const uri = parseUri(url);
    if (uri === undefined) return yield* new InvalidPort();
    const host = yield* validateUri(uri, names);
    const addresses = yield* resolveAddresses(names.resolver, host);
    const address = yield* validateAddresses(addresses, trusted);
    const text = formatUri(uri);
    if (text === undefined) return yield* new InvalidUrl();
    return { url: text, uri, host, port: portOf(uri), address };
  });

// ── Requests ─────────────────────────────────────────────────────────────

const requestPath = (uri: Uri): string => {
  const path = uri.path === null || uri.path === "" ? "/" : uri.path;
  return uri.query === null ? path : `${path}?${uri.query}`;
};

/** `request_headers/4`: Host and `accept-encoding: identity` first, then the caller headers. */
const requestHeaders = (
  destination: ResolvedDestination,
  headers: ReadonlyArray<RequestHeader>,
  method: Method,
  body: Uint8Array,
): ReadonlyArray<RequestHeader> => {
  const hostname = Str.includes(destination.host, ":") ? `[${destination.host}]` : destination.host;
  const host =
    destination.port === defaultPort(destination.uri.scheme ?? "")
      ? hostname
      : `${hostname}:${destination.port}`;
  const base: ReadonlyArray<RequestHeader> = [
    ["host", host],
    ["accept-encoding", "identity"],
    ...headers,
  ];
  const hasLength = Arr.some(base, ([name]) => Str.toLowerCase(name) === "content-length");
  return method === "POST" && !hasLength
    ? [["content-length", String(body.length)], ...base]
    : base;
};

const responseBodyRequested = (mode: boolean | "success", status: number): boolean =>
  mode === "success" ? status >= 200 && status <= 299 : mode;

const responseAllowsBody = (method: Method, status: number): boolean =>
  method !== "HEAD" && !(status >= 100 && status <= 199) && status !== 204 && status !== 304;

/** `excessive_content_length/2`: `Integer.parse/1` of the value must take the whole text. */
const declaredLength = (
  headers: HeaderMap,
  maxBodySize: number,
): Effect.Effect<void, BodyTooLarge | InvalidContentLength> => {
  const value = headers.get("content-length");
  if (value === undefined) return Effect.void;
  const text = bytesText(value);
  if (!/^[+-]?[0-9]+$/.test(text)) return Effect.fail(new InvalidContentLength());
  return BigInt(text) <= BigInt(maxBodySize)
    ? Effect.void
    : Effect.fail(new BodyTooLarge({ limit: maxBodySize }));
};

/**
 * The response so far. `body` is owned by this state and grows in place, so a
 * body of many chunks costs linear time.
 */
interface ReadState {
  readonly status: number | null;
  readonly headers: HeaderMap;
  readonly body: Array<Uint8Array>;
  readonly size: number;
}

type ReadStep =
  | { readonly kind: "continue"; readonly state: ReadState }
  | { readonly kind: "done"; readonly state: ReadState };

type ReadError = BodyTooLarge | InvalidContentLength | TransportError;

/** `consume_response/4` for one event. */
/** A `headers` event: the final headers stop the read when the body is not read. */
const consumeHeaders = (
  headers: ReadonlyArray<ResponseHeader>,
  state: ReadState,
  method: Method,
  options: Settings,
): Effect.Effect<ReadStep, ReadError> => {
  const normalized = normalizeHeaders(headers);
  const next = { ...state, headers: new Map([...state.headers, ...normalized]) };
  const status = next.status ?? 0;
  if (status >= 200 && !responseBodyRequested(options.readResponseBody, status)) {
    return Effect.succeed({ kind: "done", state: next });
  }
  const check = responseAllowsBody(method, status)
    ? declaredLength(normalized, options.maxBodySize)
    : Effect.void;
  return Effect.as(check, { kind: "continue", state: next });
};

/** A `data` event: counted against the limit, or dropped for a response without a body. */
const consumeData = (
  data: Uint8Array,
  state: ReadState,
  method: Method,
  options: Settings,
): Effect.Effect<ReadStep, ReadError> => {
  if (!responseAllowsBody(method, state.status ?? 0))
    return Effect.succeed({ kind: "continue", state });
  const size = state.size + data.length;
  if (size > options.maxBodySize)
    return Effect.fail(new BodyTooLarge({ limit: options.maxBodySize }));
  state.body.push(data);
  return Effect.succeed({ kind: "continue", state: { ...state, size } });
};

/** `consume_response/4` for one event. */
const consumeEvent = (
  event: ResponseEvent,
  state: ReadState,
  method: Method,
  options: Settings,
): Effect.Effect<ReadStep, ReadError> => {
  switch (event.type) {
    case "status":
      return Effect.succeed({
        kind: "continue",
        state: { status: event.status, headers: new Map(), body: [], size: 0 },
      });
    case "headers":
      return consumeHeaders(event.headers, state, method, options);
    case "data":
      return consumeData(event.data, state, method, options);
    case "done":
      return Effect.succeed({ kind: "done", state });
    case "error":
      return Effect.fail(new TransportError({ reason: transportReason(event.reason) }));
    case "other":
      return Effect.succeed({ kind: "continue", state });
  }
};

const consumeEvents = (
  events: ReadonlyArray<ResponseEvent>,
  state: ReadState,
  method: Method,
  options: Settings,
): Effect.Effect<ReadStep, ReadError> =>
  Effect.gen(function* () {
    let current = state;
    for (const event of events) {
      const step = yield* consumeEvent(event, current, method, options);
      if (step.kind === "done") return step;
      current = step.state;
    }
    return { kind: "continue", state: current };
  });

interface RawResponse {
  readonly status: number;
  readonly headers: HeaderMap;
  readonly body: Uint8Array;
}

const concatChunks = (chunks: ReadonlyArray<Uint8Array>, size: number): Uint8Array => {
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return body;
};

/** `decode_response_body/3`: gzip and identity only. */
const decodeResponseBody = (
  response: RawResponse,
  maxBodySize: number,
  decode: boolean,
): Effect.Effect<
  RawResponse,
  BodyTooLarge | InvalidContentEncoding | UnsupportedContentEncoding
> => {
  if (!decode) return Effect.succeed(response);
  const value = response.headers.get("content-encoding");
  if (value === undefined) return Effect.succeed(response);
  const encoding = Str.toLowerCase(Str.trim(bytesText(value)));
  if (encoding === "identity") return Effect.succeed(response);
  if (encoding !== "gzip") return Effect.fail(new UnsupportedContentEncoding({ encoding }));
  return gunzipFirstMember(response.body, maxBodySize).pipe(
    Effect.flatMap((result): Effect.Effect<RawResponse, BodyTooLarge | InvalidContentEncoding> => {
      switch (result.kind) {
        case "ok": {
          const headers = new Map(response.headers);
          headers.delete("content-encoding");
          headers.delete("content-length");
          return Effect.succeed({ ...response, body: result.body, headers });
        }
        case "tooLarge":
          return Effect.fail(new BodyTooLarge({ limit: maxBodySize }));
        case "invalid":
          return Effect.fail(new InvalidContentEncoding());
      }
    }),
  );
};

type AttemptError = ReadError | InvalidContentEncoding | UnsupportedContentEncoding;

/** `receive_response/4`: reads until the response is complete, an error, or the end of the headers. */
const receiveResponse = (
  connection: Connection,
  method: Method,
  options: Settings,
): Effect.Effect<RawResponse, AttemptError> =>
  Effect.gen(function* () {
    let state: ReadState = { status: null, headers: new Map(), body: [], size: 0 };
    for (;;) {
      const events = yield* connection
        .recv(options.receiveTimeoutMillis)
        .pipe(
          Effect.mapError((error) => new TransportError({ reason: transportReason(error.reason) })),
        );
      const step = yield* consumeEvents(events, state, method, options);
      state = step.state;
      if (step.kind === "done") break;
    }
    const status = state.status ?? 0;
    return yield* decodeResponseBody(
      { status, headers: state.headers, body: concatChunks(state.body, state.size) },
      options.maxBodySize,
      responseBodyRequested(options.readResponseBody, status) && responseAllowsBody(method, status),
    );
  });

interface Exchange {
  readonly request: number;
  readonly nextAttempt: Effect.Effect<number>;
}

/** `mint_request/3`: one attempt through the client. */
const attempt = (
  client: HttpClientShape,
  destination: ResolvedDestination,
  method: Method,
  options: Settings,
  exchange: Exchange,
): Effect.Effect<RawResponse, AttemptError> =>
  Effect.gen(function* () {
    const attemptNumber = yield* exchange.nextAttempt;
    const spec: RequestSpec = {
      scheme: destination.uri.scheme === "https" ? "https" : "http",
      address: format(destination.address),
      family: destination.address.family,
      port: destination.port,
      hostname: destination.host,
      connectTimeoutMillis: options.connectTimeoutMillis,
      method,
      path: requestPath(destination.uri),
      headers: requestHeaders(destination, options.headers, method, options.body),
      body: method === "POST" ? options.body : null,
      exchange: { request: exchange.request, attempt: attemptNumber },
    };
    // The open step stays interruptible, so the total deadline also stops a
    // connect, a TLS handshake or a request write. The client closes its
    // socket when the open is interrupted.
    return yield* Effect.acquireUseRelease(
      Effect.interruptible(client.open(spec)).pipe(
        Effect.mapError((error) => new TransportError({ reason: transportReason(error.reason) })),
      ),
      (connection) => receiveResponse(connection, method, options),
      (connection) => connection.close,
    );
  });

/** `retry_request/4`: a timeout, a refused connection or a closed connection get `maxRetries` more attempts. */
const withRetries = (
  client: HttpClientShape,
  destination: ResolvedDestination,
  method: Method,
  options: Settings,
  exchange: Exchange,
  attemptIndex: number,
): Effect.Effect<RawResponse, AttemptError> =>
  attempt(client, destination, method, options, exchange).pipe(
    Effect.catchTag("@isagentready/outbound-transport/TransportError", (error) =>
      attemptIndex < options.maxRetries && retryableReasons.has(error.reason)
        ? withRetries(client, destination, method, options, exchange, attemptIndex + 1)
        : Effect.fail(error),
    ),
  );

type Origin = readonly [string | null, string | null, string];

const lowerHost = (uri: Uri): string | null =>
  uri.host === null ? null : Str.toLowerCase(uri.host);

/** The private `default_port/1` of the Elixir module: only `http` and `https`. */
const originPort = (uri: Uri): string | null => {
  if (uri.portText !== null) {
    return uri.portText;
  }
  switch (uri.scheme) {
    case "http":
      return "80";
    case "https":
      return "443";
    default:
      return null;
  }
};

/**
 * `origin/1`: `uri.port || default_port(uri.scheme)`. `URI.new/1` gives
 * `http` and `https` their default port. A merged redirect target such as
 * `//host/` has no port, so the origin takes the default port of the
 * scheme. For another scheme, `default_port/1` raises
 * `FunctionClauseError`. The port dies with a defect at the same point.
 */
const origin = (uri: Uri): Effect.Effect<Origin> => {
  const port = originPort(uri);
  return port === null
    ? Effect.die(new Error(`no default port for the scheme ${String(uri.scheme)}`))
    : Effect.succeed([uri.scheme, lowerHost(uri), port]);
};

/** The origin of the `sameOrigin` option. A text that `URI.new/1` refuses has none (`:invalid`). */
const originOfUrl = (url: string): Effect.Effect<Origin | undefined> => {
  const uri = parseUri(url);
  return uri === undefined ? Effect.undefined : origin(uri);
};

const sameOrigin = (left: Origin, right: Origin | undefined): boolean =>
  right !== undefined && left[0] === right[0] && left[1] === right[1] && left[2] === right[2];

interface RedirectTarget {
  readonly uri: Uri;
  readonly url: string;
}

/** `redirect_url/2`: the `Location` value must be UTF-8 and a URI reference. */
const redirectUrl = (
  base: Uri,
  location: Uint8Array,
): Effect.Effect<RedirectTarget, InvalidRedirect> => {
  if (!isValidUtf8(location)) return Effect.fail(new InvalidRedirect());
  const target = parseUri(bytesText(location));
  const merged = target === undefined ? undefined : mergeUri(base, target);
  const url = merged === undefined ? undefined : formatUri(merged);
  return merged === undefined || url === undefined
    ? Effect.fail(new InvalidRedirect())
    : Effect.succeed({ uri: merged, url });
};

const redirectPolicy = (
  url: string,
  validator: RedirectValidator | undefined,
): Effect.Effect<void, RedirectRefused | RedirectPolicyFailed> => {
  if (validator === undefined) return Effect.void;
  return Effect.try({ try: () => validator(url), catch: () => new RedirectPolicyFailed() }).pipe(
    Effect.flatMap((reason) =>
      reason === undefined ? Effect.void : Effect.fail(new RedirectRefused({ reason })),
    ),
  );
};

interface HopContext {
  readonly client: HttpClientShape;
  readonly names: Names;
  readonly options: Settings;
  readonly exchange: Exchange;
}

type HopError = RequestError | DnsResolutionFailed;

/** `enforce_redirect_scheme/3` and `enforce_redirect_origin/2`, on the merged URI as Elixir does. */
const redirectTarget = (
  from: ResolvedDestination,
  next: Uri,
  options: Settings,
): Effect.Effect<void, RedirectDowngrade | CrossOriginRedirect> =>
  Effect.gen(function* () {
    if (from.uri.scheme === "https" && next.scheme === "http" && !options.allowHttpsDowngrade) {
      return yield* new RedirectDowngrade();
    }
    if (options.sameOrigin === undefined) return;
    const target = yield* origin(next);
    const expected = yield* originOfUrl(options.sameOrigin);
    if (!sameOrigin(target, expected)) return yield* new CrossOriginRedirect();
  });

/**
 * `handle_redirect/6` up to the next destination: the hop limit, the
 * `Location` value, the loop check, the scheme and origin rules, the method
 * and the redirect policy, then a new resolution and validation.
 */
const nextHop = (
  context: HopContext,
  destination: ResolvedDestination,
  method: Method,
  location: Uint8Array,
  visited: ReadonlySet<string>,
  redirectCount: number,
): Effect.Effect<readonly [ResolvedDestination, ReadonlySet<string>], HopError> =>
  Effect.gen(function* () {
    const { options } = context;
    if (redirectCount >= options.maxRedirects) return yield* new TooManyRedirects();
    const next = yield* redirectUrl(destination.uri, location);
    const nextUrl = next.url;
    const nextVisited = new Set([...visited, destination.url]);
    if (nextVisited.has(nextUrl)) return yield* new RedirectLoop();
    yield* redirectTarget(destination, next.uri, options);
    if (method === "POST") return yield* new PostRedirectNotAllowed();
    yield* redirectPolicy(nextUrl, options.redirectValidator);
    const destinationOfNext = yield* resolveDestination(
      context.names,
      nextUrl,
      options.trustedAddresses,
    );
    return [destinationOfNext, nextVisited] as const;
  });

/** `request_destination/5`: one hop, and the redirect when the response asks for one. */
const requestDestination = (
  context: HopContext,
  destination: ResolvedDestination,
  method: Method,
  visited: ReadonlySet<string>,
  redirectCount: number,
): Effect.Effect<TransportResponse, HopError> =>
  Effect.gen(function* () {
    const response = yield* withRetries(
      context.client,
      destination,
      method,
      context.options,
      context.exchange,
      0,
    );
    const location = response.headers.get("location");
    if (!redirectStatuses.has(response.status) || location === undefined) {
      return {
        status: response.status,
        headers: headerRecord(response.headers),
        body: response.body,
        finalUrl: destination.url,
      };
    }
    const [next, nextVisited] = yield* nextHop(
      context,
      destination,
      method,
      location,
      visited,
      redirectCount,
    );
    return yield* requestDestination(
      context,
      next,
      // `redirect_method/2` keeps HEAD and OPTIONS and turns GET into GET for a 303.
      // A POST fails before this point, so each method that reaches it stays.
      method,
      nextVisited,
      redirectCount + 1,
    );
  });

/** `validate_request_body/2`. */
const validateRequestBody = (
  method: Method,
  options: Settings,
  maximum: number,
): Effect.Effect<void, RequestBodyTooLarge | RequestBodyNotAllowed> => {
  if (method === "POST") {
    return options.body.length > maximum
      ? Effect.fail(new RequestBodyTooLarge({ limit: maximum }))
      : Effect.void;
  }
  return options.body.length === 0 ? Effect.void : Effect.fail(new RequestBodyNotAllowed());
};

/** `normalize_request_result/1`: a failed resolution is `nxdomain`. */
const normalizeError = (error: HopError): RequestError =>
  error._tag === "@isagentready/outbound-transport/DnsResolutionFailed"
    ? new TransportError({ reason: "nxdomain" })
    : error;

/** Builds the transport on the client, the resolver and the TCP probe in the context. */
const makeOutboundTransport = (
  localhost: Names["localhost"],
): Effect.Effect<OutboundTransportShape, never, HttpClient | Resolver | TcpProbe> =>
  Effect.gen(function* () {
    const client = yield* HttpClient;
    const names: Names = { resolver: yield* Resolver, localhost };
    const tcpProbe = yield* TcpProbe;
    const requestCounter = yield* Ref.make(0);

    const request = (
      url: string,
      method: Method,
      options: TransportOptions = {},
    ): Effect.Effect<TransportResponse, RequestError> =>
      Effect.gen(function* () {
        const resolved = settings(options);
        yield* validateRequestBody(
          method,
          resolved,
          options.maxRequestBodySize ?? defaults.maxRequestBodySize,
        );
        const number = yield* Ref.updateAndGet(requestCounter, (count) => count + 1);
        const attempts = yield* Ref.make(0);
        const context: HopContext = {
          client,
          names,
          options: resolved,
          exchange: {
            request: number,
            nextAttempt: Ref.getAndUpdate(attempts, (count) => count + 1),
          },
        };
        const execute = resolveDestination(names, url, resolved.trustedAddresses).pipe(
          Effect.flatMap((destination) =>
            requestDestination(context, destination, method, new Set(), 0),
          ),
          Effect.mapError(normalizeError),
        );
        const timeout = options.totalTimeoutMillis ?? null;
        if (timeout === null) return yield* execute;
        if (!Number.isInteger(timeout) || timeout <= 0) return yield* new InvalidTotalTimeout();
        return yield* Effect.timeoutOrElse(execute, {
          duration: timeout,
          orElse: () => Effect.fail(new TransportError({ reason: "timeout" })),
        });
      });

    const resolvePublicDestination = (
      url: string,
      options: TransportOptions = {},
    ): Effect.Effect<Destination, DestinationError> =>
      resolveDestination(names, url, options.trustedAddresses ?? []).pipe(
        Effect.map(({ host, port, address }) => ({ host, port, address })),
      );

    const validateUrl = (
      url: string,
      options: TransportOptions = {},
    ): Effect.Effect<void, DestinationError> =>
      Effect.asVoid(resolvePublicDestination(url, options));

    const tcpReachable = (url: string, options: TransportOptions = {}): Effect.Effect<boolean> =>
      resolvePublicDestination(url, options).pipe(
        Effect.flatMap((destination) =>
          tcpProbe.probe(
            destination.address,
            destination.port,
            options.connectTimeoutMillis ?? defaults.connectTimeoutMillis,
          ),
        ),
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );

    return OutboundTransport.of({ request, validateUrl, resolvePublicDestination, tcpReachable });
  });

/** The transport layer. It needs an `HttpClient`, a `Resolver` and a `TcpProbe`. */
export const outboundTransportLayer: Layer.Layer<
  OutboundTransport,
  never,
  HttpClient | Resolver | TcpProbe
> = Layer.effect(OutboundTransport)(makeOutboundTransport("refused"));

/**
 * The transport layer that resolves the host name `localhost`, for a local
 * tool only. The address policy does not change: a loopback address passes
 * only when it is in `trustedAddresses`.
 */
export const localOutboundTransportLayer: Layer.Layer<
  OutboundTransport,
  never,
  HttpClient | Resolver | TcpProbe
> = Layer.effect(OutboundTransport)(makeOutboundTransport("resolved"));
