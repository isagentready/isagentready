/**
 * The page target of the scanner: a checker gives only the checkpoints with
 * the scope `page` (docs/architecture/page-scans.md), with the result that
 * the site target gives for the same page, and probes no origin location.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import type { Checker, CheckerInput, ScanTarget } from "../src/checker.ts";
import type { CategoryResult } from "../src/checkpoint.ts";
import { semanticsChecker } from "../src/checkers/semantics.ts";
import { securityChecker } from "../src/checkers/security.ts";
import { structuredDataChecker } from "../src/checkers/structured-data.ts";
import type { Headers } from "../src/fetcher.ts";
import { checkerRules202701, version202701 } from "../src/methodology-2027-01.ts";
import { runScan, scan, type ScanOptions } from "../src/scanner.ts";
import { makeStubFetcher, page } from "./support/stub-fetcher.ts";

const url = "https://example.com/docs/start";

const guide = `<!DOCTYPE html><html lang="en"><head><title>Start with the example</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"TechArticle","headline":"Start","author":{"@type":"Person","name":"A. Writer"},"publisher":{"@type":"Organization","name":"Example","url":"https://example.com"}}</script>
</head><body><header><nav><a href="/docs">Docs</a><a href="/about">About</a><a href="/contact">Contact</a><a href="/privacy">Privacy</a></nav></header>
<main><article><h1>Start</h1><h2>Install</h2><p>Install the package and run the command.</p><img src="a.png">
<form action="/search"><input name="q"><button></button></form></article></main></body></html>`;

const webMcpForm = `<!DOCTYPE html><html><head><title>Tool</title></head><body><main><h1>Tool</h1>
<form toolname="search_docs" tooldescription="Search the docs" toolautosubmit action="/search"><input name="q" toolparamdescription="Query"></form></main></body></html>`;

interface Fixture {
  readonly name: string;
  readonly html: string;
  readonly headers: Headers;
  readonly status: number;
}

const fixtures: ReadonlyArray<Fixture> = [
  { name: "a guide with JSON-LD", html: guide, headers: {}, status: 200 },
  {
    name: "a page with a WebMCP form and security headers",
    html: webMcpForm,
    headers: {
      "strict-transport-security": "max-age=31536000; includeSubDomains",
      "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
    status: 200,
  },
  {
    name: "a page that asks for credentials",
    html: "<h1>Sign in</h1>",
    headers: { "www-authenticate": "Bearer" },
    status: 401,
  },
  { name: "an empty page", html: "", headers: {}, status: 0 },
];

/** A 4.1 result with a WebMCP signal: 5.11 reads it. An API surface and an endpoint: 5.7 reads them. */
const completed: ReadonlyArray<CategoryResult> = [
  {
    category: "agent_protocols",
    score: 5,
    max_score: 5,
    checkpoints: [
      { id: "4.1", name: "WebMCP", status: "pass", score: 5, max_score: 5, details: "found" },
    ],
  },
];

const inputOf = (
  fixture: Fixture,
  target: ScanTarget | undefined,
  finalUrl = url,
): CheckerInput => ({
  url: finalUrl,
  requestedUrl: finalUrl,
  finalUrl,
  html: fixture.html,
  headers: fixture.headers,
  pageStatus: fixture.status,
  surfaces: ["website", "api"],
  apiEndpoint: "https://example.com/api/items",
  fetchResult: { final_url: finalUrl, original_url: finalUrl, redirect_chain: [], ssl_valid: true },
  completed,
  rules: checkerRules202701,
  ...(target === undefined ? {} : { target }),
});

const run = (checker: Checker, fixture: Fixture, target?: ScanTarget, finalUrl?: string) =>
  Effect.gen(function* () {
    const stub = makeStubFetcher();
    const result = yield* checker
      .check(inputOf(fixture, target, finalUrl))
      .pipe(Effect.provide(stub.layer));
    return { result, calls: stub.calls };
  });

/** The checkpoints of the version in a category, or only those with the scope `page`. */
const idsOf = (category: CategoryResult["category"], target?: "page"): ReadonlyArray<string> =>
  Arr.flatMap(version202701.checkpoints, ({ id, evidence, scope }) =>
    evidence === category && (target === undefined || scope === target) ? [id] : [],
  );

const sortedIds = (result: CategoryResult): ReadonlyArray<string> =>
  Arr.sort(
    Arr.map(result.checkpoints, ({ id }) => id),
    Order.String,
  );

const sum = (result: CategoryResult, key: "score" | "max_score"): number =>
  Arr.reduce(result.checkpoints, 0, (total, checkpoint) => total + checkpoint[key]);

const checkers: ReadonlyArray<Checker> = [semanticsChecker, structuredDataChecker, securityChecker];

describe.each(Arr.map(checkers, (checker) => ({ category: checker.category, checker })))(
  "the page target of $category",
  ({ category, checker }) => {
    it.effect.each(fixtures)("gives the page checkpoints of $name", (fixture) =>
      Effect.gen(function* () {
        const ids = idsOf(category, "page");
        const { result, calls } = yield* run(checker, fixture, "page");
        const site = yield* run(checker, fixture, "site");
        expect(sortedIds(result)).toEqual(Arr.sort(ids, Order.String));
        expect(result.checkpoints).toEqual(
          Arr.filter(site.result.checkpoints, ({ id }) => Arr.contains(ids, id)),
        );
        expect(result.score).toBe(sum(result, "score"));
        expect(result.max_score).toBe(sum(result, "max_score"));
        expect(calls).toEqual([]);
      }),
    );

    it.effect.each(fixtures)("scans a site without a target for $name", (fixture) =>
      Effect.gen(function* () {
        const byDefault = yield* run(checker, fixture);
        const site = yield* run(checker, fixture, "site");
        expect(byDefault).toEqual(site);
        expect(sortedIds(site.result)).toEqual(Arr.sort(idsOf(category), Order.String));
      }),
    );
  },
);

describe("the trust pages of a localized home page", () => {
  it.effect("are read for a site target and not for a page target", () =>
    Effect.gen(function* () {
      const fixture: Fixture = {
        name: "a localized home page",
        html: guide,
        headers: {},
        status: 200,
      };
      const localized = "https://example.com/en/";
      const site = yield* run(structuredDataChecker, fixture, "site", localized);
      const pageRun = yield* run(structuredDataChecker, fixture, "page", localized);
      expect(Arr.map(site.calls, (call) => call.url)).toEqual(
        expect.arrayContaining([
          "https://example.com/about",
          "https://example.com/contact",
          "https://example.com/privacy",
        ]),
      );
      expect(pageRun.calls).toEqual([]);
    }),
  );
});

describe("the target of a scan", () => {
  it.effect("is the site for a scan with a score, also when the options hold a page target", () =>
    Effect.gen(function* () {
      const options: ScanOptions = { methodologyVersion: "2027-01", target: "page" };
      const stub = makeStubFetcher({ page: { [url]: page(guide, { final_url: url }) } });
      const withPage = yield* scan(url, options).pipe(Effect.provide(stub.layer));
      const withoutTarget = yield* scan(url, { methodologyVersion: "2027-01" }).pipe(
        Effect.provide(stub.layer),
      );
      expect(withPage).toEqual(withoutTarget);
      expect(withPage.headline?.outcome.status).toBe("scored");
    }),
  );

  it.effect.each([
    { target: undefined, expected: "site" },
    { target: "site" as const, expected: "site" },
    { target: "page" as const, expected: "page" },
  ])("gives the target $expected to each checker for $target", ({ target, expected }) =>
    Effect.gen(function* () {
      const seen: Array<CheckerInput["target"]> = [];
      const recording: Checker = {
        category: "semantics",
        check: (input) =>
          Effect.sync(() => {
            seen.push(input.target);
            return { category: "semantics", score: 0, max_score: 0, checkpoints: [] };
          }),
      };
      const stub = makeStubFetcher({ page: { [url]: page(guide, { final_url: url }) } });
      yield* runScan(url, {
        methodologyVersion: "2027-01",
        checkers: [recording],
        trainingExposure: { check: () => Effect.succeed({ checks: [], summary: "" }) },
        ...(target === undefined ? {} : { target }),
      }).pipe(Effect.provide(stub.layer));
      expect(seen).toEqual([expected]);
    }),
  );
});
