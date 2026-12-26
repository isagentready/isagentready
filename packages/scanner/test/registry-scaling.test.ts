/**
 * Each checker of the registry takes linear time in the size of the page:
 * `expectLinearTimeEffect` of `lib/test-support/src/scaling.ts` compares the CPU time of a
 * run on a page of about 64 KB with a run on a page 16 times as large.
 *
 * Each other request of the checker gets a small answer of a hostile site, so
 * only the page grows. The page repeats a block with the markup that the
 * checkers read: links, forms, headings, JSON-LD, images, buttons and code.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { Checker, CheckerInput } from "../src/checker.ts";
import { trainingExposureChecker } from "../src/checkers/training-exposure.ts";
import { defaultCheckers } from "../src/scanner.ts";
import { type HostileSite, hostileFetcher } from "./registry/hostile.ts";
import { expectLinearTimeEffect, scalingTestOptions } from "@isagentready/test-support/scaling";
import { elixirCheckerRules } from "../src/checker-rules.ts";

const block = (index: number): string =>
  `<section><h2>Part ${index}</h2><p>Text with a <a href="/docs/${index}">docs link</a> and <a href="/cart">cart</a>.</p>` +
  `<form action="/search" toolname="find${index}"><label for="q${index}">Find</label><input id="q${index}" name="q" type="search"></form>` +
  `<img src="/i${index}.png" alt=""><button></button><pre><code class="language-js">npm install x${index}</code></pre>` +
  `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"P${index}"}</script>` +
  `<div role="tab" aria-selected="true">Tab</div></section>`;

const page = (blocks: number): string =>
  `<!DOCTYPE html><html lang="en"><head><title>Scaling</title></head><body><main><h1>Scaling</h1>${Arr.join(
    Arr.makeBy(blocks, block),
    "",
  )}</main></body></html>`;

const site: HostileSite = { name: "scaling", text: (slot) => slot };

const inputOf = (html: string): CheckerInput => ({
  url: "https://example.com",
  requestedUrl: "https://example.com",
  finalUrl: "https://example.com",
  html,
  headers: { "content-type": "text/html" },
  pageStatus: 200,
  surfaces: ["website", "api", "auth", "mcp", "commerce"],
  apiEndpoint: "https://example.com/api",
  fetchResult: {
    final_url: "https://example.com",
    original_url: "https://example.com",
    redirect_chain: [],
    ssl_valid: true,
  },
  completed: [],
  rules: elixirCheckerRules("2026-10-30"),
});

const scored = defaultCheckers;

/** The checker on a page of `blocks` blocks, with a small answer to every other request. */
const checkerRun =
  (checker: Checker) =>
  (blocks: number): Effect.Effect<unknown> =>
    checker.check(inputOf(page(blocks))).pipe(Effect.provide(hostileFetcher(site)));

describe("each checker takes linear time in the size of the page", () => {
  // 128 blocks are about 64 KB, 16 times that is about 1 MB.
  for (const checker of scored) {
    it.effect(
      checker.category,
      () => expectLinearTimeEffect((scale) => checkerRun(checker)(128 * scale)),
      { ...scalingTestOptions, timeout: 300_000 },
    );
  }

  it.effect(
    "training_exposure",
    () =>
      expectLinearTimeEffect((scale) =>
        trainingExposureChecker
          .check({
            url: "https://example.com",
            html: page(128 * scale),
            headers: {},
            includeCommonCrawl: false,
            rules: elixirCheckerRules("2026-10-30"),
          })
          .pipe(Effect.provide(hostileFetcher(site))),
      ),
    { ...scalingTestOptions, timeout: 300_000 },
  );

  it("the large page is close to the body limit of the fetcher", () => {
    expect(page(128 * 16).length).toBeGreaterThan(1_000_000);
  });
});
