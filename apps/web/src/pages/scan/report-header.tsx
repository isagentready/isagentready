/**
 * The header of a completed scan, open on the page wash: the domain, when the scan ran, the
 * actions, and the score strip of a report in the high band.
 */
import { m } from "@isagentready/i18n";
import type { ScanPage } from "@isagentready/scan-page/model";
import { FaviconTile } from "@isagentready/ui/atoms/favicon-tile";
import { ShareMenu } from "@isagentready/ui/features/share-buttons";
import { Fragment, type ReactElement, type ReactNode } from "react";
import { PAGE_WASH } from "../page-wash.ts";
import { cx } from "./cx.ts";
import { scanUrl, shareTitle, type ScanPageSite } from "./paths.ts";
import { reportOutcome, type PageReport } from "./report-copy.ts";
import { scanMoment } from "./report-figures.ts";

type HeaderResult = NonNullable<ScanPage["result"]>;

/** A pill button of the header. On a phone the three buttons share the width. */
export const pillButton =
  "inline-flex items-center justify-center gap-2 rounded-full border px-[18px] py-[11px] text-sm font-semibold leading-[18px] whitespace-nowrap cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring max-lg:min-h-11";

export const outlinePill = `${pillButton} border-[var(--field-border)] bg-base-200 text-base-content hover:bg-base-300`;

/**
 * A domain with a line break opportunity after each dot. A narrow screen
 * breaks the domain at a label, never with a hyphen inside a label.
 */
export const DomainText = ({ domain }: { readonly domain: string }): ReactElement => (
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

/** The type size of the domain: a long domain gets a smaller size, so it stays on few lines. */
const domainSize = (domain: string): string => {
  if (domain.length <= 14) return "text-[44px] sm:text-[60px] lg:text-[76px]";
  return domain.length <= 22
    ? "text-[32px] sm:text-[48px] lg:text-[56px]"
    : "text-[26px] sm:text-[36px] lg:text-[44px]";
};

const versionText = (result: HeaderResult): string => {
  if (!("contract_version" in result)) {
    return m.web_methodology_version_8172e1e9({ version: result.methodology_label });
  }
  return result.outcome.status === "scored"
    ? m.web_report_version_methodology_methodology_c454180b({
        version: result.contract_version,
        methodology: result.methodology_version,
      })
    : `${m.web_no_score_49caa5fc()} ${m.web_report_version_027cf8a6({ version: result.contract_version })}`;
};

/** When the scan ran, on which page, and the versions of the report. */
const MetaLine = ({
  page,
  result,
}: {
  readonly page: ScanPage;
  readonly result: HeaderResult;
}): ReactElement => {
  const moment = scanMoment(page.scan.completed_at);
  const scanned =
    moment === null
      ? "."
      : `, ${m.web_scanned_date_at_time_2c050627({ date: moment.day, time: moment.time })}`;
  return (
    <div className="mt-2 flex items-start gap-2 max-sm:px-1 sm:mt-4 sm:pl-[74px] lg:col-span-2">
      <span
        className="ph-globe-bold mt-1 size-3.5 shrink-0 text-muted max-sm:hidden"
        aria-hidden="true"
      />
      <p className="min-w-0 text-[13px] leading-[19px] break-words text-muted sm:text-[15px] sm:leading-[22px]">
        {m.web_homepage_90372b2b()}
        <span className="max-sm:hidden"> </span>
        <a
          href={`https://${page.domain}`}
          target="_blank"
          rel="noopener noreferrer"
          title={m.default_visit_domain_fad5e761({ domain: page.domain })}
          className="text-base-content underline decoration-base-content/30 underline-offset-2 hover:decoration-base-content focus-visible:outline-2 focus-visible:outline-focus-ring max-sm:hidden"
        >
          {`https://${page.domain}/`}
        </a>
        {`${scanned} ${versionText(result)}`}
      </p>
    </div>
  );
};

const shareText = (page: ScanPage, result: HeaderResult, site: ScanPageSite): string =>
  "headline" in result
    ? shareTitle(page.domain, result)
    : `${page.domain} · ${reportOutcome(result, site)}`;

/** Compare, rescan and share. */
const Actions = ({
  page,
  result,
  locale,
  site,
  rescanAction,
  className,
}: {
  readonly page: ScanPage;
  readonly result: HeaderResult;
  readonly locale: string;
  readonly site: ScanPageSite;
  readonly rescanAction: string | null;
  readonly className: string;
}): ReactElement => (
  <div
    className={cx(
      "flex flex-wrap items-center gap-2 max-lg:[&>*]:flex-1 lg:flex-nowrap lg:gap-2.5",
      className,
    )}
  >
    {site !== "webmcpaudit" && (
      <a href={`/${locale}/compare/${page.domain}`} className={cx(outlinePill, "max-sm:px-2")}>
        <span
          className="ph-arrows-left-right-bold size-[15px] shrink-0 max-sm:hidden"
          aria-hidden="true"
        />
        {m.default_compare_d78c5032()}
      </a>
    )}
    {rescanAction !== null && (
      <form action={rescanAction} method="post" data-rescan-form="" className="flex">
        <input type="hidden" name="scan[url]" value={page.domain} />
        <input type="hidden" name="rescan" value="1" />
        <button type="submit" className={cx(outlinePill, "w-full max-sm:px-2")}>
          <span
            className="ph-arrow-clockwise-bold size-[15px] shrink-0 max-sm:hidden"
            aria-hidden="true"
          />
          {m.default_rescan_d0e12027()}
        </button>
      </form>
    )}
    <ShareMenu
      label={m.web_share_cb5b3d6a()}
      url={scanUrl(site, locale, page.domain, page.snapshot ? page.scan.id : null)}
      title={shareText(page, result, site)}
      actionClass="scan-result-icon-action min-h-11 min-w-11"
      summaryClass={cx(
        pillButton,
        "w-full border-0 bg-ink text-ink-content dark:bg-base-content dark:text-base-200 max-sm:px-2",
      )}
    />
  </div>
);

/** The header of the report of contract 4.0 and of the reports before it. */
export const ReportHeader = ({
  page,
  result,
  locale,
  site,
  rescanAction,
  strip,
}: {
  readonly page: ScanPage;
  readonly result: PageReport | HeaderResult;
  readonly locale: string;
  readonly site: ScanPageSite;
  readonly rescanAction: string | null;
  /** The score strip, for a report that shows its score in the header. */
  readonly strip?: ReactNode;
}): ReactElement => {
  const hasStrip = strip !== undefined && strip !== null;
  return (
    <header id="result-header" className={PAGE_WASH}>
      <div className="content-product px-4 pt-16 pb-5 sm:px-6 sm:pt-24 lg:pt-[120px] lg:pb-12">
        <div className="grid grid-cols-1 items-center gap-x-6 lg:grid-cols-[minmax(0,1fr)_auto]">
          <div className="flex min-w-0 items-center gap-[18px] max-sm:px-1">
            <FaviconTile domain={page.domain} size="lg" className="max-sm:hidden" />
            <h1
              className={cx(
                "min-w-0 hyphens-none wrap-anywhere font-display font-extrabold leading-none tracking-[-0.03em] text-base-content sm:leading-[92%] sm:tracking-[-0.04em]",
                domainSize(page.domain),
              )}
            >
              <span id="result-heading" tabIndex={-1} className="outline-none">
                <DomainText domain={page.domain} />
              </span>
            </h1>
          </div>
          <Actions
            page={page}
            result={result}
            locale={locale}
            site={site}
            rescanAction={rescanAction}
            className={cx(
              "lg:col-start-2 lg:row-start-1",
              hasStrip
                ? "rounded-b-[20px] border border-t-0 border-border bg-base-200 p-5 pt-0 max-lg:order-last lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0"
                : "max-lg:order-last max-lg:mt-5",
            )}
          />
          <MetaLine page={page} result={result} />
          {hasStrip && <div className="mt-5 min-w-0 lg:col-span-2 lg:mt-[68px]">{strip}</div>}
        </div>
      </div>
    </header>
  );
};
