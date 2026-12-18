/**
 * The report of a private audit: the header with the downloads, the score, the recheck
 * comparison, the fixes and the page results. Each value of the audited site renders as text.
 */
import { m } from "@isagentready/i18n";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import type { ReactElement, ReactNode, Ref } from "react";
import type { ComparisonView, FindingView, OrderView, ReportView } from "../server/site-audits.ts";
import { ActionButton, cardClass, inlineLinkClass } from "./monitoring/parts.tsx";
import { StateCard, stateTitleClass, statusText } from "./site-audit.tsx";

/** `Calendar.strftime(deadline, "%Y-%m-%d %H:%M UTC")`. */
const deadlineText = (millis: number): string =>
  `${new Date(millis).toISOString().slice(0, 16).replace("T", " ")} UTC`;

const isHttpUrl = (url: string): boolean => /^https?:\/\//i.test(url);

/** A URL without its scheme, for a chip or a heading. */
const bareUrl = (url: string): string => url.replace(/^https?:\/\//i, "").replace(/\/$/, "");

/** The path of a page of the audited site. A URL of another host stays complete. */
const pagePath = (url: string, site: string): string => {
  const page = URL.canParse(url) ? new URL(url) : null;
  return page !== null && URL.canParse(site) && page.host === new URL(site).host
    ? `${page.pathname}${page.search}`
    : url;
};

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

type ExportLink = {
  readonly format: string;
  readonly icon: string;
  readonly label: () => string;
  readonly short: () => string;
};

const pdfExport: ExportLink = {
  format: "pdf",
  icon: "ph-file-bold",
  label: m.web_pdf_35750713,
  short: m.web_download_pdf_d43d53b5,
};

const dataExports: ReadonlyArray<ExportLink> = [
  {
    format: "md",
    icon: "ph-code-simple-bold",
    label: m.web_developer_tasks_md_122ab2da,
    short: m.web_tasks_md_96738c78,
  },
  {
    format: "json",
    icon: "ph-brackets-curly-bold",
    label: m.web_json_893d0a61,
    short: m.web_json_893d0a61,
  },
  {
    format: "html",
    icon: "ph-printer-bold",
    label: m.web_printable_html_fb430d6f,
    short: m.web_html_e6ba535e,
  },
];

/** The downloads next to the title. A phone shows them in `PhoneExports`. */
const HeaderExports = ({ base }: { readonly base: string }): ReactElement => (
  <div
    className="flex flex-wrap gap-2.5 max-sm:hidden lg:justify-end"
    role="group"
    aria-label={m.default_download_report_a78be92b()}
  >
    {[pdfExport, ...dataExports].map((item) => (
      <a
        key={item.format}
        href={`${base}/export/${item.format}`}
        className={`inline-flex items-center gap-[7px] rounded-[10px] border border-[var(--field-border)] bg-base-200 py-2.5 pr-[15px] pl-[13px] font-body text-[13.5px] leading-[18px] font-semibold text-base-content transition-colors duration-200 hover:border-base-content/60 pointer-coarse:min-h-11 ${focusRing}`}
      >
        <span className={`${item.icon} size-3.5 shrink-0`} aria-hidden="true" />
        {item.label()}
      </a>
    ))}
  </div>
);

/** The downloads of a phone, below the fixes. */
const PhoneExports = ({
  base,
  rows,
  scrolls,
  children,
}: {
  readonly base: string;
  readonly rows: number;
  readonly scrolls: boolean;
  readonly children: ReactNode;
}): ReactElement => (
  <div
    className="flex flex-col gap-2.5 rounded-[16px] border border-border bg-base-200 p-4 sm:hidden"
    role="group"
    aria-label={m.default_download_report_a78be92b()}
  >
    <a
      href={`${base}/export/pdf`}
      className={`flex h-12 items-center justify-center gap-2 rounded-[12px] bg-primary font-body text-[15px] leading-[18px] font-semibold text-primary-content ${focusRing}`}
    >
      <span className="ph-download-simple-bold size-4" aria-hidden="true" />
      {pdfExport.short()}
    </a>
    <div className="flex gap-2">
      {dataExports.map((item) => (
        <a
          key={item.format}
          href={`${base}/export/${item.format}`}
          className={`flex h-11 flex-1 items-center justify-center rounded-[12px] border border-[var(--field-border)] font-body text-[13px] leading-4 font-semibold text-base-content ${focusRing}`}
        >
          {item.short()}
        </a>
      ))}
    </div>
    {scrolls && (
      <p className="font-body text-xs leading-[17px] text-muted">
        {m.web_the_page_table_scrolls_on_this_b43f4538({ count: String(rows) })}
      </p>
    )}
    {children}
  </div>
);

/** The download of the private access link of a completed audit. */
const AccessLink = ({
  base,
  className,
}: {
  readonly base: string;
  readonly className: string;
}): ReactElement => (
  <a
    href={`${base}/access-link`}
    className={`${inlineLinkClass} text-[13.5px] leading-[18px] ${className}`}
  >
    {m.default_save_private_access_link_5b6b8457()}
  </a>
);

type ReportProps = {
  readonly view: OrderView;
  readonly report: ReportView;
  readonly base: string;
};

/** The domain, the coverage and the downloads. The coverage line is also the status line. */
export const ReportHeader = ({
  view,
  report,
  base,
  headingId,
  statusRef,
}: ReportProps & {
  readonly headingId: string;
  readonly statusRef: Ref<HTMLParagraphElement>;
}): ReactElement => {
  const completed = view.state === "completed";
  return (
    <header className="flex flex-col gap-5 pt-5 sm:pt-14 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
      <div className="flex min-w-0 flex-col gap-2">
        <h1
          id={headingId}
          className="font-display text-[32px] leading-9 font-extrabold tracking-[-0.035em] text-base-content wrap-anywhere sm:text-[60px] sm:leading-[1.02] sm:tracking-[-0.025em]"
        >
          {bareUrl(view.url)}
        </h1>
        <p
          {...(completed ? { role: "status", tabIndex: -1, ref: statusRef } : {})}
          className={`rounded-[8px] font-body text-sm leading-[21px] text-muted sm:text-base sm:leading-normal ${focusRing}`}
        >
          {completed && <span className="sr-only">{statusText(view.state)}. </span>}
          {m.web_checked_pages_checked_unavailable_unavailable_limit_c423e98c({
            checked: String(report.scanned),
            unavailable: String(report.unavailable),
            limit: String(report.limit),
          })}{" "}
          {m.default_technical_readiness_checks_only_no_real_48e3c2df()}{" "}
          {m.web_methodology_0d8d520a()} {report.methodologyVersion}.
        </p>
      </div>
      <div
        className={`flex shrink-0 flex-col gap-2.5 lg:items-end ${view.incomplete ? "" : "max-sm:hidden"}`}
      >
        {!view.incomplete && <HeaderExports base={base} />}
        {completed && (
          <AccessLink base={base} className={view.incomplete ? "max-sm:py-3" : "max-sm:hidden"} />
        )}
      </div>
    </header>
  );
};

const figureLabel =
  "font-mono text-[10px] leading-3 uppercase tracking-[0.08em] sm:text-[11px] sm:leading-[14px] sm:font-medium";
const figureNote = "mt-3 font-body text-[13px] leading-[19px] sm:text-[13.5px] sm:leading-normal";
const figureValue =
  "font-display text-[72px] leading-[68px] font-extrabold tracking-[-0.05em] sm:text-[84px] sm:leading-[0.95] sm:tracking-[-0.04em]";

const ScoreCard = ({
  value,
  truncated,
}: {
  readonly value: number | null;
  readonly truncated: boolean;
}): ReactElement => {
  const rounded = value === null ? null : Math.round(value);
  return (
    <div className="flex flex-col rounded-[20px] bg-ink bg-[radial-gradient(circle_farthest-corner_at_96%_0%_in_oklab,#2dd4a838_0%,#00000000_50%)] p-5 sm:px-[26px] sm:py-6">
      <p className={`${figureLabel} text-[#A3AAB9]`}>{m.web_mean_readiness_cd173ae6()}</p>
      {rounded === null ? (
        <p className="mt-3 min-w-0 font-display text-[40px] leading-[44px] font-extrabold tracking-[-0.03em] text-ink-content md:max-lg:text-[26px] md:max-lg:leading-[30px]">
          {m.default_unavailable_71d96937()}
        </p>
      ) : (
        <>
          <p className="mt-3 flex items-baseline gap-2.5">
            <span className={`${figureValue} text-score-high`}>{rounded}</span>
            <span className="font-body text-base leading-5 text-[#A3AAB9] sm:text-[22px] sm:leading-7 sm:font-medium">
              / 100
            </span>
          </p>
          <div className="mt-4 flex flex-col gap-2" aria-hidden="true">
            <div className="h-1.5 overflow-clip rounded-full bg-[#EFF0F424] sm:h-2">
              <div className="h-full rounded-full bg-score-high" style={{ width: `${rounded}%` }} />
            </div>
            <div className="flex justify-between font-mono text-[10px] leading-3 font-medium text-[#A3AAB9] max-sm:hidden">
              <span>0</span>
              <span>{m.web_score_of_100_91968160({ score: String(rounded) })}</span>
              <span>100</span>
            </div>
          </div>
        </>
      )}
      <p className={`${figureNote} text-[#A3AAB9]`}>
        {m.default_equal_weight_per_scored_url_1065abdb()}
        {truncated && (
          <span className="mt-2 block sm:hidden">
            {m.default_the_crawl_reached_its_limit_or_02a0c582()}
          </span>
        )}
      </p>
    </div>
  );
};

const CountCard = ({
  label,
  value,
  unit,
  note,
  tone,
}: {
  readonly label: string;
  readonly value: number;
  readonly unit: string;
  readonly note: string;
  readonly tone: "ok" | "low" | "plain";
}): ReactElement => (
  <div
    className={`flex flex-col px-5 py-5 sm:px-[26px] sm:py-6 ${tone === "ok" ? "max-sm:hidden" : ""} ${cardClass}`}
  >
    <div className="flex min-h-[26px] items-center justify-between gap-3">
      <p className={`${figureLabel} ${tone === "low" ? "text-score-low-text" : "text-muted"}`}>
        {label}
      </p>
      {tone === "ok" && (
        <span className="flex size-[26px] shrink-0 items-center justify-center rounded-full border border-score-high/65 bg-score-high-tint text-score-high-text">
          <span className="ph-check-bold size-[13px]" aria-hidden="true" />
        </span>
      )}
    </div>
    <p className="mt-3 flex flex-wrap items-baseline gap-x-2.5">
      <span
        className={`${figureValue} ${tone === "low" ? "text-score-low-text" : "text-base-content"}`}
      >
        {value}
      </span>
      <span className="font-body text-[19px] leading-6 font-medium text-muted">{unit}</span>
    </p>
    <p className={`${figureNote} text-muted`}>{note}</p>
  </div>
);

const Figures = ({ view, report }: Omit<ReportProps, "base">): ReactElement => (
  <div className={`grid gap-3 sm:gap-4 ${view.incomplete ? "md:grid-cols-2" : "md:grid-cols-3"}`}>
    {!view.incomplete && <ScoreCard value={report.overallScore} truncated={report.truncated} />}
    <CountCard
      label={m.default_pages_checked_177fc03c()}
      value={report.scanned}
      unit={m.web_limit_limit_21f742af({ limit: String(report.limit) })}
      note={
        report.truncated
          ? m.default_the_crawl_reached_its_limit_or_02a0c582()
          : m.web_this_report_covers_the_listed_urls_09029033()
      }
      tone={view.incomplete ? "plain" : "ok"}
    />
    <CountCard
      label={m.default_unavailable_pages_861e64ef()}
      value={report.unavailable}
      unit={m.web_pages_unavailable_795c3fb7()}
      note={m.default_missing_evidence_prevents_complete_scoring_134452f1()}
      tone={report.unavailable > 0 ? "low" : "ok"}
    />
  </div>
);

const ComparisonRow = ({
  label,
  count,
  good = false,
}: {
  readonly label: string;
  readonly count: number;
  readonly good?: boolean;
}): ReactElement => (
  <div className="flex items-center justify-between gap-2.5 border-border py-[9px] max-sm:border-t sm:rounded-[10px] sm:border sm:bg-base-100 sm:px-[13px] sm:py-[7px]">
    <dt className="font-body text-sm leading-[18px] text-base-content sm:text-[13px] sm:leading-4 sm:font-semibold">
      {label}
    </dt>
    <dd className="flex shrink-0 items-center gap-3.5">
      <span className="font-mono text-xs leading-4 text-muted sm:text-[11px] sm:leading-[14px]">
        {m.web_findings_72a5eb51()}
      </span>
      <span
        className={`min-w-7 text-right font-mono text-xs font-bold sm:font-display sm:text-[17px] sm:leading-[22px] sm:font-extrabold sm:tracking-[-0.01em] ${good ? "text-primary" : "text-base-content"}`}
      >
        {count}
      </span>
    </dd>
  </div>
);

const Comparison = ({ comparison }: { readonly comparison: ComparisonView }): ReactElement => (
  <section
    className={`flex flex-col p-4 max-sm:gap-y-2 max-sm:rounded-[16px] sm:gap-6 sm:px-7 sm:py-6 lg:flex-row lg:items-center lg:gap-[30px] ${cardClass}`}
  >
    <div className="min-w-0 max-sm:contents lg:flex-1">
      <h2 className="max-sm:font-body max-sm:text-[15px] max-sm:leading-5 max-sm:font-bold text-base-content sm:font-display sm:text-[30px] sm:leading-[1.15] sm:font-extrabold sm:tracking-[-0.02em]">
        {m.default_recheck_comparison_500fbf77()}
      </h2>
      <p className="max-w-[460px] font-body max-sm:order-2 max-sm:border-t max-sm:border-border max-sm:pt-2.5 sm:mt-1.5 text-[13px] leading-5 text-muted sm:text-[13.5px] sm:leading-normal">
        {comparison.comparable
          ? m.default_resolved_resolved_new_new_and_regressed_9aa8a2c3({
              resolved: String(comparison.resolved),
              new: String(comparison.new),
              regressed: String(comparison.regressed),
            })
          : m.default_the_methodology_changed_scores_and_fixes_85ebd1cf()}
      </p>
      {comparison.coverageChanged && (
        <p className="flex max-w-[460px] max-sm:order-3 sm:mt-2.5 items-start gap-2.5 rounded-[10px] border border-border bg-base-100 px-3 py-2.5 font-body text-[13px] leading-4 text-base-content">
          <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.08em] text-score-mid-text">
            {m.web_scope_4b8a35e9()}
          </span>
          <span className="min-w-0">
            {m.default_page_coverage_changed_between_runs_only_28f41ec6()}
          </span>
        </p>
      )}
    </div>
    {comparison.comparable && (
      <dl className="flex flex-col sm:gap-1.5 lg:flex-1">
        <ComparisonRow label={m.default_resolved_f42882fb()} count={comparison.resolved} good />
        <ComparisonRow label={m.web_new_737d8a43()} count={comparison.new} />
        <ComparisonRow label={m.web_regressed_d1437155()} count={comparison.regressed} />
      </dl>
    )}
  </section>
);

/** The complete evidence of a fix: the reason, each URL, the code example and the references. */
const FindingEvidence = ({ finding }: { readonly finding: FindingView }): ReactElement => {
  const references = finding.references.filter((reference) => isHttpUrl(reference.url));
  return (
    <details className="group mt-2">
      <summary
        className={`inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-[10px] font-body text-[13px] font-semibold text-base-content [&::-webkit-details-marker]:hidden ${focusRing}`}
      >
        <span>
          {m.default_evidence_on_count_urls_ffc239bb({ count: String(finding.affectedTotal) })}
        </span>
        <span
          className="ph-caret-down-bold size-3.5 text-muted transition-transform duration-200 group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      {finding.why !== null && (
        <p className="mt-1 font-body text-sm leading-[1.55] text-muted">{finding.why}</p>
      )}
      <ul className="mt-3 space-y-2">
        {finding.affected.map((item) => (
          <li
            key={item.url}
            className="rounded-[10px] border border-border bg-base-100 px-3 py-2.5"
          >
            <span className="font-mono text-xs leading-4 text-base-content break-all">
              {item.url}
            </span>
            {item.detail !== null && item.detail !== "" && (
              <p className="mt-1 font-body text-[13px] leading-5 break-words text-muted">
                {item.detail}
              </p>
            )}
          </li>
        ))}
      </ul>
      {finding.codeExample !== null && finding.codeExample !== "" && (
        <pre
          tabIndex={0}
          className={`mt-3 overflow-x-auto rounded-[12px] border border-border bg-base-100 p-4 font-mono text-xs leading-[18px] text-base-content ${focusRing}`}
        >
          <code>{finding.codeExample}</code>
        </pre>
      )}
      {references.length > 0 && (
        <ul className="mt-3 space-y-2 text-sm">
          {references.map((reference) => (
            <li key={reference.url}>
              <TextLink
                href={reference.url}
                variant="primary"
                trailingIcon="ph-arrow-up-right"
                target="_blank"
                rel="noopener noreferrer"
              >
                {reference.title === "" ? reference.url : reference.title}
              </TextLink>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
};

const URL_CHIPS = 3;

/** The first evidence text and the first URLs of a fix. */
const FindingSummary = ({ finding }: { readonly finding: FindingView }): ReactElement => {
  const shown = finding.affected.slice(0, URL_CHIPS);
  const more = finding.affectedTotal - shown.length;
  const evidence = shown.find((item) => item.detail !== null && item.detail !== "")?.detail ?? null;
  return (
    <div className="max-sm:hidden">
      {evidence !== null && (
        <p className="mt-[11px] flex w-fit max-w-full flex-wrap items-center gap-x-[9px] gap-y-1 rounded-[10px] border border-border bg-base-100 py-2 pr-3.5 pl-3 font-mono text-xs leading-4 text-base-content">
          <span className="text-[10px] leading-3 font-semibold uppercase tracking-[0.06em] text-muted">
            {m.web_evidence_84e5bb7e()}
          </span>
          <span className="min-w-0 wrap-anywhere">{evidence}</span>
        </p>
      )}
      <p className="mt-2.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] leading-[14px] font-medium">
        {shown.map((item) => (
          <span
            key={item.url}
            className="rounded-[6px] bg-base-300 px-2 py-[3px] text-base-content break-all"
          >
            {bareUrl(item.url)}
          </span>
        ))}
        {more > 0 && (
          <span className="ml-0.5 text-muted">
            {m.web_count_more_url_7751a20e({ count: more })}
          </span>
        )}
      </p>
    </div>
  );
};

/** One repair task with its evidence. */
const Finding = ({ finding }: { readonly finding: FindingView }): ReactElement => {
  const urls = m.web_count_url_6ab17a08({ count: finding.affectedTotal });
  return (
    <li className="flex items-start gap-3 border-t border-border py-3 first:border-t-0 sm:gap-5 sm:py-5">
      <p className="shrink-0 font-mono text-[10px] leading-3 sm:w-[92px] sm:pt-1.5">
        <span className="rounded-[6px] border border-score-mid px-[5px] py-0.5 font-semibold text-score-mid-text sm:hidden">
          {finding.id}
        </span>
        <span className="font-medium uppercase tracking-[0.06em] text-muted wrap-anywhere max-sm:hidden">
          {m.web_check_id_4c4590fd({ id: finding.id })}
        </span>
      </p>
      <div className="min-w-0 flex-1">
        <h3 className="font-body text-sm leading-[19px] font-bold text-base-content sm:text-[17px] sm:leading-[1.3]">
          {finding.title}
        </h3>
        <p className="mt-[3px] font-body text-[13px] leading-[19px] text-muted sm:mt-[5px] sm:text-sm sm:leading-[1.55]">
          {finding.recommendation}
        </p>
        <p className="mt-[3px] font-mono text-[11px] leading-[14px] text-muted sm:hidden">{urls}</p>
        <FindingSummary finding={finding} />
        <FindingEvidence finding={finding} />
      </div>
      <p className="w-[164px] shrink-0 pt-1 text-right font-mono text-[11px] leading-[14px] text-muted max-lg:hidden">
        {urls}
      </p>
    </li>
  );
};

const PriorityFixes = ({
  findings,
}: {
  readonly findings: ReadonlyArray<FindingView>;
}): ReactElement =>
  findings.length === 0 ? (
    <StateCard
      tone="good"
      title={<h2 className={stateTitleClass}>{m.default_priority_fixes_673156b0()}</h2>}
    >
      <p>{m.default_no_core_issues_were_found_in_13f46c2b()}</p>
    </StateCard>
  ) : (
    <section
      className={`px-4 pt-4 pb-1 max-sm:rounded-[16px] sm:px-7 sm:pt-[22px] sm:pb-2 ${cardClass}`}
    >
      <div className="flex items-center justify-between gap-4 border-border sm:border-b sm:pb-3.5">
        <div className="flex items-center gap-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-[8px] bg-primary text-primary-content max-sm:hidden">
            <span className="ph-text-align-left-bold size-3.5" aria-hidden="true" />
          </span>
          <h2 className="font-body text-[15px] leading-5 font-semibold text-base-content">
            {m.default_priority_fixes_673156b0()}
          </h2>
        </div>
        <p className="shrink-0 font-mono text-[11px] leading-[14px] text-muted">
          {m.web_count_core_task_6eb0b309({ count: findings.length })}
        </p>
      </div>
      <ul>
        {findings.map((finding) => (
          <Finding key={finding.id} finding={finding} />
        ))}
      </ul>
    </section>
  );

const OptionalFixes = ({
  findings,
}: {
  readonly findings: ReadonlyArray<FindingView>;
}): ReactElement => (
  <details className={`group max-sm:rounded-[16px] ${cardClass}`}>
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 rounded-[20px] px-4 py-4 font-body text-[15px] leading-5 font-semibold text-base-content focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring sm:px-7 [&::-webkit-details-marker]:hidden">
      <span>{m.default_optional_opportunities_a9e0752e()}</span>
      <span
        className="ph-caret-down-bold size-4 shrink-0 text-muted transition-transform duration-200 group-open:rotate-180"
        aria-hidden="true"
      />
    </summary>
    <div className="px-4 pb-2 sm:px-7">
      <p className="border-b border-border pb-3.5 font-body text-[13.5px] leading-normal text-muted">
        {m.default_emerging_and_informational_checks_are_separate_1eb7868f()}
      </p>
      <ul>
        {findings.map((finding) => (
          <Finding key={finding.id} finding={finding} />
        ))}
      </ul>
    </div>
  </details>
);

type Page = ReportView["pages"][number];

const pageStates: Readonly<
  Record<Page["status"], { readonly label: () => string; readonly tone: string }>
> = {
  completed: { label: m.web_completed_d3cbac33, tone: "bg-base-300 text-muted" },
  blocked: { label: m.web_blocked_48b1fc7a, tone: "bg-score-mid-tint text-score-mid-text" },
  failed: { label: m.web_failed_3c4a789f, tone: "bg-score-low-tint text-score-low-text" },
};

const pageBands = [
  { from: 90, fill: "bg-score-high" },
  { from: 75, fill: "bg-score-high/75" },
  { from: 60, fill: "bg-score-mid" },
  { from: 0, fill: "bg-score-low" },
] as const;

const PageScore = ({ value }: { readonly value: number | null }): ReactElement => {
  if (value === null) {
    return <span className="text-sm leading-5 text-muted">{m.default_unavailable_71d96937()}</span>;
  }
  const rounded = Math.round(value);
  return (
    <span className="flex items-center gap-2.5">
      <span
        className="h-[7px] w-[140px] shrink-0 overflow-clip rounded-full bg-base-300 max-md:hidden"
        aria-hidden="true"
      >
        <span
          className={`block h-full rounded-full ${pageBands.find((band) => rounded >= band.from)?.fill ?? "bg-score-low"}`}
          style={{ width: `${rounded}%` }}
        />
      </span>
      <span className="font-display text-base leading-5 font-extrabold tracking-[-0.01em] text-base-content tabular-nums">
        {rounded}
      </span>
    </span>
  );
};

const PageRow = ({ page, site }: { readonly page: Page; readonly site: string }): ReactElement => {
  const state = pageStates[page.status];
  return (
    <tr className="border-b border-border">
      <td className="py-2.5 pr-4 font-mono text-[12.5px] leading-4 font-medium text-base-content break-all">
        {pagePath(page.url, site)}
        {page.status !== "completed" && (
          <span
            className={`mt-1 flex h-6 w-fit items-center rounded-full px-2 text-[10px] font-semibold tracking-[0.06em] sm:hidden ${state.tone}`}
          >
            {state.label()}
          </span>
        )}
        {page.error !== null && (
          <p className="mt-1 font-body text-[13px] leading-[18px] break-words text-score-low-text">
            {page.error}
          </p>
        )}
      </td>
      <td className="py-2.5 pr-4 align-middle max-sm:hidden sm:pl-3.5">
        <span
          className={`flex h-6 w-fit min-w-[84px] items-center justify-center rounded-full px-2 font-mono text-[10px] leading-3 font-semibold tracking-[0.06em] ${state.tone}`}
        >
          {state.label()}
        </span>
      </td>
      <td className="py-2.5 align-middle">
        <PageScore value={page.score} />
      </td>
    </tr>
  );
};

/** The table scrolls in its own area when it has more rows than this. */
const VISIBLE_ROWS = 9;

const PageResults = ({
  report,
  site,
  exported,
}: {
  readonly report: ReportView;
  readonly site: string;
  readonly exported: boolean;
}): ReactElement => {
  const scrolls = report.pages.length > VISIBLE_ROWS;
  const rows = { shown: String(report.pages.length), total: String(report.pagesTotal) };
  const heading =
    "sticky top-0 z-1 bg-base-200 pb-[9px] text-left font-mono text-[10px] leading-3 font-medium uppercase tracking-[0.08em] text-muted shadow-[inset_0_-1px_0_var(--color-border)]";
  return (
    <section
      className={`px-4 pt-4 pb-3.5 max-sm:rounded-[16px] sm:px-7 sm:pt-[22px] ${cardClass}`}
      aria-labelledby="audit-page-results"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h2
          id="audit-page-results"
          className="font-body text-[15px] leading-5 font-semibold text-base-content"
        >
          {m.default_page_results_4e2c1496()}
        </h2>
        {scrolls && (
          <p className="rounded-full bg-base-300 px-[9px] py-1 font-mono text-[10px] leading-3 font-medium text-muted">
            {m.web_shown_of_total_rows_the_table_8658f4f7(rows)}
          </p>
        )}
      </div>
      <div
        className={`mt-4 overflow-x-hidden ${scrolls ? `max-h-[427px] overflow-y-auto overscroll-contain ${focusRing}` : ""}`}
        {...(scrolls
          ? { tabIndex: 0, role: "region", "aria-labelledby": "audit-page-results" }
          : {})}
      >
        <table className="w-full table-fixed border-separate border-spacing-0 text-left [&_td]:border-b [&_td]:border-border">
          <caption className="sr-only">
            {m.default_audited_urls_status_and_readiness_score_8b58834e()}
          </caption>
          <colgroup>
            <col />
            <col className="max-sm:hidden sm:w-[114px]" />
            <col className="w-[86px] md:w-[250px]" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className={heading}>
                {m.web_page_url_850c0ae9()}
              </th>
              <th scope="col" className={`${heading} max-sm:hidden`}>
                {m.default_status_c45f2785()}
              </th>
              <th scope="col" className={heading}>
                <span className="md:hidden">{m.default_readiness_fd514081()}</span>
                <span className="max-md:hidden">{m.web_readiness_0_100_68440eaf()}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {report.pages.map((page) => (
              <PageRow key={page.url} page={page} site={site} />
            ))}
          </tbody>
        </table>
      </div>
      {exported && (
        <p className="mt-3 border-t border-border pt-3 font-mono text-[11px] leading-[14px] text-muted">
          {m.web_showing_shown_of_total_rows_exports_4661e6e1(rows)}
        </p>
      )}
    </section>
  );
};

/** The included recheck. It shows until its deadline. */
const RecheckBanner = ({
  base,
  deadline,
}: {
  readonly base: string;
  readonly deadline: number;
}): ReactElement => (
  <section className="flex flex-col gap-5 rounded-[20px] bg-primary bg-[radial-gradient(circle_farthest-corner_at_92%_8%_in_oklab,#fdcd5047_0%,#00000000_38%),radial-gradient(circle_farthest-corner_at_4%_110%_in_oklab,#37b9b48c_0%,#00000000_46%)] p-5 text-primary-content sm:px-9 sm:py-8 md:flex-row md:items-center md:justify-between md:gap-8">
    <div className="min-w-0">
      <h2 className="font-display text-[28px] leading-[1.1] font-extrabold tracking-[-0.02em] sm:text-[38px]">
        {m.default_verify_your_fixes_387b64aa()}
      </h2>
      <p className="mt-2 max-w-[680px] font-body text-[15.5px] leading-[1.55]">
        {m.default_one_full_recheck_is_included_available_0ee3e605({
          deadline: deadlineText(deadline),
        })}
      </p>
    </div>
    <form action={`${base}/recheck`} method="post" className="shrink-0">
      <ActionButton type="submit" tone="onPrimary">
        {m.default_run_included_recheck_84621937()}
      </ActionButton>
    </form>
  </section>
);

const IncompleteNotice = (): ReactElement => (
  <StateCard
    tone="plain"
    title={<h2 className={stateTitleClass}>{m.default_incomplete_audit_evidence_3b05f26d()}</h2>}
  >
    <p>{m.default_the_audit_did_not_complete_the_7945c0a3()}</p>
    <p className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-2.5 font-mono text-[11px] leading-[14px]">
      <span>{m.web_mean_page_readiness_unavailable_d34f491c()}</span>
      <span>{m.web_exports_none_da97f05e()}</span>
    </p>
  </StateCard>
);

/** The report of the order: coverage, findings, page results and the recheck. */
export const ReportSection = ({ view, report, base }: ReportProps): ReactElement => (
  <div className="space-y-3 sm:space-y-6">
    {view.incomplete && <IncompleteNotice />}
    <Figures view={view} report={report} />
    {view.comparison !== null && <Comparison comparison={view.comparison} />}
    {(!view.incomplete || report.coreFindings.length > 0) && (
      <PriorityFixes findings={report.coreFindings} />
    )}
    {report.optionalFindings.length > 0 && <OptionalFixes findings={report.optionalFindings} />}
    <PageResults report={report} site={view.url} exported={!view.incomplete} />
    {!view.incomplete && (
      <PhoneExports
        base={base}
        rows={report.pagesTotal}
        scrolls={report.pages.length > VISIBLE_ROWS}
      >
        {view.state === "completed" && <AccessLink base={base} className="self-start py-2.5" />}
      </PhoneExports>
    )}
    {view.recheckUntil !== null && <RecheckBanner base={base} deadline={view.recheckUntil} />}
  </div>
);
