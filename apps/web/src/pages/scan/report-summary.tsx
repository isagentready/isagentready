/**
 * The summary of a scored 4.0 report: the score next to the first fixes, the categories, and how
 * the score is built. Every value comes from the view model; the page derives no score.
 */
import { m } from "@isagentready/i18n";
import type { ScanPage } from "@isagentready/scan-page/model";
import { JourneyStrip, type JourneyStep } from "@isagentready/ui/features/journey-strip";
import { TopFixList, type TopFix } from "@isagentready/ui/features/next-fix-card";
import {
  CategoryTiles,
  EarnedBar,
  type CategoryTile,
  type EarnedCategory,
} from "@isagentready/ui/features/score-composition";
import type { ReactElement } from "react";
import { cx } from "./cx.ts";
import {
  categoryDesign,
  categoryNote,
  reasonText,
  shownGain,
  stepDesign,
  type PageCategory,
  type PageCheckpoint,
  type PageIssue,
  type PageReport,
  type ReportResults,
} from "./report-copy.ts";
import {
  allCheckpoints,
  categoryOutcome,
  categoryPoints,
  checkpointLine,
  passedJourney,
  pointsText,
} from "./report-figures.ts";
import { ScoreCard, type Headline } from "./score-card.tsx";

/**
 * Called before the page follows the link of a category. Returns `true` when the caller follows
 * the link itself, for example after it removed a filter that hides the category.
 */
type OnCategory = (href: string) => boolean;

const stepOf = (report: PageReport, id: PageCategory["id"]): string => {
  const step = report.journey.find((item) => item.categories.includes(id));
  return step === undefined ? "" : stepDesign[step.step].label();
};

const namesShown = 2;

/** The names of the open checkpoints of a step: the failed ones, then the partial ones. */
const stepDetail = (checkpoints: ReadonlyArray<PageCheckpoint>): string => {
  const names = [
    ...checkpoints.filter((checkpoint) => checkpoint.status === "fail"),
    ...checkpoints.filter((checkpoint) => checkpoint.status === "partial"),
  ].map((checkpoint) => checkpoint.name);
  if (names.length === 0) return m.web_all_checks_passed_85090bb9();
  const shown = names.slice(0, namesShown).join(", ");
  return names.length > namesShown
    ? m.web_names_and_count_more_4e63ec86({ names: shown, count: names.length - namesShown })
    : shown;
};

/** What a step found, with the sum of the points of its categories. */
const scoredStep = (
  categories: ReadonlyArray<PageCategory>,
): Pick<JourneyStep, "detail" | "state"> => {
  const points = categories.flatMap((category) => categoryPoints(category) ?? []);
  if (points.length > 0) {
    return {
      detail: stepDetail(categories.flatMap((category) => category.checkpoints)),
      state: {
        kind: "scored",
        points: pointsText({
          earned: points.reduce((sum, item) => sum + item.earned, 0),
          max: points.reduce((sum, item) => sum + item.max, 0),
        }),
      },
    };
  }
  const unavailable = categories.find((category) => category.state === "unavailable");
  return {
    detail: reasonText(unavailable?.unavailable_reason ?? null),
    state: {
      kind: "unscored",
      label:
        unavailable === undefined ? m.default_n_a_2a62c25b() : m.default_unavailable_71d96937(),
    },
  };
};

/**
 * What to do for an issue, in the locale of the report: the fix summary of
 * its checkpoint, else the recommendation of the issue.
 */
export const actionOf = (report: ReportResults, issue: PageIssue): string => {
  const summary = allCheckpoints(report).find(
    (checkpoint) => checkpoint.checkpoint_id === issue.checkpoint_id,
  )?.fix.summary;
  return (
    [summary, issue.recommendation].find(
      (text) => text !== undefined && text !== null && text !== "",
    ) ?? issue.name
  );
};

const shownFixes = 3;

/** The first fixes of the action plan: what to do, what the scan found, and the estimated gain. */
export const topFixes = (report: ReportResults, showGain: boolean): ReadonlyArray<TopFix> =>
  report.issues.slice(0, shownFixes).map((issue) => {
    const gain = issue.score_impact?.score_delta ?? 0;
    return {
      id: issue.checkpoint_id,
      href: `#qw-${issue.checkpoint_id}`,
      title: actionOf(report, issue),
      description: issue.evidence,
      context: report.categories.find((item) => item.id === issue.category)?.label ?? null,
      priority: issue.priority,
      gain:
        showGain && shownGain(issue) !== null
          ? m.web_est_points_376cae37({ points: `+${gain}` })
          : null,
    };
  });

export const fixEstimate = (report: ReportResults, showGain: boolean): string | null => {
  const total = report.issues
    .slice(0, shownFixes)
    .reduce((sum, issue) => sum + (issue.score_impact?.score_delta ?? 0), 0);
  return showGain && total > 0
    ? m.web_est_points_376cae37({ points: m.web_points_pts_97190b83({ points: total }) })
    : null;
};

const categoryTiles = (report: PageReport): ReadonlyArray<CategoryTile> =>
  report.categories.map((category) => {
    const points = categoryPoints(category);
    const note = categoryNote(category);
    return {
      id: category.id,
      label: category.label,
      tone: categoryDesign(category.id).tone,
      points,
      stateText:
        category.state === "unavailable"
          ? m.default_unavailable_71d96937()
          : m.default_n_a_2a62c25b(),
      href: `#cat-${category.id}`,
      accessibleLabel:
        points === null
          ? `${category.label}: ${note}`
          : `${category.label}: ${m.web_earned_of_possible_points_170ad89d({ earned: points.earned, possible: points.max })}`,
      step: stepOf(report, category.id),
      summary: points === null ? note : categoryOutcome(category.checkpoints),
    };
  });

const earnedCategories = (report: PageReport): ReadonlyArray<EarnedCategory> =>
  report.categories.flatMap((category) => {
    const points = categoryPoints(category);
    return points === null
      ? []
      : [
          {
            id: category.id,
            label: category.label,
            tone: categoryDesign(category.id).tone,
            earned: points.earned,
            max: points.max,
            points: pointsText(points),
            href: `#cat-${category.id}`,
          },
        ];
  });

const scoredWeight = (report: PageReport): number =>
  report.categories.reduce(
    (sum, category) => (category.state === "scored" ? sum + category.weight : sum),
    0,
  );

/** The notes on the score: the weights that scale to 100, and what the steps are. */
const ScoreNotes = ({ report }: { readonly report: PageReport }): ReactElement => {
  const weight = scoredWeight(report);
  return (
    <div className="mt-5 flex items-start gap-2 text-[13px] leading-[150%] text-muted">
      <span className="ph-info-bold mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <p data-steps-footnote="">
        {weight !== 100 &&
          `${m.web_scored_category_weights_weight_rescale_to_5adc2f1e({ weight })} `}
        {m.web_find_read_and_act_group_the_6f7a7ff6()}
      </p>
    </div>
  );
};

/** How the score is built: the steps of the agent, and the points of each category. */
export const ScoreBuild = ({
  report,
  score,
  open,
  onCategory,
  className,
}: {
  readonly report: PageReport;
  readonly score: number;
  readonly open: boolean;
  readonly onCategory: OnCategory;
  readonly className?: string | undefined;
}): ReactElement => (
  <details
    id="score-build"
    data-score-build=""
    open={open}
    className={cx(
      "result-disclosure rounded-[20px] border border-border bg-base-200 px-5 sm:rounded-[24px] sm:px-7",
      className,
    )}
  >
    <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-[20px] py-[18px] focus-visible:outline-2 focus-visible:outline-focus-ring sm:pt-6">
      <h3 className="flex items-center gap-2.5 text-[20px] font-bold leading-6 text-base-content">
        <span
          className="ph-caret-right-bold size-[18px] shrink-0 transition-transform duration-200 [[open]>summary_&]:rotate-90"
          aria-hidden="true"
        />
        {m.web_how_the_score_is_built_a7ac4262()}
      </h3>
      <span className="text-[13px] leading-[18px] text-muted">
        {m.web_supplemental_panels_never_affect_this_number_396eb2d8()}
      </span>
    </summary>
    <div className="border-t border-border pt-[22px] pb-5 sm:pb-7">
      <JourneyStrip
        label={m.web_agent_journey_1d096d1c()}
        steps={passedJourney(report, scoredStep)}
      />
      <div className="mt-7 mb-3.5 flex items-center justify-between gap-3">
        <p className="text-sm font-semibold leading-[18px] text-base-content">
          {m.web_score_composition_d42e7c31()}
        </p>
        <p className="flex items-baseline gap-1.5">
          <span className="font-display text-[22px] font-extrabold leading-none text-base-content">
            {score}
          </span>
          <span className="font-mono text-[11px] font-medium uppercase leading-[14px] tracking-[0.06em] text-muted">
            {m.web_100_earned_3de1382e()}
          </span>
        </p>
      </div>
      <EarnedBar categories={earnedCategories(report)} onFollow={onCategory} />
      <ScoreNotes report={report} />
    </div>
  </details>
);

/** The score next to the first fixes, then the categories and how the score is built. */
export const ScoredSummary = ({
  report,
  headline,
  score,
  page,
  locale,
  onCategory,
}: {
  readonly report: PageReport;
  readonly headline: Headline;
  readonly score: number;
  readonly page: ScanPage;
  readonly locale: string;
  readonly onCategory: OnCategory;
}): ReactElement => {
  const fixes = topFixes(report, headline.site);
  const total = report.issues.length;
  return (
    <>
      <div
        className={cx(
          "flex flex-col gap-6 lg:flex-row [&>*]:min-w-0",
          fixes.length > 0 && "lg:[&>*]:grow-[7] lg:[&>*]:basis-0 lg:[&>:first-child]:grow-[5]",
        )}
      >
        <ScoreCard report={report} headline={headline} score={score} page={page} locale={locale} />
        {fixes.length > 0 && (
          <TopFixList
            title={
              fixes.length === 1
                ? m.web_fix_this_first_d93d793c()
                : m.web_fix_these_count_first_e9f65aab({ count: fixes.length })
            }
            fixes={fixes}
            estimate={fixEstimate(report, headline.site)}
            more={{
              href: "#report-issues",
              label:
                total === 1
                  ? m.web_see_the_fix_in_the_action_40647577()
                  : m.web_see_all_count_fixes_in_the_415ce1a3({ count: total }),
            }}
          />
        )}
      </div>
      {headline.site && (
        <>
          <div className="mt-12 flex flex-col gap-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h3 className="font-display text-2xl font-bold leading-[30px] tracking-[-0.01em] text-base-content">
                {m.web_headline_categories_538bd999()}
              </h3>
              <p data-checkpoint-total="" className="text-[13px] leading-[18px] text-muted">
                {checkpointLine(report)}
              </p>
            </div>
            <CategoryTiles
              label={m.web_category_scores_196989e2()}
              tiles={categoryTiles(report)}
              onFollow={onCategory}
            />
          </div>
          <ScoreBuild
            report={report}
            score={score}
            open
            onCategory={onCategory}
            className="mt-12"
          />
        </>
      )}
    </>
  );
};
