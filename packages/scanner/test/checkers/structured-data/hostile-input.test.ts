/**
 * The JSON-LD and the HTML of a scanned page are hostile input. Deep
 * nesting, large documents, keys that name prototype members and cyclic
 * `@id` references must not crash the checker or make it slow. JavaScript
 * cannot stop a synchronous loop, so each test also has a time bound. A
 * quadratic step exceeds each bound by a wide margin on these inputs.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { CategoryResult } from "../../../src/checkpoint.ts";
import { byteSize } from "../../../src/elixir.ts";
import { isJsonObject } from "../../../src/json.ts";
import { interpolateCheckpoint } from "../../../src/messages.ts";
import { check, checkpointOf, json } from "./support.ts";
import { siteValueLimits, truncationMarker } from "../../../src/site-values.ts";
import { cpuNow } from "@isagentready/test-support/cpu-time";
import {
  expectLinearTime,
  heavyTestTimeout,
  scalingTestOptions,
} from "@isagentready/test-support/scaling";

const articleUrl = "https://example.com/articles/post";
const depth = 100_000;

/**
 * The CPU time of one checker run. Each test that uses it runs one fixed
 * hostile page and states an absolute cap on the total work of the checker on
 * that page. A growth rate does not replace this cap: the page is the worst
 * case of its shape, and the cap keeps one such page inside the scan budget.
 * The cap uses the CPU time of the thread, so machine load changes it little.
 * Under load the wall time can pass the default timeout, so these tests use
 * `heavyTestTimeout`.
 */
const timed = (
  run: () => CategoryResult,
): { readonly result: CategoryResult; readonly ms: number } => {
  const start = cpuNow();
  const result = run();
  return { result, ms: cpuNow() - start };
};

const pageWith = (scripts: ReadonlyArray<string>, body = ""): string =>
  `<!doctype html><html><head>${Arr.join(
    Arr.map(scripts, (script) => `<script type="application/ld+json">${script}</script>`),
    "",
  )}</head><body>${body}</body></html>`;

const nestedArray = (inner: string): string =>
  `${Str.repeat("[", depth)}${inner}${Str.repeat("]", depth)}`;

const nestedObject = (key: string, inner: string): string =>
  `${Str.repeat(`{"${key}":`, depth)}${inner}${Str.repeat("}", depth)}`;

const statusOf = (result: CategoryResult, id: string): string | undefined =>
  checkpointOf(result, id)?.status;

describe("deep JSON-LD", () => {
  it(
    "reads a deeply nested array of blocks",
    () => {
      const { result, ms } = timed(() =>
        check(
          "https://example.com",
          pageWith([
            nestedArray(
              '{"@context":"https://schema.org","@type":"WebSite","name":"A","url":"https://example.com"}',
            ),
          ]),
        ),
      );
      expect([statusOf(result, "2.1"), statusOf(result, "2.2")]).toEqual(["pass", "pass"]);
      expect(ms).toBeLessThan(2_000);
    },
    heavyTestTimeout,
  );

  it("reads deeply nested @graph containers and @context lists", () => {
    const graph = `${Str.repeat('{"@context":"https://schema.org","@graph":[', depth)}{"@type":"Organization","name":"A","url":"https://example.com"}${Str.repeat("]}", depth)}`;
    const context = `{"@context":${nestedArray('"https://schema.org"')},"@type":"WebSite","name":"A","url":"https://example.com"}`;
    const result = check("https://example.com", pageWith([graph, context]));
    expect(checkpointOf(result, "2.1")?.details_bindings).toEqual({ count: "2" });
    expect(statusOf(result, "2.2")).toBe("pass");
  });

  it(
    "walks a deeply nested entity value for cross-references and page references",
    () => {
      const article = `{"@context":"https://schema.org","@id":"https://example.com/#a","@type":"Article","headline":"A","url":${nestedArray(`"${articleUrl}"`)},"about":${nestedObject("about", '{"@id":"https://example.com/#a"}')},"author":${nestedArray('{"@type":"Person","name":"Jane"}')}}`;
      const { result, ms } = timed(() => check(articleUrl, pageWith([article])));
      expect(statusOf(result, "2.3")).toBe("pass");
      expect(checkpointOf(result, "2.4")?.details_bindings).toEqual({
        id_count: "1",
        cross_refs: "1",
      });
      // `author` is a list of lists: Elixir reads only maps in the list, so no author counts.
      expect(statusOf(result, "2.8")).toBe("fail");
      expect(ms).toBeLessThan(2_000);
    },
    heavyTestTimeout,
  );

  it("compares a deeply nested @id reference without a stack overflow", () => {
    const id = nestedObject("k", "1");
    const author = `{"@context":"https://schema.org","@id":${id},"@type":"Person","name":"Jane"}`;
    const article = `{"@context":"https://schema.org","@type":"Article","headline":"A","url":"${articleUrl}","author":{"@id":${id}}}`;
    const result = check(articleUrl, pageWith([author, article]));
    expect(statusOf(result, "2.8")).toBe("pass");
  });
});

describe("large JSON-LD", () => {
  it("resolves many author references against many entities", () => {
    const people = Arr.makeBy(100, (index) => ({
      "@context": "https://schema.org",
      "@id": `https://example.com/#p${index}`,
      "@type": "Thing",
    }));
    const authors = Arr.makeBy(100, (index) => ({ "@id": `https://example.com/#p${index}` }));
    const article = {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: "A",
      url: articleUrl,
      author: authors,
    };
    expect(statusOf(check(articleUrl, pageWith([json(people), json(article)])), "2.8")).toBe(
      "fail",
    );
  });

  it(
    "resolves many author references against many entities in linear time",
    scalingTestOptions,
    () => {
      const page = (count: number): string => {
        const people = Arr.makeBy(count, (index) => ({
          "@context": "https://schema.org",
          "@id": `https://example.com/#p${index}`,
          "@type": "Thing",
        }));
        const authors = Arr.makeBy(count, (index) => ({ "@id": `https://example.com/#p${index}` }));
        const article = {
          "@context": "https://schema.org",
          "@type": "Article",
          headline: "A",
          url: articleUrl,
          author: authors,
        };
        return pageWith([json(people), json(article)]);
      };
      expectLinearTime(1_250, page, (html) => check(articleUrl, html));
    },
  );

  it(
    "validates many entities and many duplicate types",
    () => {
      const graph = {
        "@context": "https://schema.org",
        "@graph": Arr.makeBy(50_000, (index) => ({ "@type": ["Organization", `T${index % 100}`] })),
      };
      const { result, ms } = timed(() => check("https://example.com", pageWith([json(graph)])));
      const validation = checkpointOf(result, "2.6");
      expect(validation?.status).toBe("fail");
      expect(validation?.observed).toMatchObject({ issue_count: 50_001 });
      expect(ms).toBeLessThan(3_000);
    },
    heavyTestTimeout,
  );

  it(
    "matches many FAQ pairs against a large visible text",
    () => {
      const pairs = 5_000;
      const faq = {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: Arr.makeBy(pairs, (index) => ({
          "@type": "Question",
          name: `Question ${index}?`,
          acceptedAnswer: { "@type": "Answer", text: `Answer ${index}.` },
        })),
      };
      const body = Arr.join(
        Arr.makeBy(pairs, (index) => `<h3>Question ${index}?</h3><p>Answer ${index}.</p>`),
        "",
      );
      const { result, ms } = timed(() =>
        check(
          "https://example.com/page",
          pageWith(
            [json(faq)],
            `<p>${Str.repeat("filler ", 50_000)}</p><section id="faq">${body}</section>`,
          ),
        ),
      );
      expect(statusOf(result, "2.7")).toBe("pass");
      expect(ms).toBeLessThan(5_000);
    },
    heavyTestTimeout,
  );
  it(
    "matches many FAQ pairs after a long run of near matches in the FAQ region",
    () => {
      // Each needle starts with "q" or "a", and the region text starts with a million of them,
      // so one substring search per pair reads the whole run.
      const pairs = 3_000;
      const faq = {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: Arr.makeBy(pairs, (index) => ({
          "@type": "Question",
          name: `Q${index}?`,
          acceptedAnswer: { "@type": "Answer", text: `A${index}.` },
        })),
      };
      const body = Arr.join(
        Arr.makeBy(pairs, (index) => `<h3>Q${index}?</h3><p>A${index}.</p>`),
        "",
      );
      const filler = Str.repeat("qa", 500_000);
      const { result, ms } = timed(() =>
        check(
          "https://example.com/page",
          pageWith([json(faq)], `<section id="faq"><p>${filler}</p>${body}</section>`),
        ),
      );
      expect(statusOf(result, "2.7")).toBe("pass");
      expect(ms).toBeLessThan(5_000);
    },
    heavyTestTimeout,
  );
});

describe("prototype keys", () => {
  it("treats keys and types that name prototype members as ordinary values", () => {
    const entity =
      '{"@context":"https://schema.org","@type":["constructor","__proto__","toString","hasOwnProperty"],"__proto__":{"@id":"x"},"constructor":{"@id":"x"},"toString":"","valueOf":null,"@id":"x"}';
    const result = check("https://example.com", pageWith([entity]));
    expect(statusOf(result, "2.1")).toBe("pass");
    expect(statusOf(result, "2.2")).toBe("fail");
    // `__proto__` and `constructor` are own keys that reference the entity itself.
    expect(checkpointOf(result, "2.4")?.details_bindings).toEqual({
      id_count: "1",
      cross_refs: "2",
    });
    expect(statusOf(result, "2.6")).toBe("pass");
  });

  it("does not read a required property from the prototype chain", () => {
    const organization =
      '{"@context":"https://schema.org","@type":"Organization","__proto__":{"name":"A","url":"https://example.com"}}';
    const result = check("https://example.com", pageWith([organization]));
    expect(statusOf(result, "2.2")).toBe("partial");
    expect(checkpointOf(result, "2.6")?.observed).toEqual({
      issues: ["Organization missing required properties: name, url"],
    });
  });
});

describe("cyclic @id references", () => {
  it("counts references between entities that point at each other and at themselves", () => {
    const graph = {
      "@context": "https://schema.org",
      "@graph": [
        { "@type": "Organization", "@id": "a", member: { "@id": "b" }, self: { "@id": "a" } },
        { "@type": "Person", "@id": "b", worksFor: { "@id": "a" } },
      ],
    };
    const result = check("https://example.com", pageWith([json(graph)]));
    expect(checkpointOf(result, "2.4")?.details_bindings).toEqual({
      id_count: "2",
      cross_refs: "3",
    });
  });

  it("resolves an author reference one step only", () => {
    const graph = {
      "@context": "https://schema.org",
      "@graph": [
        { "@id": "a", author: { "@id": "b" } },
        { "@id": "b", author: { "@id": "a" } },
        { "@type": "Article", headline: "A", url: articleUrl, author: { "@id": "a" } },
      ],
    };
    const result = check(articleUrl, pageWith([json(graph)]));
    expect(statusOf(result, "2.8")).toBe("fail");
  });
});

describe("hostile HTML", () => {
  it(
    "reads a page with deeply nested unclosed elements",
    () => {
      const body = `${Str.repeat("<div>", 50_000)}<h2>FAQ</h2><h3>What is this?</h3><p>An example.</p>`;
      const { result, ms } = timed(() => check("https://example.com/page", pageWith([], body)));
      expect(result.checkpoints).toHaveLength(8);
      expect(ms).toBeLessThan(5_000);
    },
    heavyTestTimeout,
  );

  it("reads FAQ schema text with deeply nested tags", () => {
    const faq = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "What is this?",
          acceptedAnswer: { "@type": "Answer", text: `${Str.repeat("<i>", 50_000)}An example.` },
        },
      ],
    };
    const body = '<section id="faq"><h3>What is this?</h3><p>An example.</p></section>';
    expect(statusOf(check("https://example.com/page", pageWith([json(faq)], body)), "2.7")).toBe(
      "pass",
    );
  });

  it("fails 2.7 on nested FAQ headings and long markers without schema matches", () => {
    const nested = pageWith(
      [],
      `<section id="faq">${Str.repeat("<h2><div>", 50)}${Str.repeat("x", 1_000)} faq?${Str.repeat("</div></h2>", 50)}<h3>What is this?</h3><p>An example.</p></section>`,
    );
    expect(statusOf(check("https://example.com/page", nested), "2.7")).toBe("fail");
    const faq = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "What is this?",
          acceptedAnswer: { "@type": "Answer", text: Str.repeat("<a ", 1_000) },
        },
      ],
    };
    const marked = pageWith(
      [json(faq)],
      `<section class="${Str.repeat("- ", 1_000)}faq"><h3>What is this?</h3><p>An example.</p></section>`,
    );
    expect(statusOf(check("https://example.com/page", marked), "2.7")).toBe("fail");
  });

  it("summarizes nested FAQ headings in linear time", scalingTestOptions, () => {
    // The foundation parser overflows the call stack at about 2,000 levels, so the test stays below it.
    const page = (size: number): string =>
      pageWith(
        [],
        `<section id="faq">${Str.repeat("<h2><div>", 400)}${Str.repeat("x", size)} faq?${Str.repeat("</div></h2>", 400)}<h3>What is this?</h3><p>An example.</p></section>`,
      );
    expectLinearTime(62_500, page, (html) => check("https://example.com/page", html));
  });

  it(
    "reads long markers, long tags and long schema text in linear time",
    scalingTestOptions,
    () => {
      const page = (size: number): string => {
        const faq = {
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "What is this?",
              acceptedAnswer: { "@type": "Answer", text: Str.repeat("<a ", size) },
            },
          ],
        };
        return pageWith(
          [json(faq)],
          `<section class="${Str.repeat("- ", size)}faq"><h3>What is this?</h3><p>An example.</p></section>`,
        );
      };
      expectLinearTime(12_500, page, (html) => check("https://example.com/page", html));
    },
  );

  it("keeps a page value in a binding as data, not as a template", () => {
    const html = pageWith([
      json({
        "@context": "https://schema.org",
        "@type": ["Organization", "%{count}"],
        name: "%{types}",
      }),
    ]);
    const result = check("https://example.com", html);
    const organization = checkpointOf(result, "2.2");
    expect(organization === undefined ? "" : interpolateCheckpoint(organization).details).toBe(
      "Found Organization, %{count} but missing required properties (name, url).",
    );
  });
});

describe("site values in the output", () => {
  const longType = Str.repeat("X", 10_000);

  it("limits each type and the number of types in 2.2", () => {
    const types = ["Organization", longType, ...Arr.makeBy(998, (index) => `T${index}`)];
    const html = pageWith([json({ "@context": "https://schema.org", "@type": types })]);
    const item = checkpointOf(check("https://example.com", html), "2.2");
    const binding = item?.details_bindings?.["types"];
    const shown = Str.split(typeof binding === "string" ? binding : "", ", ");
    expect(shown).toHaveLength(siteValueLimits.items + 1);
    expect(shown[1]).toBe(`${Str.repeat("X", siteValueLimits.name)}${truncationMarker}`);
    expect(shown[siteValueLimits.items]).toBe(truncationMarker);
    expect(item?.observed).toEqual({ types: Arr.join(shown, ", "), missing: ["name", "url"] });
    expect(item?.reason_code).toBe("organization_schema_missing_properties");
  });

  it("limits each validation message of 2.6", () => {
    const graph = {
      "@context": "https://schema.org",
      "@graph": [{ "@type": longType }, { "@type": longType }],
    };
    const item = checkpointOf(check("https://example.com", pageWith([json(graph)])), "2.6");
    const observed = item?.observed ?? null;
    const issues = isJsonObject(observed) ? observed["issues"] : undefined;
    const first = Arr.isArray(issues) ? issues[0] : "";
    expect(typeof first === "string" && Str.endsWith(first, "…[truncated]")).toBe(true);
    expect(byteSize(typeof first === "string" ? first : "")).toBe(
      siteValueLimits.errorText + byteSize(truncationMarker),
    );
    expect(item?.reason_code).toBe("schema_validation_minor_issues");
  });
});
