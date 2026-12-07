/** Port of `test/isagentready/site_audits/report_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import { parseDocument } from "@isagentready/scanner/html/parser";
import { attribute, find, text } from "@isagentready/scanner/html/query";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Coverage } from "../src/Crawler.ts";
import type { AuditPage, CheckpointRecord } from "../src/ReportWire.ts";
import {
  buildReport,
  markdownCode,
  markdownText,
  toHtml,
  toJson,
  toMarkdown,
} from "../src/Report.ts";

const checkpoint = (fields: Partial<CheckpointRecord>): CheckpointRecord => ({
  id: "3.1",
  name: "Rendered content",
  status: "fail",
  score: 0,
  max_score: 1,
  score_role: null,
  details: "Short page",
  details_bindings: null,
  recommendation: "Render HTML",
  recommendation_bindings: null,
  why: "Readable content",
  code_example: "<main>Content</main>",
  references: [{ title: "Guide", url: "https://example.org/guide" }],
  ...fields,
});

const page = (
  url: string,
  score: number,
  item: CheckpointRecord,
  surfaces: ReadonlyArray<string> = [],
): AuditPage => ({
  url,
  status: "completed",
  overall_score: score,
  letter_grade: "C",
  surfaces,
  categories: [{ category: "semantics", score: null, checkpoints: [item] }],
  error: null,
});

const coverage: Coverage = {
  scanned: 2,
  failed: 0,
  blocked: 0,
  discovered: 2,
  limit: 100,
  truncated: false,
  reasons: [],
  scope: "Discovered pages",
};

const report = (pages: ReadonlyArray<AuditPage>) =>
  buildReport({
    target: "https://example.com",
    requested: "https://example.com",
    pages,
    coverage,
    version: methodologyVersion,
    auditedAt: "2026-12-02T10:00:00.000Z",
    infrastructureProbes: [],
  });

describe("buildReport and the exports", () => {
  it.effect("groups actionable evidence and exports untrusted text safely", () =>
    Effect.gen(function* () {
      const item = checkpoint({
        details: "Found %{count} characters",
        details_bindings: { count: 0 },
      });
      const built = report([
        page("https://example.com/products/a", 40, item),
        page("https://example.com/products/b", 80, item),
      ]);
      expect(built.overall_score).toBe(60);
      expect(built.findings).toHaveLength(1);
      const [finding] = built.findings;
      expect([finding?.id, finding?.role]).toEqual(["3.1", "core"]);
      expect(finding?.affected_urls).toEqual([
        "https://example.com/products/a",
        "https://example.com/products/b",
      ]);
      expect(finding?.details["https://example.com/products/a"]).toBe("Found 0 characters");
      const json = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(
        yield* toJson(built),
      );
      expect(json).toMatchObject({ findings: [{ id: "3.1" }] });
      expect(toMarkdown(built)).toContain("Render HTML");
      expect(toMarkdown(built)).toContain("Score: 60.0/100");
      const html = toHtml({
        ...built,
        findings: Arr.map(built.findings, (value) => ({
          ...value,
          title: "<script>alert(1)</script>",
        })),
      });
      expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(html).not.toContain("<script>");
      expect(html).toContain("https://example.com/products/a");
      expect(html).toContain("not measured");
    }),
  );

  it("prints readable repair sections, the page table and only safe links", () => {
    const html = toHtml(
      report([
        page(
          "https://example.com/products/a",
          40,
          checkpoint({
            references: [
              { title: "Guide", url: "https://example.org/guide" },
              { title: "Unsafe", url: "javascript:alert(1)" },
            ],
          }),
        ),
      ]),
    );
    const document = parseDocument(html);
    expect(text(find(document, "h1"))).toBe("Site readiness audit");
    expect(text(find(document, "table tbody tr"))).toContain("https://example.com/products/a");
    expect(text(find(document, "section h2"))).toContain("Core repair tasks");
    expect(text(find(document, "section h2"))).toContain("Optional opportunities");
    expect(text(find(document, "article code"))).toBe("<main>Content</main>");
    const links = attribute(find(document, "a"), "href");
    expect(links).toContain("https://example.org/guide");
    expect(links).not.toContain("javascript:alert(1)");
    expect(html).not.toContain("<script");
  });

  it("lists an API task only for a page with an API surface", () => {
    const item = checkpoint({
      id: "4.5",
      name: "OpenAPI / API documentation",
      recommendation: "Create an OpenAPI specification",
      details: "No document found",
    });
    const built = report([
      page("https://example.com/article", 80, item, ["website"]),
      page("https://example.com/developer", 80, item, ["website", "api"]),
    ]);
    expect(built.findings).toHaveLength(1);
    expect([built.findings[0]?.id, built.findings[0]?.role]).toEqual(["4.5", "core"]);
    expect(built.findings[0]?.affected_urls).toEqual(["https://example.com/developer"]);
  });

  it("has no site score when a page failed, and sorts core failures first", () => {
    const failed: AuditPage = {
      ...page("https://example.com/b", 0, checkpoint({})),
      status: "failed",
      overall_score: null,
    };
    const built = report([
      page("https://example.com/a", 50, checkpoint({ status: "partial" })),
      failed,
    ]);
    expect(built.overall_score).toBeNull();
    expect(built.findings[0]?.status).toBe("fail");
    expect(toMarkdown(built)).toContain("Score: Unavailable");
  });
});

describe("hostile values in the exports", () => {
  const hostileUrl = "https://example.com/[x](javascript:alert(1))";
  const hostile = buildReport({
    target: "https://example.com/",
    requested: "https://example.com/",
    pages: [
      page(
        hostileUrl,
        40,
        checkpoint({
          details: '=HYPERLINK("http://evil.example","x")\n# heading <script>alert(1)</script>',
        }),
      ),
      { ...page("https://example.com/b", 40, checkpoint({})), error: "@SUM(1+1)" },
    ],
    coverage,
    version: methodologyVersion,
    auditedAt: "2026-12-02T00:00:00Z",
    infrastructureProbes: [],
  });

  it("keeps a formula, a link and a heading of the site inert in Markdown", () => {
    const markdown = toMarkdown(hostile);
    // Site values are code spans: Markdown renders no link, autolink, heading or HTML in them.
    expect(markdown).toContain(`- \` ${hostileUrl} \`: completed`);
    expect(markdown).toContain(
      '` =HYPERLINK("http://evil.example","x") # heading <script>alert(1)</script> `',
    );
    expect(markdown).not.toContain("\n# heading");
    expect(markdown).toContain("` @SUM(1+1) `");
  });

  it("keeps a bare URL, backticks and a link in a title inert in Markdown", () => {
    expect(markdownCode("See https://evil.example/login or www.evil.example")).toBe(
      "` See https://evil.example/login or www.evil.example `",
    );
    expect(markdownCode("a `tick` and ``two``")).toBe("``` a `tick` and ``two`` ```");
    expect(markdownText("[click](https://evil.example) www.evil.example")).toBe(
      "\\[click\\]\\(https\\://evil\\.example\\) www\\.evil\\.example",
    );
    expect(markdownText("=1+1")).toBe("'=1+1");
  });

  it("escapes markup and keeps a formula inert in the printable report", () => {
    const html = toHtml(hostile);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&#39;=HYPERLINK(");
    expect(html).toContain("&#39;@SUM(1+1)");
    const links = attribute(find(parseDocument(html), "a"), "href");
    expect(links.length).toBeGreaterThan(0);
    expect(Arr.every(links, (href) => /^https?:\/\//.test(href))).toBe(true);
  });
});
