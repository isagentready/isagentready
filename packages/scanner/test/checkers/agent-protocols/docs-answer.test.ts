import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import {
  docsAnswer,
  docsAnswerCheckpoint,
  probeDocsPages,
} from "../../../src/checkers/agent-protocols/docs-answer.ts";
import type { DocsPage } from "../../../src/checkers/agent-protocols/module.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import type { FetcherOperation, PageResult } from "../../../src/fetcher.ts";
import { makeStubFetcher, page } from "../../support/stub-fetcher.ts";
import { repeat } from "../../support/text.ts";
import { checkpointWith } from "./fixtures.ts";

const site = "https://example.com/";
const docs = "https://example.com/docs";
const long = repeat("This guide explains each endpoint, its parameters and its errors. ", 12);

const pageAt = (url: string, html: string, status = 200): PageResult =>
  page(html, { status, final_url: url });

const goodPage = (links = ""): string =>
  `<html><body><main><h1>Docs</h1><h2>Quick start</h2><p>${long}</p>\n<pre><code class="language-bash">curl https://api.example.com/v1/items</code></pre>\n${links}</main></body></html>\n`;

const passedLink = checkpointWith({ id: "4.24", status: "pass", evidence: { link: docs } });

interface Probed {
  readonly pages: ReadonlyArray<DocsPage>;
  readonly calls: ReadonlyArray<{ readonly operation: string; readonly url: string }>;
}

/** Runs the probe with same-site fetches (the scan fetcher) or same-origin fetches only. */
const probe = (
  docsUrl: string | null,
  pages: Readonly<Record<string, PageResult>>,
  mode: "same-site" | "same-origin" = "same-origin",
): Effect.Effect<Probed> => {
  const unsupported: ReadonlyArray<FetcherOperation> =
    mode === "same-origin" ? ["fetchPageSameSite"] : [];
  const stub = makeStubFetcher({ page: pages, unsupported });
  return probeDocsPages(docsUrl, site).pipe(
    Effect.provide(stub.layer),
    Effect.map((found) => ({
      pages: found,
      calls: stub.calls,
    })),
  );
};

const check = (
  pages: Readonly<Record<string, PageResult>>,
  docsLink: Checkpoint | null = passedLink,
): Effect.Effect<Checkpoint> =>
  Effect.map(probe(docs, pages), ({ pages: found }) => docsAnswer.checkpoint(docsLink, found));

describe("DocsAnswer (4.30)", () => {
  it.effect("informational docs are measured independently of API discovery", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check(
        { [docs]: pageAt(docs, goodPage()) },
        checkpointWith({ id: "4.24", status: "skip" }),
      );

      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.score).toBe(10);
      expect(checkpoint.observed).toMatchObject({ code_ratio: 1, answering_pages: 1 });
      expect(checkpoint.evidence).toEqual({
        verification_scope: "sampled_html_structure_and_code_tags",
        factual_answers: "unknown",
        task_success: "unknown",
      });
      expect(checkpoint.details_bindings).toEqual({
        answering: "1",
        sampled: "1",
        code_ratio: "1.0",
      });
    }),
  );

  it.effect("every sampled code block needs a nonempty language tag for full coverage", () =>
    Effect.gen(function* () {
      for (const extra of ["<pre>untagged</pre>", '<pre data-lang="">empty</pre>']) {
        const checkpoint = yield* check({ [docs]: pageAt(docs, goodPage() + extra) });

        expect(checkpoint.status).toBe("partial");
        expect(checkpoint.score).toBe(5);
        expect(checkpoint.reason_code).toBe("docs_code_not_language_tagged");
        expect(checkpoint.observed).toMatchObject({ code_ratio: 0.5 });
        expect(checkpoint.details_bindings).toMatchObject({ code_ratio: "0.5" });
      }

      expect((yield* check({ [docs]: pageAt(docs, goodPage()) })).status).toBe("pass");
    }),
  );

  it("rounds the code ratio as Float.round/2 and prints it as an Elixir float", () => {
    const pageWith = (tagged: number, untagged: number): DocsPage => ({
      url: docs,
      status: 200,
      html: `<h1>a</h1><h2>b</h2><p>${long}</p>${repeat('<pre data-language="go">x</pre>', tagged)}${repeat("<pre>x</pre>", untagged)}`,
    });

    expect(docsAnswerCheckpoint(passedLink, [pageWith(1, 2)]).details_bindings).toMatchObject({
      code_ratio: "0.33",
    });
    expect(docsAnswerCheckpoint(passedLink, [pageWith(2, 1)]).observed).toMatchObject({
      code_ratio: 0.67,
    });
    // 3 / 40 is 0.07499999... as a double, so half up gives 0.07.
    expect(docsAnswerCheckpoint(passedLink, [pageWith(3, 37)]).observed).toMatchObject({
      code_ratio: 0.07,
    });
    expect(docsAnswerCheckpoint(passedLink, [pageWith(1, 7)]).observed).toMatchObject({
      code_ratio: 0.13,
    });
  });

  it("skips when 4.24 found no docs link", () => {
    const checkpoint = docsAnswer.checkpoint(checkpointWith({ id: "4.24", status: "fail" }), []);

    expect(checkpoint.id).toBe("4.30");
    expect(checkpoint.status).toBe("skip");
    expect(checkpoint.max_score).toBe(0);
    expect(checkpoint.details_bindings).toEqual({ skip_reason: "docs_link_not_found" });
    expect(checkpoint.evidence).toEqual({ skip_reason: "docs_link_not_found" });
    expect(docsAnswer.checkpoint(null, []).details_bindings).toEqual({
      skip_reason: "docs_link_not_found",
    });
  });

  it.effect("fetches the docs link and up to two linked docs pages", () =>
    Effect.gen(function* () {
      const { pages } = yield* probe(docs, {
        [docs]: pageAt(
          docs,
          goodPage(
            '<a href="/docs/auth">Auth</a><a href="/docs/errors">Errors</a><a href="/docs/rate">Rate</a><a href="/blog">Blog</a>',
          ),
        ),
        "https://example.com/docs/auth": pageAt("https://example.com/docs/auth", goodPage()),
        "https://example.com/docs/errors": pageAt("https://example.com/docs/errors", goodPage()),
      });

      expect(Arr.map(pages, (found) => found.url)).toEqual([
        docs,
        "https://example.com/docs/auth",
        "https://example.com/docs/errors",
      ]);

      const checkpoint = docsAnswer.checkpoint(passedLink, pages);
      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.score).toBe(10);
      expect(checkpoint.reason_code).toBeNull();
      expect(checkpoint.observed).toMatchObject({ code_ratio: 1 });
      expect(checkpoint.recommendation).toBeNull();
    }),
  );

  it.effect("skips the page itself, other paths, assets, queries and fragments", () =>
    Effect.gen(function* () {
      const { pages } = yield* probe(docs, {
        [docs]: pageAt(
          docs,
          goodPage(
            '<a href="/docs/">Self</a><a href="/docs#x">Self</a><a href="/docs/logo.PNG">Logo</a><a href="/docsearch">Other</a><a href="https://other.example/docs/x">Other host</a><a href="/docs/a?x=1#y">A</a><a href="/docs/a">A again</a>',
          ),
        ),
        "https://example.com/docs/a": pageAt("https://example.com/docs/a", goodPage()),
      });

      expect(Arr.map(pages, (found) => found.url)).toEqual([docs, "https://example.com/docs/a"]);
    }),
  );

  it.effect("reads a docs host of the same site and follows links on the final docs host", () =>
    Effect.gen(function* () {
      const { pages, calls } = yield* probe(
        docs,
        {
          [docs]: pageAt("https://docs.example.com/", goodPage('<a href="/guides/auth">Auth</a>')),
          "https://docs.example.com/guides/auth": pageAt(
            "https://docs.example.com/guides/auth",
            goodPage(),
          ),
        },
        "same-site",
      );

      expect(Arr.map(pages, (found) => found.url)).toEqual([
        "https://docs.example.com/",
        "https://docs.example.com/guides/auth",
      ]);
      expect(calls).toEqual([
        { operation: "fetchPageSameSite", url: docs },
        { operation: "fetchPageSameSite", url: "https://docs.example.com/guides/auth" },
      ]);
    }),
  );

  it.effect("follows SDK and CLI links first, on any path of a docs host", () =>
    Effect.gen(function* () {
      const docsUrl = "https://docs.example.com/development";
      const links =
        '<a href="/development/a">A</a><a href="/development/b">B</a><a href="/sdks">SDKs</a><a href="/cli">CLI</a>';
      const { pages } = yield* probe(
        docsUrl,
        {
          [docsUrl]: pageAt(docsUrl, goodPage(links)),
          "https://docs.example.com/sdks": pageAt("https://docs.example.com/sdks", goodPage()),
          "https://docs.example.com/cli": pageAt("https://docs.example.com/cli", goodPage()),
        },
        "same-site",
      );

      expect(Arr.map(pages, (found) => found.url)).toEqual([
        docsUrl,
        "https://docs.example.com/sdks",
        "https://docs.example.com/cli",
      ]);
    }),
  );

  it.effect("reads no docs URL on another site", () =>
    Effect.gen(function* () {
      for (const mode of ["same-site", "same-origin"] as const) {
        const { pages, calls } = yield* probe("https://docs.other.example/", {}, mode);
        expect(pages).toEqual([]);
        expect(calls).toEqual([]);
      }
      expect((yield* probe(null, {})).pages).toEqual([]);
    }),
  );

  it.effect("reads nothing without a page fetch", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        page: { [docs]: pageAt(docs, goodPage()) },
        unsupported: ["fetchPageSameSite", "fetchPageSameOrigin"],
      });
      const pages = yield* probeDocsPages(docs, site).pipe(Effect.provide(stub.layer));

      expect(pages).toEqual([]);
      expect(stub.calls).toEqual([]);
    }),
  );

  it.effect("is partial when the code blocks have no language tag", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({
        [docs]: pageAt(
          docs,
          `<html><body><h1>Docs</h1><h2>Start</h2><p>${long}</p><pre>curl x</pre><pre>npm i</pre></body></html>`,
        ),
      });

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBe(5);
      expect(checkpoint.reason_code).toBe("docs_code_not_language_tagged");
      expect(checkpoint.observed).toMatchObject({ code_ratio: 0 });
      expect(checkpoint.details_bindings).toMatchObject({ code_ratio: "0.0" });
    }),
  );

  it.effect("counts data-lang and data-language as a language tag", () =>
    Effect.gen(function* () {
      for (const block of ['<pre data-lang="js">x()</pre>', '<pre data-language="c++">x</pre>']) {
        const checkpoint = yield* check({
          [docs]: pageAt(
            docs,
            `<html><body><h1>Docs</h1><h2>Start</h2><p>${long}</p>${block}</body></html>`,
          ),
        });
        expect(checkpoint.status).toBe("pass");
      }
    }),
  );

  it.effect("is partial when only some pages answer", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({
        [docs]: pageAt(docs, goodPage('<a href="/docs/empty">Empty</a>')),
        "https://example.com/docs/empty": pageAt("https://example.com/docs/empty", "<h1>x</h1>"),
      });

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.reason_code).toBe("docs_pages_partly_answering");
      expect(checkpoint.details_bindings).toMatchObject({ answering: "1", sampled: "2" });
    }),
  );

  it.effect("fails on a docs page that renders no text without JavaScript", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({
        [docs]: pageAt(
          docs,
          '<html><body><div id="root"></div><script src="/app.js"></script></body></html>',
        ),
      });

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.score).toBe(0);
      expect(checkpoint.max_score).toBe(10);
      expect(checkpoint.reason_code).toBe("docs_pages_not_answering");
      expect(checkpoint.observed).toMatchObject({
        pages: [{ text_length: 0, headings: 0, pre_blocks: 0, tagged_pre_blocks: 0 }],
        code_ratio: null,
      });
      expect(checkpoint.details_bindings).toMatchObject({ code_ratio: "none" });
    }),
  );

  it.effect("fails when the docs link does not answer with HTTP 200", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({ [docs]: pageAt(docs, "Not found", 404) });

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.observed).toMatchObject({ pages: [{ http_status: 404 }] });
    }),
  );

  it.effect("fails when the docs fetch did not finish", () =>
    Effect.gen(function* () {
      const checkpoint = yield* check({});

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.reason_code).toBe("docs_pages_not_answering");
      expect(checkpoint.observed).toMatchObject({ pages: [{ url: docs, http_status: null }] });
    }),
  );

  it("counts headings and readable text at the limits", () => {
    const text = (size: number): string => repeat("a", size);
    const at = (html: string): Checkpoint =>
      docsAnswerCheckpoint(passedLink, [{ url: docs, status: 200, html }]);

    // The visible text is "x z " and the run of a: 4 characters more.
    expect(at(`<h1>x</h1><H3 class="y">z</H3><p>${text(496)}</p>`).status).toBe("pass");
    expect(at(`<h1>x</h1><h3>z</h3><p>${text(495)}</p>`).status).toBe("fail");
    expect(at(`<h1>x</h1><h4>z</h4><p>${text(500)}</p>`).status).toBe("fail");
    expect(at(`<h1>x</h1><h2>z</h2><p>${text(500)}</p>`).status).toBe("pass");
  });

  describe("machine contract docs links", () => {
    it.effect("skips a service-doc link to a JSON contract without a fetch", () =>
      Effect.gen(function* () {
        const { pages, calls } = yield* probe("https://example.com/openapi.json", {});

        expect(pages).toEqual([]);
        expect(calls).toEqual([]);

        const checkpoint = docsAnswer.checkpoint(passedLink, pages);
        expect(checkpoint.status).toBe("skip");
        expect(checkpoint.max_score).toBe(0);
        expect(checkpoint.details_bindings).toEqual({ skip_reason: "docs_link_not_a_page" });
      }),
    );

    it.effect("skips when the docs link answers with a contract body", () =>
      Effect.gen(function* () {
        for (const body of ['{"openapi": "3.1.0", "paths": {}}', "\n openapi : 3.1.0\n", "[1]"]) {
          const checkpoint = yield* check({ [docs]: pageAt(docs, body) });
          expect(checkpoint.status).toBe("skip");
          expect(checkpoint.details_bindings).toEqual({ skip_reason: "docs_link_not_a_page" });
        }
      }),
    );
  });

  it("splits classes as String.split/1: a no-break space joins two words", () => {
    const html = `<h1>a</h1><h2>b</h2><p>${long}</p><pre><code class="x\u00a0language-bash">ls</code></pre>`;
    const checkpoint = docsAnswerCheckpoint(passedLink, [{ url: docs, status: 200, html }]);

    expect(checkpoint.status).toBe("partial");
    expect(checkpoint.reason_code).toBe("docs_code_not_language_tagged");
    expect(checkpoint.details_bindings).toMatchObject({ code_ratio: "0.0" });

    const tagged = docsAnswerCheckpoint(passedLink, [
      { url: docs, status: 200, html: Str.replace(html, "\u00a0", "\u2003") },
    ]);
    expect(tagged.status).toBe("pass");
  });

  it.effect("follows any path from a docs link at the site root", () =>
    Effect.gen(function* () {
      const root = "https://example.com/";
      const { pages } = yield* probe(root, {
        [root]: pageAt(root, goodPage('<a href="/guide/x">Guide</a>')),
        "https://example.com/guide/x": pageAt("https://example.com/guide/x", goodPage()),
      });

      expect(Arr.map(pages, (found) => found.url)).toEqual([root, "https://example.com/guide/x"]);
    }),
  );

  it.effect("follows any path on a docs host and skips an uppercase contract body", () =>
    Effect.gen(function* () {
      const docsHost = "https://developers.example.com/start";
      const { pages } = yield* probe(docsHost, {
        [docsHost]: pageAt(docsHost, goodPage('<a href="/other">Other</a>')),
        "https://developers.example.com/other": pageAt(
          "https://developers.example.com/other",
          goodPage(),
        ),
      });
      expect(pages.length).toBe(2);

      const checkpoint = yield* check({ [docs]: pageAt(docs, "OpenAPI: 3.1.0") });
      expect(checkpoint.status).toBe("skip");
    }),
  );
});
