/**
 * The monitoring page of `/:locale/monitoring` and `/:locale/monitoring/:site_id`.
 * Port of `monitoring_live.html.heex`: the sign-out form, then the view of
 * the session (acquisition, setup, workspace, site or the locked page).
 */
import { m } from "@isagentready/i18n";
import type {
  ActionAnswer,
  MonitoringView,
  Notice,
  WorkspaceSite,
} from "@isagentready/monitoring-page/model";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { Icon } from "@isagentready/ui/core/icon";
import { LocalTime } from "@isagentready/ui/monitoring/local-time";
import type { ReactElement } from "react";
import { Acquisition, WorkspaceSignInForm } from "./acquisition.tsx";
import { linkText, noticeText, text } from "./copy.ts";
import { displayValue } from "./display.ts";
import type { Locale } from "./paths.ts";
import { SetupPage } from "./setup.tsx";
import { isOutcomeNotice } from "./outcome-imports.tsx";
import { NoticeMessage, PrivateAccessRequired, SitePage, type SiteTab } from "./site.tsx";

/** What a page render needs. */
interface MonitoringPageData {
  readonly view: MonitoringView | null;
  readonly notice: Notice | null;
  /** The answer of a form post that renders this page again. */
  readonly posted: ActionAnswer | null;
  readonly recoveryOpen: boolean;
  readonly tab: SiteTab;
}

const workspaceStatus: Readonly<Record<WorkspaceSite["status"], string>> = {
  active: "workspace_status_active",
  paused: "workspace_status_paused",
  needs_confirmation: "workspace_status_needs_confirmation",
  setting_up: "workspace_status_setting_up",
};

const workspaceStatusBadge: Readonly<Record<WorkspaceSite["status"], string>> = {
  active: "bg-success/15 text-success-strong",
  paused: "bg-base-300/70 text-base-content/80",
  needs_confirmation: "bg-error/15 text-error-strong",
  setting_up: "bg-warning/15 text-warning-strong",
};

const workspaceResult: Readonly<Record<WorkspaceSite["latestResult"], string>> = {
  on_track: "workspace_result_on_track",
  needs_attention: "workspace_result_needs_attention",
  in_progress: "workspace_result_in_progress",
  failed: "workspace_result_failed",
  review_needed: "workspace_result_review_needed",
  no_change: "workspace_result_no_change",
  not_available_yet: "workspace_result_not_available",
};

/** Port of `workspace_overview/1` and `workspace_site_card/1`. */
const Workspace = ({
  sites,
  locale,
}: {
  readonly sites: ReadonlyArray<WorkspaceSite>;
  readonly locale: Locale;
}): ReactElement => (
  <section
    id="monitoring-workspace"
    aria-labelledby="monitoring-workspace-heading"
    className="content-product min-w-0 px-4 pb-24 pt-8 sm:px-6 sm:pt-12"
  >
    <header className="flex min-w-0 flex-col gap-5 border-b border-base-content/10 pb-8 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <DisplayHeading editorial id="monitoring-workspace-heading" level="h1" size="lg">
          {text("workspace_heading", locale)}
        </DisplayHeading>
        <p className="mt-3 max-w-2xl text-base leading-relaxed text-base-content/65 sm:text-lg">
          {text("workspace_benefit", locale)}
        </p>
      </div>
      <Button
        href={`/${locale}/monitoring?new=1`}
        variant="primary"
        icon="ph-plus"
        className="min-h-11 shrink-0 self-start sm:self-auto"
      >
        {text("workspace_add_site", locale)}
      </Button>
    </header>
    <div className="mt-8 min-w-0">
      <DisplayHeading editorial id="workspace-sites-heading" level="h2" size="md">
        {text("workspace_sites_heading", locale)}
      </DisplayHeading>
      {sites.length === 0 ? (
        <Card id="monitoring-workspace-empty" surface="default" className="mt-5">
          <p className="font-semibold">{text("workspace_empty", locale)}</p>
          <p className="mt-2 text-sm leading-relaxed text-base-content/65">
            {text("workspace_benefit", locale)}
          </p>
        </Card>
      ) : (
        <div className="mt-5 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4">
          {sites.map((site) => (
            <Card
              key={site.id}
              tag="article"
              id={`workspace-site-${site.id}`}
              surface="elevated"
              className="flex min-w-0 flex-col"
            >
              <h3 className="min-w-0 break-words text-lg font-bold [overflow-wrap:anywhere]">
                {displayValue(site.domain)}
              </h3>
              <dl className="mt-5 grid min-w-0 gap-3.5 text-sm">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <dt className="text-base-content/70">{text("workspace_status", locale)}</dt>
                  <dd
                    data-field="status"
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${workspaceStatusBadge[site.status]}`}
                  >
                    {text(workspaceStatus[site.status], locale)}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-base-content/70">{text("workspace_last_result", locale)}</dt>
                  <dd data-field="latest-result" className="min-w-0 font-semibold">
                    <span>{text(workspaceResult[site.latestResult], locale)}</span>
                    {site.latestResultAt !== null && (
                      <LocalTime
                        id={`workspace-site-${site.id}-latest-result-at`}
                        date={new Date(site.latestResultAt)}
                        locale={locale}
                        prefix=""
                        className="mt-0.5 block text-xs font-normal text-base-content/70"
                      />
                    )}
                  </dd>
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-base-content/70">{text("next_check", locale)}</dt>
                  <dd data-field="next-check" className="min-w-0 font-semibold">
                    {site.nextCheckAt === null ? (
                      text("check_schedule_not_set", locale)
                    ) : (
                      <LocalTime
                        id={`workspace-site-${site.id}-next-check-at`}
                        date={new Date(site.nextCheckAt)}
                        locale={locale}
                        prefix=""
                      />
                    )}
                  </dd>
                </div>
              </dl>
              <div className="mt-auto pt-6">
                <Button
                  href={`/${locale}/monitoring/${site.id}`}
                  variant="outline"
                  trailingIcon="ph-arrow-right"
                  fullWidth
                  className="min-h-11"
                >
                  {text("workspace_open_site", locale)}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  </section>
);

const SessionBar = ({
  locale,
  showBack = false,
}: {
  readonly locale: Locale;
  readonly showBack?: boolean;
}): ReactElement => (
  <div
    className={`content-product flex min-w-0 flex-wrap items-center gap-3 px-4 pt-4 sm:px-6 sm:pt-6 ${showBack ? "justify-between" : "justify-end"}`}
  >
    {showBack && (
      <nav aria-label={text("workspace_back", locale)} className="min-w-0">
        <a
          id="workspace-back-link"
          href={`/${locale}/monitoring`}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 py-2 font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <Icon name="ph-arrow-left" className="size-4" />
          {text("workspace_back", locale)}
        </a>
      </nav>
    )}
    <form id="monitoring-sign-out" method="post" action={`/${locale}/monitoring/logout`}>
      <Button type="submit" variant="outline" icon="ph-sign-out">
        {linkText.signOut(locale)}
      </Button>
    </form>
  </div>
);

/** The page when the API Worker did not answer. */
const Unavailable = ({
  locale,
  retryHref,
}: {
  readonly locale: Locale;
  readonly retryHref: string;
}): ReactElement => (
  <section className="mx-auto w-full max-w-2xl px-5 py-16 sm:px-8">
    <AlertCard
      editorial
      headingLevel="h1"
      surface="default"
      icon="ph-warning-bold"
      iconColor="error"
      title={m.web_monitoring_is_temporarily_unavailable_aad978b1({}, { locale })}
      description={m.web_we_could_not_load_monitoring_right_bbd66b9a({}, { locale })}
    >
      <div className="mt-5">
        <Button href={retryHref} variant="primary" shape="pill" size="sm">
          {m.web_try_again_79dded10({}, { locale })}
        </Button>
      </div>
    </AlertCard>
  </section>
);

interface ViewRenderProps {
  readonly data: MonitoringPageData;
  readonly locale: Locale;
  readonly notice: Notice | null;
  readonly form: ActionAnswer["form"];
  readonly message: string | null;
}

const renderAcquisition = (
  _view: Extract<MonitoringView, { readonly _tag: "Acquisition" }>,
  { data, locale, form, message }: ViewRenderProps,
): ReactElement => {
  const isWorkspaceForm = form?.name === "workspace";
  return (
    <>
      <Acquisition
        locale={locale}
        form={form}
        message={isWorkspaceForm ? null : message}
        recoveryOpen={data.recoveryOpen}
      />
      <WorkspaceSignInForm
        locale={locale}
        form={isWorkspaceForm ? form : null}
        message={isWorkspaceForm ? message : null}
      />
    </>
  );
};

const renderSite = (
  view: Extract<MonitoringView, { readonly _tag: "Site" }>,
  { data, locale, notice, form }: ViewRenderProps,
): ReactElement => {
  const isEmailChange = form?.name === "email_change";
  const emailKey = isEmailChange ? form.errors["email"] : undefined;
  return (
    <>
      <SessionBar locale={locale} showBack={view.workspace} />
      <NoticeMessage
        notice={isEmailChange || isOutcomeNotice(notice) ? null : notice}
        locale={locale}
      />
      <SitePage
        view={view}
        locale={locale}
        tab={isEmailChange ? "settings" : data.tab}
        emailError={emailKey === undefined ? null : text(emailKey, locale)}
        outcomeNotice={isOutcomeNotice(notice) ? notice : null}
      />
    </>
  );
};

const renderView = (view: MonitoringView, props: ViewRenderProps): ReactElement => {
  const { data, locale, notice, form, message } = props;
  switch (view._tag) {
    case "Acquisition":
      return renderAcquisition(view, props);
    case "PrivateAccessRequired":
      return (
        <>
          <NoticeMessage notice={notice} locale={locale} />
          <PrivateAccessRequired siteId={view.siteId} locale={locale} />
        </>
      );
    case "Setup":
      return (
        <>
          <SessionBar locale={locale} />
          <SetupPage
            locale={locale}
            domain={view.domain}
            instructions={view.instructions}
            notice={notice}
          />
        </>
      );
    case "Workspace":
      return (
        <>
          <SessionBar locale={locale} />
          <NoticeMessage notice={notice} locale={locale} />
          <Workspace sites={view.sites} locale={locale} />
        </>
      );
    case "WorkspaceNewSite":
      return (
        <>
          <SessionBar locale={locale} showBack />
          <Acquisition
            locale={locale}
            form={form}
            message={message}
            recoveryOpen={data.recoveryOpen}
            newSite
          />
        </>
      );
    case "Site":
      return renderSite(view, props);
    default: {
      const exhaustive: never = view;
      return exhaustive;
    }
  }
};

/** The monitoring page. */
export const MonitoringPage = ({
  data,
  locale,
  retryHref,
}: {
  readonly data: MonitoringPageData;
  readonly locale: Locale;
  readonly retryHref?: string | undefined;
}): ReactElement => {
  const { view, posted } = data;
  if (view === null) {
    return <Unavailable locale={locale} retryHref={retryHref ?? `/${locale}/monitoring`} />;
  }
  const notice = posted?.notice ?? data.notice;
  const form = posted?.form ?? null;
  const message = notice === null ? null : noticeText(notice.key, locale);
  return renderView(view, { data, locale, notice, form, message });
};
