/**
 * The page of one page scan (docs/architecture/page-scans.md, "The page scan route"). The status
 * of the scan selects the view. The path of the page is text of a visitor and can hold a token:
 * it shows only in the body, never in a title, a link of this site or a usage event.
 */
import { m } from "@isagentready/i18n";
import type { PageScanView } from "@isagentready/scan-page/page-scan";
import { Button } from "@isagentready/ui/core/button";
import { EmptyState } from "@isagentready/ui/features/empty-state";
import { useState, type ReactElement, type ReactNode } from "react";
import { arrivalText, useArrival } from "../arrival.ts";
import { FailedView } from "../failed-view.tsx";
import { pageScanPath } from "../paths.ts";
import { scanMoment } from "../report-figures.ts";
import { RescanForm, type RescanTarget } from "../rescan-form.tsx";
import { narrowState, RescanFlash, type RescanNotice, type ScanPost } from "../scan-page.tsx";
import { pollPageScanState } from "../server-functions.ts";
import { ProgressCard, progressHeading } from "../state-views.tsx";
import { PageKind } from "./page-kind.tsx";
import { PageResult } from "./page-result.tsx";
import { PathText } from "./path-text.tsx";

type PageScanPageProps = {
  readonly page: PageScanView;
  readonly locale: string;
  readonly post: ScanPost | null;
  /** A start of this page scan gave the stored result, because the result is recent. */
  readonly repeated: boolean;
};

const ScanningPage = ({
  page,
  onTerminal,
}: {
  readonly page: PageScanView;
  readonly onTerminal: Parameters<typeof ProgressCard>[0]["onTerminal"];
}): ReactElement => (
  <ProgressCard
    scan={page.scan}
    queuePosition={0}
    stepSet="page"
    pollState={pollPageScanState}
    onTerminal={onTerminal}
    heading={
      <>
        <PageKind className="mb-3 sm:mb-0" />
        <h1 className={progressHeading}>{m.web_scanning_this_page_509a1563()}</h1>
        <p
          className="mt-3 font-mono text-[15px] leading-[150%] text-base-content"
          data-page-path=""
        >
          <PathText path={page.target.url_text} />
        </p>
      </>
    }
    intro={m.web_we_fetch_this_page_the_way_9a7a2e6f()}
  />
);

const ScanMoment = ({
  completedAt,
}: {
  readonly completedAt: string | null;
}): ReactElement | null => {
  const moment = scanMoment(completedAt);
  return moment === null ? null : (
    <p className="text-[13px] leading-[18px] text-muted">
      {m.web_scanned_date_at_time_19ac3947({ date: moment.day, time: moment.time })}
    </p>
  );
};

/** A completed scan whose stored result does not decode. */
const UnreadableResult = ({
  page,
  rescan,
}: {
  readonly page: PageScanView;
  readonly rescan: RescanTarget;
}): ReactElement => (
  <EmptyState
    icon="ph-warning-bold"
    editorial
    headingLevel="h1"
    title={m.web_we_cannot_read_this_result_30e5df1b()}
    description={
      page.recent
        ? m.web_the_scan_completed_but_its_stored_d3801403()
        : m.web_the_scan_completed_but_its_stored_107cc798()
    }
  >
    <div className="mb-6 flex flex-col items-center gap-3">
      <PageKind />
      <p className="max-w-[640px] font-mono text-sm leading-[150%] text-base-content">
        <PathText path={page.target.url_text} />
      </p>
      <ScanMoment completedAt={page.scan.completed_at} />
    </div>
    {/* A start inside the cooldown gives this same result, so the button waits. */}
    {!page.recent && (
      <RescanForm target={rescan}>
        <Button type="submit" variant="primary" icon="ph-arrow-clockwise-bold" className="min-h-11">
          {m.web_scan_the_page_again_14632d38()}
        </Button>
      </RescanForm>
    )}
  </EmptyState>
);

const FinishedPage = ({
  page,
  locale,
  notice,
}: Pick<PageScanPageProps, "page" | "locale"> & { readonly notice: ReactNode }): ReactElement => {
  const rescan: RescanTarget = {
    action: pageScanPath(locale, page.domain, page.scan.id),
    url: page.target.url,
    page: true,
  };
  if (page.scan.status === "completed" && page.report !== null) {
    return (
      <PageResult
        page={page}
        report={page.report}
        locale={locale}
        rescan={rescan}
        notice={notice}
      />
    );
  }
  return (
    <div className={narrowState}>
      {notice}
      {page.scan.status === "completed" ? (
        // The focus of a visitor who watched the scan moves here, as it does to a result.
        <div id="result-heading" tabIndex={-1} className="outline-none">
          <UnreadableResult page={page} rescan={rescan} />
        </div>
      ) : (
        <FailedView page={page} pageUrl={page.target.url_text} rescan={rescan} locale={locale} />
      )}
    </div>
  );
};

/** The text for a screen reader when the scan ends. The result can turn out to be unreadable. */
const endText = (page: PageScanView, arrival: Parameters<typeof arrivalText>[0]): string => {
  if (arrival !== "completed") {
    return arrivalText(arrival);
  }
  if (page.scan.status !== "completed") {
    return "";
  }
  return page.report === null ? m.web_we_cannot_read_this_result_30e5df1b() : arrivalText(arrival);
};

/** The notice of a post that started no scan. A recent result has it only while it is recent. */
const noticeOf = ({ page, post, repeated }: PageScanPageProps): RescanNotice | null => {
  if (post?.kind === "rescan") return post.notice;
  return repeated && page.recent ? { kind: "recent" } : null;
};

export const PageScanPageView = (props: PageScanPageProps): ReactElement => {
  const { page, locale } = props;
  const arrival = useArrival(page.scan);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const notice = dismissed === page.scan.id ? null : noticeOf(props);
  const scanning = page.scan.status === "pending" || page.scan.status === "running";
  return (
    <>
      <p role="status" aria-live="polite" className="sr-only" data-scan-arrival="">
        {endText(page, arrival.arrival)}
      </p>
      {scanning ? (
        <ScanningPage key={page.scan.id} page={page} onTerminal={arrival.onTerminal} />
      ) : (
        <FinishedPage
          key={page.scan.id}
          page={page}
          locale={locale}
          notice={
            notice === null ? null : (
              <RescanFlash
                notice={notice}
                target="page"
                onDismiss={() => setDismissed(page.scan.id)}
              />
            )
          }
        />
      )}
    </>
  );
};
