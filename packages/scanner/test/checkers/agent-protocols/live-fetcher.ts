/**
 * The test fetcher of `live_verification_test.exs`: canned `post_json`
 * answers per JSON-RPC method and canned page answers per URL. It records
 * each request with its payload and headers.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type FetchError, StubFailure } from "../../../src/fetch-errors.ts";
import {
  Fetcher,
  type FetcherShape,
  type JsonResponse,
  type PageResult,
  type PostJsonOptions,
} from "../../../src/fetcher.ts";
import type { JsonValue } from "../../../src/json.ts";
import type { JsonObject } from "../../../src/checkers/agent-protocols/module.ts";
import { jsonField } from "../../../src/checkers/agent-protocols/support.ts";
import { mockFetcher } from "./case.ts";

interface Post {
  readonly url: string;
  readonly payload: JsonObject;
  readonly options: PostJsonOptions;
}

type Answer = JsonResponse | FetchError;

export interface LiveFetcher {
  readonly layer: Layer.Layer<Fetcher>;
  /** The `MockFetcher` under the live fetcher, with its recorded calls. */
  readonly stub: ReturnType<typeof mockFetcher>;
  readonly posts: Array<Post>;
  readonly gets: Array<string>;
  readonly methods: () => ReadonlyArray<JsonValue | undefined>;
  readonly post: (method: string, answer: Answer) => void;
  readonly page: (url: string, answer: PageResult | FetchError) => void;
  readonly reset: () => void;
  /** The answer of every method without its own answer, after the defaults. */
  readonly otherwise: (answer: Answer) => void;
  /** Delays the answer of a JSON-RPC method by `millis`. */
  readonly delay: (method: string, millis: number) => void;
}

const isFetchError = (answer: Answer): answer is FetchError => "_tag" in answer;

export const response = (body: JsonValue, overrides: Partial<JsonResponse> = {}): JsonResponse => ({
  status: 200,
  headers: { "content-type": "application/json" },
  final_url: "https://example.com/mcp",
  body,
  ...overrides,
});

export const result = (id: number, value: JsonValue): JsonResponse =>
  response({ jsonrpc: "2.0", id, result: value });

export const modernResult = (id: number, value: JsonObject): JsonResponse =>
  result(id, { ...value, resultType: "complete", ttlMs: 0, cacheScope: "private" });

export const rpcError = (id: number, code: number, status = 200): JsonResponse =>
  response({ jsonrpc: "2.0", id, error: { code } }, { status });

export const modernDiscover = (capabilities: JsonObject): JsonResponse =>
  result(1, {
    supportedVersions: ["2026-07-28"],
    capabilities,
    ttlMs: 0,
    cacheScope: "private",
    resultType: "complete",
  });

type StubConfig = NonNullable<Parameters<typeof mockFetcher>[0]>;

/** A live fetcher on top of the `MockFetcher` answers in `config`. */
export const makeLiveFetcher = (config: StubConfig = {}): LiveFetcher => {
  const posts: Array<Post> = [];
  const gets: Array<string> = [];
  const answers = new Map<string, Answer>();
  const delays = new Map<string, number>();
  let fallback: Answer = new StubFailure({ reason: "not_found" });
  const pages = new Map<string, PageResult | FetchError>();
  const defaultAnswer = (method: string, url: string): Answer => {
    if (method === "server/discover") {
      return rpcError(1, -32_601, 404);
    }
    if (method === "notifications/initialized") {
      return { status: 202, headers: {}, final_url: url, body: null };
    }
    return fallback;
  };
  const stub = mockFetcher(config);
  const base = stub.fetcher;
  const fetchPage = (url: string): Effect.Effect<PageResult, FetchError> =>
    Effect.suspend(() => {
      gets.push(url);
      const answer = pages.get(url) ?? new StubFailure({ reason: "not_found" });
      return "_tag" in answer ? Effect.fail(answer) : Effect.succeed(answer);
    });
  const fetcher: FetcherShape = {
    ...base,
    supports: () => true,
    fetchPage,
    fetchPageSameOrigin: fetchPage,
    postJson: (url, payload, options = {}) =>
      Effect.suspend(() => {
        posts.push({ url, payload, options });
        const method = jsonField(payload, "method");
        const key = typeof method === "string" ? method : "";
        const answer = answers.get(key) ?? defaultAnswer(key, url);
        const reply: Effect.Effect<JsonResponse, FetchError> = isFetchError(answer)
          ? Effect.fail(answer)
          : Effect.succeed(answer);
        const millis = delays.get(key) ?? 0;
        return millis > 0 ? Effect.delay(reply, millis) : reply;
      }),
  };
  return {
    layer: Layer.succeed(Fetcher, fetcher),
    stub,
    posts,
    gets,
    methods: () => Arr.map(posts, (post) => jsonField(post.payload, "method")),
    post: (method, answer) => {
      answers.set(method, answer);
    },
    page: (url, answer) => {
      pages.set(url, answer);
    },
    reset: () => {
      posts.length = 0;
      gets.length = 0;
    },
    otherwise: (answer) => {
      fallback = answer;
    },
    delay: (method, millis) => {
      delays.set(method, millis);
    },
  };
};
