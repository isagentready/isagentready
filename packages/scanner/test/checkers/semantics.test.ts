/**
 * The cases of `semantics_checker_test.exs`, with the same names and
 * assertions. The parity test compares the complete result of each page
 * with the Elixir result.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { checkSemantics, semanticsChecker } from "../../src/checkers/semantics.ts";
import type { CheckerInput } from "../../src/checker.ts";
import { length, trim } from "../../src/elixir.ts";
import { limitText, truncationMarker } from "../../src/site-values.ts";
import { repeat } from "../support/text.ts";
import { makeStubFetcher } from "../support/stub-fetcher.ts";
import { checkpoint, details } from "./semantics/support.ts";
import { elixirCheckerRules } from "../../src/checker-rules.ts";
import type { Checkpoint } from "../../src/checkpoint.ts";

const wellStructuredHtml = `<html lang="en">
<head><title>Test Page</title></head>
<body>
  <header>
    <nav aria-label="Main navigation" role="navigation">
      <a href="/">Home</a>
      <a href="/about">About our company</a>
      <a href="/contact">Contact us</a>
    </nav>
  </header>
  <main role="main">
    <h1>Welcome to Our Website</h1>
    <section>
      <h2>Our Services</h2>
      <p>We provide excellent services for our customers. Our team is dedicated to delivering high-quality solutions that meet your business needs. With over 10 years of experience, we have the expertise to help you succeed in your digital transformation journey.</p>
      <img src="/hero.jpg" alt="Team working together">
      <h3>Web Development</h3>
      <p>We build fast, accessible, and modern websites using the latest technologies.</p>
      <img src="/web-dev.jpg" alt="Web development illustration">
    </section>
    <article>
      <h2>Latest News</h2>
      <p>Stay up to date with our latest announcements and industry insights that help you stay ahead of the competition.</p>
      <a href="/blog/post-1">Understanding AI Agent Readiness</a>
    </article>
  </main>
  <footer role="contentinfo">
    <p>Copyright 2026 Test Company. All rights reserved.</p>
    <a href="/privacy">Privacy Policy</a>
  </footer>
</body>
</html>
`;

const spaShellHtml = `<html>
<head>
  <title>SPA App</title>
</head>
<body>
  <div id="root"></div>
  <script src="/static/js/bundle.js"></script>
  <script src="/static/js/vendor.js"></script>
</body>
</html>
`;

const spaWithNoscriptHtml = `<html>
<head><title>SPA</title></head>
<body>
  <div id="app"></div>
  <noscript>Please enable JavaScript to use this application.</noscript>
  <script src="/app.js"></script>
</body>
</html>
`;

const brokenHeadingsHtml = `<html lang="en">
<head><title>Bad Headings</title></head>
<body>
  <main>
    <h1>Main Title</h1>
    <h3>Skipped h2 entirely</h3>
    <h4>Another section</h4>
    <p>This page has plenty of content to pass the SSR check. It contains multiple paragraphs of text that describe the services and features offered by the company. The content is meaningful and substantial enough to be considered server-side rendered content.</p>
  </main>
</body>
</html>
`;

const multipleH1Html = `<html lang="en">
<head><title>Multiple H1</title></head>
<body>
  <main>
    <h1>First Title</h1>
    <h2>Subtitle</h2>
    <h1>Second Title</h1>
    <p>This page has plenty of content to be rendered on the server side correctly and be discoverable by AI agents scanning this website for readiness purposes.</p>
  </main>
</body>
</html>
`;

const noSemanticHtml = `<html>
<head><title>No Semantics</title></head>
<body>
  <div class="header">
    <div class="nav">
      <a href="/">Home</a>
    </div>
  </div>
  <div class="content">
    <h1>Title</h1>
    <div class="section">
      <h2>Section One</h2>
      <p>This page has plenty of text content to pass the SSR check. It uses divs instead of semantic elements, which makes it harder for AI agents to understand the page structure and navigate the content effectively.</p>
    </div>
  </div>
  <div class="footer">
    <p>Footer content</p>
  </div>
</body>
</html>
`;

const imagesMissingAltHtml = `<html lang="en">
<head><title>Images Test</title></head>
<body>
  <main>
    <h1>Image Gallery</h1>
    <img src="/photo1.jpg" alt="Beautiful sunset over the ocean">
    <img src="/photo2.jpg">
    <img src="/photo3.jpg" alt="">
    <img src="/photo4.jpg">
    <img src="/photo5.jpg" alt="Mountain landscape">
    <p>This page contains a gallery of beautiful photographs from around the world. Each image captures a unique moment in nature, showcasing the beauty of our planet and inspiring travelers to explore new destinations.</p>
  </main>
</body>
</html>
`;

const genericLinksHtml = `<html lang="en">
<head><title>Generic Links</title></head>
<body>
  <main>
    <h1>Resources Page</h1>
    <p>This page contains various resources and links to help you understand AI agent readiness. Browse through our comprehensive guides and documentation to get started on your journey.</p>
    <a href="/doc1">Click here</a>
    <a href="/doc2">Read more</a>
    <a href="/doc3">Learn more</a>
    <a href="/doc4">Here</a>
    <a href="/doc5">View our API documentation</a>
    <a href="/doc6">Getting started guide</a>
    <a href="/doc7">Link</a>
    <a href="/doc8">Download the whitepaper</a>
    <a href="/doc9">More details</a>
    <a href="/doc10">Contact our support team</a>
  </main>
</body>
</html>
`;

const noLangHtml = `<html>
<head><title>No Lang</title></head>
<body>
  <main>
    <h1>Missing Language Attribute</h1>
    <p>This page is missing the lang attribute on the html tag, making it harder for AI agents and screen readers to determine the content language and process it accordingly.</p>
  </main>
</body>
</html>
`;

const invalidLangHtml = `<html lang="xyz-invalid-12345678901">
<head><title>Invalid Lang</title></head>
<body>
  <main>
    <h1>Invalid Language</h1>
    <p>This page has an invalid language code that does not conform to the BCP 47 standard for language identification tags used across the web.</p>
  </main>
</body>
</html>
`;

/** A page with `body` inside `main`, as most cases of the Elixir test write it. */
const page = (body: string, title = "Test"): string => `<html lang="en">
<head><title>${title}</title></head>
<body>
  <main>
${body}
  </main>
</body>
</html>
`;

const ids = [
  "3.1",
  "3.2",
  "3.3",
  "3.4",
  "3.5",
  "3.6",
  "3.7",
  "3.9",
  "3.10",
  "3.11",
  "3.12",
  "3.13",
  "3.14",
  "3.15",
];

describe("check/3", () => {
  it("returns correct structure", () => {
    const result = checkSemantics(wellStructuredHtml);
    expect(result.category).toBe("semantics");
    expect(Number.isInteger(result.score)).toBe(true);
    expect(result.max_score).toBe(125);
    expect(result.checkpoints).toHaveLength(14);
    for (const entry of result.checkpoints) {
      expect(entry).toHaveProperty("recommendation");
      expect(["pass", "partial", "fail", "skip"]).toContain(entry.status);
      expect(entry.score).toBeGreaterThanOrEqual(0);
      expect(entry.score).toBeLessThanOrEqual(entry.max_score);
    }
  });

  it("well-structured HTML scores high", () => {
    const result = checkSemantics(wellStructuredHtml);
    expect(result.score).toBeGreaterThanOrEqual(90);
    expect(result.max_score).toBe(125);
  });

  it("SPA shell scores very low", () => {
    expect(checkSemantics(spaShellHtml).score).toBeLessThanOrEqual(30);
  });

  it("score equals sum of checkpoint scores", () => {
    const result = checkSemantics(wellStructuredHtml);
    expect(result.score).toBe(Arr.reduce(result.checkpoints, 0, (sum, entry) => sum + entry.score));
  });

  it("max_score equals sum of checkpoint max_scores", () => {
    const result = checkSemantics(wellStructuredHtml);
    expect(result.max_score).toBe(
      Arr.reduce(result.checkpoints, 0, (sum, entry) => sum + entry.max_score),
    );
  });

  it.effect("the checker reads the html of its input and makes no request", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({});
      const input: CheckerInput = {
        url: "https://example.com",
        requestedUrl: "https://example.com",
        finalUrl: "https://example.com",
        html: wellStructuredHtml,
        headers: {},
        pageStatus: 200,
        surfaces: [],
        apiEndpoint: null,
        fetchResult: {
          final_url: "https://example.com",
          original_url: "https://example.com",
          redirect_chain: [],
          ssl_valid: true,
        },
        completed: [],
        rules: elixirCheckerRules("2026-10-30"),
      };
      const result = yield* semanticsChecker.check(input).pipe(Effect.provide(stub.layer));
      expect(result).toEqual(checkSemantics(wellStructuredHtml));
      expect(stub.calls).toEqual([]);
    }),
  );
});

describe("checkpoint 3.1 - SSR content", () => {
  it("explains the different rendering modes without universal JavaScript claims", () => {
    const entry = checkpoint(spaShellHtml, "3.1");
    expect(Str.toLowerCase(entry.why ?? "")).toContain("fetch-only crawlers");
    expect(entry.why).toContain("rendered DOM, accessibility tree, and screenshots");
    expect(entry.recommendation).toContain("initial HTML");
    expect(entry.why).not.toContain("Neither AI crawlers nor AI agents execute JavaScript");
  });

  it("passes for page with substantial text content", () => {
    const entry = checkpoint(wellStructuredHtml, "3.1");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(20);
    expect(entry.recommendation).toBeNull();
  });

  it("fails for SPA shell with no content", () => {
    const entry = checkpoint(spaShellHtml, "3.1");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
    expect(entry.details).toContain("SPA shell");
    expect(entry.recommendation).not.toBeNull();
  });

  it("partial score for SPA with noscript fallback", () => {
    const entry = checkpoint(spaWithNoscriptHtml, "3.1");
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(10);
    expect(entry.details).toContain("noscript");
  });

  it("ignores script and style tag content", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <script>var x = "${repeat("a", 500)}";</script>
  <style>.foo { content: "${repeat("b", 500)}"; }</style>
  <p>Short text.</p>
</body>
</html>
`;
    const entry = checkpoint(html, "3.1");
    expect(entry.status).not.toBe("pass");
    expect(entry.score).toBeLessThan(20);
  });

  it("passes when body has enough text despite script tags", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <script>var app = {};</script>
  <main><p>${repeat("This is meaningful content. ", 20)}</p></main>
</body>
</html>
`;
    const entry = checkpoint(html, "3.1");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(20);
  });

  it("ignores parser metadata nodes while preserving visible semantic content", () => {
    const html = `<!DOCTYPE html>
<?xml version="1.0"?>
<html lang="en">
<head><title>Parser metadata</title></head>
<body>
  <!-- framework boundary -->
  <main>
    <h1>Visible heading</h1>
    <p>${repeat("Useful visible content for browser agents. ", 20)}</p>
  </main>
</body>
</html>
`;
    expect(checkpoint(html, "3.1")).toMatchObject({ status: "pass", score: 20 });
    expect(checkpoint(html, "3.2").status).toBe("pass");
    expect(checkpoint(html, "3.3").status).toBe("pass");

    const commentOnlyHtml = `<!DOCTYPE html>
<html lang="en">
<head><title>Comment is not content</title></head>
<body>
  <!-- ${repeat("Invisible metadata text. ", 30)} -->
  <main><h1>Visible heading</h1><p>Short.</p></main>
</body>
</html>
`;
    expect(checkpoint(commentOnlyHtml, "3.1").status).not.toBe("pass");
  });
});

describe("checkpoint 3.2 - heading hierarchy", () => {
  it("passes with correct hierarchy", () => {
    const entry = checkpoint(wellStructuredHtml, "3.2");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(20);
    expect(entry.recommendation).toBeNull();
  });

  it("partial score for heading level skip", () => {
    const entry = checkpoint(brokenHeadingsHtml, "3.2");
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(10);
    expect(entry.details).toContain("skipped");
  });

  it("does not penalize multiple meaningful h1 tags", () => {
    const entry = checkpoint(multipleH1Html, "3.2");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(20);
  });

  it("fails when no headings present", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <main><p>Just a paragraph with enough content to pass other checks but no headings at all in this document.</p></main>
</body>
</html>
`;
    const entry = checkpoint(html, "3.2");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("fails when no h1 present", () => {
    const entry = checkpoint(
      page(`    <h2>Subtitle</h2>
    <h3>Section</h3>
    <p>Content goes here with enough text to pass SSR.</p>`),
      "3.2",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
    expect(entry.details).toContain("No <h1>");
  });

  it("handles headings with nested HTML tags", () => {
    const entry = checkpoint(
      page(`    <h1><span class="title">Welcome</span> to <em>Our Site</em></h1>
    <h2>Services</h2>
    <p>Lots of content here.</p>`),
      "3.2",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(20);
  });

  it("partial score for empty heading text", () => {
    const entry = checkpoint(
      page(`    <h1>Good Title</h1>
    <h2>   </h2>
    <p>Content here.</p>`),
      "3.2",
    );
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(15);
  });

  it("h2 -> h3 is not a skip (sequential descent)", () => {
    const entry = checkpoint(
      page(`    <h1>Title</h1>
    <h2>Section</h2>
    <h3>Subsection</h3>
    <h2>Another Section</h2>
    <p>Content here.</p>`),
      "3.2",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(20);
  });

  it("h3 back to h2 is not a skip (ascending is ok)", () => {
    const entry = checkpoint(
      page(`    <h1>Title</h1>
    <h2>Section A</h2>
    <h3>Subsection</h3>
    <h2>Section B</h2>
    <p>Content.</p>`),
      "3.2",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(20);
  });
});

describe("checkpoint 3.3 - semantic elements", () => {
  it("passes with all semantic elements", () => {
    const entry = checkpoint(wellStructuredHtml, "3.3");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(20);
  });

  it("fails with no semantic elements", () => {
    const entry = checkpoint(noSemanticHtml, "3.3");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
    expect(entry.details).toContain("No meaningful semantic");
  });

  it("is partial when main lacks a meaningful heading", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <header>
    <h1>Title</h1>
  </header>
  <main>
    <p>Content here with enough text for SSR detection to pass properly in this test.</p>
  </main>
  <footer>
    <p>Footer</p>
  </footer>
</body>
</html>
`;
    const entry = checkpoint(html, "3.3");
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(10);
  });

  it("is partial for meaningful semantic regions without main", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <article>
    <h1>Post Title</h1>
    <section>
      <h2>Section</h2>
      <p>Content.</p>
    </section>
  </article>
</body>
</html>
`;
    const entry = checkpoint(html, "3.3");
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(10);
  });

  it("section alone satisfies article/section check", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <section>
    <h1>Section Title</h1>
    <p>Content.</p>
  </section>
</body>
</html>
`;
    expect(checkpoint(html, "3.3").score).toBeGreaterThanOrEqual(4);
  });

  it("excludes hidden and non-rendered headings while retaining visible sibling content", () => {
    const entry = checkpoint(
      page(`    <h1 hidden>Hidden heading</h1>
    <h1 aria-hidden="true">ARIA-hidden heading</h1>
    <noscript><h1>Non-rendered heading</h1></noscript>
    <p>Visible content.</p>`),
      "3.3",
    );
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(5);
  });
});

describe("checkpoint 3.4 - accessible landmarks & ARIA", () => {
  it("passes with semantic landmarks and ARIA enhancements", () => {
    const entry = checkpoint(wellStructuredHtml, "3.4");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    expect(entry.name).toBe("Accessible landmarks & ARIA");
    expect(entry.recommendation).toBeNull();
  });

  it("passes with semantic HTML landmarks only, no redundant ARIA", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <header>
    <nav><a href="/">Home</a></nav>
  </header>
  <main>
    <h1>Title</h1>
    <p>Content here.</p>
  </main>
  <footer>
    <p>Footer</p>
  </footer>
</body>
</html>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    expect(details(entry)).toContain("landmark types");
    expect(details(entry)).toContain("need no redundant ARIA");
    expect(entry.recommendation).toBeNull();
  });

  it("passes when ARIA roles create missing landmarks", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <div role="banner">Header</div>
  <div role="navigation"><a href="/">Home</a></div>
  <div role="main">
    <h1>Title</h1>
    <p>Content here.</p>
  </div>
  <div role="contentinfo">Footer</div>
</body>
</html>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    expect(details(entry)).toContain("4 landmark types");
    expect(entry.recommendation).toBeNull();
  });

  it("partial with single landmark and ARIA attribute", () => {
    const entry = checkpoint(
      page(`    <h1>Title</h1>
    <button aria-expanded="false">Toggle</button>
    <p>Content here.</p>`),
      "3.4",
    );
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(5);
  });

  it("partial with single landmark only", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <div role="main">
    <h1>Title</h1>
    <p>Content here.</p>
  </div>
</body>
</html>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(5);
  });

  it("fails with no landmarks or ARIA", () => {
    const entry = checkpoint(noSemanticHtml, "3.4");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
    expect(entry.recommendation).toContain("semantic HTML");
  });

  it("recognizes all semantic elements as implicit landmarks", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <header>Header</header>
  <nav aria-label="Main"><a href="/">Home</a></nav>
  <main>
    <h1>Title</h1>
    <p>Content.</p>
  </main>
  <aside>Sidebar</aside>
  <footer>Footer</footer>
</body>
</html>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    // banner, complementary, contentinfo, main, navigation = 5 landmarks
    expect(details(entry)).toContain("5 landmark types");
    expect(details(entry)).toContain("aria-label");
  });

  it("deduplicates semantic and explicit roles", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <nav role="navigation" aria-label="Main nav">
    <a href="/">Home</a>
  </nav>
  <main role="main">
    <h1>Title</h1>
    <button aria-describedby="help">Click</button>
    <p id="help">Help text.</p>
  </main>
  <footer role="contentinfo">Footer</footer>
</body>
</html>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    // Deduplicated: contentinfo, main, navigation = 3 unique landmark types
    expect(details(entry)).toContain("3 landmark types");
    expect(details(entry)).toContain("aria-label");
    expect(details(entry)).toContain("aria-describedby");
  });

  it("counts additive ARIA attributes correctly", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <header>
    <nav aria-label="Main">
      <a href="/" aria-current="page">Home</a>
    </nav>
  </header>
  <main>
    <h1>Title</h1>
    <div aria-live="polite">Updates here</div>
    <button aria-expanded="false">Menu</button>
    <p>Content.</p>
  </main>
  <footer>Footer</footer>
</body>
</html>
`;
    const entry = checkpoint(html, "3.4");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    for (const attribute of ["aria-label", "aria-live", "aria-expanded", "aria-current"]) {
      expect(details(entry)).toContain(attribute);
    }
  });
});

describe("checkpoint 3.5 - image alt text", () => {
  it("passes when all images have alt", () => {
    const entry = checkpoint(wellStructuredHtml, "3.5");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(15);
  });

  it("skips when no images present", () => {
    const html = `<html lang="en">
<head><title>Test</title></head>
<body>
  <main><h1>No Images Here</h1><p>Just text content.</p></main>
</body>
</html>
`;
    const entry = checkpoint(html, "3.5");
    expect(entry.status).toBe("skip");
    expect(entry.score).toBe(0);
    expect(entry.max_score).toBe(0);
    expect(entry.details).toContain("No <img>");
  });

  it("partial score for some missing alt", () => {
    // 3 of 5 have alt: photo1, photo3 (alt="") and photo5.
    const entry = checkpoint(imagesMissingAltHtml, "3.5");
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(9);
    expect(details(entry)).toContain("3/5");
  });

  it('decorative alt="" is acceptable', () => {
    const entry = checkpoint(
      page(`    <h1>Test</h1>
    <img src="/logo.png" alt="Company logo">
    <img src="/divider.png" alt="">
    <p>Content.</p>`),
      "3.5",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(15);
  });

  it("fails when most images lack alt", () => {
    const entry = checkpoint(
      page(`    <h1>Test</h1>
    <img src="/a.jpg">
    <img src="/b.jpg">
    <img src="/c.jpg">
    <img src="/d.jpg">
    <img src="/e.jpg" alt="Only one has alt">
    <p>Content.</p>`),
      "3.5",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(3);
  });
});

describe("checkpoint 3.6 - language attribute", () => {
  it("passes with valid lang attribute", () => {
    const entry = checkpoint(wellStructuredHtml, "3.6");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(5);
    expect(details(entry)).toContain('lang="en"');
  });

  it("fails when no lang attribute", () => {
    const entry = checkpoint(noLangHtml, "3.6");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("accepts lang with subtag (en-US)", () => {
    const entry = checkpoint(
      `<html lang="en-US">
<head><title>Test</title></head>
<body><main><h1>Title</h1><p>Content.</p></main></body>
</html>
`,
      "3.6",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(5);
    expect(details(entry)).toContain("en-US");
  });

  it("accepts nl language code", () => {
    const entry = checkpoint(
      `<html lang="nl">
<head><title>Test</title></head>
<body><main><h1>Titel</h1><p>Inhoud.</p></main></body>
</html>
`,
      "3.6",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(5);
  });

  it("partial score for invalid BCP 47 code", () => {
    const entry = checkpoint(invalidLangHtml, "3.6");
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(2);
    expect(entry.details).toContain("not a valid BCP 47");
  });
});

describe("checkpoint 3.7 - descriptive link texts", () => {
  it("passes when all links are descriptive", () => {
    const entry = checkpoint(wellStructuredHtml, "3.7");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
  });

  it("fails with many generic links", () => {
    // 6 generic of 10: the ratio 0.4 is below 0.8.
    const entry = checkpoint(genericLinksHtml, "3.7");
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(4);
    expect(entry.recommendation).not.toBeNull();
  });

  it("skip when no links present", () => {
    const entry = checkpoint(
      `<html lang="en">
<head><title>Test</title></head>
<body><main><h1>No Links</h1><p>Content without any links.</p></main></body>
</html>
`,
      "3.7",
    );
    expect(entry.status).toBe("skip");
    expect(entry.score).toBe(0);
  });

  it("ignores empty link texts", () => {
    // In Elixir the image-only link is filtered out. Its alt text is its name here too, and
    // "icon" is not a vague text, so the result is the same.
    const entry = checkpoint(
      page(`    <h1>Test</h1>
    <a href="/page1"><img src="/icon.png" alt="icon"></a>
    <a href="/page2">Descriptive link text</a>
    <p>Content here for SSR.</p>`),
      "3.7",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
  });

  it("case-insensitive generic detection", () => {
    const entry = checkpoint(
      page(`    <h1>Test</h1>
    <a href="/a">CLICK HERE</a>
    <a href="/b">Read More</a>
    <a href="/c">Comprehensive guide to AI agents</a>
    <p>Enough content for SSR detection to pass this check.</p>`),
      "3.7",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBeLessThan(10);
  });

  it("samples maximum 50 links", () => {
    const links = Arr.join(
      Arr.makeBy(60, (index) => `<a href="/page${index + 1}">Descriptive link ${index + 1}</a>`),
      "\n",
    );
    const entry = checkpoint(
      page(`    <h1>Many Links</h1>
    ${links}
    <p>Content for SSR.</p>`),
      "3.7",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    expect(entry.observed).toEqual({ links: 50, generic: 0 });
  });
});

describe("checkpoint 3.9 - form label coverage", () => {
  it("skips when no form inputs present", () => {
    const entry = checkpoint(wellStructuredHtml, "3.9");
    expect(entry.status).toBe("skip");
    expect(entry.score).toBe(0);
    expect(entry.max_score).toBe(0);
  });

  it("passes when all inputs have labels", () => {
    const entry = checkpoint(
      page(`    <h1>Contact Form</h1>
    <form>
      <label for="name">Name</label>
      <input type="text" id="name" name="name">
      <label for="email">Email</label>
      <input type="email" id="email" name="email">
    </form>
    <p>Fill out this form to contact our team about AI agent readiness and optimization services.</p>`),
      "3.9",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    expect(entry.recommendation).toBeNull();
  });

  it("partial when some inputs lack labels", () => {
    const entry = checkpoint(
      page(`    <h1>Form</h1>
    <form>
      <label for="name">Name</label>
      <input type="text" id="name" name="name">
      <input type="email" name="email">
      <input type="tel" name="phone">
    </form>
    <p>Contact us for more information about our services and how we can help optimize your website.</p>`),
      "3.9",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBeLessThan(10);
    expect(entry.recommendation).not.toBeNull();
  });

  it("recognizes wrapping label", () => {
    const entry = checkpoint(
      page(`    <h1>Search</h1>
    <form>
      <label>Search <input type="search" name="q"></label>
    </form>
    <p>Use this search form to find information across our comprehensive documentation and resources.</p>`),
      "3.9",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
  });

  it("recognizes aria-label", () => {
    const entry = checkpoint(
      page(`    <h1>Search</h1>
    <form>
      <input type="search" aria-label="Search the site" name="q">
    </form>
    <p>Find what you need quickly using our powerful search functionality for AI optimization resources.</p>`),
      "3.9",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
  });

  it("ignores hidden, submit, button, reset inputs", () => {
    const entry = checkpoint(
      page(`    <h1>Form</h1>
    <form>
      <input type="hidden" name="csrf" value="abc">
      <input type="submit" value="Go">
      <input type="button" value="Cancel">
      <input type="reset" value="Clear">
    </form>
    <p>This form demonstrates various non-labelable input types that should be excluded from checking.</p>`),
      "3.9",
    );
    expect(entry.status).toBe("skip");
    expect(entry.max_score).toBe(0);
  });

  it("does not accept placeholder text as an accessible label", () => {
    const entry = checkpoint(
      page(`    <h1>Quick Search</h1>
    <form>
      <input type="text" name="q" placeholder="Search...">
    </form>
    <p>Use our search to discover comprehensive guides about AI agent readiness optimization techniques.</p>`),
      "3.9",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });
});

describe("checkpoint 3.10 - form field autocomplete", () => {
  it("skips when no applicable inputs present", () => {
    const entry = checkpoint(wellStructuredHtml, "3.10");
    expect(entry.status).toBe("skip");
    expect(entry.score).toBe(0);
    expect(entry.max_score).toBe(0);
  });

  it("passes when inputs have autocomplete attributes", () => {
    const entry = checkpoint(
      page(`    <h1>Contact</h1>
    <form>
      <input type="text" name="name" autocomplete="name">
      <input type="email" name="email" autocomplete="email">
      <input type="tel" name="phone" autocomplete="tel">
    </form>
    <p>Please fill out your contact details so we can reach you about your AI readiness assessment.</p>`),
      "3.10",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    expect(entry.recommendation).toBeNull();
  });

  it("fails when no inputs have autocomplete", () => {
    const entry = checkpoint(
      page(`    <h1>Contact</h1>
    <form>
      <input type="text" name="name">
      <input type="email" name="email">
    </form>
    <p>Contact us for more details about how our scanning service can improve your AI agent readiness.</p>`),
      "3.10",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
    expect(entry.recommendation).not.toBeNull();
  });

  it("partial when some inputs have autocomplete", () => {
    const entry = checkpoint(
      page(`    <h1>Register</h1>
    <form>
      <input type="text" name="name" autocomplete="name">
      <input type="email" name="email" autocomplete="email">
      <input type="text" name="company">
      <input type="tel" name="phone">
      <input type="text" name="address">
    </form>
    <p>Register your account to start scanning and optimizing your website for AI agents and search engines.</p>`),
      "3.10",
    );
    expect(entry.status).toBe("partial");
    expect(entry.score).toBeGreaterThan(0);
    expect(entry.score).toBeLessThan(10);
  });

  it("ignores non-applicable input types", () => {
    const entry = checkpoint(
      page(`    <h1>Settings</h1>
    <form>
      <input type="checkbox" name="agree">
      <input type="radio" name="option" value="a">
      <input type="file" name="upload">
      <input type="hidden" name="csrf" value="token">
    </form>
    <p>Configure your settings to customize how the scanner analyzes and reports your website results.</p>`),
      "3.10",
    );
    expect(entry.status).toBe("skip");
    expect(entry.max_score).toBe(0);
  });

  it("skips a search field with autocomplete disabled", () => {
    const entry = checkpoint(
      page(`    <h1>Search</h1>
    <form>
      <input name="q" autocomplete="off">
    </form>
    <p>Search through our extensive library of AI agent readiness resources and documentation guides.</p>`),
      "3.10",
    );
    expect(entry.status).toBe("skip");
    expect(entry.max_score).toBe(0);
  });
});

describe("checkpoint 3.11 - keyboard navigability", () => {
  it("skips when no interactive elements", () => {
    const entry = checkpoint(
      page(`    <h1>Static Content</h1>
    <p>This is a static page with no interactive elements, just text content about our services.</p>`),
      "3.11",
    );
    expect(entry.status).toBe("skip");
    expect(entry.score).toBe(0);
    expect(entry.max_score).toBe(0);
  });

  it("passes with proper interactive elements", () => {
    const entry = checkpoint(
      page(`    <h1>Interactive Page</h1>
    <button>Click me</button>
    <a href="/about">About us</a>
    <input type="text" name="search">
    <p>This page shows proper keyboard accessible patterns for interactive elements on web pages.</p>`),
      "3.11",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(5);
    expect(entry.recommendation).toBeNull();
  });

  it("fails with positive tabindex values", () => {
    const entry = checkpoint(
      page(`    <h1>Bad Tab Order</h1>
    <input type="text" name="a" tabindex="3">
    <input type="text" name="b" tabindex="1">
    <input type="text" name="c" tabindex="2">
    <p>This page has positive tabindex values that break the natural tab order of the document flow.</p>`),
      "3.11",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(1);
    expect(entry.recommendation).not.toBeNull();
  });

  it("fails with clickable divs without tabindex", () => {
    const entry = checkpoint(
      page(`    <h1>Custom Buttons</h1>
    <div onclick="doA()">Action A</div>
    <div onclick="doB()">Action B</div>
    <div onclick="doC()">Action C</div>
    <a href="/home">Home</a>
    <p>This page uses divs as buttons without proper keyboard accessibility attributes or roles.</p>`),
      "3.11",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(1);
  });

  it("partial with minor issues", () => {
    const entry = checkpoint(
      page(`    <h1>Mostly Good</h1>
    <button>Click me</button>
    <a href="/about">About us</a>
    <div onclick="toggle()" role="button" tabindex="0">Toggle</div>
    <div onclick="extra()">Extra</div>
    <p>This page has mostly good keyboard accessibility with just a few minor issues to address.</p>`),
      "3.11",
    );
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(3);
  });

  it("tabindex 0 is acceptable", () => {
    const entry = checkpoint(
      page(`    <h1>Custom Widget</h1>
    <div role="button" tabindex="0" onclick="action()">Action</div>
    <a href="/page">Link</a>
    <p>This page uses custom widgets with proper tabindex and ARIA roles for accessibility.</p>`),
      "3.11",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(5);
  });
});

describe("checkpoint 3.12 - document title", () => {
  it("partial with short title in well-structured HTML", () => {
    // "Test Page" has 9 characters, fewer than 10.
    const entry = checkpoint(wellStructuredHtml, "3.12");
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(5);
  });

  it("passes with descriptive title", () => {
    const entry = checkpoint(
      `<html lang="en">
<head><title>AI Agent Readiness Scanner - IsAgentReady.com</title></head>
<body>
  <main><h1>Scanner</h1><p>Scan your website for AI agent readiness scores and recommendations.</p></main>
</body>
</html>
`,
      "3.12",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    expect(entry.recommendation).toBeNull();
  });

  it("fails when no title element", () => {
    const entry = checkpoint(
      `<html lang="en">
<head></head>
<body>
  <main><h1>No Title</h1><p>Page content without a title element in the head section.</p></main>
</body>
</html>
`,
      "3.12",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
    expect(entry.details).toContain("No <title>");
  });

  it("fails with empty title", () => {
    const entry = checkpoint(
      `<html lang="en">
<head><title>   </title></head>
<body>
  <main><h1>Empty Title</h1><p>This page has an empty title element that provides no description.</p></main>
</body>
</html>
`,
      "3.12",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
  });

  it("partial for generic title", () => {
    const entry = checkpoint(
      `<html lang="en">
<head><title>Home</title></head>
<body>
  <main><h1>Welcome</h1><p>This page has a generic title that does not describe the content clearly.</p></main>
</body>
</html>
`,
      "3.12",
    );
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(3);
    expect(details(entry)).toContain("Generic");
  });

  it("partial for very short title", () => {
    const entry = checkpoint(
      `<html lang="en">
<head><title>About</title></head>
<body>
  <main><h1>About</h1><p>This page has a short title that could be more descriptive of content.</p></main>
</body>
</html>
`,
      "3.12",
    );
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(5);
  });

  it("partial for very long title", () => {
    const entry = checkpoint(
      `<html lang="en">
<head><title>${repeat("AI Agent Readiness ", 5)}</title></head>
<body>
  <main><h1>Test</h1><p>This page has an overly long title that may get truncated in citations.</p></main>
</body>
</html>
`,
      "3.12",
    );
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(7);
    expect(details(entry)).toContain("truncated");
  });
});

describe("checkpoint 3.13 - button accessible names", () => {
  it("skips when no buttons present", () => {
    const entry = checkpoint(wellStructuredHtml, "3.13");
    expect(entry.status).toBe("skip");
    expect(entry.score).toBe(0);
    expect(entry.max_score).toBe(0);
  });

  it("passes when all buttons have text names", () => {
    const entry = checkpoint(
      page(`    <h1>Form</h1>
    <button>Submit</button>
    <button>Cancel</button>
    <p>This form has proper buttons with descriptive text names for accessibility compliance.</p>`),
      "3.13",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(5);
    expect(entry.recommendation).toBeNull();
  });

  it("passes with aria-label on icon button", () => {
    const entry = checkpoint(
      page(`    <h1>Toolbar</h1>
    <button aria-label="Close dialog"><svg></svg></button>
    <p>Icon buttons with proper ARIA labels are accessible to AI agents and screen readers.</p>`),
      "3.13",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(5);
  });

  it("fails with unnamed buttons", () => {
    const entry = checkpoint(
      page(`    <h1>Page</h1>
    <button><img src="icon.svg"></button>
    <button>  </button>
    <p>These buttons have no accessible names making them unusable for assistive technology.</p>`),
      "3.13",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
    expect(entry.recommendation).not.toBeNull();
  });

  it("detects input type=submit buttons", () => {
    const entry = checkpoint(
      page(`    <h1>Form</h1>
    <form>
      <input type="submit" value="Send message">
    </form>
    <p>Input submit buttons with value attributes provide accessible names for form submission.</p>`),
      "3.13",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(5);
  });

  it("detects role=button elements", () => {
    const entry = checkpoint(
      page(`    <h1>Custom</h1>
    <div role="button">Click me</div>
    <span role="button" aria-label="Toggle menu"></span>
    <p>Elements with role button should also have accessible names for proper identification.</p>`),
      "3.13",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(5);
  });

  it("partial with mixed named and unnamed buttons", () => {
    const entry = checkpoint(
      page(`    <h1>Mixed</h1>
    <button>Good button</button>
    <button><img src="x.svg"></button>
    <p>A page with both named and unnamed buttons shows partial accessibility compliance.</p>`),
      "3.13",
    );
    expect(entry.status).toBe("partial");
    expect(entry.score).toBeGreaterThan(0);
    expect(entry.score).toBeLessThan(5);
  });
});

describe("checkpoint 3.14 - aria-hidden misuse", () => {
  it("passes when no aria-hidden used", () => {
    const entry = checkpoint(wellStructuredHtml, "3.14");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    expect(entry.recommendation).toBeNull();
  });

  it("passes when aria-hidden used correctly", () => {
    const entry = checkpoint(
      page(`    <h1>Page</h1>
    <span aria-hidden="true">★</span>
    <p>Decorative elements can be safely hidden from the accessibility tree using aria-hidden.</p>`),
      "3.14",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
  });

  it("fails when aria-hidden on body", () => {
    const entry = checkpoint(
      `<html lang="en">
<head><title>Test</title></head>
<body aria-hidden="true">
  <main>
    <h1>Hidden Page</h1>
    <p>This entire page is hidden from the accessibility tree due to aria-hidden on body.</p>
  </main>
</body>
</html>
`,
      "3.14",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
    expect(entry.details).toContain("<body>");
    expect(entry.recommendation).toContain("body");
  });

  it("partial when focusable elements inside aria-hidden", () => {
    const entry = checkpoint(
      page(`    <h1>Page</h1>
    <div aria-hidden="true">
      <button>Hidden but focusable</button>
      <a href="/link">Hidden link</a>
    </div>
    <p>This page has focusable elements inside an aria-hidden container creating confusion.</p>`),
      "3.14",
    );
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(3);
    expect(details(entry)).toContain("focusable");
  });

  it("partial counts multiple focusable elements", () => {
    const entry = checkpoint(
      page(`    <h1>Page</h1>
    <div aria-hidden="true">
      <input type="text" name="hidden-input">
      <select name="hidden-select"><option>A</option></select>
    </div>
    <p>Multiple focusable elements hidden from the accessibility tree but still keyboard focusable.</p>`),
      "3.14",
    );
    expect(entry.status).toBe("partial");
    expect(entry.score).toBe(3);
  });
});

describe("checkpoint 3.14 - inert subtrees (Elixir PR 220)", () => {
  const focusableHidden = (entry: Checkpoint): unknown => {
    const observed: unknown = entry.observed;
    const fields: Record<string, unknown> =
      typeof observed === "object" && observed !== null && !Arr.isArray(observed)
        ? { ...observed }
        : {};
    return fields["focusable_hidden"] ?? 0;
  };

  it("passes when the aria-hidden container is also inert", () => {
    const entry = checkpoint(
      page(`    <h1>Page</h1>
    <div aria-hidden="true" inert>
      <a href="/about-us/">About us</a>
    </div>
    <div aria-hidden='true' inert=''>
      <button>Collapsed panel action</button>
    </div>
    <p>Collapsed accordion panels keep aria-hidden as a fallback next to the inert attribute.</p>`),
      "3.14",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    expect(focusableHidden(entry)).toBe(0);
  });

  it("passes when an ancestor of the aria-hidden container is inert", () => {
    const entry = checkpoint(
      page(`    <h1>Page</h1>
    <section inert>
      <div aria-hidden="true">
        <a href="/about-us/">About us</a>
      </div>
    </section>
    <p>An inert ancestor removes the whole subtree from the tab order and the accessibility tree.</p>`),
      "3.14",
    );
    expect(entry.status).toBe("pass");
    expect(focusableHidden(entry)).toBe(0);
  });

  it("counts only the focusable elements outside inert subtrees", () => {
    const entry = checkpoint(
      page(`    <h1>Page</h1>
    <div aria-hidden="true" inert>
      <a href="/about-us/">About us</a>
    </div>
    <div aria-hidden="true">
      <button>Hidden but focusable</button>
    </div>
    <p>Only the container without inert still exposes a focusable control to the keyboard.</p>`),
      "3.14",
    );
    expect(entry.status).toBe("partial");
    expect(focusableHidden(entry)).toBe(1);
  });

  it("skips an inert focusable element inside an aria-hidden container", () => {
    const entry = checkpoint(
      page(`<div aria-hidden="true"><input inert type="text" name="q"></div>`),
      "3.14",
    );
    expect(focusableHidden(entry)).toBe(0);
  });

  it("does not change other aria-hidden counts when an unrelated element is inert", () => {
    const cases: ReadonlyArray<readonly [string, number]> = [
      [`<div aria-hidden="true"><i class="icon"/><a href="/x">x</a></div>`, 1],
      [`<div aria-hidden="true"><span class="sr"/><button>b</button></div>`, 1],
      [`<ul aria-hidden="true"><li>one<li><a href="/x">x</a></ul>`, 1],
      [`<div aria-hidden=true><a href="/x">x</a></div>`, 0],
      [`<div aria-hidden="true"><span tabindex=0>x</span></div>`, 0],
      [`<div title="a>b" aria-hidden="true"><a href="/x">x</a></div>`, 0],
      [`<div aria-hidden="true"></span><a href="/x">x</a></div>`, 0],
    ];
    for (const [fragment, expected] of cases) {
      const without = checkpoint(page(fragment), "3.14");
      const withInert = checkpoint(page(fragment + `<div inert><p>x</p></div>`), "3.14");
      expect([fragment, focusableHidden(without)]).toEqual([fragment, expected]);
      expect([fragment, focusableHidden(withInert)]).toEqual([fragment, expected]);
    }
  });

  it("ignores inert markup inside scripts and comments", () => {
    const entry = checkpoint(
      page(`<script>const tpl = '<div inert>';</script>
<!-- <section inert> -->
<div aria-hidden="true"><a href="/x">x</a></div>`),
      "3.14",
    );
    expect(focusableHidden(entry)).toBe(1);
  });

  it("keeps an inert element without an end tag in the count", () => {
    const entry = checkpoint(
      page(`<div aria-hidden="true"><a href="/x">x</a></div>
<section inert><p>Unclosed section`),
      "3.14",
    );
    expect(focusableHidden(entry)).toBe(1);
  });

  it("does not treat an inert value in another attribute as inert", () => {
    const entry = checkpoint(
      page(`    <h1>Page</h1>
    <div aria-hidden="true" data-state="inert">
      <button>Hidden but focusable</button>
    </div>
    <p>A data attribute with the word inert does not remove the button from the tab order.</p>`),
      "3.14",
    );
    expect(entry.status).toBe("partial");
    expect(focusableHidden(entry)).toBe(1);
  });

  it("cuts a nested inert subtree of the same tag at its own end tag", () => {
    const entry = checkpoint(
      page(`<div inert><div><a href="/a">a</a></div></div>
<div aria-hidden="true"><a href="/b">b</a></div>`),
      "3.14",
    );
    expect(focusableHidden(entry)).toBe(1);
  });

  it("names inert as a fix in the recommendation", () => {
    const entry = checkpoint(page(`<div aria-hidden="true"><button>b</button></div>`), "3.14");
    expect(entry.recommendation).toContain("add the inert attribute to the container");
  });
});

describe("checkpoint 3.15 - dynamic widget state", () => {
  it("skips when no dynamic widgets or live regions are present", () => {
    const entry = checkpoint(wellStructuredHtml, "3.15");
    expect(entry.status).toBe("skip");
    expect(entry.max_score).toBe(0);
  });

  it("passes when widgets expose state and live regions", () => {
    const entry = checkpoint(
      page(
        `    <h1>Product filters</h1>
    <button aria-expanded="false" aria-controls="filters">Filters</button>
    <section id="filters" role="tabpanel" aria-selected="false">
      <button role="switch" aria-checked="false">In stock only</button>
    </section>
    <div role="status" aria-live="polite">Ready</div>`,
        "Filters",
      ),
      "3.15",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
    expect(entry.max_score).toBe(10);
  });

  it("passes for a disclosure button with state and a live region", () => {
    const html = `<html lang="en">
<head><title>Menu</title></head>
<body>
  <header>
    <button type="button" aria-expanded="false" aria-controls="site-menu">Menu</button>
    <nav id="site-menu" hidden><a href="/docs">Docs</a></nav>
  </header>
  <main>
    <h1>Home</h1>
    <p aria-live="polite"></p>
  </main>
</body>
</html>
`;
    const entry = checkpoint(html, "3.15");
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
  });

  it("passes for live regions on a page without widgets", () => {
    const entry = checkpoint(
      page(
        `    <h1>Install</h1>
    <span role="status" aria-live="polite"></span>`,
        "Copy",
      ),
      "3.15",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
  });

  it("counts a widget role with aria-expanded as one widget", () => {
    const entry = checkpoint(
      page(
        `    <h1>Menu</h1>
    <button role="menuitem" aria-expanded="false">More</button>
    <div role="status">Ready</div>`,
        "Menu",
      ),
      "3.15",
    );
    expect(entry.status).toBe("pass");
    expect(entry.score).toBe(10);
  });

  it("fails when dynamic widgets expose no state", () => {
    const entry = checkpoint(
      page(
        `    <h1>Product filters</h1>
    <section role="tabpanel">
      <button role="switch">In stock only</button>
    </section>`,
        "Filters",
      ),
      "3.15",
    );
    expect(entry.status).toBe("fail");
    expect(entry.score).toBe(0);
    expect(entry.max_score).toBe(10);
  });
});

describe("edge cases", () => {
  it("handles empty HTML", () => {
    const result = checkSemantics("");
    expect(result.category).toBe("semantics");
    expect(result.max_score).toBe(95);
    expect(Number.isInteger(result.score)).toBe(true);
    expect(result.checkpoints).toHaveLength(14);
  });

  it("handles HTML with only head, no body", () => {
    const result = checkSemantics(`<html lang="en">
<head><title>Head Only</title></head>
</html>
`);
    expect(result.max_score).toBe(95);
    expect(result.checkpoints).toHaveLength(14);
  });

  it("handles malformed HTML gracefully", () => {
    const result = checkSemantics(`<html lang="en">
<body>
  <h1>Unclosed heading
  <p>Unclosed paragraph with enough text content to pass the SSR content detection threshold of two hundred characters. This ensures we have meaningful text.
  <img src="test.jpg"
</body>
</html>
`);
    expect(result.category).toBe("semantics");
    expect(Number.isInteger(result.score)).toBe(true);
  });

  it.effect("url and headers parameters are ignored", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({});
      const input = (url: string, headers: Readonly<Record<string, string>>): CheckerInput => ({
        url,
        requestedUrl: url,
        finalUrl: url,
        html: wellStructuredHtml,
        headers,
        pageStatus: 200,
        surfaces: [],
        apiEndpoint: null,
        fetchResult: { final_url: url, original_url: url, redirect_chain: [], ssl_valid: true },
        completed: [],
        rules: elixirCheckerRules("2026-10-30"),
      });
      const first = yield* semanticsChecker
        .check(input("https://example.com", {}))
        .pipe(Effect.provide(stub.layer));
      const second = yield* semanticsChecker
        .check(
          input("https://other.example.org/page", {
            "content-type": "text/plain",
            "content-language": "nl",
          }),
        )
        .pipe(Effect.provide(stub.layer));
      expect(second).toEqual(first);
    }),
  );

  it("checkpoint IDs contain only current semantic checks", () => {
    expect(Arr.map(checkSemantics(wellStructuredHtml).checkpoints, (entry) => entry.id)).toEqual(
      ids,
    );
  });

  it("passing checkpoints have nil recommendation", () => {
    const passing = Arr.filter(
      checkSemantics(wellStructuredHtml).checkpoints,
      (entry) => entry.status === "pass",
    );
    expect(passing.length).toBeGreaterThan(0);
    for (const entry of passing) {
      expect(entry.recommendation, `${entry.id} passed with a recommendation`).toBeNull();
    }
  });

  it("failing/partial checkpoints have non-nil recommendation", () => {
    const failingOrPartial = Arr.filter(
      checkSemantics(spaShellHtml).checkpoints,
      (entry) => entry.status === "fail" || entry.status === "partial",
    );
    expect(failingOrPartial.length).toBeGreaterThan(0);
    for (const entry of failingOrPartial) {
      expect(entry.recommendation, `${entry.id} has no recommendation`).toBeTypeOf("string");
    }
  });
});

describe("site values in the output", () => {
  it("limits the title and the language value, and decides on the full values", () => {
    const title = repeat("Long title ", 1_000);
    const entry = checkpoint(`<html lang="en"><head><title>${title}</title></head></html>`, "3.12");
    expect(entry.reason_code).toBe("document_title_too_long");
    expect(entry.observed).toEqual({
      title: limitText(trim(title), "description"),
      length: length(trim(title)),
    });
    expect(entry.details_bindings).toEqual({ length: String(length(trim(title))) });

    const lang = `en-${repeat("x", 5_000)}`;
    const language = checkpoint(`<html lang="${lang}"><body>x</body></html>`, "3.6");
    expect(language.status).toBe("partial");
    expect(language.observed).toEqual({ lang: limitText(lang, "name") });
    expect(language.details_bindings).toEqual({ lang: limitText(lang, "name") });
    expect(Str.endsWith(limitText(lang, "name"), truncationMarker)).toBe(true);
  });
});
