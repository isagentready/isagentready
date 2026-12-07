/**
 * A stub `Fetcher` for the tool tests: canned answers per operation and URL.
 * A URL without an answer fails with `TransportError`, as a DNS failure does.
 */
import { type FetchError, TransportError } from "@isagentready/scanner/fetch-errors";
import {
  Fetcher,
  type FetcherShape,
  type PageResult,
  type TextResult,
} from "@isagentready/scanner/fetcher";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

type Canned<A> = A | Effect.Effect<A, FetchError>;

interface StubConfig {
  readonly page?: Readonly<Record<string, Canned<PageResult>>>;
  readonly text?: Readonly<Record<string, Canned<TextResult>>>;
  readonly textSameOrigin?: Readonly<Record<string, Canned<TextResult>>>;
}

interface Call {
  readonly operation: string;
  readonly url: string;
}

interface Stub {
  readonly layer: Layer.Layer<Fetcher>;
  readonly calls: ReadonlyArray<Call>;
}

const unreachable = (): Effect.Effect<never, FetchError> =>
  Effect.fail(new TransportError({ reason: "nxdomain" }));

export const makeStub = (config: StubConfig): Stub => {
  const calls: Array<Call> = [];
  const answer = <A>(
    operation: string,
    url: string,
    responses: Readonly<Record<string, Canned<A>>> | undefined,
  ): Effect.Effect<A, FetchError> =>
    Effect.suspend(() => {
      calls.push({ operation, url });
      const canned = responses?.[url];
      if (canned === undefined) {
        return unreachable();
      }
      return Effect.isEffect(canned) ? canned : Effect.succeed(canned);
    });
  const fetcher: FetcherShape = {
    supports: () => true,
    fetchPage: (url) => answer("fetchPage", url, config.page),
    fetchPageSameOrigin: unreachable,
    fetchPageSameSite: unreachable,
    fetchText: (url) => answer("fetchText", url, config.text),
    fetchTextSameOrigin: (url) => answer("fetchTextSameOrigin", url, config.textSameOrigin),
    fetchJson: unreachable,
    fetchJsonResponse: unreachable,
    fetchMarkdown: unreachable,
    fetchCorsProbe: unreachable,
    postJson: unreachable,
    fetchHeaders: unreachable,
    tcpReachable: () => Effect.succeed(false),
    totalTimeoutMillis: 20_000,
  };
  return { layer: Layer.succeed(Fetcher, fetcher), calls };
};

export const page = (body: string, overrides: Partial<PageResult> = {}): PageResult => ({
  body,
  headers: { "content-type": "text/html" },
  status: 200,
  final_url: "https://example.com/",
  ...overrides,
});

export const text = (
  status: number,
  body: string,
  contentType = "text/plain",
  finalUrl = "",
): TextResult => ({
  body,
  final_url: finalUrl,
  headers: { "content-type": contentType },
  status,
  content_type: contentType,
});
