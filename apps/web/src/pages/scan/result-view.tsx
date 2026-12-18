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
  ComparisonView,
  ResultView,
  ScanPage,
  WafInfo,
} from "@isagentready/scan-page/model";
import { Badge } from "@isagentready/ui/atoms/badge";
import { CodeBlock } from "@isagentready/ui/atoms/code-block";
import { CompanyBadge } from "@isagentready/ui/atoms/company-badge";
import { CopyButton } from "@isagentready/ui/atoms/copy-button";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { Expandable } from "@isagentready/ui/atoms/expandable";
import { Eyebrow } from "@isagentready/ui/atoms/eyebrow";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { RadarChart } from "@isagentready/ui/charts";
import { Button } from "@isagentready/ui/core/button";
import { AsyncCopyButton } from "@isagentready/ui/core/async-copy-button";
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
import { ShareMenu } from "@isagentready/ui/features/share-buttons";
import { TrainingExposurePanel } from "@isagentready/ui/features/training-exposure-panel";
import { scoreColor } from "@isagentready/ui/helpers";
import { Fragment, useState, type ReactElement } from "react";
import type { LeadFormState } from "./lead-form.tsx";
import { mcpPlatforms, skillPlatforms } from "../../shell/dev-tools.ts";
import {
  bonusSummary,
  categorySummary,
  comparisonUnavailable,
  priorityOf,
  profileDetailText,
  profileLabel,
  profileScoreText,
  profilesSubtitle,
  scoreRoleLabel,
  signedDelta,
  trainingSummary,
  wafContext,
} from "./copy.ts";
import { ReportDetails } from "./report-details.tsx";
import { reportGradeBand, reportOutcome, type PageReport } from "./report-copy.ts";
import { ExportSection } from "./export-section.tsx";
import { LeadForm } from "./lead-form.tsx";
import {
  badgeUrl,
  comparisonHref,
  isoTime,
  latestPath,
  scanDate,
  scanClock,
  scanTime,
  scanUrl,
  shareTitle,
  snapshotPath,
} from "./paths.ts";
import { localizedReferences, type ScanPageSite } from "./paths.ts";

/** Joins the class names that are set. */
const cx = (...names: ReadonlyArray<string | false | null | undefined>): string =>
  names.filter((name) => typeof name === "string" && name !== "").join(" ");

type ResultProps = {
  readonly page: ScanPage;
  readonly result: ResultView | PageReport;
  readonly locale: string;
  readonly site: ScanPageSite;
  /** The profile lens, or `null` for all applicable checks. */
  readonly lens: string | null;
  readonly onLens: (lens: string | null) => void;
  /** The rescan form posts to this action. `null` on a snapshot. */
  readonly rescanAction: string | null;
  /** The outcome of a report form post without JavaScript. */
  readonly leadState?: LeadFormState | undefined;
};

/**
 * A domain with a line break opportunity after each dot. A narrow screen
 * breaks the domain at a label, never with a hyphen inside a label.
 */
const DomainText = ({ domain }: { readonly domain: string }): ReactElement => (
  <>
    {domain.split(".").map((label, index) => (
      <Fragment key={`${index}-${label}`}>
        {index > 0 && "."}
        {index > 0 && <wbr />}
        {label}
      </Fragment>
    ))}
  </>
);

/** The metadata line below the report title. */
const headerMeta = (page: ScanPage, result: ResultProps["result"]): string => {
  const completedAt = page.scan.completed_at;
  const date = completedAt === null ? null : scanDate(completedAt);
  const clock = completedAt === null ? null : scanClock(completedAt);
  const version = "contract_version" in result ? `Report ${result.contract_version}` : null;
  const methodology =
    "methodology_version" in result ? result.methodology_version : result.methodology_label;
  return [
    `Homepage https://${page.domain}/`,
    date === null ? null : `scanned ${date}${clock === null ? "" : ` at ${clock}`}`,
    version,
    `methodology ${methodology}`,
  ]
    .filter((part): part is string => part !== null)
    .join(", ")
    .concat(".");
};

/** `completed_header/1`. */
const CompletedHeader = ({
  page,
  result,
  locale,
  site,
  rescanAction,
}: ResultProps): ReactElement => (
  <div className="space-y-5">
    <div className="flex flex-wrap items-start gap-x-4 gap-y-4">
      <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
        <CompanyBadge url={`https://${page.domain}`} name={page.domain} size="lg" />
        <div className="flex min-w-0 items-center gap-1">
          <h1 className="min-w-0 hyphens-none wrap-anywhere text-score text-[34px] leading-[95%] tracking-[-0.03em] text-base-content sm:text-[64px]">
            <span id="result-heading" tabIndex={-1} className="outline-none">
              <DomainText domain={page.domain} />
            </span>
          </h1>
          <a
            href={`https://${page.domain}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-base-content/65 transition-colors hover:bg-base-content/[0.06] hover:text-base-content focus-visible:outline-2 focus-visible:outline-focus-ring"
            title={m.default_visit_domain_fad5e761({ domain: page.domain })}
            aria-label={m.default_visit_domain_fad5e761({ domain: page.domain })}
          >
            <span className="ph-arrow-square-out-bold size-5" aria-hidden="true" />
          </a>
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {site !== "webmcpaudit" && (
          <Button
            href={`/${locale}/compare/${page.domain}`}
            variant="outline"
            icon="ph-arrows-left-right-bold"
            size="sm"
            className="min-h-11 border-base-content/20 bg-base-200 text-base-content hover:bg-base-300"
          >
            {m.default_compare_d78c5032()}
          </Button>
        )}
        {rescanAction !== null && (
          <form action={rescanAction} method="post" data-rescan-form="">
            <input type="hidden" name="scan[url]" value={page.domain} />
            <input type="hidden" name="rescan" value="1" />
            <Button
              type="submit"
              variant="outline"
              icon="ph-arrow-clockwise-bold"
              size="sm"
              className="min-h-11 border-base-content/20 bg-base-200 text-base-content hover:bg-base-300"
            >
              {m.default_rescan_d0e12027()}
            </Button>
          </form>
        )}
        <ShareMenu
          label={m.web_share_cb5b3d6a()}
          url={scanUrl(site, locale, page.domain, page.snapshot ? page.scan.id : null)}
          title={
            "headline" in result
              ? shareTitle(page.domain, result)
              : `${page.domain} · ${reportOutcome(result, site)}`
          }
          actionClass="scan-result-icon-action min-h-11 min-w-11"
          className="[&>summary]:border-ink [&>summary]:bg-ink [&>summary]:text-ink-content [&>summary]:hover:bg-ink/90"
        />
      </div>
    </div>
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-0 text-sm leading-6 text-base-content/65 sm:pl-[64px]">
      <span className="ph-globe-bold size-4 shrink-0" aria-hidden="true" />
      <span>{headerMeta(page, result)}</span>
    </p>
  </div>
);

const historyTone = (id: string, current: string, compareTo: string | null): string => {
  if (id === current) {
    return "border-primary/30 bg-primary/[0.06]";
  }
  return id === compareTo
    ? "border-base-content/25 bg-base-content/[0.04]"
    : "border-base-content/10";
};

type HistoryEntry = ScanPage["history"][number];

const historyScoreColor = (entry: HistoryEntry): string | null => {
  const band = reportGradeBand(entry.report_grade);
  return band === undefined
    ? scoreColor(entry.overall_score)
    : { green: "text-success", orange: "text-warning", red: "text-error" }[band];
};

/** The link of one history entry to its snapshot. */
const HistoryLink = ({
  entry,
  page,
  locale,
}: {
  readonly entry: HistoryEntry;
  readonly page: ScanPage;
  readonly locale: string;
}): ReactElement => (
  <a
    href={snapshotPath(locale, page.domain, entry.id)}
    aria-current={entry.id === page.scan.id ? "page" : undefined}
    className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg px-2.5 py-1.5 hover:bg-base-content/[0.04]"
  >
    <time
      className="flex min-w-0 flex-1 flex-col leading-tight"
      dateTime={isoTime(entry.completed_at) ?? undefined}
    >
      <span className="font-medium">{scanDate(entry.completed_at)}</span>
      <span className="text-xs text-base-content/65">{scanClock(entry.completed_at)}</span>
    </time>
    <span className={cx("shrink-0 font-bold tabular-nums", historyScoreColor(entry))}>
      {entry.overall_score === null
        ? m.default_score_unavailable_ec5089d1()
        : `${entry.overall_score}/100`}
    </span>
  </a>
);

/** The badge of the current scan, or the compare action of another scan. */
const HistoryAction = ({
  entry,
  page,
  locale,
}: {
  readonly entry: HistoryEntry;
  readonly page: ScanPage;
  readonly locale: string;
}): ReactElement => {
  if (entry.id === page.scan.id) {
    return (
      <Badge variant="subtle" size="sm" className="mr-1.5 shrink-0">
        {m.default_current_69706c1c()}
      </Badge>
    );
  }
  const compared = entry.id === page.compare_to;
  const href = compared
    ? page.snapshot
      ? snapshotPath(locale, page.domain, page.scan.id)
      : latestPath(locale, page.domain)
    : comparisonHref(locale, page.domain, page.scan.id, page.snapshot, entry.id);
  return (
    <Button
      href={href}
      variant={compared ? "outline" : "ghost"}
      size="sm"
      icon="ph-arrows-left-right-bold"
      aria-current={compared ? "true" : undefined}
      className="min-h-11 shrink-0 font-semibold"
    >
      {compared ? m.default_comparing_20b329f5() : m.default_compare_d78c5032()}
    </Button>
  );
};

/** One entry of `history_entries/1`. */
const HistoryRow = ({
  entry,
  page,
  locale,
}: {
  readonly entry: HistoryEntry;
  readonly page: ScanPage;
  readonly locale: string;
}): ReactElement => (
  <div
    data-current-scan={entry.id === page.scan.id ? "true" : undefined}
    data-compared-scan={entry.id === page.compare_to ? "true" : undefined}
    className={cx(
      "flex min-w-0 items-center gap-1 rounded-xl border p-1 text-sm transition-colors",
      historyTone(entry.id, page.scan.id, page.compare_to),
    )}
  >
    <HistoryLink entry={entry} page={page} locale={locale} />
    <HistoryAction entry={entry} page={page} locale={locale} />
  </div>
);

/** `history_entries/1`. */
const HistoryEntries = ({
  page,
  locale,
}: {
  readonly page: ScanPage;
  readonly locale: string;
}): ReactElement => (
  <div
    data-scan-history-entries=""
    className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3"
  >
    {page.history.map((entry) => (
      <HistoryRow key={entry.id} entry={entry} page={page} locale={locale} />
    ))}
  </div>
);

const ComparisonCheckpoint = ({
  id,
  name,
}: {
  readonly id: string;
  readonly name: string | null;
}): ReactElement => (
  <span className="flex gap-2">
    <span className="shrink-0 font-mono text-xs leading-5 text-base-content/65">{id}</span>
    {name !== null && <span>{name}</span>}
  </span>
);

const ChangeList = ({
  items,
}: {
  readonly items: ReadonlyArray<{ readonly id: string; readonly name: string | null }>;
}): ReactElement => (
  <ul className="mt-2 space-y-1 text-sm">
    {items.map((item) => (
      <li key={item.id}>
        <ComparisonCheckpoint id={item.id} name={item.name} />
      </li>
    ))}
    {items.length === 0 && <li className="text-base-content/70">{m.default_none_8287dd25()}</li>}
  </ul>
);

/** `scan_comparison/1`. */
const ScanComparison = ({ comparison }: { readonly comparison: ComparisonView }): ReactElement => {
  if (!comparison.comparable) {
    return (
      <div
        id="scan-comparison"
        className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-base-content/10 bg-base-content/[0.03] px-3 py-2 text-sm"
      >
        <span className="ph-arrows-left-right-bold size-4" aria-hidden="true" />
        <span className="font-semibold">{m.default_changes_since_selected_scan_548ad9fc()}</span>
        <span className="ml-auto text-base-content/70">
          {comparisonUnavailable(comparison.reason)}
        </span>
      </div>
    );
  }
  return (
    <details
      id="scan-comparison"
      open
      className="result-disclosure overflow-hidden rounded-xl border border-base-content/10 bg-base-content/[0.03]"
    >
      <summary className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-focus-ring">
        <span className="ph-arrows-left-right-bold size-4" aria-hidden="true" />
        <span className="font-semibold">{m.default_changes_since_selected_scan_548ad9fc()}</span>
        <span className="ml-auto font-bold">
          {m.default_score_change_delta_c3605196({
            delta: signedDelta(comparison.overall_score_delta),
          })}
        </span>
        <span
          className="result-disclosure-caret ph-caret-down size-3.5 shrink-0 opacity-40 transition-transform duration-200"
          aria-hidden="true"
        />
      </summary>
      <div className="grid gap-4 border-t border-base-content/10 p-4 md:grid-cols-3">
        <div>
          <Eyebrow tone="success">{m.default_resolved_f42882fb()}</Eyebrow>
          <ChangeList items={comparison.resolved} />
        </div>
        <div>
          <Eyebrow tone="error">{m.default_new_issues_de86061d()}</Eyebrow>
          <ChangeList items={comparison.new_issues} />
        </div>
        <div>
          <Eyebrow tone="muted">{m.default_category_changes_76dc73fa()}</Eyebrow>
          <ul className="mt-2 space-y-1 text-sm">
            {comparison.category_deltas.map((delta) => (
              <li key={delta.id} className="flex justify-between gap-3">
                <span>{delta.label}</span>
                <span className="font-bold tabular-nums">{signedDelta(delta.delta)}</span>
              </li>
            ))}
            {comparison.category_deltas.length === 0 && (
              <li className="text-base-content/70">{m.default_none_8287dd25()}</li>
            )}
          </ul>
        </div>
      </div>
    </details>
  );
};

/** `report_history/1`. */
const ReportHistory = ({
  fullScanScores,
  page,
  locale,
}: {
  readonly page: ScanPage;
  readonly locale: string;
  readonly fullScanScores: boolean;
}): ReactElement => (
  <section id="scan-history" className="space-y-3">
    <ResultDisclosure
      id="scan-history-disclosure"
      icon="ph-clock-counter-clockwise-bold"
      title={m.default_scan_history_92cf851e()}
      subtitle={
        page.scan.completed_at === null
          ? null
          : m.default_scanned_time_5eb33f39({ time: scanTime(page.scan.completed_at) })
      }
      open={page.compare_to !== null}
      data-scan-history-layout="disclosure"
    >
      {fullScanScores && <p>{m.web_full_scan_score_4736e9ad()}</p>}
      <HistoryEntries page={page} locale={locale} />
    </ResultDisclosure>
    {page.comparison !== null && (
      <ScanComparison key={page.compare_to ?? "none"} comparison={page.comparison} />
    )}
  </section>
);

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
          data={result.radar}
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

/** `readiness_badge/1`. */
const ReadinessBadge = ({
  page,
  locale,
  site,
}: {
  readonly page: ScanPage;
  readonly locale: string;
  readonly site: ScanPageSite;
}): ReactElement => {
  const badge = badgeUrl(site, page.domain);
  const link = scanUrl(site, locale, page.domain, null);
  return (
    <section id="readiness-badge">
      <ResultDisclosure
        icon="ph-seal-check-bold"
        title={m.default_add_this_badge_to_your_readme_63d4d861()}
        subtitle={m.default_show_the_latest_ranked_grade_and_1b9e26d6()}
      >
        <div className="space-y-4">
          <img
            src={`/badge/${page.domain}.svg`}
            alt={m.default_ai_readiness_badge_for_domain_707707a6({ domain: page.domain })}
            height="20"
            className="h-5 w-auto"
          />
          <p className="text-sm text-base-content/80">
            {m.default_the_badge_shows_the_grade_from_4b0c1476()}
          </p>
          <div className="[&>.code-block:last-child]:mb-0">
            <CodeBlock
              code={`[![AI-ready](${badge})](${link})`}
              language="plain"
              title="Markdown"
            />
            <CodeBlock
              code={`<a href="${link}"><img src="${badge}" alt="AI-ready"></a>`}
              language="html"
              title="HTML"
            />
          </div>
        </div>
      </ResultDisclosure>
    </section>
  );
};

type FindingPreview = {
  readonly id: string;
  readonly name: string;
  readonly status: "fail" | "partial";
};

/** The first failing or partial findings of the report, for the agent prompt. */
const topFindings = (result: ResultProps["result"]): ReadonlyArray<FindingPreview> => {
  if ("issues" in result) {
    return result.issues.slice(0, 3).map((issue) => ({
      id: issue.checkpoint_id,
      name: issue.name,
      status: issue.status,
    }));
  }
  return result.actions
    .flatMap((action) =>
      action.status === "fail" || action.status === "partial"
        ? [{ id: `qw-${action.id}`, name: action.name, status: action.status }]
        : [],
    )
    .slice(0, 3);
};

const AgentHero = ({
  page,
  findings,
}: {
  readonly page: ScanPage;
  readonly findings: ReadonlyArray<FindingPreview>;
}): ReactElement => {
  const [activePlatform, setActivePlatform] = useState(mcpPlatforms[0]?.id ?? "claude");
  const title =
    findings.length > 0 ? "Let your agent fix the findings" : `Keep ${page.domain} agent-ready`;
  const prompt = `Fix the findings on ${page.domain}.`;
  return (
    <div className="grid grid-cols-1 gap-6 rounded-[20px] bg-ink p-7 text-ink-content sm:p-9 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex min-w-0 flex-col">
        <h3 className="font-display text-[28px] font-extrabold leading-[108%] tracking-[-0.025em] text-ink-content sm:text-[34px]">
          {title}
        </h3>
        <p className="mt-3 max-w-[520px] text-[15px] leading-[155%] text-ink-content/70">
          {
            "Connect IsAgentReady once. Your agent fixes each finding in your code, checks it, and asks for a rescan."
          }
        </p>
        <p className="mt-6 text-[15px] font-bold leading-5 text-ink-content">
          {"Connect IsAgentReady once"}
        </p>
        <div
          role="tablist"
          aria-label="Choose your MCP client"
          className="mt-2 flex items-center gap-5 border-b border-white/15"
        >
          {mcpPlatforms.map((platform) => {
            const active = platform.id === activePlatform;
            return (
              <button
                key={platform.id}
                type="button"
                role="tab"
                id={`agent-mcp-tab-${platform.id}`}
                aria-selected={active ? "true" : "false"}
                aria-controls={`agent-mcp-panel-${platform.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setActivePlatform(platform.id)}
                className={cx(
                  "inline-flex min-h-11 items-center border-b-2 pb-2 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring",
                  active
                    ? "border-brand-teal font-semibold text-ink-content"
                    : "border-transparent font-medium text-ink-content/65 hover:text-ink-content",
                )}
              >
                {platform.label}
              </button>
            );
          })}
        </div>
        {mcpPlatforms.map((platform) => (
          <div
            key={platform.id}
            id={`agent-mcp-panel-${platform.id}`}
            role="tabpanel"
            aria-labelledby={`agent-mcp-tab-${platform.id}`}
            hidden={platform.id !== activePlatform}
            className="mt-3 flex items-center gap-3 rounded-[12px] border border-white/10 bg-white/[0.07] py-2 pl-4 pr-2"
          >
            <code className="min-w-0 flex-1 overflow-x-auto whitespace-pre font-mono text-[13px] leading-5 text-ink-content">
              {platform.command}
            </code>
            <span className="shrink-0">
              <AsyncCopyButton
                load={() => Promise.resolve(platform.command)}
                success={m.default_copied_2afe717b()}
                failure={m.default_could_not_copy_f72dad12()}
                size="md"
              >
                {"Copy"}
              </AsyncCopyButton>
            </span>
          </div>
        ))}
        <p className="mt-6 text-[15px] font-bold leading-5 text-ink-content">
          {"Then ask your agent"}
        </p>
        <div className="mt-2 flex items-center gap-3 rounded-[12px] border border-white/15 py-2 pl-4 pr-2">
          <p className="min-w-0 flex-1 text-[17px] font-semibold leading-6 text-ink-content">
            {prompt}
          </p>
          <span className="shrink-0">
            <AsyncCopyButton
              load={() => Promise.resolve(prompt)}
              success={m.default_copied_2afe717b()}
              failure={m.default_could_not_copy_f72dad12()}
              size="md"
            >
              {"Copy"}
            </AsyncCopyButton>
          </span>
        </div>
      </div>
      <aside className="flex min-w-0 flex-col rounded-[16px] border border-white/10 bg-white/[0.04] p-5">
        <p className="text-[15px] font-bold leading-5 text-ink-content">
          {"What your agent reads from this report"}
        </p>
        <p className="mt-1 text-sm leading-5 text-ink-content/65">
          {"Each finding comes with fix steps, a code example and a read-only verify command."}
        </p>
        <div className="mt-3 flex flex-col border-t border-white/10">
          {findings.length > 0 ? (
            findings.map((finding) => (
              <div
                key={finding.id}
                className="flex items-baseline justify-between gap-3 border-b border-white/10 py-3"
              >
                <span className="text-sm font-semibold leading-5 text-ink-content">
                  {finding.name}
                </span>
                <span
                  className={cx(
                    "shrink-0 text-[13px] font-semibold leading-[18px]",
                    finding.status === "fail" ? "text-score-low" : "text-score-mid",
                  )}
                >
                  {finding.status === "fail" ? "Fail" : "Partial"}
                </span>
              </div>
            ))
          ) : (
            <p className="border-b border-white/10 py-3 text-sm leading-5 text-ink-content/65">
              {"No failing or partial findings on this scan."}
            </p>
          )}
        </div>
        <p className="mt-auto pt-5 font-mono text-xs leading-[18px] text-ink-content/65">
          {`get_scan_results({ domain: "${page.domain}", only_failing: true })`}
        </p>
      </aside>
    </div>
  );
};

/** `next_steps/1`. */
const NextSteps = ({ page, result, locale, site, leadState }: ResultProps): ReactElement => {
  const showDevTools =
    "issues" in result
      ? result.issues.length > 0 || result.outcome.status === "not_measurable"
      : result.failing_categories.length > 0;
  const findings = topFindings(result);
  const skillsCommand = skillPlatforms[0]?.command ?? "";
  return (
    <section
      id="next-steps"
      data-paper-section="aU5K"
      aria-labelledby="next-steps-heading"
      className="space-y-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <h2
          id="next-steps-heading"
          className="font-display text-[28px] font-extrabold leading-[105%] tracking-[-0.02em] text-base-content sm:text-[40px]"
        >
          {m.default_next_steps_94bfe0ed()}
        </h2>
        <p className="max-w-[380px] text-[15px] leading-[155%] text-muted">
          {
            "Let your coding assistant fix what is left. It reads this report itself, so it always works from the latest scan."
          }
        </p>
      </div>
      {showDevTools && (
        <div className="grid grid-cols-1 items-start gap-4">
          <section id="developer-remediation">
            <AgentHero page={page} findings={findings} />
          </section>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-1.5 rounded-[20px] border border-border bg-base-200 p-5">
          <h3 className="text-base font-bold leading-[22px] text-base-content">
            {"Prefer skills?"}
          </h3>
          <p className="text-sm leading-[150%] text-muted">
            {"Install the IsAgentReady skills in Claude Code, Copilot or Codex."}
          </p>
          <div className="mt-1 flex items-center gap-2 rounded-[12px] border border-border bg-base-100 px-3 py-2">
            <code className="min-w-0 flex-1 overflow-x-auto whitespace-pre font-mono text-xs leading-[18px] text-base-content">
              {skillsCommand}
            </code>
            <CopyButton text={skillsCommand} size="sm" variant="subtle" className="shrink-0" />
          </div>
        </div>
        <div className="flex flex-col gap-1.5 rounded-[20px] border border-border bg-base-200 p-5">
          <h3 className="text-base font-bold leading-[22px] text-base-content">
            {"No MCP client?"}
          </h3>
          <p className="text-sm leading-[150%] text-muted">
            {"Copy a one-off prompt with the findings. It does not update after a rescan."}
          </p>
          <div className="mt-2">
            <ExportSection page={page} locale={locale} site={site} />
          </div>
        </div>
        <div className="flex flex-col gap-1.5 rounded-[20px] border border-border bg-base-200 p-5">
          <h3 className="text-base font-bold leading-[22px] text-base-content">
            {"Share the result"}
          </h3>
          <p className="text-sm leading-[150%] text-muted">
            {"Get the PDF report by email, or add the readiness badge to your README."}
          </p>
          <div className="mt-2 space-y-3">
            <section id="detailed-report-request" className="report-request-section">
              <ResultDisclosure
                icon="ph-file-pdf-bold"
                title={m.default_request_a_detailed_report_2ae6a809()}
                subtitle={m.default_optional_follow_up_with_a_personalized_6260e32b()}
                open={leadState !== undefined}
              >
                <LeadForm
                  scanId={page.scan.id}
                  domain={page.domain}
                  locale={locale}
                  site={site}
                  initial={leadState}
                />
              </ResultDisclosure>
            </section>
            {page.badge_available && site !== "webmcpaudit" && (
              <ReadinessBadge page={page} locale={locale} site={site} />
            )}
          </div>
        </div>
      </div>
      <div className="space-y-2">
        {"contract_version" in result && !page.snapshot && (
          <p className="px-1 text-sm">
            <TextLink
              href={`/api/v2/scans/${page.domain}/report?locale=${locale}`}
              type="application/json"
              icon="ph-download-simple-bold"
              title={m.web_report_contract_version_8b594908({ version: result.contract_version })}
              className="min-h-6"
            >
              {m.web_download_the_report_as_json_f0dbece4()}
            </TextLink>
          </p>
        )}
        {site !== "webmcpaudit" && (
          <p id="site-audit-link" className="px-1 text-sm">
            <TextLink
              href={`/${locale}/audits`}
              trailingIcon="ph-arrow-right-bold"
              className="min-h-6"
            >
              {m.default_audit_more_pages_with_a_site_3e0a0272()}
            </TextLink>
          </p>
        )}
      </div>
    </section>
  );
};

/** `render_completed/1`. A report of contract 4.0 shows the scan history below the summary. */
export const CompletedResult = (props: ResultProps): ReactElement => {
  const history = (
    <ReportHistory
      fullScanScores={props.site === "webmcpaudit" && "contract_version" in props.result}
      page={props.page}
      locale={props.locale}
    />
  );
  return (
    <div id="completed-result" className="space-y-8">
      {"contract_version" in props.result ? (
        <>
          <header
            id="result-header"
            data-paper-section="a47S"
            className="paper-hero-wash space-y-4 rounded-[28px] border border-border px-5 py-7 sm:px-9 sm:py-9"
          >
            <CompletedHeader {...props} />
          </header>
          <ReportDetails
            report={props.result}
            site={props.site}
            locale={props.locale}
            domain={props.page.domain}
            lens={props.lens}
            onLens={props.onLens}
            rescanAction={props.rescanAction}
            history={history}
          />
        </>
      ) : (
        <>
          <header id="result-header" className="space-y-4">
            <CompletedHeader {...props} />
            {history}
          </header>
          <ResultSummary result={props.result} lens={props.lens} onLens={props.onLens} />
          <QuickWins result={props.result} />
          <DetailedResults result={props.result} lens={props.lens} locale={props.locale} />
          <SupplementalEvidence result={props.result} />
        </>
      )}
      <NextSteps {...props} />
    </div>
  );
};
