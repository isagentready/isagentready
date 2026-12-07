import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { reportFonts } from "../src/fonts.ts";
import { PRINT_CSP, reportHtml, type ReportHtmlInput } from "../src/report-html.ts";
import { reportModel, TEXT_BOUNDS } from "../src/report-model.ts";
import { cssOf, hasHiddenCharacters, markupShape, outside, strayAngles } from "./support/markup.ts";
import {
  completeCurrentScan,
  hostileReport,
  hostileScan,
  reportScan,
  v3,
} from "./support/reports.ts";
import { englishTexts } from "./support/texts.ts";

const input = (overrides: Partial<ReportHtmlInput> = {}): ReportHtmlInput => {
  const scan = completeCurrentScan();
  return {
    model: reportModel(v3(scan, "example.com"), scan),
    texts: englishTexts,
    fonts: reportFonts,
    generatedAt: "2026-12-01T09:30:00.000Z",
    ...overrides,
  };
};

/** The tags and attributes that the template may write. */
const ALLOWED_TAGS = [
  "html",
  "head",
  "meta",
  "title",
  "style",
  "body",
  "main",
  "section",
  "header",
  "footer",
  "div",
  "span",
  "p",
  "h1",
  "h2",
  "h3",
  "ul",
  "ol",
  "li",
  "strong",
  "br",
  "aside",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "svg",
  "path",
  "circle",
  "polygon",
  "line",
  "text",
];
const ALLOWED_ATTRIBUTES = [
  "lang",
  "charset",
  "http-equiv",
  "content",
  "name",
  "class",
  "style",
  "aria-hidden",
  "role",
  "aria-labelledby",
  "id",
  "scope",
  "xmlns",
  "viewbox",
  "fill",
  "d",
  "width",
  "height",
  "cx",
  "cy",
  "r",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-dasharray",
  "stroke-dashoffset",
  "transform",
  "points",
  "x1",
  "y1",
  "x2",
  "y2",
  "x",
  "y",
  "text-anchor",
  "font-family",
  "font-size",
  "font-weight",
  "fill-opacity",
  "stroke-linejoin",
];

const urlsOf = (css: string): ReadonlyArray<string> =>
  Arr.map(Arr.fromIterable(Str.matchAll(/url\(\s*"?([^")]*)/g)(css)), (match) => match[1] ?? "");

describe("reportHtml", () => {
  it("renders the sections of the Elixir report", () => {
    const html = reportHtml(input());
    expect(html).toContain('<h1 class="cover-domain">example.com</h1>');
    expect(html).toContain("Category breakdown");
    expect(html).toContain("Detailed results");
    expect(html).toContain("Scanned on");
    expect(html).toContain("Generated on December 1, 2026");
  });

  it("sets a Content-Security-Policy that blocks every network request", () => {
    const html = reportHtml(input());
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${PRINT_CSP}">`);
    expect(PRINT_CSP).toContain("default-src 'none'");
    expect(PRINT_CSP).not.toContain("script-src");
    expect(PRINT_CSP).not.toMatch(/https?:/);
  });

  it("loads no resource: fonts and images are data URIs only", () => {
    const html = reportHtml(input());
    expect(markupShape(html).references).toEqual([]);
    const urls = urlsOf(cssOf(html));
    expect(urls.length).toBe(reportFonts.length);
    expect(Arr.every(urls, (url) => Str.startsWith("data:font/woff2;base64,")(url))).toBe(true);
  });

  it("leaves out a font whose bytes are not base64", () => {
    const html = reportHtml(
      input({
        fonts: [
          { family: "DM Sans", weight: "400", woff2Base64: 'x");}*{background:url(https://e/' },
        ],
      }),
    );
    expect(html).not.toContain("@font-face");
    expect(html).not.toContain("https://e/");
  });

  it("is deterministic: the same input gives the same bytes", () => {
    expect(reportHtml(input())).toBe(reportHtml(input()));
  });

  it("marks the status in words, not by color alone", () => {
    const scan = reportScan();
    const html = reportHtml(input({ model: reportModel(v3(scan), scan) }));
    expect(html).toMatch(
      /status-fail"><svg class="status-mark"[^>]*aria-hidden="true">.*?<\/svg> Fail/,
    );
    expect(html).toContain('<th class="col-status" scope="col">Status</th>');
  });

  it("shows the unavailable score without a gauge arc or a grade", () => {
    const scan = completeCurrentScan({ overall_score: null, letter_grade: null });
    const report = { ...v3(scan), overall_score: null, letter_grade: null };
    const html = reportHtml(input({ model: reportModel(report, scan) }));
    expect(html).toContain("Score unavailable");
    expect(html).not.toContain("stroke-dashoffset");
    expect(html).not.toContain('class="grade-badge"');
  });

  describe("with hostile site text", () => {
    const html = reportHtml(input({ model: reportModel(hostileReport(), hostileScan()) }));
    const shape = markupShape(html);

    it("writes only the tags and attributes of the template", () => {
      expect(outside(shape.tags, ALLOWED_TAGS)).toEqual([]);
      expect(outside(shape.attributes, ALLOWED_ATTRIBUTES)).toEqual([]);
      expect(strayAngles(html)).toBe(0);
    });

    it("writes no link, no script and no remote reference", () => {
      expect(shape.references).toEqual([]);
      expect(html).not.toMatch(/<script/i);
      expect(Arr.filter(shape.attributes, (name) => Str.startsWith("on")(name))).toEqual([]);
      const css = cssOf(html);
      expect(Arr.every(urlsOf(css), (url) => Str.startsWith("data:")(url))).toBe(true);
      expect(css).not.toMatch(/@import|evil\.example/);
    });

    it("escapes the hostile values as text", () => {
      expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(html).toContain("javascript:alert(document.domain)");
      expect(html).toContain(
        "]]&gt;&lt;!ENTITY xxe SYSTEM &quot;file:///etc/passwd&quot;&gt;&amp;xxe;",
      );
    });

    it("removes control, bidi and invisible characters", () => {
      expect(hasHiddenCharacters(html)).toBe(false);
    });

    it("bounds each long value", () => {
      const runs = Arr.map(
        Arr.fromIterable(Str.matchAll(/x{20,}/g)(html)),
        (match) => match[0].length,
      );
      expect(Arr.reduce(runs, 0, (longest, run) => Math.max(longest, run))).toBeLessThanOrEqual(
        TEXT_BOUNDS.recommendation,
      );
      expect(html.length).toBeLessThan(600_000);
    });
  });
});
