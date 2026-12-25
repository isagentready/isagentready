/**
 * The page kind of checkpoint 2.3 and the FAQ match of checkpoint 2.7 under
 * methodology `2027-01`. Each case also runs the older rules.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { expectLinearTime, heavyTestTimeout } from "@isagentready/test-support/scaling";
import { elixirCheckerRules } from "../../../src/checker-rules.ts";
import { checkStructuredData } from "../../../src/checkers/structured-data.ts";
import { visibleFaq } from "../../../src/checkers/structured-data/faq.ts";
import { authorCheckpoint } from "../../../src/checkers/structured-data/author.ts";
import { pageSurface } from "../../../src/checkers/structured-data/page-surface.ts";
import { primarySchemaCheckpoint } from "../../../src/checkers/structured-data/schema.ts";
import { buildTextTree } from "../../../src/checkers/structured-data/text-tree.ts";
import { parseDocument } from "../../../src/html/parser.ts";
import type { JsonValue } from "../../../src/json.ts";
import { checkerRules202701 } from "../../../src/methodology-2027-01.ts";
import { checkpointOf, pageHtml, schema } from "./support.ts";

const home = "https://example.com/";
const address = { "@type": "PostalAddress", addressLocality: "Utrecht" };
const article = "<article><h1>Welcome</h1><p>Text of the page.</p></article>";

const both = (id: string, html: string, url = home) => {
  const run = (rules: typeof checkerRules202701) =>
    checkpointOf(
      Effect.runSync(checkStructuredData({ url, finalUrl: url, html }, undefined, rules)),
      id,
    );
  return { next: run(checkerRules202701), old: run(elixirCheckerRules("2026-10-30")) };
};

describe("the page kind of 2.3", () => {
  it("takes the page kind from the JSON-LD entity before the HTML", () => {
    const business = schema("LocalBusiness", { name: "Bakery", url: home, address });
    const { next, old } = both("2.3", pageHtml([business], article));
    expect(next).toMatchObject({ status: "pass", details_bindings: { types: "LocalBusiness" } });
    expect(old).toMatchObject({ status: "fail", observed: { surface: "editorial" } });
  });

  it.each([
    ["/", "en"],
    ["", "en"],
    ["/nl/", "nl"],
    ["/nl", "nl-NL"],
    ["/pt-br", "pt-BR"],
    ["/en_us/", "en"],
    ["/zh-hant/", "zh-Hant"],
  ])("gives no page kind to a homepage with one article element: %s in %s", (path, lang) => {
    const html = `<!doctype html><html lang="${lang}"><body>${article}</body></html>`;
    const { next, old } = both("2.3", html, `https://example.com${path}`);
    expect(next?.status).toBe("skip");
    expect(old?.status).toBe("fail");
  });

  it.each(["/qr", "/ai/", "/en-interesting-post", "/english", "/en-news", "/en-us/x", "/_/"])(
    "still fails an article on the short path %s",
    (path) => {
      const html = `<!doctype html><html lang="en"><body>${article}</body></html>`;
      const url = `https://example.com${path}`;
      expect(both("2.3", html, url).next?.status).toBe("fail");
      expect(both("2.8", html, url).next?.status).toBe("fail");
    },
  );

  it.each([
    ["one product", 1, "fail"],
    ["a list of products", 2, "skip"],
  ])("reads the microdata of a homepage with %s", (_name, count, status) => {
    const item =
      '<div itemscope itemtype="https://schema.org/Product"><h2 itemprop="name">Shoe</h2></div>';
    const { next, old } = both("2.3", pageHtml([], `<main>${Str.repeat(count)(item)}</main>`));
    expect(next?.status).toBe(status);
    expect(old?.status).toBe("fail");
  });

  it("evaluates no author on a homepage with one article element", () => {
    const { next, old } = both("2.8", pageHtml([], article));
    expect(next?.status).toBe("skip");
    expect(old?.status).toBe("fail");
  });

  it("still fails an article page without a schema entity", () => {
    const { next } = both("2.3", pageHtml([], article), "https://example.com/blog/post");
    expect(next).toMatchObject({ status: "fail", observed: { surface: "editorial" } });
  });

  it("still fails a homepage that declares a local business in microdata only", () => {
    const body = '<main itemscope itemtype="https://schema.org/LocalBusiness"><h1>Shop</h1></main>';
    const { next } = both("2.3", pageHtml([], body));
    expect(next).toMatchObject({ status: "fail", observed: { surface: "local-business" } });
  });

  it("still passes a homepage that is an article with its entity", () => {
    const entity = schema("BlogPosting", { headline: "Welcome", url: home });
    expect(both("2.3", pageHtml([entity], article)).next?.status).toBe("pass");
  });

  it.each([
    ["Dentist", { name: "Practice", address }],
    ["Restaurant", { name: "Kitchen", address }],
    ["TechArticle", { headline: "Guide" }],
    ["ProductGroup", { name: "Shoes" }],
    ["TaxiService", { name: "Taxi" }],
  ] satisfies ReadonlyArray<readonly [string, Readonly<Record<string, JsonValue>>]>)(
    "accepts the subtype %s and shows the declared type",
    (type, fields) => {
      const { next, old } = both("2.3", pageHtml([schema(type, { ...fields, url: home })]));
      expect(next).toMatchObject({ status: "pass", details_bindings: { types: type } });
      expect(old?.status).toBe("skip");
    },
  );

  it("names the declared subtype when a property is missing", () => {
    const { next } = both("2.3", pageHtml([schema("Dentist", { name: "Practice", url: home })]));
    expect(next).toMatchObject({
      status: "partial",
      observed: { types: ["Dentist"] },
      recommendation_bindings: { missing_props: "Dentist needs address" },
    });
  });

  it("prefers an entity with the primary type to a second entity with a subtype", () => {
    const entities = [
      schema("LocalBusiness", { name: "Kitchen", url: home, address }),
      schema("Restaurant", { name: "Kitchen", url: home }),
    ];
    const { next, old } = both("2.3", pageHtml(entities));
    expect(next?.status).toBe("pass");
    expect(old?.status).toBe("pass");
  });

  it(
    "reads an entity with many types in linear time",
    () => {
      expectLinearTime(
        500,
        (size) => {
          const types = Arr.makeBy(size, (index) => `Type${index}`);
          return {
            tree: buildTextTree(parseDocument("<main><h1>Page</h1></main>")),
            entities: [{ "@type": ["Dentist", ...types], name: "Practice", url: home }],
          };
        },
        ({ tree, entities }) => pageSurface(tree, entities, home, "schema_first"),
      );
    },
    heavyTestTimeout,
  );

  it(
    "reads a repeated type and a long blank name in linear time",
    () => {
      expectLinearTime(
        300,
        (size) => {
          const entity = {
            "@type": Arr.makeBy(size, () => "Product"),
            name: Str.repeat(size)(" "),
            url: home,
          };
          const tree = buildTextTree(parseDocument(article));
          return pageSurface(tree, [entity], home, "schema_first");
        },
        primarySchemaCheckpoint,
      );
    },
    heavyTestTimeout,
  );

  it(
    "reads many references to one author with a long blank name in linear time",
    () => {
      expectLinearTime(
        300,
        (size) => {
          const id = "https://example.com/#author";
          const entities = [
            { "@type": "Article", author: Arr.makeBy(size, () => ({ "@id": id })), url: home },
            { "@type": "Person", "@id": id, name: Str.repeat(size)(" ") },
          ];
          const tree = buildTextTree(parseDocument(article));
          return { entities, tree, page: pageSurface(tree, entities, home, "schema_first") };
        },
        ({ entities, tree, page }) =>
          authorCheckpoint(entities, page, tree, "example.com", home, "document"),
      );
    },
    heavyTestTimeout,
  );

  it("does not know a type outside schema.org", () => {
    const { next } = both("2.3", pageHtml([schema("constructor", { name: "x", url: home })]));
    expect(next?.status).toBe("skip");
  });
});

const faqSchema = (...pairs: ReadonlyArray<readonly [string, string]>): JsonValue =>
  schema("FAQPage", {
    mainEntity: Arr.map(pairs, ([name, text]) => ({
      "@type": "Question",
      name,
      acceptedAnswer: { "@type": "Answer", text },
    })),
  });

const faq = (title: string, items: string): string =>
  `<main><section class="faq"><h2>${title}</h2>${items}</section></main>`;

describe("the FAQ match of 2.7", () => {
  it("does not count a section title that ends with a question mark", () => {
    const body = faq("Any questions?", "<h3>How do I book?</h3><p>Online.</p>");
    const { next, old } = both("2.7", pageHtml([faqSchema(["How do I book?", "Online."])], body));
    expect(next?.status).toBe("pass");
    expect(old?.status).toBe("fail");
  });

  it.each([
    ["h4", "pass"],
    ["h3", "fail"],
    ["summary", "fail"],
  ])("reads one more question in the tag %s below the items", (tag, status) => {
    const body = faq(
      "FAQ",
      `<h3>How?</h3><p>Online.</p><h3>When?</h3><p>Today.</p><${tag}>Still have questions?</${tag}><p>Call us.</p>`,
    );
    const entity = faqSchema(["How?", "Online."], ["When?", "Today."]);
    const { next, old } = both("2.7", pageHtml([entity], body));
    expect(next?.status).toBe(status);
    expect(old?.status).toBe("fail");
  });

  it("reads a question with an item number in front of it", () => {
    const body = faq(
      "Any questions?",
      "<button><span>1</span>How?</button><p>Online.</p><button>2. When?</button><p>Today.</p>",
    );
    const entity = faqSchema(["How?", "Online."], ["When?", "Today."]);
    expect(both("2.7", pageHtml([entity], body)).next?.status).toBe("pass");
  });

  it.each([
    ["a curly apostrophe", "What is the student\u2019s fee?", "What is the student's fee?"],
    ["curly quotes", "What is \u201Cbasic\u201D?", 'What is "basic"?'],
    ["a zero-width space", "What is\u200B it?", "What is it?"],
    ["a direction mark", "Is it \u206610\u2069 euro?", "Is it 10 euro?"],
    ["single angle quotes", "What is \u2039basic\u203A?", "What is 'basic'?"],
    ["a soft hyphen", "What is agri\u00ADculture?", "What is agriculture?"],
  ])("ignores %s in the page text", (_name, shown, declared) => {
    const body = faq("FAQ", `<h3>${shown}</h3><p>Answer.</p>`);
    const { next, old } = both("2.7", pageHtml([faqSchema([declared, "Answer."])], body));
    expect(next?.status).toBe("pass");
    expect(old?.status).toBe("fail");
  });

  it("accepts a schema question that does not end with a question mark on the page", () => {
    const body = faq("FAQ", "<h3>New here</h3><p>Welcome.</p><h3>How?</h3><p>Online.</p>");
    const entity = faqSchema(["New here", "Welcome."], ["How?", "Online."]);
    const { next, old } = both("2.7", pageHtml([entity], body));
    expect(next?.status).toBe("pass");
    expect(old?.status).toBe("fail");
  });

  it("still fails a schema that leaves out a question, also when it repeats one", () => {
    const body = faq("FAQ", "<h3>How?</h3><p>Online.</p><h3>When?</h3><p>Today.</p>");
    const one = pageHtml([faqSchema(["How?", "Online."])], body);
    const same = ["How?", "Online."] as const;
    const repeated = pageHtml([faqSchema(same, same, same)], body);
    expect(both("2.7", one).next).toMatchObject({ reason_code: "faq_schema_mismatch" });
    expect(both("2.7", repeated).next).toMatchObject({ reason_code: "faq_schema_mismatch" });
  });

  it("counts a question with character references one time", () => {
    const body = faq("FAQ", "<h3>How?</h3><p>Online.</p><h3>When?</h3><p>Today.</p>");
    const entity = faqSchema(
      ["How?", "Online."],
      ["How&#63;", "Online."],
      ["How&#x3F;", "Online."],
    );
    const { next } = both("2.7", pageHtml([entity], body));
    expect(next).toMatchObject({ reason_code: "faq_schema_mismatch" });
  });

  it("still fails a schema that shows two questions and declares one of them twice", () => {
    const body = faq("FAQ", "<h3>How?</h3><p>Online.</p><h3>When?</h3><p>Today.</p>");
    const same = ["How?", "Online."] as const;
    const { next } = both("2.7", pageHtml([faqSchema(same, same)], body));
    expect(next).toMatchObject({ reason_code: "faq_schema_mismatch" });
  });

  it.each([
    ["h3", "summary"],
    ["h3", "h3"],
    ["h3", "h4"],
    ["summary", "button"],
    ["summary", "h3"],
    ["h4", "h3"],
  ])("still fails when the schema has the %s question and not the %s question", (first, second) => {
    const body = faq(
      "FAQ",
      `<${first}>How?</${first}><p>Online.</p><${second}>When?</${second}><p>Today.</p>`,
    );
    const { next } = both("2.7", pageHtml([faqSchema(["How?", "Online."])], body));
    expect(next).toMatchObject({ reason_code: "faq_schema_mismatch" });
  });

  it("accepts a page that shows each question two times", () => {
    const items = "<h3>How?</h3><p>Online.</p>";
    const body = faq("FAQ", `${items}${items}`);
    const { next, old } = both("2.7", pageHtml([faqSchema(["How?", "Online."])], body));
    expect(next?.status).toBe("pass");
    expect(old?.status).toBe("fail");
  });

  it("still fails a schema with another answer than the page", () => {
    const body = faq("FAQ", "<h3>How?</h3><p>Online.</p>");
    const { next } = both("2.7", pageHtml([faqSchema(["How?", "By phone."])], body));
    expect(next).toMatchObject({ reason_code: "faq_schema_mismatch" });
  });

  it.each([
    ["/faq", "skip"],
    ["https://example.com/faq", "skip"],
    ["#faq", "fail"],
    ["/#faq", "fail"],
    ["https://example.com/#faq", "fail"],
  ])("reads an FAQ heading that links to %s", (href, status) => {
    const anchor = `<a href="${href}">FAQ</a>`;
    const nested = `${Str.repeat(4)("<span>")}${anchor}${Str.repeat(4)("</span>")}`;
    for (const link of [anchor, `<span> ${anchor}</span>`, `<!--cms-->${anchor}`, nested]) {
      const body = `<main><section><h2>${link}</h2><h3>Ready to start?</h3></section></main>`;
      const { next, old } = both("2.7", pageHtml([], body));
      expect(next?.status).toBe(status);
      expect(old?.status).toBe("fail");
    }
  });

  it(
    "counts the questions of a deep page in linear time",
    () => {
      expectLinearTime(
        20_000,
        (size) =>
          parseDocument(
            `<main class="faq">${Str.repeat(size)("<div><h3>How?</h3>")}${Str.repeat(size)("</div>")}</main>`,
          ),
        (document) =>
          visibleFaq(document, { rule: "items", answers: "own_question", pageUrl: home }),
      );
    },
    heavyTestTimeout,
  );
});
