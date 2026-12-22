/**
 * Port of `Isagentready.Scanning.Fetcher`: the scanner HTTP API.
 *
 * `Fetcher` is the service that checkers use. `makeFetcher` builds it on an
 * `OutboundTransport`, which owns URL validation, DNS pinning, redirects,
 * retries and the byte limit (the `OutboundTransport` unit implements it in
 * `apps/scan-runner`). This module owns the response shapes, header
 * normalization, the CORS probe, the MCP header allowlist and text sanitizing.
 */
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { byteSize, downcase, trim } from "./elixir.ts";
import {
  closedTransportReason,
  type FetchError,
  InvalidCorsProbeOptions,
  InvalidJson,
  RequestRefused,
  UnexpectedStatus,
  UnsafeProtocolHeaders,
} from "./fetch-errors.ts";
import { decodeJson } from "./json.ts";
import { isGzip } from "./gzip.ts";
import { sameSite } from "./origin.ts";
import { parseUri, type Uri } from "./uri.ts";
import { decodeUtf8, sanitizeUtf8 } from "./utf8.ts";
import { emptyRecord, setOwn } from "./record.ts";
import { scannerUserAgent } from "./identity.ts";

/** Normalized response headers: lowercase names, repeated values joined with `", "`. */
export type Headers = Readonly<Record<string, string>>;

/** `fetch_page` result. */
export interface PageResult {
  readonly body: string;
  readonly headers: Headers;
  readonly status: number;
  readonly final_url: string;
}

/** `fetch_text` result. `content_type` is `""` when the header is absent. */
export interface TextResult {
  readonly body: string;
  readonly final_url: string;
  readonly headers: Headers;
  readonly status: number;
  readonly content_type: string;
  /** The bytes of a gzip file. `body` holds the same bytes as text. */
  readonly gzip?: Uint8Array;
}

/** `fetch_markdown` result. It has no `headers` and no `final_url`. */
export interface MarkdownResult {
  readonly body: string;
  readonly status: number;
  readonly content_type: string;
  readonly vary: string;
}

/** `fetch_headers` and `check_endpoint` result. */
export interface HeadersResult {
  readonly status: number;
  readonly headers: Headers;
}

/**
 * `fetch_json_response` and `post_json` result. `body` is the decoded JSON,
 * the sanitized text of an SSE response, or `null` for an accepted
 * notification without a response.
 */
export interface JsonResponse {
  readonly final_url: string;
  readonly headers: Headers;
  readonly status: number;
  readonly body: Schema.Json;
}

export interface CorsMetadata {
  readonly final_url: string;
  readonly headers: Headers;
  readonly status: number;
}

/** `fetch_cors_probe` result. `response` is `null` when the preflight refuses the request. */
export interface CorsProbe {
  readonly response: CorsMetadata | null;
  readonly preflight: CorsMetadata;
}

export interface CorsProbeOptions {
  readonly origin: string;
  readonly method: string;
  readonly headers: ReadonlyArray<readonly [string, string]>;
}

export interface PostJsonOptions {
  readonly readAuthStatus?: boolean;
  readonly headers?: ReadonlyArray<readonly [string, string]>;
  /** `false` for a notification: a 2xx response without a body is accepted. Default `true`. */
  readonly expectResponse?: boolean;
}

/** A redirect policy: returns a refusal to stop before the next hop. */
export type RedirectValidator = (url: string) => RequestRefused | undefined;

export interface RedirectOptions {
  readonly redirectValidator?: RedirectValidator;
}

/** The operations of the fetcher, for `supports`. */
export type FetcherOperation =
  | "fetchPage"
  | "fetchPageSameOrigin"
  | "fetchPageSameSite"
  | "fetchText"
  | "fetchTextSameOrigin"
  | "fetchJson"
  | "fetchJsonResponse"
  | "fetchMarkdown"
  | "fetchCorsProbe"
  | "postJson"
  | "fetchHeaders";

export const fetcherOperations: ReadonlyArray<FetcherOperation> = [
  "fetchPage",
  "fetchPageSameOrigin",
  "fetchPageSameSite",
  "fetchText",
  "fetchTextSameOrigin",
  "fetchJson",
  "fetchJsonResponse",
  "fetchMarkdown",
  "fetchCorsProbe",
  "postJson",
  "fetchHeaders",
];

/** The shape of the `Fetcher` service. Each method is one Elixir callback. */
export interface FetcherShape {
  /**
   * `function_exported?(fetcher, name, arity)` of the Elixir checkers. The
   * scanner gives the checkers a cached fetcher that supports every
   * operation. A test stub can support fewer.
   */
  readonly supports: (operation: FetcherOperation) => boolean;
  readonly fetchPage: (
    url: string,
    options?: RedirectOptions,
  ) => Effect.Effect<PageResult, FetchError>;
  readonly fetchPageSameOrigin: (url: string) => Effect.Effect<PageResult, FetchError>;
  readonly fetchPageSameSite: (
    url: string,
    siteUrl: string,
  ) => Effect.Effect<PageResult, FetchError>;
  readonly fetchText: (
    url: string,
    options?: RedirectOptions,
  ) => Effect.Effect<TextResult, FetchError>;
  readonly fetchTextSameOrigin: (url: string) => Effect.Effect<TextResult, FetchError>;
  readonly fetchJson: (url: string) => Effect.Effect<Schema.Json, FetchError>;
  readonly fetchJsonResponse: (
    url: string,
    accept?: "application/mcp-server-card+json",
  ) => Effect.Effect<JsonResponse, FetchError>;
  readonly fetchMarkdown: (url: string) => Effect.Effect<MarkdownResult, FetchError>;
  readonly fetchCorsProbe: (
    url: string,
    options: CorsProbeOptions,
  ) => Effect.Effect<CorsProbe, FetchError>;
  readonly postJson: (
    url: string,
    payload: Readonly<Record<string, Schema.Json>>,
    options?: PostJsonOptions,
  ) => Effect.Effect<JsonResponse, FetchError>;
  /** `check_endpoint/1` and `fetch_headers/1`: a HEAD request. */
  readonly fetchHeaders: (url: string) => Effect.Effect<HeadersResult, FetchError>;
  /** `tcp_reachable?/1`: a TCP connect through the validated boundary. */
  readonly tcpReachable: (url: string) => Effect.Effect<boolean>;
  /** `total_timeout/0`: the deadline of one complete request in milliseconds. */
  readonly totalTimeoutMillis: number;
}

/** The scanner fetcher service. */
export class Fetcher extends Context.Service<Fetcher, FetcherShape>()(
  "@isagentready/scanner/Fetcher",
) {}

// ── Transport ────────────────────────────────────────────────────────────

export type TransportMethod = "GET" | "HEAD" | "OPTIONS" | "POST";

/**
 * One request to the outbound transport. The fields map to the keyword
 * options of `OutboundTransport.request/3`.
 */
export interface TransportRequest {
  readonly url: string;
  readonly method: TransportMethod;
  /** Request headers in order. The first is `user-agent`. */
  readonly headers: ReadonlyArray<readonly [string, string]>;
  readonly body: string | undefined;
  /** Refuse a redirect outside the origin of this URL (`:same_origin`). */
  readonly sameOrigin: string | undefined;
  readonly redirectValidator: RedirectValidator | undefined;
  readonly connectTimeoutMillis: number;
  readonly receiveTimeoutMillis: number;
  readonly totalTimeoutMillis: number;
  readonly maxBodySize: number;
  readonly maxRedirects: number;
  readonly maxRetries: number;
  readonly allowHttpsDowngrade: boolean;
}

/** The transport response. `headers` follow the rule of `normalizeHeaders`. */
export interface TransportResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly body: Uint8Array;
  readonly final_url: string;
}

/** The outbound transport that the fetcher needs. */
export interface OutboundTransportShape {
  /** Sends one request and returns the response (`OutboundTransport.request/3`). */
  readonly exchange: (request: TransportRequest) => Effect.Effect<TransportResponse, FetchError>;
  readonly tcpReachable: (url: string, connectTimeoutMillis: number) => Effect.Effect<boolean>;
}

export class OutboundTransport extends Context.Service<OutboundTransport, OutboundTransportShape>()(
  "@isagentready/scanner/OutboundTransport",
) {}

// ── Configuration ────────────────────────────────────────────────────────

export interface FetcherConfig {
  readonly userAgent: string;
  readonly connectTimeoutMillis: number;
  readonly receiveTimeoutMillis: number;
  readonly totalTimeoutMillis: number;
  readonly maxRetries: number;
  readonly maxRedirects: number;
  readonly maxBodySize: number;
  readonly allowHttpsDowngrade: boolean;
}

/** The defaults of `Fetcher` (`@default_*` attributes). */
export const defaultFetcherConfig: FetcherConfig = {
  userAgent: scannerUserAgent,
  connectTimeoutMillis: 5_000,
  receiveTimeoutMillis: 10_000,
  totalTimeoutMillis: 20_000,
  maxRetries: 1,
  maxRedirects: 5,
  maxBodySize: 2_000_000,
  allowHttpsDowngrade: false,
};

const reachabilityTimeoutMillis = 3_000;

/**
 * Per-fiber overrides of the fetcher configuration (the
 * `:fetcher_config_override` process key). The scanner sets
 * `{ maxRetries: 0, receiveTimeoutMillis: 5_000 }` after a blocked page fetch.
 */
export const FetcherConfigOverride = Context.Reference<Partial<FetcherConfig>>(
  "@isagentready/scanner/FetcherConfigOverride",
  { defaultValue: () => ({}) },
);

// ── Pure parts ───────────────────────────────────────────────────────────

/**
 * `Fetcher.normalize_headers/1`: lowercase names. A list value or repeated
 * pair joins with `", "`.
 */
export const normalizeHeaders = (
  headers:
    | Readonly<Record<string, string | ReadonlyArray<string>>>
    | ReadonlyArray<readonly [string, string]>,
): Headers => {
  const result = emptyRecord<string>();
  if (isPairList(headers)) {
    const grouped = new Map<string, Array<string>>();
    for (const [key, value] of headers) {
      const name = downcase(key);
      grouped.set(name, [...(grouped.get(name) ?? []), value]);
    }
    for (const [name, values] of grouped) {
      setOwn(result, name, Arr.join(values, ", "));
    }
    return result;
  }
  for (const [key, value] of Rec.toEntries(headers)) {
    setOwn(result, downcase(key), typeof value === "string" ? value : Arr.join(value, ", "));
  }
  return result;
};

const isPairList = (
  headers:
    | Readonly<Record<string, string | ReadonlyArray<string>>>
    | ReadonlyArray<readonly [string, string]>,
): headers is ReadonlyArray<readonly [string, string]> => Arr.isArray(headers);

/** `sanitize_text_body/1`: valid UTF-8, one U+FFFD per invalid byte. */
export const sanitizeTextBody = (body: Uint8Array): string => sanitizeUtf8(body);

const protocolHeaderNames: ReadonlySet<string> = new Set([
  "mcp-protocol-version",
  "mcp-session-id",
  "mcp-method",
  "mcp-name",
]);
const maxProtocolHeaderBytes = 256;

/**
 * `protocol_headers/1`: lowercase names. Each header must be on the MCP
 * allowlist with a non-empty value of at most 256 bytes and no CR or LF.
 * Identical pairs appear once.
 */
export const protocolHeaders = (
  headers: ReadonlyArray<readonly [string, string]>,
): ReadonlyArray<readonly [string, string]> | undefined => {
  const normalized = Arr.map(headers, ([name, value]): readonly [string, string] => [
    downcase(name),
    value,
  ]);
  const safe = Arr.every(
    normalized,
    ([name, value]) =>
      protocolHeaderNames.has(name) &&
      value !== "" &&
      byteSize(value) <= maxProtocolHeaderBytes &&
      !Str.includes(value, "\r") &&
      !Str.includes(value, "\n"),
  );
  if (!safe) {
    return undefined;
  }
  const seen = new Set<string>();
  return Arr.filter(normalized, ([name, value]) => {
    const key = `${name}\u0000${value}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};

/** `valid_cors_origin?/1`: an HTTP(S) origin with a host, no path, query or fragment, no CR or LF. */
export const isValidCorsOrigin = (origin: unknown): boolean =>
  typeof origin === "string" && !/[\r\n]/.test(origin) && isOriginShape(parseUri(origin));

/** `%URI{scheme: http or https, host: non-empty, path: nil or "", query: nil, fragment: nil}`. */
const isOriginShape = (uri: Uri): boolean =>
  (uri.scheme === "http" || uri.scheme === "https") &&
  (uri.host ?? "") !== "" &&
  (uri.path ?? "") === "" &&
  uri.query === undefined &&
  uri.fragment === undefined;

const isValidCorsRequestHeaders = (headers: ReadonlyArray<readonly [string, string]>): boolean =>
  headers.length === 1 &&
  headers[0]?.[0] === "content-type" &&
  headers[0]?.[1] === "application/json";

/** `header_tokens/1`: the comma-separated tokens of a CORS header, trimmed and lowercase. */
export const corsHeaderTokens = (value: string | undefined): ReadonlyArray<string> =>
  value === undefined
    ? []
    : Arr.map(
        Arr.filter(Str.split(value, ","), (part) => part !== ""),
        (part) => downcase(trim(part)),
      );

/** `cors_preflight_permits?/3`. */
export const corsPreflightPermits = (
  preflight: CorsMetadata,
  origin: string,
  requestHeaders: ReadonlyArray<readonly [string, string]>,
): boolean => {
  const allowedMethods = corsHeaderTokens(preflight.headers["access-control-allow-methods"]);
  const allowedHeaders = corsHeaderTokens(preflight.headers["access-control-allow-headers"]);
  const allowOrigin = preflight.headers["access-control-allow-origin"];
  return (
    preflight.status >= 200 &&
    preflight.status <= 299 &&
    (allowOrigin === "*" || allowOrigin === origin) &&
    (allowedMethods.includes("*") || allowedMethods.includes("get")) &&
    Arr.every(
      requestHeaders,
      ([name]) => allowedHeaders.includes("*") || allowedHeaders.includes(downcase(name)),
    )
  );
};

const isSse = (headers: Headers): boolean =>
  Str.includes(downcase(headers["content-type"] ?? ""), "text/event-stream");

const isSuccessStatus = (status: number): boolean => status >= 200 && status <= 299;

/** `Jason.decode/1` of a raw body. Invalid UTF-8 is invalid JSON. */
const decodeJsonBody = (body: Uint8Array): Effect.Effect<Schema.Json, InvalidJson> => {
  const text = decodeUtf8(body);
  if (text === undefined) {
    return Effect.fail(new InvalidJson({}));
  }
  const decoded = decodeJson(text);
  return Result.isSuccess(decoded)
    ? Effect.succeed(decoded.success)
    : Effect.fail(new InvalidJson({}));
};

/** `handle_json_metadata_response/2`. */
const jsonMetadataResponse = (
  response: TransportResponse,
  expectResponse: boolean,
  readAuthStatus = false,
): Effect.Effect<JsonResponse, InvalidJson> => {
  const metadata = {
    final_url: response.final_url,
    headers: response.headers,
    status: response.status,
  };
  if (readAuthStatus && (response.status === 401 || response.status === 403))
    return Effect.succeed({ ...metadata, body: null });
  if (isSse(response.headers)) {
    return Effect.succeed({ ...metadata, body: sanitizeTextBody(response.body) });
  }
  if (!expectResponse && isSuccessStatus(response.status)) {
    return Effect.succeed({ ...metadata, body: null });
  }
  return Effect.map(decodeJsonBody(response.body), (body) => ({ ...metadata, body }));
};

/**
 * The request body of `post_json`. Jason encodes a map in key order, so the
 * bytes can differ from this encoding. The decoded value is the same.
 */
const encodeJsonText = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

const corsMetadata = (response: TransportResponse): CorsMetadata => ({
  final_url: response.final_url,
  headers: normalizeHeaders(response.headers),
  status: response.status,
});

// ── The transport-backed fetcher ─────────────────────────────────────────

interface RequestOptions {
  readonly body?: string;
  readonly sameOrigin?: string;
  readonly redirectValidator?: RedirectValidator;
  readonly maxRedirects?: number;
  readonly maxRetries?: number;
}

/** Builds the fetcher on a transport. `config` replaces the application configuration. */
export const makeFetcher = (
  transport: OutboundTransportShape,
  config: FetcherConfig = defaultFetcherConfig,
): FetcherShape => {
  const exchange = (
    url: string,
    method: TransportMethod,
    headers: ReadonlyArray<readonly [string, string]> = [],
    options: RequestOptions = {},
  ): Effect.Effect<TransportResponse, FetchError> =>
    Effect.flatMap(Effect.service(FetcherConfigOverride), (override) => {
      const effective: FetcherConfig = { ...config, ...override };
      return transport
        .exchange({
          url,
          method,
          headers: [["user-agent", effective.userAgent], ...headers],
          body: options.body,
          sameOrigin: options.sameOrigin,
          redirectValidator: options.redirectValidator,
          connectTimeoutMillis: effective.connectTimeoutMillis,
          receiveTimeoutMillis: effective.receiveTimeoutMillis,
          totalTimeoutMillis: effective.totalTimeoutMillis,
          maxBodySize: effective.maxBodySize,
          maxRedirects: options.maxRedirects ?? effective.maxRedirects,
          maxRetries: options.maxRetries ?? effective.maxRetries,
          allowHttpsDowngrade: effective.allowHttpsDowngrade,
        })
        .pipe(Effect.mapError(closedTransportReason));
    });

  const page = (response: TransportResponse): PageResult => ({
    body: sanitizeTextBody(response.body),
    headers: normalizeHeaders(response.headers),
    status: response.status,
    final_url: response.final_url,
  });

  const textResult = (response: TransportResponse): TextResult => {
    const headers = normalizeHeaders(response.headers);
    return {
      body: sanitizeTextBody(response.body),
      final_url: response.final_url,
      headers,
      status: response.status,
      content_type: headers["content-type"] ?? "",
      ...(isGzip(response.body) ? { gzip: response.body } : {}),
    };
  };

  const sameSiteRedirect =
    (siteUrl: string): RedirectValidator =>
    (url) =>
      sameSite(siteUrl, url) ? undefined : new RequestRefused({ reason: "cross_site_redirect" });

  const fetchCorsProbe = (
    url: string,
    options: CorsProbeOptions,
  ): Effect.Effect<CorsProbe, FetchError> => {
    if (
      !isValidCorsOrigin(options.origin) ||
      options.method !== "GET" ||
      !isValidCorsRequestHeaders(options.headers)
    ) {
      return Effect.fail(new InvalidCorsProbeOptions({}));
    }
    const names = Arr.join(
      Arr.map(options.headers, ([name]) => name),
      ", ",
    );
    return Effect.flatMap(
      exchange(
        url,
        "OPTIONS",
        [
          ["origin", options.origin],
          ["access-control-request-method", options.method],
          ["access-control-request-headers", names],
        ],
        { sameOrigin: url, maxRedirects: 0, maxRetries: 0 },
      ),
      (rawPreflight): Effect.Effect<CorsProbe, FetchError> => {
        const preflight = corsMetadata(rawPreflight);
        if (!corsPreflightPermits(preflight, options.origin, options.headers)) {
          return Effect.succeed({ response: null, preflight });
        }
        return Effect.map(
          exchange(
            url,
            "GET",
            [["origin", options.origin], ["accept", "application/json"], ...options.headers],
            {
              sameOrigin: url,
              maxRedirects: 0,
              maxRetries: 0,
            },
          ),
          (response) => ({ response: corsMetadata(response), preflight }),
        );
      },
    );
  };

  const postJson = (
    url: string,
    payload: Readonly<Record<string, Schema.Json>>,
    options: PostJsonOptions = {},
  ): Effect.Effect<JsonResponse, FetchError> => {
    const headers = protocolHeaders(options.headers ?? []);
    if (headers === undefined) {
      return Effect.fail(new UnsafeProtocolHeaders({}));
    }
    return encodeJsonText(payload).pipe(
      // A JSON value always encodes. Elixir fails only for an invalid UTF-8 binary.
      Effect.orDie,
      Effect.flatMap((body) =>
        exchange(
          url,
          "POST",
          [
            ["accept", "application/json, text/event-stream"],
            ["content-type", "application/json"],
            ...headers,
          ],
          { body, maxRetries: 0, sameOrigin: url },
        ),
      ),
      Effect.flatMap((response) =>
        jsonMetadataResponse(response, options.expectResponse ?? true, options.readAuthStatus),
      ),
    );
  };

  return {
    supports: () => true,
    fetchPage: (url, options = {}) =>
      Effect.map(
        exchange(
          url,
          "GET",
          [],
          options.redirectValidator === undefined
            ? {}
            : { redirectValidator: options.redirectValidator },
        ),
        page,
      ),
    fetchPageSameOrigin: (url) => Effect.map(exchange(url, "GET", [], { sameOrigin: url }), page),
    fetchPageSameSite: (url, siteUrl) =>
      sameSite(siteUrl, url)
        ? Effect.map(
            exchange(url, "GET", [], { redirectValidator: sameSiteRedirect(siteUrl) }),
            page,
          )
        : Effect.fail(new RequestRefused({ reason: "cross_site_request" })),
    fetchText: (url, options = {}) =>
      Effect.map(
        exchange(
          url,
          "GET",
          [],
          options.redirectValidator === undefined
            ? {}
            : { redirectValidator: options.redirectValidator },
        ),
        textResult,
      ),
    fetchTextSameOrigin: (url) =>
      Effect.map(exchange(url, "GET", [], { sameOrigin: url }), textResult),
    fetchJson: (url) =>
      Effect.flatMap(
        exchange(url, "GET", [["accept", "application/json"]]),
        (response): Effect.Effect<Schema.Json, FetchError> =>
          isSuccessStatus(response.status)
            ? decodeJsonBody(response.body)
            : Effect.fail(new UnexpectedStatus({ status: response.status })),
      ),
    fetchJsonResponse: (url, accept) =>
      Effect.flatMap(
        exchange(url, "GET", [["accept", accept ?? "application/json"]], { sameOrigin: url }),
        (response) => jsonMetadataResponse(response, true),
      ),
    fetchMarkdown: (url) =>
      Effect.map(
        exchange(url, "GET", [["accept", "text/markdown, text/plain;q=0.8, */*;q=0.1"]]),
        (response) => {
          const headers = normalizeHeaders(response.headers);
          return {
            body: sanitizeTextBody(response.body),
            status: response.status,
            content_type: headers["content-type"] ?? "",
            vary: headers["vary"] ?? "",
          };
        },
      ),
    fetchCorsProbe,
    postJson,
    fetchHeaders: (url) =>
      Effect.map(exchange(url, "HEAD"), (response) => ({
        status: response.status,
        headers: normalizeHeaders(response.headers),
      })),
    tcpReachable: (url) => transport.tcpReachable(url, reachabilityTimeoutMillis),
    totalTimeoutMillis: config.totalTimeoutMillis,
  };
};

/** The `Fetcher` layer on the `OutboundTransport` service. */
export const fetcherLayer = (
  config: FetcherConfig = defaultFetcherConfig,
): Layer.Layer<Fetcher, never, OutboundTransport> =>
  Layer.effect(
    Fetcher,
    Effect.map(Effect.service(OutboundTransport), (transport) => makeFetcher(transport, config)),
  );
