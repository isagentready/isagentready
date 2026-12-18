/** The history of one monitored site. Port of `MonitoringComponents.Dashboard.history/1`. */
import { m } from "@isagentready/i18n";
import { ShortTime } from "@isagentready/ui/monitoring/local-time";
import type { ReactElement } from "react";
import { text } from "./copy.ts";
import { cardClass, inlineLinkClass } from "./parts.tsx";
import {
  ActionForm,
  bodyText,
  resultPath,
  type SiteProps,
  type SiteView,
  smallText,
  tabHref,
} from "./site-parts.tsx";
import { deliveries, type DeliveryStatus, resultLink } from "./site-status.ts";

type TimelineItem = SiteView["projection"]["timeline"][number];

const EmailPill = ({
  status,
  children,
}: {
  /** The outcome of the e-mail, or `null` when the event sent none. */
  readonly status: DeliveryStatus | null;
  readonly children: string;
}): ReactElement => (
  <p
    data-delivery-status={status ?? undefined}
    className={`inline-flex items-start gap-1.5 rounded-[8px] px-[9px] py-[5px] text-xs leading-4 font-semibold ${status === null ? "bg-base-300 text-muted" : deliveries[status].tone}`}
  >
    <span className="ph-envelope-simple-bold mt-px size-[13px] shrink-0" aria-hidden="true" />
    <span>{children}</span>
  </p>
);

/** The e-mail state of an event. A completed check without an e-mail says why. */
const EventEmail = ({
  item,
  locale,
}: {
  readonly item: TimelineItem;
  readonly locale: SiteProps["locale"];
}): ReactElement | null => {
  if (item.delivery !== null) {
    return (
      <EmailPill status={item.delivery}>{text(deliveries[item.delivery].key, locale)}</EmailPill>
    );
  }
  return item.titleKey === "scheduled_check_completed" ? (
    <EmailPill status={null}>{m.web_no_email_we_do_not_email_e64289e7({}, { locale })}</EmailPill>
  ) : null;
};

const manageActions: ReadonlySet<string> = new Set([
  "review_starting_point",
  "resume_monitoring",
  "review_notification_settings",
]);

/** A lost proof locks the manage actions, so their place takes the action that restores it. */
const effectiveAction = (action: string | null, view: SiteView): string | null =>
  action !== null && manageActions.has(action) && view.projection.displayState === "ownership_lost"
    ? "verify_site_again"
    : action;

const postActions: Readonly<Record<string, string>> = {
  verify_site_again: "reverify_ownership",
  resume_monitoring: "resume",
};

const actionHref = (action: string, props: SiteProps): string | null => {
  if (action === "review_changes" || action === "review_history") {
    return resultPath(props);
  }
  return action === "review_notification_settings"
    ? tabHref(props.locale, props.view.site.id, "settings")
    : null;
};

const linkClass = `${inlineLinkClass} py-1 text-sm leading-5`;

const EventAction = ({
  item,
  ...props
}: SiteProps & { readonly item: TimelineItem }): ReactElement | null => {
  const action = effectiveAction(item.action, props.view);
  if (action === null) {
    return null;
  }
  const posted = postActions[action];
  if (posted !== undefined) {
    return (
      <ActionForm locale={props.locale} siteId={props.view.site.id} action={posted}>
        <button type="submit" className={`${linkClass} cursor-pointer`}>
          {text(action, props.locale)}
        </button>
      </ActionForm>
    );
  }
  const href = actionHref(action, props);
  return href === null ? null : (
    <a href={href} className={linkClass}>
      {text(action, props.locale)}
    </a>
  );
};

const Event = ({
  item,
  index,
  ...props
}: SiteProps & { readonly item: TimelineItem; readonly index: number }): ReactElement => {
  const date = new Date(item.occurredAt);
  return (
    <li className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:gap-5">
      <p className="flex shrink-0 gap-2 font-mono text-[11px] leading-[14px] sm:w-24 sm:flex-col sm:gap-0.5 sm:pt-0.5">
        <ShortTime
          id={`monitoring-change-${index}-time`}
          date={date}
          locale={props.locale}
          format="day"
          className="font-semibold tracking-[0.04em] uppercase"
        />
        <ShortTime
          id={`monitoring-change-${index}-clock`}
          date={date}
          locale={props.locale}
          format="clock"
          className="text-muted"
        />
      </p>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h3 className="font-body text-[17px] leading-[22px] font-bold tracking-normal wrap-anywhere">
          {text(item.titleKey, props.locale)}
        </h3>
        <p className={bodyText}>{text(item.bodyKey, props.locale)}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
          <EventEmail item={item} locale={props.locale} />
          <EventAction item={item} {...props} />
        </div>
      </div>
    </li>
  );
};

const EmptyHistory = (props: SiteProps): ReactElement => {
  const link = resultLink(props);
  return (
    <div className="flex flex-col items-start gap-2.5 rounded-[20px] border border-dashed border-[var(--field-border)] p-5 sm:p-6">
      <p className="font-display text-[19px] leading-6 font-bold">
        {text("empty_history", props.locale)}
      </p>
      {props.view.projection.displayState === "first_check_pending" && (
        <p className={smallText}>{text("first_check_pending", props.locale)}</p>
      )}
      {link !== null && (
        <a href={link.href} className={linkClass}>
          {link.label}
        </a>
      )}
    </div>
  );
};

const statuses = ["delivered", "retrying", "failed"] as const;

const EmailLegend = ({ locale }: { readonly locale: SiteProps["locale"] }): ReactElement => (
  <aside
    aria-labelledby="monitoring-email-legend"
    className={`flex min-w-0 flex-col items-start gap-3 p-5 sm:p-6 ${cardClass}`}
  >
    <h3
      id="monitoring-email-legend"
      className="font-mono text-[10px] leading-3 font-semibold tracking-normal text-muted"
    >
      {m.web_email_status_has_three_outcomes_75187e92({}, { locale })}
    </h3>
    {statuses.map((status) => (
      <EmailPill key={status} status={status}>
        {text(deliveries[status].key, locale)}
      </EmailPill>
    ))}
    <p className={smallText}>{m.web_email_delivery_does_not_change_the_eff4d354({}, { locale })}</p>
  </aside>
);

export const History = (props: SiteProps): ReactElement => {
  const { view, locale } = props;
  const items =
    view.projection.displayState === "first_check_pending" ? [] : view.projection.timeline;
  return (
    <div className="grid min-w-0 items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <section
        id="monitoring-recent-changes"
        aria-labelledby="monitoring-history-heading"
        className={`flex min-w-0 flex-col gap-6 p-5 sm:p-8 ${cardClass}`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2
            id="monitoring-history-heading"
            className="font-display text-2xl leading-8 font-extrabold tracking-[-0.02em] sm:text-[28px]"
          >
            {text("recent_changes", locale)}
          </h2>
          {items.length > 0 && (
            <p className="font-mono text-[10px] leading-3 font-semibold text-muted">
              {m.web_newest_first_0c02466f({}, { locale })}
            </p>
          )}
        </div>
        {items.length === 0 ? (
          <EmptyHistory {...props} />
        ) : (
          <ol className="flex flex-col gap-7">
            {items.map((item, index) => (
              <Event
                key={`${item.titleKey}-${item.occurredAt}`}
                item={item}
                index={index}
                {...props}
              />
            ))}
          </ol>
        )}
      </section>
      <EmailLegend locale={locale} />
    </div>
  );
};
