import type { CategoryOption, GradeOption, Row } from "@isagentready/rankings-page/model";
import type { RankingCategory } from "@isagentready/ui/features/ranking-row";
import { isHeadlineCategory } from "@isagentready/ui/helpers";

export const rankingBand = (
  score: number | null,
  grades?: ReadonlyArray<GradeOption>,
): GradeOption["tone"] | undefined =>
  score === null
    ? undefined
    : grades?.find((grade) => score >= grade.min && score <= grade.max)?.tone;

/**
 * The categories of a row in the order of the headline categories. A category that does not
 * apply to the site gets an empty slot (`score: null`), so the columns of all rows align. The
 * design system maps each category to its color and icon (`headlineCategoryStyles`).
 */
export const rowCategories = (
  row: Row,
  categories: ReadonlyArray<CategoryOption>,
  grades: ReadonlyArray<GradeOption>,
): ReadonlyArray<RankingCategory> =>
  categories.flatMap((option): ReadonlyArray<RankingCategory> => {
    const slug = option.slug;
    if (!isHeadlineCategory(slug)) {
      return [];
    }
    const category = row.categories.find((candidate) => candidate.slug === slug);
    return [
      category === undefined
        ? { category: slug, label: option.label, shortLabel: option.label, score: null }
        : {
            ...category,
            category: slug,
            shortLabel: category.label,
            band: rankingBand(category.score, grades),
          },
    ];
  });

/** The fill of each letter grade in a bar of grades. */
export const gradeFills: Readonly<Record<string, string>> = {
  F: "bg-score-low",
  D: "bg-[#F0A090]",
  C: "bg-score-mid",
  B: "bg-[#7FE3C6]",
  A: "bg-score-high",
};
