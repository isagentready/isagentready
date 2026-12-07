/** Port of `test/isagentready/scanning/checkers/structured_data_checker_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { JsonValue } from "../../src/json.ts";
import {
  check,
  checkpoint,
  checkpointOf,
  details,
  htmlWithJsonLd,
} from "./structured-data/support.ts";

const url = "https://example.com";
const subpageUrl = "https://example.com/blog/post";

const bareHtml = (): string => htmlWithJsonLd([]);

const fullOrg = (): Readonly<Record<string, JsonValue>> => ({
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": "https://example.com/#org",
  name: "Example Corp",
  url: "https://example.com",
  logo: "https://example.com/logo.png",
  sameAs: ["https://twitter.com/example"],
  contactPoint: { "@type": "ContactPoint", telephone: "+1-800-555-0100" },
});

const faqWithAnswer = (answer: string): Readonly<Record<string, JsonValue>> => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  publisher: { "@id": "https://example.com/#org" },
  mainEntity: [
    {
      "@type": "Question",
      name: "What is this?",
      acceptedAnswer: { "@type": "Answer", text: answer },
    },
  ],
});

const fullFaq = (): Readonly<Record<string, JsonValue>> => faqWithAnswer("An example.");

const faqBody = `<article>
  <h1>Test Article</h1>
  <p>This is the primary editorial content represented by the Article entity.</p>
</article>
<section>
  <h2>Frequently asked questions</h2>
  <h3>What is this?</h3>
  <p>An example.</p>
</section>
`;

const fullArticleWithAuthor = (): Readonly<Record<string, JsonValue>> => ({
  "@context": "https://schema.org",
  "@type": "Article",
  headline: "Test Article",
  author: { "@type": "Person", name: "Jane Smith", url: "https://example.com/team/jane" },
  datePublished: "2026-01-15",
  dateModified: "2026-02-28",
});

const fullBreadcrumb = (): Readonly<Record<string, JsonValue>> => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: "Home", item: "https://example.com/" },
    { "@type": "ListItem", position: 2, name: "Blog", item: "https://example.com/blog" },
  ],
});

const website = (
  context: JsonValue = "https://schema.org",
): Readonly<Record<string, JsonValue>> => ({
  "@context": context,
  "@type": "WebSite",
  name: "Test",
  url: "https://example.com",
});

const richHtml = (): string =>
  htmlWithJsonLd([fullOrg(), fullFaq(), fullBreadcrumb(), fullArticleWithAuthor()], faqBody);

describe("check/3 result structure", () => {
  it("returns correct category and checkpoint count", () => {
    const result = check(url, bareHtml());
    expect(result.category).toBe("structured_data");
    // Generic pages exclude surface-specific, cascaded, and network-backed checks.
    expect(result.max_score).toBe(35);
    expect(result.checkpoints).toHaveLength(8);
    expect(result.score).toBe(Arr.reduce(result.checkpoints, 0, (sum, item) => sum + item.score));
  });

  it("returns max_score 35 for generic subpages without JSON-LD or FAQ content", () => {
    expect(check(subpageUrl, bareHtml()).max_score).toBe(35);
  });

  it("returns max_score 55 for generic subpages with WebSite JSON-LD", () => {
    expect(check(subpageUrl, htmlWithJsonLd([website()])).max_score).toBe(55);
  });

  it("all checkpoints have required fields", () => {
    for (const item of check(url, bareHtml()).checkpoints) {
      expect(item).toHaveProperty("recommendation");
      expect(["pass", "partial", "fail", "skip"]).toContain(item.status);
      expect(item.score).toBeGreaterThanOrEqual(0);
      expect(item.score).toBeLessThanOrEqual(item.max_score);
    }
  });

  it("lists the checkpoints in the Elixir order", () => {
    expect(Arr.map(check(url, bareHtml()).checkpoints, (item) => item.id)).toEqual([
      "2.1",
      "2.2",
      "2.3",
      "2.4",
      "2.6",
      "2.7",
      "2.8",
      "2.9",
    ]);
  });
});

describe("rich HTML with all structured data", () => {
  it("achieves maximum score", () => {
    expect(check(subpageUrl, richHtml()).score).toBe(95);
  });

  it("all checkpoints pass", () => {
    // 2.9 needs a fetcher to verify trust pages; without one it is an explicit skip.
    for (const item of check(subpageUrl, richHtml()).checkpoints) {
      if (item.status !== "skip") {
        expect([item.id, item.status]).toEqual([item.id, "pass"]);
      }
    }
  });
});

describe("checkpoint 2.1 - JSON-LD present", () => {
  it("fails when no JSON-LD blocks", () => {
    const item = checkpoint(url, bareHtml(), "2.1");
    expect([item.status, item.score, item.max_score]).toEqual(["fail", 0, 20]);
    expect(item.reason_code).toBe("json_ld_missing");
    expect(item.observed).toEqual({ json_ld_blocks: 0 });
    expect(item.code_example).toContain('"url": "https://example.com"');
  });

  it("passes with valid JSON-LD with schema.org context", () => {
    const item = checkpoint(url, htmlWithJsonLd([website()]), "2.1");
    expect([item.status, item.score]).toEqual(["pass", 20]);
    expect(item.reason_code).toBeUndefined();
  });

  it("handles http://schema.org context", () => {
    const item = checkpoint(url, htmlWithJsonLd([website("http://schema.org")]), "2.1");
    expect([item.status, item.score]).toEqual(["pass", 20]);
  });

  it("fails when JSON-LD is present but without @context", () => {
    const item = checkpoint(url, htmlWithJsonLd([{ "@type": "WebSite", name: "Test" }]), "2.1");
    expect([item.status, item.score]).toEqual(["fail", 0]);
  });

  it("handles malformed JSON gracefully", () => {
    const html = `<html><head>
<script type="application/ld+json">{ this is not valid json }</script>
</head><body></body></html>`;
    const item = checkpoint(url, html, "2.1");
    expect([item.status, item.score]).toEqual(["fail", 0]);
  });

  it("counts multiple valid blocks", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": "Organization", name: "Org", url },
      { "@context": "https://schema.org", "@type": "WebSite", name: "Site", url },
    ]);
    const item = checkpoint(url, html, "2.1");
    expect(item.status).toBe("pass");
    expect(details(item)).toContain("2 valid JSON-LD block");
    expect(item.details_bindings).toEqual({ count: "2" });
  });

  it("handles @graph with top-level @context", () => {
    const html = htmlWithJsonLd([
      {
        "@context": "https://schema.org",
        "@graph": [{ "@type": "Organization", name: "Test", url }],
      },
    ]);
    const present = checkpoint(url, html, "2.1");
    expect([present.status, present.score]).toEqual(["pass", 20]);
  });
});

describe("checkpoint 2.2 - Organization / WebSite schema", () => {
  it("fails when no Organization or WebSite type", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": "Article", headline: "A post" },
    ]);
    const item = checkpoint(url, html, "2.2");
    expect([item.status, item.score, item.reason_code]).toEqual([
      "fail",
      0,
      "organization_schema_missing",
    ]);
    expect(item.observed).toEqual({});
  });

  it("passes with Organization having name and url", () => {
    const item = checkpoint(url, htmlWithJsonLd([fullOrg()]), "2.2");
    expect([item.status, item.score]).toEqual(["pass", 15]);
  });

  it("partial when Organization exists but missing required props", () => {
    const html = htmlWithJsonLd([{ "@context": "https://schema.org", "@type": "Organization" }]);
    const item = checkpoint(url, html, "2.2");
    expect([item.status, item.score]).toEqual(["partial", 7]);
    expect(item.reason_code).toBe("organization_schema_missing_properties");
    expect(item.observed).toEqual({ types: "Organization", missing: ["name", "url"] });
    expect(item.recommendation_bindings).toEqual({ types: "Organization" });
  });

  it("includes bonus properties in details", () => {
    const item = checkpoint(url, htmlWithJsonLd([fullOrg()]), "2.2");
    expect(item.details_bindings).toEqual({
      types: "Organization",
      bonus_props: "logo, sameAs, contactPoint",
    });
    expect(details(item)).toBe(
      "Found Organization with required properties (name, url). Bonus properties: logo, sameAs, contactPoint.",
    );
  });

  it("handles WebSite type", () => {
    const item = checkpoint(url, htmlWithJsonLd([website()]), "2.2");
    expect([item.status, item.score]).toEqual(["pass", 15]);
    expect(item.details_bindings).toEqual({ types: "WebSite" });
  });

  it("handles @type as array", () => {
    const html = htmlWithJsonLd([
      {
        "@context": "https://schema.org",
        "@type": ["Organization", "LocalBusiness"],
        name: "Local Biz",
        url,
        address: "123 Main St",
      },
    ]);
    const item = checkpoint(url, html, "2.2");
    expect([item.status, item.score]).toEqual(["pass", 15]);
    expect(item.details_bindings).toEqual({
      types: "Organization, LocalBusiness",
      bonus_props: "address",
    });
  });

  it("does not count a name or url that is null", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": "WebSite", name: null, url },
    ]);
    expect(checkpoint(url, html, "2.2").status).toBe("partial");
  });
});

describe("checkpoint 2.3 - High-value schema types", () => {
  const skipped = (html: string): void => {
    const item = checkpoint(url, html, "2.3");
    expect([item.status, item.score, item.max_score]).toEqual(["skip", 0, 0]);
  };

  it("skips when no primary page surface is present", () => {
    const item = checkpoint(url, htmlWithJsonLd([fullOrg()]), "2.3");
    expect([item.status, item.score, item.max_score]).toEqual(["skip", 0, 0]);
    expect(item.details).toContain(
      "No editorial, product, local-business, or service page surface",
    );
  });

  it("skips FAQPage because it is not a primary page surface", () => {
    skipped(htmlWithJsonLd([fullFaq()]));
  });

  it("skips incomplete FAQPage because it is not a primary page surface", () => {
    skipped(htmlWithJsonLd([{ "@context": "https://schema.org", "@type": "FAQPage" }]));
  });

  it("passes with Article having headline", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": "Article", url, headline: "My Article" },
    ]);
    const item = checkpoint(url, html, "2.3");
    expect([item.status, item.score]).toEqual(["pass", 20]);
    expect(item.details_bindings).toEqual({ types: "Article", validated_types: ["Article"] });
  });

  it("passes with Product having name", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": "Product", url, name: "Widget" },
    ]);
    const primary = checkpoint(url, html, "2.3");
    expect([primary.status, primary.score]).toEqual(["pass", 20]);
  });

  it("skips non-primary types inside @graph", () => {
    skipped(
      htmlWithJsonLd([
        {
          "@context": "https://schema.org",
          "@graph": [
            { "@type": "Organization", name: "Org", url },
            { "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: "Q?" }] },
          ],
        },
      ]),
    );
  });

  it("skips types that are not a primary page surface", () => {
    const entities: ReadonlyArray<Readonly<Record<string, JsonValue>>> = [
      {
        "@type": "SoftwareApplication",
        name: "Club Wize",
        applicationCategory: "BusinessApplication",
        offers: { "@type": "AggregateOffer", lowPrice: "35", highPrice: "55" },
      },
      { "@type": "WebApplication", name: "MyApp" },
      { "@type": "MobileApplication", name: "MyApp", operatingSystem: "iOS" },
      {
        "@type": "VideoObject",
        name: "Product Demo",
        thumbnailUrl: "https://example.com/thumb.jpg",
        uploadDate: "2026-01-15",
      },
      { "@type": "Course", name: "Intro to AI", description: "Learn the basics of AI" },
      { "@type": "Course", name: "Intro to AI" },
      {
        "@type": "JobPosting",
        title: "Senior Developer",
        description: "We are looking for a senior developer",
        datePosted: "2026-01-15",
        hiringOrganization: { "@type": "Organization", name: "Acme Corp" },
      },
      { "@type": "JobPosting", title: "Senior Developer" },
      {
        "@type": "QAPage",
        mainEntity: {
          "@type": "Question",
          name: "How do I reset my password?",
          answerCount: 1,
          acceptedAnswer: { "@type": "Answer", text: "Click forgot password." },
        },
      },
    ];
    for (const entity of entities) {
      skipped(htmlWithJsonLd([{ "@context": "https://schema.org", ...entity }]));
    }
  });

  it("passes with NewsArticle having headline", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": "NewsArticle", url, headline: "Breaking News" },
    ]);
    const item = checkpoint(url, html, "2.3");
    expect([item.status, item.score]).toEqual(["pass", 20]);
    expect(details(item)).toContain("NewsArticle");
  });

  it("passes with BlogPosting having headline", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": "BlogPosting", url, headline: "My Blog Post" },
    ]);
    const primary = checkpoint(url, html, "2.3");
    expect([primary.status, primary.score]).toEqual(["pass", 20]);
  });
});

describe("checkpoint 2.4 - Entity linking (@id)", () => {
  it("skips when no JSON-LD present with max_score 0 (cascaded)", () => {
    const item = checkpoint(url, bareHtml(), "2.4");
    expect([item.status, item.score, item.max_score]).toEqual(["skip", 0, 0]);
    expect(item.details).toContain("No JSON-LD present");
  });

  it("does not skip when JSON-LD decodes but has no Schema.org context", () => {
    const item = checkpoint(url, htmlWithJsonLd([{ "@type": "Thing" }]), "2.4");
    expect([item.status, item.reason_code, item.observed]).toEqual([
      "fail",
      "entity_ids_missing",
      { id_count: 0 },
    ]);
    expect(item.recommendation_bindings).toEqual({ domain: "example.com" });
  });

  it("fails when no entities have @id", () => {
    const item = checkpoint(url, htmlWithJsonLd([website()]), "2.4");
    expect([item.status, item.score]).toEqual(["fail", 0]);
  });

  it("partial when entity has @id but no cross-references", () => {
    const item = checkpoint(url, htmlWithJsonLd([fullOrg()]), "2.4");
    expect([item.status, item.score]).toEqual(["partial", 7]);
    expect(item.details).toContain("no cross-references");
    expect(item.recommendation).toContain("cross-reference");
    expect(item.observed).toEqual({ id_count: 1, cross_references: 0 });
  });

  it("detects cross-references between entities", () => {
    const html = htmlWithJsonLd([
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", "@id": "https://example.com/#org", name: "Corp", url },
          {
            "@type": "WebSite",
            "@id": "https://example.com/#website",
            name: "Site",
            url,
            publisher: { "@id": "https://example.com/#org" },
          },
        ],
      },
    ]);
    const item = checkpoint(url, html, "2.4");
    expect([item.status, item.score]).toEqual(["pass", 10]);
    expect(item.details).toContain("cross-reference");
    expect(item.details_bindings).toEqual({ id_count: "2", cross_refs: "1" });
  });

  it("counts references in nested maps and in maps inside lists, as Elixir does", () => {
    const html = htmlWithJsonLd([
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", "@id": "a" },
          {
            "@type": "WebSite",
            "@id": "b",
            // A map in a list is read as a map, so its own @id is not a reference.
            about: [{ "@id": "a" }, { inner: { "@id": "a" } }, [{ inner: { "@id": "a" } }]],
            // A map value with a string @id is a reference and is not read further.
            publisher: { "@id": "a", inner: { "@id": "a" } },
            // A map value without a string @id is read further.
            creator: { "@id": 1, inner: { "@id": "b" } },
          },
        ],
      },
    ]);
    expect(checkpoint(url, html, "2.4").details_bindings).toEqual({
      id_count: "2",
      cross_refs: "3",
    });
  });
});

describe("checkpoint 2.5 - BreadcrumbList markup (retired)", () => {
  const breadcrumbCases: ReadonlyArray<readonly [string, string]> = [
    [url, htmlWithJsonLd([fullOrg()])],
    [subpageUrl, htmlWithJsonLd([fullOrg()])],
    [subpageUrl, htmlWithJsonLd([fullBreadcrumb()])],
    [
      subpageUrl,
      htmlWithJsonLd([
        {
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home" },
            { "@type": "ListItem", position: 2, name: "Blog", item: "https://example.com/blog" },
          ],
        },
      ]),
    ],
    [
      subpageUrl,
      htmlWithJsonLd([
        {
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home", "@id": "https://example.com/" },
          ],
        },
      ]),
    ],
    [
      subpageUrl,
      htmlWithJsonLd([
        { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [] },
      ]),
    ],
    [
      subpageUrl,
      htmlWithJsonLd([
        {
          "@context": "https://schema.org",
          "@type": ["BreadcrumbList", "ItemList"],
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home", item: "https://example.com/" },
          ],
        },
      ]),
    ],
  ];

  it("is never emitted", () => {
    for (const [pageUrl, html] of breadcrumbCases) {
      expect(checkpointOf(check(pageUrl, html), "2.5")).toBeUndefined();
    }
  });
});

describe("checkpoint 2.6 - Schema validation", () => {
  it("skips when no JSON-LD present with max_score 0 (cascaded)", () => {
    const item = checkpoint(url, bareHtml(), "2.6");
    expect([item.status, item.score, item.max_score]).toEqual(["skip", 0, 0]);
  });

  it("passes with well-formed schemas", () => {
    const item = checkpoint(url, htmlWithJsonLd([fullOrg(), fullFaq()]), "2.6");
    expect([item.status, item.score]).toEqual(["pass", 10]);
  });

  it("partial when entity missing required props", () => {
    const html = htmlWithJsonLd([{ "@context": "https://schema.org", "@type": "Organization" }]);
    const item = checkpoint(url, html, "2.6");
    expect([item.status, item.score, item.reason_code]).toEqual([
      "partial",
      5,
      "schema_validation_minor_issues",
    ]);
    expect(item.observed).toEqual({
      issues: ["Organization missing required properties: name, url"],
    });
  });

  it("detects empty required fields", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": "Organization", name: "", url },
    ]);
    const item = checkpoint(url, html, "2.6");
    expect(item.score).toBeLessThan(10);
    expect(details(item)).toContain("empty required fields");
  });

  it("detects duplicate @type in same block", () => {
    const html = htmlWithJsonLd([
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", name: "A", url: "https://a.com" },
          { "@type": "Organization", name: "B", url: "https://b.com" },
        ],
      },
    ]);
    const item = checkpoint(url, html, "2.6");
    expect(item.score).toBeLessThan(10);
    expect(details(item)).toContain("Duplicate @type");
  });

  it("fails with many validation issues", () => {
    const html = htmlWithJsonLd([
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization" },
          { "@type": "Organization" },
          { "@type": "Article" },
          { "@type": "FAQPage" },
        ],
      },
    ]);
    const item = checkpoint(url, html, "2.6");
    expect([item.status, item.score, item.reason_code]).toEqual([
      "fail",
      0,
      "schema_validation_issues",
    ]);
    expect(item.observed).toEqual({
      issues: [
        "Duplicate @type in same block: Organization",
        "Organization missing required properties: name, url",
        "Organization missing required properties: name, url",
        "Article missing required properties: headline",
        "FAQPage missing required properties: mainEntity",
      ],
      issue_count: 5,
    });
  });

  it("keeps at most five issues and counts all of them", () => {
    const html = htmlWithJsonLd([
      {
        "@context": "https://schema.org",
        "@graph": Arr.makeBy(7, () => ({ "@type": "Article", headline: "" })),
      },
    ]);
    const item = checkpoint(url, html, "2.6");
    expect(item.observed).toMatchObject({ issue_count: 8 });
    const issues = item.details_bindings?.["issues"];
    expect(Str.split(typeof issues === "string" ? issues : "", "; ")).toHaveLength(5);
  });

  it("checks duplicates in a block without a Schema.org context", () => {
    const html = htmlWithJsonLd([
      { "@type": "A", "@graph": [{ "@type": "Thing" }, { "@type": "Thing" }] },
    ]);
    expect(checkpoint(url, html, "2.6").observed).toEqual({
      issues: ["Duplicate @type in same block: Thing"],
    });
  });
});

describe("checkpoint 2.7 - FAQPage schema", () => {
  const faqCheckpoint = (faq: JsonValue, body: string) =>
    checkpoint(url, htmlWithJsonLd([faq], body), "2.7");

  it("pass with valid FAQPage containing Question/Answer pairs", () => {
    const item = faqCheckpoint(
      fullFaq(),
      "<section><h2>Frequently asked questions</h2><h3>What is this?</h3><p>An example.</p></section>",
    );
    expect([item.status, item.score]).toEqual(["pass", 10]);
    expect(details(item)).toContain("1 valid Question/Answer pair");
  });

  it("pass with multiple Question/Answer pairs", () => {
    const faq: JsonValue = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "What is this?",
          acceptedAnswer: { "@type": "Answer", text: "An example." },
        },
        {
          "@type": "Question",
          name: "How does it work?",
          acceptedAnswer: { "@type": "Answer", text: "Very well." },
        },
      ],
    };
    const item = faqCheckpoint(
      faq,
      "<section><h2>Frequently asked questions</h2><h3>What is this?</h3><p>An example.</p><h3>How does it work?</h3><p>Very well.</p></section>",
    );
    expect([item.status, item.score]).toEqual(["pass", 10]);
    expect(details(item)).toContain("2 valid Question/Answer pair");
  });

  it("partial when FAQPage present but missing Question items", () => {
    const item = faqCheckpoint(
      { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [] },
      "<p>Hello</p>",
    );
    expect([item.status, item.score, item.reason_code]).toEqual([
      "partial",
      5,
      "faq_schema_no_valid_pairs",
    ]);
    expect(item.observed).toEqual({ questions: 0 });
  });

  it("partial when FAQPage has Questions without acceptedAnswer", () => {
    const item = faqCheckpoint(
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: [{ "@type": "Question", name: "What is this?" }],
      },
      "<p>Hello</p>",
    );
    expect([item.status, item.score]).toEqual(["partial", 5]);
  });

  it("reads a single mainEntity and a null mainEntity as one question, as Elixir does", () => {
    const single = faqCheckpoint(
      {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: { "@type": "Question", name: "What is this?" },
      },
      "<p>Hello</p>",
    );
    expect(single.observed).toEqual({ questions: 1 });
    const nullEntity = faqCheckpoint(
      { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: null },
      "<p>Hello</p>",
    );
    expect(nullEntity.observed).toEqual({ questions: 1 });
  });

  it("skip when the page has neither visible FAQ content nor FAQPage schema", () => {
    const item = checkpoint(url, htmlWithJsonLd([fullOrg()]), "2.7");
    expect([item.status, item.score, item.max_score]).toEqual(["skip", 0, 0]);
  });

  it("skip when the page has no visible FAQ content and no JSON-LD", () => {
    const item = checkpoint(url, bareHtml(), "2.7");
    expect([item.status, item.score, item.max_score]).toEqual(["skip", 0, 0]);
  });

  it("fail when visible FAQ content has no FAQPage schema", () => {
    const item = faqCheckpoint(
      fullOrg(),
      "<section><h2>Frequently asked questions</h2><h3>What is this?</h3><p>An example.</p></section>",
    );
    expect([item.status, item.score, item.max_score, item.reason_code]).toEqual([
      "fail",
      0,
      10,
      "faq_schema_missing",
    ]);
    expect(item.observed).toEqual({ visible_faq: true });
  });

  it("fail for a language-neutral FAQ region without schema", () => {
    const body = `<section id="faq">
  <h2>Preguntas frecuentes</h2>
  <h3>¿Qué es esto?</h3>
  <p>Un ejemplo.</p>
</section>`;
    const item = faqCheckpoint(fullOrg(), body);
    expect([item.status, item.max_score]).toEqual(["fail", 10]);
  });

  it("handles invalid UTF-8 in visible FAQ text", () => {
    // The fetcher replaces the invalid byte 0xFF with U+FFFD before a checker sees the page.
    const body =
      '<section id="faq"><h2>FAQ</h2><h3>What is this?</h3><p>Invalid � text.</p></section>';
    const item = faqCheckpoint(fullOrg(), body);
    expect([item.status, item.max_score]).toEqual(["fail", 10]);
  });

  it("skip when FAQ-like content is hidden or inert", () => {
    const body = `<section hidden>
  <h2>Frequently asked questions</h2>
  <h3>What is hidden?</h3>
  <p>This answer is not visible.</p>
</section>
<section inert>
  <h2>Frequently asked questions</h2>
  <h3>What is inactive?</h3>
  <p>This answer is not available.</p>
</section>`;
    const item = faqCheckpoint(fullOrg(), body);
    expect([item.status, item.max_score]).toEqual(["skip", 0]);
  });

  it("does not pass FAQPage schema without corresponding visible Q&A", () => {
    const item = checkpoint(url, htmlWithJsonLd([fullFaq()]), "2.7");
    expect(item.status).not.toBe("pass");
    expect(item.score).toBeLessThan(item.max_score);
  });

  it("passes matching visible Q&A without requiring an English FAQ heading", () => {
    const item = faqCheckpoint(fullFaq(), "<main><h2>What is this?</h2><p>An example.</p></main>");
    expect(item.status).toBe("pass");
    expect(item.score).toBe(item.max_score);
  });

  it("matches answers whose paragraphs sit in separate elements", () => {
    const faq = faqWithAnswer("First paragraph.\n\nSecond paragraph.");
    const status = (answerMarkup: string): string =>
      faqCheckpoint(
        faq,
        `<section id="faq"><details><summary>What is this?</summary>${answerMarkup}</details></section>`,
      ).status;
    for (const markup of [
      "<div><p>First paragraph.</p>\n\n<p>Second paragraph.</p></div>",
      "<p>First paragraph.</p>\n<p>Second paragraph.</p>",
      "<p>First paragraph.</p><p>Second paragraph.</p>",
      '<p><span class="block">First paragraph.</span>\n\n<span class="block">Second paragraph.</span></p>',
      "<p>First paragraph.<br/>\n<br/>\nSecond paragraph.</p>",
      "<p>First para<strong>graph</strong>.\n\nSecond paragraph.</p>",
    ]) {
      expect([markup, status(markup)]).toEqual([markup, "pass"]);
    }
    expect(status("<p>First paragraph.</p><p>Other text.</p>")).toBe("fail");
  });

  it("matches answers whose schema text contains HTML", () => {
    const faq: JsonValue = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "Q &amp; A?",
          acceptedAnswer: {
            "@type": "Answer",
            text: '<p>Tom &amp; Jerry <a href="/x">agree</a>.</p><ul><li>One</li><li>Two</li></ul>',
          },
        },
      ],
    };
    const status = (answerMarkup: string): string =>
      faqCheckpoint(
        faq,
        `<section id="faq"><h3>Q &amp; A?</h3><div>${answerMarkup}</div></section>`,
      ).status;
    expect(
      status('<p>Tom &amp; Jerry <a href="/x">agree</a>.</p><ul><li>One</li><li>Two</li></ul>'),
    ).toBe("pass");
    expect(status("<p>Tom &amp; Jerry disagree.</p>")).toBe("fail");

    const markupOnly: JsonValue = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "Q &amp; A?",
          acceptedAnswer: { "@type": "Answer", text: '<img src="x.png">' },
        },
      ],
    };
    const item = faqCheckpoint(
      markupOnly,
      '<section id="faq"><h3>Q &amp; A?</h3><p>Anything.</p></section>',
    );
    expect(item.status).not.toBe("pass");
  });

  it("reads a plain less-than sign in schema text as text", () => {
    const status = (answer: string, visibleAnswer: string): string =>
      faqCheckpoint(
        faqWithAnswer(answer),
        `<section id="faq"><h3>What is this?</h3><p>${visibleAnswer}</p></section>`,
      ).status;
    expect(status("Press <Enter> to confirm.", "Press &lt;Enter&gt; to confirm.")).toBe("pass");
    expect(status("Use a<b to compare.", "Use a&lt;b to compare.")).toBe("pass");
    expect(status("Price <EUR 50 per month, cancel any time.", "Price on request.")).toBe("fail");
  });

  it("counts accordion questions once and excludes the FAQ title", () => {
    const body = `<section id="faq">
  <h2>What are the frequently asked questions?</h2>
  <h3><button>What is this?</button></h3>
  <div><p>An example.</p></div>
</section>
`;
    const status = (visibleBody: string): string => faqCheckpoint(fullFaq(), visibleBody).status;
    expect(status(body)).toBe("pass");
    expect(status(Str.replace(body, "</section>", "<h3>Another question?</h3></section>"))).toBe(
      "fail",
    );
    expect(
      status(
        Str.replace(body, "<div><p>An example.</p></div>", "<div hidden><p>An example.</p></div>"),
      ),
    ).toBe("fail");
  });

  it("reads answers in collapsed accordion panels as visible", () => {
    const status = (panel: string): string =>
      faqCheckpoint(
        fullFaq(),
        `<section id="faq"><h3><button>What is this?</button></h3>${panel}</section>`,
      ).status;
    expect(status('<div class="panel" inert><p>An example.</p></div>')).toBe("pass");
    expect(status('<div hidden="until-found"><p>An example.</p></div>')).toBe("pass");
    expect(status('<div hidden="UNTIL-FOUND"><p>An example.</p></div>')).toBe("pass");
    expect(status("<div hidden><p>An example.</p></div>")).toBe("fail");
    expect(status('<div aria-hidden="true"><p>An example.</p></div>')).toBe("fail");
    expect(status('<div aria-hidden="TRUE"><p>An example.</p></div>')).toBe("fail");
    expect(status('<div aria-hidden="false"><p>An example.</p></div>')).toBe("pass");
    expect(status("<div inert><p>An example.</p><button>Contact us</button></div>")).toBe("pass");
  });

  it("reads a page that starts with an XML declaration", () => {
    const body = '<section id="faq"><h3>What is this?</h3><p>An example.</p></section>';
    const html = `<?xml version="1.0" encoding="utf-8"?>${htmlWithJsonLd([fullFaq()], body)}`;
    expect(checkpoint(url, html, "2.7").status).toBe("pass");
  });

  it("does not read inert questions as visible", () => {
    expect(
      faqCheckpoint(fullFaq(), "<div inert><p>What is this?</p><p>An example.</p></div>").status,
    ).not.toBe("pass");
    expect(
      faqCheckpoint(
        fullFaq(),
        '<section id="faq"><h3 inert>What is this?</h3><p>An example.</p></section>',
      ).status,
    ).not.toBe("pass");
  });

  it("does not read an inert panel that holds a question as visible", () => {
    // `inert_answer_panel?/2`: a question inside the panel makes it an inactive FAQ.
    expect(
      faqCheckpoint(
        fullFaq(),
        '<section id="faq"><h3>What is this?</h3><div inert><p>An example.</p><h4>Why?</h4></div></section>',
      ).status,
    ).toBe("fail");
  });

  it("chooses the smallest FAQ region", () => {
    // The body and the section are both FAQ regions. The section is smaller and has one question.
    const body =
      '<h2>FAQ</h2><h3>Other question?</h3><section id="faq"><h3>What is this?</h3><p>An example.</p></section>';
    expect(faqCheckpoint(fullFaq(), body).status).toBe("pass");
  });

  it("finds an FAQ region by its data-faq attribute or a class word", () => {
    for (const attributes of ['data-faq=""', 'class="page-faq"', 'class="faq_list"', 'id="FAQ"']) {
      const body = `<section ${attributes}><h3>What is this?</h3><p>An example.</p></section><p>Other text.</p>`;
      expect([attributes, faqCheckpoint(fullOrg(), body).status]).toEqual([attributes, "fail"]);
    }
    const notMarker = '<section class="faqs"><h3>What is this?</h3><p>An example.</p></section>';
    expect(faqCheckpoint(fullOrg(), notMarker).status).toBe("skip");
  });
});

describe("checkpoint 2.8 - Author attribution", () => {
  const article = (author: JsonValue): string =>
    htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": "Article", url, headline: "Test", author },
    ]);

  it("pass with Person author in JSON-LD", () => {
    const item = checkpoint(
      url,
      article({ "@type": "Person", name: "Jane Smith", url: "https://example.com/team/jane" }),
      "2.8",
    );
    expect([item.status, item.score]).toEqual(["pass", 10]);
    expect(item.details).toContain("Person");
  });

  it("pass with Organization author in JSON-LD", () => {
    const item = checkpoint(url, article({ "@type": "Organization", name: "Example Corp" }), "2.8");
    expect([item.status, item.score]).toEqual(["pass", 10]);
  });

  it("pass with multiple authors (array)", () => {
    const item = checkpoint(
      url,
      article([
        { "@type": "Person", name: "Jane Smith" },
        { "@type": "Person", name: "John Doe" },
      ]),
      "2.8",
    );
    expect([item.status, item.score]).toEqual(["pass", 10]);
  });

  it("partial with meta author tag", () => {
    const html = `<!DOCTYPE html>
<html>
<head>
  <meta property="og:type" content="article">
  <meta name="author" content="Jane Smith">
</head>
<body><p>Hello</p></body>
</html>`;
    const item = checkpoint(url, html, "2.8");
    expect([item.status, item.score, item.reason_code]).toEqual(["partial", 7, "author_meta_only"]);
    expect(item.observed).toEqual({ source: "meta" });
    expect(item.details).toContain("meta tag");
  });

  it("partial with rel=author link", () => {
    const html = `<!DOCTYPE html>
<html>
<head><meta property="og:type" content="article"></head>
<body>
  <a rel="author" href="https://example.com/team/jane">Jane Smith</a>
</body>
</html>`;
    const item = checkpoint(url, html, "2.8");
    expect([item.status, item.score, item.reason_code]).toEqual(["partial", 5, "author_rel_only"]);
    expect(item.observed).toEqual({ source: "rel" });
    expect(item.details).toContain('rel="author"');
  });

  it("partial with a usable root-relative rel=author link", () => {
    const html = `<!DOCTYPE html>
<html>
<head><meta property="og:type" content="article"></head>
<body>
  <a rel="author" href="/team/jane">Jane Smith</a>
</body>
</html>`;
    const item = checkpoint(url, html, "2.8");
    expect([item.status, item.score]).toEqual(["partial", 5]);
  });

  it("reads rel as a list of words and the link element as well", () => {
    const html = `<!DOCTYPE html><html><head><meta property="og:type" content="article">
<link rel="me  AUTHOR" href=" https://example.com/team/jane "></head><body></body></html>`;
    expect(checkpoint(url, html, "2.8").score).toBe(5);
  });

  it("empty and malformed rel=author links do not count", () => {
    for (const href of ["", "relative/path", "https://", "javascript:void(0)", "/", "//host/x"]) {
      const html = `<!DOCTYPE html>
<html>
<head><meta property="og:type" content="article"></head>
<body><a rel="author" href="${href}">Jane Smith</a></body>
</html>`;
      expect([href, checkpoint(url, html, "2.8").status]).toEqual([href, "fail"]);
    }
  });

  it("fail with no author signals", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": "Article", url, headline: "Test" },
    ]);
    const item = checkpoint(url, html, "2.8");
    expect([item.status, item.score, item.max_score, item.reason_code]).toEqual([
      "fail",
      0,
      10,
      "author_missing",
    ]);
    expect(item.observed).toEqual({});
    expect(item.details).toContain("No author attribution found");
  });

  it("does not match author without name property", () => {
    const item = checkpoint(url, article({ "@type": "Person" }), "2.8");
    expect([item.status, item.score]).toEqual(["fail", 0]);
  });

  it("pass with @id reference to Person in @graph", () => {
    const html = htmlWithJsonLd([
      {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@id": "https://example.com/#bart",
            "@type": "Person",
            name: "Bart Waardenburg",
            url: "https://example.com",
          },
          {
            "@type": "Article",
            url,
            headline: "My article",
            author: { "@id": "https://example.com/#bart" },
          },
        ],
      },
    ]);
    const item = checkpoint(url, html, "2.8");
    expect([item.status, item.score]).toEqual(["pass", 10]);
  });

  it("resolves only a reference with @id as its single key, to the first matching entity", () => {
    const graph = (author: JsonValue, people: ReadonlyArray<JsonValue>): string =>
      htmlWithJsonLd([
        {
          "@context": "https://schema.org",
          "@graph": [...people, { "@type": "Article", url, headline: "A", author }],
        },
      ]);
    const person = (name: string): JsonValue => ({ "@id": "p", "@type": "Person", name });
    expect(checkpoint(url, graph({ "@id": "p" }, [person(""), person("Jane")]), "2.8").status).toBe(
      "fail",
    );
    expect(checkpoint(url, graph({ "@id": "p", extra: 1 }, [person("Jane")]), "2.8").status).toBe(
      "fail",
    );
    // `Map.get(entity, "@id") == id` compares terms: an object id matches without key order.
    expect(
      checkpoint(
        url,
        graph({ "@id": { b: 1, a: [1] } }, [
          { "@id": { a: [1], b: 1 }, "@type": "Person", name: "Jane" },
        ]),
        "2.8",
      ).status,
    ).toBe("pass");
  });

  it("meta author takes priority over rel=author", () => {
    const html = `<!DOCTYPE html>
<html>
<head>
  <meta property="og:type" content="article">
  <meta name="author" content="Jane Smith">
</head>
<body>
  <a rel="author" href="https://example.com/team/jane">Jane Smith</a>
</body>
</html>`;
    const item = checkpoint(url, html, "2.8");
    // Meta author (7 pts) takes priority over rel=author (5 pts)
    expect([item.status, item.score]).toEqual(["partial", 7]);
  });
});

describe("edge cases", () => {
  it("handles HTML with no head section", () => {
    const result = check(url, "<html><body><p>Content</p></body></html>");
    expect(result.category).toBe("structured_data");
    expect(result.score).toBe(0);
    expect(result.checkpoints).toHaveLength(8);
  });

  it("handles empty HTML", () => {
    const result = check(url, "");
    expect([result.category, result.score]).toEqual(["structured_data", 0]);
  });

  it("handles multiple @graph blocks across separate script tags", () => {
    const html = htmlWithJsonLd([
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", "@id": "https://example.com/#org", name: "Corp", url },
        ],
      },
      {
        "@context": "https://schema.org",
        "@graph": [{ "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: "Q?" }] }],
      },
    ]);
    const result = check(url, html);
    expect(Arr.map(["2.1", "2.2", "2.3", "2.4"], (id) => checkpointOf(result, id)?.status)).toEqual(
      ["pass", "pass", "skip", "partial"],
    );
  });

  it("handles @context as array, as a map with @vocab, and as a mixed list", () => {
    for (const context of [
      ["https://schema.org"],
      { "@vocab": "https://schema.org/" },
      [{ "@language": "nl" }, "https://schema.org"],
    ]) {
      const item = checkpoint(url, htmlWithJsonLd([website(context)]), "2.1");
      expect([item.status, item.score]).toEqual(["pass", 20]);
    }
  });

  it("handles @graph with map @context", () => {
    const html = htmlWithJsonLd([
      {
        "@context": { "@vocab": "https://schema.org/" },
        "@graph": [{ "@type": "Organization", name: "Test", url }],
      },
    ]);
    const present = checkpoint(url, html, "2.1");
    expect([present.status, present.score]).toEqual(["pass", 20]);
  });

  it("mixed valid and invalid JSON-LD blocks", () => {
    const html = `<html><head>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Corp","url":"https://example.com"}</script>
<script type="application/ld+json">{invalid json here</script>
</head><body></body></html>`;
    const present = checkpoint(url, html, "2.1");
    expect([present.status, present.score]).toEqual(["pass", 20]);
  });

  it("handles @type as array with multiple types", () => {
    const html = htmlWithJsonLd([
      {
        "@context": "https://schema.org",
        "@type": ["LocalBusiness", "Restaurant"],
        name: "Pizza Place",
        url,
        address: "123 Main St",
      },
    ]);
    const result = check(url, html);
    // LocalBusiness is a primary page type, not Organization/WebSite.
    expect(checkpointOf(result, "2.2")?.status).toBe("fail");
    // LocalBusiness has the required primary properties (name, address).
    expect(checkpointOf(result, "2.3")?.status).toBe("pass");
  });
});

describe("scoring", () => {
  it("minimum possible score is 0", () => {
    expect(check(url, bareHtml()).score).toBe(0);
  });

  it("complete structured data scores 95 without root-only trust-page verification", () => {
    expect(check(subpageUrl, richHtml()).score).toBe(95);
  });

  it("complete homepage structured data scores 95 without a trust-page fetcher", () => {
    expect(check(url, richHtml()).score).toBe(95);
  });

  it("score never exceeds max_score", () => {
    const result = check(subpageUrl, htmlWithJsonLd([fullOrg(), fullFaq(), fullBreadcrumb()]));
    for (const item of result.checkpoints) {
      expect(item.score).toBeLessThanOrEqual(item.max_score);
    }
    expect(result.score).toBeLessThanOrEqual(result.max_score);
  });
});

describe("cases from the review and the mutation run", () => {
  it("reads a heading split over inline elements as the browser does (parse5 keeps the space)", () => {
    // Mochiweb drops the whitespace-only text node and reads "frequentlyasked questions":
    // Elixir gives 2.7 skip. The browser tree reads "Frequently asked questions": fail.
    const body =
      "<section><h2><span>Frequently</span> <span>asked questions</span></h2><h3>What is this?</h3><p>An example.</p></section>";
    expect(
      checkpoint("https://example.com/p", htmlWithJsonLd([fullOrg()], body), "2.7").status,
    ).toBe("fail");
  });

  it("drops template content from the visible FAQ", () => {
    const body =
      '<section id="faq"><template><h3>What is this?</h3><p>An example.</p></template></section>';
    expect(checkpoint(url, htmlWithJsonLd([fullOrg()], body), "2.7").status).toBe("skip");
  });

  it("flags an empty list as an empty required field", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: [] },
    ]);
    expect(checkpoint(url, html, "2.6").observed).toEqual({
      issues: ["FAQPage has empty required fields: mainEntity"],
    });
  });

  it("joins the missing properties of each primary type with a semicolon", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": ["Article", "NewsArticle"], url },
    ]);
    expect(checkpoint(url, html, "2.3").recommendation_bindings).toEqual({
      types: "Article or NewsArticle or BlogPosting",
      missing_props: "Article needs headline; NewsArticle needs headline",
    });
  });

  it("ignores @type values that are not strings", () => {
    const html = htmlWithJsonLd([
      { "@context": "https://schema.org", "@type": ["Organization", 5, null], name: "A", url },
    ]);
    expect(checkpoint(url, html, "2.2").details_bindings).toEqual({ types: "Organization" });
  });

  it("does not read a href with a scheme as a root-relative author link", () => {
    const html = `<!DOCTYPE html><html><head><meta property="og:type" content="article"></head>
<body><a rel="author" href="mailto:/jane">Jane</a></body></html>`;
    expect(checkpoint(url, html, "2.8").status).toBe("fail");
  });

  it("compares @id values as terms: a list is not its single item or its joined items", () => {
    const resolved = (entityId: JsonValue, referenceId: JsonValue): string =>
      checkpoint(
        url,
        htmlWithJsonLd([
          {
            "@context": "https://schema.org",
            "@graph": [
              { "@id": entityId, "@type": "Person", name: "Jane" },
              { "@type": "Article", url, headline: "A", author: { "@id": referenceId } },
            ],
          },
        ]),
        "2.8",
      ).status;
    expect(resolved([12], [1, 2])).toBe("fail");
    expect(resolved(1, [1])).toBe("fail");
    expect(resolved({ a: 1 }, ["a", 1])).toBe("fail");
    expect(resolved([1, 2], [1, 2])).toBe("pass");
  });
});
