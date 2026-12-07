/**
 * A fake network for the audit tests: routes per URL, redirects that ask the
 * redirect validator before each hop, and a log of every request.
 */
import {
  type FetchError,
  RequestRefused,
  TransportError,
} from "@isagentready/scanner/fetch-errors";
import {
  Fetcher,
  type FetcherShape,
  OutboundTransport,
  type PageResult,
  type RedirectValidator,
  type TextResult,
} from "@isagentready/scanner/fetcher";
import type { Checker, TrainingExposureChecker } from "@isagentready/scanner/checker";
import type { CategoryId, Checkpoint } from "@isagentready/scanner/checkpoint";
import * as Arr from "effect/Array";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import * as Layer from "effect/Layer";
import { utf8 } from "../../src/Crypto.ts";

interface Route {
  readonly status?: number;
  readonly body?: string;
  readonly contentType?: string;
  /** A redirect to this location. */
  readonly location?: string;
  /** The final URL of the answer without a hop, as a fetcher that follows redirects itself. */
  readonly finalUrl?: string;
  /** Wait this long first, on the Effect clock. */
  readonly delay?: Duration.Input;
}

export type Routes = Readonly<Record<string, Route | "down">>;

interface Network {
  readonly layer: Layer.Layer<Fetcher | OutboundTransport>;
  readonly requests: Array<string>;
}

const notFound: Route = { status: 404, body: "", contentType: "text/plain" };

export const makeNetwork = (routes: Routes): Network => {
  const requests: Array<string> = [];

  /** Follows the redirects of a route; asks `validator` before each hop. */
  const follow = (
    start: string,
    validator: RedirectValidator | undefined,
  ): Effect.Effect<{ readonly url: string; readonly route: Route }, FetchError> =>
    Effect.gen(function* () {
      let url = start;
      for (let hop = 0; hop < 6; hop += 1) {
        requests.push(url);
        const route = routes[url] ?? notFound;
        if (route === "down") {
          return yield* new TransportError({ reason: "econnrefused" });
        }
        if (route.delay !== undefined) {
          yield* Effect.sleep(route.delay);
        }
        if (route.location === undefined) {
          return { url: route.finalUrl ?? url, route };
        }
        const next = new URL(route.location, url).href;
        const refusal = validator?.(next);
        if (refusal !== undefined) {
          return yield* refusal;
        }
        url = next;
      }
      return yield* new RequestRefused({ reason: "too_many_redirects" });
    });

  const sameOriginOnly =
    (start: string): RedirectValidator =>
    (next) =>
      new URL(next).origin === new URL(start).origin
        ? undefined
        : new RequestRefused({ reason: "cross_origin_redirect" });

  const page = (url: string, route: Route): PageResult => ({
    body: route.body ?? "",
    headers: route.contentType === undefined ? {} : { "content-type": route.contentType },
    status: route.status ?? 200,
    final_url: url,
  });

  const text = (url: string, route: Route): TextResult => ({
    ...page(url, route),
    content_type: route.contentType ?? "",
  });

  const unsupported = (): Effect.Effect<never, FetchError> =>
    Effect.fail(new TransportError({ reason: "unsupported" }));

  const fetcher: FetcherShape = {
    supports: () => true,
    fetchPage: (url, options) =>
      Effect.map(follow(url, options?.redirectValidator), (end) => page(end.url, end.route)),
    fetchPageSameOrigin: (url) =>
      Effect.map(follow(url, sameOriginOnly(url)), (end) => page(end.url, end.route)),
    fetchPageSameSite: (url) =>
      Effect.map(follow(url, sameOriginOnly(url)), (end) => page(end.url, end.route)),
    fetchText: (url, options) =>
      Effect.map(follow(url, options?.redirectValidator), (end) => text(end.url, end.route)),
    fetchTextSameOrigin: (url) =>
      Effect.map(follow(url, sameOriginOnly(url)), (end) => text(end.url, end.route)),
    fetchJson: unsupported,
    fetchJsonResponse: (url) =>
      Effect.map(follow(url, sameOriginOnly(url)), (end) => ({
        final_url: end.url,
        headers: {},
        status: end.route.status ?? 200,
        body: { probe: "available" },
      })),
    fetchMarkdown: unsupported,
    fetchCorsProbe: unsupported,
    postJson: unsupported,
    fetchHeaders: unsupported,
    tcpReachable: () => Effect.succeed(false),
    totalTimeoutMillis: 20_000,
  };

  const transport = {
    exchange: (request: { readonly url: string; readonly method: string }) =>
      Effect.map(follow(request.url, sameOriginOnly(request.url)), (end) => ({
        status: end.route.status ?? 200,
        headers:
          end.route.contentType === undefined ? {} : { "content-type": end.route.contentType },
        body: utf8(request.method === "HEAD" ? "" : (end.route.body ?? "")),
        final_url: end.url,
      })),
    tcpReachable: () => Effect.succeed(false),
  };

  return {
    layer: Layer.merge(
      Layer.succeed(Fetcher, fetcher),
      Layer.succeed(OutboundTransport, transport),
    ),
    requests,
  };
};

const categories: ReadonlyArray<CategoryId> = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
];

const failing: Checkpoint = {
  id: "3.1",
  name: "Rendered content",
  status: "fail",
  score: 0,
  max_score: 1,
  details: "Found %{count} characters",
  details_bindings: { count: "13" },
  recommendation: "Render HTML",
  why: "Readable content",
  references: [{ title: "Guide", url: "https://example.org/guide" }],
};

const passing: Checkpoint = {
  id: "x.1",
  name: "Check",
  status: "pass",
  score: 1,
  max_score: 1,
  details: "ok",
};

/**
 * Checkers for the audit tests: each category passes, and the semantics
 * category fails checkpoint 3.1 on a page with "Short content".
 */
export const fakeCheckers: ReadonlyArray<Checker> = Arr.map(categories, (category) => ({
  category,
  check: (input) =>
    Effect.succeed({
      category,
      score: 1,
      max_score: 1,
      checkpoints:
        category === "semantics" && Str.includes(input.html, "Short content")
          ? [passing, failing]
          : [passing],
    }),
}));

export const fakeTraining: TrainingExposureChecker = {
  check: () => Effect.succeed({ checks: [], summary: "No AI training protections detected." }),
};
