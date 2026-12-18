/**
 * The summary card of a report of contract 4.0: the agent journey, the
 * score and how it is built, the profiles, or the reason why the scan has no
 * score. Every value comes from the view model; the page derives no score.
 */
import { m } from "@isagentready/i18n";
import { Eyebrow } from "@isagentready/ui/atoms/eyebrow";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { Button } from "@isagentready/ui/core/button";
import { BotProtectionNote } from "@isagentready/ui/features/bot-protection-note";
import { FactList, type Fact } from "@isagentready/ui/features/fact-list";
import { GradeScale, type GradeScaleBand } from "@isagentready/ui/features/grade-scale";
import { JourneyStrip, type JourneyStep } from "@isagentready/ui/features/journey-strip";
import { TopFixList, type TopFix } from "@isagentready/ui/features/next-fix-card";
import { CategoryTiles, type CategoryTile } from "@isagentready/ui/features/score-composition";
import { ProfileFilter } from "@isagentready/ui/features/profile-filter";
import { ResultDisclosure } from "@isagentready/ui/features/result-disclosure";
import { RobotsGroupCard } from "@isagentready/ui/features/robots-group-card";
import { StageStrip, type StageCount } from "@isagentready/ui/features/stage-strip";
import type { ScoreBand } from "@isagentready/ui/helpers";
import type { ReactElement } from "react";
import { CompositionTable, type StepCategory } from "./composition.tsx";
import { profileLabel } from "./copy.ts";
import { internalDetailHref } from "./paths.ts";
import {
  categoryNote,
  gateFailure,
  reasonText,
  reportGradeBand,
  shownGain,
  statusLabel,
  stepDesign,
  type PageCategory,
  type PageReport,
} from "./report-copy.ts";

/** Joins the class names that are set, as `result-view.tsx` does. */
const cx = (...names: ReadonlyArray<string | false | null | undefined>): string =>
  names.filter((name) => typeof name === "string" && name !== "").join(" ");

const categoriesOf = (
  report: PageReport,
  ids: ReadonlyArray<PageCategory["id"]>,
): ReadonlyArray<PageCategory> => report.categories.filter((category) => ids.includes(category.id));

/** The band of the lowest scored category of a step. */
const lowestBand = (categories: ReadonlyArray<PageCategory>): ScoreBand | null => {
  const scored = categories.filter((category) => category.state === "scored");
  const lowest = scored.reduce<PageCategory | null>(
    (low, category) =>
      low === null || (category.percentage ?? 0) < (low.percentage ?? 0) ? category : low,
    null,
  );
  return lowest === null ? null : (reportGradeBand(lowest.grade) ?? null);
};

const bandToStageTone = (band: ScoreBand | null): StageCount["tone"] => {
  switch (band) {
    case "green":
      return "success";
    case "orange":
      return "warning";
    case "red":
      return "error";
    case null:
      return "neutral";
    default: {
      const exhaustive: never = band;
      return exhaustive;
    }
  }
};

const stepValue = (categories: ReadonlyArray<PageCategory>): string => {
  const scored = categories.filter((category) => category.state === "scored");
  const [only] = scored;
  if (only !== undefined && scored.length === 1) {
    return `${only.percentage ?? 0}/100 · ${only.grade ?? ""}`;
  }
  if (scored.length > 0) {
    return scored.map((category) => `${category.percentage ?? 0}/100`).join(" · ");
  }
  return categories.some((category) => category.state === "unavailable")
    ? m.default_unavailable_71d96937()
    : m.default_n_a_2a62c25b();
};

/**
 * The state of a step row on a phone: "100/100 · A" for one scored category;
 * the scores, and with enough width the category names, for more.
 */
const phoneValues = (
  categories: ReadonlyArray<PageCategory>,
): { readonly compactValue?: string; readonly detailValue?: string } => {
  const scored = categories.filter((category) => category.state === "scored");
  if (scored.length <= 1) {
    return {};
  }
  return {
    detailValue: scored
      .map((category) => `${category.label} ${category.percentage ?? 0}/100`)
      .join(" · "),
  };
};

/** The steps of the journey strip: the gate, then Find, Read and Act. */
const journeySteps = (report: PageReport): ReadonlyArray<JourneyStep> => {
  const blocked = report.outcome.status === "not_measurable";
  const gate: JourneyStep = {
    id: "gate",
    label: m.web_get_in_87af006c(),
    icon: "ph-door-open-bold",
    value: blocked ? gateFailure(report.outcome.reason) : m.web_passed_f45a6f77(),
    state: blocked ? { kind: "failed" } : { kind: "passed" },
  };
  return [
    gate,
    ...report.journey.map((step): JourneyStep => {
      const categories = categoriesOf(report, step.categories);
      return {
        id: step.step,
        label: stepDesign[step.step].label(),
        icon: stepDesign[step.step].icon,
        value: blocked ? m.web_not_reached_b22c9fd6() : stepValue(categories),
        ...(blocked ? {} : phoneValues(categories)),
        state: blocked ? { kind: "not_reached" } : { kind: "scored", band: lowestBand(categories) },
      };
    }),
  ];
};

/** The categories of the report with their journey step, in journey order. */
const stepCategories = (report: PageReport): ReadonlyArray<StepCategory> =>
  report.journey.flatMap((step) =>
    categoriesOf(report, step.categories).map((category) => ({ ...category, step: step.step })),
  );

const gradeBands = (report: PageReport): ReadonlyArray<GradeScaleBand> =>
  report.grade_bands.map((band) => ({
    grade: band.grade,
    min: band.min_score,
    band: reportGradeBand(band.grade) ?? "red",
  }));

const gradeLabel = (report: PageReport): string =>
  m.web_grade_bands_bands_0c91cfcf({
    bands: report.grade_bands
      .map((band) => m.web_grade_from_min_a77405ea({ grade: band.grade, min: band.min_score }))
      .join(", "),
  });

const notMeasuredCount = (report: PageReport): number =>
  report.categories
    .flatMap((category) => category.checkpoints)
    .filter((checkpoint) => checkpoint.status === "not_measured").length;

const CheckpointLine = ({ report }: { readonly report: PageReport }): ReactElement => {
  const assessed = report.journey.reduce((sum, step) => sum + step.assessed, 0);
  const notMeasured = notMeasuredCount(report);
  return (
    <p className="text-sm font-semibold" data-checkpoint-total="">
      {m.web_count_headline_checkpoint_assessed_53af7042({ count: assessed })}
      {notMeasured > 0 && (
        <span className="font-normal text-base-content/65">
          {` · ${m.web_count_not_measured_b2050cfc({ count: notMeasured })}`}
        </span>
      )}
    </p>
  );
};

/** The score that the summary shows: the headline, or one category on WebMCP Audit. */
export type Headline = {
  readonly label: string;
  readonly score: number | null;
  readonly grade: string | null;
  /** The text in place of a missing score, for example "Not measurable". */
  readonly missing: string;
  /** The methodology line under the score or the missing score. */
  readonly methodology: string;
  /** True when the summary shows the journey steps Find, Read and Act, so the footnote applies. */
  readonly steps: boolean;
  /** True when the headline is the site score, so each fix shows the change of that score. */
  readonly gains: boolean;
};

type NextGrade = { readonly grade: string; readonly min: number };

const nextGradeBand = (report: PageReport, score: number): NextGrade | null => {
  const next = report.grade_bands
    .toSorted((left, right) => left.min_score - right.min_score)
    .find((band) => band.min_score > score);
  return next === undefined ? null : { grade: next.grade, min: next.min_score };
};

/** The text under the grade scale: the next grade and its lowest score, or the top grade. */
const nextGradeText = (next: NextGrade | null): string =>
  next === null
    ? m.web_highest_grade_9e62bd26()
    : m.web_next_grade_grade_at_min_1e9efdf9({ grade: next.grade, min: next.min });

const pointsToGoText = (points: number, locale: string): string =>
  locale.startsWith("nl") ? `${points} punten te gaan` : `${points} points to go`;

const gradeBadgeStyles: Readonly<Record<ScoreBand, string>> = {
  green: "border-score-high/65 bg-score-high-tint text-score-high-text",
  orange: "border-score-mid/65 bg-score-mid-tint text-score-mid-text",
  red: "border-score-low/55 bg-score-low-tint text-score-low-text",
};

const gradeTextStyles: Readonly<Record<ScoreBand, string>> = {
  green: "text-score-high-text",
  orange: "text-score-mid-text",
  red: "text-score-low-text",
};

const bandLabels: Readonly<Record<string, { readonly en: string; readonly nl: string }>> = {
  A: { en: "Advanced", nl: "Gevorderd" },
  B: { en: "Strong", nl: "Sterk" },
  C: { en: "Developing", nl: "In ontwikkeling" },
  D: { en: "Emerging", nl: "Opkomend" },
  F: { en: "At risk", nl: "Risico" },
};

const bandLabelOf = (grade: string | null, locale: string): string => {
  if (grade === null) return "";
  const label = bandLabels[grade];
  if (label === undefined) return "";
  return locale.startsWith("nl") ? label.nl : label.en;
};

/** The score, the grade, the grade scale and the next grade. */
const ScoreCard = ({
  report,
  headline,
  score,
  locale,
}: {
  readonly report: PageReport;
  readonly headline: Headline;
  readonly score: number;
  readonly locale: string;
}): ReactElement => {
  const band = reportGradeBand(headline.grade) ?? "red";
  const next = nextGradeBand(report, score);
  const nextText = nextGradeText(next);
  const pointsToGo = next === null ? null : next.min - score;
  const bandLabel = bandLabelOf(headline.grade, locale);
  return (
    <div
      className="flex flex-col rounded-[20px] border border-border bg-base-200 p-7"
      data-result-score=""
    >
      <p className="sr-only">{headline.label}</p>
      <div className="flex items-end justify-between gap-4">
        <div className="flex min-w-0 items-end gap-1.5">
          <p className="text-score text-[72px] leading-[0.8] tracking-[-0.055em] text-base-content">
            {score}
            <span className="ml-1 font-mono text-lg leading-none font-medium tracking-normal text-muted">
              /100
            </span>
          </p>
          <div className="flex flex-col items-center gap-2.5">
            <p
              data-result-grade=""
              className={cx(
                "text-score flex size-[88px] shrink-0 items-center justify-center rounded-[22px] border-[3px] text-[56px] leading-none tracking-tight",
                gradeBadgeStyles[band],
              )}
            >
              <span className="sr-only">{`${m.web_grade_3f78665e()} `}</span>
              {headline.grade}
            </p>
            {bandLabel !== "" && (
              <span className={cx("text-sm leading-[18px] font-bold", gradeTextStyles[band])}>
                {bandLabel}
              </span>
            )}
          </div>
        </div>
      </div>
      <GradeScale
        className="mt-8"
        bands={gradeBands(report)}
        score={score}
        label={gradeLabel(report)}
      />
      <div
        className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border bg-base-100 px-4 py-3.5"
        data-next-grade=""
      >
        <span className="flex items-center gap-2 text-[15px] leading-5 font-bold text-base-content">
          <span className="ph-trend-up-bold size-4 shrink-0 text-primary" aria-hidden="true" />
          {nextText}
        </span>
        {pointsToGo !== null && (
          <span className="inline-flex shrink-0 items-center rounded-full border border-score-high/65 bg-score-high-tint px-2.5 py-1 text-[13px] leading-[18px] font-semibold text-score-high-text">
            {pointsToGoText(pointsToGo, locale)}
          </span>
        )}
      </div>
      <p className="mt-3.5 text-[13px] leading-[18px] text-muted">{headline.methodology}</p>
    </div>
  );
};

/** The first three fixes of the action plan, with the gain that the action plan shows. */
/** The fix summary of the checkpoint of an issue: what to do, in the locale of the report. */
/**
 * What to do for an issue, in the locale of the report: the fix summary of
 * its checkpoint, else the recommendation of the issue.
 */
const actionOf = (report: PageReport, issue: PageReport["issues"][number]): string | null => {
  const summary = report.categories
    .flatMap((category) => category.checkpoints)
    .find((checkpoint) => checkpoint.checkpoint_id === issue.checkpoint_id)?.fix.summary;
  if (summary !== undefined && summary !== "") return summary;
  return issue.recommendation === null || issue.recommendation === "" ? null : issue.recommendation;
};

/**
 * The first three fixes of the action plan. The title says what to do; the
 * context names the checkpoint and its category. The gain is the change of
 * the headline score, so the summary shows it only when the headline is the
 * score on the screen (not on WebMCP Audit, which shows one category).
 */
const topFixes = (report: PageReport, headline: Headline): ReadonlyArray<TopFix> =>
  report.issues.slice(0, 3).map((issue) => {
    const category = report.categories.find((item) => item.id === issue.category)?.label;
    const action = actionOf(report, issue);
    return {
      id: issue.checkpoint_id,
      href: `#qw-${issue.checkpoint_id}`,
      title: action ?? issue.name,
      description: issue.evidence,
      context: category ?? null,
      priority: issue.priority,
      gain: headline.gains ? shownGain(issue) : null,
    };
  });

const topFixEstimate = (report: PageReport, headline: Headline): string | null => {
  if (!headline.gains) return null;
  const total = report.issues
    .slice(0, 3)
    .reduce((sum, issue) => sum + (issue.score_impact?.score_delta ?? 0), 0);
  return total > 0 ? `est. ${m.web_points_pts_97190b83({ points: total })}` : null;
};

const topFixHeading = (count: number, locale: string): string => {
  if (locale.startsWith("nl")) {
    return count === 1 ? "Los deze eerst op" : `Los deze ${count} eerst op`;
  }
  return count === 1 ? "Fix this first" : `Fix these ${count} first`;
};

const moreFixesLabel = (count: number, locale: string): string => {
  if (locale.startsWith("nl")) {
    return count === 1
      ? "Bekijk de oplossing in het actieplan"
      : `Bekijk alle ${count} oplossingen in het actieplan`;
  }
  return count === 1
    ? "See the fix in the action plan"
    : `See all ${count} fixes in the action plan`;
};

/** The short state of a category without a score, for its tile. */
const tileState = (category: PageCategory): string =>
  category.state === "unavailable" ? m.default_unavailable_71d96937() : m.default_n_a_2a62c25b();

const tileStep = (report: PageReport, id: PageCategory["id"]): string => {
  const step = report.journey.find((item) => item.categories.includes(id));
  return step === undefined ? "" : stepDesign[step.step].label().toUpperCase();
};

const tileSummary = (category: PageCategory): string | null => {
  if (category.state !== "scored") return null;
  const failed = category.checkpoints.filter((cp) => cp.status === "fail").length;
  const partial = category.checkpoints.filter((cp) => cp.status === "partial").length;
  const passed = category.checkpoints.filter((cp) => cp.status === "pass").length;
  if (failed > 0 && partial > 0) {
    return m.default_failed_failed_partial_partial_772bc47f({ failed, partial });
  }
  if (failed > 0) return m.default_count_failed_checkpoint_b202c8b0({ count: failed });
  if (partial > 0) return m.default_count_partial_checkpoint_b0def36a({ count: partial });
  if (passed > 0) return m.default_all_checkpoints_passed_d0ac3523();
  return null;
};

const categoryTiles = (report: PageReport): ReadonlyArray<CategoryTile> =>
  report.categories.map((category) => {
    const score = category.state === "scored" ? category.percentage : null;
    const scored = category.state === "scored";
    return {
      id: category.id,
      label: category.label,
      score,
      stateText: tileState(category),
      band: reportGradeBand(category.grade) ?? null,
      href: `#cat-${category.id}`,
      accessibleLabel:
        score === null
          ? `${category.label}: ${categoryNote(category)}`
          : m.web_label_score_of_100_6d505631({ label: category.label, score: String(score) }),
      points: scored ? category.score : null,
      maxPoints: scored ? category.max_score : null,
      step: tileStep(report, category.id),
      summary: tileSummary(category),
    };
  });

/** How the score is built: the journey, the checkpoints per step and the category weights. */
const ScoreBuild = ({
  report,
  headline,
  locale,
  onCategory,
}: {
  readonly report: PageReport;
  readonly headline: Headline;
  readonly locale: string;
  readonly onCategory: (href: string) => boolean;
}): ReactElement => (
  <ResultDisclosure
    id="score-build"
    icon="ph-chart-bar-bold"
    title={m.web_how_the_score_is_built_a7ac4262()}
    subtitle={m.web_journey_weights_and_checkpoints_0761d6fc()}
    data-paper-section="a4PJ"
    data-score-build=""
  >
    <JourneyStrip label={m.web_agent_journey_1d096d1c()} steps={journeySteps(report)} />
    <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-10">
      <div className="space-y-3">
        <CheckpointLine report={report} />
        <StageStrip
          checkpoints={[]}
          label={m.web_checkpoints_passed_per_step_7b2a754d()}
          counts={report.journey.map((step) => ({
            stage: step.step,
            passed: step.passed,
            total: step.assessed,
            tone: bandToStageTone(lowestBand(categoriesOf(report, step.categories))),
          }))}
        />
      </div>
      <CompositionTable
        categories={stepCategories(report)}
        locale={locale}
        href={(id) => `#cat-${id}`}
        onFollow={onCategory}
      />
    </div>
    {headline.steps && (
      <p
        data-steps-footnote=""
        className="mt-5 flex items-start gap-1.5 text-xs leading-relaxed text-base-content/65"
      >
        <span className="ph-info-bold mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        {m.web_find_read_and_act_group_the_6f7a7ff6()}
      </p>
    )}
  </ResultDisclosure>
);

/**
 * The first screen of a scored report: the score and the grade next to the
 * first fixes, then one row of category scores. The details of the score are
 * in a closed disclosure.
 */
const ScoredSummary = ({
  report,
  headline,
  score,
  locale,
  onCategory,
}: {
  readonly report: PageReport;
  readonly headline: Headline;
  readonly score: number;
  readonly locale: string;
  readonly onCategory: (href: string) => boolean;
}): ReactElement => {
  const fixes = topFixes(report, headline);
  return (
    <div className="space-y-6">
      <div
        className={cx(
          "grid gap-6",
          fixes.length > 0 && "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]",
        )}
        data-paper-section="a4TC"
      >
        <ScoreCard report={report} headline={headline} score={score} locale={locale} />
        {fixes.length > 0 && (
          <TopFixList
            eyebrow={topFixHeading(fixes.length, locale)}
            fixes={fixes}
            estimate={topFixEstimate(report, headline)}
            more={{
              href: "#report-issues",
              label: moreFixesLabel(report.issues.length, locale),
            }}
          />
        )}
      </div>
      {headline.steps && (
        <section className="space-y-4" aria-labelledby="headline-categories-heading">
          <h3
            id="headline-categories-heading"
            className="font-display text-xl leading-[30px] font-bold tracking-[-0.01em] text-base-content"
          >
            {m.web_category_scores_196989e2()}
          </h3>
          <CategoryTiles
            label={m.web_category_scores_196989e2()}
            tiles={categoryTiles(report)}
            onFollow={onCategory}
          />
        </section>
      )}
      <ScoreBuild report={report} headline={headline} locale={locale} onCategory={onCategory} />
    </div>
  );
};

type RobotsPolicy = NonNullable<PageReport["access_gate"]["robots_policy"]>;
type PolicyStatus = RobotsPolicy["robots_txt"];

const isOk = (status: PolicyStatus): boolean => status === "pass" || status === "skip";

/** The robots.txt policy in one fact: what the AI crawler directives allow. */
const policyFact = (policy: RobotsPolicy): Fact => {
  const directives = policy.ai_crawler_directives;
  const fallback = (): string =>
    policy.robots_txt === null ? m.web_no_observation_7676dda2() : statusLabel[policy.robots_txt]();
  const value =
    directives === "pass"
      ? m.web_allows_ai_crawlers_ca98e0c6()
      : directives === "partial"
        ? m.web_restricts_some_ai_crawlers_ebfb8037()
        : directives === "fail"
          ? m.web_blocks_ai_crawlers_09ed218e()
          : fallback();
  const ok =
    directives === "pass" ||
    (!(directives === "partial" || directives === "fail") && isOk(policy.robots_txt));
  return { id: "robots_txt", name: "robots.txt", ok, value };
};

/** The facts of the access gate: the gate checkpoint and the robots.txt policy in one line. */
const gateFacts = (report: PageReport): ReadonlyArray<Fact> => {
  const gate = report.access_gate.checkpoint;
  const policy = report.access_gate.robots_policy;
  return [
    ...(gate === null
      ? []
      : [
          {
            id: "gate",
            name: gate.name,
            ok: gate.status === "pass",
            value: gate.status === "pass" ? statusLabel.pass() : gateFailure(report.outcome.reason),
          },
        ]),
    ...(policy === null ? [] : [policyFact(policy)]),
  ];
};

/** The robots.txt groups that the AI crawlers follow, as the site wrote them, in a closed disclosure. */
const RobotsGroups = ({ policy }: { readonly policy: RobotsPolicy }): ReactElement | null =>
  policy.groups.length === 0 && !policy.truncated ? null : (
    <ResultDisclosure
      icon="ph-robot-bold"
      title={m.web_robots_txt_policy_2fdf70d2()}
      subtitle={m.web_count_group_for_ai_crawlers_c1c681ca({ count: policy.groups.length })}
      data-robots-disclosure=""
    >
      <div className="space-y-2 text-sm" data-robots-groups="">
        {policy.groups.map((group) => (
          <RobotsGroupCard
            key={group.user_agent ?? ""}
            userAgent={group.user_agent}
            agents={m.web_ai_crawlers_agents_5493cdcd({ agents: group.agents.join(", ") })}
            directives={group.directives}
            noGroup={m.web_no_robots_txt_group_applies_to_f8bd76b8()}
            truncated={group.truncated ? m.web_the_group_has_more_rules_than_f64b0668() : null}
          />
        ))}
        {policy.truncated && (
          <p className="text-xs text-base-content/65">
            {m.web_the_scanner_could_not_read_every_0422c19b()}
          </p>
        )}
      </div>
    </ResultDisclosure>
  );

const GateFacts = ({ report }: { readonly report: PageReport }): ReactElement => (
  <div className="space-y-3">
    <div>
      <Eyebrow as="h3">{m.web_homepage_access_67473fbf()}</Eyebrow>
      <FactList className="mt-1" facts={gateFacts(report)} data-robots-summary="" />
    </div>
    {report.access_gate.robots_policy !== null && (
      <RobotsGroups policy={report.access_gate.robots_policy} />
    )}
  </div>
);

/** The bot protection that the scanner detected, named by the WAF evidence of the scan. */
const BotProtection = ({ report }: { readonly report: PageReport }): ReactElement | null => {
  const protection = report.bot_protection;
  if (protection === null) return null;
  return (
    <BotProtectionNote
      title={m.default_bot_protection_context_1d2ccaa8()}
      text={
        protection.provider === null
          ? m.web_this_site_uses_bot_protection_it_87e0d3ea()
          : m.web_this_site_uses_provider_bot_protection_92d60722({ provider: protection.provider })
      }
      source={m.web_the_scanner_detected_it_from_the_3a63d8b1()}
    />
  );
};

/** What the owner of a not-measurable site can do: let agents in, then rescan. */
const Remedy = ({
  report,
  rescanAction,
  domain,
  locale,
}: {
  readonly report: PageReport;
  readonly rescanAction: string | null;
  readonly domain: string;
  readonly locale: string;
}): ReactElement => {
  const gate = report.access_gate.checkpoint;
  return (
    <AlertCard
      icon="ph-shield-warning-bold"
      iconColor="error"
      editorial
      title={m.web_let_agents_in_then_rescan_eac1fbfe()}
      description={report.access_gate.remedy?.message.text}
      data-remedy=""
    >
      <div className="flex flex-wrap items-center gap-3">
        {rescanAction !== null && (
          <form action={rescanAction} method="post" data-rescan-form="">
            <input type="hidden" name="scan[url]" value={domain} />
            <input type="hidden" name="rescan" value="1" />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              icon="ph-arrow-clockwise-bold"
              className="min-h-11"
            >
              {m.default_rescan_d0e12027()}
            </Button>
          </form>
        )}
        {gate !== null && (
          <TextLink
            href={internalDetailHref(gate.detail_url, locale)}
            trailingIcon="ph-arrow-right-bold"
            className="min-h-11"
          >
            {m.web_about_this_check_86996ad4()}
          </TextLink>
        )}
        <TextLink
          href={`/${locale}/scanner-identity`}
          trailingIcon="ph-arrow-right-bold"
          className="min-h-11"
          data-scanner-identity-link=""
        >
          {m.web_what_to_allowlist_1f48d0d7()}
        </TextLink>
      </div>
    </AlertCard>
  );
};

const UnscoredFacts = ({
  report,
  headline,
  rescanAction,
  domain,
  locale,
}: {
  readonly report: PageReport;
  readonly headline: Headline;
  readonly rescanAction: string | null;
  readonly domain: string;
  readonly locale: string;
}): ReactElement => {
  const blocked = report.outcome.status === "not_measurable";
  return (
    <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-10">
      <div className="space-y-4">
        <Eyebrow>{m.web_result_24326eda()}</Eyebrow>
        <p
          className={cx("text-score text-4xl sm:text-5xl", blocked ? "text-error" : "text-warning")}
          data-result-outcome=""
        >
          {headline.missing}
        </p>
        {(report.access_gate.blocker !== null || report.outcome.reason !== null) && (
          <p className="text-sm leading-relaxed text-base-content/75">
            {report.access_gate.blocker?.message.text ?? reasonText(report.outcome.reason)}
          </p>
        )}
        {blocked && <BotProtection report={report} />}
        <p className="text-xs text-base-content/65">{headline.methodology}</p>
      </div>
      <div className="space-y-4">
        {blocked && (
          <Remedy report={report} rescanAction={rescanAction} domain={domain} locale={locale} />
        )}
        <GateFacts report={report} />
      </div>
    </div>
  );
};

const profileValue = (profile: PageReport["profiles"][keyof PageReport["profiles"]]): string => {
  if (profile.score !== null && profile.grade !== null)
    return `${profile.score}/100 · ${profile.grade}`;
  return profile.state === "not_applicable"
    ? m.default_n_a_2a62c25b()
    : m.default_unavailable_71d96937();
};

/** The profile buttons. A pressed button filters the detailed results; a second press shows all. */
export const Profiles = ({
  report,
  lens,
  onLens,
}: {
  readonly report: PageReport;
  readonly lens: string | null;
  readonly onLens: (lens: string | null) => void;
}): ReactElement => (
  <ProfileFilter
    id="report-profiles"
    data-readiness-profiles=""
    label={m.web_filter_the_detailed_results_by_profile_1f061ee0()}
    active={lens}
    onSelect={onLens}
    profiles={Object.entries(report.profiles).map(([id, profile]) => ({
      id,
      label: profileLabel(id),
      value: profileValue(profile),
      band: reportGradeBand(profile.grade) ?? null,
      available: profile.state === "scored",
    }))}
  />
);

/** The result summary of a 4.0 report. */
export const ReportSummary = ({
  report,
  headline,
  locale,
  domain,
  rescanAction,
  onCategory,
}: {
  readonly report: PageReport;
  readonly headline: Headline;
  readonly locale: string;
  readonly domain: string;
  readonly rescanAction: string | null;
  /**
   * Called before the page follows the link of a category tile or of a row
   * of the weight table. Returns
   * `true` when the caller follows the link itself, for example after it
   * removed a profile filter that hides the category.
   */
  readonly onCategory: (href: string) => boolean;
}): ReactElement => {
  const score = report.outcome.status === "scored" ? headline.score : null;
  return (
    <section
      id="result-summary"
      aria-labelledby="result-summary-heading"
      data-report-outcome={report.outcome.status}
      data-access-gate={
        report.access_gate.passed === false
          ? (report.access_gate.blocker?.reason ?? "failed")
          : "passed"
      }
    >
      <h2 id="result-summary-heading" className="sr-only">
        {m.default_result_summary_6e1e604a()}
      </h2>
      {score !== null ? (
        <ScoredSummary
          report={report}
          headline={headline}
          score={score}
          locale={locale}
          onCategory={onCategory}
        />
      ) : (
        <div className="rounded-[1.25rem] border border-base-content/10 bg-base-200/65 p-5 sm:p-6 lg:p-8">
          <JourneyStrip label={m.web_agent_journey_1d096d1c()} steps={journeySteps(report)} />
          <UnscoredFacts
            report={report}
            headline={headline}
            rescanAction={rescanAction}
            domain={domain}
            locale={locale}
          />
          {headline.steps && report.outcome.status !== "not_measurable" && (
            <p
              data-steps-footnote=""
              className="mt-5 flex items-start gap-1.5 text-xs leading-relaxed text-base-content/65"
            >
              <span className="ph-info-bold mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              {m.web_find_read_and_act_group_the_6f7a7ff6()}
            </p>
          )}
        </div>
      )}
    </section>
  );
};
