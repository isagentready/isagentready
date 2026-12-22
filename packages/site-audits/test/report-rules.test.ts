/** The rules of the site audit report and the exact form of its Markdown and HTML exports. */
import { describe, expect, it } from "@effect/vitest";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import type { Coverage } from "../src/Crawler.ts";
import {
  type AuditReport,
  buildReport,
  failedPage,
  formulaSafe,
  markdownCode,
  markdownText,
  toHtml,
  toMarkdown,
} from "../src/Report.ts";
import type { AuditPage, CheckpointRecord } from "../src/ReportWire.ts";

/** A failed checkpoint with a repair text. 3.x are core, 1.4 is emerging, 4.26 is informational. */
const item = (id: string, fields: Partial<CheckpointRecord> = {}): CheckpointRecord => ({
  id,
  name: `Check ${id}`,
  status: "fail",
  score: 0,
  max_score: 1,
  score_role: null,
  details: "Seen",
  details_bindings: null,
  recommendation: `Fix ${id}`,
  recommendation_bindings: null,
  why: "It matters",
  code_example: null,
  references: [],
  ...fields,
});

const completed = (
  url: string,
  score: number | null,
  items: ReadonlyArray<CheckpointRecord>,
  surfaces: ReadonlyArray<string> = [],
): AuditPage => ({
  url,
  status: "completed",
  overall_score: score,
  letter_grade: null,
  surfaces,
  categories: [{ category: "content", score: null, checkpoints: items }],
  error: null,
});

const coverage: Coverage = {
  scanned: 2,
  failed: 1,
  blocked: 3,
  discovered: 9,
  limit: 25,
  truncated: true,
  reasons: ["Page limit reached"],
  scope: "Same origin",
};

const reportOf = (pages: ReadonlyArray<AuditPage>, fields: Partial<Coverage> = {}): AuditReport =>
  buildReport({
    target: "https://example.com/",
    requested: "https://example.com",
    pages,
    coverage: { ...coverage, ...fields },
    version: methodologyVersion,
    auditedAt: "2026-12-02T10:00:00Z",
    infrastructureProbes: [],
  });

const ids = (report: AuditReport): ReadonlyArray<string> =>
  Arr.map(report.findings, (finding) => finding.id);

describe("the site score", () => {
  it("states its basis in the report", () => {
    expect(reportOf([]).score_basis).toBe(
      "Equal-URL mean of audited page headline scores. Not traffic weighted. Unavailable when any attempted page has incomplete evidence.",
    );
  });

  it("is unavailable for a report without pages", () => {
    expect(reportOf([]).overall_score).toBeNull();
  });

  it("is unavailable when a page did not complete, also when that page has a score", () => {
    const failed: AuditPage = { ...completed("https://example.com/b", 90, []), status: "failed" };
    expect(reportOf([completed("https://example.com/a", 40, []), failed]).overall_score).toBeNull();
  });

  it("is unavailable when a completed page has no score", () => {
    const pages = [
      completed("https://example.com/a", 40, []),
      completed("https://example.com/b", null, []),
    ];
    expect(reportOf(pages).overall_score).toBeNull();
  });
});

describe("the findings of a report", () => {
  it("puts an empty text for a null binding and keeps a null text null", () => {
    const report = reportOf([
      completed("https://example.com/a", 40, [
        item("3.1", {
          details: null,
          details_bindings: { count: 1 },
          recommendation: "Add %{file} now",
          recommendation_bindings: { file: null },
        }),
      ]),
    ]);
    expect(report.findings[0]?.recommendation).toBe("Add  now");
    expect(report.findings[0]?.details).toEqual({ "https://example.com/a": null });
  });

  it("gives the role of the stored score role, else the role of the methodology", () => {
    const report = reportOf([
      completed("https://example.com/a", 40, [
        item("3.1"),
        item("1.4"),
        item("4.26"),
        item("3.2", { score_role: "bonus" }),
        item("3.3", { score_role: "informational" }),
      ]),
    ]);
    const roles = Arr.map(report.findings, (finding) => [finding.id, finding.role]);
    expect(roles).toEqual([
      ["3.1", "core"],
      ["1.4", "emerging"],
      ["3.2", "emerging"],
      ["3.3", "informational"],
      ["4.26", "informational"],
    ]);
    expect(Arr.map(report.opportunities, (finding) => finding.id)).toEqual([
      "1.4",
      "3.2",
      "3.3",
      "4.26",
    ]);
  });

  it("lists only failed and partial checkpoints that the methodology knows", () => {
    const report = reportOf([
      completed("https://example.com/a", 40, [
        item("3.1", { status: "pass" }),
        item("3.2", { status: "partial" }),
        item("3.3", { status: "skip" }),
        item("9.99"),
      ]),
    ]);
    expect(ids(report)).toEqual(["3.2"]);
  });

  it("treats a page without detected surfaces as a website", () => {
    const report = reportOf([completed("https://example.com/a", 40, [item("4.30")])]);
    expect(report.findings[0]?.affected_urls).toEqual(["https://example.com/a"]);
  });

  it("keeps a separate task for each recommendation, the task without a text first", () => {
    const report = reportOf([
      completed("https://example.com/a", 40, [item("3.1", { recommendation: "B fix" })]),
      completed("https://example.com/b", 40, [item("3.1", { recommendation: null })]),
      completed("https://example.com/c", 40, [item("3.1", { recommendation: "A fix" })]),
    ]);
    expect(Arr.map(report.findings, (finding) => finding.recommendation)).toEqual([
      null,
      "A fix",
      "B fix",
    ]);
  });

  it("sorts core tasks first, then failures, then by checkpoint id", () => {
    const report = reportOf([
      completed("https://example.com/a", 40, [
        item("1.4"),
        item("3.2", { status: "partial", recommendation: "Fix it" }),
        item("3.1", { status: "partial", recommendation: "Fix it" }),
        item("3.3"),
      ]),
    ]);
    expect(ids(report)).toEqual(["3.3", "3.1", "3.2", "1.4"]);
  });

  it("puts the tasks of a section one after the other in the exports", () => {
    const report = reportOf([completed("https://example.com/a", 40, [item("3.1"), item("3.2")])]);
    expect(toMarkdown(report)).toContain(
      "It matters\n\n- ` https://example.com/a `: ` Seen `\n\n### 3\\.2: Check 3\\.2\n",
    );
    expect(toHtml(report)).toContain("</ul></article><article><h3>3.2: Check 3.2</h3>");
  });
});

describe("text of the audited site in a spreadsheet or Markdown", () => {
  it("marks a value as text only when a formula character starts it", () => {
    for (const value of ["=1", "+1", "-1", "@SUM(A1)", "\t1", "\r1"]) {
      expect(formulaSafe(value)).toBe(`'${value}`);
    }
    expect(formulaSafe("a=b-c+d@e")).toBe("a=b-c+d@e");
  });

  it("puts a value with line breaks on one line with one space per break", () => {
    expect(markdownCode("a\r\n\nb")).toBe("` a b `");
    expect(markdownText("a\r\n\nb")).toBe("a b");
  });
});

/** Two pages with a core task that has an example and a reference, and an emerging task without texts. */
const exportReport = reportOf([
  completed("https://example.com/a", 40, [
    item("3.1", {
      code_example: "``` x",
      references: [{ title: "Guide", url: "https://example.org/g?a=1&b=2" }],
    }),
    item("1.4", { name: null, why: null }),
  ]),
  completed("https://example.com/b", 80, [item("3.1")]),
]);

describe("the Markdown export", () => {
  it("writes each section in its exact form", () => {
    expect(toMarkdown(exportReport)).toBe(
      Arr.join(
        [
          "# Site readiness audit\n\n",
          "Target: ` https://example.com/ `\n\n",
          `Methodology: ${methodologyVersion}\n\n`,
          "Score: 60.0/100\n\n",
          `${exportReport.score_basis}\n\n`,
          `${exportReport.disclaimer}\n\n`,
          "## Coverage\n\n",
          "Scanned: 2. Failed: 1. Discovered: 9. Page limit: 25.\n\n",
          "- ` Page limit reached `\n",
          "\n## Pages\n\n",
          "- ` https://example.com/a `: completed (40/100)\n",
          "- ` https://example.com/b `: completed (80/100)\n",
          "\n## Core repair tasks\n\n",
          "### 3\\.1: Check 3\\.1\n\n",
          "Status: fail. Role: core.\n\n",
          "Fix 3\\.1\n\n",
          "It matters\n\n",
          "- ` https://example.com/a `: ` Seen `\n",
          "- ` https://example.com/b `: ` Seen `\n",
          "\nExample:\n\n````\n``` x\n````\n",
          "\nReference: Guide ` https://example.org/g?a=1&b=2 `\n",
          "\n",
          "\n## Optional opportunities\n\n",
          "### 1\\.4: \n\n",
          "Status: fail. Role: emerging.\n\n",
          "Fix 1\\.4\n\n",
          "\n\n",
          "- ` https://example.com/a `: ` Seen `\n",
          "\n",
        ],
        "",
      ),
    );
  });

  it("writes an empty text for evidence that a stored report does not have", () => {
    const [finding] = exportReport.findings;
    const markdown = toMarkdown({
      ...exportReport,
      findings: finding === undefined ? [] : [{ ...finding, details: {} }],
    });
    expect(markdown).toContain("- ` https://example.com/a `: `  `\n");
    expect(markdown).not.toContain("undefined");
  });
});

describe("the printable HTML export", () => {
  const html = toHtml(exportReport);

  it("prints the header, the coverage numbers, the crawl limit and the reasons", () => {
    expect(html).toContain(
      `<p class="muted">Audited 2026-12-02T10:00:00Z · Methodology ${methodologyVersion}</p><p class="score">60.0/100</p><p>${exportReport.score_basis}</p></header><aside class="notice">${exportReport.disclaimer}</aside><section><h2>Coverage and limitations</h2><dl>`,
    );
    expect(html).toContain(
      "<dl><div><dt>Scanned</dt><dd>2</dd></div><div><dt>Failed</dt><dd>1</dd></div><div><dt>Blocked</dt><dd>3</dd></div><div><dt>Discovered</dt><dd>9</dd></div><div><dt>Page limit</dt><dd>25</dd></div></dl><p>Same origin</p>",
    );
    expect(html).toContain(
      '<p class="notice">A crawl limit was reached. Additional pages may exist outside this report.</p><ul><li>Page limit reached</li></ul></section>',
    );
    expect(html).toContain("<td>completed</td><td>40/100</td><td></td></tr>");
    expect(html).toContain(
      `<footer><p>Private report. Customer URLs are not published in rankings.</p><p>${exportReport.disclaimer}</p></footer></body></html>`,
    );
    expect(html).toContain("@media print{");
  });

  it("prints no crawl limit notice when the crawl was complete", () => {
    expect(toHtml(reportOf([], { truncated: false }))).toContain(
      "</dl><p>Same origin</p><ul><li>Page limit reached</li></ul></section>",
    );
  });

  it("prints each task as an article with its evidence, example and references", () => {
    expect(html).toContain(
      '<section><h2>Core repair tasks</h2><article><h3>3.1: Check 3.1</h3><p class="status">fail · core</p><h4>Recommended repair</h4><p>Fix 3.1</p><h4>Why this matters</h4><p>It matters</p><h4>Affected pages and evidence</h4><ul><li><a href="https://example.com/a" rel="noreferrer">https://example.com/a</a><br><span class="evidence">Seen</span></li><li><a href="https://example.com/b" rel="noreferrer">https://example.com/b</a><br><span class="evidence">Seen</span></li></ul><h4>Example</h4><pre><code>``` x</code></pre><ul><li><a href="https://example.org/g?a=1&amp;b=2" rel="noreferrer">Guide</a></li></ul></article></section>',
    );
    expect(html).toContain(
      '<article><h3>1.4: </h3><p class="status">fail · emerging</p><h4>Recommended repair</h4><p>Fix 1.4</p><h4>Why this matters</h4><p></p><h4>Affected pages and evidence</h4><ul><li><a href="https://example.com/a" rel="noreferrer">https://example.com/a</a><br><span class="evidence">Seen</span></li></ul><ul></ul></article></section><footer>',
    );
    expect(html).not.toContain("null");
  });

  it("prints a notice in each task section of a report without tasks", () => {
    const empty = toHtml(reportOf([completed("https://example.com/a", 40, [])]));
    const notice = "<p>No repair tasks observed in this section within the audited sample.</p>";
    expect(empty).toContain(`<h2>Core repair tasks</h2>${notice}</section>`);
    expect(empty).toContain(`core headline score.</p>${notice}</section>`);
  });

  it("prints an empty text for evidence that a stored report does not have", () => {
    const [finding] = exportReport.findings;
    const printed = toHtml({
      ...exportReport,
      findings: finding === undefined ? [] : [{ ...finding, details: {} }],
    });
    expect(printed).toContain('<span class="evidence"></span>');
    expect(printed).not.toContain("undefined");
  });
});

describe("escaping of site values in the printable HTML export", () => {
  it("escapes an ampersand and a quote in a link, a URL and the evidence", () => {
    const html = toHtml(
      reportOf([
        completed("https://example.com/a?x=1&y=2", 40, [
          item("3.1", { details: 'Text "quoted" & more' }),
        ]),
        completed('https://example.com/b"onmouseover="alert(1)', 40, []),
        failedPage("https://example.com/c", "failed", "a & b"),
      ]),
    );
    expect(html).toContain(
      '<a href="https://example.com/a?x=1&amp;y=2" rel="noreferrer">https://example.com/a?x=1&amp;y=2</a>',
    );
    expect(html).toContain("<td>https://example.com/b&quot;onmouseover=&quot;alert(1) ");
    expect(html).toContain('<span class="evidence">Text &quot;quoted&quot; &amp; more</span>');
    expect(html).toContain("<td>a &amp; b</td>");
    expect(html).not.toContain('"onmouseover');
  });

  it("prints a reference without a web URL as inert text", () => {
    const html = toHtml(
      reportOf([
        completed("https://example.com/a", 40, [
          item("3.1", { references: [{ title: "=Open <b>", url: "javascript:alert('x')" }] }),
        ]),
      ]),
    );
    expect(html).toContain(
      "<li>&#39;=Open &lt;b&gt; javascript:alert(&#39;x&#39;)</li></ul></article>",
    );
  });
});
