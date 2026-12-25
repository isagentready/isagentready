/**
 * The print HTML of a report 4.0: the cover, the score breakdown, the action
 * plan, the detailed results and the panels, in the structure of the
 * production report; a not-measurable version; and the safety rules of the
 * print document for every new element.
 */
import { describe, expect, it } from "@effect/vitest";
import type { StoredScan } from "@isagentready/report/stored-scan";
import { buildV4 } from "@isagentready/report/v4";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { builder, catalog } from "../../report/test/support/builder.ts";
import {
  notMeasurableScan,
  scan2027 as notMeasurableReportScan,
} from "../../report/test/support/scan-2027.ts";
import { catalogTexts } from "../../report/test/support/texts.ts";
import { categoryComposition } from "@isagentready/report/next/composition";
import type { ReportV4 } from "@isagentready/report/next/report-v4";
import { stepOfHeadlineCategory } from "@isagentready/scanner/methodology-2027-01";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { reportFonts } from "../src/fonts.ts";
import { PRINT_CSP } from "../src/report-html.ts";
import { reportHtmlV4 } from "../src/report-v4.ts";
import {
  composition,
  journeySteps,
  lostSeverity,
  reportV4Model,
  stepOf,
  toneOf,
} from "../src/report-v4-model.ts";
import { cssOf, hasHiddenCharacters, markupShape, outside, strayAngles } from "./support/markup.ts";
import {
  gradeCV4,
  hostileV4,
  incompleteV4,
  incompleteWithIssuesV4,
  notMeasurableV4,
  perfectV4,
  scoredV4,
  unavailableInterfacesV4,
} from "./support/reports-v4.ts";
import { repeated } from "./support/repeat.ts";
import { englishTexts } from "./support/texts.ts";

const html = (report: ReportV4): string =>
  reportHtmlV4(report, {
    texts: englishTexts,
    fonts: reportFonts,
    generatedAt: "2027-01-11T09:30:00.000Z",
  });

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
  "pre",
  "code",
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
  "aria-label",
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

const count = (markup: string, needle: string): number => Str.split(needle)(markup).length - 1;

const cases = [
  ["scored", scoredV4],
  ["grade C", gradeCV4],
  ["not measurable", notMeasurableV4],
  ["incomplete", incompleteV4],
] as const;

describe("reportHtmlV4", () => {
  it("shows the Agent interfaces score and no site score gains on the PDF of WebMCP Audit", () => {
    const report = scoredV4();
    const page = reportHtmlV4(
      report,
      { texts: englishTexts, fonts: reportFonts, generatedAt: "2027-01-11T09:30:00.000Z" },
      "webmcpaudit",
    );
    expect(page).toContain('<div class="gauge-score" style="color:#0C7B6B">75</div>');
    expect(page).not.toContain('<div class="gauge-score" style="color:#0C7B6B">96</div>');
    expect(page).toContain('<div class="gauge-label">Agent interfaces, out of 100</div>');
    expect(page).toContain("The Agent interfaces score is 75/100");
    expect(page).not.toContain("The headline score is");
    expect(page).not.toContain("overall pts");
    expect(page).not.toContain('class="comp-part"');
    expect(page).not.toContain('class="cat-bars-head"');
    expect(page).toContain("The headline is the Agent interfaces score.");
    expect(page).not.toContain("The score covers access and discovery");
    expect(page).toContain('<span class="cat-bar-weight">Weight 35%</span>');
    expect(page).toContain('<h2 class="section-title">Category breakdown</h2>');
    expect(page).not.toContain('<h2 class="section-title">How the score is built</h2>');
    expect(page).toContain("ordered by the points that the site score loses");
    expect(page).not.toContain("ordered by headline points lost");
    const site = html(report);
    expect(site).toContain('<div class="gauge-label">Headline score, out of 100</div>');
    expect(site).toContain("Weight 35% · 35 pts");
    expect(site).toContain("ordered by headline points lost");
  });

  // Issue 326: an incomplete scan has no score impact, so the checkpoint points decide the order.
  it("names the checkpoint points as the order of the action plan on an incomplete scan", () => {
    const report = incompleteWithIssuesV4();
    expect(report.outcome.status).toBe("incomplete");
    expect(Arr.every(report.issues, (issue) => issue.score_impact === null)).toBe(true);
    for (const site of ["isagentready", "webmcpaudit"] as const) {
      const page = reportHtmlV4(
        report,
        { texts: englishTexts, fonts: reportFonts, generatedAt: "2027-01-11T09:30:00.000Z" },
        site,
      );
      expect(page).toContain('<h2 class="section-title">What to fix first</h2>');
      expect(page).toContain(englishTexts.v4.whatToFixFirstCheckpointNote);
      expect(page).not.toContain(englishTexts.v4.whatToFixFirstNote);
      expect(page).not.toContain(englishTexts.v4.whatToFixFirstSiteNote);
    }
  });

  // Issue 326: on WebMCP Audit only Agent interfaces is the headline.
  it("names Agent interfaces as the headline in the breakdown note of WebMCP Audit", () => {
    const page = reportHtmlV4(
      scoredV4(),
      { texts: englishTexts, fonts: reportFonts, generatedAt: "2027-01-11T09:30:00.000Z" },
      "webmcpaudit",
    );
    expect(page).toContain(englishTexts.v4.categoryBreakdownNote("Agent interfaces"));
    expect(page).not.toContain(englishTexts.v4.scoreBreakdownNote);
    expect(html(scoredV4())).toContain(englishTexts.v4.scoreBreakdownNote);
  });

  // Review of PR 333: a cover without a category score must not call the category the headline.
  it("names no headline in the breakdown note of WebMCP Audit without a category score", () => {
    for (const report of [gradeCV4(), incompleteV4(), notMeasurableV4()]) {
      const page = reportHtmlV4(
        report,
        { texts: englishTexts, fonts: reportFonts, generatedAt: "2027-01-11T09:30:00.000Z" },
        "webmcpaudit",
      );
      expect(page).toContain(englishTexts.v4.categoryBreakdownNeutralNote);
      expect(page).not.toContain("The headline of this report is");
      expect(page).not.toContain(englishTexts.v4.scoreBreakdownNote);
    }
  });

  // Review of PR 333: the fixture must show that the checkpoint points set the order.
  it("orders the actions of an incomplete scan by the checkpoint points", () => {
    const base = incompleteWithIssuesV4();
    const [first, second] = base.issues;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first === undefined || second === undefined) {
      return;
    }
    const report: ReportV4 = {
      ...base,
      issues: [
        { ...first, name: "Small gain", potential_gain: 3 },
        { ...second, name: "Large gain", potential_gain: 9 },
      ],
    };
    expect(Arr.map(reportV4Model(report).actions, (action) => action.name)).toEqual([
      "Large gain",
      "Small gain",
    ]);
    const page = html(report);
    expect(page).toMatch(/Large gain[\s\S]*Small gain/);
    expect(page).not.toMatch(/Small gain[\s\S]*Large gain/);
    expect(page).toContain(englishTexts.v4.whatToFixFirstCheckpointNote);
  });

  it("names why Agent interfaces has no score on the PDF of WebMCP Audit for a scored scan", () => {
    const report = gradeCV4();
    expect(report.outcome.status).toBe("scored");
    const page = reportHtmlV4(
      report,
      { texts: englishTexts, fonts: reportFonts, generatedAt: "2027-01-11T09:30:00.000Z" },
      "webmcpaudit",
    );
    const cover = Str.split('<section class="section">')(page)[0] ?? "";
    expect(cover).toMatch(
      /<div class="gauge-score unavailable" style="color:#[0-9A-F]{6}">Not applicable<\/div>/,
    );
    expect(cover).toContain(englishTexts.v4.notApplicableInterfaces);
    expect(cover).not.toContain(englishTexts.v4.summaryIncomplete);
    expect(cover).not.toContain("The headline is the Agent interfaces score.");
  });

  it("claims no Agent interfaces score on the PDF of WebMCP Audit for a scan without a score", () => {
    for (const report of [notMeasurableV4(), incompleteV4()]) {
      const page = reportHtmlV4(
        report,
        { texts: englishTexts, fonts: reportFonts, generatedAt: "2027-01-11T09:30:00.000Z" },
        "webmcpaudit",
      );
      expect(page).not.toContain("The headline is the Agent interfaces score.");
      expect(page).toContain(englishTexts.v4.summary("example.com"));
    }
  });

  it("renders the cover, category cards, breakdown, fixes, results and panels of a scored scan", () => {
    const page = html(scoredV4());
    expect(page).toContain('<h1 class="cover-domain">example.com</h1>');
    expect(page).toContain('<div class="gauge-score" style="color:#0C7B6B">96</div>');
    expect(page).toContain("Grade A</div>");
    expect(page).toContain(
      'class="grade-scale" role="img" aria-label="Grade scale: F, D from 40, C from 60, B from 75, A from 90"',
    );
    expect(count(page, 'class="grade-band"')).toBe(5);
    expect(page).toContain('<ol class="cover-cats">');
    expect(count(page, 'class="cover-cat"')).toBe(4);
    for (const label of [
      "Access and discovery",
      "Readable content",
      "Interaction",
      "Agent interfaces",
    ]) {
      expect(page).toContain(`<span class="cover-cat-name">${label}</span>`);
    }
    expect(page).not.toContain("100 · 75");
    expect(page).not.toContain("radar");
    expect(page).toContain("headline checkpoints assessed");
    for (const title of [
      "How the score is built",
      "What to fix first",
      "Detailed results",
      "Beyond the score",
    ]) {
      expect(page).toContain(`<h2 class="section-title">${title}</h2>`);
    }
    expect(count(page, 'class="cat-bar-row"')).toBe(4);
    expect(page).toContain("+4 overall pts");
    expect(count(page, '<h3 class="cat-block-name">')).toBe(8);
    expect(page).toMatch(/Adoption: \d+%/);
    expect(page).toContain("AI search visibility");
    expect(page).not.toContain("≥");
  });

  it("uses @page margin boxes for running footers and never emits floating page-footer blocks", () => {
    const page = html(scoredV4());
    const css = cssOf(page);
    expect(page).not.toContain('class="page-footer"');
    expect(css).toContain("@bottom-left");
    expect(css).toContain("@bottom-right");
    expect(css).toContain("counter(page)");
    expect(css).toContain("counter(pages)");
    expect(css).toContain("@page :first");
  });

  it("labels all four categories in the composition bar with consistent category colors", () => {
    const page = html(scoredV4());
    expect(page).toContain('<div class="composition" aria-hidden="true">');
    expect(count(page, 'class="comp-part"')).toBe(4);
    for (const [label, color] of [
      ["Access and discovery", "#6B83FB"],
      ["Readable content", "#00CF9D"],
      ["Interaction", "#2AC4CC"],
      ["Agent interfaces", "#F6B900"],
    ]) {
      expect(page).toContain(`<span class="comp-label">${label}</span>`);
      expect(page).toContain(color);
    }
    expect(count(page, ">35 pts<")).toBe(2);
    expect(count(page, ">15 pts<")).toBe(2);
    expect(page).toContain('<div class="cat-bars-head">Points lost</div>');
    // Agent interfaces: 15 points at 75 % loses 3.75 points (amber, not error red).
    expect(page).toMatch(/class="cat-bar-lost" style="color:#A16207">-3\.8<\/div>/);
  });

  it("colors a tiny point loss calmly instead of error red", () => {
    const base = perfectV4();
    const report: ReportV4 = {
      ...base,
      overall_score: 99,
      categories: Arr.map(base.categories, (category) =>
        category.id === "agent_interfaces" ? { ...category, percentage: 99 } : category,
      ),
    };
    const page = html(report);
    expect(page).toMatch(/class="cat-bar-lost" style="color:#5C574F">-0\.2<\/div>/);
  });

  it("renders numbered fix steps and verify commands in What to fix first", () => {
    const base = gradeCV4();
    const firstIssue = base.issues[0];
    expect(firstIssue).toBeDefined();
    if (firstIssue === undefined) {
      return;
    }
    const report: ReportV4 = {
      ...base,
      issues: [
        {
          ...firstIssue,
          fix: {
            summary: "Allow AI crawlers in robots.txt.",
            steps: [
              {
                order: 1,
                action: "Open robots.txt at the root.",
                code_example: null,
                language: null,
              },
              {
                order: 2,
                action: "Add Allow rules for public pages.",
                code_example: null,
                language: null,
              },
            ],
            skill: { name: "discovery", anchor: "ia.ai-crawler-directives" },
          },
          verify: { command: "curl -sf https://example.com/robots.txt", expect: null, rescan: "" },
        },
      ],
    };
    const page = html(report);
    expect(page).toContain('<ol class="fix-steps">');
    expect(page).toContain("Open robots.txt at the root.");
    expect(page).toContain("Add Allow rules for public pages.");
    expect(page).toContain(
      '<code class="fix-verify-cmd">curl -sf https://example.com/robots.txt</code>',
    );
  });

  it("shows a concise passed confirmation when a scored scan has no headline issues", () => {
    const page = html(perfectV4());
    expect(page).toContain('<h2 class="section-title">What to fix first</h2>');
    expect(page).toContain("All assessed headline checkpoints passed.");
  });

  // Issue 334: the note described the order of an empty action list.
  it("shows no order note above the passed confirmation on both sites", () => {
    for (const site of ["isagentready", "webmcpaudit"] as const) {
      const page = reportHtmlV4(
        perfectV4(),
        { texts: englishTexts, fonts: reportFonts, generatedAt: "2027-01-11T09:30:00.000Z" },
        site,
      );
      const start = Option.getOrElse(
        Str.indexOf('<h2 class="section-title">What to fix first</h2>')(page),
        () => -1,
      );
      expect(start).toBeGreaterThan(-1);
      const section = Str.slice(start)(page);
      const end = Option.getOrElse(Str.indexOf("</section>")(section), () => section.length);
      const fixSection = Str.slice(0, end)(section);
      expect(fixSection).toContain("All assessed headline checkpoints passed.");
      expect(fixSection).not.toContain('class="section-desc"');
    }
  });

  it("keeps the order note when the action plan has actions", () => {
    expect(html(scoredV4())).toContain(
      '<h2 class="section-title">What to fix first</h2><p class="section-desc">Top failed and partial checkpoints, ordered by',
    );
  });

  // Review finding: an unavailable category kept its share, but the scanner leaves it out of the sum.
  it("gives an unavailable category no share of the 100 points", () => {
    const parts = composition(reportV4Model(unavailableInterfacesV4()));
    expect(Arr.map(parts, (part) => part.category.id)).toEqual([
      "access_discovery",
      "readable_content",
      "interaction",
    ]);
    expect(Arr.map(parts, (part) => Math.round(part.points * 10) / 10)).toEqual([41.2, 41.2, 17.6]);
  });

  // Review finding: an incomplete report showed an empty bar and a "Points lost" heading.
  it("shows no composition bar and no points lost for an incomplete scan", () => {
    const page = html(incompleteV4());
    expect(page).not.toContain('class="composition"');
    expect(page).not.toContain("Points lost");
  });

  it("names the share of each category in its row", () => {
    expect(html(gradeCV4())).toContain('<span class="cat-bar-weight">Weight 35% · 41 pts</span>');
  });

  it("gives the remaining categories the full 100 points when one does not apply", () => {
    const model = reportV4Model(gradeCV4());
    const points = Arr.map(composition(model), (part) => Math.round(part.points * 10) / 10);
    expect(points).toEqual([41.2, 41.2, 17.6]);
  });

  it("matches categoryComposition for share and rounded points lost across scored reports", () => {
    for (const report of [scoredV4(), gradeCV4(), unavailableInterfacesV4(), perfectV4()]) {
      const model = reportV4Model(report);
      const parts = composition(model);
      const expected = Arr.flatMap(model.categories, (category) => {
        if (category.state !== "scored") {
          return [];
        }
        const shared = categoryComposition(
          { outcome: { status: "scored", reason: null }, categories: model.categories },
          category,
        );
        return [
          {
            id: category.id,
            step: stepOfHeadlineCategory[category.id],
            points: shared.share ?? 0,
            lost: shared.points_lost,
          },
        ];
      });
      expect(
        Arr.map(parts, (part) => ({
          id: part.category.id,
          step: part.step,
          points: part.points,
          lost: part.lost,
        })),
      ).toEqual(expected);
    }
  });

  it("maps every headline category step through stepOfHeadlineCategory", () => {
    const model = reportV4Model(scoredV4());
    for (const category of model.categories) {
      expect(stepOf(category.id)).toBe(stepOfHeadlineCategory[category.id]);
    }
    for (const step of journeySteps(model)) {
      for (const category of step.categories) {
        expect(stepOfHeadlineCategory[category.id]).toBe(step.id);
      }
    }
  });

  it("explains a category that does not apply, and marks its cover card as not applicable", () => {
    const page = html(gradeCV4());
    expect(page).toContain(
      '<div class="cat-bar-state">Not applicable: the site advertises no API or MCP server.</div>',
    );
    expect(page).toContain(
      '<p class="category-note">Not applicable: the site advertises no API or MCP server.</p>',
    );
    expect(page).toMatch(/cover-cat-name">Agent interfaces<\/span>[\s\S]*?Not applicable/);
    expect(page).toContain('<div class="gauge-score" style="color:#A16207">68</div>');
  });

  it("orders the action plan by the exact change of the headline score", () => {
    const model = reportV4Model(gradeCV4());
    const gains = Arr.map(model.actions, (action) => action.gain ?? 0);
    expect(gains).toEqual(Arr.sort(gains, (a: number, b: number) => (a > b ? -1 : a < b ? 1 : 0)));
    expect(gains[0]).toBeGreaterThan(0);
  });

  it("keeps full checkpoint details without mid-word ellipsis cuts", () => {
    const longDetail =
      "No TDMRep file found at /.well-known/tdmrep.json. The TDM Reservation Protocol (W3C) lets you declare whether you reserve text and data mining rights for automated crawlers and AI training pipelines across your public domain.";
    const base = scoredV4();
    const report: ReportV4 = {
      ...base,
      categories: Arr.map(base.categories, (category) => ({
        ...category,
        checkpoints: Arr.map(category.checkpoints, (checkpoint, index) =>
          index === 0 ? { ...checkpoint, details: longDetail } : checkpoint,
        ),
      })),
    };
    const model = reportV4Model(report);
    const first = model.categories[0]?.checkpoints[0];
    expect(first?.details).toBe(longDetail);
    expect(first?.details).not.toContain("…");
  });

  it("carries fix steps, fix summary and verify command in actions, ordered by points lost", () => {
    const base = gradeCV4();
    const firstIssue = base.issues[0];
    const secondIssue = base.issues[1];
    expect(firstIssue).toBeDefined();
    expect(secondIssue).toBeDefined();
    if (firstIssue === undefined || secondIssue === undefined) {
      return;
    }
    const report: ReportV4 = {
      ...base,
      issues: [
        {
          ...secondIssue,
          name: "Smaller loss",
          potential_gain: 5,
          score_impact: { score_before: 68, score_after: 70, score_delta: 2, exact_score_delta: 2 },
          recommendation: null,
          fix: {
            summary: "Add one concise fix summary.",
            steps: [
              { order: 2, action: "Second step.", code_example: null, language: null },
              { order: 1, action: "First step.", code_example: null, language: null },
            ],
            skill: { name: "test", anchor: "test" },
          },
          verify: { command: "curl -sf https://example.com/robots.txt", expect: null, rescan: "" },
        },
        {
          ...firstIssue,
          name: "Larger loss",
          potential_gain: 20,
          score_impact: {
            score_before: 68,
            score_after: 80,
            score_delta: 12,
            exact_score_delta: 12,
          },
        },
      ],
    };
    const model = reportV4Model(report);
    expect(Arr.map(model.actions, (action) => action.name)).toEqual([
      "Larger loss",
      "Smaller loss",
    ]);
    const second = model.actions[1];
    expect(second?.fixSummary).toBe("Add one concise fix summary.");
    expect(second?.fixSteps).toEqual(["First step.", "Second step."]);
    expect(second?.verifyCommand).toBe("curl -sf https://example.com/robots.txt");
    expect(second?.potentialGain).toBe(5);
  });

  it("shows a verify command complete or not at all", () => {
    const base = gradeCV4();
    const shown = (command: string): string | undefined =>
      reportV4Model({
        ...base,
        issues: Arr.map(Arr.take(base.issues, 1), (issue) => ({
          ...issue,
          verify: { ...issue.verify, command },
        })),
      }).actions[0]?.verifyCommand;
    const long = `curl -sf https://example.com/a | jq -e '${repeated("x", 400)}'`;
    expect(shown(long)).toBe(long);
    expect(shown(`curl -sf https://example.com/${repeated("x", 1000)}`)).toBe("");
  });

  it("classifies small point losses as minor instead of error-level red", () => {
    expect(lostSeverity(null)).toBe("none");
    expect(lostSeverity(0)).toBe("none");
    expect(lostSeverity(0.04)).toBe("none");
    expect(lostSeverity(0.2)).toBe("minor");
    expect(lostSeverity(1.9)).toBe("minor");
    // Boundary values that round up to -2.0 or -5.0 match the displayed number's band.
    expect(lostSeverity(1.96)).toBe("mid");
    expect(lostSeverity(2.5)).toBe("mid");
    expect(lostSeverity(4.96)).toBe("high");
    expect(lostSeverity(5.0)).toBe("high");
    expect(lostSeverity(18.9)).toBe("high");
  });

  it("keeps issues without recommendation or fix steps and never claims all passed on incomplete scans", () => {
    const base = gradeCV4();
    const template = base.issues[0];
    expect(template).toBeDefined();
    if (template === undefined) {
      return;
    }
    const bareIssue: ReportV4 = {
      ...base,
      issues: [
        {
          ...template,
          name: "Issue without guidance",
          recommendation: null,
          fix: { summary: "", steps: [], skill: { name: "", anchor: "" } },
          verify: { command: null, expect: null, rescan: "" },
        },
      ],
    };
    const barePage = html(bareIssue);
    expect(barePage).toContain("Issue without guidance");
    expect(barePage).not.toContain("All assessed headline checkpoints passed.");

    const incompleteNoIssues = html({ ...incompleteV4(), issues: [] });
    expect(incompleteNoIssues).not.toContain("All assessed headline checkpoints passed.");
  });

  it("ranks scored headline impact ahead of unscored issues with null score_impact", () => {
    const base = gradeCV4();
    const first = base.issues[0];
    const second = base.issues[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first === undefined || second === undefined) {
      return;
    }
    const model = reportV4Model({
      ...base,
      issues: [
        { ...second, name: "Unscored issue", potential_gain: 15, score_impact: null },
        {
          ...first,
          name: "Scored issue",
          potential_gain: 5,
          score_impact: { score_before: 68, score_after: 72, score_delta: 4, exact_score_delta: 4 },
        },
      ],
    });
    expect(Arr.map(model.actions, (action) => action.name)).toEqual([
      "Scored issue",
      "Unscored issue",
    ]);
  });

  it("marks a failed access gate as failed instead of not measured on an incomplete scan", () => {
    const report = incompleteV4();
    const page = html({ ...report, access_gate: { ...report.access_gate, passed: false } });
    expect(page).toContain('cover-access-status" style="color:#C53030"');
    expect(page).not.toContain('cover-access-status" style="color:#625D55"');
  });

  it("escapes angle brackets and control characters in @page CSS string literals", () => {
    const page = reportHtmlV4(scoredV4(), {
      texts: { ...englishTexts, reportTitle: "Report </style><script>\fbreak" },
      fonts: reportFonts,
      generatedAt: "2027-01-11T09:30:00.000Z",
    });
    expect(count(page, "</style>")).toBe(1);
    expect(cssOf(page)).toContain("\\3c /style>");
  });

  it("uses clean full borders and category dots instead of left or top colored accent stripes", () => {
    const scored = html(scoredV4());
    const blocked = html(notMeasurableV4());
    const perfect = html(perfectV4());
    for (const page of [scored, blocked, perfect]) {
      const start = Option.getOrElse(Str.indexOf(".cover-v4")(page), () => -1);
      expect(start).toBeGreaterThan(-1);
      const v4Section = Str.slice(start)(page);
      expect(v4Section).not.toContain("inset 4px 0 0");
      expect(v4Section).not.toContain("border-top-color:");
      expect(v4Section).not.toContain("border-left-color:");
      expect(v4Section).not.toContain("border-bottom-color:");
    }
    expect(count(scored, 'class="cover-cat-dot"')).toBe(4);
    expect(count(scored, 'class="cat-bar-dot"')).toBe(4);
  });

  it("formats lost points with decimal commas and Dutch page counters in nl locale", () => {
    const page = reportHtmlV4(scoredV4(), {
      texts: {
        ...englishTexts,
        locale: "nl",
        v4: { ...englishTexts.v4, pageWord: "Pagina", ofWord: "van" },
      },
      fonts: reportFonts,
      generatedAt: "2027-01-11T09:30:00.000Z",
    });
    expect(page).toMatch(/class="cat-bar-lost" style="color:#A16207">-3,8<\/div>/);
    expect(cssOf(page)).toContain('Pagina " counter(page) " van " counter(pages)');
  });

  it("shows a not-measurable scan with the reason, the access facts and the remedy, and no score", () => {
    const page = html(notMeasurableV4());
    expect(page).toContain(
      '<div class="gauge-score unavailable" style="color:#C53030">Not measurable</div>',
    );
    // The blocker and the remedy come from the report, in its locale.
    expect(page).toContain("The homepage answered the scanner with a bot challenge.");
    expect(page).toContain("Let verified agents fetch your public pages");
    expect(page).toContain(">Bot challenge</span>");
    expect(page).toContain("Let agents in, then rescan");
    expect(page).not.toContain("Scan the site again after the change to get a score.");
    expect(page).toContain("Not scored: the scanner could not read the site.");
    expect(page).not.toContain('class="grade-badge"');
    expect(page).not.toContain('class="grade-scale"');
    expect(page).not.toContain("stroke-dashoffset");
    expect(page).not.toContain('class="cover-cats"');
    expect(page).not.toContain('class="composition"');
    for (const title of ["What to fix first", "Detailed results", "Beyond the score"]) {
      expect(page).not.toContain(`<h2 class="section-title">${title}</h2>`);
    }
    // The issues of a not-measurable scan describe the challenge page, not the site:
    // contract 4.0 has none, and the model drops any that an older snapshot has.
    const report = notMeasurableV4();
    expect(report.issues).toEqual([]);
    const withIssue = { ...report, issues: scoredV4().issues };
    expect(withIssue.issues.length).toBeGreaterThan(0);
    expect(reportV4Model(withIssue).actions).toEqual([]);
    expect(page).not.toContain('class="rec-list"');
  });

  it("shows an incomplete scan without a score, a grade or score gains", () => {
    const page = html(incompleteV4());
    expect(page).toContain(">Score unavailable</div>");
    expect(page).toContain("Part of the evidence was not measured");
    expect(page).toContain("Not scored: too much of the evidence was not measured.");
    expect(page).not.toContain('class="grade-badge"');
    expect(page).not.toContain('class="grade-scale"');
    expect(page).not.toContain("overall pts");
    expect(page).toContain("status-not_measured");
  });

  // Review finding: the cover showed "Accessible" for a gate that was not measured.
  it("shows the access fact only for a gate that passed", () => {
    const report = incompleteV4();
    const page = html({ ...report, access_gate: { ...report.access_gate, passed: null } });
    expect(page).not.toContain("Accessible");
    expect(html(scoredV4())).toContain("Accessible");
  });

  // Review finding: a details text with an unfilled template printed "%{blocked_count}".
  it("prints no unfilled template placeholder of a details text", () => {
    const report = scoredV4();
    const panels = Arr.map(report.panels, (panel) => ({
      ...panel,
      checkpoints: Arr.map(panel.checkpoints, (checkpoint) => ({
        ...checkpoint,
        details: "%{blocked_count} of %{total} training crawlers blocked: %{blocked_names}",
      })),
    }));
    expect(html({ ...report, panels })).not.toContain("%{");
  });

  // Review finding: "Not measured" ran into the checkpoint name in a 72 px column.
  it("gives the status column room for the longest status word and balances details width", () => {
    const css = cssOf(html(incompleteV4()));
    expect(css).toMatch(/\.checkpoint-table \.col-status \{ width: 108px;/);
    expect(css).toMatch(/\.checkpoint-table \.col-name \{ width: 27%;/);
  });

  it("counts the assessed checkpoints of an incomplete scan", () => {
    const model = reportV4Model(incompleteV4());
    expect(model.assessed).toBeGreaterThan(0);
    expect(model.notMeasured).toBe(2);
  });

  it("names the methodology one time on the cover", () => {
    const cover = Str.split('<section class="section">')(html(scoredV4()))[0] ?? "";
    expect(count(cover, "Methodology 2027-01")).toBe(1);
  });

  it("colors scores with the 2027-01 bands: green from 75, orange from 60", () => {
    const bands = scoredV4().grade_bands;
    expect([toneOf(75, bands), toneOf(74, bands), toneOf(60, bands), toneOf(59, bands)]).toEqual([
      "high",
      "mid",
      "mid",
      "low",
    ]);
  });

  it("is deterministic", () => {
    expect(html(scoredV4())).toBe(html(scoredV4()));
  });

  it.each(cases)("keeps the policy and loads no resource in the %s report", (_name, report) => {
    const page = html(report());
    expect(page).toContain(`<meta http-equiv="Content-Security-Policy" content="${PRINT_CSP}">`);
    expect(markupShape(page).references).toEqual([]);
    const urls = Arr.fromIterable(Str.matchAll(/url\(\s*"?([^")]*)/g)(cssOf(page)));
    expect(Arr.every(urls, (url) => Str.startsWith("data:font/woff2;base64,")(url[1] ?? ""))).toBe(
      true,
    );
  });

  describe.each(cases)("with hostile text in the %s report", (_name, report) => {
    const page = html(hostileV4(report()));
    const shape = markupShape(page);

    it("writes only the tags and attributes of the template", () => {
      expect(outside(shape.tags, ALLOWED_TAGS)).toEqual([]);
      expect(outside(shape.attributes, ALLOWED_ATTRIBUTES)).toEqual([]);
      expect(strayAngles(page)).toBe(0);
    });

    it("writes no link, no script and no remote reference", () => {
      expect(shape.references).toEqual([]);
      expect(page).not.toMatch(/<script/i);
      expect(cssOf(page)).not.toMatch(/@import|evil\.example/);
    });

    it("escapes the values as text and removes hidden characters", () => {
      expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(hasHiddenCharacters(page)).toBe(false);
    });
  });
});

/** The not-measurable content of report 4.0: the blocker, the remedy and the robots.txt groups. */
describe("the PDF of a failed access gate", () => {
  const reportOf = (scan: StoredScan) =>
    Result.getOrThrow(
      buildV4(builder, { texts: catalogTexts, catalog }, scan, "example.com", { locale: "en" }),
    );

  it("shows the blocker, the remedy and the robots.txt groups as lines", () => {
    const page = html(reportOf(notMeasurableScan()));
    expect(page).toContain("The homepage answered the scanner with a bot challenge.");
    expect(page).toContain("Let verified agents fetch your public pages");
    expect(page).toContain('<h3 class="robots-title">Robots.txt policy</h3>');
    expect(page).toContain(
      "# ChatGPT-User, Claude-User\nUser-agent: *\nDisallow: /checkout/\nAllow: /",
    );
    expect(page).not.toContain("<tbody></tbody>");
  });

  it("shows the remedy of the report once, without a second rescan line", () => {
    const page = html(reportOf(notMeasurableScan()));
    expect(page).toContain("Let verified agents fetch your public pages");
    expect(page).not.toContain(englishTexts.v4.rescanNote);
  });

  it("gives an older report without a remedy the general remedy and the rescan line", () => {
    const report = reportOf(notMeasurableScan());
    const page = html({
      ...report,
      access_gate: { ...report.access_gate, blocker: null, remedy: null },
    });
    expect(page).toContain(
      "The homepage answered our scanner with a bot challenge, so we could not read the site.",
    );
    expect(page).toContain(englishTexts.v4.rescanNote);
  });

  it("calls no category not applicable", () => {
    const scan = { ...notMeasurableScan(), surface_classification: { surfaces: ["website"] } };
    const page = html(reportOf(scan));
    expect(page).not.toContain(englishTexts.profileNotApplicable);
    expect(page).toContain("Not scored: the scanner could not read the site.");
  });

  it("escapes a hostile path of robots.txt", () => {
    const scan = notMeasurableReportScan({
      "1.8": { status: "fail", reason: "bot_access_challenge" },
      "1.2": {
        status: "fail",
        observed: {
          policy_groups: [
            {
              user_agent: "*",
              agents: ["ChatGPT-User"],
              rules: ["disallow /<script>alert(1)</script>"],
              rule_count: 1,
            },
          ],
        },
      },
    });
    const page = html(reportOf(scan));
    expect(page).not.toContain("<script>");
    expect(page).toContain("Disallow: /&lt;script&gt;");
  });

  it("has no robots.txt section when the gate passed", () => {
    expect(html(reportOf(notMeasurableReportScan()))).not.toContain("Robots.txt policy");
  });
});
