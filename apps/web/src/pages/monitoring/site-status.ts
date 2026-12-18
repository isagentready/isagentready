/** The texts and the tones of the status of one monitored site. */
import { m } from "@isagentready/i18n";
import type { DisplayState } from "@isagentready/monitoring-page/model";
import { text } from "./copy.ts";
import type { PillTone } from "./parts.tsx";
import type { Locale } from "./paths.ts";
import { resultPath, type SiteProps, type SiteView, tabHref } from "./site-parts.tsx";

type Message = typeof m.default_active_70f49dfd;

/** The pill of a status. A text key comes from `MonitoringCopy.text/3`. */
const statusPills: Readonly<
  Record<DisplayState, { readonly tone: PillTone; readonly label: string | Message }>
> = {
  proof_required: { tone: "low", label: "verification_needed" },
  choose_baseline: { tone: "neutral", label: "starting_point_needed" },
  configure_alerts: { tone: "mid", label: "setup_incomplete" },
  first_check_pending: { tone: "neutral", label: "first_check_scheduled" },
  healthy: { tone: "high", label: "on_track" },
  regression: { tone: "low", label: "needs_attention" },
  recovered: { tone: "high", label: m.web_recovered_5537fac8 },
  methodology_changed: { tone: "mid", label: "review_needed" },
  run_failed: { tone: "mid", label: "check_could_not_finish" },
  ownership_lost: { tone: "low", label: "verification_needed" },
  paused: { tone: "neutral", label: "monitoring_paused" },
  check_in_progress: { tone: "neutral", label: m.default_check_in_progress_d29975d7 },
};

export const statusPill = (
  state: DisplayState,
  locale: Locale,
): { readonly tone: PillTone; readonly text: string } => {
  const { tone, label } = statusPills[state];
  return { tone, text: typeof label === "string" ? text(label, locale) : label({}, { locale }) };
};

const operationKeys: Readonly<Partial<Record<SiteView["projection"]["operation"], string>>> = {
  in_progress: "checking_in_progress",
  could_not_finish: "checking_failed",
};

const checkingKeys: Readonly<Partial<Record<DisplayState, string>>> = {
  ownership_lost: "checking_stopped",
  paused: "checking_paused",
};

/** The state of the scheduled checks. */
export const operationText = (view: SiteView, locale: Locale): string =>
  text(
    operationKeys[view.projection.operation] ??
      checkingKeys[view.projection.displayState] ??
      "checking_active",
    locale,
  );

const cadenceKeys = {
  every_day: "checked_daily",
  every_week: "checked_weekly",
  not_configured: "check_schedule_not_set",
} as const;

export const cadenceText = (view: SiteView, locale: Locale): string =>
  text(cadenceKeys[view.projection.frequency], locale);

const resultKeys = {
  on_track: "result_on_track",
  needs_attention: "result_needs_attention",
  not_available_yet: "result_not_available",
} as const;

export const resultText = (view: SiteView, locale: Locale): string =>
  text(resultKeys[view.projection.selectedResult], locale);

export type DeliveryStatus = "delivered" | "retrying" | "failed";

/** The text, the icon and the tone of each outcome of an e-mail. */
export const deliveries: Readonly<
  Record<DeliveryStatus, { readonly key: string; readonly icon: string; readonly tone: string }>
> = {
  delivered: {
    key: "delivery_delivered",
    icon: "ph-check-bold text-primary",
    tone: "bg-score-high-tint text-score-high-text",
  },
  retrying: {
    key: "delivery_retrying",
    icon: "ph-arrows-clockwise-bold text-score-mid-text",
    tone: "bg-score-mid-tint text-score-mid-text",
  },
  failed: {
    key: "delivery_failed",
    icon: "ph-warning-bold text-score-low-text",
    tone: "bg-score-low-tint text-score-low-text",
  },
};

/** The state of the e-mails of the site, with the state before the first e-mail. */
export const emailState = (
  view: SiteView,
): { readonly key: string; readonly icon: string; readonly review: boolean } => {
  if (view.projection.state === "configure_alerts") {
    return { key: "delivery_configure", icon: deliveries.failed.icon, review: true };
  }
  const { delivery } = view.projection;
  return delivery === null
    ? { key: "notifications_ready", icon: "ph-envelope-simple-bold text-muted", review: false }
    : { ...deliveries[delivery.status], review: delivery.status !== "delivered" };
};

const resultActions: ReadonlySet<string> = new Set([
  "review_changes",
  "review_history",
  "view_previous_result",
  "view_starting_result",
]);

/** The link to the result that answers the status, or `null` when the status has none. */
export const resultLink = (
  props: SiteProps,
): { readonly href: string; readonly label: string } | null => {
  const { view, locale } = props;
  const { action, actionLabelKey } = view.projection.statusDescriptor;
  const href = resultPath(props);
  if (href === null) {
    return null;
  }
  if (view.projection.displayState === "healthy") {
    return { href, label: text("view_result", locale) };
  }
  if (action === null || actionLabelKey === null || !resultActions.has(action)) {
    return null;
  }
  if (view.projection.displayState === "methodology_changed") {
    return { href, label: m.default_review_the_updated_result_fd5dec6c({}, { locale }) };
  }
  const starting =
    view.projection.displayState === "run_failed" && view.result?.kind === "starting";
  return { href, label: text(starting ? "view_starting_result" : actionLabelKey, locale) };
};

/** What the visitor must do now. A status without an entry needs no action. */
const requiredActions: Readonly<
  Partial<Record<DisplayState, { readonly body: Message; readonly kind: RequiredAction["kind"] }>>
> = {
  regression: { body: m.web_open_the_latest_result_and_fix_9df7fae1, kind: "result" },
  recovered: { body: m.web_open_the_latest_result_to_see_e33d4772, kind: "result" },
  methodology_changed: { body: m.web_open_the_updated_result_to_see_bf2fe322, kind: "result" },
  paused: { body: m.web_resume_monitoring_to_start_the_scheduled_fc1bf213, kind: "resume" },
  configure_alerts: { body: m.web_confirm_an_email_address_so_that_a063393b, kind: "email" },
};

export type RequiredAction = {
  readonly kind: "result" | "resume" | "email";
  readonly body: string;
  readonly label: string;
  /** The target of a link. A `resume` action is a form post and has none. */
  readonly href: string | null;
};

export const requiredAction = (props: SiteProps): RequiredAction | null => {
  const { view, locale } = props;
  const entry = requiredActions[view.projection.displayState];
  if (entry === undefined) {
    return null;
  }
  const body = entry.body({}, { locale });
  switch (entry.kind) {
    case "result": {
      const link = resultLink(props);
      return link === null ? null : { kind: "result", body, ...link };
    }
    case "resume":
      return { kind: "resume", body, label: text("resume_action", locale), href: null };
    case "email":
      return {
        kind: "email",
        body,
        label: text("restore_notifications_action", locale),
        href: `${tabHref(locale, view.site.id, "settings")}#monitoring-recipient-recovery`,
      };
  }
};
