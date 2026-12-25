/**
 * Golden full-scan tests for methodology `2027-01`.
 *
 * Each case runs `scan(url, { methodologyVersion: "2027-01" })` through the
 * real `defaultCheckers` against a synthetic `.fixture.test` site with a
 * deterministic `Nondeterminism` source and `TestClock`. To update the
 * committed snapshots after an intentional change:
 *
 *     pnpm --filter @isagentready/scanner exec vp test run test/golden-2027-01.test.ts -u
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { fileURLToPath } from "node:url";
import type { JsonResponse } from "../src/fetcher.ts";
import type { HeadlineScore } from "../src/headline-scoring.ts";
import { Nondeterminism, type NondeterminismShape } from "../src/nondeterminism.ts";
import { scan, type ScanResult } from "../src/scanner.ts";
import { makeStubFetcher, page, textResult } from "./support/stub-fetcher.ts";

const encodePretty = Schema.encodeUnknownResult(
  Schema.fromJsonString(Schema.Unknown, { space: 2 }),
);

const prettyJson = (value: unknown): string =>
  `${Result.getOrElse(encodePretty(value), () => "")}\n`;

const snapshotPath = (name: string): string =>
  fileURLToPath(new URL(`./golden/${name}.json`, import.meta.url));

const deterministicNondeterminism: NondeterminismShape = {
  randomToken: (label) => Effect.succeed(`fixed_${Str.replaceAll(label, ".", "_")}`),
  monotonicMillis: () => Effect.succeed(1_000),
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

interface GoldenSnapshot {
  readonly methodology_version: string;
  readonly outcome: HeadlineScore["outcome"];
  readonly overall_score: number | null;
  readonly letter_grade: string | null;
  readonly surfaces: ReadonlyArray<string>;
  readonly waf_info: ScanResult["waf_info"];
  readonly categories: HeadlineScore["categories"];
  readonly checkpoints: ReadonlyArray<{
    readonly id: string;
    readonly role: string;
    readonly category: string | null;
    readonly status: string;
    readonly measurement: string;
    readonly reason_code: string | null;
    readonly earned: number | null;
    readonly points: number | null;
    readonly applicable: boolean;
  }>;
  readonly bonus: HeadlineScore["bonus"];
  readonly profiles: HeadlineScore["profiles"];
  readonly diagnostics: HeadlineScore["diagnostics"];
  readonly requests: ReadonlyArray<string>;
}

const projectSnapshot = (
  result: ScanResult,
  requests: ReadonlyArray<string>,
): GoldenSnapshot | undefined => {
  const headline = result.headline;
  if (headline === undefined) {
    return undefined;
  }
  const reasons = reasonCodeMap(result);
  return {
    methodology_version: result.methodology_version,
    outcome: headline.outcome,
    overall_score: result.overall_score,
    letter_grade: result.letter_grade,
    surfaces: headline.surfaces,
    waf_info: result.waf_info,
    categories: headline.categories,
    checkpoints: Arr.map(headline.checkpoints, (checkpoint) => ({
      id: checkpoint.id,
      role: checkpoint.role,
      category: checkpoint.category,
      status: checkpoint.status,
      measurement: checkpoint.measurement,
      reason_code: reasons.get(checkpoint.id) ?? null,
      earned: checkpoint.earned,
      points: checkpoint.points,
      applicable: checkpoint.applicable,
    })),
    bonus: headline.bonus,
    profiles: headline.profiles,
    diagnostics: headline.diagnostics,
    requests,
  };
};

// ── Fixture 1: Well-configured site with agent interfaces ────────────────

const readyOrigin = "https://agent-ready.fixture.test";
const readyUrl = `${readyOrigin}/`;

const readyHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Acme Widgets - Programmable Widget Platform</title>
  <meta name="description" content="Acme Widgets provides a programmable widget platform with REST APIs, MCP tools, and clear documentation for automated clients.">
  <link rel="canonical" href="${readyUrl}">
  <link rel="alternate" type="text/markdown" href="${readyOrigin}/index.md">
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": "${readyOrigin}/#organization",
        "name": "Acme Widgets",
        "url": "${readyOrigin}",
        "sameAs": [
          "https://github.com/acme-widgets-fixture",
          "https://www.wikidata.org/wiki/Q42"
        ]
      },
      {
        "@type": "WebSite",
        "@id": "${readyOrigin}/#website",
        "name": "Acme Widgets",
        "url": "${readyOrigin}",
        "publisher": { "@id": "${readyOrigin}/#organization" }
      },
      {
        "@type": "Article",
        "headline": "Programmable Widget Platform Overview",
        "datePublished": "2026-01-10T00:00:00Z",
        "dateModified": "2026-06-01T00:00:00Z",
        "author": {
          "@type": "Person",
          "name": "Ada Lovelace"
        }
      },
      {
        "@type": "FAQPage",
        "mainEntity": [
          {
            "@type": "Question",
            "name": "How do automated clients authenticate?",
            "acceptedAnswer": {
              "@type": "Answer",
              "text": "Read-only catalog endpoints are open and documented in the OpenAPI specification."
            }
          }
        ]
      }
    ]
  }
  </script>
</head>
<body>
  <header>
    <nav aria-label="Primary">
      <a href="/about">About Acme Widgets</a>
      <a href="/docs">API Documentation</a>
      <a href="/pricing">Pricing Plans</a>
      <a href="/contact">Contact Support</a>
    </nav>
  </header>
  <main>
    <article>
      <h1>Programmable Widget Platform</h1>
      <p>Acme Widgets delivers reliable widget inventory, status tracking, and structured data feeds for developers and automated tools. Every endpoint publishes machine-readable contracts so clients can discover capabilities without fragile scraping.</p>
      <section>
        <h2>OpenAPI and MCP Interfaces</h2>
        <p>Our REST API exposes typed JSON responses with explicit rate limit headers and standard error objects. The Model Context Protocol endpoint lets tool-calling clients search and create widget records directly over Streamable HTTP.</p>
        <img src="/architecture.png" alt="Diagram showing REST API and MCP endpoints serving widget data">
      </section>
      <section>
        <h2>Developer Updates</h2>
        <form action="/subscribe" method="post">
          <label for="developer-email">Work email address</label>
          <input id="developer-email" name="email" type="email" autocomplete="email" required>
          <button type="submit">Subscribe to API changelog</button>
        </form>
      </section>
    </article>
  </main>
  <footer>
    <a href="/privacy">Privacy Policy</a>
    <a href="/terms">Terms of Service</a>
  </footer>
</body>
</html>`;

const readyHeaders: Readonly<Record<string, string>> = {
  "content-type": "text/html; charset=utf-8",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "content-security-policy": "default-src 'self'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "strict-origin-when-cross-origin",
  "last-modified": "Mon, 01 Jun 2026 00:00:00 GMT",
  link: Arr.join(
    [
      `<${readyOrigin}/.well-known/api-catalog>; rel="api-catalog"`,
      `<${readyOrigin}/openapi.json>; rel="service-desc"`,
      `<${readyOrigin}/docs>; rel="service-doc"`,
    ],
    ", ",
  ),
};

const readyOpenApi = {
  openapi: "3.1.0",
  info: {
    title: "Acme Widgets API",
    version: "1.0.0",
    description: "Programmable access to widget inventory and orders.",
  },
  servers: [{ url: `${readyOrigin}/api` }],
  paths: {
    "/v1/widgets": {
      get: {
        operationId: "listWidgets",
        summary: "List available widgets",
        description: "Returns the catalog of widgets with stock status.",
        responses: {
          "200": {
            description: "Widget list",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/WidgetList" },
              },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      WidgetList: {
        type: "object",
        properties: {
          widgets: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                name: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
};

const readyMcpCard = {
  serverInfo: { name: "acme-widgets-mcp", version: "1.0.0" },
  name: "Acme Widgets MCP",
  description: "Search and manage Acme Widgets over MCP.",
  transport: { type: "streamable-http", endpoint: `${readyOrigin}/mcp` },
  capabilities: { tools: {} },
};

const readyA2aCard = {
  name: "Acme Widgets Assistant",
  description: "Answers questions about Acme Widgets inventory and APIs.",
  url: `${readyOrigin}/a2a`,
  version: "1.0.0",
  capabilities: { streaming: false },
  skills: [{ id: "widget-lookup", name: "Widget Lookup", description: "Look up widget specs." }],
};

const readyApiCatalog = {
  linkset: [
    {
      anchor: `${readyOrigin}/api`,
      "service-desc": [{ href: `${readyOrigin}/openapi.json`, type: "application/openapi+json" }],
      "service-doc": [{ href: `${readyOrigin}/docs`, type: "text/html" }],
    },
  ],
};

const mcpJsonResponse = (url: string, body: JsonResponse["body"], status = 200): JsonResponse => ({
  final_url: url,
  status,
  headers: { "content-type": "application/json" },
  body,
});

const readyOpenApiText = Result.getOrElse(encodePretty(readyOpenApi), () => "");
const readyApiCatalogText = Result.getOrElse(encodePretty(readyApiCatalog), () => "");
const readyDocsHtml = `<!DOCTYPE html><html lang="en"><head><title>API Docs</title></head><body><main><h1>API Documentation</h1><p>Use GET /api/v1/widgets to list widgets. Responses return JSON with rate limit headers.</p></main></body></html>`;
const readyPricingHtml = `<!DOCTYPE html><html lang="en"><head><title>Pricing</title></head><body><main><h1>Pricing</h1><p>Free tier: $0/month. Pro tier: $49/month for unlimited API calls.</p></main></body></html>`;

const readyStub = () =>
  makeStubFetcher({
    page: {
      [readyOrigin]: page(readyHtml, { final_url: readyUrl, headers: readyHeaders }),
      [readyUrl]: page(readyHtml, { final_url: readyUrl, headers: readyHeaders }),
      [`${readyOrigin}/docs`]: page(readyDocsHtml, {
        final_url: `${readyOrigin}/docs`,
        headers: { "content-type": "text/html" },
      }),
      [`${readyOrigin}/pricing`]: page(readyPricingHtml, {
        final_url: `${readyOrigin}/pricing`,
        headers: { "content-type": "text/html" },
      }),
      [`${readyOrigin}/about`]: page(
        `<!DOCTYPE html><html lang="en"><head><title>About</title></head><body><main><h1>About Acme Widgets</h1><p>Acme Widgets builds developer tools and programmable widget APIs.</p></main></body></html>`,
        { final_url: `${readyOrigin}/about`, headers: { "content-type": "text/html" } },
      ),
      [`${readyOrigin}/privacy`]: page(
        `<!DOCTYPE html><html lang="en"><head><title>Privacy Policy</title></head><body><main><h1>Privacy Policy</h1><p>We respect your privacy and collect minimal operational telemetry.</p></main></body></html>`,
        { final_url: `${readyOrigin}/privacy`, headers: { "content-type": "text/html" } },
      ),
      [`${readyOrigin}/contact`]: page(
        `<!DOCTYPE html><html lang="en"><head><title>Contact</title></head><body><main><h1>Contact Support</h1><p>Reach the support team via our documentation portal.</p></main></body></html>`,
        { final_url: `${readyOrigin}/contact`, headers: { "content-type": "text/html" } },
      ),
      [`${readyOrigin}/isagentready-missing-fixed_discovery_soft_404_missing_path`]: page(
        "<html><body><h1>Not Found</h1></body></html>",
        {
          status: 404,
          final_url: `${readyOrigin}/isagentready-missing-fixed_discovery_soft_404_missing_path`,
        },
      ),
      [`${readyOrigin}/.well-known/isagentready-missing-fixed_discovery_authenticity_missing_path`]:
        page("<html><body><h1>Not Found</h1></body></html>", {
          status: 404,
          final_url: `${readyOrigin}/.well-known/isagentready-missing-fixed_discovery_authenticity_missing_path`,
        }),
      [`${readyOrigin}/api/v1/widgets`]: page('{"widgets":[{"id":"w-1","name":"Gear"}]}', {
        status: 200,
        final_url: `${readyOrigin}/api/v1/widgets`,
        headers: {
          "content-type": "application/json",
          "x-ratelimit-limit": "100",
          "x-ratelimit-remaining": "99",
          "access-control-allow-origin": "*",
        },
      }),
      [`${readyOrigin}/api/isagentready-missing-fixed_api_hygiene_missing_path`]: page(
        '{"type":"about:blank","title":"Not Found","status":404,"detail":"Resource not found"}',
        {
          status: 404,
          final_url: `${readyOrigin}/api/isagentready-missing-fixed_api_hygiene_missing_path`,
          headers: { "content-type": "application/problem+json" },
        },
      ),
    },
    text: {
      [`${readyOrigin}/robots.txt`]: textResult(
        `User-agent: *\nAllow: /\nSitemap: ${readyOrigin}/sitemap.xml\n`,
        { final_url: `${readyOrigin}/robots.txt` },
      ),
      [`${readyOrigin}/sitemap.xml`]: textResult(
        `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${readyUrl}</loc><lastmod>2026-06-01</lastmod></url><url><loc>${readyOrigin}/docs</loc><lastmod>2026-06-01</lastmod></url></urlset>`,
        {
          final_url: `${readyOrigin}/sitemap.xml`,
          content_type: "application/xml",
          headers: { "content-type": "application/xml" },
        },
      ),
      [`${readyOrigin}/llms.txt`]: textResult(
        `# Acme Widgets\n\n> Programmable widget platform with OpenAPI and MCP interfaces.\n\n## Documentation\n\n- [API Documentation](${readyOrigin}/docs): REST API reference\n- [Pricing](${readyOrigin}/pricing): Plans and limits\n`,
        {
          final_url: `${readyOrigin}/llms.txt`,
          content_type: "text/markdown",
          headers: { "content-type": "text/markdown" },
        },
      ),
      [`${readyOrigin}/openapi.json`]: textResult(readyOpenApiText, {
        final_url: `${readyOrigin}/openapi.json`,
        content_type: "application/json",
        headers: { "content-type": "application/json" },
      }),
      [`${readyOrigin}/.well-known/api-catalog`]: textResult(readyApiCatalogText, {
        final_url: `${readyOrigin}/.well-known/api-catalog`,
        content_type: "application/linkset+json",
        headers: { "content-type": "application/linkset+json" },
      }),
      [`${readyOrigin}/docs`]: textResult(readyDocsHtml, {
        final_url: `${readyOrigin}/docs`,
        content_type: "text/html",
        headers: { "content-type": "text/html" },
      }),
      [`${readyOrigin}/pricing`]: textResult(readyPricingHtml, {
        final_url: `${readyOrigin}/pricing`,
        content_type: "text/html",
        headers: { "content-type": "text/html" },
      }),
    },
    markdown: {
      [readyUrl]: {
        status: 200,
        content_type: "text/markdown; charset=utf-8",
        vary: "Accept",
        body: "# Programmable Widget Platform\n\nAcme Widgets provides REST API and MCP endpoints for widget inventory.\n",
      },
    },
    json: {
      [`${readyOrigin}/openapi.json`]: readyOpenApi,
      [`${readyOrigin}/.well-known/mcp.json`]: readyMcpCard,
      [`${readyOrigin}/.well-known/agent-card.json`]: readyA2aCard,
      [`${readyOrigin}/.well-known/api-catalog`]: readyApiCatalog,
    },
    jsonResponse: {
      [`${readyOrigin}/.well-known/mcp/server-card.json`]: {
        final_url: `${readyOrigin}/.well-known/mcp/server-card.json`,
        status: 200,
        headers: { "content-type": "application/mcp-server-card+json" },
        body: readyMcpCard,
      },
      [`${readyOrigin}/.well-known/api-catalog`]: {
        final_url: `${readyOrigin}/.well-known/api-catalog`,
        status: 200,
        headers: { "content-type": "application/linkset+json" },
        body: readyApiCatalog,
      },
    },
    corsProbe: {
      [`${readyOrigin}/api/v1/widgets`]: {
        preflight: {
          final_url: `${readyOrigin}/api/v1/widgets`,
          status: 204,
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "GET, OPTIONS",
            "access-control-allow-headers": "content-type",
          },
        },
        response: {
          final_url: `${readyOrigin}/api/v1/widgets`,
          status: 200,
          headers: {
            "access-control-allow-origin": "*",
            "content-type": "application/json",
          },
        },
      },
    },
    post: {
      [`${readyOrigin}/mcp`]: (payload) => {
        const method = payload["method"];
        const id = payload["id"] ?? 1;
        if (method === "server/discover") {
          return mcpJsonResponse(`${readyOrigin}/mcp`, {
            jsonrpc: "2.0",
            id,
            result: {
              supportedVersions: ["2026-07-28"],
              serverInfo: { name: "acme-widgets-mcp", version: "1.0.0" },
              capabilities: { tools: {} },
              ttlMs: 0,
              cacheScope: "private",
              resultType: "complete",
            },
          });
        }
        if (method === "initialize") {
          return mcpJsonResponse(`${readyOrigin}/mcp`, {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: "2025-06-18",
              serverInfo: { name: "acme-widgets-mcp", version: "1.0.0" },
              capabilities: { tools: {} },
            },
          });
        }
        if (method === "notifications/initialized") {
          return mcpJsonResponse(`${readyOrigin}/mcp`, null, 202);
        }
        if (method === "tools/list") {
          return mcpJsonResponse(`${readyOrigin}/mcp`, {
            jsonrpc: "2.0",
            id,
            result: {
              resultType: "complete",
              ttlMs: 0,
              cacheScope: "private",
              tools: [
                {
                  name: "create_widget",
                  description: "Create a widget record in inventory",
                  inputSchema: {
                    type: "object",
                    properties: { name: { type: "string" } },
                    required: ["name"],
                  },
                },
              ],
            },
          });
        }
        return mcpJsonResponse(
          `${readyOrigin}/mcp`,
          {
            jsonrpc: "2.0",
            id,
            error: { code: -32_601, message: "Method not found" },
          },
          404,
        );
      },
    },
  });

// ── Fixture 2: Minimal / degraded site ───────────────────────────────────

const minimalOrigin = "https://minimal.fixture.test";
const minimalUrl = `${minimalOrigin}/`;
const minimalHtml =
  '<html><body><div>Welcome to Minimal Fixture.</div><a href="/info">click here</a><img src="/banner.png"></body></html>';

const minimalStub = () =>
  makeStubFetcher({
    page: {
      [minimalOrigin]: page(minimalHtml, {
        final_url: minimalUrl,
        headers: { "content-type": "text/html" },
      }),
      [minimalUrl]: page(minimalHtml, {
        final_url: minimalUrl,
        headers: { "content-type": "text/html" },
      }),
      // Soft 404: missing paths return 200 with the homepage HTML.
      [`${minimalOrigin}/isagentready-missing-fixed_discovery_soft_404_missing_path`]: page(
        minimalHtml,
        {
          status: 200,
          final_url: `${minimalOrigin}/isagentready-missing-fixed_discovery_soft_404_missing_path`,
          headers: { "content-type": "text/html" },
        },
      ),
      [`${minimalOrigin}/isagentready-missing-fixed_discovery_authenticity_missing_path`]: page(
        minimalHtml,
        {
          status: 200,
          final_url: `${minimalOrigin}/isagentready-missing-fixed_discovery_authenticity_missing_path`,
          headers: { "content-type": "text/html" },
        },
      ),
    },
  });

// ── Fixture 3: Blocked / bot-gated site ──────────────────────────────────

const blockedOrigin = "https://blocked.fixture.test";
const blockedUrl = `${blockedOrigin}/`;
const blockedHtml =
  '<html><head><title>Just a moment...</title></head><body><div id="cf-chl-bypass">Verify you are human</div></body></html>';

const blockedStub = () =>
  makeStubFetcher({
    page: {
      [blockedOrigin]: page(blockedHtml, {
        status: 403,
        final_url: blockedUrl,
        headers: {
          "content-type": "text/html; charset=utf-8",
          server: "cloudflare",
          "cf-mitigated": "challenge",
        },
      }),
    },
    text: {
      [`${blockedOrigin}/robots.txt`]: textResult("User-agent: *\nDisallow: /\n", {
        final_url: `${blockedOrigin}/robots.txt`,
      }),
    },
  });

// ── Runner ───────────────────────────────────────────────────────────────

const runGoldenScan = (url: string, buildStub: () => ReturnType<typeof makeStubFetcher>) =>
  Effect.gen(function* () {
    const stub = buildStub();
    const result = yield* scan(url, {
      methodologyVersion: "2027-01",
      homepageRetryDelayMillis: 0,
    }).pipe(
      Effect.provide(stub.layer),
      Effect.provideService(Nondeterminism, deterministicNondeterminism),
    );
    const snapshot = projectSnapshot(result, stub.sortedRequests());
    return { result, snapshot, json: prettyJson(snapshot) };
  });

describe("methodology 2027-01 golden full-scan snapshots", () => {
  it.effect("pins a well-configured site with agent interfaces", () =>
    Effect.gen(function* () {
      const { snapshot, json } = yield* runGoldenScan(readyOrigin, readyStub);
      expect(snapshot).toBeDefined();
      expect(snapshot?.methodology_version).toBe("2027-01");
      expect(snapshot?.outcome).toEqual({ status: "scored", reason: null });
      expect(snapshot?.overall_score).toBeGreaterThanOrEqual(90);
      expect(snapshot?.letter_grade).toBe("A");
      expect(snapshot?.surfaces).toContain("api");
      expect(snapshot?.surfaces).toContain("mcp");
      expect(snapshot?.diagnostics).toEqual([]);
      yield* Effect.promise(() => expect(json).toMatchFileSnapshot(snapshotPath("agent-ready")));
    }),
  );

  it.effect("pins a minimal degraded site without agent interfaces", () =>
    Effect.gen(function* () {
      const { snapshot, json } = yield* runGoldenScan(minimalOrigin, minimalStub);
      expect(snapshot).toBeDefined();
      expect(snapshot?.methodology_version).toBe("2027-01");
      expect(snapshot?.outcome).toEqual({ status: "scored", reason: null });
      expect(snapshot?.overall_score).toBeLessThan(60);
      expect(snapshot?.surfaces).toEqual(["website"]);
      expect(snapshot?.diagnostics).toEqual([]);
      yield* Effect.promise(() => expect(json).toMatchFileSnapshot(snapshotPath("minimal")));
    }),
  );

  it.effect("pins a blocked bot-gated site that fails the access gate", () =>
    Effect.gen(function* () {
      const { snapshot, json } = yield* runGoldenScan(blockedOrigin, blockedStub);
      expect(snapshot).toBeDefined();
      expect(snapshot?.methodology_version).toBe("2027-01");
      expect(snapshot?.outcome).toEqual({ status: "not_measurable", reason: "access_challenge" });
      expect(snapshot?.overall_score).toBeNull();
      expect(snapshot?.letter_grade).toBeNull();
      expect(snapshot?.waf_info.detected).toBe(true);
      expect(snapshot?.diagnostics).toEqual([]);
      yield* Effect.promise(() => expect(json).toMatchFileSnapshot(snapshotPath("blocked")));
    }),
  );

  it.effect("produces byte-identical snapshots across repeated runs", () =>
    Effect.gen(function* () {
      for (const [url, buildStub] of [
        [readyOrigin, readyStub],
        [minimalOrigin, minimalStub],
        [blockedOrigin, blockedStub],
      ] as const) {
        const first = yield* runGoldenScan(url, buildStub);
        const second = yield* runGoldenScan(url, buildStub);
        expect(second.json).toBe(first.json);
      }
    }),
  );
});
