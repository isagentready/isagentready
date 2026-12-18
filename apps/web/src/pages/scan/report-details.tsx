/**
 * The result of a report of contract 4.0. A score in the high band starts with the checkpoints,
 * because little is left to fix. Another score starts with the score card and the fixes. Every
 * value comes from the view model.
 */
import { m } from "@isagentready/i18n";
import type { ScanPage } from "@isagentready/scan-page/model";
import { useEffect, useEffectEvent, useState, type ReactElement, type ReactNode } from "react";
import type { ScanPageSite } from "./paths.ts";
import {
  DetailedResults,
  type CheckpointView,
  type ClearedFilter,
  type StatusFilter,
} from "./report-checkpoints.tsx";
import { outcomeLabel, reportOutcome, type PageReport } from "./report-copy.ts";
import { isHighBand } from "./report-figures.ts";
import { ReportHeader } from "./report-header.tsx";
import { ReportHistory } from "./report-history.tsx";
import { ActionPlan } from "./report-plan.tsx";
import { Signals } from "./report-signals.tsx";
import { ScoreBuild, ScoredSummary } from "./report-summary.tsx";
import { ScoreStrip, type Headline } from "./score-card.tsx";
import { UnscoredSummary } from "./unscored-report.tsx";

/** The headline score of the summary on IsAgentReady. */
const siteHeadline = (report: PageReport): Headline => ({
  label: m.web_headline_score_7c2475b1(),
  score: report.outcome.status === "scored" ? report.overall_score : null,
  grade: report.letter_grade,
  missing: outcomeLabel(report.outcome.status),
  site: true,
});

/** The Agent interfaces category as the score of the summary on WebMCP Audit. */
const interfacesHeadline = (report: PageReport): Headline => {
  const category = report.categories.find((item) => item.id === "agent_interfaces");
  const scored = category !== undefined && category.state === "scored";
  return {
    label: category?.label ?? m.web_headline_score_7c2475b1(),
    score: scored && report.outcome.status === "scored" ? category.percentage : null,
    grade: scored ? category.grade : null,
    missing: reportOutcome(report, "webmcpaudit"),
    site: false,
  };
};

const headlineOf = (report: PageReport, site: ScanPageSite): Headline =>
  site === "webmcpaudit" ? interfacesHeadline(report) : siteHeadline(report);

/** Opens an element and each disclosure around it. */
const openAround = (element: HTMLElement | null): void => {
  let current = element;
  while (current !== null) {
    if (current instanceof HTMLDetailsElement) {
      current.open = true;
    }
    current = current.parentElement;
  }
};

/**
 * Opens the section with the id, scrolls to it and moves the focus to its
 * summary. The URL fragment names the section. A second visit to the same
 * fragment works too, because the page does not wait for `hashchange`.
 */
const showSection = (id: string): void => {
  const section = document.getElementById(id);
  if (section === null) return;
  openAround(section);
  if (window.location.hash !== `#${id}`) window.history.pushState(null, "", `#${id}`);
  section.scrollIntoView({ block: "start" });
  section.querySelector("summary")?.focus({ preventScroll: true });
};

/** The checkpoint that the URL fragment names, when the result filter hides it. */
const hiddenCheckpoint = (report: PageReport, status: StatusFilter): ClearedFilter | null => {
  const id = window.location.hash.slice(1);
  if (status === "all" || !id.startsWith("cp-") || document.getElementById(id) !== null) {
    return null;
  }
  const checkpoint = report.categories
    .flatMap((category) => category.checkpoints)
    .find((item) => `cp-${item.checkpoint_id}` === id);
  return checkpoint === undefined ? null : { checkpoint: checkpoint.checkpoint_id, filter: status };
};

/** The filters on the checkpoints. A link to a hidden checkpoint clears the result filter. */
const useCheckpointView = (
  report: PageReport,
  lens: string | null,
  onLens: (lens: string | null) => void,
): CheckpointView => {
  const [filter, setFilter] = useState<{
    readonly status: StatusFilter;
    readonly cleared: ClearedFilter | null;
  }>({ status: "all", cleared: null });
  const openFragment = useEffectEvent((): void => {
    const cleared = hiddenCheckpoint(report, filter.status);
    if (cleared !== null) {
      setFilter({ status: "all", cleared });
      window.setTimeout(() => showSection(`cp-${cleared.checkpoint}`), 0);
      return;
    }
    const id = window.location.hash.slice(1);
    openAround(id === "" ? null : document.getElementById(id));
  });
  useEffect(() => {
    const open = (): void => openFragment();
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return {
    lens,
    onLens,
    status: filter.status,
    onStatus: (status) => setFilter({ status, cleared: null }),
    cleared: filter.cleared,
  };
};

/**
 * Follows the link of a category tile. When a filter hides the category, the page removes the
 * filters and moves to the category after the sections render again.
 */
const followCategory =
  (view: CheckpointView) =>
  (href: string): boolean => {
    const id = href.slice(1);
    if (document.getElementById(id) !== null) {
      showSection(id);
      return true;
    }
    if (view.lens === null && view.status === "all") return false;
    view.onLens(null);
    view.onStatus("all");
    window.setTimeout(() => showSection(id), 0);
    return true;
  };

/** The space below the header: the score strip needs none, the outcome without a score the most. */
const summarySpace = (score: number | null, compact: boolean): string | undefined => {
  if (score === null) return "pt-4 sm:pt-10";
  return compact ? undefined : "sm:pt-2";
};

const gateState = ({ access_gate: gate }: PageReport): string =>
  gate.passed === false ? (gate.blocker?.reason ?? "failed") : "passed";

/** The first section: the score card, or the outcome. The header strip already shows a high score. */
const ResultSummary = ({
  report,
  headline,
  compact,
  page,
  locale,
  rescanAction,
  onCategory,
}: {
  readonly report: PageReport;
  readonly headline: Headline;
  readonly compact: boolean;
  readonly page: ScanPage;
  readonly locale: string;
  readonly rescanAction: string | null;
  readonly onCategory: (href: string) => boolean;
}): ReactElement => {
  const { score } = headline;
  return (
    <section
      id="result-summary"
      aria-labelledby="result-summary-heading"
      data-report-outcome={report.outcome.status}
      data-access-gate={gateState(report)}
      className={summarySpace(score, compact)}
    >
      <h2 id="result-summary-heading" className="sr-only">
        {m.default_result_summary_6e1e604a()}
      </h2>
      {score === null && (
        <UnscoredSummary
          report={report}
          headline={headline}
          page={page}
          rescanAction={rescanAction}
          locale={locale}
        />
      )}
      {score !== null && !compact && (
        <ScoredSummary
          report={report}
          headline={headline}
          score={score}
          page={page}
          locale={locale}
          onCategory={onCategory}
        />
      )}
    </section>
  );
};

/** The report of contract 4.0, from the header to the signals outside the score. */
export const ReportDetails = ({
  report,
  page,
  site,
  locale,
  lens,
  onLens,
  rescanAction,
  notice,
}: {
  readonly report: PageReport;
  readonly page: ScanPage;
  readonly site: ScanPageSite;
  readonly locale: string;
  readonly lens: string | null;
  readonly onLens: (lens: string | null) => void;
  readonly rescanAction: string | null;
  readonly notice: ReactNode;
}): ReactElement => {
  const view = useCheckpointView(report, lens, onLens);
  const headline = headlineOf(report, site);
  const { score } = headline;
  const compact = score !== null && isHighBand(headline.grade);
  const onCategory = followCategory(view);
  const plan =
    report.outcome.status === "scored" ? (
      <ActionPlan
        report={report}
        showGain={headline.site}
        domain={page.domain}
        rescanAction={rescanAction}
      />
    ) : null;
  const results =
    report.outcome.status === "not_measurable" ? null : (
      <>
        <DetailedResults
          report={report}
          domain={page.domain}
          view={view}
          showProfiles={site !== "webmcpaudit"}
          className={compact ? "mt-4 lg:mt-[82px]" : "mt-12 lg:mt-[82px]"}
        />
        <Signals report={report} className="mt-16 lg:mt-[88px]" />
      </>
    );
  return (
    <>
      <ReportHeader
        page={page}
        result={report}
        locale={locale}
        site={site}
        rescanAction={rescanAction}
        strip={
          compact ? (
            <ScoreStrip
              report={report}
              headline={headline}
              score={score}
              position={page.position}
            />
          ) : null
        }
      />
      <div className="content-product px-4 sm:px-6">
        {notice}
        <ResultSummary
          report={report}
          headline={headline}
          compact={compact}
          page={page}
          locale={locale}
          rescanAction={rescanAction}
          onCategory={onCategory}
        />
        {compact ? (
          <>
            {results}
            {plan}
            {headline.site && (
              <ScoreBuild
                report={report}
                score={score}
                open={false}
                onCategory={onCategory}
                className="mt-4"
              />
            )}
          </>
        ) : (
          <>
            {plan}
            {results}
          </>
        )}
        <ReportHistory
          fullScanScores={site === "webmcpaudit"}
          page={page}
          locale={locale}
          className={compact ? "mt-4" : "mt-8"}
        />
      </div>
    </>
  );
};
