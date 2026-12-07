/** Port of `test/isagentready/scanning/html_metadata_test.exs`, including the doctest. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import {
  flattenEntities,
  flattenSchemaEntities,
  isSchemaContext,
  parseJsonLd,
} from "../src/html-metadata.ts";
import * as Result from "effect/Result";
import { decodeJson, type JsonValue } from "../src/json.ts";

const decoded = (text: string): JsonValue => {
  const result = decodeJson(text);
  return Result.isSuccess(result) ? result.success : null;
};

describe("HtmlMetadata.parse_json_ld/1", () => {
  it("extracts valid JSON-LD script blocks", () => {
    const html = `<html><head>
      <script type="application/ld+json">{"@type":"Organization","name":"Example"}</script>
      <script type="application/ld+json">{"@type":"WebSite","url":"https://example.com"}</script>
    </head></html>`;
    expect(parseJsonLd(html)).toEqual([
      { "@type": "Organization", name: "Example" },
      { "@type": "WebSite", url: "https://example.com" },
    ]);
  });

  it("matches type attributes case-insensitively and with extra attributes", () => {
    const html = `<script nonce="abc" TYPE="application/ld+json" data-source="cms">
      {"@context":"https://schema.org","@type":"Product"}
    </script>`;
    expect(parseJsonLd(html)).toEqual([{ "@context": "https://schema.org", "@type": "Product" }]);
  });

  it("ignores malformed JSON-LD blocks", () => {
    const html = `<script type="application/ld+json">{bad json}</script>
      <script type="application/ld+json">{"@type":"Article"}</script>`;
    expect(parseJsonLd(html)).toEqual([{ "@type": "Article" }]);
  });

  it("returns an empty list for non-string input", () => {
    expect(parseJsonLd(null)).toEqual([]);
    expect(parseJsonLd({})).toEqual([]);
  });

  it("keeps the first value of a repeated key, as Jason does", () => {
    expect(parseJsonLd(`<script type="application/ld+json">{"a":1,"a":2}</script>`)).toEqual([
      { a: 1 },
    ]);
  });
});

describe("HtmlMetadata.flatten_entities/1", () => {
  it("expands @graph containers (doctest)", () => {
    expect(
      flattenEntities([
        { "@graph": [{ "@type": "Organization" }, { "@type": "WebSite" }] },
        { "@type": "Article" },
      ]),
    ).toEqual([{ "@type": "Organization" }, { "@type": "WebSite" }, { "@type": "Article" }]);
  });
});

describe("HtmlMetadata.flatten_schema_entities/1", () => {
  it("flattens top-level arrays and inherits the Schema.org context into graph members", () => {
    const blocks = [
      [
        { "@context": "https://schema.org", "@type": "Article" },
        { "@context": { "@vocab": "https://schema.org/" }, "@graph": [{ "@type": "Product" }] },
      ],
    ];
    expect(Arr.map(flattenSchemaEntities(blocks), (entity) => entity["@type"])).toEqual([
      "Article",
      "Product",
    ]);
  });

  it("rejects foreign vocabularies and local overrides inside a Schema.org graph", () => {
    const blocks = [
      {
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Article" },
          { "@context": "https://example.invalid/vocab", "@type": "Product" },
        ],
      },
    ];
    expect(flattenSchemaEntities(blocks)).toEqual([{ "@type": "Article" }]);
  });
});

describe("HtmlMetadata.schema_context?/1", () => {
  it("accepts the Schema.org URLs and a Schema.org vocabulary", () => {
    expect(isSchemaContext("https://schema.org/")).toBe(true);
    expect(isSchemaContext({ "@vocab": "http://schema.org" })).toBe(true);
    expect(isSchemaContext(["https://example.org", "https://schema.org"])).toBe(true);
    expect(isSchemaContext(["https://schema.org", "https://example.org"])).toBe(false);
    expect(isSchemaContext({ name: "x" })).toBe(false);
    expect(isSchemaContext(null)).toBe(false);
  });
});

describe("deep JSON-LD", () => {
  const depth = 100_000;
  const script = (json: string): string => `<script type="application/ld+json">${json}</script>`;

  it("flattens deeply nested arrays without a stack overflow", () => {
    const blocks = parseJsonLd(
      script(
        `${Str.repeat("[", depth)}{"@context":"https://schema.org","@type":"Thing"}${Str.repeat("]", depth)}`,
      ),
    );
    expect(flattenEntities(blocks)).toHaveLength(1);
    expect(flattenSchemaEntities(blocks)).toHaveLength(1);
  });

  it("flattens deeply nested @graph containers without a stack overflow", () => {
    const blocks = parseJsonLd(
      script(
        `${Str.repeat('{"@context":"https://schema.org","@graph":[', depth)}{"@type":"Thing"}${Str.repeat("]}", depth)}`,
      ),
    );
    expect(flattenEntities(blocks)).toEqual([{ "@type": "Thing" }]);
    expect(flattenSchemaEntities(blocks)).toEqual([{ "@type": "Thing" }]);
  });

  it("applies a deeply nested @context list without a stack overflow", () => {
    const context = `${Str.repeat("[", depth)}"https://schema.org"${Str.repeat("]", depth)}`;
    expect(isSchemaContext(decoded(context))).toBe(true);
    expect(isSchemaContext(decoded(`[${context}, {"@language": "nl"}]`))).toBe(true);
    expect(isSchemaContext(decoded(`[${context}, null]`))).toBe(false);
  });
});
