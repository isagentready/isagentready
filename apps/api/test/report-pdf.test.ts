/**
 * The PDF report of a report older than contract 4.0 on each site. The PDF
 * shows the same headline as the scan page of that site.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { StoredScan } from "@isagentready/report/stored-scan";
import { siteHeadline } from "@isagentready/scan-page/build";
import { apiScan, currentScan, olderScan } from "../../../packages/scan-page/test/fixtures.ts";
import { projectionBuilder } from "../src/reports/builder.ts";
import { reportDocumentHtml } from "../src/rendering/reportPipeline.ts";

const loadedOf = (scan: StoredScan, locale: "en" | "nl" = "en") => ({
  scan,
  report: Result.getOrThrow(projectionBuilder.buildV3(scan, "example.com", { locale })),
});

const htmlOf = (
  scan: StoredScan,
  site: "isagentready" | "webmcpaudit",
  locale: "en" | "nl" = "en",
): string =>
  reportDocumentHtml(loadedOf(scan, locale), {
    locale,
    generatedAt: "2026-12-09T09:00:00.000Z",
    site,
  });

/** The large score of the gauge, or `null` when the gauge shows no score. */
const gaugeScoreOf = (html: string): string | null =>
  /<div class="gauge-score" [^>]*>(\d+)<\/div>/.exec(html)?.[1] ?? null;

const gaugeLabelOf = (html: string): string | null =>
  /<div class="gauge-label">([^<]*)<\/div>/.exec(html)?.[1] ?? null;

const summaryOf = (html: string): string =>
  /<p class="cover-summary">(.*?)<\/p>/su.exec(html)?.[1] ?? "";

const gradeOf = (html: string): string | null =>
  /<div class="grade-badge" [^>]*>([^<]*)<\/div>/.exec(html)?.[1] ?? null;

describe("PDF report of a report older than contract 4.0", () => {
  it("shows the site score on IsAgentReady", () => {
    const html = htmlOf(olderScan(), "isagentready");
    expect(gaugeScoreOf(html)).toBe("70");
    expect(gradeOf(html)).toBe("Grade B");
    expect(gaugeLabelOf(html)).toBe("Measured stable-core coverage, out of 100");
  });

  it("shows no score on WebMCP Audit when the page shows no Agent interfaces score", () => {
    const { scan, report } = loadedOf(olderScan());
    expect(siteHeadline("webmcpaudit", scan, report).score).toBeNull();
    const html = htmlOf(olderScan(), "webmcpaudit");
    expect(gaugeScoreOf(html)).toBeNull();
    expect(gradeOf(html)).toBeNull();
    expect(html).not.toContain("Measured stable-core coverage is 70/100");
  });

  it.each(["en", "nl"] as const)(
    "names the category without a score on WebMCP Audit and makes no claim about the evidence (%s)",
    (locale) => {
      // A website-only scan with complete stable-core evidence: Agent interfaces does not apply.
      const { scan, report } = loadedOf(currentScan(), locale);
      expect(siteHeadline("webmcpaudit", scan, report).score).toBeNull();
      const label = Option.getOrNull(
        Option.flatMapNullishOr(
          Arr.findFirst(report.categories, (category) => category.id === "agent_protocols"),
          (category) => category.label,
        ),
      );
      const html = htmlOf(currentScan(), "webmcpaudit", locale);
      expect(gaugeScoreOf(html)).toBeNull();
      expect(gaugeLabelOf(html)).toBe(label);
      expect(summaryOf(html)).toContain(
        locale === "en"
          ? `The ${label} score is not available for this scan.`
          : `De score voor ${label} is niet beschikbaar voor deze scan.`,
      );
      expect(summaryOf(html)).not.toMatch(/stable-core|incompleet|incomplete/u);
    },
  );

  it("shows the Agent interfaces score of the scan page on WebMCP Audit, not the site score", () => {
    const { scan, report } = loadedOf(apiScan());
    const headline = siteHeadline("webmcpaudit", scan, report);
    expect(headline.score).not.toBeNull();
    expect(headline.score).not.toBe(report.overall_score);
    const html = htmlOf(apiScan(), "webmcpaudit");
    expect(gaugeScoreOf(html)).toBe(String(headline.score));
    expect(gradeOf(html)).toBe(`Grade ${headline.grade}`);
    // The score measures one category, so the gauge and the summary name it.
    const label = Option.getOrNull(
      Option.flatMapNullishOr(
        Arr.findFirst(report.categories, (category) => category.id === "agent_protocols"),
        (category) => category.label,
      ),
    );
    expect(label).not.toBeNull();
    expect(gaugeLabelOf(html)).toBe(label);
    expect(html).toContain(`The ${label} score is ${headline.score}/100, grade ${headline.grade}.`);
  });

  it("keeps the site score on IsAgentReady for the same API scan", () => {
    const { report } = loadedOf(apiScan());
    const html = htmlOf(apiScan(), "isagentready");
    expect(gaugeScoreOf(html)).toBe(String(report.overall_score));
  });
});
