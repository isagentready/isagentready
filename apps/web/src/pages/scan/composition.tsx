/**
 * How the headline score of a report of contract 4.0 is built: the note on
 * rescaled weights, and the score composition grouped by journey step. The
 * scan report and the compare page render it from the same fields.
 */
import { m } from "@isagentready/i18n";
import {
  ScoreComposition,
  type CompositionGroup,
} from "@isagentready/ui/features/score-composition";
import type { ReactElement } from "react";
import {
  categoryDesign,
  categoryNote,
  lostPoints,
  reportGradeBand,
  stepDesign,
  type CompositionInput,
  type JourneyStepId,
} from "./report-copy.ts";

/** A headline category and the journey step that it belongs to. */
export type StepCategory = CompositionInput & { readonly step: JourneyStepId };

/** The groups of the score composition: one per journey step, in the order of the categories. */
const compositionGroups = (
  categories: ReadonlyArray<StepCategory>,
  locale: string,
  href: ((id: StepCategory["id"]) => string) | undefined,
): ReadonlyArray<CompositionGroup> =>
  [...new Set(categories.map((category) => category.step))].map((step) => ({
    id: step,
    label: stepDesign[step].label(),
    icon: stepDesign[step].icon,
    categories: categories
      .filter((category) => category.step === step)
      .map((category) => ({
        id: category.id,
        label: category.label,
        note: categoryNote(category),
        icon: categoryDesign(category.id).icon,
        tone: categoryDesign(category.id).tone,
        share: category.share,
        shareText:
          category.share === null
            ? null
            : m.web_points_pts_99055386({ points: Math.round(category.share) }),
        percentage: category.state === "scored" ? category.percentage : null,
        grade: category.grade,
        band: reportGradeBand(category.grade) ?? null,
        lost: category.points_lost === null ? null : lostPoints(category.points_lost, locale),
        losesPoints: (category.points_lost ?? 0) >= 0.05,
        href: href?.(category.id),
      })),
  }));

/**
 * The score composition of one report. When the scored categories do not
 * weigh 100 together, a note says that their weights scale to 100.
 */
export const CompositionTable = ({
  categories,
  locale,
  href,
  onFollow,
  caption = m.web_category_scores_and_the_points_that_8b4a93f9(),
  className,
}: {
  readonly categories: ReadonlyArray<StepCategory>;
  readonly locale: string;
  /** The link of a category row. Without it, a row has no link. */
  readonly href?: ((id: StepCategory["id"]) => string) | undefined;
  readonly onFollow?: ((href: string) => boolean) | undefined;
  /** The caption of the table, for screen readers. A page with more tables names the site in it. */
  readonly caption?: string | undefined;
  readonly className?: string | undefined;
}): ReactElement => {
  const scoredWeightSum = categories.reduce(
    (sum, category) => (category.state === "scored" ? sum + category.weight : sum),
    0,
  );
  return (
    <div className={className}>
      {scoredWeightSum > 0 && scoredWeightSum !== 100 && (
        <p className="text-xs text-base-content/65" data-weight-scale-note="">
          {m.web_scored_category_weights_weight_rescale_to_5adc2f1e({
            weight: scoredWeightSum,
          })}
        </p>
      )}
      <ScoreComposition
        className="mt-3"
        groups={compositionGroups(categories, locale, href)}
        caption={caption}
        headers={{
          category: m.web_category_3f59cbf7(),
          score: m.rendering_score_4785b26f(),
          lost: m.web_points_lost_a49a447e(),
        }}
        notScored={m.default_n_a_2a62c25b()}
        onFollow={onFollow}
      />
    </div>
  );
};
