/**
 * How the headline score of a report of contract 4.0 is built: the part of
 * the score that each scored category holds, and the points that it loses.
 * The scan report and the compare page show the same numbers.
 */
import * as Arr from "effect/Array";
import type { ReportV4 } from "./report-v4.ts";

type Category = Pick<ReportV4["categories"][number], "state" | "weight" | "percentage">;

export type CategoryComposition = {
  /** The part of the headline score that the category holds, from 0 to 100. */
  readonly share: number | null;
  /** The points of the headline score that the category loses, to one decimal. */
  readonly points_lost: number | null;
};

/**
 * The share of a scored category and the points that it loses. The weights
 * of the scored categories scale to 100. Both values are `null` without a
 * headline score or for a category without a score. A page report has the same
 * rule for its page score.
 */
export const categoryComposition = (
  report: Pick<ReportV4, "outcome"> & { readonly categories: ReadonlyArray<Category> },
  category: Category,
): CategoryComposition => {
  const total = Arr.reduce(report.categories, 0, (sum, entry) =>
    entry.state === "scored" ? sum + entry.weight : sum,
  );
  if (
    report.outcome.status !== "scored" ||
    category.state !== "scored" ||
    category.percentage === null ||
    total === 0
  ) {
    return { share: null, points_lost: null };
  }
  const share = (category.weight * 100) / total;
  return {
    share,
    points_lost: Math.round(((share * (100 - category.percentage)) / 100) * 10) / 10,
  };
};
