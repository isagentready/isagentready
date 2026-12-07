/** Port of `test/isagentready/scanning/checkers/structured_data/applicability_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { JsonValue } from "../../../src/json.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";
import { check, checkpoint, checkpointOf, json, pageHtml as page, schema } from "./support.ts";

describe("checkpoint 2.3 primary page schema", () => {
  it("generic marketing homepages skip even with Organization and WebSite schemas", () => {
    const html = page(
      [
        schema("Organization", { name: "Acme", url: "https://example.com" }),
        schema("WebSite", { name: "Acme", url: "https://example.com" }),
      ],
      "<main><h1>Build better software</h1><p>Acme helps teams work together.</p></main>",
    );
    const item = checkpoint("https://example.com", html, "2.3");
    expect([item.status, item.max_score]).toEqual(["skip", 0]);
  });

  it("an editorial page fails when its schema describes a different primary surface", () => {
    const html = page(
      [schema("Product", { name: "Unrelated widget" })],
      `<meta property="og:type" content="article">
<article><h1>How agents use the web</h1><p>${Str.repeat("Editorial copy. ", 12)}</p></article>
`,
    );
    const item = checkpoint("https://example.com/articles/agents", html, "2.3");
    expect([item.status, item.score, item.max_score, item.reason_code]).toEqual([
      "fail",
      0,
      20,
      "high_value_schema_missing",
    ]);
    expect(item.observed).toEqual({ surface: "editorial", types: [] });
    expect(item.recommendation_bindings).toEqual({
      types: "Article or NewsArticle or BlogPosting",
      missing_props: "",
    });
  });

  it("a valid Article schema passes on an editorial page", () => {
    const html = page(
      [schema("Article", { headline: "How agents use the web" })],
      "<article><h1>How agents use the web</h1><p>Useful editorial copy.</p></article>",
    );
    const item = checkpoint("https://example.com/articles/agents", html, "2.3");
    expect([item.status, item.score]).toEqual(["pass", 20]);
  });

  it("a product page requires Product rather than an unrelated Article schema", () => {
    const html = page(
      [schema("Article", { headline: "Widget announcement" })],
      '<meta property="og:type" content="product"><main><h1>Widget</h1></main>',
    );
    const item = checkpoint("https://example.com/products/widget", html, "2.3");
    expect([item.status, item.score, item.max_score]).toEqual(["fail", 0, 20]);
    expect(item.details_bindings).toEqual({ surface: "product", types: "" });
  });

  it("valid Product, LocalBusiness, and Service primary schemas pass", () => {
    const cases: ReadonlyArray<readonly [string, Readonly<Record<string, JsonValue>>]> = [
      ["https://example.com/products/widget", schema("Product", { name: "Widget" })],
      [
        "https://example.com/locations/amsterdam",
        schema("LocalBusiness", { name: "Acme Amsterdam", address: "Main Street" }),
      ],
      ["https://example.com/services/audit", schema("Service", { name: "Agent audit" })],
    ];
    for (const [url, entity] of cases) {
      const item = checkpoint(url, page([{ ...entity, url }]), "2.3");
      expect([url, item.status, item.score]).toEqual([url, "pass", 20]);
    }
  });

  it("an incomplete matching primary schema does not pass", () => {
    const html = page(
      [schema("Article", { headline: "   " })],
      '<meta property="og:type" content="article"><main><h1>Article</h1></main>',
    );
    const item = checkpoint("https://example.com/articles/post", html, "2.3");
    expect(item.status).not.toBe("pass");
    expect([item.status, item.score, item.reason_code]).toEqual([
      "partial",
      10,
      "high_value_schema_incomplete",
    ]);
    expect(item.recommendation_bindings).toEqual({
      types: "Article or NewsArticle or BlogPosting",
      missing_props: "Article needs headline",
    });
  });

  it("an unbound Article card does not turn a marketing homepage into an editorial page", () => {
    const article = schema("Article", {
      url: "https://example.com/blog/card",
      headline: "Related article",
      author: { "@type": "Person", name: "Jane Smith" },
    });
    const result = check(
      "https://example.com/",
      page([article], "<main><h1>Acme</h1><p>Company marketing page.</p></main>"),
    );
    expect([checkpointOf(result, "2.3")?.status, checkpointOf(result, "2.3")?.max_score]).toEqual([
      "skip",
      0,
    ]);
    expect([checkpointOf(result, "2.8")?.status, checkpointOf(result, "2.8")?.max_score]).toEqual([
      "skip",
      0,
    ]);
  });

  it("multiple unbound Product entities do not turn a listing into a product page", () => {
    const products = [
      schema("Product", { url: "https://example.com/products/one", name: "One" }),
      schema("Product", { url: "https://example.com/products/two", name: "Two" }),
    ];
    const html = page(
      products,
      "<main><h1>All products</h1><ul><li>One</li><li>Two</li></ul></main>",
    );
    const item = checkpoint("https://example.com/products", html, "2.3");
    expect([item.status, item.max_score]).toEqual(["skip", 0]);
  });

  it("a uniquely URL-bound primary entity establishes the page surface", () => {
    const article = schema("Article", {
      url: "https://example.com/articles/post",
      headline: "Bound article",
      author: { "@type": "Person", name: "Jane Smith" },
    });
    const result = check("https://example.com/articles/post", page([article]));
    expect(checkpointOf(result, "2.3")?.status).toBe("pass");
    expect(checkpointOf(result, "2.8")?.status).toBe("pass");
  });

  it("HTML-established editorial pages reject an Article explicitly bound elsewhere", () => {
    const article = schema("Article", {
      url: "https://example.com/other",
      headline: "Unrelated article",
      author: { "@type": "Person", name: "Jane Smith" },
    });
    const html = page(
      [article],
      '<meta property="og:type" content="article"><main><h1>Page article</h1></main>',
    );
    const result = check("https://example.com/post", html);
    const primary = checkpointOf(result, "2.3");
    const author = checkpointOf(result, "2.8");
    expect([primary?.status, primary?.score, primary?.max_score]).toEqual(["fail", 0, 20]);
    expect([author?.status, author?.score, author?.max_score]).toEqual(["fail", 0, 10]);
  });

  it("a page-bound incomplete Article cannot borrow properties from another Article", () => {
    const html = page(
      [
        schema("Article", { url: "https://example.com/post", headline: "   " }),
        schema("Article", {
          url: "https://example.com/other",
          headline: "Complete unrelated article",
        }),
      ],
      '<meta property="og:type" content="article"><main><h1>Page article</h1></main>',
    );
    const item = checkpoint("https://example.com/post", html, "2.3");
    expect([item.status, item.score, item.max_score]).toEqual(["partial", 10, 20]);
  });

  it("non-Schema.org vocabularies cannot earn primary schema or author credit", () => {
    const article = {
      "@context": "https://example.invalid/vocab",
      "@type": "Article",
      headline: "Foreign article",
      author: { "@type": "Person", name: "Jane Smith" },
    };
    const html = page(
      [article],
      '<meta property="og:type" content="article"><main><h1>Article</h1></main>',
    );
    const result = check("https://example.com/articles/post", html);
    expect([checkpointOf(result, "2.3")?.status, checkpointOf(result, "2.3")?.score]).toEqual([
      "fail",
      0,
    ]);
    expect([checkpointOf(result, "2.8")?.status, checkpointOf(result, "2.8")?.score]).toEqual([
      "fail",
      0,
    ]);
  });

  it("primary property shapes reject scalar names and meaningless addresses", () => {
    const productHtml = page(
      [schema("Product", { name: 123 })],
      '<meta property="og:type" content="product"><main><h1>Product</h1></main>',
    );
    expect(checkpoint("https://example.com/products/item", productHtml, "2.3").status).not.toBe(
      "pass",
    );
    const business = schema("LocalBusiness", {
      url: "https://example.com/locations/store",
      name: "Store",
      address: { "@type": "PostalAddress" },
    });
    expect(
      checkpoint("https://example.com/locations/store", page([business]), "2.3").status,
    ).not.toBe("pass");
  });

  it("accepts a PostalAddress with one usable part and other required value shapes", () => {
    const business = (address: JsonValue): string =>
      page([
        schema("LocalBusiness", {
          url: "https://example.com/locations/store",
          name: "Store",
          address,
        }),
      ]);
    expect(
      checkpoint(
        "https://example.com/locations/store",
        business({ "@type": "PostalAddress", postalCode: "1011 AB" }),
        "2.3",
      ).status,
    ).toBe("pass");
    expect(
      checkpoint(
        "https://example.com/locations/store",
        business({ "@type": "PostalAddress", postalCode: " " }),
        "2.3",
      ).status,
    ).toBe("partial");
    expect(checkpoint("https://example.com/locations/store", business("  "), "2.3").status).toBe(
      "partial",
    );
  });

  it("inherits a recognized Schema.org context into @graph entities", () => {
    const graph = {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Article",
          url: "https://example.com/articles/post",
          headline: "Inherited context",
          author: { "@type": "Person", name: "Jane Smith" },
        },
      ],
    };
    const result = check("https://example.com/articles/post", page([graph]));
    expect(checkpointOf(result, "2.3")?.status).toBe("pass");
    expect(checkpointOf(result, "2.8")?.status).toBe("pass");
  });

  it("flattens a valid top-level JSON-LD array and preserves member context", () => {
    const article = schema("Article", {
      url: "https://example.com/articles/post",
      headline: "Array article",
      author: { "@type": "Person", name: "Jane Smith" },
    });
    const html = `<!doctype html><html><head><script type="application/ld+json">${json([article])}</script></head><body><main><h1>Page</h1></main></body></html>`;
    const result = check("https://example.com/articles/post", html);
    expect(Arr.map(["2.1", "2.3", "2.8"], (id) => checkpointOf(result, id)?.status)).toEqual([
      "pass",
      "pass",
      "pass",
    ]);
  });

  it("supports mainEntityOfPage and page-level @id bindings", () => {
    const article = schema("Article", {
      mainEntityOfPage: { "@id": "https://example.com/articles/post" },
      headline: "Main entity",
    });
    const product = schema("Product", {
      "@id": "https://example.com/products/item#product",
      name: "Bound product",
    });
    expect(checkpoint("https://example.com/articles/post", page([article]), "2.3").status).toBe(
      "pass",
    );
    expect(checkpoint("https://example.com/products/item", page([product]), "2.3").status).toBe(
      "pass",
    );
  });

  it("compares page references by scheme, host, port and path only", () => {
    const bound = (reference: JsonValue, pageUrl = "https://example.com/articles/post"): string =>
      checkpoint(pageUrl, page([schema("Article", { url: reference, headline: "A" })]), "2.3")
        .status;
    expect(bound("HTTPS://EXAMPLE.COM:443/articles/post//?q=1#top")).toBe("pass");
    expect(bound("/articles/post/")).toBe("pass");
    expect(bound("../articles/./post")).toBe("pass");
    expect(bound([[{ url: "https://example.com/articles/post" }]])).toBe("pass");
    expect(bound("http://example.com/articles/post")).toBe("skip");
    expect(bound("http://example.com:443/articles/post")).toBe("skip");
    expect(bound("https://example.com:8443/articles/post")).toBe("skip");
    expect(bound("https://example.com/articles/other")).toBe("skip");
    expect(bound("mailto:someone@example.com")).toBe("skip");
    expect(bound("https://example.com/articles/post bad")).toBe("skip");
    expect(bound("https://example.com", "https://example.com/")).toBe("pass");
  });
});

describe("checkpoint 2.8 editorial author attribution", () => {
  it("landing, login, pricing, contact, product, and generic marketing pages skip", () => {
    const pages: ReadonlyArray<readonly [string, string]> = [
      ["https://example.com", "<main><h1>Welcome</h1><p>Generic marketing copy.</p></main>"],
      ["https://example.com/login", "<main><h1>Log in</h1><form></form></main>"],
      ["https://example.com/pricing", "<main><h1>Pricing</h1><p>Choose a plan.</p></main>"],
      ["https://example.com/contact", "<main><h1>Contact</h1><form></form></main>"],
      [
        "https://example.com/products/widget",
        '<meta property="og:type" content="product"><main><h1>Widget</h1></main>',
      ],
    ];
    for (const [url, body] of pages) {
      const item = checkpoint(
        url,
        page([], `<meta name="author" content="Jane Smith">${body}`),
        "2.8",
      );
      expect([url, item.status, item.score, item.max_score]).toEqual([url, "skip", 0, 0]);
    }
  });

  it("Article, NewsArticle, BlogPosting, and og article pages require authors", () => {
    const url = "https://example.com/articles/post";
    const cases = [
      page([schema("Article", { url, headline: "A" })]),
      page([schema("NewsArticle", { url, headline: "N" })]),
      page([schema("BlogPosting", { url, headline: "B" })]),
      page([], '<meta property="og:type" content="article"><main><h1>Article</h1></main>'),
    ];
    for (const html of cases) {
      const item = checkpoint(url, html, "2.8");
      expect([item.status, item.score, item.max_score]).toEqual(["fail", 0, 10]);
    }
  });

  it("an unambiguous article page is applicable and accepts a usable author signal", () => {
    const html = page(
      [],
      `<meta name="author" content="Jane Smith">
<article><h1>A durable article title</h1><p>${Str.repeat("Substantive article copy. ", 8)}</p></article>
`,
    );
    const item = checkpoint("https://example.com/articles/post", html, "2.8");
    expect([item.status, item.score, item.max_score]).toEqual(["partial", 7, 10]);
  });

  it("an article without an h1 or without paragraph text is not unambiguous", () => {
    const status = (article: string): string =>
      checkpoint(
        "https://example.com/articles/post",
        page([], `<meta name="author" content="Jane Smith">${article}`),
        "2.8",
      ).status;
    expect(status("<article><h2>Title</h2><p>Copy.</p></article>")).toBe("skip");
    expect(status("<article><h1>Title</h1><p>  <br> </p></article>")).toBe("skip");
    expect(status("<article><h1>Title</h1><p><script>x()</script></p></article>")).toBe("skip");
    expect(status("<article><h1>Title</h1><p> <b>Copy</b> </p></article>")).toBe("partial");
  });

  it("empty and structurally invalid author values do not pass", () => {
    const invalidAuthors: ReadonlyArray<JsonValue> = [
      { "@type": "Person", name: "" },
      { "@type": "Person", name: "   " },
      { name: "Jane Smith" },
      "Jane Smith",
      { "@type": "Person", name: "Jane", "@context": "https://example.invalid/" },
      { "@type": "Person", name: "Jane", "@context": null },
    ];
    for (const author of invalidAuthors) {
      const html = page(
        [schema("Article", { headline: "A", author })],
        '<meta property="og:type" content="article"><main><h1>Article</h1></main>',
      );
      const item = checkpoint("https://example.com/articles/post", html, "2.8");
      expect([json(author), item.status, item.score, item.max_score]).toEqual([
        json(author),
        "fail",
        0,
        10,
      ]);
    }
  });

  it("empty metadata and unusable author links fail on editorial pages", () => {
    const html = page(
      [],
      `<meta property="og:type" content="article">
<meta name="author" content="   ">
<a rel="author" href="javascript:void(0)">Unknown</a>
<main><h1>Article</h1></main>
`,
    );
    const item = checkpoint("https://example.com/articles/post", html, "2.8");
    expect([item.status, item.score, item.max_score]).toEqual(["fail", 0, 10]);
  });

  it("a list of article cards does not establish an editorial page", () => {
    const html = page(
      [],
      `<meta name="author" content="Jane Smith">
<main>
  <article><h1>First card</h1><p>Summary.</p></article>
  <article><h1>Second card</h1><p>Summary.</p></article>
</main>
`,
    );
    const item = checkpoint("https://example.com/articles", html, "2.8");
    expect([item.status, item.max_score]).toEqual(["skip", 0]);
  });

  it("conflicting HTML surfaces establish no surface", () => {
    const html = page(
      [],
      '<meta property="og:type" content="article"><div itemtype="https://schema.org/Product"></div>',
    );
    expect(checkpoint("https://example.com/x", html, "2.3").status).toBe("skip");
    const itemtypes = [
      ["https://schema.org/LocalBusiness", "local-business"],
      ["https://schema.org/Service", "service"],
      ["https://schema.org/Product", "product"],
    ];
    for (const [itemtype, label] of itemtypes) {
      const item = checkpoint(
        "https://example.com/x",
        page([], `<div itemtype="${itemtype}"></div>`),
        "2.3",
      );
      expect(item.observed).toEqual({ surface: label, types: [] });
    }
  });
});

describe("checkpoint 2.9 root-only trust pages", () => {
  it("subpages skip without making trust-page requests", () => {
    const stub = makeStubFetcher();
    const item = checkpoint("https://example.com/articles/post", page([]), "2.9", stub.fetcher);
    expect([item.status, item.max_score]).toEqual(["skip", 0]);
    expect(item.details_bindings).toEqual({ reason: "not_site_root" });
    expect(stub.calls).toHaveLength(0);
  });

  it("canonical and localized roots remain applicable", () => {
    const stub = makeStubFetcher();
    for (const url of [
      "https://example.com",
      "https://example.com/",
      "https://example.com/en",
      "https://example.com/en-US/",
    ]) {
      const item = checkpoint(url, page([]), "2.9", stub.fetcher);
      expect([url, item.status, item.max_score]).toEqual([url, "fail", 10]);
    }
    expect(stub.calls.length).toBeGreaterThan(0);
  });

  it("other paths and schemes are not roots", () => {
    const stub = makeStubFetcher();
    for (const url of [
      "https://example.com/eng",
      "https://example.com/en-USA",
      "https://example.com/en/x",
      "ftp://example.com/",
      "https://example.com/en\n",
    ]) {
      expect([url, checkpoint(url, page([]), "2.9", stub.fetcher).status]).toEqual([url, "skip"]);
    }
    expect(stub.calls).toHaveLength(0);
  });
});

describe("methodology 2026-09-02", () => {
  it("retires 2.5 from new scans", () => {
    const result = check("https://example.com/articles/post", page([]));
    expect(Arr.some(result.checkpoints, (item) => item.id === "2.5")).toBe(false);
  });
});
