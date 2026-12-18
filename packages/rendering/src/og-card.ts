/**
 * The OG image of a report older than contract 4.0: the Grade Panel layout of
 * `og-panel.ts` with the date of the report and a note on its method. The
 * card has no categories: five labels are too small to read in a feed.
 *
 * The only text of a scanned site is the domain. It passes `plainText`.
 */
import type { ReportV3 } from "@isagentready/report/schema";
import { panelCardSvg } from "./og-panel.ts";
import { scoreTone } from "./palette.ts";
import { plainText } from "./text.ts";
import { formatDate, type RenderTexts } from "./texts.ts";

export interface OgModel {
  readonly domain: string;
  /** The score from 0 to 100 and its grade, or `null` without a score. */
  readonly result: { readonly score: number; readonly grade: string } | null;
  /** The ISO 8601 time of the scan. `null` when the report has none. */
  readonly scannedAt: string | null;
  /** The name of the category that the headline measures, or `null` for the site score. */
  readonly headlineCategory: string | null;
}

/**
 * The headline of a card: a score from 0 to 100 and its grade, or no score.
 * `category` names the category that the score measures; without it the
 * score is the site score.
 */
export interface OgHeadline {
  readonly score: number | null;
  readonly grade: string | null;
  readonly category?: string;
}

/**
 * The OG model of a public v3 report. `headline` replaces the overall score
 * and grade of the report: the card of WebMCP Audit shows the headline of
 * its scan page.
 */
export const ogModel = (
  report: ReportV3,
  headline: OgHeadline = { score: report.overall_score, grade: report.letter_grade },
): OgModel => ({
  domain: plainText(report.domain, 253),
  result:
    headline.score === null || headline.grade === null
      ? null
      : { score: Math.round(headline.score), grade: plainText(headline.grade, 2) },
  scannedAt: report.scanned_at,
  headlineCategory: headline.category === undefined ? null : plainText(headline.category, 80),
});

/** The SVG of the OG image of one scan. */
export const ogCardSvg = (model: OgModel, texts: RenderTexts): string => {
  const { headlineCategory: category, result } = model;
  const date = formatDate(model.scannedAt, texts.locale);
  const olderReport = date === "" ? [] : [texts.ogCard.olderReport(date)];
  const card = {
    brand: category === null ? "IsAgentReady.com" : "WebMCP Audit",
    domain: model.domain,
  };
  return result === null
    ? panelCardSvg({
        ...card,
        detail: { _tag: "Sentences", sentences: olderReport },
        tone: "none",
        grade: texts.ogCard.noGrade,
        result: { _tag: "Words", text: texts.scoreUnavailable },
        caption: category === null ? [] : [category],
      })
    : panelCardSvg({
        ...card,
        detail: { _tag: "Sentences", sentences: [...olderReport, texts.ogCard.earlierMethod] },
        tone: scoreTone(result.score),
        grade: texts.grade(result.grade),
        result: { _tag: "Score", score: result.score },
        caption: category === null ? [texts.outOf100] : [`${category},`, texts.outOf100],
      });
};
