/** The header of a completed page scan: the path, the site, when the scan ran and the actions. */
import { m } from "@isagentready/i18n";
import type { PageScanView } from "@isagentready/scan-page/page-scan";
import { CopyButton } from "@isagentready/ui/atoms/copy-button";
import { FaviconTile } from "@isagentready/ui/atoms/favicon-tile";
import type { ReactElement } from "react";
import { PAGE_WASH } from "../../page-wash.ts";
import { cx } from "../cx.ts";
import { latestPath, pageScanUrl } from "../paths.ts";
import { scanMoment } from "../report-figures.ts";
import { DomainText, outlinePill } from "../report-header.tsx";
import { RescanForm, type RescanTarget } from "../rescan-form.tsx";
import { PageKind } from "./page-kind.tsx";
import { PathText } from "./path-text.tsx";

/** The type size of the path: a long path gets a smaller size, so it stays on few lines. */
const pathSize = (path: string): string => {
  if (path.length <= 18) return "text-[36px] sm:text-[52px] lg:text-[64px]";
  return path.length <= 48
    ? "text-[28px] sm:text-[36px] lg:text-[44px]"
    : "text-[20px] sm:text-[24px] lg:text-[28px]";
};

const linkClass =
  "font-semibold text-base-content underline decoration-base-content/60 underline-offset-2 hover:decoration-base-content focus-visible:outline-2 focus-visible:outline-focus-ring";

/** When the scan ran, the link to the page, and who can read the result. */
const MetaLine = ({ page }: { readonly page: PageScanView }): ReactElement => {
  const moment = scanMoment(page.scan.completed_at);
  return (
    <p className="mt-4 text-[13px] leading-[19px] text-muted sm:text-[15px] sm:leading-[22px]">
      {moment !== null &&
        `${m.web_scanned_date_at_time_19ac3947({ date: moment.day, time: moment.time })} `}
      {page.report !== null &&
        `${m.web_methodology_version_8172e1e9({ version: page.report.methodology_version })} `}
      {`${m.web_everyone_with_this_link_can_read_2704f7e6()} `}
      <a
        href={page.target.url}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className={linkClass}
      >
        {m.web_open_the_page_02ee3f47()}
      </a>
    </p>
  );
};

/** Where the redirects of the page ended. */
const Redirect = ({
  redirect,
}: {
  readonly redirect: NonNullable<NonNullable<PageScanView["report"]>["redirect"]>;
}): ReactElement => (
  <p
    data-page-redirect=""
    className="mt-4 flex items-start gap-2.5 rounded-[14px] border border-border bg-base-200 px-4 py-3 text-sm leading-[150%] text-base-content"
  >
    <span className="ph-arrow-bend-down-right-bold mt-0.5 size-4 shrink-0" aria-hidden="true" />
    <span className="min-w-0">
      {`${m.web_redirected_to_c336c3fb()} `}
      <strong className="font-semibold">
        <PathText path={redirect.url_text} />
      </strong>
      {redirect.other_host !== null &&
        `. ${m.web_the_result_is_for_a_page_e8d9a677({ host: redirect.other_host })}`}
    </span>
  </p>
);

const Actions = ({
  page,
  locale,
  rescan,
}: {
  readonly page: PageScanView;
  readonly locale: string;
  readonly rescan: RescanTarget;
}): ReactElement => (
  <div className="flex items-center gap-2 max-lg:mt-5 max-lg:[&>*]:flex-1 lg:gap-2.5">
    <RescanForm target={rescan} className="flex">
      <button type="submit" className={cx(outlinePill, "w-full")}>
        <span className="ph-arrow-clockwise-bold size-[15px] shrink-0" aria-hidden="true" />
        {m.default_rescan_d0e12027()}
      </button>
    </RescanForm>
    {/* No snippet id: the usage events get nothing about a page scan. */}
    <CopyButton
      text={pageScanUrl(locale, page.domain, page.scan.id)}
      withText={m.default_copy_link_8a79ef66()}
      label={m.default_copy_link_8a79ef66()}
      className="min-h-11 !rounded-full !px-[18px] !text-sm !leading-[18px]"
    />
  </div>
);

export const PageHeader = ({
  page,
  locale,
  rescan,
}: {
  readonly page: PageScanView;
  readonly locale: string;
  readonly rescan: RescanTarget;
}): ReactElement => (
  <header id="result-header" className={PAGE_WASH}>
    <div className="content-product px-4 pt-16 pb-5 sm:px-6 sm:pt-24 lg:pt-[120px] lg:pb-12">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <PageKind />
        <a
          href={latestPath(locale, page.domain)}
          className="flex min-w-0 items-center gap-2 rounded-md text-[15px] font-semibold leading-5 text-base-content hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
        >
          <FaviconTile domain={page.domain} size="xs" />
          <span className="min-w-0 wrap-anywhere">
            <DomainText domain={page.domain} />
          </span>
        </a>
      </div>
      <div className="mt-4 grid grid-cols-1 items-end gap-x-8 sm:mt-5 lg:grid-cols-[minmax(0,1fr)_auto]">
        <h1
          className={cx(
            "min-w-0 font-display font-extrabold leading-[105%] tracking-[-0.03em] text-base-content",
            pathSize(page.target.path_text),
          )}
        >
          <span id="result-heading" tabIndex={-1} className="outline-none">
            <PathText path={page.target.path_text} />
          </span>
        </h1>
        <Actions page={page} locale={locale} rescan={rescan} />
      </div>
      <MetaLine page={page} />
      {page.report !== null && page.report.redirect !== null && (
        <Redirect redirect={page.report.redirect} />
      )}
    </div>
  </header>
);
