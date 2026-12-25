/**
 * Fault matrix baseline for methodology `2027-01`.
 *
 * Each case runs one full `2027-01` site scan where the homepage answers 200
 * with a valid page that links API and MCP discovery resources, and every
 * subsequent probe hits one fault kind: `timeout`, `econnrefused`, `503`
 * (unstable), or `429` (throttled).
 *
 * To update snapshots after an intentional change:
 *
 *     pnpm --filter @isagentready/scanner exec vp test run test/probe-faults.test.ts -u
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { fileURLToPath } from "node:url";
import { type FetchError, TransportError, UnexpectedStatus } from "../src/fetch-errors.ts";
import { Fetcher, type FetcherShape } from "../src/fetcher.ts";
import { Nondeterminism, type NondeterminismShape } from "../src/nondeterminism.ts";
import { scan, type ScanResult } from "../src/scanner.ts";
import { makeStubFetcher, page, textResult } from "./support/stub-fetcher.ts";

const encodePretty = Schema.encodeUnknownResult(
  Schema.fromJsonString(Schema.Unknown, { space: 2 }),
);

const prettyJson = (value: unknown): string =>
  `${Result.getOrElse(encodePretty(value), () => "")}\n`;

const snapshotPath = (name: string): string =>
  fileURLToPath(new URL(`./probe-faults/${name}.json`, import.meta.url));

const deterministicNondeterminism: NondeterminismShape = {
  randomToken: (label) => Effect.succeed(`fixed_${Str.replaceAll(label, ".", "_")}`),
  monotonicMillis: () => Effect.succeed(1_000),
};

const origin = "https://fault-matrix.fixture.test";
const homeUrl = `${origin}/`;

const homeHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Fault Matrix Fixture - API and MCP Platform</title>
  <meta name="description" content="Synthetic site advertising API and MCP discovery endpoints for probe fault matrix testing.">
  <link rel="canonical" href="${homeUrl}">
  <link rel="api-catalog" href="${origin}/.well-known/api-catalog">
  <link rel="service-desc" href="${origin}/openapi.json">
  <link rel="describedby" href="${origin}/.well-known/ai-catalog.json">
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": "${origin}/#organization",
        "name": "Fault Matrix Fixture",
        "url": "${origin}"
      },
      {
        "@type": "WebSite",
        "@id": "${origin}/#website",
        "name": "Fault Matrix Fixture",
        "url": "${origin}",
        "publisher": { "@id": "${origin}/#organization" }
      }
    ]
  }
  </script>
</head>
<body>
  <header>
    <nav aria-label="Primary">
      <a href="/docs">API Documentation</a>
      <a href="/pricing">Pricing</a>
      <a href="/about">About</a>
      <a href="/contact">Contact</a>
    </nav>
  </header>
  <main>
    <h1>Fault Matrix Fixture</h1>
    <p>This platform exposes a REST API at /openapi.json and an MCP server at /mcp for automated agents.</p>
    <form action="/search">
      <label for="q">Search documentation</label>
      <input id="q" name="q" type="search" autocomplete="off">
      <button type="submit">Search</button>
    </form>
  </main>
  <footer>
    <a href="/privacy">Privacy</a>
  </footer>
</body>
</html>`;

const homeHeaders: Readonly<Record<string, string>> = {
  "content-type": "text/html; charset=utf-8",
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "content-security-policy": "default-src 'self'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  link: `<${origin}/.well-known/api-catalog>; rel="api-catalog", <${origin}/openapi.json>; rel="service-desc", <${origin}/.well-known/mcp.json>; rel="mcp-server-card"`,
};

type FaultKind = "timeout" | "refused" | "unstable" | "throttled";

const isStubNotFound = (error: FetchError): boolean =>
  error._tag === "@isagentready/scanner/StubFailure" && error.reason === "not_found";

const faultFetcherLayer = (fault: FaultKind): Layer.Layer<Fetcher> => {
  const homePage = page(homeHtml, { final_url: homeUrl, headers: homeHeaders, status: 200 });
  const stub = makeStubFetcher({
    page: {
      [origin]: homePage,
      [homeUrl]: homePage,
    },
  });

  const transportError = (reason: "timeout" | "econnrefused"): FetchError =>
    new TransportError({ reason });

  const httpStatus = (kind: "unstable" | "throttled"): number => (kind === "unstable" ? 503 : 429);

  const fallback = <A>(
    effect: Effect.Effect<A, FetchError>,
    onFault: () => Effect.Effect<A, FetchError>,
  ): Effect.Effect<A, FetchError> => Effect.catchIf(effect, isStubNotFound, () => onFault());

  const failOrStatus = <A>(
    effect: Effect.Effect<A, FetchError>,
    onHttp: (status: number) => Effect.Effect<A, FetchError>,
  ): Effect.Effect<A, FetchError> =>
    fallback(effect, () => {
      switch (fault) {
        case "timeout":
          return Effect.fail(transportError("timeout"));
        case "refused":
          return Effect.fail(transportError("econnrefused"));
        case "unstable":
        case "throttled":
          return onHttp(httpStatus(fault));
        default: {
          const exhaustive: never = fault;
          return exhaustive;
        }
      }
    });

  const base = stub.fetcher;
  const fetcher: FetcherShape = {
    supports: base.supports,
    fetchPage: (url, options) =>
      failOrStatus(base.fetchPage(url, options), (status) =>
        Effect.succeed(page("Error", { status, final_url: url })),
      ),
    fetchPageSameOrigin: (url) =>
      failOrStatus(base.fetchPageSameOrigin(url), (status) =>
        Effect.succeed(page("Error", { status, final_url: url })),
      ),
    fetchPageSameSite: (url, siteUrl) =>
      failOrStatus(base.fetchPageSameSite(url, siteUrl), (status) =>
        Effect.succeed(page("Error", { status, final_url: url })),
      ),
    fetchText: (url, options) =>
      failOrStatus(base.fetchText(url, options), (status) =>
        Effect.succeed(textResult("Error", { status, final_url: url })),
      ),
    fetchTextSameOrigin: (url) =>
      failOrStatus(base.fetchTextSameOrigin(url), (status) =>
        Effect.succeed(textResult("Error", { status, final_url: url })),
      ),
    fetchJson: (url) =>
      failOrStatus(base.fetchJson(url), (status) => Effect.fail(new UnexpectedStatus({ status }))),
    fetchJsonResponse: (url, accept) =>
      failOrStatus(base.fetchJsonResponse(url, accept), (status) =>
        Effect.succeed({ status, final_url: url, headers: {}, body: {} }),
      ),
    fetchMarkdown: (url) =>
      failOrStatus(base.fetchMarkdown(url), (status) =>
        Effect.succeed({ body: "Error", status, content_type: "text/plain", vary: "" }),
      ),
    fetchCorsProbe: (url, options) =>
      failOrStatus(base.fetchCorsProbe(url, options), (status) =>
        Effect.succeed({
          preflight: { status, headers: {}, final_url: url },
          response: null,
        }),
      ),
    postJson: (url, payload, options) =>
      failOrStatus(base.postJson(url, payload, options), (status) =>
        Effect.succeed({ status, final_url: url, headers: {}, body: {} }),
      ),
    fetchHeaders: (url) =>
      failOrStatus(base.fetchHeaders(url), (status) => Effect.succeed({ status, headers: {} })),
    tcpReachable: () => Effect.succeed(fault !== "timeout" && fault !== "refused"),
    totalTimeoutMillis: base.totalTimeoutMillis,
  };

  return Layer.succeed(Fetcher, fetcher);
};

const reasonCodeMap = (result: ScanResult): ReadonlyMap<string, string | null> => {
  const entries: Array<readonly [string, string | null]> = [];
  for (const category of result.categories) {
    for (const checkpoint of category.checkpoints) {
      if (typeof checkpoint.id === "string") {
        const code = checkpoint["reason_code"];
        entries.push([checkpoint.id, typeof code === "string" ? code : null]);
      }
    }
  }
  return new Map(entries);
};

const projectFaultMatrix = (result: ScanResult) => {
  const headline = result.headline;
  const reasons = reasonCodeMap(result);
  return {
    outcome: headline?.outcome ?? null,
    checkpoints: Arr.map(headline?.checkpoints ?? [], (checkpoint) => ({
      id: checkpoint.id,
      status: checkpoint.status,
      reason_code: reasons.get(checkpoint.id) ?? null,
    })),
  };
};

describe("probe fault matrix (2027-01)", () => {
  for (const fault of ["timeout", "refused", "unstable", "throttled"] as const) {
    it.effect(`records checkpoint outcomes under ${fault} probe faults`, () =>
      Effect.gen(function* () {
        const result = yield* scan(origin, {
          methodologyVersion: "2027-01",
          homepageRetryDelayMillis: 0,
        }).pipe(
          Effect.provide(faultFetcherLayer(fault)),
          Effect.provideService(Nondeterminism, deterministicNondeterminism),
        );
        const snapshot = prettyJson(projectFaultMatrix(result));
        yield* Effect.promise(() => expect(snapshot).toMatchFileSnapshot(snapshotPath(fault)));
      }),
    );
  }
});
