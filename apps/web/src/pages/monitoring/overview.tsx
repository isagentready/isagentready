/** The overview of one monitored site. Port of `MonitoringComponents.Dashboard.overview/1`. */
import { m } from "@isagentready/i18n";
import type { SelectedCheck } from "@isagentready/monitoring-page/model";
import { Icon } from "@isagentready/ui/core/icon";
import { ShortTime } from "@isagentready/ui/monitoring/local-time";
import type { ReactElement, ReactNode } from "react";
import { text } from "./copy.ts";
import { displayValue } from "./display.ts";
import {
  ActionButton,
  ActionLink,
  cardClass,
  inlineLinkClass,
  monoLine,
  type PillTone,
  StatusPill,
} from "./parts.tsx";
import { SettingsLocked, VerificationRecovery } from "./recovery.tsx";
import {
  ActionForm,
  bodyText,
  sideTitle,
  type SiteProps,
  type SiteView,
  smallText,
  tabHref,
} from "./site-parts.tsx";
import {
  cadenceText,
  emailState,
  operationText,
  requiredAction,
  type RequiredAction,
  resultLink,
  resultText,
  statusPill,
} from "./site-status.ts";
import { StandardsUpdate } from "./standards-update.tsx";

const levelPills: Readonly<
  Record<string, { readonly tone: PillTone; readonly label: typeof m.web_pass_cbacfc16 }>
> = {
  pass: { tone: "high", label: m.web_pass_cbacfc16 },
  partial: { tone: "mid", label: m.default_partial_6fc229a0 },
  fail: { tone: "low", label: m.web_fail_36964a8f },
};

/** The pill of a check level. An unknown level shows as it is. */
export const LevelPill = ({
  level,
  locale,
  plain = false,
}: {
  readonly level: string;
  readonly plain?: boolean;
  readonly locale: SiteProps["locale"];
}): ReactElement => {
  const pill = levelPills[level];
  return (
    <StatusPill
      tone={pill?.tone ?? "neutral"}
      plain={plain}
      className="min-w-[72px] font-bold! max-sm:border-transparent! sm:min-w-[84px]"
    >
      {pill === undefined ? displayValue(level) : pill.label({}, { locale })}
    </StatusPill>
  );
};

const CheckRow = ({
  check,
  locale,
}: {
  readonly check: SelectedCheck;
  readonly locale: SiteProps["locale"];
}): ReactElement => (
  <li className="flex min-w-0 flex-col gap-2.5 border-t border-border py-3.5 sm:flex-row sm:items-center sm:gap-5 sm:py-[18px]">
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <p className="text-[15px] leading-5 font-bold wrap-anywhere sm:text-base sm:leading-[22px]">
        {displayValue(check.name)}
      </p>
      <p className={`${monoLine} text-muted wrap-anywhere`}>{displayValue(check.id)}</p>
    </div>
    <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:gap-1">
      <span className="font-mono text-[10px] leading-3 font-semibold tracking-[0.08em] text-muted uppercase">
        {m.web_starting_level_df0a6475({}, { locale })}
      </span>
      <LevelPill level={check.level} locale={locale} />
    </div>
  </li>
);

/** The checks that monitoring compares, with the level that each one must keep. */
const SelectedChecks = ({ view, locale }: SiteProps): ReactElement => {
  const summary = m.web_selected_check_result_for_count_watched_53b3ae79(
    { count: view.projection.selectedCheckCount },
    { locale },
  );
  const line = "font-mono text-[10px] leading-3 font-semibold text-muted";
  if (view.selectedChecks.length === 0) {
    return (
      <p id="monitoring-selected-checks" className={`mt-5 scroll-mt-28 ${line}`}>
        {summary}
      </p>
    );
  }
  return (
    <section
      id="monitoring-selected-checks"
      aria-labelledby="monitoring-selected-checks-heading"
      className="mt-5 min-w-0 scroll-mt-28"
    >
      <div className="flex flex-wrap justify-between gap-x-6 gap-y-1 pb-3 max-sm:hidden">
        <h3 id="monitoring-selected-checks-heading" className={line}>
          {summary}
        </h3>
        <p id="monitoring-selected-result" className={line}>
          {resultText(view, locale)}
        </p>
      </div>
      <ul className="min-w-0">
        {view.selectedChecks.map((check) => (
          <CheckRow key={check.id} check={check} locale={locale} />
        ))}
      </ul>
    </section>
  );
};

const StatusCard = (props: SiteProps): ReactElement => {
  const { view, locale } = props;
  const { statusDescriptor, displayState, lastCheckedAt } = view.projection;
  const pill = statusPill(displayState, locale);
  const link = requiredAction(props) === null ? resultLink(props) : null;
  return (
    <section
      id="monitoring-status"
      aria-labelledby="monitoring-status-heading"
      className={`flex min-w-0 flex-col p-5 sm:p-8 ${cardClass}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <StatusPill tone={pill.tone} plain className="px-2.5! py-[5px]! font-bold!">
          {pill.text}
        </StatusPill>
        {lastCheckedAt !== null && (
          <ShortTime
            id="monitoring-latest-check"
            date={new Date(lastCheckedAt)}
            locale={locale}
            prefix={text("latest_check", locale)}
            className={`${monoLine} text-muted max-sm:hidden`}
          />
        )}
      </div>
      <h2
        id="monitoring-status-heading"
        className="mt-3.5 font-display text-[26px] leading-[30px] font-extrabold tracking-[-0.025em] text-balance wrap-anywhere sm:mt-6 sm:text-4xl sm:leading-10"
      >
        {text(statusDescriptor.renderHeadingKey, locale)}
      </h2>
      <p className="mt-2 max-w-[620px] text-sm leading-[21px] text-muted sm:text-base sm:leading-[26px]">
        {text(statusDescriptor.bodyKey, locale)}
        {displayState === "healthy" && ` ${text("no_action", locale)}`}
      </p>
      {lastCheckedAt !== null && (
        <ShortTime
          id="monitoring-latest-check-phone"
          date={new Date(lastCheckedAt)}
          locale={locale}
          prefix={text("latest_check", locale)}
          className="mt-2 block font-mono text-[10px] leading-3 font-semibold text-muted sm:hidden"
        />
      )}
      <StandardsUpdate view={view} locale={locale} />
      {displayState !== "ownership_lost" && <SelectedChecks view={view} locale={locale} />}
      {link !== null && (
        <a
          id="monitoring-result-link"
          href={link.href}
          className={`${inlineLinkClass} mt-4 inline-flex min-h-11 items-center self-start text-sm leading-5`}
        >
          {link.label}
        </a>
      )}
    </section>
  );
};

const actionSize = "w-full px-5! max-sm:min-h-12! max-sm:text-[15px]! sm:w-auto sm:shrink-0";

const ActionControl = ({
  action,
  view,
  locale,
}: SiteProps & { readonly action: RequiredAction }): ReactElement =>
  action.href === null ? (
    <ActionForm locale={locale} siteId={view.site.id} action="resume" className="contents">
      <ActionButton type="submit" tone="onInk" className={actionSize}>
        {action.label}
      </ActionButton>
    </ActionForm>
  ) : (
    <ActionLink href={action.href} tone="onInk" className={actionSize}>
      {action.label}
    </ActionLink>
  );

/** The dark bar with the one thing to do now. A status that needs nothing has no bar. */
const NextStep = (props: SiteProps): ReactElement | null => {
  const action = requiredAction(props);
  return action === null ? null : (
    <section
      id="monitoring-required-action"
      aria-label={text("required_action_label", props.locale)}
      className="flex min-w-0 flex-col items-start gap-3 rounded-[20px] bg-ink p-5 sm:flex-row sm:items-center sm:gap-6 sm:px-7 sm:py-6"
    >
      <p className="min-w-0 flex-1 text-[15px] leading-[22px] font-semibold text-ink-content sm:text-[17px] sm:leading-6">
        {action.body}
      </p>
      <ActionControl action={action} {...props} />
    </section>
  );
};

const Fact = ({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): ReactElement => (
  <div className="flex justify-between gap-3 border-b border-border py-3 text-[13px] leading-[18px] last:border-b-0 last:pb-0">
    <dt className="text-muted">{label}</dt>
    <dd className="text-right font-semibold">{children}</dd>
  </div>
);

const ScheduleCard = ({ view, locale }: SiteProps): ReactElement => {
  const { nextCheckAt, selectedResultAt, lastCheckedAt } = view.projection;
  return (
    <section
      id="monitoring-operation-state"
      aria-labelledby="monitoring-operation-heading"
      className={`min-w-0 p-5 sm:p-6 ${cardClass}`}
    >
      <h2 id="monitoring-operation-heading" className={`${sideTitle} sm:mt-2.5`}>
        {operationText(view, locale)}
      </h2>
      {nextCheckAt !== null && (
        <>
          <p className="mt-[18px] font-display text-[28px] leading-8 font-extrabold tracking-[-0.02em]">
            <ShortTime
              id="monitoring-next-check"
              date={new Date(nextCheckAt)}
              locale={locale}
              format="day"
            />
          </p>
          <p className="mt-1 text-[13px] leading-[18px] text-muted">
            {m.web_next_scheduled_check_around_ac37bac6({}, { locale })}{" "}
            <ShortTime
              id="monitoring-next-check-clock"
              date={new Date(nextCheckAt)}
              locale={locale}
              format="clockUtc"
            />
          </p>
        </>
      )}
      <dl className="mt-3.5">
        <Fact label={m.web_rhythm_e4ae823b({}, { locale })}>{cadenceText(view, locale)}</Fact>
        {lastCheckedAt !== null && (
          <Fact label={text("latest_check", locale)}>
            <ShortTime
              id="monitoring-latest-check-fact"
              date={new Date(lastCheckedAt)}
              locale={locale}
            />
          </Fact>
        )}
        {selectedResultAt !== null && (
          <Fact label={text("last_valid_result", locale)}>
            <ShortTime
              id="monitoring-last-valid-result"
              date={new Date(selectedResultAt)}
              locale={locale}
            />
          </Fact>
        )}
      </dl>
    </section>
  );
};

const DeliveryLine = ({ view, locale }: SiteProps): ReactElement | null => {
  const checkedAt = view.projection.delivery?.checkedAt ?? null;
  const email =
    view.site.maskedEmail === null
      ? null
      : m.web_to_email_25786a09({ email: view.site.maskedEmail }, { locale });
  if (checkedAt === null) {
    return email === null ? null : (
      <p className={`${monoLine} wrap-anywhere`}>
        {m.web_alerts_go_to_email_cfb42af0({ email: view.site.maskedEmail ?? "" }, { locale })}
      </p>
    );
  }
  return (
    <p className={`${monoLine} wrap-anywhere`}>
      <ShortTime id="monitoring-delivery-time" date={new Date(checkedAt)} locale={locale} />
      {email !== null && `, ${email}`}
    </p>
  );
};

const EmailCard = ({ view, locale }: SiteProps): ReactElement => {
  const state = emailState(view);
  return (
    <section
      id="monitoring-notification-status"
      aria-labelledby="monitoring-notification-heading"
      className={`flex min-w-0 flex-col gap-2.5 p-5 sm:p-6 ${cardClass}`}
    >
      <h2
        id="monitoring-notification-heading"
        className="flex items-start gap-2 font-body text-sm leading-5 font-bold tracking-normal"
      >
        <span className="sr-only">{text("notification_status", locale)}: </span>
        <Icon name={state.icon} className="mt-0.5 size-4 shrink-0" />
        {text(state.key, locale)}
      </h2>
      <DeliveryLine view={view} locale={locale} />
      <p className={smallText}>{text("delivery_meaning", locale)}</p>
      {state.review && (
        <a
          href={tabHref(locale, view.site.id, "settings")}
          className={`${inlineLinkClass} self-start py-1 text-sm leading-5`}
        >
          {text("review_notification_settings", locale)}
        </a>
      )}
    </section>
  );
};

/** The two newest events. The start of a check is no result, so it shows on the history only. */
const recentEvents = (view: SiteView): SiteView["projection"]["timeline"] =>
  view.projection.timeline
    .filter((item) => item.titleKey !== "scheduled_check_started")
    .slice(0, 2);

const RecentChanges = ({ view, locale }: SiteProps): ReactElement | null => {
  const events = recentEvents(view);
  return events.length === 0 ? null : (
    <section
      id="monitoring-recent-events"
      aria-labelledby="monitoring-recent-events-heading"
      className={`min-w-0 p-5 sm:p-6 ${cardClass}`}
    >
      <h2 id="monitoring-recent-events-heading" className={`${sideTitle} font-semibold!`}>
        {text("recent_changes", locale)}
      </h2>
      <ol className="mt-1.5">
        {events.map((item, index) => (
          <li key={`${item.titleKey}-${item.occurredAt}`} className="flex flex-col gap-0.5 py-2.5">
            <ShortTime
              id={`monitoring-recent-event-${index}-time`}
              date={new Date(item.occurredAt)}
              locale={locale}
              className="font-mono text-[10px] leading-3 text-muted"
            />
            <h3 className="font-body text-sm leading-5 font-semibold tracking-normal">
              {text(item.titleKey, locale)}
            </h3>
            <p className={smallText}>{text(item.bodyKey, locale)}</p>
          </li>
        ))}
      </ol>
      <a
        href={tabHref(locale, view.site.id, "history")}
        className={`${inlineLinkClass} mt-2 inline-block py-1 text-sm leading-5`}
      >
        {text("review_history", locale)}
      </a>
    </section>
  );
};

const isSetupComplete = (view: SiteView): boolean =>
  view.site.status !== "pending" && view.site.schedule !== null && view.site.maskedEmail !== null;

/** A warning when a required setting is missing. A complete setup shows nothing. */
const SetupWarning = ({ view, locale }: SiteProps): ReactElement | null =>
  isSetupComplete(view) ? null : (
    <section
      id="monitoring-incomplete-setup"
      aria-labelledby="monitoring-incomplete-setup-heading"
      className="flex min-w-0 flex-col gap-2 rounded-[20px] border border-score-mid/60 bg-score-mid-tint p-5 sm:p-6"
    >
      <h2 id="monitoring-incomplete-setup-heading" className={sideTitle}>
        {text("setup_needs_attention", locale)}
      </h2>
      <p className={bodyText}>{text("setup_needs_attention_body", locale)}</p>
    </section>
  );

export const Overview = (props: SiteProps): ReactElement => {
  const lost = props.view.projection.displayState === "ownership_lost";
  return (
    <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
      <div className="grid min-w-0 items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
          <StatusCard {...props} />
          <NextStep {...props} />
          {lost && <VerificationRecovery {...props} />}
        </div>
        <aside className="flex min-w-0 flex-col gap-4">
          {lost && <SettingsLocked {...props} compact />}
          {!lost && <SetupWarning {...props} />}
          <ScheduleCard {...props} />
          <EmailCard {...props} />
          <RecentChanges {...props} />
        </aside>
      </div>
    </div>
  );
};
