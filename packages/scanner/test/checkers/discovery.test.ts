import { describe, expect, it } from "@effect/vitest";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { TransportError } from "../../src/fetch-errors.ts";
import {
  type Mock,
  checkpoint,
  fullPassResponses,
  notFound,
  resolvedDetails,
  robots,
  robotsOnly,
  runCheck,
  sitemapBody,
  text,
} from "./discovery-support.ts";

const timeout = new TransportError({ reason: "timeout" });

describe("check/4 overall", () => {
  it.effect("records one deterministic missing-path authenticity probe", () =>
    Effect.gen(function* () {
      const missing = "https://example.com/.well-known/isagentready-missing-fixed";
      const result = yield* runCheck(
        "https://example.com",
        "home",
        {},
        {
          ...fullPassResponses(),
          [missing]: { status: 404, body: "missing", content_type: "text/plain" },
        },
        { token: "fixed" },
      );
      const bindings = checkpoint(result, "1.8").details_bindings;
      expect(bindings?.["missing_path_status"]).toBe("404");
      expect(bindings?.["missing_path_result"]).toBe("genuine_missing_response");
    }),
  );

  it.effect("returns correct structure", () =>
    Effect.gen(function* () {
      const result = yield* runCheck("https://example.com", "", {}, fullPassResponses());
      expect(result.category).toBe("discovery");
      expect(Number.isInteger(result.score)).toBe(true);
      expect(result.max_score).toBe(140);
      expect(result.checkpoints).toHaveLength(15);
    }),
  );

  it.effect("conditional checkpoints stay outside the maximum when not applicable", () =>
    Effect.gen(function* () {
      const result = yield* runCheck("https://example.com", "", {}, fullPassResponses());
      expect(Arr.reduce(result.checkpoints, 0, (sum, item) => sum + item.max_score)).toBe(140);
    }),
  );

  it.effect("perfect score with all checks passing including 1.9, 1.10 and 1.11", () =>
    Effect.gen(function* () {
      const html = `<html>
<head>
  <meta name="robots" content="index, follow">
  <meta property="og:type" content="article">
  <meta property="article:modified_time" content="2026-02-28T14:30:00Z">
</head>
<body>Hello</body>
</html>
`;
      const robotsBody = `User-agent: *
Allow: /

Content-Usage: train-ai=n, search=y

Sitemap: https://example.com/sitemap.xml
`;
      const responses = {
        ...fullPassResponses(),
        "https://example.com/robots.txt": robots(robotsBody),
        "https://example.com/.well-known/api-catalog": text(
          '{"linkset":[{"anchor":"https://example.com"}]}',
          "application/linkset+json",
        ),
        "https://example.com/openapi.json": text(
          '{"openapi":"3.1.0","paths":{"/items":{"get":{}}}}',
          "application/json",
        ),
      };
      const headers = {
        "Last-Modified": "Thu, 28 Feb 2026 14:30:00 GMT",
        link: '</.well-known/api-catalog>; rel="api-catalog", </openapi.json>; rel="service-desc", </sitemap.xml>; rel="sitemap"',
      };
      const result = yield* runCheck("https://example.com", html, headers, responses, {
        surfaces: ["api"],
      });
      expect(result.score).toBe(150);
    }),
  );

  const authMd = text(
    "# Authentication\n\nUse OAuth authorization code with PKCE. Tokens are scoped per task and expire after one hour.",
    "text/markdown",
  );
  const pricingMd = text(
    "# Pricing\n\nPublic reads are free. Paid actions require user confirmation, billing account access, and explicit plan limits.",
    "text/markdown",
  );
  const loginAndPricing = `<html><body>
  <a href="/login">Login</a>
  <a href="/pricing">Pricing</a>
</body></html>
`;

  it.effect("agent content contracts pass when app signals have auth.md and pricing.md", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        loginAndPricing,
        {},
        {
          ...fullPassResponses(),
          "https://example.com/auth.md": authMd,
          "https://example.com/pricing.md": pricingMd,
        },
      );
      expect(checkpoint(result, "1.12")).toMatchObject({
        status: "pass",
        score: 10,
        max_score: 10,
      });
    }),
  );

  it.effect("agent content contracts partially pass when only one required contract exists", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        loginAndPricing,
        {},
        {
          ...fullPassResponses(),
          "https://example.com/auth.md": authMd,
        },
      );
      const item = checkpoint(result, "1.12");
      expect(item).toMatchObject({ status: "partial", score: 5, max_score: 10 });
      expect(item.details_bindings?.["missing"]).toBe("pricing.md");
    }),
  );

  it.effect("agent content contracts fail when required contracts are missing", () =>
    Effect.gen(function* () {
      const html = '<html><body>\n  <a href="/login">Login</a>\n</body></html>\n';
      const result = yield* runCheck("https://example.com", html, {}, fullPassResponses());
      const item = checkpoint(result, "1.12");
      expect(item).toMatchObject({ status: "fail", score: 0, max_score: 10 });
      expect(item.details_bindings?.["missing"]).toBe("auth.md");
    }),
  );

  it.effect("agent content contracts skip when no app signals are present", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        "<html><body>Article</body></html>",
        {},
        fullPassResponses(),
      );
      expect(checkpoint(result, "1.12")).toMatchObject({ status: "skip", max_score: 0 });
    }),
  );

  it.effect("agent content contracts do not treat JavaScript dollar syntax as pricing", () =>
    Effect.gen(function* () {
      const html = `<html><body>
  <article>Technical article</article>
  <script>const total = $store.value;</script>
</body></html>
`;
      const result = yield* runCheck("https://example.com", html, {}, fullPassResponses());
      expect(checkpoint(result, "1.12")).toMatchObject({ status: "skip", max_score: 0 });
    }),
  );

  it.effect("agent content contracts do not treat developer docs as auth signals", () =>
    Effect.gen(function* () {
      const html = `<html><body>
  <h1>Developer Guide</h1>
  <p>Read the API docs to integrate public endpoints.</p>
  <p>This underdeveloped example has no account flow.</p>
</body></html>
`;
      const result = yield* runCheck("https://example.com", html, {}, fullPassResponses());
      expect(checkpoint(result, "1.12")).toMatchObject({ status: "skip", max_score: 0 });
    }),
  );

  it.effect("zero score when everything fails", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        "<html><head></head><body></body></html>",
        { "X-Robots-Tag": "noindex" },
        robotsOnly(timeout),
        { pageStatus: 403 },
      );
      expect(result.score).toBe(8);
    }),
  );

  it.effect("each checkpoint has required fields", () =>
    Effect.gen(function* () {
      const result = yield* runCheck("https://example.com", "", {}, fullPassResponses());
      for (const item of result.checkpoints) {
        expect(typeof item.id).toBe("string");
        expect(typeof item.name).toBe("string");
        expect(["pass", "partial", "fail", "skip"]).toContain(item.status);
        expect(Number.isInteger(item.score)).toBe(true);
        expect(Number.isInteger(item.max_score)).toBe(true);
        expect(item.score).toBeGreaterThanOrEqual(0);
        expect(item.score).toBeLessThanOrEqual(item.max_score);
        expect(typeof item.details).toBe("string");
        expect(item.recommendation === null || typeof item.recommendation === "string").toBe(true);
      }
    }),
  );

  it.effect("all checkpoint IDs are unique (regression: timeout sentinel collision)", () =>
    Effect.gen(function* () {
      const result = yield* runCheck("https://example.com", "", {}, fullPassResponses());
      const ids = Arr.map(result.checkpoints, (item) => item.id);
      expect(new Set(ids).size).toBe(ids.length);
    }),
  );
});

describe("probe isolation", () => {
  it.effect("a crash in one probe becomes its own timeout checkpoint and keeps the others", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        "",
        {},
        {
          ...fullPassResponses(),
          "https://example.com/llms.txt": "raise",
        },
      );
      const ids = Arr.map(result.checkpoints, (item) => item.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(checkpoint(result, "1.4")).toMatchObject({
        name: "Endpoint check timed out",
        max_score: 15,
      });
      expect(checkpoint(result, "1.3").name).not.toBe("Endpoint check timed out");
      expect(checkpoint(result, "1.7").name).not.toBe("Endpoint check timed out");
    }),
  );
});

describe("checkpoint 1.13 - soft-404 hygiene", () => {
  const rootMissing = "https://example.com/isagentready-missing-fixed";

  it.effect("passes when a root-level unknown path returns 404", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        "home",
        {},
        {
          ...fullPassResponses(),
          [rootMissing]: { status: 404, body: "gone", content_type: "text/plain" },
        },
        { token: "fixed" },
      );
      const item = checkpoint(result, "1.13");
      expect(item).toMatchObject({ status: "pass", score: 10 });
      expect(item.details_bindings?.["url"]).toBe(rootMissing);
    }),
  );

  it.effect("fails when a root-level unknown path serves the home page (soft 404)", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        "home",
        {},
        {
          ...fullPassResponses(),
          [rootMissing]: {
            status: 200,
            body: "home",
            final_url: "https://example.com/en",
            content_type: "text/html",
          },
        },
        { token: "fixed" },
      );
      const item = checkpoint(result, "1.13");
      expect(item).toMatchObject({ status: "fail", score: 0 });
      expect(resolvedDetails(item)).toContain("home page");
    }),
  );

  it.effect("skips when the probe cannot run", () =>
    Effect.gen(function* () {
      const result = yield* runCheck("https://example.com", "", {}, fullPassResponses());
      expect(checkpoint(result, "1.13")).toMatchObject({ status: "skip", max_score: 0 });
    }),
  );
});

describe("checkpoint 1.11 - AGENTS.md agent guide", () => {
  it.effect("passes when a valid AGENTS.md is served", () =>
    Effect.gen(function* () {
      const result = yield* runCheck("https://example.com", "", {}, fullPassResponses());
      expect(checkpoint(result, "1.11")).toMatchObject({
        status: "pass",
        score: 10,
        max_score: 10,
      });
    }),
  );

  it.effect("fails when AGENTS.md is absent", () =>
    Effect.gen(function* () {
      const { "https://example.com/AGENTS.md": _removed, ...responses } = fullPassResponses();
      const item = checkpoint(yield* runCheck("https://example.com", "", {}, responses), "1.11");
      expect(item).toMatchObject({ status: "fail", score: 0 });
      expect(item.recommendation).toContain("AGENTS.md");
      expect(typeof item.code_example).toBe("string");
    }),
  );

  it.effect("fails when AGENTS.md is an HTML soft-404 (no markdown heading)", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        "",
        {},
        {
          ...fullPassResponses(),
          "https://example.com/AGENTS.md": text(
            "<!doctype html><html><body>Not found</body></html>",
            "text/html",
          ),
        },
      );
      expect(checkpoint(result, "1.11").status).toBe("fail");
    }),
  );
});

describe("checkpoint 1.1 - robots.txt present", () => {
  it.effect("pass when robots.txt returns 200 with text/plain", () =>
    Effect.gen(function* () {
      const result = yield* runCheck("https://example.com", "", {}, robotsOnly(robots()));
      expect(checkpoint(result, "1.1")).toMatchObject({
        status: "pass",
        score: 15,
        recommendation: null,
      });
    }),
  );

  it.effect("skip when robots.txt returns 404", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        "",
        {},
        robotsOnly(text("Not Found", "text/html", 404)),
      );
      const item = checkpoint(result, "1.1");
      expect(item).toMatchObject({ status: "skip", score: 0, max_score: 0 });
      expect(resolvedDetails(item)).toContain("404");
    }),
  );

  it.effect("fail when robots.txt returns HTML content type", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        "",
        {},
        robotsOnly(text("User-agent: *\nAllow: /", "text/html")),
      );
      const item = checkpoint(result, "1.1");
      expect(item).toMatchObject({ status: "fail", score: 0 });
      expect(item.details).toContain("non-text/plain");
    }),
  );

  it.effect("fail when robots.txt is an HTML error page", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        "",
        {},
        robotsOnly(text("<!DOCTYPE html><html><body>404 Not Found</body></html>")),
      );
      const item = checkpoint(result, "1.1");
      expect(item).toMatchObject({ status: "fail", score: 0 });
      expect(item.details).toContain("HTML error page");
    }),
  );

  it.effect("partial when fetching robots.txt is inconclusive", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* runCheck("https://example.com", "", {}, robotsOnly(timeout)),
        "1.1",
      );
      expect(item.status).toBe("partial");
      expect(item.score).toBeGreaterThan(0);
      expect(item.details).toContain("inconclusive");
      expect(item.details_bindings?.["reason"]).toBe("%Req.TransportError{reason: :timeout}");
    }),
  );

  it.effect("pass with charset in content-type", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        "",
        {},
        robotsOnly(text("User-agent: *\nAllow: /", "text/plain; charset=utf-8")),
      );
      expect(checkpoint(result, "1.1")).toMatchObject({ status: "pass", score: 15 });
    }),
  );
});

const crawlers = (body: string): Effect.Effect<ReturnType<typeof checkpoint>> =>
  Effect.map(runCheck("https://example.com", "", {}, robotsOnly(robots(body))), (result) =>
    checkpoint(result, "1.2"),
  );

const everyAgent = (directive: string): string =>
  Arr.join(
    Arr.map(
      [
        "OAI-SearchBot",
        "Claude-User",
        "ChatGPT-User",
        "Claude-SearchBot",
        "Amazonbot",
        "Claude-User",
        "PerplexityBot",
        "ChatGPT-User",
        "PerplexityBot",
        "Applebot-Extended",
        "meta-externalagent",
        "Claude-SearchBot",
        "OAI-SearchBot",
      ],
      (agent) => `User-agent: ${agent}\n${directive}\n`,
    ),
    "\n",
  );

describe("checkpoint 1.2 - AI crawler directives", () => {
  it.effect("full score when all AI crawlers are explicitly allowed", () =>
    Effect.gen(function* () {
      expect(yield* crawlers(everyAgent("Allow: /"))).toMatchObject({ status: "pass", score: 20 });
    }),
  );

  it.effect("zero score when all AI crawlers are disallowed", () =>
    Effect.gen(function* () {
      expect(yield* crawlers(everyAgent("Disallow: /"))).toMatchObject({
        status: "fail",
        score: 0,
      });
    }),
  );

  it.effect("full score when wildcard Allow: / permits all crawlers", () =>
    Effect.gen(function* () {
      const item = yield* crawlers("User-agent: *\nAllow: /\n");
      expect(item).toMatchObject({ status: "pass", score: 20 });
      expect(item.details).toContain("effective access");
    }),
  );

  it.effect("partial score when no AI crawlers mentioned and no wildcard Allow", () =>
    Effect.gen(function* () {
      const item = yield* crawlers(
        "User-agent: *\nDisallow: /private/\n\nUser-agent: Googlebot\nAllow: /\n",
      );
      expect(item).toMatchObject({ status: "partial", score: 13 });
      expect(item.details).toContain("targeted path restrictions");
    }),
  );

  it.effect("full score when some AI crawlers explicitly allowed, rest not mentioned", () =>
    Effect.gen(function* () {
      const item = yield* crawlers(
        "User-agent: OAI-SearchBot\nAllow: /\n\nUser-agent: Claude-SearchBot\nAllow: /\n",
      );
      expect(item).toMatchObject({ status: "pass", score: 20 });
    }),
  );

  it.effect("mixed: some allowed, some disallowed fails search access", () =>
    Effect.gen(function* () {
      const item = yield* crawlers(
        "User-agent: OAI-SearchBot\nAllow: /\n\nUser-agent: ChatGPT-User\nDisallow: /\n\nUser-agent: PerplexityBot\nDisallow: /\n",
      );
      expect(item).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "ai_crawlers_some_disallowed",
      });
      expect(item.details).toContain("Mixed");
    }),
  );

  it.effect("skip when no robots.txt available", () =>
    Effect.gen(function* () {
      const result = yield* runCheck("https://example.com", "", {}, robotsOnly(timeout));
      expect(checkpoint(result, "1.2")).toMatchObject({ status: "skip", score: 0 });
    }),
  );

  it.effect("wildcard disallow with one allowed agent fails search access", () =>
    Effect.gen(function* () {
      const item = yield* crawlers(
        "User-agent: *\nDisallow: /\n\nUser-agent: OAI-SearchBot\nAllow: /\n",
      );
      expect(item).toMatchObject({ status: "fail", score: 0 });
      expect(item.details).toContain("Mixed");
    }),
  );

  it.effect("Disallow with empty value is treated as allow", () =>
    Effect.gen(function* () {
      const item = yield* crawlers(
        "User-agent: OAI-SearchBot\nDisallow:\n\nUser-agent: Claude-SearchBot\nDisallow:\n",
      );
      expect(item).toMatchObject({ status: "pass", score: 20 });
    }),
  );

  it.effect("partial score when AI crawlers have specific path restrictions", () =>
    Effect.gen(function* () {
      const item = yield* crawlers(
        "User-agent: OAI-SearchBot\nDisallow: /search\nDisallow: /private\n\nUser-agent: ChatGPT-User\nDisallow: /search\n\nUser-agent: Claude-SearchBot\nDisallow: /admin\n",
      );
      expect(item).toMatchObject({ status: "partial", score: 13 });
      const details = resolvedDetails(item);
      expect(details).toContain("targeted path restrictions");
      expect(details).toContain("OAI-SearchBot");
      expect(details).toContain("ChatGPT-User");
      expect(details).toContain("Claude-SearchBot");
    }),
  );

  it.effect("fails when some AI crawlers fully blocked and some partially restricted", () =>
    Effect.gen(function* () {
      const item = yield* crawlers(
        "User-agent: OAI-SearchBot\nDisallow: /search\n\nUser-agent: ChatGPT-User\nDisallow: /\n\nUser-agent: Claude-User\nDisallow: /\n",
      );
      expect(item).toMatchObject({ status: "fail", score: 0 });
      const details = resolvedDetails(item);
      expect(details).toContain("Mixed");
      expect(details).toContain("Partially restricted");
      expect(details).toContain("OAI-SearchBot");
    }),
  );
});

describe("checkpoint 1.2 - duplicate user-agent blocks", () => {
  it.effect("merges rules from duplicate user-agent blocks", () =>
    Effect.gen(function* () {
      const item = yield* crawlers(
        "User-agent: OAI-SearchBot\nDisallow: /private\n\nUser-agent: *\nAllow: /\n\nUser-agent: OAI-SearchBot\nAllow: /public\n",
      );
      expect(resolvedDetails(item)).toContain("OAI-SearchBot");
    }),
  );

  it.effect("handles CRLF line endings in robots.txt", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com",
        "",
        {},
        robotsOnly(
          robots("User-agent: *\r\nAllow: /\r\n\r\nUser-agent: OAI-SearchBot\r\nAllow: /\r\n"),
        ),
      );
      expect(checkpoint(result, "1.1")).toMatchObject({ status: "pass", score: 15 });
    }),
  );
});

const sitemapCheck = (
  responses: Readonly<Record<string, Mock>>,
  finalUrl?: string,
): Effect.Effect<ReturnType<typeof checkpoint>> =>
  Effect.map(
    runCheck("https://example.com", "", {}, responses, finalUrl === undefined ? {} : { finalUrl }),
    (result) => checkpoint(result, "1.3"),
  );

describe("checkpoint 1.3 - XML Sitemap", () => {
  it.effect("uses the fetched homepage origin for a robots-declared sitemap", () =>
    Effect.gen(function* () {
      const sitemap =
        '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://www.example.com/en</loc></url></urlset>';
      const item = yield* sitemapCheck(
        {
          "https://example.com/robots.txt": robots(
            "User-agent: *\nAllow: /\nSitemap: https://www.example.com/sitemap.xml",
          ),
          "https://example.com/sitemap.xml": text(sitemap, "application/xml"),
          "https://www.example.com/sitemap.xml": text(sitemap, "application/xml"),
          "https://www.example.com/en": text("home", "text/html"),
        },
        "https://www.example.com/en",
      );
      expect(item.status).toBe("pass");
      expect(item.details_bindings).toMatchObject({
        url: "https://www.example.com/sitemap.xml",
        sampled_urls: "1",
      });
    }),
  );

  it.effect("reads robots from the fetched homepage origin for a custom sitemap", () =>
    Effect.gen(function* () {
      const sitemap =
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://www.example.com/en</loc></url></urlset>';
      const item = yield* sitemapCheck(
        {
          "https://example.com/robots.txt": robots(),
          "https://www.example.com/robots.txt": robots(
            "User-agent: *\nSitemap: https://www.example.com/custom.xml",
          ),
          "https://www.example.com/custom.xml": text(sitemap, "application/xml"),
          "https://www.example.com/en": { status: 200, body: "home" },
        },
        "https://www.example.com/en",
      );
      expect(item.status).toBe("pass");
      expect(item.details_bindings?.["url"]).toBe("https://www.example.com/custom.xml");
    }),
  );

  it.effect("does not pass a sitemap whose sampled URL is missing", () =>
    Effect.gen(function* () {
      const sitemap =
        '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/missing</loc><lastmod>2026-08-24</lastmod></url></urlset>';
      const item = yield* sitemapCheck({
        ...robotsOnly(notFound),
        "https://example.com/sitemap.xml": text(sitemap, "application/xml"),
        "https://example.com/missing": text("missing", "text/html", 404),
      });
      expect(item.status).toBe("partial");
      expect(resolvedDetails(item)).toContain("unreachable_url");
    }),
  );

  it.effect("pass when sitemap found via robots.txt Sitemap directive", () =>
    Effect.gen(function* () {
      const item = yield* sitemapCheck({
        ...robotsOnly(
          robots("User-agent: *\nAllow: /\n\nSitemap: https://example.com/my-sitemap.xml\n"),
        ),
        "https://example.com/my-sitemap.xml": text(sitemapBody, "application/xml"),
      });
      expect(item).toMatchObject({ status: "pass", score: 15 });
      expect(resolvedDetails(item)).toContain("my-sitemap.xml");
    }),
  );

  it.effect("partial when sitemap found at fallback /sitemap.xml", () =>
    Effect.gen(function* () {
      const item = yield* sitemapCheck({
        ...robotsOnly(robots()),
        "https://example.com/sitemap.xml": text(sitemapBody, "application/xml"),
      });
      expect(item).toMatchObject({
        status: "partial",
        score: 8,
        reason_code: "sitemap_not_advertised",
        details:
          "Valid XML sitemap found at %{url} through a guessed path, without a robots.txt reference.",
        recommendation: "Add a Sitemap: directive for this sitemap to robots.txt.",
      });
    }),
  );

  it.effect("partial with an unadvertised sitemapindex", () =>
    Effect.gen(function* () {
      const index =
        '<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://example.com/sitemap1.xml</loc></sitemap></sitemapindex>';
      const item = yield* sitemapCheck({
        ...robotsOnly(robots()),
        "https://example.com/sitemap.xml": text(index, "application/xml"),
        "https://example.com/sitemap1.xml": text(sitemapBody, "application/xml"),
      });
      expect(item).toMatchObject({ status: "partial", score: 8 });
      expect(item.details_bindings?.["sampled_urls"]).toBe("0");
    }),
  );

  it.effect("fail when no sitemap found anywhere", () =>
    Effect.gen(function* () {
      const item = yield* sitemapCheck({
        ...robotsOnly(robots()),
        "https://example.com/sitemap.xml": text("Not Found", "text/html", 404),
        "https://example.com/sitemap_index.xml": text("Not Found", "text/html", 404),
      });
      expect(item).toMatchObject({ status: "fail", score: 0, reason_code: "sitemap_missing" });
      expect(item.observed).toEqual({
        checked_urls: ["https://example.com/sitemap.xml", "https://example.com/sitemap_index.xml"],
      });
    }),
  );

  it.effect("fail when sitemap response is not valid XML", () =>
    Effect.gen(function* () {
      const item = yield* sitemapCheck({
        ...robotsOnly(robots()),
        "https://example.com/sitemap.xml": text("<html>Not a sitemap</html>", "text/html"),
      });
      expect(item).toMatchObject({ status: "fail", score: 0, reason_code: "sitemap_invalid" });
    }),
  );

  it.effect("sitemap check works even without robots.txt", () =>
    Effect.gen(function* () {
      const item = yield* sitemapCheck({
        ...robotsOnly(timeout),
        "https://example.com/sitemap.xml": text(sitemapBody, "application/xml"),
      });
      expect(item).toMatchObject({ status: "partial", score: 8 });
    }),
  );
});

const llmsCheck = (
  responses: Readonly<Record<string, Mock>>,
  finalUrl?: string,
): Effect.Effect<ReturnType<typeof checkpoint>> =>
  Effect.map(
    runCheck("https://example.com", "", {}, responses, finalUrl === undefined ? {} : { finalUrl }),
    (result) => checkpoint(result, "1.4"),
  );

const llmsText = text("# Example\n\nVisit https://example.com for more info.");

describe("checkpoint 1.4 - llms.txt", () => {
  it.effect("fetches canonical llms.txt and samples its relative links on that origin", () =>
    Effect.gen(function* () {
      const item = yield* llmsCheck(
        {
          "https://example.com/llms.txt": notFound,
          "https://www.example.com/llms.txt": {
            ...text("# Product\n\n- [Docs](/en/docs)"),
            final_url: "https://www.example.com/llms.txt",
          },
          "https://www.example.com/en/docs": text("Documentation", "text/html"),
        },
        "https://www.example.com/en",
      );
      expect(item.status).toBe("pass");
      expect(item.details_bindings?.["url"]).toBe("https://www.example.com/llms.txt");
    }),
  );

  it.effect("rejects a canonical llms.txt response redirected outside its origin", () =>
    Effect.gen(function* () {
      const item = yield* llmsCheck(
        {
          "https://www.example.com/llms.txt": {
            ...text("# Product\n\n- [Docs](/en/docs)"),
            final_url: "https://outside.example/llms.txt",
          },
          "https://www.example.com/en/docs": { status: 200, body: "Documentation" },
        },
        "https://www.example.com/en",
      );
      expect(item.status).toBe("fail");
    }),
  );

  it.effect("reports no eligible samples without calling them failed requests", () =>
    Effect.gen(function* () {
      const item = yield* llmsCheck({
        "https://example.com/llms.txt": text(
          "# Product\n\n- [External](https://outside.example/docs)",
        ),
      });
      expect(item).toMatchObject({ status: "partial", reason_code: "llms_txt_no_sampled_links" });
      expect(resolvedDetails(item)).toContain("no eligible same-origin Markdown links");
      expect(resolvedDetails(item)).not.toContain("links failed");
    }),
  );

  it.effect("partial when a declared same-origin Markdown link is missing", () =>
    Effect.gen(function* () {
      const item = yield* llmsCheck({
        ...robotsOnly(notFound),
        "https://example.com/llms.txt": text("# Product\n\n- [Docs](/missing)"),
        "https://example.com/missing": text("missing", "text/html", 404),
      });
      expect(item).toMatchObject({ status: "partial", reason_code: "llms_txt_links_failed" });
      expect(item.score).toBeLessThan(item.max_score);
      expect(item.details_bindings?.["failed_links"]).toBe("1");
    }),
  );

  it.effect("pass with valid llms.txt", () =>
    Effect.gen(function* () {
      const item = yield* llmsCheck({
        ...robotsOnly(notFound),
        "https://example.com/llms.txt": llmsText,
      });
      expect(item).toMatchObject({ status: "pass", score: 15 });
    }),
  );

  it.effect("pass with both llms.txt and llms-full.txt", () =>
    Effect.gen(function* () {
      const item = yield* llmsCheck({
        ...robotsOnly(notFound),
        "https://example.com/llms.txt": llmsText,
        "https://example.com/llms-full.txt": text(
          "# Example Full\n\nComplete documentation at https://example.com/docs.",
          "text/markdown",
        ),
      });
      expect(item).toMatchObject({ status: "pass", score: 15, recommendation: null });
      expect(item.details_bindings?.["llms_full_url"]).toBe("https://example.com/llms-full.txt");
    }),
  );

  it.effect("fail when llms.txt not found", () =>
    Effect.gen(function* () {
      const item = yield* llmsCheck({
        ...robotsOnly(notFound),
        "https://example.com/llms.txt": text("Not Found", "text/html", 404),
      });
      expect(item).toMatchObject({ status: "fail", score: 0, reason_code: "llms_txt_missing" });
    }),
  );

  it.effect("fail when llms.txt has no heading", () =>
    Effect.gen(function* () {
      const item = yield* llmsCheck({
        ...robotsOnly(notFound),
        "https://example.com/llms.txt": text("Just some text https://example.com"),
      });
      expect(item).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("fail when llms.txt has no URL", () =>
    Effect.gen(function* () {
      const item = yield* llmsCheck({
        ...robotsOnly(notFound),
        "https://example.com/llms.txt": text("# Title\n\nJust some text without links."),
      });
      expect(item).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("pass with text/markdown content type", () =>
    Effect.gen(function* () {
      const item = yield* llmsCheck({
        ...robotsOnly(notFound),
        "https://example.com/llms.txt": text(
          "# My Site\n\nSee https://example.com for more.",
          "text/markdown",
        ),
      });
      expect(item).toMatchObject({ status: "pass", score: 15 });
    }),
  );
});

const negotiation = (response: Mock): Effect.Effect<ReturnType<typeof checkpoint>> =>
  Effect.map(
    runCheck(
      "https://example.com",
      "",
      {},
      { ...robotsOnly(notFound), "https://example.com": response },
    ),
    (result) => checkpoint(result, "1.7"),
  );

const markdownBody = (lead: string, repeat: string, count: number): string =>
  `${lead}${Str.repeat(repeat, count)}`;

describe("checkpoint 1.7 - Content negotiation (text/markdown)", () => {
  it.effect("pass with text/markdown content-type, Vary: Accept, and quality content", () =>
    Effect.gen(function* () {
      const item = yield* negotiation(fullPassResponses()["https://example.com"] ?? notFound);
      expect(item).toMatchObject({
        status: "pass",
        score: 15,
        max_score: 15,
        recommendation: null,
      });
    }),
  );

  it.effect("partial (10) when text/markdown but missing Vary header", () =>
    Effect.gen(function* () {
      const item = yield* negotiation({
        status: 200,
        content_type: "text/markdown",
        body: markdownBody("# Example\n\nThis is markdown content. ", "More content. ", 20),
        vary: "",
      });
      expect(item).toMatchObject({
        status: "partial",
        score: 10,
        reason_code: "markdown_negotiation_incomplete",
      });
      expect(item.details_bindings?.["missing"]).toBe("Vary: Accept header");
    }),
  );

  it.effect("partial (10) when text/markdown but content too short", () =>
    Effect.gen(function* () {
      const item = yield* negotiation({
        status: 200,
        content_type: "text/markdown",
        body: "# Short\n\nBrief.",
        vary: "Accept",
      });
      expect(item).toMatchObject({ status: "partial", score: 10 });
      expect(item.details_bindings?.["missing"]).toBe(
        "quality markdown content (>200 chars with headings)",
      );
    }),
  );

  it.effect("partial (8) when body is markdown but content-type is text/plain", () =>
    Effect.gen(function* () {
      const item = yield* negotiation({
        status: 200,
        content_type: "text/plain",
        body: markdownBody("# Example\n\nThis is **markdown** content. ", "More content. ", 15),
        vary: "",
      });
      expect(item).toMatchObject({ status: "partial", score: 8 });
      expect(resolvedDetails(item)).toContain("text/plain");
    }),
  );

  it.effect("fail when HTML returned despite Accept: text/markdown", () =>
    Effect.gen(function* () {
      const item = yield* negotiation({
        status: 200,
        content_type: "text/html; charset=utf-8",
        body: "<html><body>Hello</body></html>",
        vary: "",
      });
      expect(item).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "markdown_response_is_html",
      });
      expect(resolvedDetails(item)).toContain("text/html");
    }),
  );

  it.effect("fail when server returns non-200 status", () =>
    Effect.gen(function* () {
      const item = yield* negotiation({
        status: 404,
        content_type: "text/html",
        body: "Not Found",
        vary: "",
      });
      expect(item).toMatchObject({ status: "fail", score: 0 });
      expect(resolvedDetails(item)).toContain("404");
    }),
  );

  it.effect("fail when fetch errors", () =>
    Effect.gen(function* () {
      const item = yield* negotiation(timeout);
      expect(item).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "markdown_negotiation_fetch_failed",
      });
    }),
  );

  const quality = markdownBody("# Example\n\nThis is quality content. ", "More content here. ", 15);

  it.effect("pass with Vary header containing multiple values including Accept", () =>
    Effect.gen(function* () {
      const item = yield* negotiation({
        status: 200,
        content_type: "text/markdown",
        body: quality,
        vary: "Accept, Accept-Encoding",
      });
      expect(item).toMatchObject({ status: "pass", score: 15 });
    }),
  );

  it.effect("Vary header matching is case-insensitive", () =>
    Effect.gen(function* () {
      const item = yield* negotiation({
        status: 200,
        content_type: "text/markdown",
        body: quality,
        vary: "ACCEPT",
      });
      expect(item).toMatchObject({ status: "pass", score: 15 });
    }),
  );
});

const metaRobots = (
  html: string,
  headers: Readonly<Record<string, string>> = {},
): Effect.Effect<ReturnType<typeof checkpoint>> =>
  Effect.map(runCheck("https://example.com", html, headers, robotsOnly(notFound)), (result) =>
    checkpoint(result, "1.5"),
  );

const head = (inner: string): string => `<html><head>${inner}</head><body></body></html>`;

describe("checkpoint 1.5 - Meta robots / X-Robots-Tag", () => {
  it.effect("pass when no restrictive directives", () =>
    Effect.gen(function* () {
      const item = yield* metaRobots(head('<meta name="robots" content="index, follow">'));
      expect(item).toMatchObject({ status: "pass", score: 15 });
      expect(item.details_bindings).toEqual({ directives: "index, follow" });
    }),
  );

  it.effect("pass when no meta robots tag at all", () =>
    Effect.gen(function* () {
      const item = yield* metaRobots(head(""));
      expect(item).toMatchObject({ status: "pass", score: 15, details_bindings: null });
    }),
  );

  it.effect("fail when noindex is present", () =>
    Effect.gen(function* () {
      const item = yield* metaRobots(head('<meta name="robots" content="noindex, nofollow">'));
      expect(item).toMatchObject({ status: "fail", score: 0, reason_code: "meta_robots_noindex" });
    }),
  );

  it.effect("partial when nofollow but not noindex", () =>
    Effect.gen(function* () {
      const item = yield* metaRobots(head('<meta name="robots" content="nofollow">'));
      expect(item).toMatchObject({
        status: "partial",
        score: 8,
        reason_code: "meta_robots_restrictive",
      });
    }),
  );

  it.effect("fail when X-Robots-Tag header has noindex", () =>
    Effect.gen(function* () {
      const item = yield* metaRobots(head(""), { "X-Robots-Tag": "noindex" });
      expect(item).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("partial when noai directive is present", () =>
    Effect.gen(function* () {
      const item = yield* metaRobots(head('<meta name="robots" content="noai">'));
      expect(item).toMatchObject({ status: "partial", score: 8 });
    }),
  );

  it.effect("handles X-Robots-Tag header with different casing", () =>
    Effect.gen(function* () {
      const item = yield* metaRobots(head(""), { "x-robots-tag": "noindex, nofollow" });
      expect(item).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("combines meta robots and X-Robots-Tag directives", () =>
    Effect.gen(function* () {
      const item = yield* metaRobots(head('<meta name="robots" content="nofollow">'), {
        "X-Robots-Tag": "nosnippet",
      });
      expect(item).toMatchObject({ status: "partial", score: 8 });
      expect(item.observed).toEqual({
        restrictive: ["nofollow", "nosnippet"],
        directives: ["nofollow", "nosnippet"],
      });
    }),
  );

  it.effect("handles meta tag with content before name", () =>
    Effect.gen(function* () {
      const item = yield* metaRobots(head('<meta content="noindex" name="robots">'));
      expect(item).toMatchObject({ status: "fail", score: 0 });
    }),
  );
});

const freshness = (
  html: string,
  headers: Readonly<Record<string, string>> = {},
): Effect.Effect<ReturnType<typeof checkpoint>> =>
  Effect.map(runCheck("https://example.com", html, headers, robotsOnly(notFound)), (result) =>
    checkpoint(result, "1.6"),
  );

const jsonLd = (json: string): string =>
  `<html><head>\n<script type="application/ld+json">\n${json}\n</script>\n</head><body></body></html>\n`;

describe("checkpoint 1.6 - Content freshness signals", () => {
  it.effect("pass with dateModified in JSON-LD", () =>
    Effect.gen(function* () {
      const item = yield* freshness(
        jsonLd(
          '{"@context":"https://schema.org","@type":"Article","dateModified":"2026-02-28T14:30:00Z"}',
        ),
      );
      expect(item).toMatchObject({ status: "pass", score: 10, reason_code: null });
      expect(resolvedDetails(item)).toContain("modification date");
    }),
  );

  it.effect("pass with article:modified_time meta tag", () =>
    Effect.gen(function* () {
      const item = yield* freshness(
        '<html><head>\n<meta property="og:type" content="article">\n<meta property="article:modified_time" content="2026-02-28T14:30:00Z">\n</head><body></body></html>\n',
      );
      expect(item).toMatchObject({ status: "pass", score: 10 });
      expect(resolvedDetails(item)).toContain("modification date");
    }),
  );

  it.effect("partial with datePublished but no dateModified", () =>
    Effect.gen(function* () {
      const item = yield* freshness(
        jsonLd('{"@context":"https://schema.org","@type":"Article","datePublished":"2026-01-15"}'),
      );
      expect(item).toMatchObject({
        status: "partial",
        score: 7,
        reason_code: "freshness_modified_date_missing",
      });
      expect(resolvedDetails(item)).toContain("publication date");
    }),
  );

  it.effect("partial with article:published_time meta tag", () =>
    Effect.gen(function* () {
      const item = yield* freshness(
        '<html><head>\n<meta property="og:type" content="article">\n<meta property="article:published_time" content="2026-01-15T09:00:00Z">\n</head><body></body></html>\n',
      );
      expect(item).toMatchObject({ status: "partial", score: 7 });
    }),
  );

  it.effect("partial with explicitly published time element", () =>
    Effect.gen(function* () {
      const item = yield* freshness(
        '<html><head></head><body>\n<article><time itemprop="datePublished" datetime="2026-02-28">February 28, 2026</time></article>\n</body></html>\n',
      );
      expect(item).toMatchObject({ status: "partial", score: 7 });
    }),
  );

  it.effect("skip with only Last-Modified header on a non-editorial page", () =>
    Effect.gen(function* () {
      const item = yield* freshness(head(""), { "Last-Modified": "Thu, 28 Feb 2026 14:30:00 GMT" });
      expect(item).toMatchObject({ status: "skip", score: 0, max_score: 0 });
    }),
  );

  it.effect("skip with no freshness signals on a non-editorial page", () =>
    Effect.gen(function* () {
      const item = yield* freshness(head(""));
      expect(item).toMatchObject({ status: "skip", score: 0, max_score: 0, recommendation: null });
    }),
  );

  it.effect("dateModified takes priority over datePublished", () =>
    Effect.gen(function* () {
      const item = yield* freshness(
        jsonLd(
          '{"@context":"https://schema.org","@type":"Article","datePublished":"2026-01-15","dateModified":"2026-02-28"}',
        ),
      );
      expect(item).toMatchObject({ status: "pass", score: 10 });
      expect(resolvedDetails(item)).toContain("modification date");
    }),
  );

  it.effect("collects multiple freshness signals", () =>
    Effect.gen(function* () {
      const item = yield* freshness(
        '<html><head>\n<meta property="og:type" content="article">\n<meta property="article:modified_time" content="2026-02-28T14:30:00Z">\n<meta property="article:published_time" content="2026-01-15T09:00:00Z">\n</head><body>\n<time datetime="2026-02-28">Updated</time>\n</body></html>\n',
        { "Last-Modified": "Thu, 28 Feb 2026 14:30:00 GMT" },
      );
      expect(item).toMatchObject({ status: "pass", score: 10 });
      expect(resolvedDetails(item)).toContain("modification date");
    }),
  );

  it.effect("fails an editorial page without a valid date", () =>
    Effect.gen(function* () {
      const item = yield* freshness(
        jsonLd(
          '{"@context":"https://schema.org","@type":"BlogPosting","dateModified":"yesterday"}',
        ),
      );
      expect(item).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "freshness_dates_missing",
      });
    }),
  );
});

const botAccess = (pageStatus?: number): Effect.Effect<ReturnType<typeof checkpoint>> =>
  Effect.map(
    runCheck(
      "https://example.com",
      "",
      {},
      robotsOnly(notFound),
      pageStatus === undefined ? {} : { pageStatus },
    ),
    (result) => checkpoint(result, "1.8"),
  );

describe("checkpoint 1.8 - HTTP bot accessibility", () => {
  it.effect("pass with default page_status (200)", () =>
    Effect.gen(function* () {
      const item = yield* botAccess();
      expect(item).toMatchObject({
        status: "pass",
        score: 15,
        max_score: 15,
        recommendation: null,
      });
    }),
  );

  it.effect("pass with explicit 200 status", () =>
    Effect.gen(function* () {
      const item = yield* botAccess(200);
      expect(item).toMatchObject({ status: "pass", score: 15 });
      expect(resolvedDetails(item)).toContain("HTTP 200");
    }),
  );

  it.effect("fail with 403 forbidden", () =>
    Effect.gen(function* () {
      const item = yield* botAccess(403);
      expect(item).toMatchObject({ status: "fail", score: 0, reason_code: "bot_access_blocked" });
      expect(resolvedDetails(item)).toContain("HTTP 403");
      expect(item.recommendation).toContain("WAF");
    }),
  );

  it.effect("fail with 401 unauthorized", () =>
    Effect.gen(function* () {
      const item = yield* botAccess(401);
      expect(item).toMatchObject({ status: "fail", score: 0 });
      expect(resolvedDetails(item)).toContain("HTTP 401");
    }),
  );

  it.effect("fail with 500 server error", () =>
    Effect.gen(function* () {
      const item = yield* botAccess(500);
      expect(item).toMatchObject({ status: "fail", score: 0, reason_code: "page_http_error" });
      expect(resolvedDetails(item)).toContain("HTTP 500");
    }),
  );
});

const catalog =
  '{"linkset":[{"anchor":"https://example.com","service-desc":[{"href":"https://example.com/openapi.json"}]}]}';
const linkResponses: Readonly<Record<string, Mock>> = {
  "https://example.com/.well-known/api-catalog": text(catalog, "application/linkset+json"),
  "https://example.com/api-catalog": text(catalog, "application/linkset+json"),
  "https://example.com/openapi.json": text(
    '{"openapi":"3.1.0","paths":{"/items":{"get":{}}}}',
    "application/json",
  ),
};

const apiLinks = (
  headers: Readonly<Record<string, string>>,
): Effect.Effect<ReturnType<typeof checkpoint>> =>
  Effect.map(
    runCheck("https://example.com", "", headers, linkResponses, { surfaces: ["api"] }),
    (result) => checkpoint(result, "1.9"),
  );

describe("checkpoint 1.9 - Link response headers", () => {
  it.effect("pass with multiple useful rel values", () =>
    Effect.gen(function* () {
      const item = yield* apiLinks({
        link: '</.well-known/api-catalog>; rel="api-catalog", </openapi.json>; rel="service-desc", </sitemap.xml>; rel="sitemap"',
      });
      expect(item).toMatchObject({ status: "pass", score: 10, max_score: 10 });
      expect(resolvedDetails(item)).toContain("api-catalog");
      expect(resolvedDetails(item)).toContain("service-desc");
    }),
  );

  it.effect("pass with one verified concrete API discovery relation", () =>
    Effect.gen(function* () {
      const item = yield* apiLinks({ Link: '</openapi.json>; rel="service-desc"' });
      expect(item).toMatchObject({ status: "pass", score: 10 });
      expect(resolvedDetails(item)).toContain("service-desc");
    }),
  );

  it.effect("fail when no Link header is present", () =>
    Effect.gen(function* () {
      const item = yield* apiLinks({});
      expect(item).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "api_link_discovery_unverified",
      });
      expect(item.details).toContain("no api-catalog");
    }),
  );

  it.effect("fail when Link header has no agent-useful rels", () =>
    Effect.gen(function* () {
      const item = yield* apiLinks({ link: '</style.css>; rel="stylesheet"' });
      expect(item).toMatchObject({ status: "fail", score: 0 });
      expect(resolvedDetails(item)).toContain("no api-catalog");
    }),
  );

  it.effect("Link header parsing is case-insensitive on header name", () =>
    Effect.gen(function* () {
      const item = yield* apiLinks({
        LINK: '</api-catalog>; rel="api-catalog", </sitemap.xml>; rel="sitemap"',
      });
      expect(item).toMatchObject({ status: "pass", score: 10 });
    }),
  );
});

const contentUsage = (response: Mock): Effect.Effect<ReturnType<typeof checkpoint>> =>
  Effect.map(runCheck("https://example.com", "", {}, robotsOnly(response)), (result) =>
    checkpoint(result, "1.10"),
  );

describe("checkpoint 1.10 - Content-Usage preferences", () => {
  it.effect("legacy Content-Signal receives partial credit", () =>
    Effect.gen(function* () {
      const item = yield* contentUsage(
        robots("User-agent: *\nAllow: /\nContent-Signal: ai-train=yes, search=yes, ai-input=yes\n"),
      );
      expect(item).toMatchObject({ status: "partial", score: 5, max_score: 10 });
      expect(resolvedDetails(item)).toContain("legacy Content-Signal");
    }),
  );

  it.effect("unknown legacy Content-Signal keys do not receive partial credit", () =>
    Effect.gen(function* () {
      const item = yield* contentUsage(
        robots("User-agent: *\nAllow: /\nContent-Signal: nonsense=yes\n"),
      );
      expect(item).toMatchObject({ status: "fail", score: 0 });
    }),
  );

  it.effect("fail when robots.txt has no Content-Usage directive", () =>
    Effect.gen(function* () {
      const item = yield* contentUsage(robots());
      expect(item).toMatchObject({ status: "fail", score: 0, max_score: 10 });
    }),
  );

  it.effect("skip with max_score 0 when no robots.txt is available", () =>
    Effect.gen(function* () {
      const item = yield* contentUsage(timeout);
      expect(item).toMatchObject({ status: "skip", score: 0, max_score: 0 });
    }),
  );
});

describe("base URL extraction", () => {
  it.effect("handles standard URLs", () =>
    Effect.gen(function* () {
      const result = yield* runCheck("https://example.com/some/page", "", {}, robotsOnly(robots()));
      expect(result.category).toBe("discovery");
      expect(checkpoint(result, "1.1").status).toBe("pass");
    }),
  );

  it.effect("handles URLs with non-standard ports", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        "https://example.com:8443/page",
        "",
        {},
        {
          "https://example.com:8443/robots.txt": robots(),
        },
      );
      expect(checkpoint(result, "1.1").status).toBe("pass");
    }),
  );
});
