/**
 * A stub `Fetcher` for checker tests: canned responses per operation and URL.
 *
 * A URL without a canned response fails with `StubFailure({ reason: "not_found" })`,
 * as the test fetchers of the Elixir suite return `{:error, :not_found}`.
 * An operation in `unsupported` fails with `UnsupportedFetcherOperation` and
 * `supports` returns `false` for it, as `function_exported?/3` does for a
 * test module without the callback.
 */
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import type * as Schema from "effect/Schema";
import {
  type FetchError,
  StubFailure,
  UnsupportedFetcherOperation,
} from "../../src/fetch-errors.ts";
import {
  type CorsProbe,
  Fetcher,
  type FetcherOperation,
  type FetcherShape,
  type HeadersResult,
  type JsonResponse,
  type MarkdownResult,
  type PageResult,
  type PostJsonOptions,
  type TextResult,
} from "../../src/fetcher.ts";

/** A canned answer: a value, a fetch error, or an effect that computes it. */
type Canned<A> = A | FetchError | Effect.Effect<A, FetchError>;

type PostHandler = (
  payload: Readonly<Record<string, Schema.Json>>,
  options?: PostJsonOptions,
) => Canned<JsonResponse>;

type Responses<A> = Readonly<Record<string, Canned<A>>>;

interface StubFetcherConfig {
  readonly page?: Responses<PageResult>;
  /** Same-origin page fetches. Default: the `page` responses. */
  readonly pageSameOrigin?: Responses<PageResult>;
  readonly text?: Responses<TextResult>;
  /** Same-origin text fetches. Default: the `text` responses. */
  readonly textSameOrigin?: Responses<TextResult>;
  readonly json?: Responses<Schema.Json>;
  readonly jsonResponse?: Responses<JsonResponse>;
  readonly markdown?: Responses<MarkdownResult>;
  readonly headers?: Responses<HeadersResult>;
  readonly corsProbe?: Responses<CorsProbe>;
  readonly post?: Readonly<Record<string, Canned<JsonResponse> | PostHandler>>;
  readonly unsupported?: ReadonlyArray<FetcherOperation>;
  /** The answer of `tcpReachable`. Default `false`. */
  readonly reachable?: boolean;
}

interface StubCall {
  readonly operation: FetcherOperation | "tcpReachable";
  readonly url: string;
}

interface StubFetcher {
  readonly fetcher: FetcherShape;
  readonly layer: Layer.Layer<Fetcher>;
  /** The calls in order. */
  readonly calls: ReadonlyArray<StubCall>;
  /** The unique recorded requests as sorted `"<operation> <url>"` entries. */
  readonly sortedRequests: () => ReadonlyArray<string>;
  readonly count: (operation: FetcherOperation, url: string) => number;
}

const isEffect = <A>(value: Canned<A>): value is Effect.Effect<A, FetchError> =>
  Effect.isEffect(value);

const isFetchErrorValue = <A>(value: Canned<A>): value is FetchError =>
  typeof value === "object" &&
  value !== null &&
  "_tag" in value &&
  typeof value._tag === "string" &&
  Str.startsWith(value._tag, "@isagentready/scanner/");

/** Builds a stub fetcher. */
export const makeStubFetcher = (config: StubFetcherConfig = {}): StubFetcher => {
  const calls: Array<StubCall> = [];
  const unsupported = new Set(config.unsupported ?? []);

  const answer = <A>(
    operation: FetcherOperation,
    url: string,
    responses: Responses<A> | undefined,
  ): Effect.Effect<A, FetchError> =>
    Effect.suspend(() => {
      calls.push({ operation, url });
      if (unsupported.has(operation)) {
        return Effect.fail(new UnsupportedFetcherOperation({}));
      }
      const canned = responses?.[url];
      if (canned === undefined) {
        return Effect.fail(new StubFailure({ reason: "not_found" }));
      }
      if (isEffect(canned)) {
        return canned;
      }
      return isFetchErrorValue(canned) ? Effect.fail(canned) : Effect.succeed(canned);
    });

  const fetcher: FetcherShape = {
    supports: (operation) => !unsupported.has(operation),
    fetchPage: (url) => answer("fetchPage", url, config.page),
    fetchPageSameOrigin: (url) =>
      answer("fetchPageSameOrigin", url, config.pageSameOrigin ?? config.page),
    fetchPageSameSite: (url) =>
      answer("fetchPageSameSite", url, config.pageSameOrigin ?? config.page),
    fetchText: (url) => answer("fetchText", url, config.text),
    fetchTextSameOrigin: (url) =>
      answer("fetchTextSameOrigin", url, config.textSameOrigin ?? config.text),
    fetchJson: (url) => answer("fetchJson", url, config.json),
    fetchJsonResponse: (url) => answer("fetchJsonResponse", url, config.jsonResponse),
    fetchMarkdown: (url) => answer("fetchMarkdown", url, config.markdown),
    fetchCorsProbe: (url) => answer("fetchCorsProbe", url, config.corsProbe),
    postJson: (url, payload, options) =>
      Effect.suspend(() => {
        calls.push({ operation: "postJson", url });
        if (unsupported.has("postJson")) {
          return Effect.fail(new UnsupportedFetcherOperation({}));
        }
        const entry = config.post?.[url];
        if (entry === undefined) {
          return Effect.fail(new StubFailure({ reason: "not_found" }));
        }
        const canned = typeof entry === "function" ? entry(payload, options) : entry;
        if (isEffect(canned)) {
          return canned;
        }
        return isFetchErrorValue(canned) ? Effect.fail(canned) : Effect.succeed(canned);
      }),
    fetchHeaders: (url) => answer("fetchHeaders", url, config.headers),
    tcpReachable: (url) =>
      Effect.sync(() => {
        calls.push({ operation: "tcpReachable", url });
        return config.reachable ?? false;
      }),
    totalTimeoutMillis: 20_000,
  };

  return {
    fetcher,
    layer: Layer.succeed(Fetcher, fetcher),
    calls,
    sortedRequests: () =>
      Arr.sort(Arr.dedupe(Arr.map(calls, (call) => `${call.operation} ${call.url}`)), Order.String),
    count: (operation, url) =>
      Arr.filter(calls, (call) => call.operation === operation && call.url === url).length,
  };
};

/** A page result with defaults for the fields a test does not set. */
export const page = (body: string, overrides: Partial<PageResult> = {}): PageResult => ({
  body,
  headers: {},
  status: 200,
  final_url: "https://example.com/",
  ...overrides,
});

/** A text result with defaults for the fields a test does not set. */
export const textResult = (body: string, overrides: Partial<TextResult> = {}): TextResult => ({
  body,
  final_url: "https://example.com/",
  headers: {},
  status: 200,
  content_type: "text/plain",
  ...overrides,
});
