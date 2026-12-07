/**
 * The structured data part of `test/isagentready/scanning/checkers/reason_code_test.exs`:
 * every fail and partial checkpoint has a snake_case `reason_code` and a JSON
 * object in `observed`. A pass or skip checkpoint has no reason code.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import type { FetcherShape } from "../../../src/fetcher.ts";
import { isJsonObject } from "../../../src/json.ts";
import { makeStubFetcher, page } from "../../support/stub-fetcher.ts";
import { check } from "./support.ts";

const reasonCodePattern = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

const richHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<title>Example Store</title>
<meta name="robots" content="noindex, nofollow">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":""}</script>
<script type="application/ld+json">{ broken json</script>
</head>
<body>
<h3>Skipped heading levels</h3>
<h1>One</h1><h1>Two</h1>
<img src="/a.png"><img src="/b.png">
<a href="/x">click here</a><a href="/y">read more</a><a href="/cart">cart</a><a href="/checkout">checkout</a>
<a href="/pricing">Pricing</a>
<form action="/checkout" method="post"><input name="email" type="email"><input name="card"><button></button></form>
<div onclick="go()">Fake button</div>
<div role="tab">tab</div>
<div aria-hidden="true"><a href="/z">hidden link</a></div>
<script src="/app.js"></script>
</body>
</html>
`;

const shellHtml =
  '<!DOCTYPE html><html><head></head><body><div id="root"></div><script src="/a.js"></script></body></html>';

const htmlShell = '<!DOCTYPE html><html><body><div id="app"></div></body></html>';

/** `EmptyFetcher`: every request fails with `:not_found`. */
const emptyFetcher = (): FetcherShape => makeStubFetcher().fetcher;

/** `BrokenFilesFetcher`: every page is the same HTML shell at the home page URL. */
const brokenFilesFetcher = (): FetcherShape => {
  const shell = page(htmlShell, { headers: { "content-type": "text/html" } });
  return makeStubFetcher({
    pageSameOrigin: {
      "https://example.com/about": shell,
      "https://example.com/contact": shell,
      "https://example.com/privacy": shell,
      "https://example.com/pricing": shell,
      "https://example.com/x": shell,
    },
  }).fetcher;
};

type Scenario = readonly [string, string, FetcherShape];

const scenarios = (): ReadonlyArray<readonly [string, ReadonlyArray<Checkpoint>]> => {
  const cases: ReadonlyArray<Scenario> = [
    ["empty fetcher, rich page", richHtml, emptyFetcher()],
    ["empty fetcher, app shell", shellHtml, emptyFetcher()],
    ["broken files, rich page", richHtml, brokenFilesFetcher()],
    ["broken files, app shell", shellHtml, brokenFilesFetcher()],
  ];
  return Arr.map(cases, ([name, html, fetcher]) => [
    name,
    check("https://example.com", html, fetcher).checkpoints,
  ]);
};

describe("checker output", () => {
  it("every fail and partial checkpoint has a snake_case reason_code and a JSON map", () => {
    for (const [name, checkpoints] of scenarios()) {
      for (const item of checkpoints) {
        if (item.status === "fail" || item.status === "partial") {
          expect([name, item.id, reasonCodePattern.test(item.reason_code ?? "")]).toEqual([
            name,
            item.id,
            true,
          ]);
          expect([name, item.id, isJsonObject(item.observed ?? {})]).toEqual([name, item.id, true]);
        }
      }
    }
  });

  it("pass and skip checkpoints carry no reason_code", () => {
    for (const [name, checkpoints] of scenarios()) {
      for (const item of checkpoints) {
        if (item.status === "pass" || item.status === "skip") {
          expect([name, item.id, item.reason_code ?? null]).toEqual([name, item.id, null]);
        }
      }
    }
  });

  it("the scenarios produce fail and partial results", () => {
    const failing = Arr.flatMap(scenarios(), ([, checkpoints]) =>
      Arr.filter(checkpoints, (item) => item.status === "fail" || item.status === "partial"),
    );
    expect(failing.length).toBeGreaterThan(0);
    // The broken files are the home page shell, so each trust page is a soft 404.
    const trust = Arr.findFirst(scenarios()[2]?.[1] ?? [], (item) => item.id === "2.9");
    expect(trust._tag === "Some" ? trust.value.reason_code : undefined).toBe("trust_pages_missing");
  });
});
