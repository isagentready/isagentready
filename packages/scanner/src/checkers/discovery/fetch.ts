/**
 * The fetches of the discovery checker as values. A fetch error becomes
 * `{ ok: false }`, as an Elixir checker matches `{:error, reason}`.
 */
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { type FetchError, UnsupportedFetcherOperation } from "../../fetch-errors.ts";
import { Fetcher, type MarkdownResult, type TextResult } from "../../fetcher.ts";

/** A fetch result as the Elixir tuple: a response or a fetch error. */
export type Fetched<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly error: FetchError };

const fetched = <A>(effect: Effect.Effect<A, FetchError>): Effect.Effect<Fetched<A>> =>
  Effect.map(Effect.result(effect), (result): Fetched<A> =>
    Result.isSuccess(result)
      ? { ok: true, value: result.success }
      : { ok: false, error: result.failure },
  );

/** `fetch_text/1`. */
export const plainText = (url: string): Effect.Effect<Fetched<TextResult>, never, Fetcher> =>
  Effect.flatMap(Effect.service(Fetcher), (fetcher) => fetched(fetcher.fetchText(url)));

/** `guarded_text/2`: `fetch_text_same_origin/1`, or `:unsupported_fetcher_operation`. */
export const guardedText = (url: string): Effect.Effect<Fetched<TextResult>, never, Fetcher> =>
  Effect.flatMap(Effect.service(Fetcher), (fetcher) =>
    fetched(
      fetcher.supports("fetchTextSameOrigin")
        ? fetcher.fetchTextSameOrigin(url)
        : Effect.fail(new UnsupportedFetcherOperation({})),
    ),
  );

/** `fetch_markdown/1`. */
export const markdown = (url: string): Effect.Effect<Fetched<MarkdownResult>, never, Fetcher> =>
  Effect.flatMap(Effect.service(Fetcher), (fetcher) => fetched(fetcher.fetchMarkdown(url)));
