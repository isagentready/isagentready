/**
 * The input of the PDF report. Port of `ReportGenerator.report_input/2`: the
 * canonical category order and the top recommendations of the core score.
 * Every text of a scanned site passes `plainText`
 * here, with a bound per field, so the templates hold no raw site value.
 */
import type { ReportV3 } from "@isagentready/report/schema";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import type { StoredScan } from "@isagentready/report/stored-scan";
import { CATEGORY_ORDER, type CategoryId, isCategoryId } from "./palette.ts";
import { plainText } from "./text.ts";

/** The bounds of untrusted text, in code points. */
export const TEXT_BOUNDS = {
  domain: 253,
  categoryLabel: 80,
  checkpointName: 160,
  /** `ReportHTML.truncate_details/1` cuts at 120 characters. */
  details: 120,
  recommendation: 600,
  meta: 40,
  methodology: 40,
} as const;

export type CheckpointStatus = "pass" | "partial" | "fail" | "skip";

export const PROFILE_ORDER = [
  "ai_search_visibility",
  "browser_agent_usability",
  "api_tool_readiness",
  "agentic_commerce",
] as const;

export type ProfileId = (typeof PROFILE_ORDER)[number];

/** The state of one purpose profile, as the cover shows it. */
export type ProfileState =
  | { readonly _tag: "Score"; readonly score: number }
  | { readonly _tag: "Legacy" }
  | { readonly _tag: "NotApplicable" }
  | { readonly _tag: "Incomplete" }
  | { readonly _tag: "Unknown" };

export interface CheckpointRow {
  readonly name: string;
  readonly status: CheckpointStatus;
  readonly score: number;
  readonly maxScore: number;
  readonly details: string;
  readonly evidenceTier: string;
  readonly scoreRole: string;
  readonly profiles: ReadonlyArray<ProfileId>;
}

export interface CategoryBlock {
  readonly id: CategoryId | null;
  readonly label: string;
  readonly weight: number;
  readonly percentage: number | null;
  readonly score: number | null;
  readonly maxScore: number;
  readonly grade: string | null;
  readonly checkpoints: ReadonlyArray<CheckpointRow>;
}

export interface Recommendation {
  readonly name: string;
  readonly categoryLabel: string;
  readonly potentialGain: number;
  readonly text: string;
}

export interface ReportModel {
  readonly domain: string;
  /** The score and the grade, or `null` when either is missing (`headline_pair/2`). */
  readonly headline: { readonly score: number; readonly grade: string } | null;
  /**
   * The category that the headline measures, or `null` when the headline is
   * the score of the site. WebMCP Audit leads with Agent interfaces.
   */
  readonly headlineCategory: string | null;
  readonly methodologyVersion: string;
  /** ISO 8601 time of the scan, or `null` when the report has none. */
  readonly scannedAt: string | null;
  readonly profiles: ReadonlyArray<{ readonly id: ProfileId; readonly state: ProfileState }>;
  readonly categories: ReadonlyArray<CategoryBlock>;
  readonly recommendations: ReadonlyArray<Recommendation>;
}

const RECOMMENDATION_LIMIT = 10;

const statusOf = (status: string): CheckpointStatus =>
  status === "pass" || status === "partial" || status === "fail" ? status : "skip";

const integer = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;

const nonNegative = (value: number | null | undefined): number => Math.max(integer(value) ?? 0, 0);

/** A label of a fixed vocabulary (`standard`, `core`): readable, never from free text. */
const vocabularyLabel = (value: string | null | undefined, fallback: string): string => {
  const text = Str.replaceAll("_", " ")(plainText(value, TEXT_BOUNDS.meta));
  return text === "" ? fallback : Str.capitalize(Str.toLowerCase(text));
};

const isProfileId = (value: string): value is ProfileId =>
  Arr.some(PROFILE_ORDER, (profile) => profile === value);

/** The cover line of one profile. Port of the `cond` in `report.html.heex`. */
const profileState = (result: ReportV3["profiles"][string] | undefined): ProfileState => {
  if (result === undefined) {
    return { _tag: "Legacy" };
  }
  if (result.applicable === false) {
    return { _tag: "NotApplicable" };
  }
  if (result.completeness === "legacy_unknown") {
    return { _tag: "Legacy" };
  }
  if (result.completeness === "incomplete") {
    return { _tag: "Incomplete" };
  }
  const score = integer(result.score);
  return score === null ? { _tag: "Unknown" } : { _tag: "Score", score };
};

const categoryRank = (id: string): number =>
  Option.getOrElse(
    Arr.findFirstIndex(CATEGORY_ORDER, (known) => known === id),
    () => CATEGORY_ORDER.length,
  );

const byCategoryRank = Order.mapInput(Order.Number, (category: { readonly id: string }) =>
  categoryRank(category.id),
);

/** The profiles of each source checkpoint, by checkpoint id. */
const profilesById = (scan: StoredScan): ReadonlyMap<string, ReadonlyArray<ProfileId>> =>
  new Map(
    Arr.flatMap(scan.categories, (category) =>
      Arr.map(
        category.checkpoints,
        (checkpoint) =>
          [
            checkpoint.checkpoint_id,
            Arr.filter(checkpoint.profile_applicability ?? [], isProfileId),
          ] as const,
      ),
    ),
  );

const isCoreRole = (role: string | null | undefined): boolean =>
  role === null || role === undefined || role === "core";

/** Higher gain first. `Arr.sort` is stable, so equal gains keep the order of the report. */
const byGainDesc = Order.flip(
  Order.mapInput(
    Order.Number,
    (issue: { readonly potential_gain: number }) => issue.potential_gain,
  ),
);

const checkpointRow = (
  checkpoint: ReportV3["categories"][number]["checkpoints"][number],
  profiles: ReadonlyMap<string, ReadonlyArray<ProfileId>>,
): CheckpointRow => ({
  name: plainText(checkpoint.name, TEXT_BOUNDS.checkpointName),
  status: statusOf(checkpoint.status),
  score: nonNegative(checkpoint.score),
  maxScore: nonNegative(checkpoint.max_score),
  details: plainText(checkpoint.details, TEXT_BOUNDS.details),
  evidenceTier: vocabularyLabel(checkpoint.evidence_tier, "Legacy"),
  scoreRole: vocabularyLabel(checkpoint.score_role, "Core"),
  profiles: profiles.get(checkpoint.id) ?? [],
});

/** The headline of a site that leads with one category, as the scan page of that site shows it. */
export interface CategoryHeadline {
  readonly score: number | null;
  readonly grade: string | null;
  readonly category: string;
}

/**
 * Builds the model of the PDF report from the public v3 report of a scan
 * and its stored source (for the profiles of each checkpoint). Without a
 * category headline, the headline is the score of the site.
 */
export const reportModel = (
  report: ReportV3,
  source: StoredScan,
  categoryHeadline: CategoryHeadline | null = null,
): ReportModel => {
  const profiles = profilesById(source);
  const categories = Arr.map(
    Arr.sort(report.categories, byCategoryRank),
    (category): CategoryBlock => ({
      id: isCategoryId(category.id) ? category.id : null,
      label: plainText(category.label ?? category.id, TEXT_BOUNDS.categoryLabel),
      weight: nonNegative(category.weight),
      percentage: integer(category.percentage),
      score: integer(category.score),
      maxScore: nonNegative(category.max_score),
      grade: category.grade === null ? null : plainText(category.grade, 2),
      checkpoints: Arr.map(category.checkpoints, (checkpoint) =>
        checkpointRow(checkpoint, profiles),
      ),
    }),
  );
  const labels = new Map(Arr.map(categories, (category) => [category.id, category.label] as const));
  const issues = Arr.filter(
    report.issues,
    (issue) => issue.recommendation !== null && isCoreRole(issue.score_role),
  );
  const recommendations = Arr.map(
    Arr.take(Arr.sort(issues, byGainDesc), RECOMMENDATION_LIMIT),
    (issue): Recommendation => ({
      name: plainText(issue.name, TEXT_BOUNDS.checkpointName),
      categoryLabel:
        labels.get(isCategoryId(issue.category) ? issue.category : null) ??
        plainText(issue.category, TEXT_BOUNDS.categoryLabel),
      potentialGain: nonNegative(issue.potential_gain),
      text: plainText(issue.recommendation, TEXT_BOUNDS.recommendation),
    }),
  );
  const headline = categoryHeadline ?? {
    score: report.overall_score,
    grade: report.letter_grade,
    category: null,
  };
  const score = integer(headline.score);
  return {
    domain: plainText(report.domain, TEXT_BOUNDS.domain),
    headline:
      score !== null && headline.grade !== null
        ? { score, grade: plainText(headline.grade, 2) }
        : null,
    headlineCategory:
      headline.category === null ? null : plainText(headline.category, TEXT_BOUNDS.categoryLabel),
    methodologyVersion: plainText(report.methodology_version, TEXT_BOUNDS.methodology),
    scannedAt: report.scanned_at,
    profiles: Arr.map(PROFILE_ORDER, (id) => ({ id, state: profileState(report.profiles[id]) })),
    categories,
    recommendations,
  };
};
