import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import type { Checkpoint } from "../../src/checkpoint.ts";
import { TransportError } from "../../src/fetch-errors.ts";
import { effectiveRobotAccess, isValidProductToken, parseRobotsBlocks } from "../../src/helpers.ts";
import { parseDictionary } from "../../src/structured-fields.ts";
import {
  type Mock,
  type MockFetcher,
  checkpoint as find,
  resolvedDetails,
  runCheckWith,
  text,
} from "./discovery-support.ts";
import { expectLinearTimeEffect, scalingTestOptions } from "@isagentready/test-support/scaling";

const pageUrl = "https://example.com/articles/agent-ready";
const robotsUrl = "https://example.com/robots.txt";

interface Options {
  readonly url?: string;
  readonly html?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly responses?: Readonly<Record<string, Mock>>;
  readonly surfaces?: ReadonlyArray<string>;
}

/** `checkpoint/3` of the Elixir test, with the call log of the fetcher. */
const run = (
  id: string,
  robotsResponse: Mock,
  options: Options = {},
): Effect.Effect<{ readonly item: Checkpoint; readonly mock: MockFetcher }> =>
  Effect.map(
    runCheckWith(
      options.url ?? pageUrl,
      options.html ?? "<html><body><main>Home</main></body></html>",
      options.headers ?? {},
      { [robotsUrl]: robotsResponse, ...options.responses },
      { token: "fixed", ...(options.surfaces === undefined ? {} : { surfaces: options.surfaces }) },
    ),
    ({ result, mock }) => ({ item: find(result, id), mock }),
  );

const checkpoint = (
  id: string,
  robotsResponse: Mock,
  options: Options = {},
): Effect.Effect<Checkpoint> => Effect.map(run(id, robotsResponse, options), ({ item }) => item);

const robots = (body = "User-agent: *\nAllow: /"): Mock => text(body, "text/plain; charset=utf-8");

describe("1.1 robots.txt availability and validity", () => {
  it.effect("a missing robots.txt skips without a score denominator", () =>
    Effect.gen(function* () {
      expect(yield* checkpoint("1.1", text("not found", "text/html", 404))).toMatchObject({
        status: "skip",
        score: 0,
        max_score: 0,
      });
    }),
  );

  it.effect("server and transport uncertainty stay non-definitive", () =>
    Effect.gen(function* () {
      for (const response of [
        text("unavailable", "text/plain", 503),
        new TransportError({ reason: "timeout" }),
      ]) {
        const item = yield* checkpoint("1.1", response);
        expect(item.status).toBe("partial");
        expect(item.score).toBeGreaterThan(0);
        expect(item.max_score).toBe(15);
      }
    }),
  );

  it.effect("HTML and plain text without a user-agent group do not pass", () =>
    Effect.gen(function* () {
      for (const response of [
        text("User-agent: *\nAllow: /", "text/html"),
        text("<HTML>\nUser-agent: *\nAllow: /\n</HTML>"),
        text("Sitemap: https://example.com/sitemap.xml"),
      ]) {
        expect((yield* checkpoint("1.1", response)).status).toBe("fail");
      }
    }),
  );

  it.effect("a parsed user-agent group passes and duplicate groups merge", () =>
    Effect.gen(function* () {
      const body =
        "User-agent: GPTBot\nDisallow: /private\n\nUser-agent: GPTBot\nAllow: /private/public";
      expect((yield* checkpoint("1.1", robots(body))).status).toBe("pass");
      expect(parseRobotsBlocks(body).get("GPTBot")).toEqual([
        ["disallow", "/private"],
        ["allow", "/private/public"],
      ]);
    }),
  );

  // Elixir also tests a `nil` content type. The fetcher of the port always
  // gives a string, so the empty string stands for it.
  it.effect("requires the exact text/plain media type and a valid product token", () =>
    Effect.gen(function* () {
      expect(
        (yield* checkpoint("1.1", text("User-agent: *\nAllow: /", "application/x-text/plain")))
          .status,
      ).toBe("fail");
      expect((yield* checkpoint("1.1", text("User-agent: *\nAllow: /", ""))).status).toBe("fail");
      expect((yield* checkpoint("1.1", robots("User-agent : *\nAllow : /"))).status).toBe("pass");
      expect((yield* checkpoint("1.1", robots("User-agent: bad token/1\nAllow: /"))).status).toBe(
        "fail",
      );
    }),
  );

  it.effect("rejects versioned product tokens and retains the surrounding valid group", () =>
    Effect.gen(function* () {
      for (const token of ["bad/1", "GPTBot/1.0"]) {
        expect(isValidProductToken(token)).toBe(false);
        expect((yield* checkpoint("1.1", robots(`User-agent: ${token}\nAllow: /`))).status).toBe(
          "fail",
        );
      }
      expect(isValidProductToken("agent-name")).toBe(true);
      expect(isValidProductToken("agent_name")).toBe(true);
      expect(
        (yield* checkpoint("1.2", robots("User-agent: *\nUser-agent: GPTBot/1.0\nDisallow: /")))
          .status,
      ).toBe("fail");
    }),
  );
});

describe("1.2 effective AI crawler access", () => {
  it.effect("absence means implicit crawl access", () =>
    Effect.gen(function* () {
      expect(yield* checkpoint("1.2", text("not found", "text/html", 404))).toMatchObject({
        status: "pass",
        score: 20,
        observed: {},
        reason_code: null,
      });
    }),
  );

  it.effect("an effective wildcard root disallow fails", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.2", robots("User-agent: *\nDisallow: /"));
      expect(item).toMatchObject({
        status: "fail",
        score: 0,
        reason_code: "ai_crawlers_all_disallowed",
      });
    }),
  );

  it.effect("a specific user-agent group takes precedence over wildcard policy", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint(
        "1.2",
        robots("User-agent: *\nDisallow: /\n\nUser-agent: OAI-SearchBot\nAllow: /\n"),
      );
      expect(item.status).toBe("fail");
      expect(resolvedDetails(item)).toContain("OAI-SearchBot");
      expect(item.observed).toMatchObject({ allowed: ["OAI-SearchBot"] });
    }),
  );

  it.effect("duplicate groups combine and equal-length Allow wins", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint(
        "1.2",
        robots("User-agent: *\nDisallow: /\n\nUser-agent: *\nAllow: /\n"),
      );
      expect(item).toMatchObject({ status: "pass", score: 20 });
    }),
  );

  it.effect("equal-length Allow removes a targeted restriction", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint(
        "1.2",
        robots("User-agent: *\nDisallow: /private\nAllow: /private"),
      );
      expect(item).toMatchObject({ status: "pass", score: 20 });
    }),
  );

  it.effect("equivalent trailing-wildcard Allow rules remove targeted restrictions", () =>
    Effect.gen(function* () {
      for (const policy of [
        "User-agent: *\nDisallow: /private\nAllow: /private*",
        "User-agent: *\nDisallow: /private*\nAllow: /private",
        "User-agent: *\nDisallow: /private*$\nAllow: /private",
        "User-agent: *\nDisallow: /private*$\nAllow: /private*",
        "User-agent: *\nDisallow: /private\nAllow: /private*$",
        "User-agent: *\nDisallow: /private*\nAllow: /private*$",
      ]) {
        expect((yield* checkpoint("1.2", robots(policy))).status).toBe("pass");
      }
    }),
  );

  it.effect("terminal anchors remain distinct from non-anchored trailing wildcards", () =>
    Effect.gen(function* () {
      for (const policy of [
        "User-agent: *\nDisallow: /private\nAllow: /private$",
        "User-agent: *\nDisallow: /private*\nAllow: /private$",
      ]) {
        expect((yield* checkpoint("1.2", robots(policy))).status).toBe("partial");
      }
      for (const policy of [
        "User-agent: *\nDisallow: /private$\nAllow: /private",
        "User-agent: *\nDisallow: /private$\nAllow: /private*",
      ]) {
        expect((yield* checkpoint("1.2", robots(policy))).status).toBe("pass");
      }
    }),
  );

  it.effect("targeted path restrictions are partial", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.2", robots("User-agent: *\nDisallow: /private"));
      expect(item.status).toBe("partial");
      expect(item.score).toBeGreaterThan(0);
      expect(item.score).toBeLessThan(item.max_score);
    }),
  );

  it.effect("matches RFC 9309 wildcards, anchors, normalized octets, and precedence", () =>
    Effect.gen(function* () {
      expect(effectiveRobotAccess([["disallow", "/*"]], "/")).toBe("disallow");
      expect(effectiveRobotAccess([["disallow", "/*.pdf$"]], "/guide.pdf")).toBe("disallow");
      expect(effectiveRobotAccess([["disallow", "/*.pdf$"]], "/guide.pdfx")).toBe("allow");
      expect((yield* checkpoint("1.2", robots("User-agent: *\nDisallow: /*.pdf$"))).status).toBe(
        "partial",
      );
      expect(effectiveRobotAccess([["disallow", "/%7Euser"]], "/~user")).toBe("disallow");
      expect(effectiveRobotAccess([["disallow", "/a%2Fb"]], "/a/b")).toBe("allow");
      expect(effectiveRobotAccess([["disallow", "/a%2Fb"]], "/a%2Fb")).toBe("disallow");
      expect(
        effectiveRobotAccess(
          [
            ["allow", "/caf*"],
            ["disallow", "/café"],
          ],
          "/café",
        ),
      ).toBe("disallow");
      expect(
        effectiveRobotAccess(
          [
            ["disallow", "/same"],
            ["allow", "/same"],
          ],
          "/same",
        ),
      ).toBe("allow");
    }),
  );
});

describe("1.6 editorial freshness", () => {
  it.effect("a date on a non-editorial page is not applicable", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.6", robots(), {
        html: '<html><head><meta property="article:modified_time" content="2026-09-01"></head><body><main>Home</main></body></html>',
      });
      expect(item).toMatchObject({ status: "skip", max_score: 0 });
    }),
  );

  it.effect("a valid editorial modification date passes", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.6", robots(), {
        html: '<script type="application/ld+json">{"@type":"NewsArticle","dateModified":"2026-09-01T12:30:00Z"}</script>',
      });
      expect(item.status).toBe("pass");
    }),
  );

  it.effect("a valid editorial publication date without a modification is partial", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.6", robots(), {
        html: '<meta property="og:type" content="article"><meta property="article:published_time" content="2026-08-25T08:00:00+02:00">',
      });
      expect(item.status).toBe("partial");
      expect(item.score).toBeGreaterThan(0);
    }),
  );

  it.effect("an invalid date fails only after editorial applicability is established", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.6", robots(), {
        html: '<article><h1>Post</h1><time datetime="not-a-date">Today</time></article>',
      });
      expect(item).toMatchObject({ status: "fail", max_score: 10 });
    }),
  );

  it.effect("an unrelated time element is not publication evidence", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.6", robots(), {
        html: '<article><h1>Post</h1><time datetime="2026-09-01">Maintenance window</time></article>',
      });
      expect(item.status).toBe("fail");
    }),
  );
});

const openapi = text('{"openapi":"3.1.0","paths":{"/items":{"get":{}}}}', "application/json");
const api = ["website", "api"];

describe("1.9 verified API link discovery", () => {
  it.effect("an ordinary website is evaluated for general discovery links", () =>
    Effect.gen(function* () {
      expect(yield* checkpoint("1.9", robots())).toMatchObject({ status: "fail", max_score: 10 });
    }),
  );

  it.effect("incidental relations are not API discovery evidence", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.9", robots(), {
        headers: {
          link: '</about>; rel="related", </schema.json>; rel="describedby", </sitemap.xml>; rel="sitemap"',
        },
      });
      expect(item).toMatchObject({ status: "fail", max_score: 10 });
    }),
  );

  it.effect("a reachable concrete discovery relation passes for a known API surface", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.9", robots(), {
        headers: { link: '</openapi.json>; rel="service-desc"' },
        responses: { "https://example.com/openapi.json": openapi },
        surfaces: api,
      });
      expect(item.status).toBe("pass");
      expect(item.details_bindings).not.toHaveProperty("surface_evidence");
    }),
  );

  it.effect("a broken concrete discovery resource fails for a known API surface", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.9", robots(), {
        headers: { link: '</openapi.json>; rel="service-desc"' },
        surfaces: api,
      });
      expect(item).toMatchObject({ status: "fail", max_score: 10 });
    }),
  );

  it.effect("multiple links and relation tokens preserve a concrete verified relation", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.9", robots(), {
        headers: {
          link: '</guide>; rel="related service-doc", </openapi.json>; type="application/json"; rel="alternate service-desc"',
        },
        responses: {
          "https://example.com/guide": text("<h1>API guide</h1>", "text/html"),
          "https://example.com/openapi.json": text("", "application/json", 500),
        },
        surfaces: api,
      });
      expect(item.status).toBe("pass");
      expect(resolvedDetails(item)).toContain("service-doc");
    }),
  );

  it.effect("a normal HTML service documentation page can be verified", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.9", robots(), {
        headers: { link: '</docs/api>; rel="service-doc"' },
        responses: {
          "https://example.com/docs/api": text(
            "<html><head><title>API reference</title></head><body><h1>API reference</h1></body></html>",
            "text/html; charset=utf-8",
          ),
        },
        surfaces: api,
      });
      expect(item.status).toBe("pass");
    }),
  );

  it.effect("an ordinary site verifies general links without claiming an API surface", () =>
    Effect.gen(function* () {
      const { item, mock } = yield* run("1.9", robots(), {
        headers: { link: '</openapi.json>; rel="service-desc"' },
        responses: { "https://example.com/openapi.json": openapi },
      });
      expect(item).toMatchObject({
        status: "pass",
        max_score: 10,
        name: "Discovery resource links",
      });
      expect(mock.count("https://example.com/openapi.json")).toBeGreaterThan(0);
    }),
  );

  it.effect(
    "a YAML OpenAPI document proves a service-desc relation, as OpenAPI.parse_document/1",
    () =>
      Effect.gen(function* () {
        const target = "https://example.com/openapi.yaml";
        for (const contentType of ["application/yaml", "text/yaml"]) {
          const item = yield* checkpoint("1.9", robots(), {
            headers: { link: `<${target}>; rel="service-desc"` },
            responses: {
              [target]: text('openapi: "3.1.0"\npaths:\n  /items:\n    get: {}\n', contentType),
            },
            surfaces: api,
          });
          expect(item.status, contentType).toBe("pass");
        }
      }),
  );

  it.effect("rejects targets that do not prove a usable API resource", () =>
    Effect.gen(function* () {
      const target = "https://example.com/evidence";
      for (const [rel, contentType, body] of [
        ["service-doc", "text/plain", "hello"],
        ["service-doc", "text/html", "<html><body><main>Home</main></body></html>"],
        ["api-catalog", "application/linkset+json", '{"linkset":[{}]}'],
        ["service-desc", "application/json", '{"openapi":"3.1.0","paths":null}'],
        ["service-desc", "text/yaml", "note: 'openapi: and paths:'"],
        ["service-desc", "application/yaml", "openapi: [unterminated"],
      ] as const) {
        const item = yield* checkpoint("1.9", robots(), {
          headers: { link: `<${target}>; rel="${rel}"` },
          responses: { [target]: text(body, contentType) },
          surfaces: api,
        });
        expect(item.status).toBe("fail");
      }
    }),
  );

  it.effect("does not fetch a cross-origin Link target", () =>
    Effect.gen(function* () {
      const target = "https://attacker.example/openapi.json";
      const { item, mock } = yield* run("1.9", robots(), {
        headers: { link: `<${target}>; rel="service-desc"` },
        responses: { [target]: openapi },
        surfaces: api,
      });
      expect(item.status).toBe("fail");
      expect(mock.count(target)).toBe(0);
    }),
  );

  // Elixir passes two headers, `Link` and `link`. The fetcher of the port
  // joins repeated headers with ", " under one lowercase name, as the Elixir
  // fetcher does, so the test passes the joined value.
  it.effect("parses quoted commas, escapes, multiple fields, and multi-token relations", () =>
    Effect.gen(function* () {
      const item = yield* checkpoint("1.9", robots(), {
        headers: {
          link: '</missing>; rel="related", </docs>; title="API, \\"guide\\""; rel="related service-doc"',
        },
        responses: {
          "https://example.com/docs": text(
            "<html><head><title>API guide</title></head><body><h1>API guide</h1></body></html>",
            "text/html",
          ),
        },
        surfaces: api,
      });
      expect(item.status).toBe("pass");
    }),
  );
});

const usage = (robotsResponse: Mock, options: Options = {}): Effect.Effect<Checkpoint> =>
  checkpoint("1.10", robotsResponse, options);

const usageHeader = (value: string): Effect.Effect<Checkpoint> =>
  usage(robots(), { headers: { "content-usage": value } });

describe("1.10 Content-Usage", () => {
  it.effect("a valid root robots directive passes", () =>
    Effect.gen(function* () {
      expect(
        (yield* usage(robots("User-agent: *\nContent-Usage: train-ai=n, search=y"))).status,
      ).toBe("pass");
    }),
  );

  it.effect("a valid RFC 9651 response-header dictionary passes", () =>
    Effect.gen(function* () {
      expect((yield* usageHeader("train-ai=n, search=y")).status).toBe("pass");
    }),
  );

  it.effect("a path-scoped robots directive applies only to matching URLs", () =>
    Effect.gen(function* () {
      const body = robots("User-agent: *\nContent-Usage: /articles train-ai=n");
      expect((yield* usage(body, { url: pageUrl })).status).toBe("pass");
      expect((yield* usage(body, { url: "https://example.com/products/one" })).status).not.toBe(
        "pass",
      );
    }),
  );

  it.effect("labels and token values are case-sensitive", () =>
    Effect.gen(function* () {
      for (const header of ["Train-AI=n", "train-ai=N", "train-ai=no", "ai-train=n"]) {
        expect((yield* usageHeader(header)).status).not.toBe("pass");
      }
    }),
  );

  it.effect("an invalid response-header dictionary is unknown rather than pass or fail", () =>
    Effect.gen(function* () {
      expect(yield* usageHeader("train-ai=?0")).toMatchObject({ status: "skip", max_score: 0 });
    }),
  );

  it.effect("projects understood preferences from valid RFC 9651 dictionaries", () =>
    Effect.gen(function* () {
      for (const field of [
        "train-ai=n;example=1",
        'train-ai=n;example="a,b"',
        "train-ai=n, future-category=n",
        'future-category=(n "example");example=?1, search=y',
        "train-ai=z, search=n",
        "train-ai=y, train-ai=n",
      ]) {
        expect((yield* usageHeader(field)).status).toBe("pass");
      }
      expect(parseDictionary("train-ai=y, train-ai=n")?.get("train-ai")).toEqual({
        kind: "token",
        value: "n",
      });
    }),
  );

  it.effect("rejects an entire RFC 9651 dictionary when any member is invalid", () =>
    Effect.gen(function* () {
      for (const field of [
        "train-ai=n, x=(, )",
        "train-ai=n ;foo=1",
        "train-ai=n, x=1234567890123456",
        "train-ai=n, x=1234567890123.1",
        "train-ai=n, x=:a:",
        'train-ai=n, x=%"%FF"',
      ]) {
        expect(parseDictionary(field)).toBeUndefined();
        expect(yield* usageHeader(field)).toMatchObject({ status: "skip", max_score: 0 });
      }
    }),
  );

  it.effect("fully consumes valid RFC 9651 inner lists and bounded bare items", () =>
    Effect.gen(function* () {
      for (const field of [
        'x=(n "ok";p=?1);q=1, train-ai=n',
        "x=:YWJj:, train-ai=n",
        'x=%"caf%c3%a9", train-ai=n',
        "x=999999999999999, train-ai=n",
        "x=999999999999.999, train-ai=n",
      ]) {
        expect(parseDictionary(field)).toBeDefined();
        expect((yield* usageHeader(field)).status).toBe("pass");
      }
    }),
  );

  it.effect("accepts optional spaces after an RFC 9651 parameter semicolon", () =>
    Effect.gen(function* () {
      expect((yield* usageHeader("train-ai=n; foo=1")).status).toBe("pass");
    }),
  );

  it.effect("rejects uppercase display-string percent escapes", () =>
    Effect.gen(function* () {
      expect(yield* usageHeader('train-ai=n, x=%"caf%C3%A9"')).toMatchObject({
        status: "skip",
        max_score: 0,
      });
    }),
  );

  it.effect("trims leading SP but not HTAB while retaining dictionary OWS", () =>
    Effect.gen(function* () {
      for (const field of ["   train-ai=n", "train-ai=n\t,\tsearch=y\t"]) {
        expect((yield* usageHeader(field)).status).toBe("pass");
      }
      expect(yield* usageHeader("\ttrain-ai=n")).toMatchObject({ status: "skip", max_score: 0 });
    }),
  );

  it.effect("accepts case-insensitive robots labels with whitespace around the colon", () =>
    Effect.gen(function* () {
      expect((yield* usage(robots("user-agent : *\ncontent-usage\t:\ttrain-ai=n"))).status).toBe(
        "pass",
      );
    }),
  );

  it.effect("robots directives respect user-agent grouping", () =>
    Effect.gen(function* () {
      expect(
        (yield* usage(robots("User-agent: Googlebot\nContent-Usage: train-ai=n"))).status,
      ).not.toBe("pass");
      expect((yield* usage(robots("User-agent: GPTBot\nContent-Usage: train-ai=n"))).status).toBe(
        "pass",
      );
    }),
  );

  it.effect("the longest matching robots path determines applicability", () =>
    Effect.gen(function* () {
      const body =
        "User-agent: *\nContent-Usage: / train-ai=invalid\nContent-Usage: /articles train-ai=y\n";
      expect((yield* usage(robots(body), { url: pageUrl })).status).toBe("pass");
    }),
  );

  it.effect("robots preference paths use wildcard and terminal-anchor matching", () =>
    Effect.gen(function* () {
      const body = robots("User-agent: *\nContent-Usage: /*.pdf$ train-ai=n");
      expect((yield* usage(body, { url: "https://example.com/guide.pdf" })).status).toBe("pass");
      expect((yield* usage(body, { url: "https://example.com/guide.pdfx" })).status).not.toBe(
        "pass",
      );
    }),
  );

  it.effect("robots preferences apply only when the scanned resource is crawlable", () =>
    Effect.gen(function* () {
      expect(
        (yield* usage(robots("User-agent: *\nDisallow: /\nContent-Usage: train-ai=n"))).status,
      ).not.toBe("pass");
      expect(
        (yield* usage(
          robots("User-agent: *\nDisallow: /\nAllow: /articles\nContent-Usage: train-ai=n\n"),
        )).status,
      ).toBe("pass");
    }),
  );

  it.effect("robots crawlability includes the encoded query in the match target", () =>
    Effect.gen(function* () {
      const item = yield* usage(
        robots("User-agent: *\nDisallow: /*?private$\nContent-Usage: train-ai=n"),
        {
          url: "https://example.com/article?private",
        },
      );
      expect(item.status).not.toBe("pass");
    }),
  );

  it.effect("robots Content-Usage scopes include the encoded path and query", () =>
    Effect.gen(function* () {
      expect(
        (yield* usage(robots("User-agent: *\nContent-Usage: /*?private$ train-ai=n"), {
          url: "https://example.com/article?private",
        })).status,
      ).toBe("pass");
      expect(
        (yield* usage(robots("User-agent: *\nContent-Usage: /article~?q=~value$ train-ai=n"), {
          url: "https://example.com/article%7E?q=%7Evalue",
        })).status,
      ).toBe("pass");
    }),
  );

  it.effect("legacy Content-Signal receives partial credit only", () =>
    Effect.gen(function* () {
      const item = yield* usage(robots("User-agent: *\nContent-Signal: ai-train=yes, search=yes"));
      expect(item.status).toBe("partial");
      expect(item.score).toBeGreaterThan(0);
      expect(item.score).toBeLessThan(item.max_score);
    }),
  );

  it.effect("a valid current directive takes precedence over legacy syntax", () =>
    Effect.gen(function* () {
      const item = yield* usage(
        robots("User-agent: *\nContent-Signal: ai-train=yes\nContent-Usage: train-ai=n\n"),
      );
      expect(item.status).toBe("pass");
      expect(item.score).toBe(item.max_score);
    }),
  );
});

describe("hostile input", () => {
  it.effect("reads a robots.txt with many user-agent lines and Content-Usage rules", () =>
    Effect.gen(function* () {
      const body = `${Str.repeat("User-agent: a\n", 300)}${Str.repeat("Content-Usage: /x train-ai=n\n", 200)}`;
      const item = yield* usage(robots(body));
      expect(item.status).toBe("fail");
    }),
  );

  it.effect(
    "reads a robots.txt with many user-agent lines and Content-Usage rules in linear time",
    () =>
      Effect.gen(function* () {
        const body = (size: number): string =>
          `${Str.repeat("User-agent: a\n", 3 * size)}${Str.repeat("Content-Usage: /x train-ai=n\n", 2 * size)}`;
        yield* expectLinearTimeEffect((scale) => usage(robots(body(1_250 * scale))));
      }),
    scalingTestOptions,
  );

  it.effect("reads a meta tag with many content and name attributes", () =>
    Effect.gen(function* () {
      const page = `<html><head><meta ${Str.repeat('content="noindex" ', 500)}${Str.repeat('name="robots" ', 500)}></head></html>`;
      const item = yield* checkpoint("1.5", robots(), { html: page });
      expect(item.status).toBe("fail");
    }),
  );

  it.effect(
    "reads a meta tag with many content and name attributes in linear time",
    () =>
      Effect.gen(function* () {
        const page = (size: number): string =>
          `<html><head><meta ${Str.repeat('content="noindex" ', size)}${Str.repeat('name="robots" ', size)}></head></html>`;
        yield* expectLinearTimeEffect((scale) =>
          checkpoint("1.5", robots(), { html: page(1_875 * scale) }),
        );
      }),
    scalingTestOptions,
  );
});
