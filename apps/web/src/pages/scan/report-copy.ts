import { m } from "@isagentready/i18n";
import type { ScanPage } from "@isagentready/scan-page/model";
import {
  headlineCategoryStyles,
  type HeadlineCategory,
  type HeadlineCategoryStyle,
  type ScoreBand,
} from "@isagentready/ui/helpers";
import type { ScanPageSite } from "./paths.ts";

export const reportGradeBand = (grade: string | undefined | null): ScoreBand | undefined => {
  switch (grade) {
    case "A":
    case "B":
      return "green";
    case "C":
      return "orange";
    case "D":
    case "F":
      return "red";
    default:
      return undefined;
  }
};

export type PageReport = Extract<NonNullable<ScanPage["result"]>, { contract_version: "4.0" }>;
/** A category of a site report or of a page report. A page report has no letter. */
export type PageCategory = Omit<
  PageReport["categories"][number],
  "grade" | "points_lost" | "score" | "max_score"
>;
export type PageCheckpoint = PageCategory["checkpoints"][number];
/** An issue of a site report or of a page report. A page report has no `potential_gain`, and no page shows it. */
export type PageIssue = Omit<PageReport["issues"][number], "potential_gain">;
/** The results that a site report and a page report share. */
export type ReportResults = Pick<PageReport, "outcome" | "journey"> & {
  readonly issues: ReadonlyArray<PageIssue>;
  readonly categories: ReadonlyArray<PageCategory>;
};
export type JourneyStepId = PageReport["journey"][number]["step"];

export const scanHeadline = (
  result: ScanPage["result"],
  site: ScanPageSite,
): { score: number | null; grade: string | null } => {
  if (result === null) return { score: null, grade: null };
  // On WebMCP Audit, `overall_score` of a v3 result is the Agent interfaces score of the page.
  if ("headline" in result) {
    return site === "webmcpaudit"
      ? { score: result.overall_score, grade: result.letter_grade }
      : result.headline;
  }
  if (site === "webmcpaudit") {
    const category = result.categories.find((item) => item.id === "agent_interfaces");
    return { score: category?.percentage ?? null, grade: category?.grade ?? null };
  }
  return { score: result.overall_score, grade: result.letter_grade };
};

const outcomeLabels = {
  scored: m.methodology_scored_a2774751,
  incomplete: m.web_incomplete_scan_dc63e558,
  not_measurable: m.rendering_not_measurable_bd6f7669,
};

/** The outcome label of a scan without a headline. */
export const outcomeLabel = (status: PageReport["outcome"]["status"]): string =>
  outcomeLabels[status]();

export const reportOutcome = (report: PageReport, site: ScanPageSite): string => {
  if (site === "webmcpaudit") {
    const category = report.categories.find((item) => item.id === "agent_interfaces");
    if (category === undefined) return m.default_unavailable_71d96937();
    const figures =
      category.state === "scored" && category.percentage !== null && category.grade !== null
        ? `${category.percentage}/100 · ${category.grade}`
        : category.state === "not_applicable"
          ? m.default_not_applicable_71bf4fd9()
          : m.default_unavailable_71d96937();
    return `${category.label} · ${figures}`;
  }
  return report.outcome.status === "scored" &&
    report.overall_score !== null &&
    report.letter_grade !== null
    ? `${report.overall_score}/100 · ${report.letter_grade}`
    : outcomeLabels[report.outcome.status]();
};

const reasons = {
  access_challenge: m.web_the_homepage_requires_a_verification_step_4bb0b64c,
  access_blocked: m.web_the_homepage_blocks_access_92128c68,
  access_error: m.web_the_scanner_could_not_read_the_48daede9,
  checker_failed: m.web_a_check_could_not_finish_c008f9d5,
  contract_violation: m.web_the_scan_evidence_is_inconsistent_6f778fc3,
  not_measured: m.web_the_scanner_could_not_measure_enough_ef4ff5a7,
  no_applicable_evidence: m.web_no_applicable_evidence_is_available_131456d1,
};

export const reasonText = (reason: PageReport["outcome"]["reason"]): string | null =>
  reason === null ? null : reasons[reason]();

/** The short state of a failed access gate in the journey strip. */
export const gateFailure = (reason: PageReport["outcome"]["reason"]): string => {
  switch (reason) {
    case "access_challenge":
      return m.web_bot_challenge_8cd26989();
    case "access_blocked":
      return m.web_access_refused_682b6c81();
    default:
      return m.web_not_readable_3281d508();
  }
};

export const statusLabel = {
  pass: m.default_passed_6928f697,
  partial: m.default_partial_6fc229a0,
  fail: m.web_failed_312c054e,
  skip: m.default_skipped_39ee0b09,
  not_measured: m.rendering_not_measured_0f06cd50,
} satisfies Record<PageCheckpoint["status"], () => string>;

/** The slug of the design system for each headline category id of the report. */
const categorySlugs = {
  access_discovery: "access-discovery",
  readable_content: "readable-content",
  interaction: "interaction",
  agent_interfaces: "agent-interfaces",
} satisfies Record<PageCategory["id"], HeadlineCategory>;

/**
 * The color tone and the icon of a headline category. The design system table
 * (`headlineCategoryStyles`) holds them, so the report, the rankings and the
 * compare page show the same icon for each category.
 */
export const categoryDesign = (id: PageCategory["id"]): HeadlineCategoryStyle =>
  headlineCategoryStyles[categorySlugs[id]];

/** The label and icon of each step of the agent journey. */
export const stepDesign = {
  find: { label: m.default_find_c62a34f0, icon: "ph-magnifying-glass-bold" },
  read: { label: m.default_read_66329e47, icon: "ph-book-open-text-bold" },
  act: { label: m.default_act_d7ff2701, icon: "ph-cursor-click-bold" },
} satisfies Record<JourneyStepId, { label: () => string; icon: string }>;

/** The second line of a category in the score composition. */
export const categoryNote = (category: PageCategory): string => {
  switch (category.state) {
    case "scored":
      return m.web_counts_for_points_of_the_score_ca88b8bf({
        points: category.share === null ? category.weight : Math.round(category.share),
      });
    case "not_applicable":
      return category.id === "agent_interfaces"
        ? m.web_not_applicable_no_api_or_mcp_f509a453()
        : m.default_not_applicable_71bf4fd9();
    case "unavailable":
      return reasonText(category.unavailable_reason) ?? m.default_unavailable_71d96937();
    default: {
      const exhaustive: never = category.state;
      return exhaustive;
    }
  }
};

/**
 * Lost points as text in the locale with units, for example "-4.5 pts", "-50 pts"
 * or "0 pts". The text shows a decimal only when it is not zero.
 */
export const lostPoints = (points: number, locale: string): string =>
  points < 0.05
    ? m.web_0_pts_fdc09fa4()
    : m.web_points_pts_615bbc95({
        points: points.toLocaleString(locale, { maximumFractionDigits: 1 }),
      });

/**
 * The gain of an issue as the page shows it: the change of the headline
 * score, for example "+17 pts". `null` when the fix does not change the
 * rounded headline score or the report has no score impact.
 */
export const shownGain = (issue: PageIssue): string | null =>
  issue.score_impact === null || issue.score_impact.score_delta <= 0
    ? null
    : m.web_points_pts_97190b83({ points: issue.score_impact.score_delta });
