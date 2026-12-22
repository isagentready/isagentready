/** The scan page of a failed or canceled scan. A port of `render_failed/1` of `ScanLive`. */
import { m } from "@isagentready/i18n";
import type { FailureKind, ScanPage } from "@isagentready/scan-page/model";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Button } from "@isagentready/ui/core/button";
import type { ReactElement } from "react";
import { failureSuggestions, type ScanTarget } from "./copy.ts";
import { cx } from "./cx.ts";
import { PageKind } from "./page-scan/page-kind.tsx";
import { RescanForm, type RescanTarget } from "./rescan-form.tsx";

/** The scan of a site or of a page. */
type FailedScan = Pick<ScanPage, "domain" | "scan">;

/** `error_description/2`. A canceled scan has no stored text. */
const failureText = (page: FailedScan): string => {
  if (page.scan.error_message !== null) return page.scan.error_message;
  return page.scan.status === "canceled"
    ? m.default_scan_canceled_8de1a53d()
    : m.default_an_unexpected_error_occurred_73e9e18a();
};

const failureLead = (kind: FailureKind | null): string => {
  switch (kind) {
    case "blocked":
      return m.web_the_site_blocked_the_scan_nothing_2fbce599();
    case "not_found":
      return m.web_we_could_not_find_this_site_f9b6e023();
    default:
      return m.web_the_scan_did_not_finish_nothing_2b486764();
  }
};

/** What did not work, for the site or for the page. */
const failureTitle = ({ domain, scan }: FailedScan, pageUrl: string | null): string => {
  if (scan.status === "canceled") {
    return pageUrl === null
      ? m.web_the_scan_of_domain_stopped_98768c6e({ domain })
      : m.web_the_scan_of_this_page_stopped_b43a2dd6();
  }
  return pageUrl === null
    ? m.web_we_could_not_reach_domain_475cb6eb({ domain })
    : m.web_we_could_not_reach_this_page_a98f3a7b();
};

const scanRef = (page: FailedScan): string => {
  const short = `scan_${page.scan.id.slice(0, 6)}`;
  const completed = page.scan.completed_at;
  return completed === null ? short : `${short}, ${completed.slice(0, 16).replace("T", " ")} UTC`;
};

const card = "w-full rounded-[24px] border border-border bg-base-200";

const FailureAlert = ({
  page,
  pageUrl,
}: {
  readonly page: FailedScan;
  readonly pageUrl: string | null;
}): ReactElement => (
  <div className="mt-[22px] flex w-full flex-col gap-3.5 rounded-[18px] border border-score-low/45 bg-score-low-tint p-[18px] sm:p-[22px]">
    <div className="flex items-center gap-3.5">
      <span
        className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-score-low-text text-base-100"
        aria-hidden="true"
      >
        <span className="ph-warning-bold size-5" />
      </span>
      <h3 className="min-w-0 text-[20px] font-bold leading-[26px] text-base-content hyphens-none wrap-anywhere">
        {failureTitle(page, pageUrl)}
      </h3>
    </div>
    <p className="text-sm leading-[155%] text-base-content">
      {failureLead(page.scan.failure_kind)}
    </p>
    <div
      className="rounded-[14px] bg-[#14171e] px-4 py-3 font-mono text-xs leading-[170%] text-[#e8e9ec] wrap-anywhere"
      data-scan-error-detail=""
    >
      <p>
        <span className="text-[#f58a7c]">error</span> {failureText(page)}
      </p>
      <p>
        <span className="text-[#a3aab9]">url</span> {pageUrl ?? `https://${page.domain}/`}
      </p>
      <p>{`ref ${scanRef(page)}`}</p>
    </div>
  </div>
);

const Suggestions = ({
  kind,
  target,
}: {
  readonly kind: FailureKind | null;
  readonly target: ScanTarget;
}): ReactElement => (
  <>
    <h3 className="mt-[26px] text-[13px] font-bold leading-4 tracking-[0.01em] text-base-content">
      {m.web_what_you_can_try_622bd795()}
    </h3>
    <ol className="mt-3.5 flex w-full flex-col gap-4">
      {failureSuggestions(kind, target).map((suggestion, index) => (
        <li key={suggestion.title} className="flex w-full items-start gap-3">
          <span
            className="flex size-[26px] shrink-0 items-center justify-center rounded-full border border-border bg-base-200 font-mono text-[11px] font-semibold leading-[14px] text-base-content"
            aria-hidden="true"
          >
            {index + 1}
          </span>
          <div className="min-w-0 flex-1 pt-[3px] sm:pt-0">
            <p className="text-[15px] font-bold leading-5 text-base-content">{suggestion.title}</p>
            {suggestion.text !== null && (
              <p className="mt-0.5 text-[13px] leading-[150%] text-muted">{suggestion.text}</p>
            )}
          </div>
        </li>
      ))}
    </ol>
  </>
);

/** One of the two outcomes without a score, with the step that follows from it. */
const Outcome = ({
  badge,
  tone,
  title,
  text,
  action,
  className,
}: {
  readonly badge: string;
  readonly tone: string;
  readonly title: string;
  readonly text: string;
  readonly action: string;
  readonly className: string;
}): ReactElement => (
  <div className={cx("flex flex-col items-start", className)}>
    <span
      className={cx(
        "rounded-full px-[9px] py-1 font-mono text-[10px] font-semibold uppercase leading-[13px] tracking-[0.06em]",
        tone,
      )}
    >
      {badge}
    </span>
    <h3 className="mt-3 text-[15px] font-bold leading-5 text-base-content">{title}</h3>
    <p className="mt-1 text-[13px] leading-[150%] text-muted">{text}</p>
    <p className="mt-3 font-mono text-[11px] font-medium leading-[14px] tracking-[0.04em] text-base-content">
      {`→ ${action}`}
    </p>
  </div>
);

/** `render_failed/1`. "Try Again" posts the domain to the scan form. */
export const FailedView = ({
  page,
  pageUrl = null,
  rescan,
  locale,
}: {
  readonly page: FailedScan;
  /** The URL of a page scan as text, or `null` for the scan of a site. */
  readonly pageUrl?: string | null | undefined;
  readonly rescan: RescanTarget;
  readonly locale: string;
}): ReactElement => (
  <div
    className="mx-auto flex w-full max-w-[544px] flex-col gap-6"
    data-scan-failed={page.scan.status}
  >
    <section className={cx(card, "p-5 sm:p-8")}>
      {pageUrl !== null && <PageKind className="mb-3 sm:mb-0" />}
      <h1 className="sr-only">
        {pageUrl !== null && page.scan.status === "canceled"
          ? m.default_scan_canceled_8de1a53d()
          : m.web_scan_failed_afb22a17()}
      </h1>
      <h2 className="font-display text-[32px] font-extrabold leading-[104%] tracking-[-0.03em] text-base-content sm:mt-3.5 sm:text-[36px]">
        {m.web_something_got_in_the_way_dafe9770()}
      </h2>
      <FailureAlert page={page} pageUrl={pageUrl} />
      <Suggestions kind={page.scan.failure_kind} target={pageUrl === null ? "site" : "page"} />
      <div className="mt-7 flex flex-wrap items-center gap-2.5">
        <RescanForm target={rescan}>
          <Button
            type="submit"
            variant="primary"
            icon="ph-arrow-clockwise-bold"
            className="min-h-11"
          >
            {m.web_try_again_79dded10()}
          </Button>
        </RescanForm>
        <Button href={`/${locale}/`} variant="outline" className="min-h-11">
          {m.web_scan_another_site_6de272d8()}
        </Button>
      </div>
      <TextLink
        href={`/${locale}/scanner-identity`}
        variant="muted"
        size="sm"
        icon="ph-info"
        className="mt-[7px] min-h-11 text-[13px] font-medium leading-[18px] underline underline-offset-[3px]"
        data-scanner-identity-link=""
      >
        {m.web_scanner_identity_user_agents_and_ja4_7a2e96ca()}
      </TextLink>
    </section>
    <section className={cx(card, "px-5 py-6 sm:px-7")} data-failed-explainer="">
      <h2 className="font-display text-lg font-extrabold leading-6 tracking-[-0.01em] text-base-content">
        {m.web_failed_is_not_blocked_cc8e0db3()}
      </h2>
      <div className="grid gap-5 sm:grid-cols-2 sm:gap-[22px]">
        <Outcome
          badge={m.default_failed_312c054e()}
          tone="bg-score-low-tint text-score-low-text"
          title={m.web_no_answer_at_all_6839dea0()}
          text={m.web_timeout_dns_or_tls_error_nothing_5d2e807c()}
          action={m.web_retry_the_scan_864b0ae9()}
          className="mt-4 sm:mt-0"
        />
        <Outcome
          badge={m.web_not_measurable_bd6f7669()}
          tone="bg-base-300 text-muted"
          title={m.web_blocked_by_a_challenge_ee8d1a60()}
          text={m.web_a_bot_challenge_or_waf_replied_299e429c()}
          action={m.web_open_the_gate_report_78c0eadf()}
          className="border-t border-border pt-5 sm:border-l sm:border-t-0 sm:pl-[22px] sm:pt-0"
        />
      </div>
    </section>
  </div>
);
