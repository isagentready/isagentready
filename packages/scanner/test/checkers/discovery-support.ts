/**
 * The test fetcher of the discovery tests: the `MockFetcher` of the Elixir
 * suite. One map answers every operation. A missing field gets the value
 * that the real fetcher always sets: an empty body, no headers, the
 * requested URL as the final URL.
 */
import { expect } from "@effect/vitest";
import { interpolate } from "../../src/messages.ts";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import type { CheckerInput, ScanTarget } from "../../src/checker.ts";
import type { CategoryResult, Checkpoint } from "../../src/checkpoint.ts";
import { type FetchError, StubFailure } from "../../src/fetch-errors.ts";
import { Fetcher, type FetcherShape, normalizeHeaders } from "../../src/fetcher.ts";
import { discoveryChecker } from "../../src/checkers/discovery.ts";
import { Nondeterminism } from "../../src/nondeterminism.ts";
import { type CheckerRules, elixirCheckerRules } from "../../src/checker-rules.ts";

interface MockResponse {
  readonly status: number;
  readonly body?: string;
  readonly content_type?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly final_url?: string;
  readonly vary?: string;
  /** The bytes of a gzip file, as the fetcher gives them. */
  readonly gzip?: Uint8Array;
  /** The value that `fetchJson` gives for this URL. */
  readonly json?: Schema.Json;
}

/** A canned answer: a response, a fetch error, `"raise"` (a crash) or an effect. */
export type Mock = MockResponse | FetchError | "raise" | Effect.Effect<MockResponse, FetchError>;

type Responses = Readonly<Record<string, Mock>>;

const isResponse = (value: Mock): value is MockResponse =>
  typeof value === "object" && value !== null && "status" in value;

export interface MockFetcher {
  readonly layer: Layer.Layer<Fetcher>;
  readonly calls: ReadonlyArray<readonly [string, string]>;
  readonly count: (url: string) => number;
}

/** Builds the mock fetcher. `unsupported` lists operations that the fetcher lacks. */
const mockFetcher = (
  responses: Responses,
  unsupported: ReadonlyArray<string> = [],
): MockFetcher => {
  const calls: Array<readonly [string, string]> = [];
  const lookup = (operation: string, url: string): Effect.Effect<MockResponse, FetchError> =>
    Effect.suspend(() => {
      calls.push([operation, url]);
      const value = responses[url];
      if (value === undefined) {
        return Effect.fail(new StubFailure({ reason: "not_found" }));
      }
      if (value === "raise") {
        return Effect.die(new StubFailure({ reason: "raise" }));
      }
      if (Effect.isEffect(value)) {
        return value;
      }
      return isResponse(value) ? Effect.succeed(value) : Effect.fail(value);
    });
  const text = (operation: string) => (url: string) =>
    Effect.map(lookup(operation, url), (response) => ({
      status: response.status,
      body: response.body ?? "",
      content_type: response.content_type ?? "",
      headers: normalizeHeaders(response.headers ?? {}),
      final_url: response.final_url ?? url,
      ...(response.gzip === undefined ? {} : { gzip: response.gzip }),
    }));
  const fetcher: FetcherShape = {
    supports: (operation) => !unsupported.includes(operation),
    fetchPage: text("fetchPage"),
    fetchPageSameOrigin: text("fetchPageSameOrigin"),
    fetchPageSameSite: text("fetchPageSameSite"),
    fetchText: text("fetchText"),
    fetchTextSameOrigin: text("fetchTextSameOrigin"),
    fetchJson: (url) =>
      Effect.flatMap(lookup("fetchJson", url), (response) =>
        response.json === undefined
          ? Effect.fail(new StubFailure({ reason: "not_found" }))
          : Effect.succeed(response.json),
      ),
    fetchJsonResponse: () => Effect.fail(new StubFailure({ reason: "not_found" })),
    fetchMarkdown: (url) =>
      Effect.map(lookup("fetchMarkdown", url), (response) => ({
        status: response.status,
        body: response.body ?? "",
        content_type: response.content_type ?? "",
        vary: response.vary ?? "",
      })),
    fetchCorsProbe: () => Effect.fail(new StubFailure({ reason: "not_found" })),
    postJson: () => Effect.fail(new StubFailure({ reason: "not_found" })),
    fetchHeaders: () => Effect.fail(new StubFailure({ reason: "not_found" })),
    tcpReachable: () => Effect.succeed(false),
    totalTimeoutMillis: 20_000,
  };
  return {
    layer: Layer.succeed(Fetcher, fetcher),
    calls,
    count: (url) => Arr.filter(calls, ([, called]) => called === url).length,
  };
};

interface RunOptions {
  readonly pageStatus?: number;
  readonly finalUrl?: string;
  readonly surfaces?: ReadonlyArray<string>;
  /** `missing_path_token_generator`: one token for both missing-path probes. */
  readonly token?: string;
  readonly unsupported?: ReadonlyArray<string>;
  /** The checker rules. Default: the rules of `2026-10-30`. */
  readonly rules?: CheckerRules;
  /** Default: the site. */
  readonly target?: ScanTarget;
}

/** The input that the scanner gives the discovery checker. */
const discoveryInput = (
  url: string,
  html: string,
  headers: Readonly<Record<string, string>>,
  options: RunOptions = {},
): CheckerInput => ({
  url,
  requestedUrl: url,
  finalUrl: options.finalUrl ?? url,
  html,
  headers: normalizeHeaders(headers),
  pageStatus: options.pageStatus ?? 200,
  surfaces: [...(options.surfaces ?? ["website"])],
  apiEndpoint: null,
  fetchResult: { final_url: url, original_url: url, redirect_chain: [], ssl_valid: true },
  completed: [],
  rules: options.rules ?? elixirCheckerRules("2026-10-30"),
  ...(options.target === undefined ? {} : { target: options.target }),
});

/** Runs the checker with the mock fetcher, and gives the mock for its call log. */
export const runCheckWith = (
  url: string,
  html: string,
  headers: Readonly<Record<string, string>>,
  responses: Responses,
  options: RunOptions = {},
): Effect.Effect<{ readonly result: CategoryResult; readonly mock: MockFetcher }> => {
  const mock = mockFetcher(responses, options.unsupported ?? []);
  const token = options.token;
  const run = discoveryChecker
    .check(discoveryInput(url, html, headers, options))
    .pipe(Effect.provide(mock.layer));
  const withToken =
    token === undefined
      ? run
      : run.pipe(
          Effect.provideService(Nondeterminism, {
            randomToken: () => Effect.succeed(token),
            monotonicMillis: () => Effect.succeed(0),
          }),
        );
  return Effect.map(withToken, (result) => ({ result, mock }));
};

/** `run_check/5`: runs the checker with the mock fetcher. */
export const runCheck = (
  url: string,
  html: string,
  headers: Readonly<Record<string, string>>,
  responses: Responses,
  options: RunOptions = {},
): Effect.Effect<CategoryResult> =>
  Effect.map(runCheckWith(url, html, headers, responses, options), ({ result }) => result);

/** `find_checkpoint/2`. */
export const checkpoint = (result: CategoryResult, id: string): Checkpoint => {
  const found = Arr.findFirst(result.checkpoints, (item) => item.id === id);
  return found._tag === "Some" ? found.value : expect.unreachable(`checkpoint ${id} is missing`);
};

/** `resolve_details/1`: the details with the bindings filled in. */
export const resolvedDetails = (item: Checkpoint): string =>
  interpolate(item.details, item.details_bindings ?? {});

export const text = (body: string, contentType = "text/plain", status = 200): MockResponse => ({
  status,
  body,
  content_type: contentType,
});

export const robots = (body = "User-agent: *\nAllow: /"): MockResponse => text(body);

export const notFound = new StubFailure({ reason: "not_found" });

export const sitemapBody =
  '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc></url></urlset>';

const fullPassRobots = `User-agent: GPTBot
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Amazonbot
Allow: /

User-agent: Claude-User
Allow: /

User-agent: Bytespider
Allow: /

User-agent: CCBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Applebot-Extended
Allow: /

User-agent: meta-externalagent
Allow: /

User-agent: Claude-SearchBot
Allow: /

User-agent: OAI-SearchBot
Allow: /

Sitemap: https://example.com/sitemap.xml
`;

const validMarkdown: MockResponse = {
  status: 200,
  content_type: "text/markdown; charset=utf-8",
  body: `# Example\n\nThis is **markdown** content with a [link](https://example.com/docs). ${Str.repeat("More content here. ", 15)}`,
  vary: "Accept",
};

/** `full_pass_responses/0`. */
export const fullPassResponses = (): Record<string, Mock> => ({
  "https://example.com/robots.txt": robots(fullPassRobots),
  "https://example.com/sitemap.xml": text(sitemapBody, "application/xml"),
  "https://example.com/sitemap_index.xml": notFound,
  "https://example.com/llms.txt": text("# Example\n\nVisit https://example.com for more info."),
  "https://example.com/llms-full.txt": text(
    "# Example Full\n\nComplete documentation at https://example.com/docs.",
    "text/markdown",
  ),
  "https://example.com/AGENTS.md": text(
    `# Example: Agent Guide\n\nThis site welcomes AI agents. Connect via https://example.com/mcp. ${Str.repeat("More detail. ", 5)}`,
    "text/markdown; charset=utf-8",
  ),
  "https://example.com": validMarkdown,
});

/** The responses of most 1.1 and 1.2 tests: only robots.txt answers. */
export const robotsOnly = (response: Mock): Record<string, Mock> => ({
  "https://example.com/robots.txt": response,
  "https://example.com/sitemap.xml": notFound,
  "https://example.com/sitemap_index.xml": notFound,
  "https://example.com/llms.txt": notFound,
  "https://example.com/llms-full.txt": notFound,
});
