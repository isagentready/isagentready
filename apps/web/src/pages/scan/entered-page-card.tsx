/**
 * The card for a visitor who entered the URL of a page: the scan covers the whole site, and a
 * button scans only the page. It posts without JavaScript.
 */
import { m } from "@isagentready/i18n";
import type { EnteredPage, ScanPage } from "@isagentready/scan-page/model";
import type { ReactElement } from "react";
import { cx } from "./cx.ts";
import { outlinePill } from "./report-header.tsx";
import { StartScanForm } from "./rescan-form.tsx";

export const EnteredPageCard = ({
  page,
  locale,
  status,
  hasResult,
}: {
  readonly page: EnteredPage;
  readonly locale: string;
  readonly status: ScanPage["scan"]["status"];
  /** The page shows the result of the site. A completed scan can have a result that is not readable. */
  readonly hasResult: boolean;
}): ReactElement => (
  <section
    data-entered-page=""
    aria-label={m.web_scan_of_one_page_7b3856ee()}
    className={cx(
      "mb-6 flex flex-col gap-4 rounded-[20px] border border-border bg-base-200 px-5 py-4 text-left sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:py-[18px]",
      // The width of the card of a scan without a result.
      (status === "failed" || status === "canceled") && "mx-auto w-full max-w-[544px]",
    )}
  >
    <p className="flex min-w-0 gap-3 text-[15px] leading-[150%] text-base-content">
      <span
        className="ph-file-text-bold mt-[3px] size-[17px] shrink-0 text-muted"
        aria-hidden="true"
      />
      <span>
        {hasResult
          ? m.web_you_entered_a_page_url_this_a10cf36a()
          : m.web_you_entered_a_page_url_this_26377696()}
      </span>
    </p>
    <StartScanForm
      target={{ action: `/${locale}/scan`, url: page.url, page: true }}
      className="flex min-w-0 shrink-0 sm:max-w-[50%]"
    >
      <button
        type="submit"
        title={page.path_text}
        className={cx(outlinePill, "min-w-0 max-w-full")}
      >
        <span className="ph-scan-bold size-[15px] shrink-0" aria-hidden="true" />
        <span className="truncate">{m.web_scan_only_path_f1e63262({ path: page.path_text })}</span>
      </button>
    </StartScanForm>
  </section>
);
