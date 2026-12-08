/**
 * The sections of the site audit pages. Port of the template of
 * `SiteAuditLive`. Every value from the audited site (a URL, an error, the
 * evidence) renders as text. A reference renders as a link only for an
 * `http` or `https` URL.
 */
import { m } from "@isagentready/i18n";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { Card } from "@isagentready/ui/cards/card";
import { StatCard } from "@isagentready/ui/cards/stat-card";
import { Button } from "@isagentready/ui/core/button";
import type { ReactElement, Ref } from "react";
import type {
  ComparisonView,
  FindingView,
  OrderState,
  OrderView,
  Plan,
  ReportView,
} from "../server/site-audits.ts";

const fieldOf = (input: unknown, key: string): unknown =>
  typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;

/** The input of the order loader: the order id, and whether the reports load too. */
export const orderRequest = (
  input: unknown,
): { readonly id: string; readonly reports: boolean } => {
  const id = fieldOf(input, "id");
  return { id: typeof id === "string" ? id : "", reports: fieldOf(input, "reports") !== false };
};

/** What the progress looks at: a change of one of these values reloads the page. */
export const progressKey = (view: OrderView): string =>
  view.progress === null
    ? `${view.state}:${view.queuePlace ?? ""}`
    : `${view.state}:${view.progress.checked}:${view.progress.unavailable}`;

/** A state that the page looks at again: payment, queue or crawl. */
export const isLive = (state: OrderState): boolean =>
  state === "pending" || state === "preparing" || state === "queued" || state === "running";

/** `price/1`: euro, without `.00`. */
export const price = (cents: number): string => `€${(cents / 100).toFixed(2).replace(/\.00$/, "")}`;

/** `score/1`. */
const score = (value: number | null): string =>
  value === null ? m.default_unavailable_71d96937() : `${Math.round(value)}/100`;

/** `status_text/2`. */
const statusText = (state: OrderState): string => {
  switch (state) {
    case "pending":
      return m.default_awaiting_payment_confirmation_102a3510();
    case "expired":
      return m.default_checkout_expired_220a4c5a();
    case "refunded":
      return m.default_payment_refunded_completed_evidence_remains_available_ce9e37c2();
    case "queued":
      return m.default_your_audit_is_queued_888bc05e();
    case "running":
      return m.default_checking_your_website_b25c7f2f();
    case "completed":
      return m.default_audit_completed_789e7543();
    case "failed":
      return m.default_audit_could_not_complete_0096e5ed();
    case "preparing":
      return m.default_payment_verified_preparing_your_audit_91f7f083();
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
};

/** The label of a purchase option. */
export const planLabel = (plan: Plan): string =>
  `${m.default_up_to_pages_pages_85f7eb92({ pages: String(plan.maxPages) })} · ${price(plan.amountCents)}`;

/** The notices of a redirect after a refused action, by the `notice` query value. */
export type Notice = "checkout_failed" | "checkout_unavailable" | "run_refused";

export const noticeOf = (value: unknown): Notice | null =>
  value === "checkout_failed" || value === "checkout_unavailable" || value === "run_refused"
    ? value
    : null;

const noticeText = (notice: Notice): string => {
  switch (notice) {
    case "checkout_failed":
      return m.default_checkout_could_not_start_check_the_b0efcaad();
    case "checkout_unavailable":
      return m.default_this_checkout_is_no_longer_available_29effd19();
    case "run_refused":
      return m.default_this_run_cannot_start_check_the_fee8e96e();
    default: {
      const exhaustive: never = notice;
      return exhaustive;
    }
  }
};

/** The inline alert banner for a redirected checkout or run notice. */
export const NoticeFlash = ({ notice }: { readonly notice: Notice | null }): ReactElement | null =>
  notice === null ? null : (
    <div
      role="alert"
      className="mt-6 flex items-start gap-3 rounded-2xl border border-error/30 bg-error/10 px-4 py-3.5 text-sm font-semibold text-error-strong"
    >
      <span className="ph-warning-circle-bold mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <p>{noticeText(notice)}</p>
    </div>
  );

/** The calm notice of the acquisition page when checkout is paused. */
export const CheckoutUnavailable = (): ReactElement => (
  <AlertCard
    editorial
    surface="default"
    icon="ph-info-bold"
    iconColor="default"
    title={m.default_checkout_is_currently_unavailable_00a85f61()}
    description={m.default_the_free_homepage_scan_is_still_d02e1b34()}
  />
);

/** `Calendar.strftime(deadline, "%Y-%m-%d %H:%M UTC")`. */
const deadlineText = (millis: number): string =>
  `${new Date(millis).toISOString().slice(0, 16).replace("T", " ")} UTC`;

const isHttpUrl = (url: string): boolean => /^https?:\/\//i.test(url);

/** One repair task with its evidence. */
const Finding = ({ finding }: { readonly finding: FindingView }): ReactElement => {
  const references = finding.references.filter((reference) => isHttpUrl(reference.url));
  return (
    <Card surface="default">
      <DisplayHeading level="h3" size="xs" editorial className="mb-4">
        {finding.title}
      </DisplayHeading>
      <p>{finding.recommendation}</p>
      {finding.why !== null && <p className="mt-2 text-base-content/70">{finding.why}</p>}
      <details className="group mt-4">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg font-semibold text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
          <span>
            {m.default_evidence_on_count_urls_ffc239bb({ count: String(finding.affectedTotal) })}
          </span>
          <span
            className="ph-caret-down size-4 text-base-content/70 transition-transform duration-200 group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <ul className="mt-3 space-y-3 text-sm">
          {finding.affected.map((item) => (
            <li key={item.url} className="rounded-xl border border-base-300/60 bg-base-100/80 p-3">
              <span className="font-mono break-all">{item.url}</span>
              {item.detail !== null && item.detail !== "" && (
                <p className="mt-1 break-words text-base-content/75">{item.detail}</p>
              )}
            </li>
          ))}
        </ul>
        {finding.codeExample !== null && finding.codeExample !== "" && (
          <pre
            tabIndex={0}
            className="mt-4 overflow-x-auto rounded-xl border border-base-300/60 bg-base-100 p-4 text-sm"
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
    </Card>
  );
};

const Comparison = ({ comparison }: { readonly comparison: ComparisonView }): ReactElement => (
  <Card surface="default">
    <DisplayHeading level="h2" size="xs" editorial className="mb-4">
      {m.default_recheck_comparison_500fbf77()}
    </DisplayHeading>
    {comparison.comparable ? (
      <p>
        {m.default_resolved_resolved_new_new_and_regressed_9aa8a2c3({
          resolved: String(comparison.resolved),
          new: String(comparison.new),
          regressed: String(comparison.regressed),
        })}
      </p>
    ) : (
      <p>{m.default_the_methodology_changed_scores_and_fixes_85ebd1cf()}</p>
    )}
    {comparison.coverageChanged && (
      <p className="mt-2 text-base-content/70">
        {m.default_page_coverage_changed_between_runs_only_28f41ec6()}
      </p>
    )}
  </Card>
);

/** The download buttons. */
const Exports = ({ base }: { readonly base: string }): ReactElement => (
  <div
    className="flex flex-wrap gap-3"
    role="group"
    aria-label={m.default_download_report_a78be92b()}
  >
    <Button href={`${base}/export/pdf`}>{m.default_pdf_report_40edb4c7()}</Button>
    <Button href={`${base}/export/md`}>{m.default_developer_tasks_2484dce1()}</Button>
    <Button href={`${base}/export/json`}>{m.default_json_data_ea40049b()}</Button>
    <Button href={`${base}/export/html`}>{m.default_printable_report_51ed0d48()}</Button>
  </div>
);

/** The report of the order: coverage, findings, page results and the recheck. */
export const ReportSection = ({
  view,
  report,
  base,
}: {
  readonly view: OrderView;
  readonly report: ReportView;
  readonly base: string;
}): ReactElement => (
  <div className="space-y-8">
    {view.incomplete && (
      <AlertCard
        editorial
        headingLevel="h2"
        title={m.default_incomplete_audit_evidence_3b05f26d()}
        description={m.default_the_audit_did_not_complete_the_7945c0a3()}
      />
    )}
    <div className={`grid gap-4 ${view.incomplete ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
      {!view.incomplete && (
        <StatCard
          surface="default"
          label={m.default_mean_page_readiness_bd82b5c1()}
          value={score(report.overallScore)}
          secondaryText={m.default_equal_weight_per_scored_url_1065abdb()}
        />
      )}
      <StatCard
        surface="default"
        label={m.default_pages_checked_177fc03c()}
        value={String(report.scanned)}
        secondaryText={m.default_limit_limit_5cb61752({ limit: String(report.limit) })}
      />
      <StatCard
        surface="default"
        label={m.default_unavailable_pages_861e64ef()}
        value={String(report.unavailable)}
        secondaryText={m.default_missing_evidence_prevents_complete_scoring_134452f1()}
      />
    </div>
    {report.truncated && (
      <AlertCard
        editorial
        headingLevel="h2"
        title={m.default_coverage_is_limited_cb699559()}
        description={m.default_the_crawl_reached_its_limit_or_02a0c582()}
      />
    )}
    <p className="text-sm text-base-content/70">
      {m.default_technical_readiness_checks_only_no_real_48e3c2df()}{" "}
      {m.default_methodology_85786190()} {report.methodologyVersion}
    </p>
    {!view.incomplete && <Exports base={base} />}
    {view.comparison !== null && <Comparison comparison={view.comparison} />}
    {(!view.incomplete || report.coreFindings.length > 0) && (
      <>
        <h2 className="text-2xl font-semibold">{m.default_priority_fixes_673156b0()}</h2>
        {!view.incomplete && report.coreFindings.length === 0 && (
          <p>{m.default_no_core_issues_were_found_in_13f46c2b()}</p>
        )}
        {report.coreFindings.map((finding) => (
          <Finding key={finding.id} finding={finding} />
        ))}
      </>
    )}
    {report.optionalFindings.length > 0 && (
      <details className="collapse collapse-arrow rounded-[1.25rem] border border-base-300/60 bg-base-200">
        <summary className="collapse-title font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring">
          {m.default_optional_opportunities_a9e0752e()}
        </summary>
        <div className="collapse-content space-y-4">
          <p>{m.default_emerging_and_informational_checks_are_separate_1eb7868f()}</p>
          {report.optionalFindings.map((finding) => (
            <Finding key={finding.id} finding={finding} />
          ))}
        </div>
      </details>
    )}
    <h2 className="text-2xl font-semibold">{m.default_page_results_4e2c1496()}</h2>
    <div
      tabIndex={0}
      className="overflow-x-auto rounded-[1.25rem] border border-base-300/60 bg-base-200/40"
    >
      <table className="table">
        <caption className="sr-only">
          {m.default_audited_urls_status_and_readiness_score_8b58834e()}
        </caption>
        <thead>
          <tr>
            <th scope="col">{m.default_url_beb583c4()}</th>
            <th scope="col">{m.default_status_c45f2785()}</th>
            <th scope="col">{m.default_readiness_fd514081()}</th>
          </tr>
        </thead>
        <tbody>
          {report.pages.map((page) => (
            <tr key={page.url}>
              <td className="break-all max-w-lg">
                <span className="font-mono text-xs sm:text-sm">{page.url}</span>
                {page.error !== null && (
                  <p className="mt-1 text-sm text-error-strong">{page.error}</p>
                )}
              </td>
              <td>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    page.status === "failed"
                      ? "bg-error/15 text-error-strong"
                      : "bg-success/15 text-success-strong"
                  }`}
                >
                  {page.status}
                </span>
              </td>
              <td className="font-semibold tabular-nums">{score(page.score)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {view.recheckUntil !== null && (
      <Card surface="default">
        <DisplayHeading level="h2" size="xs" editorial className="mb-4">
          {m.default_verify_your_fixes_387b64aa()}
        </DisplayHeading>
        <p>
          {m.default_one_full_recheck_is_included_available_0ee3e605({
            deadline: deadlineText(view.recheckUntil),
          })}
        </p>
        <form action={`${base}/recheck`} method="post" className="mt-4">
          <Button type="submit" variant="primary">
            {m.default_run_included_recheck_84621937()}
          </Button>
        </form>
      </Card>
    )}
  </div>
);

const stateBadgeClass = (state: OrderState): string => {
  switch (state) {
    case "completed":
      return "bg-success/15 text-success-strong";
    case "failed":
      return "bg-error/15 text-error-strong";
    case "running":
    case "preparing":
      return "bg-primary/15 text-primary";
    case "pending":
    case "queued":
      return "bg-warning/15 text-warning-strong";
    case "expired":
    case "refunded":
      return "bg-base-300/70 text-base-content/80";
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
};

/** The status card of an order: the URL, the state, the progress and the run actions. */
export const OrderCard = ({
  view,
  base,
  locale,
  statusRef,
}: {
  readonly view: OrderView;
  readonly base: string;
  readonly locale: string;
  readonly statusRef: Ref<HTMLParagraphElement>;
}): ReactElement => {
  const checkedPercent =
    view.progress !== null && view.maxPages > 0
      ? Math.min(100, Math.round((view.progress.checked / view.maxPages) * 100))
      : 0;
  return (
    <Card surface="default">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <DisplayHeading level="h2" size="xs" editorial>
          {m.default_your_private_audit_92018c14()}
        </DisplayHeading>
        <span
          className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold ${stateBadgeClass(view.state)}`}
        >
          {(view.state === "running" || view.state === "preparing" || view.state === "queued") && (
            <span className="loading loading-spinner loading-xs" aria-hidden="true" />
          )}
          {view.state === "completed" && (
            <span className="ph-check-circle-bold size-3.5" aria-hidden="true" />
          )}
          {view.state === "failed" && (
            <span className="ph-warning-circle-bold size-3.5" aria-hidden="true" />
          )}
          <span>{statusText(view.state)}</span>
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-base-300/60 bg-base-100/80 px-4 py-3">
        <p className="font-mono text-sm break-all">{view.url}</p>
        <TextLink variant="primary" size="sm" icon="ph-link-simple" href={`${base}/access-link`}>
          {m.default_save_private_access_link_5b6b8457()}
        </TextLink>
      </div>
      <p
        className="mt-5 rounded font-semibold text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        role="status"
        aria-live="polite"
        tabIndex={-1}
        ref={statusRef}
      >
        {statusText(view.state)}
      </p>
      {view.state === "queued" && view.queuePlace !== null && (
        <p className="mt-2 text-sm text-base-content/75">
          {m.web_place_position_in_the_audit_queue_4eec6729({ position: String(view.queuePlace) })}
        </p>
      )}
      {view.state === "running" && view.progress !== null && (
        <div className="mt-3 space-y-2">
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-base-300/70"
            aria-hidden="true"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-300"
              style={{ width: `${Math.max(4, checkedPercent)}%` }}
            />
          </div>
          <p className="text-sm text-base-content/75 tabular-nums" aria-live="polite">
            {m.default_checked_pages_checked_failed_unavailable_limit_7a86808f({
              checked: String(view.progress.checked),
              failed: String(view.progress.unavailable),
              limit: String(view.maxPages),
            })}
          </p>
        </div>
      )}
      {view.state === "pending" && (
        <p className="mt-2 text-sm leading-relaxed text-base-content/75">
          {m.default_returning_from_checkout_does_not_confirm_76ed01fc()}
        </p>
      )}
      {(view.canResume || view.canStartNew) && (
        <div className="mt-5 flex flex-wrap items-center gap-4">
          {view.canResume && (
            <form action={`${base}/resume`} method="post">
              <Button type="submit" variant="primary">
                {m.default_resume_payment_a7f58206()}
              </Button>
            </form>
          )}
          {view.canStartNew && (
            <TextLink variant="primary" trailingIcon="ph-arrow-right" href={`/${locale}/audits`}>
              {m.default_start_a_new_checkout_5d656990()}
            </TextLink>
          )}
        </div>
      )}
      {view.retryAvailable && (
        <div className="mt-4 space-y-4">
          <p className="text-sm font-medium text-error-strong">
            {m.default_the_run_could_not_complete_you_2c430c9d()}
          </p>
          <form action={`${base}/retry`} method="post">
            <Button type="submit" variant="primary">
              {m.default_retry_audit_5e7da584()}
            </Button>
          </form>
        </div>
      )}
      {view.retryExhausted && (
        <div className="mt-4 space-y-2">
          <p className="text-sm text-base-content/80">
            {m.default_the_retry_limit_has_been_reached_e746751b()}
          </p>
          <TextLink variant="primary" trailingIcon="ph-arrow-right" href={`/${locale}/contact`}>
            {m.default_contact_us_about_this_audit_59483b09()}
          </TextLink>
        </div>
      )}
    </Card>
  );
};
