/**
 * Port of `Isagentready.Scanning.CachedFetcher`: a per-scan fetch cache.
 *
 * Each cache key is the operation and its arguments, so request modes stay
 * independent. The first caller of a key owns the fetch, and later callers
 * wait for its result. A success and a typed failure are both cached, as the
 * Elixir `{:ok, _}` and `{:error, _}` results are. When the owner dies or is
 * interrupted before it publishes, a waiter fetches again. A waiter that
 * waits longer than 10 seconds fetches for itself without the cache.
 *
 * `fetchPage`, the same-origin and same-site page fetches, a fetch with a
 * redirect policy and `postJson` pass through without the cache.
 */
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import type { FetchError } from "./fetch-errors.ts";
import {
  type CorsProbe,
  Fetcher,
  type FetcherShape,
  type HeadersResult,
  type JsonResponse,
  type MarkdownResult,
  type TextResult,
} from "./fetcher.ts";

// Last resort only: a dead owner is detected at once. Below the 15 s checker budget.
const waitTimeoutMillis = 10_000;

type Outcome<A> =
  | { readonly _tag: "Result"; readonly exit: Exit.Exit<A, FetchError> }
  | { readonly _tag: "Retry" };

type Entry<A> =
  | { readonly _tag: "Ready"; readonly exit: Exit.Exit<A, FetchError> }
  | { readonly _tag: "Pending"; readonly done: Deferred.Deferred<Outcome<A>> };

type KeyedCache<A> = Map<string, Entry<A>>;

/** The scan-scoped cache state, one map per cached operation. Create one per scan. */
export interface FetchCache {
  readonly text: KeyedCache<TextResult>;
  readonly textSameOrigin: KeyedCache<TextResult>;
  readonly json: KeyedCache<Schema.Json>;
  readonly jsonResponse: KeyedCache<JsonResponse>;
  readonly markdown: KeyedCache<MarkdownResult>;
  readonly corsProbe: KeyedCache<CorsProbe>;
  readonly headers: KeyedCache<HeadersResult>;
}

export const makeFetchCache: Effect.Effect<FetchCache> = Effect.sync(() => ({
  text: new Map(),
  textSameOrigin: new Map(),
  json: new Map(),
  jsonResponse: new Map(),
  markdown: new Map(),
  corsProbe: new Map(),
  headers: new Map(),
}));

/** A failure with a typed error only: the Elixir `{:error, reason}` value, which is cached. */
const isTypedFailure = <A>(exit: Exit.Exit<A, FetchError>): boolean =>
  Exit.isFailure(exit) && !Exit.hasDies(exit) && !Exit.hasInterrupts(exit);

const coalesced = <A>(
  entries: KeyedCache<A>,
  key: string,
  fetch: Effect.Effect<A, FetchError>,
): Effect.Effect<A, FetchError> => {
  const attempt: Effect.Effect<A, FetchError> = Effect.suspend(() => {
    const entry = entries.get(key);
    if (entry?._tag === "Ready") {
      return entry.exit;
    }
    if (entry?._tag === "Pending") {
      return Deferred.await(entry.done).pipe(
        Effect.timeoutOption(waitTimeoutMillis),
        Effect.flatMap((outcome) => {
          if (Option.isNone(outcome)) {
            return fetch;
          }
          return outcome.value._tag === "Result" ? outcome.value.exit : attempt;
        }),
      );
    }
    return Effect.flatMap(Deferred.make<Outcome<A>>(), (done) => {
      entries.set(key, { _tag: "Pending", done });
      return fetch.pipe(
        Effect.onExit((exit) => {
          if (Exit.isSuccess(exit) || isTypedFailure(exit)) {
            entries.set(key, { _tag: "Ready", exit });
            return Deferred.succeed(done, { _tag: "Result", exit });
          }
          // The owner died or was interrupted: the waiters fetch again.
          const current = entries.get(key);
          if (current?._tag === "Pending" && current.done === done) {
            entries.delete(key);
          }
          return Deferred.succeed(done, { _tag: "Retry" });
        }),
      );
    });
  });
  return attempt;
};

/**
 * Wraps an upstream fetcher with a scan cache. `supports` reports every
 * operation, as the Elixir `CachedFetcher` module exports every callback. An
 * operation that the upstream does not support fails with
 * `UnsupportedFetcherOperation` through the upstream. Without the same-site
 * call, `fetchPageSameSite` uses the same-origin call, as in Elixir.
 */
export const makeCachedFetcher = (upstream: FetcherShape, cache: FetchCache): FetcherShape => {
  return {
    supports: () => true,
    fetchPage: (url, options) => upstream.fetchPage(url, options),
    fetchPageSameOrigin: (url) => upstream.fetchPageSameOrigin(url),
    // `CachedFetcher.fetch_page_same_site/2` falls back to the same-origin fetch.
    fetchPageSameSite: (url, siteUrl) =>
      upstream.supports("fetchPageSameSite")
        ? upstream.fetchPageSameSite(url, siteUrl)
        : upstream.fetchPageSameOrigin(url),
    fetchText: (url, options) =>
      options?.redirectValidator === undefined
        ? coalesced(cache.text, url, upstream.fetchText(url))
        : upstream.fetchText(url, options),
    fetchTextSameOrigin: (url) =>
      coalesced(cache.textSameOrigin, url, upstream.fetchTextSameOrigin(url)),
    fetchJson: (url) => coalesced(cache.json, url, upstream.fetchJson(url)),
    fetchJsonResponse: (url, accept) =>
      coalesced(
        cache.jsonResponse,
        accept === undefined ? url : accept + "\u0000" + url,
        upstream.fetchJsonResponse(url, accept),
      ),
    fetchMarkdown: (url) => coalesced(cache.markdown, url, upstream.fetchMarkdown(url)),
    fetchCorsProbe: (url, options) =>
      coalesced(
        cache.corsProbe,
        Arr.join([url, options.origin, options.method, ...Arr.flatten(options.headers)], "\u0000"),
        upstream.fetchCorsProbe(url, options),
      ),
    postJson: (url, payload, options) => upstream.postJson(url, payload, options),
    fetchHeaders: (url) => coalesced(cache.headers, url, upstream.fetchHeaders(url)),
    tcpReachable: (url) => upstream.tcpReachable(url),
    totalTimeoutMillis: upstream.totalTimeoutMillis,
  };
};

/** A layer that replaces `Fetcher` with a cached fetcher over the `Fetcher` it receives. */
export const cachedFetcherLayer: Layer.Layer<Fetcher, never, Fetcher> = Layer.effect(
  Fetcher,
  Effect.gen(function* () {
    const upstream = yield* Effect.service(Fetcher);
    const cache = yield* makeFetchCache;
    return makeCachedFetcher(upstream, cache);
  }),
);
