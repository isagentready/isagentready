/**
 * The page score: one number from 0 to 100 for a page scan, without a letter
 * grade. The rule is a proposal (docs/architecture/page-scans.md, "The page
 * score"). Only the local tools show the number.
 *
 * The page score is the headline rule of the version on the checkpoints with
 * the scope `page`. A headline category without such a checkpoint leaves the
 * sum. `scoreHeadline` does the arithmetic, so the points, the rounding, the
 * limit for "not measured", the gate and the contract errors are the same as
 * for a site.
 */
import * as Arr from "effect/Array";
import {
  type CategoryScore,
  type EvidenceInput,
  type HeadlineScore,
  type HeadlineVersion,
  headlineImpact,
  scoreHeadline,
} from "./headline-scoring.ts";

/** A headline category of a page. It has no grade. */
export type PageCategoryScore = Omit<CategoryScore, "grade">;

export interface PageScore extends Pick<
  HeadlineScore,
  "methodology_version" | "outcome" | "checkpoints" | "diagnostics" | "surfaces"
> {
  readonly page_score: number | null;
  readonly categories: ReadonlyArray<PageCategoryScore>;
}

/** The version with its page checkpoints, and with the categories that have one of them. */
const pageVersionOf = (spec: HeadlineVersion): HeadlineVersion => {
  const checkpoints = Arr.filter(spec.checkpoints, ({ scope }) => scope === "page");
  return {
    ...spec,
    checkpoints,
    categories: Arr.filter(spec.categories, ({ id }) =>
      Arr.some(checkpoints, ({ category }) => category === id),
    ),
  };
};

/**
 * Scores the evidence of a page scan. The evidence holds the page checkpoints
 * only: a checkpoint of the origin or the site is a contract error.
 */
export const scorePage = (
  spec: HeadlineVersion,
  input: EvidenceInput,
  surfaces: ReadonlyArray<string>,
): PageScore => {
  const { categories, checkpoints, diagnostics, methodology_version, outcome, overall_score } =
    scoreHeadline(pageVersionOf(spec), input, surfaces);
  return {
    methodology_version,
    outcome,
    page_score: overall_score,
    categories: Arr.map(categories, ({ grade: _grade, ...category }) => category),
    checkpoints,
    diagnostics,
    surfaces,
  };
};

/**
 * The page score after one checkpoint reaches its full points, and the
 * change: `headlineImpact` with the page checkpoints of the version.
 */
export const pageImpact = (
  spec: HeadlineVersion,
  input: EvidenceInput,
  surfaces: ReadonlyArray<string>,
  checkpointId: string,
): ReturnType<typeof headlineImpact> =>
  headlineImpact(pageVersionOf(spec), input, surfaces, checkpointId);
