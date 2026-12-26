/**
 * Port of `surface_classifier_test.exs`, `website_classifier_test.exs`,
 * `taxonomy_test.exs` and `standards/web_mcp_contract_test.exs`, plus
 * linear-time cases for the page scans.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { classifySurfaces, isCommerceSite } from "../src/checkers/surfaces.ts";
import { verifyWebMcpContract } from "../src/standards/web-mcp-contract.ts";
import {
  allIndustries,
  categoryIdToSlug,
  categoryLabel,
  categorySlugToId,
  industryLabel,
  industryNameToSlugOf,
  industrySlugToName,
} from "../src/taxonomy.ts";
import { classifyWebsite } from "../src/website-classifier.ts";
import { repeat } from "./support/text.ts";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";

const category = (name: string, checkpoints: ReadonlyArray<unknown>): unknown => ({
  category: name,
  score: 0,
  max_score: 0,
  checkpoints,
});

const checkpoint = (id: string, status: string, bindings: unknown = {}): unknown => ({
  id,
  status,
  score: status === "pass" ? 10 : 0,
  max_score: 10,
  details_bindings: bindings,
});

describe("SurfaceClassifier.classify/2", () => {
  it("does not activate optional surfaces from homepage text or failed probes", () => {
    const results = [
      category("agent_protocols", [
        checkpoint("4.3", "fail"),
        checkpoint("4.4", "partial"),
        checkpoint("4.5", "fail"),
        checkpoint("4.12", "fail"),
      ]),
      category("security", [checkpoint("5.12", "partial"), checkpoint("5.13", "fail")]),
    ];
    expect(classifySurfaces("API docs login MCP checkout product pricing", results)).toEqual([
      "website",
    ]);
  });

  it("activates API from successful OpenAPI, A2A, or API catalog evidence", () => {
    for (const id of ["4.3", "4.5", "4.10"]) {
      const results = [
        category("agent_protocols", [checkpoint(id, "pass", { surface_evidence: ["api"] })]),
      ];
      expect(classifySurfaces("", results)).toEqual(["website", "api"]);
    }
  });

  it("activates API and MCP only from successful MCP evidence", () => {
    const failed = [category("agent_protocols", [checkpoint("4.4", "partial")])];
    const discovered = [
      category("agent_protocols", [
        checkpoint("4.4", "pass", { surface_evidence: ["api", "mcp"] }),
      ]),
    ];
    const handshaken = [category("agent_protocols", [checkpoint("4.20", "pass")])];
    expect(classifySurfaces("MCP", failed)).toEqual(["website"]);
    expect(classifySurfaces("", discovered)).toEqual(["website", "api", "mcp"]);
    expect(classifySurfaces("", handshaken)).toEqual(["website", "api", "mcp"]);
  });

  it("activates API from a passed live operation (4.19)", () => {
    const results = [category("agent_protocols", [checkpoint("4.19", "pass")])];
    expect(classifySurfaces("", results)).toEqual(["website", "api"]);
  });

  it("activates auth from valid metadata or a real auth challenge", () => {
    for (const id of ["5.12", "5.13"]) {
      const results = [
        category("security", [checkpoint(id, "pass", { surface_evidence: ["auth"] })]),
      ];
      expect(classifySurfaces("", results)).toEqual(["website", "auth"]);
    }
  });

  it("activates commerce from the storefront markup that starts the commerce checks", () => {
    expect(
      classifySurfaces(`<body data-shopify="store"><a href="/cart">Cart</a></body>`, []),
    ).toEqual(["website", "commerce"]);
    expect(classifySurfaces(`<a href="/cart">Cart</a>`, [])).toEqual(["website"]);
  });

  it("activates commerce from successful protocol or structured product evidence", () => {
    const protocol = [
      category("agent_protocols", [checkpoint("4.14", "pass", { surface_evidence: ["commerce"] })]),
    ];
    const structured = [
      category("structured_data", [
        checkpoint("2.3", "pass", { types: "Product, Offer", validated_types: ["Product"] }),
      ]),
    ];
    expect(classifySurfaces("", protocol)).toEqual(["website", "commerce"]);
    expect(classifySurfaces("", structured)).toEqual(["website", "commerce"]);
  });

  it("trims the whitespace around each comma of the validated types", () => {
    for (const types of [
      "Product , Article",
      "Product\t,Article",
      "Article,\tOffer",
      "Article,\n Offer",
    ]) {
      const results = [
        category("structured_data", [checkpoint("2.3", "pass", { validated_types: types })]),
      ];
      expect(classifySurfaces("", results), types).toEqual(["website", "commerce"]);
    }
    for (const types of ["Article, Product ", " Offer, Article", "Article,Productx"]) {
      const results = [
        category("structured_data", [checkpoint("2.3", "pass", { validated_types: types })]),
      ];
      expect(classifySurfaces("", results), types).toEqual(["website"]);
    }
  });

  it("reads validated types as a comma-separated text", () => {
    for (const types of ["Article ,  Offer", " AggregateOffer", "Product"]) {
      const results = [
        category("structured_data", [checkpoint("2.3", "pass", { validated_types: types })]),
      ];
      const expected = types === " AggregateOffer" ? ["website"] : ["website", "commerce"];
      expect(classifySurfaces("", results), types).toEqual(expected);
    }
  });

  it("rejects weak, derivative, and unvalidated optional-surface passes", () => {
    const results = [
      category(
        "agent_protocols",
        Arr.map(["4.4", "4.5", "4.6", "4.10", "4.14", "4.15", "4.24"], (id) =>
          checkpoint(id, "pass"),
        ),
      ),
      category(
        "security",
        Arr.map(["5.12", "5.13", "5.14"], (id) => checkpoint(id, "pass")),
      ),
      category("structured_data", [
        checkpoint("2.3", "pass", { types: "Article, Product", validated_types: ["Article"] }),
      ]),
    ];
    expect(classifySurfaces("", results)).toEqual(["website"]);
  });

  it("does not treat commerce checkpoint IDs as evidence without a producer marker", () => {
    for (const id of ["4.12", "4.13", "4.16"]) {
      expect(classifySurfaces("", [category("agent_protocols", [checkpoint(id, "pass")])])).toEqual(
        ["website"],
      );
    }
  });

  it("keeps a plain document website-only", () => {
    expect(classifySurfaces("<html><body>About us</body></html>", [])).toEqual(["website"]);
  });

  it("reads a single surface marker, a checkpoint_id key and missing bindings", () => {
    const results = [
      { checkpoints: [{ checkpoint_id: "4.20", status: "pass" }] },
      {
        checkpoints: [
          { id: "5.12", status: "pass", details_bindings: { surface_evidence: "auth" } },
        ],
      },
      { checkpoints: [{ id: "4.3", status: "pass", details_bindings: null }] },
      { checkpoints: null },
      null,
    ];
    expect(classifySurfaces("", results)).toEqual(["website", "api", "auth", "mcp"]);
  });
});

describe("Commerce.site?/1", () => {
  it("counts distinct storefront signals", () => {
    expect(isCommerceSite(`"@type": "Product" ... "@type":"Offer"`)).toBe(true);
    expect(isCommerceSite(`<form method="post" action="/cart/add"><a href='/checkout'>`)).toBe(
      true,
    );
    expect(isCommerceSite(`<FORM ACTION="/Cart">"@type" : "AggregateOffer"`)).toBe(true);
    expect(isCommerceSite(`<form>action="/cart"</form> "@type":"Offer"`)).toBe(false);
    expect(isCommerceSite(`<form action="/cart" data-x>`)).toBe(false);
    expect(isCommerceSite(`<form x action='/cart> "@type":"Offer"`)).toBe(true);
    expect(isCommerceSite(`<form x action='/c"art> "@type":"Offer"`)).toBe(false);
    expect(isCommerceSite(null)).toBe(false);
  });

  it("folds ASCII letters only, as PCRE without the u flag", () => {
    // U+212A KELVIN SIGN lowercases to `k` in JavaScript, but not in PCRE.
    const kelvin = String.fromCodePoint(0x212a);
    expect(isCommerceSite(`<form x action="/chec${kelvin}out">data-shopify`)).toBe(false);
    expect(isCommerceSite(`<form x action="/CHECKOUT">data-shopify`)).toBe(true);
  });

  it("matches commerce forms with long action values and rejects hostile form markup", () => {
    expect(isCommerceSite(`<form x action="${repeat("/", 1_000)}/CART">data-shopify`)).toBe(true);
    expect(isCommerceSite(repeat("<form ", 500))).toBe(false);
    expect(isCommerceSite(`<form ${repeat("action='", 500)}`)).toBe(false);
    expect(isCommerceSite(repeat("<form action=x>", 500))).toBe(false);
    expect(isCommerceSite(`"@type"${repeat(" ", 500)}`)).toBe(false);
  });

  it(
    "reads an action value without a closing quote in linear time (review finding)",
    scalingTestOptions,
    () => {
      expectLinearTime(100_000, (size) => `<form action="${repeat("/", size)}`, isCommerceSite);
    },
  );

  it.each([
    ["unclosed form tags", 6_250, (size: number) => repeat("<form ", size)],
    ["repeated action attributes", 3_125, (size: number) => `<form ${repeat("action='", size)}`],
    ["many form tags", 3_125, (size: number) => repeat("<form action=x>", size)],
    ["trailing spaces after @type", 12_500, (size: number) => `"@type"${repeat(" ", size)}`],
  ] as const)(
    "scans hostile markup (%s) in linear time",
    scalingTestOptions,
    (_name, size, make) => {
      expectLinearTime(size, make, isCommerceSite);
    },
  );
});

const jsonLd = (type: string): string =>
  `<html><head><script type="application/ld+json">{"@type":"${type}","name":"Test"}</script></head><body></body></html>`;

const jsonLdGraph = (type: string): string =>
  `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite"},{"@type":"${type}","name":"Test"}]}</script></head><body></body></html>`;

const metaHtml = (title: string, description: string): string =>
  `<html><head><title>${title}</title><meta name="description" content="${description}"></head><body></body></html>`;

describe("WebsiteClassifier.classify/2", () => {
  it("maps Schema.org types to industries", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["Product", "E-commerce"],
      ["NewsArticle", "News"],
      ["SoftwareApplication", "Tech"],
      ["GovernmentOrganization", "Government"],
      ["JobPosting", "Jobs"],
      ["Restaurant", "Food"],
      ["Hotel", "Travel"],
      ["Hospital", "Health"],
      ["Museum", "Culture"],
      ["SportsTeam", "Sports"],
    ];
    for (const [type, industry] of cases) {
      expect(classifyWebsite(jsonLd(type), "https://example.com"), type).toBe(industry);
    }
  });

  it("Course in @graph gives Education", () => {
    expect(classifyWebsite(jsonLdGraph("Course"), "https://example.com")).toBe("Education");
  });

  it("MedicalClinic in an @type array gives Health", () => {
    const html = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":["MedicalClinic","LocalBusiness"],"name":"Clinic"}</script></head><body></body></html>`;
    expect(classifyWebsite(html, "https://yghani.kr")).toBe("Health");
  });

  it("an unknown Schema.org type falls through", () => {
    expect(classifyWebsite(jsonLd("Person"), "https://example.com")).toBeNull();
  });

  it("LocalBusiness is too generic, returns null", () => {
    expect(classifyWebsite(jsonLd("LocalBusiness"), "https://example.com")).toBeNull();
  });

  it("multiple e-commerce keywords give E-commerce", () => {
    expect(
      classifyWebsite(metaHtml("Onze Webshop", "Koop en bestellen bij ons"), "https://example.com"),
    ).toBe("E-commerce");
  });

  it("multiple news keywords give News", () => {
    expect(
      classifyWebsite(
        metaHtml("Het Laatste Nieuws", "Lees het breaking nieuws van de redactie"),
        "https://example.com",
      ),
    ).toBe("News");
  });

  it("a single keyword hit is not enough (below threshold)", () => {
    expect(
      classifyWebsite(metaHtml("Welcome", "We have a nice shop for you"), "https://example.com"),
    ).toBeNull();
  });

  it("picks the category with the most hits", () => {
    expect(
      classifyWebsite(
        metaHtml("Vacature overzicht", "Vind je baan en werk bij ons bedrijf"),
        "https://example.com",
      ),
    ).toBe("Jobs");
  });

  it("reads the meta keywords and the last content attribute of the tag", () => {
    const keywords = `<meta name='keywords' content='bank, hypotheek'>`;
    expect(classifyWebsite(keywords, "https://example.com")).toBe("Finance");
    const twoContents = `<meta content="bank lening" name="description" content="hotel reis">`;
    expect(classifyWebsite(twoContents, "https://example.com")).toBe("Travel");
    const contentBeforeName = `<meta content="bank lening" name="description">`;
    expect(classifyWebsite(contentBeforeName, "https://example.com")).toBeNull();
  });

  it("maps the domain suffix", () => {
    expect(classifyWebsite("<html></html>", "https://mit.edu")).toBe("Education");
    expect(classifyWebsite("<html></html>", "https://x.ac.uk")).toBe("Education");
    expect(classifyWebsite("<html></html>", "https://data.gov")).toBe("Government");
    expect(classifyWebsite("<html></html>", "https://www.overheid.nl")).toBe("Government");
    expect(classifyWebsite("<html></html>", "https://example.com")).toBeNull();
    expect(classifyWebsite("<html></html>", "not a url")).toBeNull();
  });

  it("Schema.org takes priority over keywords", () => {
    const html = `<html><head><title>Nieuws en breaking headlines</title><script type="application/ld+json">{"@type":"Product","name":"Widget"}</script></head><body></body></html>`;
    expect(classifyWebsite(html, "https://example.com")).toBe("E-commerce");
  });

  it("keywords take priority over the domain suffix", () => {
    expect(
      classifyWebsite(metaHtml("Online Webshop", "Koop en bestellen bij ons"), "https://shop.edu"),
    ).toBe("E-commerce");
  });

  it("empty HTML returns null", () => {
    expect(classifyWebsite("", "https://example.com")).toBeNull();
  });

  it("malformed JSON-LD is ignored", () => {
    const html = `<html><head><script type="application/ld+json">{not valid json}</script></head><body></body></html>`;
    expect(classifyWebsite(html, "https://example.com")).toBeNull();
  });

  it("multiple JSON-LD blocks: the first matching type wins", () => {
    const html = `<html><head><script type="application/ld+json">{"@type":"WebSite"}</script><script type="application/ld+json">{"@type":"Product"}</script></head><body></body></html>`;
    expect(classifyWebsite(html, "https://example.com")).toBe("E-commerce");
  });

  it("returns null on hostile meta and title markup", () => {
    expect(classifyWebsite(repeat("<meta ", 500), "https://example.com")).toBeNull();
    expect(
      classifyWebsite(`<meta ${repeat('name="description" ', 500)}`, "https://example.com"),
    ).toBeNull();
    expect(
      classifyWebsite(
        `<meta name="description" ${repeat('content="', 500)}`,
        "https://example.com",
      ),
    ).toBeNull();
    expect(classifyWebsite(repeat("<title>", 500), "https://example.com")).toBeNull();
  });

  it.each([
    ["unclosed meta tags", 6_250, (size: number) => repeat("<meta ", size)],
    [
      "repeated name attributes",
      1_500,
      (size: number) => `<meta ${repeat('name="description" ', size)}`,
    ],
    [
      "repeated content attributes",
      1_500,
      (size: number) => `<meta name="description" ${repeat('content="', size)}`,
    ],
    ["unclosed title tags", 6_250, (size: number) => repeat("<title>", size)],
  ] as const)(
    "scans hostile markup (%s) in linear time",
    scalingTestOptions,
    (_name, size, make) => {
      expectLinearTime(size, make, (page) => classifyWebsite(page, "https://example.com"));
    },
  );
});

describe("Taxonomy", () => {
  it("maps known industry slugs and database labels", () => {
    expect(industrySlugToName("e-commerce")).toBe("E-commerce");
    expect(industrySlugToName("real-estate")).toBe("Real Estate");
    expect(industryNameToSlugOf("E-commerce")).toBe("e-commerce");
    expect(industryNameToSlugOf("Real Estate")).toBe("real-estate");
  });

  it("returns null for unknown industry values", () => {
    expect(industrySlugToName("unknown")).toBeNull();
    expect(industryNameToSlugOf("Unknown")).toBeNull();
  });

  it("returns sorted industry labels", () => {
    const industries = allIndustries();
    const labels = Arr.map(industries, ([, label]) => label);
    expect(industries).toContainEqual(["e-commerce", "E-commerce"]);
    expect(industries).toContainEqual(["news", "News"]);
    expect(labels).toEqual([...labels].sort());
    expect(industries.length).toBe(20);
  });

  it("sorts by the translated label", () => {
    const dutch = (msgid: string): string => (msgid === "Weather" ? "Aaa weer" : msgid);
    expect(allIndustries(dutch)[0]).toEqual(["weather", "Aaa weer"]);
  });

  it("labels an industry slug", () => {
    expect(industryLabel("real-estate")).toBe("Real Estate");
    expect(industryLabel("unknown")).toBe("unknown");
    expect(industryLabel(5)).toBeNull();
  });

  it("maps public category slugs to stored categories", () => {
    expect(categorySlugToId("discovery")).toBe("discovery");
    expect(categorySlugToId("search")).toBe("structured_data");
    expect(categorySlugToId("semantics")).toBe("semantics");
    expect(categorySlugToId("protocols")).toBe("agent_protocols");
    expect(categorySlugToId("security")).toBe("security");
    expect(categorySlugToId("other")).toBeNull();
  });

  it("maps stored categories to public category slugs", () => {
    expect(categoryIdToSlug("discovery")).toBe("discovery");
    expect(categoryIdToSlug("structured_data")).toBe("search");
    expect(categoryIdToSlug("semantics")).toBe("semantics");
    expect(categoryIdToSlug("agent_protocols")).toBe("protocols");
    expect(categoryIdToSlug("security")).toBe("security");
    expect(categoryIdToSlug("other")).toBeNull();
  });

  it("labels known categories", () => {
    expect(categoryLabel("discovery")).toBe("AI Content Discovery");
    expect(categoryLabel("structured_data")).toBe("AI Search Signals");
    expect(categoryLabel("semantics")).toBe("Content & Semantics");
    expect(categoryLabel("agent_protocols")).toBe("Agent Protocols");
    expect(categoryLabel("security")).toBe("Security & Trust");
    expect(categoryLabel("other")).toBeNull();
  });
});

describe("WebMCPContract.verify/2", () => {
  const imperative = `The name's [=string/length=] must be between 1 and 128 and supports U+005F LOW LINE,
U+002D HYPHEN-MINUS, and U+002E FULL STOP.
partial interface Document { readonly attribute ModelContext modelContext; };
registerTool(ModelContextTool tool, optional ModelContextRegisterToolOptions options = {});
required DOMString name;
required DOMString description;
object inputSchema;
required ToolExecuteCallback execute;
boolean readOnlyHint = false;
boolean untrustedContentHint = false;
sequence<USVString> exposedTo;
AbortSignal signal;
The controlled feature is identified by the string "tools".
`;
  const declarative = `<form toolname="search" tooldescription="Search products" toolautosubmit>
  <input name="q" toolparamdescription="Search keywords">
</form>
`;

  it("accepts documents containing the scanner's current WebMCP contract", () => {
    expect(verifyWebMcpContract(imperative, declarative)).toEqual([]);
  });

  it("reports exactly which contract signal drifted", () => {
    const changed = Str.replace(imperative, "untrustedContentHint", "trustedContentHint");
    expect(verifyWebMcpContract(changed, declarative)).toEqual(["untrustedContentHint"]);
  });

  it("detects drift in the tool name grammar", () => {
    const changed = Str.replace(imperative, "U+002E FULL STOP", "U+002F SOLIDUS");
    expect(verifyWebMcpContract(changed, declarative)).toEqual(["tool name grammar"]);
  });

  it("accepts either Permissions-Policy form and reports declarative drift", () => {
    const changed = Str.replace(imperative, 'identified by the string "tools"', "permission>tools");
    expect(verifyWebMcpContract(changed, "toolname tooldescription")).toEqual([
      "toolautosubmit",
      "toolparamdescription",
    ]);
    expect(verifyWebMcpContract(Str.replace(imperative, '"tools"', "tools"), declarative)).toEqual([
      "Permissions-Policy tools",
    ]);
  });
});
