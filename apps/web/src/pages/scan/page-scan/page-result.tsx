/** The page of a completed page scan, from the header to the exports. */
import { m } from "@isagentready/i18n";
import type { PageReportView, PageScanView } from "@isagentready/scan-page/page-scan";
import { useState, type ReactElement, type ReactNode } from "react";
import { followCategory, useCheckpointView } from "../checkpoint-view.ts";
import { DetailedResults } from "../report-checkpoints.tsx";
import { ActionPlan } from "../report-plan.tsx";
import { Signals } from "../report-signals.tsx";
import type { RescanTarget } from "../rescan-form.tsx";
import { PageHeader } from "./page-header.tsx";
import { PageHistory } from "./page-history.tsx";
import { PageNextSteps } from "./page-next-steps.tsx";
import { PageOutcome } from "./page-outcome.tsx";
import { PageSummary, SiteCard } from "./page-summary.tsx";

/** The fixes, every checkpoint and the signals of a page that the scanner read. */
const Results = ({
  report,
  domain,
  rescan,
  view,
}: {
  readonly report: PageReportView;
  readonly domain: string;
  readonly rescan: RescanTarget;
  readonly view: ReturnType<typeof useCheckpointView>;
}): ReactElement => (
  <>
    <ActionPlan
      report={{ ...report, grade_bands: [] }}
      showGain={report.page_score !== null}
      domain={domain}
      rescan={rescan}
    />
    <DetailedResults
      report={report}
      profiles={null}
      domain={domain}
      view={view}
      className="mt-12 lg:mt-[82px]"
    />
    <Signals
      panels={report.panels}
      note={m.web_they_help_you_plan_ahead_and_b2d19234()}
      className="mt-16 lg:mt-[88px]"
    />
  </>
);

/** The access gate stopped the scan for a reason that the site can fix. A wrong URL is not one. */
const canFixGate = ({ access_gate: gate }: PageReportView): boolean =>
  gate !== null && gate.remedy.id !== "check_url";

export const PageResult = ({
  page,
  report,
  locale,
  rescan,
  notice,
}: {
  readonly page: PageScanView;
  readonly report: PageReportView;
  readonly locale: string;
  readonly rescan: RescanTarget;
  readonly notice: ReactNode;
}): ReactElement => {
  const [lens, setLens] = useState<string | null>(null);
  const view = useCheckpointView(report, lens, setLens);
  const measured = report.outcome.status !== "not_measurable";
  return (
    <div id="completed-result">
      <PageHeader page={page} locale={locale} rescan={rescan} />
      <div className="content-product px-4 pb-16 sm:px-6">
        {notice}
        <section
          id="result-summary"
          aria-labelledby="result-summary-heading"
          data-report-outcome={report.outcome.status}
        >
          <h2 id="result-summary-heading" className="sr-only">
            {m.default_result_summary_6e1e604a()}
          </h2>
          {report.outcome.status === "scored" ? (
            <PageSummary report={report} onFollow={followCategory(view)} />
          ) : (
            <PageOutcome
              report={report}
              rescan={rescan}
              completedAt={page.scan.completed_at}
              locale={locale}
            />
          )}
        </section>
        <div className="mt-6">
          <SiteCard page={page} site={report.site} locale={locale} />
        </div>
        {measured && <Results report={report} domain={page.domain} rescan={rescan} view={view} />}
        <PageHistory page={page} locale={locale} />
        <PageNextSteps
          page={page}
          prompt={report.issues.length > 0 || canFixGate(report)}
          locale={locale}
        />
      </div>
    </div>
  );
};
