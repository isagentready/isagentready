/**
 * The page of one monitored site. Port of `MonitoringComponents.Dashboard`,
 * `Setup.starting_point_setup/1`, `Setup.alert_schedule_setup/1`,
 * `Recovery.ownership_recovery/1` and `Workspace.save_to_workspace/1`.
 *
 * Each action is a form post to `/:locale/monitoring/:site_id`. The tabs are
 * links (`?tab=history`, `?tab=settings`), so they work without JavaScript.
 * With a lost ownership (`reverify`) the page shows the recovery and no
 * manage action.
 */
import { FaviconTile } from "@isagentready/ui/atoms/favicon-tile";
import { m } from "@isagentready/i18n";
import type { Notice } from "@isagentready/monitoring-page/model";
import { type ReactElement, useState } from "react";
import { text } from "./copy.ts";
import { displayValue } from "./display.ts";
import { History } from "./history.tsx";
import { Overview } from "./overview.tsx";
import { ActionButton, ActionLink, type PillTone, StatusPill } from "./parts.tsx";
import { AlertScheduleSetup } from "./schedule.tsx";
import { Settings } from "./settings.tsx";
import { type SiteProps, type SiteTab, type SiteView, tabHref } from "./site-parts.tsx";
import { cadenceText } from "./site-status.ts";
import { StartingPointSetup } from "./starting-point.tsx";

export type { SiteTab } from "./site-parts.tsx";

const sitePill = ({
  view,
  locale,
}: SiteProps): { readonly tone: PillTone; readonly text: string } => {
  switch (view.projection.displayState) {
    case "paused":
      return { tone: "neutral", text: m.default_paused_12fc3b8d({}, { locale }) };
    case "ownership_lost":
      return { tone: "low", text: text("verification_needed", locale) };
    default:
      return { tone: "high", text: m.default_active_70f49dfd({}, { locale }) };
  }
};

/** The facts below the domain: the rhythm, the proof and the recipient. */
const siteFacts = ({ view, locale }: SiteProps): string => {
  // An expired ownership changes the capability only. The status and the schedule stay.
  const current = view.capability === "manage";
  const facts = [current ? cadenceText(view, locale) : text("checking_stopped", locale)];
  if (view.site.status === "verified" && current) {
    facts[1] = text("verification_confirmed", locale);
  }
  const email = view.site.maskedEmail;
  const alerts =
    email === null ? "" : ` ${m.web_alerts_go_to_email_cfb42af0({ email }, { locale })}`;
  return `${facts.map((fact) => `${fact}.`).join(" ")}${alerts}`;
};

/** A domain above this length uses the small heading, so that it keeps few lines. */
const shortDomainLength = 20;

const SiteHeader = (props: SiteProps): ReactElement => {
  const { view, locale } = props;
  const domain = displayValue(view.site.domain);
  const short = domain.length <= shortDomainLength;
  const pill = sitePill(props);
  return (
    <header className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-12">
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-2.5">
          <span className={short ? "max-sm:hidden" : ""}>
            <FaviconTile domain={domain} size="md" />
          </span>
          <h1
            title={domain}
            className={`min-w-0 font-display font-extrabold wrap-anywhere ${short ? "text-4xl leading-[38px] tracking-[-0.03em] sm:text-5xl sm:tracking-[-0.035em] sm:leading-[46px]" : "flex-1 text-2xl leading-7 tracking-[-0.02em] sm:flex-initial sm:text-4xl sm:leading-10"}`}
          >
            {domain}
          </h1>
          <StatusPill tone={pill.tone} className="py-1! max-sm:hidden">
            {pill.text}
          </StatusPill>
        </div>
        <p className="mt-3 font-mono text-xs leading-4 text-muted wrap-anywhere max-sm:hidden">
          {siteFacts(props)}
        </p>
      </div>
      {view.selectedChecks.length > 0 && view.projection.displayState !== "ownership_lost" && (
        <ActionLink
          href={`${tabHref(locale, view.site.id, "overview")}#monitoring-selected-checks`}
          tone="strong"
          className="shrink-0 self-start bg-base-200 font-semibold! max-sm:hidden lg:self-auto"
        >
          {text("view_selected_checks", locale)}
        </ActionLink>
      )}
    </header>
  );
};

const tabs = { overview: "tab_overview", history: "tab_history", settings: "settings" } as const;
const tabOrder = ["overview", "history", "settings"] as const;

const SiteTabs = ({ view, locale, tab }: SiteProps & { readonly tab: SiteTab }): ReactElement => (
  <nav
    aria-label={text("dashboard_title", locale)}
    className="mt-4 flex gap-5 border-b border-border max-sm:-mx-5 max-sm:px-5 sm:mt-7 sm:gap-7"
  >
    {tabOrder.map((item) => (
      <a
        key={item}
        href={tabHref(locale, view.site.id, item)}
        aria-current={item === tab ? "page" : undefined}
        className={`relative -mb-px border-b-2 pb-3 text-[15px] leading-[18px] transition-colors after:absolute after:-inset-x-2 after:-top-3 after:bottom-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:outline-2 focus-visible:after:outline-focus-ring ${item === tab ? "border-primary font-bold" : "border-transparent font-medium text-muted hover:text-base-content"}`}
      >
        {text(tabs[item], locale)}
      </a>
    ))}
  </nav>
);

/**
 * The form to save the site to the workspace. It posts one time: the save ends
 * the session of the site, so a second post can lose the cookie of the workspace.
 */
export const SaveToWorkspace = ({ locale }: Pick<SiteProps, "locale">): ReactElement => {
  const [busy, setBusy] = useState(false);
  return (
    <form
      id="save-to-workspace"
      method="post"
      action={`/${locale}/monitoring/workspace`}
      onSubmit={() => setBusy(true)}
      className="mt-6 flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-[20px] border border-border bg-base-200 p-5 sm:px-6"
    >
      <p className="min-w-0 text-sm leading-[21px] text-muted">
        {text("workspace_benefit", locale)}
      </p>
      <ActionButton type="submit" tone="outline" disabled={busy}>
        {text("save_to_workspace", locale)}
      </ActionButton>
    </form>
  );
};

type SitePageProps = SiteProps & {
  readonly tab: SiteTab;
  readonly emailError: string | null;
  /** The message of the outcome import panel, which shows inside the panel. */
  readonly outcomeNotice?: Notice | null;
};

/** The dashboard with its three tabs. */
const Dashboard = ({
  tab,
  emailError,
  outcomeNotice = null,
  ...props
}: SitePageProps): ReactElement => (
  <section
    id="monitoring-dashboard"
    className="content-product overflow-x-clip px-5 pt-6 pb-24 font-body text-base-content sm:px-6 sm:pt-8"
  >
    <SiteHeader {...props} />
    <SiteTabs {...props} tab={tab} />
    <div className="mt-5 sm:mt-8">
      {tab === "overview" && <Overview {...props} />}
      {tab === "history" && <History {...props} />}
      {tab === "settings" && (
        <Settings {...props} emailError={emailError} outcomeNotice={outcomeNotice} />
      )}
    </div>
    {!props.view.workspace && props.view.capability === "manage" && (
      <SaveToWorkspace locale={props.locale} />
    )}
  </section>
);

type Step = "starting-point" | "schedule" | "dashboard";

const stepOf = (view: SiteView): Step => {
  if (!view.hasPolicy) {
    return view.capability === "manage" ? "starting-point" : "dashboard";
  }
  return view.site.schedule === null && view.projection.state === "configure_alerts"
    ? "schedule"
    : "dashboard";
};

/** The site page: the next step of an open setup, or the dashboard. */
export const SitePage = (props: SitePageProps): ReactElement => {
  switch (stepOf(props.view)) {
    case "starting-point":
      return <StartingPointSetup view={props.view} locale={props.locale} />;
    case "schedule":
      return <AlertScheduleSetup view={props.view} locale={props.locale} />;
    case "dashboard":
      return <Dashboard {...props} />;
  }
};
