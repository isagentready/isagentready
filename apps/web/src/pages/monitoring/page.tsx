/**
 * The monitoring page of `/:locale/monitoring` and `/:locale/monitoring/:site_id`.
 * Port of `monitoring_live.html.heex`: the sign-out form, then the view of
 * the session (acquisition, setup, workspace, site or the locked page).
 */
import { m } from "@isagentready/i18n";
import type { ActionAnswer, MonitoringView, Notice } from "@isagentready/monitoring-page/model";
import type { ReactElement, ReactNode } from "react";
import { Acquisition, NewSite, WorkspaceSignInForm } from "./acquisition.tsx";
import { noticeText, text } from "./copy.ts";
import { NoticeMessage } from "./notice.tsx";
import { isOutcomeNotice } from "./outcome-imports.tsx";
import {
  ActionLink,
  CardActions,
  CardPage,
  inlineLinkClass,
  PageWash,
  sectionTitle,
} from "./parts.tsx";
import type { Locale } from "./paths.ts";
import { SessionBar } from "./session-bar.tsx";
import { SetupPage } from "./setup.tsx";
import { SitePage, type SiteTab } from "./site.tsx";
import { Workspace } from "./workspace.tsx";

/** What a page render needs. */
interface MonitoringPageData {
  readonly view: MonitoringView | null;
  readonly notice: Notice | null;
  /** The answer of a form post that renders this page again. */
  readonly posted: ActionAnswer | null;
  readonly recoveryOpen: boolean;
  readonly tab: SiteTab;
}

/** The page when the API Worker did not answer. */
const Unavailable = ({
  locale,
  retryHref,
}: {
  readonly locale: Locale;
  readonly retryHref: string;
}): ReactElement => (
  <CardPage headingId="monitoring-unavailable-heading">
    <h1 id="monitoring-unavailable-heading" className={sectionTitle}>
      {m.web_monitoring_is_temporarily_unavailable_aad978b1({}, { locale })}
    </h1>
    <p className="text-sm leading-[22px] text-muted">
      {m.web_we_could_not_load_monitoring_right_bbd66b9a({}, { locale })}
    </p>
    <CardActions>
      <ActionLink href={retryHref}>{m.web_try_again_79dded10({}, { locale })}</ActionLink>
    </CardActions>
  </CardPage>
);

/** A site route without access. The same page for every site id. */
const PrivateAccessRequired = ({
  siteId,
  locale,
  banner,
}: {
  readonly siteId: string;
  readonly locale: Locale;
  readonly banner: ReactNode;
}): ReactElement => (
  <CardPage headingId="monitoring-locked-heading" banner={banner}>
    <h1 id="monitoring-locked-heading" className={sectionTitle}>
      {text("private_access_required", locale)}
    </h1>
    <p className="text-sm leading-[22px] text-muted">{text("session_expired", locale)}</p>
    <p className="text-[13px] leading-5 text-muted">
      {text("legacy_access_summary", locale)}{" "}
      <a
        className={`${inlineLinkClass} inline-block py-1`}
        href={`/${locale}/monitoring/${encodeURIComponent(siteId)}/legacy-access`}
      >
        {text("legacy_access_link", locale)}
      </a>
    </p>
    <CardActions>
      <ActionLink href={`/${locale}/monitoring`}>{text("request_private_link", locale)}</ActionLink>
    </CardActions>
  </CardPage>
);

interface ViewRenderProps {
  readonly data: MonitoringPageData;
  readonly locale: Locale;
  readonly notice: Notice | null;
  readonly form: ActionAnswer["form"];
}

const renderAcquisition = ({ data, locale, form, notice }: ViewRenderProps): ReactElement => {
  const isWorkspaceForm = form?.name === "workspace";
  return (
    <PageWash tone="hero">
      <Acquisition
        locale={locale}
        form={form}
        notice={isWorkspaceForm ? null : notice}
        recoveryOpen={data.recoveryOpen}
      />
      <WorkspaceSignInForm
        locale={locale}
        form={isWorkspaceForm ? form : null}
        notice={isWorkspaceForm ? notice : null}
      />
    </PageWash>
  );
};

type SiteMessages = {
  readonly tab: MonitoringPageData["tab"];
  readonly emailError: string | null;
  /** The notice above the page. */
  readonly page: Notice | null;
  /** The notice inside the import panel. */
  readonly imports: Notice | null;
};

/** The place of each message: at the e-mail field, in the import panel or above the page. */
const siteMessages = ({ data, locale, notice, form }: ViewRenderProps): SiteMessages => {
  if (form?.name === "email_change") {
    const key = form.errors["email"];
    const emailError = key === undefined ? null : noticeText(key, locale);
    return { tab: "settings", emailError, page: null, imports: null };
  }
  const place = isOutcomeNotice(notice)
    ? { page: null, imports: notice }
    : { page: notice, imports: null };
  return { tab: data.tab, emailError: null, ...place };
};

const renderSite = (
  view: Extract<MonitoringView, { readonly _tag: "Site" }>,
  props: ViewRenderProps,
): ReactElement => {
  const { locale } = props;
  const messages = siteMessages(props);
  const floating = !view.workspace && view.hasPolicy && messages.page === null;
  return (
    <PageWash tone="bar">
      {!floating && <SessionBar locale={locale} showBack={view.workspace} />}
      <NoticeMessage notice={messages.page} locale={locale} />
      <div className={floating ? "relative lg:pt-6" : undefined}>
        <SitePage
          view={view}
          locale={locale}
          tab={messages.tab}
          emailError={messages.emailError}
          outcomeNotice={messages.imports}
        />
        {floating && <SessionBar locale={locale} floating />}
      </div>
    </PageWash>
  );
};

const renderView = (view: MonitoringView, props: ViewRenderProps): ReactElement => {
  const { data, locale, notice, form } = props;
  switch (view._tag) {
    case "Acquisition":
      return renderAcquisition(props);
    case "PrivateAccessRequired":
      return (
        <PrivateAccessRequired
          siteId={view.siteId}
          locale={locale}
          banner={<NoticeMessage notice={notice} locale={locale} />}
        />
      );
    case "Setup":
      return (
        <PageWash tone="hero">
          <SessionBar locale={locale} />
          <SetupPage
            locale={locale}
            domain={view.domain}
            instructions={view.instructions}
            notice={notice}
          />
        </PageWash>
      );
    case "Workspace":
      return (
        <PageWash tone="hero">
          <NoticeMessage notice={notice} locale={locale} />
          <Workspace sites={view.sites} locale={locale} />
        </PageWash>
      );
    case "WorkspaceNewSite":
      return (
        <PageWash tone="hero">
          <SessionBar locale={locale} showBack />
          <NewSite locale={locale} form={form} notice={notice} recoveryOpen={data.recoveryOpen} />
        </PageWash>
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
  return renderView(view, { data, locale, notice, form });
};
