/**
 * The workspace of an owner: the saved websites, with the website that needs attention first.
 * Port of `workspace_overview/1` and `workspace_site_card/1`.
 */
import { FaviconTile } from "@isagentready/ui/atoms/favicon-tile";
import { m } from "@isagentready/i18n";
import type { WorkspaceSite } from "@isagentready/monitoring-page/model";
import { ShortTime } from "@isagentready/ui/monitoring/local-time";
import type { ReactElement, ReactNode } from "react";
import { text } from "./copy.ts";
import { displayValue } from "./display.ts";
import { ActionLink, type PillTone, StatusPill } from "./parts.tsx";
import type { Locale } from "./paths.ts";
import { SignOutForm } from "./session-bar.tsx";

const siteStates: Readonly<
  Record<
    WorkspaceSite["status"],
    { readonly label: string; readonly tone: PillTone; readonly rank: number }
  >
> = {
  setting_up: { label: "workspace_status_setting_up", tone: "mid", rank: 1 },
  needs_confirmation: { label: "workspace_status_needs_confirmation", tone: "mid", rank: 2 },
  active: { label: "workspace_status_active", tone: "high", rank: 3 },
  paused: { label: "workspace_status_paused", tone: "neutral", rank: 4 },
};

const results: Readonly<Record<WorkspaceSite["latestResult"], string>> = {
  on_track: "workspace_result_on_track",
  needs_attention: "workspace_result_needs_attention",
  in_progress: "workspace_result_in_progress",
  failed: "workspace_result_failed",
  review_needed: "workspace_result_review_needed",
  no_change: "workspace_result_no_change",
  not_available_yet: "workspace_result_not_available",
};

const needsAttention = (site: WorkspaceSite): boolean =>
  site.status === "active" &&
  (site.latestResult === "needs_attention" ||
    site.latestResult === "review_needed" ||
    site.latestResult === "failed");

const rankOf = (site: WorkspaceSite): number =>
  needsAttention(site) ? 0 : siteStates[site.status].rank;

const columns = "lg:grid-cols-[minmax(0,1fr)_170px_250px_232px] lg:gap-6";

const columnLabel =
  "font-mono text-[10px] leading-3 font-semibold uppercase tracking-[0.08em] text-muted";

/** A value of a row. Its label shows on small screens only, where the header row is hidden. */
const Cell = ({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactElement => (
  <div className="flex min-w-0 flex-col items-start gap-1.5 lg:gap-1">
    <dt className={`${columnLabel} lg:sr-only`}>{label}</dt>
    {children}
  </div>
);

const SiteRow = ({
  site,
  locale,
}: {
  readonly site: WorkspaceSite;
  readonly locale: Locale;
}): ReactElement => {
  const state = siteStates[site.status];
  const domain = displayValue(site.domain);
  return (
    <article
      id={`workspace-site-${site.id}`}
      className={`grid min-w-0 gap-4 border-b border-border px-5 py-5 last:border-b-0 sm:px-6 lg:items-center ${columns}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <FaviconTile domain={domain} size="sm" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3
            title={domain}
            className="text-base leading-5 font-bold wrap-anywhere lg:truncate lg:wrap-normal"
          >
            {domain}
          </h3>
          <p className="font-mono text-[11px] leading-[14px] text-muted">
            {text("next_check", locale)}:{" "}
            <span data-field="next-check">
              {site.nextCheckAt === null ? (
                text(
                  site.status === "needs_confirmation"
                    ? "checking_stopped"
                    : "check_schedule_not_set",
                  locale,
                )
              ) : (
                <ShortTime
                  id={`workspace-site-${site.id}-next-check-at`}
                  date={new Date(site.nextCheckAt)}
                  locale={locale}
                />
              )}
            </span>
          </p>
        </div>
      </div>
      <dl className="grid min-w-0 grid-cols-2 gap-4 lg:contents">
        <Cell label={text("workspace_status", locale)}>
          <dd data-field="status">
            <StatusPill tone={state.tone}>{text(state.label, locale)}</StatusPill>
          </dd>
        </Cell>
        <Cell label={text("workspace_last_result", locale)}>
          <dd data-field="latest-result" className="text-sm leading-[18px] font-semibold">
            {text(results[site.latestResult], locale)}
            {site.latestResultAt !== null && (
              <ShortTime
                id={`workspace-site-${site.id}-latest-result-at`}
                date={new Date(site.latestResultAt)}
                locale={locale}
                className="mt-1 block text-[13px] leading-[18px] font-normal text-muted"
              />
            )}
          </dd>
        </Cell>
      </dl>
      <div className="flex lg:justify-end">
        <ActionLink
          href={`/${locale}/monitoring/${site.id}`}
          tone={needsAttention(site) ? "primary" : "outline"}
          size="row"
          trailingIcon="ph-caret-right-bold"
          className="font-bold! whitespace-nowrap"
          aria-describedby={`workspace-site-${site.id}`}
        >
          {site.status === "setting_up"
            ? m.default_complete_monitoring_setup_ed95909b({}, { locale })
            : text("workspace_open_site", locale)}
        </ActionLink>
      </div>
    </article>
  );
};

const SiteTable = ({
  sites,
  locale,
}: {
  readonly sites: ReadonlyArray<WorkspaceSite>;
  readonly locale: Locale;
}): ReactElement => (
  <div className="overflow-clip rounded-[20px] border border-border bg-base-200">
    <div
      className={`hidden bg-base-300 px-6 py-3 lg:grid ${columns} ${columnLabel}`}
      aria-hidden="true"
    >
      <span>{m.web_website_2f0ccba4({}, { locale })}</span>
      <span>{text("workspace_status", locale)}</span>
      <span>{text("workspace_last_result", locale)}</span>
    </div>
    {sites
      .map((site, index) => ({ site, index }))
      .toSorted((a, b) => rankOf(a.site) - rankOf(b.site) || a.index - b.index)
      .map(({ site }) => (
        <SiteRow key={site.id} site={site} locale={locale} />
      ))}
  </div>
);

/** The overview of the saved websites. */
export const Workspace = ({
  sites,
  locale,
}: {
  readonly sites: ReadonlyArray<WorkspaceSite>;
  readonly locale: Locale;
}): ReactElement => (
  <section
    id="monitoring-workspace"
    aria-labelledby="monitoring-workspace-heading"
    className="content-product flex min-w-0 flex-col gap-8 px-5 pt-8 pb-12 font-body text-base-content sm:px-6 sm:pt-12 sm:pb-[72px]"
  >
    <header className="flex min-w-0 flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
      <div className="flex min-w-0 flex-col gap-3 sm:gap-4">
        <h1
          id="monitoring-workspace-heading"
          className="font-display text-[36px] leading-none font-extrabold tracking-[-0.04em] text-balance sm:text-[56px] sm:leading-[54px]"
        >
          {text("workspace_heading", locale)}
        </h1>
        <p className="text-base leading-[26px] text-muted">{text("workspace_benefit", locale)}</p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2.5">
        <SignOutForm locale={locale} />
        <ActionLink href={`/${locale}/monitoring?new=1`} icon="ph-plus-bold" className="px-5!">
          {text("workspace_add_site", locale)}
        </ActionLink>
      </div>
    </header>
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-base-content pt-3.5">
        <h2
          id="workspace-sites-heading"
          className="font-display text-2xl leading-[30px] font-bold tracking-[-0.01em]"
        >
          {text("workspace_sites_heading", locale)}
        </h2>
        {sites.length > 0 && (
          <p className="font-mono text-[11px] leading-[14px]">
            {m.web_count_website_sorted_by_what_needs_7b26a8cc({ count: sites.length }, { locale })}
          </p>
        )}
      </div>
      {sites.length === 0 ? (
        <p
          id="monitoring-workspace-empty"
          className="rounded-[20px] border border-border bg-base-200 p-5 text-base leading-5 font-semibold sm:p-6"
        >
          {text("workspace_empty", locale)}
        </p>
      ) : (
        <SiteTable sites={sites} locale={locale} />
      )}
    </div>
  </section>
);
