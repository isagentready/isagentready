/**
 * The result of a report of contract 4.0. A score in the high band starts with the checkpoints,
 * because little is left to fix. Another score starts with the score card and the fixes. Every
 * value comes from the view model.
 */
import { m } from "@isagentready/i18n";
import type { ScanPage } from "@isagentready/scan-page/model";
import type { ReactElement, ReactNode } from "react";
import { followCategory, useCheckpointView } from "./checkpoint-view.ts";
import type { ScanPageSite } from "./paths.ts";
import { DetailedResults } from "./report-checkpoints.tsx";
import { outcomeLabel, reportOutcome, type PageReport } from "./report-copy.ts";
import { isHighBand } from "./report-figures.ts";
import { ReportHeader } from "./report-header.tsx";
import { ReportHistory } from "./report-history.tsx";
import { ActionPlan } from "./report-plan.tsx";
import { Signals, signalsNote } from "./report-signals.tsx";
import type { RescanTarget } from "./rescan-form.tsx";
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
  rescan,
  onCategory,
}: {
  readonly report: PageReport;
  readonly headline: Headline;
  readonly compact: boolean;
  readonly page: ScanPage;
  readonly locale: string;
  readonly rescan: RescanTarget | null;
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
          rescan={rescan}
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

/** The report with the profiles that filter the checkpoints. The WebMCP Audit site has no filter. */
const profilesOf = (report: PageReport, site: ScanPageSite): PageReport | null =>
  site !== "webmcpaudit" && report.outcome.status === "scored" ? report : null;

/** The report of contract 4.0, from the header to the signals outside the score. */
export const ReportDetails = ({
  report,
  page,
  site,
  locale,
  lens,
  onLens,
  rescan,
  notice,
}: {
  readonly report: PageReport;
  readonly page: ScanPage;
  readonly site: ScanPageSite;
  readonly locale: string;
  readonly lens: string | null;
  readonly onLens: (lens: string | null) => void;
  readonly rescan: RescanTarget | null;
  readonly notice: ReactNode;
}): ReactElement => {
  const view = useCheckpointView(report, lens, onLens);
  const headline = headlineOf(report, site);
  const { score } = headline;
  const compact = score !== null && isHighBand(headline.grade);
  const onCategory = followCategory(view);
  const plan =
    report.outcome.status === "scored" ? (
      <ActionPlan report={report} showGain={headline.site} domain={page.domain} rescan={rescan} />
    ) : null;
  const results =
    report.outcome.status === "not_measurable" ? null : (
      <>
        <DetailedResults
          report={report}
          domain={page.domain}
          view={view}
          profiles={profilesOf(report, site)}
          className={compact ? "mt-4 lg:mt-[82px]" : "mt-12 lg:mt-[82px]"}
        />
        <Signals
          panels={report.panels}
          note={signalsNote(report.overall_score)}
          className="mt-16 lg:mt-[88px]"
        />
      </>
    );
  return (
    <>
      <ReportHeader
        page={page}
        result={report}
        locale={locale}
        site={site}
        rescan={rescan}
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
          rescan={rescan}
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
