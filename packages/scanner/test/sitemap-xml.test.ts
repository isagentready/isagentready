import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { decodeJson } from "../src/json.ts";
import { parseSitemap, type SitemapParse } from "../src/sitemap-xml.ts";
import fixtureText from "./fixtures/sitemap-xml-cases.json?raw";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";

interface Expected {
  readonly kind: "urlset" | "index" | "error";
  readonly entries?: ReadonlyArray<readonly [string, string]>;
  readonly children?: ReadonlyArray<string>;
  readonly reasons?: ReadonlyArray<string>;
}

const isFixture = (
  value: unknown,
): value is {
  readonly cases: ReadonlyArray<{ readonly body: string; readonly expected: Expected }>;
} => typeof value === "object" && value !== null && "cases" in value && Arr.isArray(value.cases);

const decodedFixture = decodeJson(fixtureText);
const parsedFixture: unknown = Result.isSuccess(decodedFixture)
  ? decodedFixture.success
  : undefined;
const fixture = isFixture(parsedFixture) ? parsedFixture.cases : [];

const view = (result: SitemapParse): Expected => {
  if (!result.ok) {
    return { kind: "error", reasons: result.reasons };
  }
  return result.sitemap.kind === "urlset"
    ? {
        kind: "urlset",
        entries: Arr.map(result.sitemap.entries, (entry) => [entry.loc, entry.lastmod] as const),
      }
    : { kind: "index", children: result.sitemap.children };
};

describe("parseSitemap", () => {
  it("has the measured cases", () => {
    expect(fixture.length).toBeGreaterThan(100);
  });

  // Each expectation is the result of the Elixir function on the same body.
  it.each(fixture)("reads $body as xmerl does", ({ body, expected }) => {
    expect(view(parseSitemap(body))).toEqual(expected);
  });

  it("rejects a body above 1 MB before it parses", () => {
    expect(view(parseSitemap(Str.repeat("x", 1_000_001)))).toEqual({
      kind: "error",
      reasons: ["sitemap_too_large"],
    });
  });

  it("counts a body of exactly 1 MB as within the size limit", () => {
    expect(view(parseSitemap(Str.repeat(" ", 1_000_000)))).toEqual({
      kind: "error",
      reasons: ["invalid_xml"],
    });
  });

  it("counts the size in UTF-8 bytes", () => {
    expect(view(parseSitemap(Str.repeat("é", 500_001)))).toEqual({
      kind: "error",
      reasons: ["sitemap_too_large"],
    });
  });

  it("accepts 1,000 entries and rejects 1,001 before it parses", () => {
    const urlset = (count: number): string =>
      `<urlset>${Str.repeat("<url><loc>https://example.com/</loc></url>", count)}</urlset>`;
    const accepted = parseSitemap(urlset(1_000));
    expect(
      accepted.ok && accepted.sitemap.kind === "urlset" && accepted.sitemap.entries.length,
    ).toBe(1_000);
    expect(view(parseSitemap(urlset(1_001)))).toEqual({
      kind: "error",
      reasons: ["sitemap_entry_limit_exceeded"],
    });
  });

  it("reads deep nesting without a stack overflow", () => {
    const depth = 100_000;
    const body = `<urlset>${Str.repeat("<a>", depth)}${Str.repeat("</a>", depth)}<url><loc>x</loc></url></urlset>`;
    expect(view(parseSitemap(body))).toEqual({ kind: "urlset", entries: [["x", ""]] });
  });

  it.each([
    ["unclosed url tags", 6_250, (size: number) => `<urlset>${Str.repeat("<url", size)}`],
    [
      "unclosed entities in loc",
      6_250,
      (size: number) => `<urlset><url><loc>${Str.repeat("&amp", size)}`,
    ],
    ["unclosed comments", 4_500, (size: number) => `<urlset>${Str.repeat("<!-- -", size)}`],
    [
      "unclosed entities in attributes",
      9_000,
      (size: number) => `<urlset><url a="${Str.repeat("&", size)}`,
    ],
  ] as const)(
    "reads hostile input (%s) in linear time",
    scalingTestOptions,
    (_name, size, make) => {
      expectLinearTime(size, make, parseSitemap);
    },
  );
});
