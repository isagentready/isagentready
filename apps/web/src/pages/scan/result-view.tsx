/**
 * The completed state of the scan page: a port of `ScanLive.render_completed/1` and the function
 * components that it renders. Every value comes from the view model of `@isagentready/scan-page`.
 * Text from the scanned site is a React text child, so React escapes it.
 */
import { getLocale, m } from "@isagentready/i18n";
import type {
  ActionView,
  CategoryView,
  CheckpointView,
  ResultView,
  ScanPage,
  WafInfo,
} from "@isagentready/scan-page/model";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { Expandable } from "@isagentready/ui/atoms/expandable";
import { RadarChart, withBands } from "@isagentready/ui/charts";
import { CategorySection } from "@isagentready/ui/features/category-section";
import { CheckpointChips } from "@isagentready/ui/features/checkpoint-chips";
import { CheckpointRow } from "@isagentready/ui/features/checkpoint-row";
import { SkillInstallCard } from "@isagentready/ui/features/platform-install";
import {
  CheckpointInsight,
  RecommendationCard,
} from "@isagentready/ui/features/recommendation-card";
import { ResultDisclosure } from "@isagentready/ui/features/result-disclosure";
import { ResultSummaryCard } from "@isagentready/ui/features/result-summary-card";
import { TrainingExposurePanel } from "@isagentready/ui/features/training-exposure-panel";
import { legacyScoreBands } from "@isagentready/ui/helpers";
import type { ReactElement, ReactNode } from "react";
import { skillPlatforms } from "../../shell/dev-tools.ts";
import {
  bonusSummary,
  categorySummary,
  priorityOf,
  profileDetailText,
  profileLabel,
  profileScoreText,
  profilesSubtitle,
  scoreRoleLabel,
  trainingSummary,
  wafContext,
} from "./copy.ts";
import { cx } from "./cx.ts";
import type { LeadFormState } from "./lead-form.tsx";
import { NextSteps } from "./next-steps.tsx";
import { localizedReferences, type ScanPageSite } from "./paths.ts";
import type { PageReport } from "./report-copy.ts";
import { ReportDetails } from "./report-details.tsx";
import { ReportHeader } from "./report-header.tsx";
import { ReportHistory } from "./report-history.tsx";
import type { RescanTarget } from "./rescan-form.tsx";

type ResultProps = {
  readonly page: ScanPage;
  readonly result: ResultView | PageReport;
  readonly locale: string;
  readonly site: ScanPageSite;
  /** The profile lens, or `null` for all applicable checks. */
  readonly lens: string | null;
  readonly onLens: (lens: string | null) => void;
  /** What the rescan forms post. `null` on a snapshot. */
  readonly rescan: RescanTarget | null;
  /** The outcome of a report form post without JavaScript. */
  readonly leadState?: LeadFormState | undefined;
  /** A notice below the header, for example after a rescan that started no scan. */
  readonly notice: ReactNode;
};

const ProfileLens = ({
  lens,
  label,
  active,
  disabled = false,
  score,
  detail,
  onLens,
}: {
  readonly lens: string;
  readonly label: string;
  readonly active: boolean;
  readonly disabled?: boolean;
  readonly score?: string;
  readonly detail?: string;
  readonly onLens: (lens: string | null) => void;
}): ReactElement => (
  <button
    type="button"
    data-profile-lens={lens}
    aria-pressed={active ? "true" : "false"}
    aria-disabled={disabled ? "true" : "false"}
    disabled={disabled}
    onClick={() => onLens(lens === "all" ? null : lens)}
    className={cx(
      "flex min-h-11 w-full items-center justify-between gap-4 rounded-lg px-3 py-2 text-left text-sm hover:bg-base-content/[0.04] focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent",
      active && "bg-primary/[0.08] font-semibold ring-1 ring-primary/30 hover:bg-primary/[0.08]",
    )}
  >
    <span>{label}</span>
    {score !== undefined && (
      <span className="text-right">
        <span className="font-display block font-bold tabular-nums">{score}</span>
        {detail !== undefined && (
          <span className="block text-xs font-normal text-base-content/65">{detail}</span>
        )}
      </span>
    )}
  </button>
);

/** `methodology_profiles/1`. */
const MethodologyProfiles = ({
  result,
  lens,
  onLens,
}: { readonly result: ResultView } & Pick<ResultProps, "lens" | "onLens">): ReactElement => (
  <div>
    <p id="readiness-profiles-heading" className="text-xs text-base-content/65">
      {m.default_select_a_profile_to_filter_the_774e72bf()}
    </p>
    <div className="mt-3 grid gap-1">
      <ProfileLens
        lens="all"
        label={m.default_all_applicable_checks_265e9cac()}
        active={lens === null}
        onLens={onLens}
      />
      {result.profiles.map((profile) => (
        <ProfileLens
          key={profile.id}
          lens={profile.id}
          label={profileLabel(profile.id)}
          active={lens === profile.id}
          disabled={!profile.available}
          score={profileScoreText(profile)}
          detail={profileDetailText(profile)}
          onLens={onLens}
        />
      ))}
    </div>
  </div>
);

/** `result_summary/1`. */
const ResultSummary = ({
  result,
  lens,
  onLens,
}: { readonly result: ResultView } & Pick<ResultProps, "lens" | "onLens">): ReactElement => (
  <section id="result-summary" aria-labelledby="result-summary-heading" className="space-y-4">
    <h2 id="result-summary-heading" className="text-editorial-heading text-xl">
      {m.default_result_summary_6e1e604a()}
    </h2>
    <ResultSummaryCard
      score={result.overall_score}
      bands={legacyScoreBands}
      grade={result.letter_grade}
      auditMode={result.audit_mode}
      coreScoring={result.core_scoring}
      passed={result.stats.passed}
      partial={result.stats.partial}
      failed={result.stats.failed}
      skipped={result.stats.skipped}
      methodology={m.default_methodology_version_cb8cac3d({ version: result.methodology_label })}
      wafContext={result.waf?.detected === true ? wafContext(result.waf.provider) : null}
      stages={result.stages}
      visualization={
        <RadarChart
          id="categories-radar"
          ariaLabel={m.default_interactive_radar_chart_b234e3fd()}
          weightLabel={m.default_weight_7846da2f().toLowerCase()}
          weightTooltipLabel={m.default_weight_7846da2f()}
          data={withBands(result.radar, legacyScoreBands)}
          showWeights={!result.audit_mode}
          height={420}
          className="mx-auto"
        />
      }
    />
    <ResultDisclosure
      id="readiness-profiles"
      icon="ph-funnel-bold"
      title={m.default_readiness_profiles_eea5d13d()}
      subtitle={profilesSubtitle(lens)}
      open={lens !== null}
      data-readiness-profiles=""
    >
      <MethodologyProfiles result={result} lens={lens} onLens={onLens} />
    </ResultDisclosure>
  </section>
);

const ActionRows = ({ actions }: { readonly actions: ReadonlyArray<ActionView> }): ReactElement => (
  <>
    {actions.map((action) => (
      <CheckpointRow
        key={`${action.category}-${action.id}`}
        id={`qw-${action.id}`}
        label={action.name}
        status={action.status}
        points={m.default_points_overall_pts_36cae256({ points: action.potential })}
        detail={action.details}
      >
        {action.recommendation !== null && (
          <RecommendationCard
            title={action.name}
            description={action.recommendation}
            priority={priorityOf(action.status)}
            why={action.why}
            codeExample={action.code_example}
            references={localizedReferences(action.references, getLocale())}
          />
        )}
      </CheckpointRow>
    ))}
  </>
);

/** `quick_wins_section/1`. */
const QuickWins = ({ result }: { readonly result: ResultView }): ReactElement | null => {
  if (result.quick_win_count === 0 || result.audit_mode) {
    return null;
  }
  const quickWins = result.actions.slice(0, result.quick_win_count);
  const more = result.actions.slice(result.quick_win_count);
  const install = (
    <SkillInstallCard variant="inline" platforms={skillPlatforms} category="quick_wins" />
  );
  return (
    <section id="quick-wins" className="space-y-4">
      <h2 className="text-editorial-heading text-xl">{m.default_action_plan_347f564c()}</h2>
      <ResultDisclosure
        id="quick-wins-card"
        icon="ph-lightning-bold"
        title={m.default_priority_actions_8c9a2ec0()}
        subtitle={m.default_prioritized_by_exact_impact_on_the_9ecf2914()}
        open
        className="[&>div]:p-0"
      >
        <div id="quick-wins-body">
          <ActionRows actions={quickWins} />
          {more.length > 0 ? (
            <Expandable
              id="quick-wins-more"
              className="border-t border-base-content/[0.07] [&>button]:pr-4"
              trigger={
                <span className="block px-4 py-3 text-sm font-semibold">
                  {m.default_show_all_count_actions_4502a71a({ count: result.actions.length })}
                </span>
              }
            >
              <ActionRows actions={more} />
              {install}
            </Expandable>
          ) : (
            install
          )}
        </div>
      </ResultDisclosure>
    </section>
  );
};

/** `waf_caveat/2`. */
const wafCaveat = (checkpoint: CheckpointView, waf: WafInfo | null): string | null =>
  waf?.detected === true && (checkpoint.status === "fail" || checkpoint.status === "partial")
    ? m.default_this_check_may_have_failed_because_5ecf6a39({ provider: waf.provider ?? "" })
    : null;

const CheckpointRows = ({
  checkpoints,
  waf,
  locale,
}: {
  readonly checkpoints: ReadonlyArray<CheckpointView>;
  readonly waf: WafInfo | null;
  readonly locale: string;
}): ReactElement => (
  <>
    {checkpoints.map((checkpoint) => {
      const caveat = wafCaveat(checkpoint, waf);
      return (
        <CheckpointRow
          key={checkpoint.id}
          id={`cp-${checkpoint.id}`}
          label={checkpoint.name}
          status={checkpoint.status}
          points={`${checkpoint.score}/${checkpoint.max_score}`}
          meta={scoreRoleLabel(checkpoint.score_role)}
          detail={checkpoint.details}
          data-score-role={checkpoint.score_role}
          data-reason-code={checkpoint.reason_code ?? undefined}
        >
          {checkpoint.recommendation !== null ? (
            <RecommendationCard
              title={checkpoint.name}
              description={checkpoint.recommendation}
              priority={priorityOf(checkpoint.status)}
              why={checkpoint.why}
              codeExample={checkpoint.code_example}
              references={localizedReferences(checkpoint.references, locale)}
            >
              {caveat !== null && (
                <p className="flex items-center gap-1.5 text-xs italic text-base-content/70">
                  <span className="ph-shield-warning-bold size-3 text-warning shrink-0" />
                  {caveat}
                </p>
              )}
            </RecommendationCard>
          ) : (
            (checkpoint.why !== null || checkpoint.references.length > 0) && (
              <CheckpointInsight
                why={checkpoint.why}
                references={localizedReferences(checkpoint.references, locale)}
              />
            )
          )}
          {checkpoint.reason_code !== null && (
            <p className="text-xs text-base-content/65" data-reason-code-text="">
              {m.web_reason_code_0b2e3864()}:{" "}
              <code className="font-mono">{checkpoint.reason_code}</code>
            </p>
          )}
          {checkpoint.chip !== null && (
            <CheckpointChips
              definition={{
                arPracticeIds: checkpoint.chip.ar_practice_ids,
                stage: checkpoint.chip.stage,
                strength: checkpoint.chip.strength,
                strengthSource: checkpoint.chip.strength_source,
                evidenceType: checkpoint.chip.evidence_type,
              }}
              aggregate={{ applicableFailRate: checkpoint.chip.fail_rate }}
              detailPath={`/${locale}/methodology/checkpoints/${checkpoint.chip.stable_id}`}
              checkpointName={checkpoint.name}
            />
          )}
        </CheckpointRow>
      );
    })}
  </>
);

const categoryKey = (
  uiKey: string,
): "discovery" | "search" | "semantics" | "protocols" | "security" | "training" => {
  switch (uiKey) {
    case "search":
    case "semantics":
    case "protocols":
    case "security":
    case "training":
      return uiKey;
    default:
      return "discovery";
  }
};

/** `category_result_section/1` under the active lens. */
const CategoryResult = ({
  category,
  lens,
  waf,
  locale,
  auditMode,
}: {
  readonly category: CategoryView;
  readonly lens: string;
  readonly waf: WafInfo | null;
  readonly locale: string;
  readonly auditMode: boolean;
}): ReactElement | null => {
  const figures = category.lenses[lens];
  if (figures === undefined) {
    return null;
  }
  const shown = new Set(figures.checkpoint_ids);
  const checkpoints = category.checkpoints.filter((checkpoint) => shown.has(checkpoint.id));
  return (
    <CategorySection
      id={`cat-${category.id}`}
      label={category.label}
      category={categoryKey(category.ui_key)}
      score={figures.display_score}
      bands={legacyScoreBands}
      weight={category.weight}
      state={m.default_not_assessed_0d1165e7()}
      failureSummary={categorySummary(figures)}
      subtitle={bonusSummary(figures)}
      open={auditMode}
    >
      {waf?.detected === true && (
        <div className="px-4 py-3 border-b border-base-content/5">
          <p className="flex items-center gap-1.5 text-xs text-base-content/70">
            <span className="ph-shield-warning-bold size-3.5 text-warning" />
            {m.default_scores_in_this_category_may_be_7160e634({ provider: waf.provider ?? "" })}
          </p>
        </div>
      )}
      <CheckpointRows checkpoints={checkpoints} waf={waf} locale={locale} />
      {figures.has_failures && (
        <SkillInstallCard variant="inline" platforms={skillPlatforms} category={category.id} />
      )}
    </CategorySection>
  );
};

/** `detailed_results_section/1`. The list of categories comes from the report. */
const DetailedResults = ({
  result,
  lens,
  locale,
}: { readonly result: ResultView } & Pick<ResultProps, "lens" | "locale">): ReactElement => (
  <section id="category-results" className="space-y-4">
    <DisplayHeading level="h2" size="sm" editorial>
      {m.default_detailed_results_a4a0be61()}
    </DisplayHeading>
    {result.categories.map((category) => (
      <CategoryResult
        key={category.id}
        category={category}
        lens={lens ?? "all"}
        waf={result.waf}
        locale={locale}
        auditMode={result.audit_mode}
      />
    ))}
  </section>
);

/**
 * `supplemental_evidence/1`, without the browser probe evidence: the browser
 * probe is removed, so the panel holds the training exposure only.
 */
const SupplementalEvidence = ({ result }: { readonly result: ResultView }): ReactElement | null => {
  const training = result.audit_mode ? null : result.training_exposure;
  if (training === null) {
    return null;
  }
  return (
    <section id="supplemental-evidence">
      <ResultDisclosure
        id="supplemental-evidence-disclosure"
        icon="ph-flask-bold"
        title={m.default_supplemental_evidence_6643cab2()}
        subtitle={m.web_ai_training_exposure_the_score_does_e9da636d()}
      >
        <TrainingExposurePanel checks={training.checks} summary={trainingSummary(training)} />
      </ResultDisclosure>
    </section>
  );
};

/** The report of the methodology before 2027-01. */
const EarlierReport = ({
  result,
  ...props
}: ResultProps & { readonly result: ResultView }): ReactElement => (
  <>
    <ReportHeader {...props} result={result} />
    <div className="content-product space-y-8 px-4 pb-8 sm:px-6 sm:pb-12">
      {props.notice}
      <ReportHistory fullScanScores={false} page={props.page} locale={props.locale} />
      <ResultSummary result={result} lens={props.lens} onLens={props.onLens} />
      <QuickWins result={result} />
      <DetailedResults result={result} lens={props.lens} locale={props.locale} />
      <SupplementalEvidence result={result} />
    </div>
  </>
);

/** `render_completed/1`. The header is open on the page wash, so each part sets its own width. */
export const CompletedResult = ({ result, ...props }: ResultProps): ReactElement => (
  <div id="completed-result">
    {"contract_version" in result ? (
      <ReportDetails {...props} report={result} />
    ) : (
      <EarlierReport {...props} result={result} />
    )}
    <div className="content-product px-4 pb-16 sm:px-6">
      <NextSteps
        page={props.page}
        result={result}
        locale={props.locale}
        site={props.site}
        leadState={props.leadState}
        className="mt-16 lg:mt-[88px]"
      />
    </div>
  </div>
);
