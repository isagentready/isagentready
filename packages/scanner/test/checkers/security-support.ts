/** Shared inputs for the security checker tests. */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { CheckerInput, FetchResultSummary } from "../../src/checker.ts";
import type { CategoryResult, Checkpoint } from "../../src/checkpoint.ts";
import { securityChecker } from "../../src/checkers/security.ts";
import * as Layer from "effect/Layer";
import { type FetchError, isFetchError } from "../../src/fetch-errors.ts";
import {
  type CorsMetadata,
  type CorsProbe,
  Fetcher,
  type FetcherShape,
  type Headers,
  type TextResult,
} from "../../src/fetcher.ts";
import { interpolateCheckpoint } from "../../src/messages.ts";
import { makeStubFetcher, textResult } from "../support/stub-fetcher.ts";
import { elixirCheckerRules } from "../../src/checker-rules.ts";

const url = "https://example.com";
export const html = "<html><body>Hello</body></html>";

export const fullHeaders: Headers = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "content-security-policy": "default-src 'self'; script-src 'self'; upgrade-insecure-requests",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "access-control-allow-origin": "https://trusted.example.com",
  "referrer-policy": "strict-origin-when-cross-origin",
};

export const fullFetchResult: FetchResultSummary = {
  final_url: "https://example.com",
  original_url: "http://example.com",
  redirect_chain: ["http://example.com", "https://example.com"],
  ssl_valid: true,
};

export const emptyFetchResult: FetchResultSummary = {
  final_url: "http://example.com",
  original_url: "http://example.com",
  redirect_chain: [],
  ssl_valid: false,
};

/** The options of `SecurityChecker.check/4` as a `CheckerInput`. */
export const securityInput = (overrides: Partial<CheckerInput> = {}): CheckerInput => {
  const fetchResult = overrides.fetchResult ?? fullFetchResult;
  return {
    url,
    requestedUrl: url,
    finalUrl: fetchResult.final_url,
    html,
    headers: {},
    pageStatus: 200,
    surfaces: ["website"],
    apiEndpoint: null,
    fetchResult,
    completed: [],
    rules: elixirCheckerRules("2026-10-30"),
    ...overrides,
  };
};

type Stub = ReturnType<typeof makeStubFetcher>;

/** Runs the checker with a stub fetcher. Without a stub, every fetch fails with `not_found`. */
export const runSecurity = (
  input: CheckerInput,
  stub: Stub = makeStubFetcher(),
): Effect.Effect<CategoryResult> => securityChecker.check(input).pipe(Effect.provide(stub.layer));

/** Runs the checker with a fetcher layer. */
export const runSecurityWith = (
  input: CheckerInput,
  layer: Layer.Layer<Fetcher>,
): Effect.Effect<CategoryResult> => securityChecker.check(input).pipe(Effect.provide(layer));

export const securityCheckpoint = (result: CategoryResult, id: string): Checkpoint => {
  const found = Arr.findFirst(result.checkpoints, (item) => item.id === id);
  if (Option.isNone(found)) {
    return {
      id: "missing",
      name: "missing",
      status: "skip",
      score: -1,
      max_score: -1,
      details: `checkpoint ${id} is missing`,
    };
  }
  return found.value;
};

/** `resolve_details/1` of the Elixir test: the details with their bindings filled. */
export const securityDetails = (item: Checkpoint): string => interpolateCheckpoint(item).details;

export const markdown = (body: string, overrides: Partial<TextResult> = {}): TextResult =>
  textResult(body, {
    content_type: "text/markdown",
    final_url: "https://example.com/auth.md",
    ...overrides,
  });

// ── CORS fixtures ─────────────────────────────────────────────────────────

export const apiEndpoint = "https://example.com/api/items";
export const probeOrigin = "https://isagentready.com";
export const comparisonOrigin = "https://cors-probe.invalid";

export const corsMetadata = (
  status: number,
  headers: Headers,
  finalUrl = apiEndpoint,
): CorsMetadata => ({
  status,
  final_url: finalUrl,
  headers,
});

/** `CorsFixture.preflight/1`. */
export const preflightFor = (origin: string): CorsMetadata =>
  corsMetadata(204, {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET",
    "access-control-allow-headers": "content-type",
  });

type CorsAnswer = CorsProbe | FetchError;

/**
 * A fetcher whose CORS probe answers per probe origin, as the Elixir test
 * fetchers do with `Keyword.fetch!(opts, :origin)`. Every other fetch fails
 * with `not_found`. `origins` records the probe origins in order.
 */
export const corsFetcher = (
  answer: (origin: string, url: string) => CorsAnswer,
  options: { readonly unsupported?: boolean } = {},
): { readonly layer: Layer.Layer<Fetcher>; readonly origins: ReadonlyArray<string> } => {
  const origins: Array<string> = [];
  const stub = makeStubFetcher(
    options.unsupported === true ? { unsupported: ["fetchCorsProbe"] } : {},
  );
  const fetcher: FetcherShape = {
    ...stub.fetcher,
    fetchCorsProbe: (target, probe) =>
      Effect.suspend(() => {
        origins.push(probe.origin);
        const result = answer(probe.origin, target);
        return isFetchError(result) ? Effect.fail(result) : Effect.succeed(result);
      }),
  };
  return { layer: Layer.succeed(Fetcher, fetcher), origins };
};

/** Runs the checker as `cors_result/1` of the Elixir test does. */
export const corsResult = (
  answer: (origin: string, url: string) => CorsAnswer,
): Effect.Effect<CategoryResult> =>
  securityChecker
    .check(securityInput({ surfaces: ["website", "api"], apiEndpoint }))
    .pipe(Effect.provide(corsFetcher(answer).layer));
