/**
 * The text of the PDF report and the OG image in one locale. The Worker builds
 * it from the `rendering` domain of `packages/i18n`, so this package needs no
 * message catalog. Each function takes plain values: the template escapes
 * the result as a whole.
 */
import type { CategoryId } from "./palette.ts";
import type { CheckpointStatus, ProfileId } from "./report-model.ts";
import type { AccessReason, StepId } from "./report-v4-model.ts";

/** The texts of a report 4.0 (methodology `2027-01`) that report v3 does not have. */
export interface RenderTextsV4 {
  readonly headlineScore: string;
  readonly grade: string;
  readonly gradeScale: string;
  readonly bandFrom: (grade: string, min: number) => string;
  readonly summary: (domain: string) => string;
  /** The introduction of a report that leads with one category, as on WebMCP Audit. */
  readonly summaryCategory: (domain: string, category: string) => string;
  readonly summaryScore: (score: number, grade: string) => string;
  /** The summary of a category headline, as on WebMCP Audit. */
  readonly summaryCategoryScore: (category: string, score: number, grade: string) => string;
  readonly summaryNotMeasurable: string;
  readonly summaryIncomplete: string;
  readonly checkpointsAssessed: (count: number) => string;
  readonly notMeasuredCount: (count: number) => string;
  readonly homepageAccess: string;
  readonly accessReason: Readonly<Record<AccessReason, string>>;
  readonly accessShort: Readonly<Record<AccessReason | "passed", string>>;
  readonly remedyTitle: string;
  readonly rescanNote: string;
  readonly notScored: string;
  readonly notScoredAccess: string;
  readonly notScoredUnmeasured: string;
  readonly notApplicableInterfaces: string;
  readonly notApplicableInteraction: string;
  readonly scoreBreakdownNote: string;
  /** The note of the breakdown when the headline is one category. */
  readonly categoryBreakdownNote: (category: string) => string;
  /** The note of the breakdown when the headline is one category without a score. */
  readonly categoryBreakdownNeutralNote: string;
  readonly detailedResultsNote: string;
  readonly overallPoints: (points: number) => string;
  readonly beyondScore: string;
  readonly beyondScoreNote: string;
  readonly adoption: (percentage: number) => string;
  readonly readinessProfiles: string;
  readonly aiCrawlerDirectives: string;
  readonly robotsStatus: Readonly<Record<"pass" | "partial" | "fail", string>>;
  readonly weight: (weight: number) => string;
  readonly stepLabel: Readonly<Record<"get_in" | StepId, string>>;
  readonly scoreBuilt: string;
  readonly points: (points: number) => string;
  readonly pointsLost: string;
  readonly whatToFixFirst: string;
  readonly whatToFixFirstNote: string;
  /** The note of the action plan when the headline is a category: the order uses the site score. */
  readonly whatToFixFirstSiteNote: string;
  /** The note of the action plan when no issue has a score impact: the checkpoint points decide the order. */
  readonly whatToFixFirstCheckpointNote: string;
  readonly howToFix: string;
  readonly verify: string;
  readonly allHeadlinePassed: string;
  readonly pageWord: string;
  readonly ofWord: string;
  readonly weightsRescaleNote: (weight: number) => string;
  readonly checkpointPoints: (points: number) => string;
}

/** The texts that only the OG image has. */
export interface OgCardTexts {
  readonly yes: string;
  readonly no: string;
  readonly unknown: string;
  readonly noGrade: string;
  readonly scanUnfinished: string;
  /** The note on the card of a report older than contract 4.0. */
  readonly olderReport: (date: string) => string;
  readonly earlierMethod: string;
}

export type RenderLocale = "en" | "nl";

export interface RenderTexts {
  readonly locale: RenderLocale;
  readonly reportTitle: string;
  readonly documentTitle: (domain: string) => string;
  readonly scannedOn: (date: string) => string;
  readonly generatedOn: (date: string) => string;
  readonly profilesIntro: string;
  readonly profileLabel: Readonly<Record<ProfileId, string>>;
  readonly profileLegacy: string;
  readonly profileNotApplicable: string;
  readonly profileIncomplete: string;
  readonly profileUnknown: string;
  readonly scoreOutOf100: (score: number) => string;
  readonly notMeasurable: string;
  /** The heading of the robots.txt policy next to a failed access gate. */
  readonly robotsPolicy: string;
  readonly notMeasured: string;
  readonly scoreUnavailable: string;
  readonly coverage: string;
  readonly coverageOutOf100: string;
  readonly grade: (grade: string) => string;
  readonly summary: (domain: string) => string;
  readonly summaryScore: (score: number, grade: string) => string;
  readonly summaryUnavailable: string;
  /** The summary of a category headline without a score, as on WebMCP Audit. */
  readonly summaryCategoryUnavailable: (category: string) => string;
  readonly methodology: (version: string) => string;
  readonly generatedBy: string;
  readonly categoryBreakdown: string;
  readonly categoryBreakdownNote: string;
  readonly detailedResults: string;
  readonly detailedResultsNote: string;
  readonly weight: (weight: number) => string;
  readonly coreScore: (score: number, max: number) => string;
  readonly coreScoreUnavailable: string;
  readonly columnStatus: string;
  readonly columnCheckpoint: string;
  readonly columnScore: string;
  readonly columnDetails: string;
  readonly status: Readonly<Record<CheckpointStatus, string>>;
  readonly evidence: (tier: string) => string;
  readonly role: (role: string) => string;
  readonly profiles: (profiles: string) => string;
  readonly topRecommendations: string;
  readonly topRecommendationsNote: string;
  readonly points: (points: number) => string;
  readonly radarTitle: string;
  readonly outOf100: string;
  readonly categoryShort: Readonly<Record<CategoryId, string>>;
  readonly notAvailable: string;
  readonly ogAlt: (domain: string, score: number, grade: string) => string;
  readonly ogAltUnavailable: (domain: string) => string;
  readonly ogCard: OgCardTexts;
  readonly v4: RenderTextsV4;
}

/** The date of an ISO 8601 time in the locale, in UTC. A missing or invalid time gives the empty string. */
export const formatDate = (iso: string | null, locale: RenderLocale): string => {
  const millis = iso === null ? Number.NaN : Date.parse(iso);
  return Number.isNaN(millis)
    ? ""
    : new Intl.DateTimeFormat(locale === "nl" ? "nl-NL" : "en-US", {
        dateStyle: "long",
        timeZone: "UTC",
      }).format(millis);
};
