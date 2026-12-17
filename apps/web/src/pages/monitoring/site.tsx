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
import { m } from "@isagentready/i18n";
import type { MonitoringView, Notice, StartingPoint } from "@isagentready/monitoring-page/model";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { Icon } from "@isagentready/ui/core/icon";
import { StageStrip } from "@isagentready/ui/features/stage-strip";
import { FormInput } from "@isagentready/ui/forms/form-input";
import { FormSelect } from "@isagentready/ui/forms/form-select";
import { utcDatetime } from "@isagentready/ui/monitoring-format";
import { LocalTime } from "@isagentready/ui/monitoring/local-time";
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import { monitoringCopy, noticeText, say, text } from "./copy.ts";
import { OutcomeImportsPanel, SupplementalEvidence } from "./outcome-imports.tsx";
import type { Locale } from "./paths.ts";
import { displayValue } from "./display.ts";
import { MethodChoices, ProofSteps, SetupSteps } from "./setup.tsx";

type SiteView = Extract<MonitoringView, { readonly _tag: "Site" }>;
export type SiteTab = "overview" | "history" | "settings";

const toneClasses: Readonly<Record<string, string>> = {
  positive: "bg-success/15 text-success-strong",
  attention: "bg-warning/15 text-warning-strong",
  danger: "bg-error/15 text-error-strong",
  pending: "bg-warning/15 text-warning-strong",
};

const borderClasses: Readonly<Record<string, string>> = {
  positive: "border-success/25",
  attention: "border-warning/35",
  danger: "border-error/30",
};

/** One form post of the site page: a hidden action and a button. */
const ActionForm = ({
  locale,
  siteId,
  action,
  children,
  className,
}: {
  readonly locale: Locale;
  readonly siteId: string;
  readonly action: string;
  readonly children: ReactNode;
  readonly className?: string;
}): ReactElement => (
  <form method="post" action={`/${locale}/monitoring/${siteId}`} className={className}>
    <input type="hidden" name="_action" value={action} />
    {children}
  </form>
);

/** The message after an action, with focus for a screen reader. */
export const NoticeMessage = ({
  notice,
  locale,
}: {
  readonly notice: Notice | null;
  readonly locale: Locale;
}): ReactElement | null => {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice !== null) {
      ref.current?.focus();
    }
  }, [notice]);
  return notice === null ? null : (
    <div className="content-product px-4 pt-6 sm:px-6">
      <p
        ref={ref}
        id="monitoring-notice"
        role={notice.kind === "alert" ? "alert" : "status"}
        tabIndex={-1}
        className={`rounded-2xl border px-4 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${notice.kind === "alert" ? "border-error/30 bg-error/10 text-error-strong" : "border-info/30 bg-info/10 text-info-strong"}`}
      >
        {noticeText(notice.key, locale)}
      </p>
    </div>
  );
};

const resultPath = (view: SiteView, locale: Locale): string | null =>
  view.result === null
    ? null
    : `/${locale}/scan/${encodeURIComponent(view.site.domain)}/snapshots/${view.result.scanId}`;

const operationText = (view: SiteView, locale: Locale): string => {
  const { operation, displayState } = view.projection;
  if (operation === "in_progress") {
    return text("checking_in_progress", locale);
  }
  if (operation === "could_not_finish") {
    return text("checking_failed", locale);
  }
  if (displayState === "ownership_lost") {
    return text("checking_stopped", locale);
  }
  return text(displayState === "paused" ? "checking_paused" : "checking_active", locale);
};

const resultText = (view: SiteView, locale: Locale): string => {
  switch (view.projection.selectedResult) {
    case "on_track":
      return text("result_on_track", locale);
    case "needs_attention":
      return text("result_needs_attention", locale);
    default:
      return text("result_not_available", locale);
  }
};

const cadenceText = (view: SiteView, locale: Locale): string => {
  switch (view.projection.frequency) {
    case "every_week":
      return text("checked_weekly", locale);
    case "every_day":
      return text("checked_daily", locale);
    default:
      return text("check_schedule_not_set", locale);
  }
};

const deliveryText = (view: SiteView, locale: Locale): string => {
  if (view.projection.state === "configure_alerts") {
    return text("delivery_configure", locale);
  }
  switch (view.projection.delivery?.status) {
    case "delivered":
      return text("delivery_delivered", locale);
    case "retrying":
      return text("delivery_retrying", locale);
    case "failed":
      return text("delivery_failed", locale);
    default:
      return text("notifications_ready", locale);
  }
};

const levelText = (level: string, locale: Locale): string =>
  text(
    level === "pass"
      ? "starting_level_pass"
      : level === "partial"
        ? "starting_level_partial"
        : "starting_level_fail",
    locale,
  );

/** The primary action of the status. Port of `dashboard_primary/3` and the overrides. */
const PrimaryAction = ({
  view,
  locale,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
}): ReactElement => {
  const descriptor = view.projection.statusDescriptor;
  const state = view.projection.displayState;
  const label = descriptor.actionLabelKey === null ? null : text(descriptor.actionLabelKey, locale);
  if (state === "ownership_lost" && view.instructions === null) {
    return (
      <Button
        href="#monitoring-verification-recovery"
        trailingIcon="ph-arrow-right"
        variant="primary"
        className="mt-3"
      >
        {text("verification_choose_method_action", locale)}
      </Button>
    );
  }
  if (descriptor.action === "verify_site_again" || descriptor.action === "resume_monitoring") {
    return (
      <ActionForm
        locale={locale}
        siteId={view.site.id}
        action={descriptor.action === "verify_site_again" ? "reverify_ownership" : "resume"}
        className="mt-3"
      >
        <Button type="submit" variant="primary">
          {label}
        </Button>
      </ActionForm>
    );
  }
  if (descriptor.action === "configure_notifications") {
    return (
      <Button
        href={`/${locale}/monitoring/${view.site.id}?tab=settings#monitoring-recipient-recovery`}
        trailingIcon="ph-arrow-right"
        variant="primary"
        className="mt-3"
      >
        {label}
      </Button>
    );
  }
  return <ResultAction view={view} locale={locale} label={label} />;
};

const ResultAction = ({
  view,
  locale,
  label,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
  readonly label: string | null;
}): ReactElement => {
  const descriptor = view.projection.statusDescriptor;
  const state = view.projection.displayState;
  const path = resultPath(view, locale);
  const linked = [
    "review_changes",
    "review_history",
    "view_previous_result",
    "view_starting_result",
  ];
  if (descriptor.action !== null && linked.includes(descriptor.action) && path !== null) {
    const shown =
      state === "run_failed" && view.result?.kind === "starting"
        ? text("view_starting_result", locale)
        : label;
    return (
      <Button
        href={path}
        trailingIcon="ph-arrow-right"
        variant="primary"
        className="mt-3 h-auto max-w-full whitespace-normal py-2 text-center"
      >
        {shown}
      </Button>
    );
  }
  return <p className="mt-2 font-semibold text-base-content/75">{text("no_action", locale)}</p>;
};

/** The recovery of a lost ownership. Port of `ownership_recovery/1`. */
const OwnershipRecovery = ({
  view,
  locale,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
}): ReactElement => (
  <section
    id="monitoring-verification-recovery"
    aria-labelledby="monitoring-verification-recovery-heading"
    className="mt-6 rounded-2xl border border-error/20 bg-error/5 p-4 sm:p-5"
  >
    <h3 id="monitoring-verification-recovery-heading" className="font-black">
      {text("verification_restore_heading", locale)}
    </h3>
    <p className="mt-2 text-sm leading-relaxed text-base-content/70">
      {text(
        view.instructions === null
          ? "verification_choose_method"
          : view.instructions.method === "dns"
            ? "verification_dns_instruction"
            : "verification_file_instruction",
        locale,
      )}
    </p>
    <h4 className="mt-4 font-bold">{text("verification_choice_heading", locale)}</h4>
    <MethodChoices
      locale={locale}
      instructions={view.instructions}
      action="select_reverification_method"
      siteId={view.site.id}
    />
    <details className="group/help mt-3 rounded-xl border border-base-300/60 bg-base-100/80 px-4 py-2">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg py-3 font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
        <span>{text("verification_not_sure", locale)}</span>
        <Icon
          name="ph-caret-down"
          className="size-4 text-base-content/70 transition-transform duration-200 group-open/help:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <p className="pb-3 text-sm leading-relaxed text-base-content/70">
        {text("verification_not_sure_body", locale)}
      </p>
    </details>
    {view.instructions !== null && (
      <p className="mt-3 rounded-xl border border-warning/25 bg-warning/10 px-4 py-3 text-sm leading-relaxed text-base-content/70">
        {text("verification_method_replacement_warning", locale)}
      </p>
    )}
    {view.instructions !== null && (
      <ProofSteps
        locale={locale}
        domain={view.site.domain}
        instructions={view.instructions}
        checkAction="reverify_ownership"
        siteId={view.site.id}
        headingLevel="h4"
      />
    )}
  </section>
);

const standardsCopy = (
  actionRequired: boolean,
  count: number,
  locale: Locale,
): {
  readonly eyebrow: string;
  readonly heading: string;
  readonly outcome: string;
  readonly intro: string | null;
  readonly boundary: string;
} => {
  const eyebrow = m.monitoring_new_ai_guidance_d2373273({}, { locale });
  if (actionRequired) {
    return {
      eyebrow,
      heading: m.monitoring_what_changed_af5f6201({}, { locale }),
      outcome: m.monitoring_needs_attention_de24207a({}, { locale }),
      intro: null,
      boundary: m.monitoring_this_does_not_mean_your_site_fffb1390({}, { locale }),
    };
  }
  if (count === 0) {
    return {
      eyebrow,
      heading: m.monitoring_guidance_updated_67b133aa({}, { locale }),
      outcome: m.monitoring_no_action_df775f32({}, { locale }),
      intro: m.monitoring_the_readiness_guidance_changed_nothing_new_c2b34851({}, { locale }),
      boundary: m.monitoring_we_will_keep_tracking_new_techniques_42708557({}, { locale }),
    };
  }
  return {
    eyebrow,
    heading: m.monitoring_your_site_is_already_up_to_fa28113d({}, { locale }),
    outcome: m.monitoring_already_covered_a9a626bf({}, { locale }),
    intro: m.monitoring_your_site_already_follows_the_practices_231864f4(
      { practices_count: String(count) },
      { locale },
    ),
    boundary: m.monitoring_no_action_is_needed_now_we_7cfd7bc1({}, { locale }),
  };
};

const StandardsUpdate = ({
  view,
  locale,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
}): ReactElement | null => {
  const update = view.projection.standardsUpdate;
  if (update === null || view.projection.displayState !== "methodology_changed") {
    return null;
  }
  const copy = standardsCopy(update.actionRequired, update.practices.length, locale);
  return (
    <section
      id="monitoring-standards-update"
      data-action-required={String(update.actionRequired)}
      aria-labelledby="monitoring-standards-update-heading"
      className="mt-6 rounded-2xl border border-primary/20 bg-primary/5 p-4 sm:p-5"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-primary">
            {copy.eyebrow}
          </p>
          <h3 id="monitoring-standards-update-heading" className="mt-1 text-lg font-black">
            {copy.heading}
          </h3>
        </div>
        <span
          className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${update.actionRequired ? "bg-warning/15 text-warning-strong" : "bg-success/15 text-success-strong"}`}
        >
          {copy.outcome}
        </span>
      </div>
      {copy.intro !== null && (
        <p className="mt-3 text-sm leading-relaxed text-base-content/70">{copy.intro}</p>
      )}
      {update.practices.length > 0 && (
        <ul className="mt-4 space-y-2">
          {update.practices.slice(0, 100).map((practice) => (
            <li
              key={`${practice.name}-${practice.status}`}
              className="flex min-w-0 items-start justify-between gap-3 rounded-xl bg-base-100 px-3.5 py-3 text-sm"
            >
              <span className="min-w-0 break-words font-semibold">
                {displayValue(practice.name)}
              </span>
              <span
                className={`shrink-0 text-xs font-bold ${practice.status === "pass" ? "text-success-strong" : "text-warning-strong"}`}
              >
                {practice.status === "pass"
                  ? m.monitoring_covered_3633b56b({}, { locale })
                  : m.monitoring_review_08715d6b({}, { locale })}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs leading-relaxed text-base-content/70">{copy.boundary}</p>
    </section>
  );
};

const MoreActions = ({
  view,
  locale,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
}): ReactElement => {
  const path = resultPath(view, locale);
  return (
    <details id="monitoring-more-actions" className="group mt-3">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg text-sm font-semibold text-base-content/75 marker:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
        {text("more_actions", locale)}
        <Icon
          name="ph-caret-down"
          className="size-4 shrink-0 text-base-content/70 transition-transform duration-200 group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="flex flex-col items-start pb-1">
        {view.projection.displayState === "healthy" && path !== null && (
          <Button
            id="monitoring-result-link"
            href={path}
            trailingIcon="ph-arrow-right"
            variant="link"
            size="sm"
            className="min-h-11 px-0 text-base-content/75"
          >
            {text("view_result", locale)}
          </Button>
        )}
        <Button
          href={tabHref(locale, view.site.id, "settings")}
          variant="link"
          size="sm"
          className="min-h-11 px-0 text-base-content/75"
        >
          {text("review_notification_settings", locale)}
        </Button>
      </div>
    </details>
  );
};

const isSetupComplete = (view: SiteView): boolean =>
  view.site.status === "verified" &&
  view.site.schedule !== null &&
  view.site.maskedEmail !== null &&
  view.hasPolicy &&
  view.projection.state !== "configure_alerts";

const setupCardStyles = {
  complete: {
    box: "border-success/20 bg-success/5",
    badge: "bg-success/15 text-success-strong",
    icon: "ph-check",
    heading: "completed_setup",
    body: "completed_setup_body",
  },
  attention: {
    box: "border-warning/25 bg-warning/5",
    badge: "bg-warning/15 text-warning-strong",
    icon: "ph-warning",
    heading: "setup_needs_attention",
    body: "setup_needs_attention_body",
  },
} as const;

const CompletedSetupCard = ({
  view,
  locale,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
}): ReactElement => {
  const style = setupCardStyles[isSetupComplete(view) ? "complete" : "attention"];
  return (
    <section id="monitoring-completed-setup" className={`rounded-2xl border p-5 ${style.box}`}>
      <div className="flex items-start gap-3">
        <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${style.badge}`}>
          <Icon name={style.icon} className="size-5" />
        </span>
        <div className="min-w-0">
          <DisplayHeading level="h2" size="xs" editorial>
            {text(style.heading, locale)}
          </DisplayHeading>
          <p className="mt-1 text-sm leading-relaxed text-base-content/70">
            {text(style.body, locale)}
          </p>
        </div>
      </div>
    </section>
  );
};

const Overview = ({
  view,
  locale,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
}): ReactElement => {
  const descriptor = view.projection.statusDescriptor;
  return (
    <div className="grid min-w-0 items-start gap-7 lg:grid-cols-[minmax(0,7fr)_minmax(18rem,4fr)] lg:gap-8">
      <Card
        tag="section"
        id="monitoring-status"
        aria-labelledby="monitoring-status-heading"
        size="none"
        className={`min-w-0 border ${borderClasses[descriptor.tone] ?? "border-base-content/10"}`}
      >
        <div className="p-5 sm:p-8">
          <div className="flex min-w-0 items-start gap-4">
            <span
              id="monitoring-existing-run-status"
              data-tone={descriptor.tone}
              className={`grid size-12 shrink-0 place-items-center rounded-2xl ${toneClasses[descriptor.tone] ?? "bg-info/15 text-info-strong"}`}
            >
              <Icon name={descriptor.icon} className="size-6" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-base-content/70">
                {text("operation_label", locale)}
              </p>
              <DisplayHeading
                id="monitoring-status-heading"
                level="h2"
                size="md"
                editorial
                className="mt-1 break-words"
              >
                {text(descriptor.renderHeadingKey, locale)}
              </DisplayHeading>
            </div>
          </div>
          <p className="mt-5 max-w-2xl text-base leading-relaxed text-base-content/75 sm:text-lg">
            {text(descriptor.bodyKey, locale)}
          </p>
          <StandardsUpdate view={view} locale={locale} />
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <div
              id="monitoring-operation-state"
              className="min-w-0 rounded-2xl border border-base-300/60 bg-base-100/80 p-4"
            >
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-base-content/70">
                {text("operation_label", locale)}
              </p>
              <p className="mt-2 font-black">{operationText(view, locale)}</p>
              {view.projection.lastCheckedAt !== null && (
                <LocalTime
                  id="monitoring-latest-check"
                  date={new Date(view.projection.lastCheckedAt)}
                  locale={locale}
                  prefix={text("latest_check", locale)}
                  className="mt-1 block text-xs text-base-content/70"
                />
              )}
            </div>
            <div
              id="monitoring-selected-result"
              className="min-w-0 rounded-2xl border border-base-300/60 bg-base-100/80 p-4"
            >
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-base-content/70">
                {text("selected_result_label", locale)}
              </p>
              <p className="mt-2 font-black">{resultText(view, locale)}</p>
              {view.projection.selectedResultAt !== null && (
                <LocalTime
                  id="monitoring-last-valid-result"
                  date={new Date(view.projection.selectedResultAt)}
                  locale={locale}
                  prefix={text("last_valid_result", locale)}
                  className="mt-1 block text-xs text-base-content/70"
                />
              )}
            </div>
          </div>
          <div
            id="monitoring-selection-summary"
            className="mt-3 grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"
          >
            {view.selectedChecks.length === 0 ? (
              <p
                id="monitoring-selected-checks"
                className="flex min-h-11 items-center rounded-2xl border border-base-300/60 bg-base-100 px-4 py-3 font-bold"
              >
                {m.default_1_selected_check_3644f003(
                  { count: view.projection.selectedCheckCount },
                  { locale },
                )}
              </p>
            ) : (
              <Card
                tag="details"
                id="monitoring-selected-checks"
                surface="default"
                size="none"
                className="group min-w-0"
              >
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 marker:hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">
                    <span className="block font-bold">
                      {m.default_1_selected_check_3644f003(
                        { count: view.projection.selectedCheckCount },
                        { locale },
                      )}
                    </span>
                    <span className="sr-only">{text("view_selected_checks", locale)}</span>
                    <StageStrip
                      variant="inline"
                      checkpoints={view.selectedChecks}
                      className="mt-0.5"
                    />
                  </span>
                  <Icon
                    name="ph-caret-down"
                    className="size-5 shrink-0 transition group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <ul className="space-y-2 border-t border-base-content/10 px-4 py-3">
                  {view.selectedChecks.map((check) => (
                    <li
                      key={check.id}
                      className="flex min-w-0 items-start justify-between gap-3 text-sm"
                    >
                      <span className="min-w-0 break-words font-semibold">
                        {displayValue(check.name)}
                      </span>
                      <span className="shrink-0 text-xs text-base-content/70">
                        {levelText(check.level, locale)}
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            <p
              id="monitoring-cadence"
              className="flex min-h-11 items-center rounded-2xl border border-base-300/60 bg-base-100/80 px-4 py-3 text-sm font-bold"
            >
              <Icon name="ph-calendar-check" className="mr-2 size-5 shrink-0 text-primary" />
              {cadenceText(view, locale)}
            </p>
          </div>
          <div
            id="monitoring-required-action"
            className="mt-6 border-t border-base-content/10 pt-5"
          >
            <p className="text-xs font-bold uppercase tracking-[0.1em] text-base-content/70">
              {text("required_action_label", locale)}
            </p>
            <PrimaryAction view={view} locale={locale} />
            <MoreActions view={view} locale={locale} />
          </div>
          {view.projection.displayState === "ownership_lost" && (
            <OwnershipRecovery view={view} locale={locale} />
          )}
        </div>
        <div
          id="monitoring-notification-status"
          className="border-t border-base-content/10 bg-base-200/35 px-5 py-4 sm:px-8"
        >
          <div className="flex min-w-0 items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-base-100 text-base-content/70">
              <Icon name="ph-envelope-simple" className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-base-content/70">
                {text("notification_status", locale)}
              </p>
              <p className="mt-1 break-words font-bold">{deliveryText(view, locale)}</p>
              <p className="mt-1 text-xs leading-relaxed text-base-content/70">
                {text("delivery_meaning", locale)}
              </p>
            </div>
          </div>
        </div>
      </Card>
      <aside className="min-w-0 space-y-5 lg:sticky lg:top-28">
        <CompletedSetupCard view={view} locale={locale} />
        {view.projection.nextCheckAt !== null && (
          <Card tag="section" surface="default">
            <DisplayHeading level="h2" size="xs" editorial>
              {text("next_check", locale)}
            </DisplayHeading>
            <LocalTime
              id="monitoring-next-check"
              date={new Date(view.projection.nextCheckAt)}
              locale={locale}
              prefix=""
              className="mt-2 block font-black"
            />
            <p className="mt-2 text-xs text-base-content/70">{text("utc_fallback", locale)}</p>
          </Card>
        )}
      </aside>
    </div>
  );
};

const importantTitles = new Set([
  "selected_checks_became_worse",
  "selected_checks_recovered",
  "readiness_measurement_updated",
  "scheduled_check_could_not_finish",
  "site_confirmation_lost",
  "monitoring_paused",
  "monitoring_resumed",
  "check_frequency_changed",
  "notification_settings_changed",
  "private_access_updated",
]);

const effectiveTimelineAction = (action: string | null, displayState: string): string | null =>
  displayState === "ownership_lost" &&
  (action === "review_starting_point" ||
    action === "resume_monitoring" ||
    action === "review_notification_settings")
    ? "verify_site_again"
    : action;

const TimelineAction = ({
  action,
  view,
  locale,
}: {
  readonly action: string | null;
  readonly view: SiteView;
  readonly locale: Locale;
}): ReactElement => {
  const effective = effectiveTimelineAction(action, view.projection.displayState);
  const path = resultPath(view, locale);
  if ((effective === "review_changes" || effective === "review_history") && path !== null) {
    return (
      <Button href={path} variant="link" className="mt-1 px-0 font-bold">
        {text(effective, locale)}
      </Button>
    );
  }
  if (effective === "verify_site_again") {
    return (
      <ActionForm locale={locale} siteId={view.site.id} action="reverify_ownership">
        <Button type="submit" variant="link" className="mt-1 px-0 font-bold">
          {text("verify_site_again", locale)}
        </Button>
      </ActionForm>
    );
  }
  if (effective === "resume_monitoring") {
    return (
      <ActionForm locale={locale} siteId={view.site.id} action="resume">
        <Button type="submit" variant="link" className="mt-1 px-0 font-bold">
          {text("resume_monitoring", locale)}
        </Button>
      </ActionForm>
    );
  }
  if (effective === "review_notification_settings") {
    return (
      <Button
        href={tabHref(locale, view.site.id, "settings")}
        variant="link"
        className="mt-1 px-0 font-bold"
      >
        {text("review_notification_settings", locale)}
      </Button>
    );
  }
  return <p className="mt-1 text-sm text-base-content/70">{text("no_timeline_action", locale)}</p>;
};

const History = ({
  view,
  locale,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
}): ReactElement => {
  const items =
    view.projection.displayState === "first_check_pending"
      ? []
      : view.projection.timeline.filter((item) => importantTitles.has(item.titleKey));
  return (
    <section id="monitoring-recent-changes" aria-labelledby="monitoring-history-heading">
      <DisplayHeading id="monitoring-history-heading" level="h2" size="md" editorial>
        {text("recent_changes", locale)}
      </DisplayHeading>
      {items.length === 0 ? (
        <Card surface="default" className="mt-5">
          {text("empty_history", locale)}
        </Card>
      ) : (
        <ol className="mt-5 space-y-3">
          {items.map((item, index) => (
            <Card key={`${item.titleKey}-${item.occurredAt}`} tag="li" surface="default">
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 font-black text-primary">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="break-words font-black">{text(item.titleKey, locale)}</h3>
                  <LocalTime
                    id={`monitoring-change-${index}-time`}
                    date={new Date(item.occurredAt)}
                    locale={locale}
                    prefix=""
                    className="mt-1 block text-xs text-base-content/70"
                  />
                  <p className="mt-3 text-xs font-bold uppercase tracking-[0.1em] text-base-content/70">
                    {text("timeline_meaning", locale)}
                  </p>
                  <p className="mt-1 leading-relaxed text-base-content/75">
                    {text(item.bodyKey, locale)}
                  </p>
                  {item.delivery !== null && (
                    <p
                      data-delivery-status={item.delivery}
                      className="mt-3 inline-flex min-w-0 items-center gap-2 rounded-full border border-base-content/10 bg-base-200/50 px-3 py-1.5 text-xs font-bold text-base-content/75"
                    >
                      <Icon
                        name="ph-envelope-simple"
                        className="size-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="break-words">
                        {text(
                          item.delivery === "delivered"
                            ? "delivery_delivered"
                            : item.delivery === "retrying"
                              ? "delivery_retrying"
                              : "delivery_failed",
                          locale,
                        )}
                      </span>
                    </p>
                  )}
                  <p className="mt-3 text-xs font-bold uppercase tracking-[0.1em] text-base-content/70">
                    {text("timeline_next", locale)}
                  </p>
                  <TimelineAction action={item.action} view={view} locale={locale} />
                </div>
              </div>
            </Card>
          ))}
        </ol>
      )}
    </section>
  );
};

const Settings = ({
  view,
  locale,
  emailError,
  outcomeNotice,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
  readonly emailError: string | null;
  readonly outcomeNotice: Notice | null;
}): ReactElement => {
  const id = view.site.id;
  const paused = view.projection.displayState === "paused";
  if (view.capability === "reverify") {
    return <Card surface="default">{text("settings_locked", locale)}</Card>;
  }
  return (
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
      {/* Phoenix keeps this card closed until a dashboard link opens it. The web Worker opens it on
          the server, so `?tab=settings#monitoring-recipient-recovery` lands on a visible form. */}
      <Card
        tag="details"
        id="monitoring-settings"
        surface="default"
        size="none"
        className="group"
        open
      >
        <SettingsSummary label={text("settings", locale)} />
        <div className="space-y-5 border-t border-base-content/10 p-5">
          <section aria-labelledby="monitoring-schedule-settings">
            <h3 id="monitoring-schedule-settings" className="font-black">
              {text("schedule_settings", locale)}
            </h3>
            <ActionForm
              locale={locale}
              siteId={id}
              action="update_schedule"
              className="mt-3 space-y-3"
            >
              <FormSelect
                id="monitoring-schedule-select"
                name="schedule"
                label={text("schedule_frequency_label", locale)}
                value={view.site.schedule ?? "daily"}
                options={[
                  [text("daily", locale), "daily"],
                  [text("weekly", locale), "weekly"],
                ]}
                disabled={paused}
                className={paused ? "opacity-60 [&_select]:cursor-not-allowed" : undefined}
              />
              <Button type="submit" variant="outline" fullWidth disabled={paused}>
                {text("save_schedule", locale)}
              </Button>
            </ActionForm>
            {!paused && (
              <ActionForm locale={locale} siteId={id} action="pause" className="mt-2">
                <Button type="submit" variant="ghost" fullWidth>
                  {text("pause_monitoring", locale)}
                </Button>
              </ActionForm>
            )}
          </section>
          <section
            id="monitoring-notification-settings"
            aria-labelledby="monitoring-notification-settings-heading"
            className="border-t border-base-content/10 pt-5"
          >
            <h3 id="monitoring-notification-settings-heading" className="font-black">
              {text("notification_settings", locale)}
            </h3>
            <p className="mt-2 text-xs font-bold uppercase tracking-[0.1em] text-base-content/70">
              {text("notification_recipient", locale)}
            </p>
            <p className="mt-1 break-all font-bold">
              {view.site.maskedEmail ?? text("no_confirmed_address", locale)}
            </p>
            <details
              id="monitoring-email-reasons"
              className="group/reasons mt-3 rounded-xl bg-base-200/55 border border-base-300/60 px-3 py-2"
            >
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg py-2 font-bold marker:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
                {text("when_we_email", locale)}
                <Icon
                  name="ph-caret-down"
                  className="size-4 transition group-open/reasons:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <ul className="list-disc space-y-2 pb-2 pl-5 text-sm leading-relaxed text-base-content/75">
                {[
                  "email_reason_worse",
                  "email_reason_recovered",
                  "email_reason_measurement",
                  "email_reason_verification",
                ].map((key) => (
                  <li key={key}>{text(key, locale)}</li>
                ))}
              </ul>
              <p className="border-t border-base-content/10 py-2 text-xs text-base-content/70">
                {text("no_email_every_check", locale)}
              </p>
            </details>
            <details
              id="monitoring-recipient-recovery"
              open={view.projection.state === "configure_alerts" || emailError !== null}
              className="group/email mt-3"
            >
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg py-3 font-bold marker:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
                <span>{text("change_email", locale)}</span>
                <Icon
                  name="ph-caret-down"
                  className="size-4 text-base-content/70 transition-transform duration-200 group-open/email:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <ActionForm
                locale={locale}
                siteId={id}
                action="request_email_change"
                className="mt-2 space-y-3"
              >
                <FormInput
                  id="monitoring-new-email"
                  name="email"
                  type="email"
                  label={text("new_email", locale)}
                  autoComplete="email"
                  inputMode="email"
                  required
                  error={emailError ?? undefined}
                />
                <Button type="submit" variant="outline" fullWidth>
                  {text("send_confirmation", locale)}
                </Button>
              </ActionForm>
            </details>
          </section>
          <section
            aria-labelledby="monitoring-verification-settings"
            className="border-t border-base-content/10 pt-5"
          >
            <h3 id="monitoring-verification-settings" className="font-black">
              {text("verification_settings", locale)}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-base-content/70">
              {text("verification_confirmed", locale)}
            </p>
            <ActionForm
              locale={locale}
              siteId={id}
              action="check_site_verification"
              className="mt-3"
            >
              <Button type="submit" variant="outline" fullWidth>
                {text("check_verification", locale)}
              </Button>
            </ActionForm>
          </section>
        </div>
      </Card>
      <AdvancedSettings view={view} locale={locale} outcomeNotice={outcomeNotice} />
    </div>
  );
};

/**
 * The advanced settings card: connected services, the outcome imports and the
 * removal. The card opens with the message of an outcome import, so the
 * redirect lands on it.
 */
const AdvancedSettings = ({
  view,
  locale,
  outcomeNotice,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
  readonly outcomeNotice: Notice | null;
}): ReactElement => {
  const id = view.site.id;
  return (
    <Card
      tag="details"
      id="monitoring-advanced-settings"
      surface="default"
      size="none"
      className="group"
      open={outcomeNotice !== null}
    >
      <SettingsSummary label={text("advanced_settings", locale)} />
      <div className="space-y-5 border-t border-base-content/10 p-5">
        <section>
          <h3 className="font-black">{text("connected_services", locale)}</h3>
          <p className="mt-2 text-sm leading-relaxed text-base-content/65">
            {text("connected_services_body", locale)}
          </p>
        </section>
        {view.outcomeImports?.supplemental === true && <SupplementalEvidence locale={locale} />}
        {view.outcomeImports !== null && (
          <OutcomeImportsPanel
            imports={view.outcomeImports.imports}
            siteId={id}
            locale={locale}
            notice={outcomeNotice}
          />
        )}
        <section
          aria-labelledby="monitoring-remove-heading"
          className="border-t border-error/20 pt-5"
        >
          <h3 id="monitoring-remove-heading" className="font-black text-error-strong">
            {text("remove_monitoring", locale)}
          </h3>
          <p className="mt-2 text-sm leading-relaxed text-base-content/70">
            {text("remove_monitoring_body", locale)}
          </p>
          {view.sensitiveReady ? (
            <ActionForm locale={locale} siteId={id} action="remove_monitoring" className="mt-3">
              <Button type="submit" variant="danger" fullWidth>
                {text("remove_now", locale)}
              </Button>
            </ActionForm>
          ) : (
            <ActionForm
              locale={locale}
              siteId={id}
              action="request_sensitive_confirmation"
              className="mt-3"
            >
              <p className="mb-2 text-sm text-base-content/70">
                {text("fresh_confirmation_needed", locale)}
              </p>
              <Button type="submit" variant="danger" fullWidth>
                {text("request_removal", locale)}
              </Button>
            </ActionForm>
          )}
        </section>
      </div>
    </Card>
  );
};

/** The summary of a settings card: the label and a caret that turns when the card opens. */
const SettingsSummary = ({ label }: { readonly label: string }): ReactElement => (
  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 font-black marker:hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
    {label}
    <Icon
      name="ph-caret-down"
      className="size-5 transition group-open:rotate-180"
      aria-hidden="true"
    />
  </summary>
);

const checkLabel = (point: StartingPoint, locale: Locale): string =>
  point.completedAt === null ? point.scanId : utcDatetime(new Date(point.completedAt), locale);

const RunningBaselineCard = ({
  pending,
  locale,
}: {
  readonly pending: boolean;
  readonly locale: Locale;
}): ReactElement => {
  const copy = monitoringCopy.starting_point_copy;
  return (
    <Card surface="elevated" size="lg">
      <div className="flex items-start gap-3">
        <span
          className="loading loading-spinner loading-sm mt-1 shrink-0 text-primary"
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="text-label text-primary">{say(copy.scan_in_progress_label, locale)}</p>
          <h2 className="text-editorial-heading mt-1 text-2xl">
            {say(pending ? copy.scan_queued : copy.scan_running, locale)}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-base-content/70">
            {say(copy.private_return, locale)}
          </p>
        </div>
      </div>
    </Card>
  );
};

const FailedBaselineCard = ({
  siteId,
  showRetry,
  locale,
}: {
  readonly siteId: string;
  readonly showRetry: boolean;
  readonly locale: Locale;
}): ReactElement => {
  const copy = monitoringCopy.starting_point_copy;
  return (
    <Card surface="default" size="lg" className="border-error/30 bg-error/5">
      <h2 className="font-bold text-error-strong">{say(copy.scan_failed_heading, locale)}</h2>
      {showRetry && (
        <ActionForm locale={locale} siteId={siteId} action="start_baseline_scan" className="mt-4">
          <Button type="submit" variant="primary">
            {say(copy.try_scan_again, locale)}
          </Button>
        </ActionForm>
      )}
    </Card>
  );
};

const BaselineScanStatus = ({
  scan,
  siteId,
  showRetry,
  locale,
}: {
  readonly scan: SiteView["baselineScan"];
  readonly siteId: string;
  readonly showRetry: boolean;
  readonly locale: Locale;
}): ReactElement | null => {
  if (scan === null) {
    return null;
  }
  if (scan.state === "pending" || scan.state === "running") {
    return (
      <div role="status" aria-live="polite">
        <RunningBaselineCard pending={scan.state === "pending"} locale={locale} />
      </div>
    );
  }
  if (scan.state === "failed") {
    return (
      <div role="status" aria-live="polite">
        <FailedBaselineCard siteId={siteId} showRetry={showRetry} locale={locale} />
      </div>
    );
  }
  return null;
};

const FirstBaselineScan = ({
  view,
  locale,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
}): ReactElement => {
  const copy = monitoringCopy.starting_point_copy;
  return (
    <Card surface="elevated" size="lg">
      <h2 className="text-editorial-heading text-2xl">{say(copy.no_scan_heading, locale)}</h2>
      <p className="mt-2 text-sm leading-relaxed text-base-content/75">
        {say(copy.no_scan_body, locale)}
      </p>
      <ActionForm
        locale={locale}
        siteId={view.site.id}
        action="start_baseline_scan"
        className="mt-5"
      >
        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="h-auto max-w-full py-3 whitespace-normal wrap-anywhere"
        >
          {`${m.default_scan_8400fc32({}, { locale })} ${displayValue(view.site.domain)}`}
        </Button>
      </ActionForm>
    </Card>
  );
};

const groupChecksByCategory = (
  checks: StartingPoint["checks"],
): ReadonlyArray<readonly [string, ReadonlyArray<StartingPoint["checks"][number]>]> => {
  const grouped = new Map<string, Array<StartingPoint["checks"][number]>>();
  for (const check of checks) {
    const key = check.category ?? "";
    const existing = grouped.get(key);
    if (existing === undefined) {
      grouped.set(key, [check]);
    } else {
      existing.push(check);
    }
  }
  return [...grouped.entries()];
};

const StartingPointCheckList = ({
  point,
  index,
  siteId,
  locale,
}: {
  readonly point: StartingPoint;
  readonly index: number;
  readonly siteId: string;
  readonly locale: Locale;
}): ReactElement => {
  const copy = monitoringCopy.starting_point_copy;
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () =>
      new Set(point.checks.filter((check) => check.eligible && check.selected).map((c) => c.id)),
  );
  const toggleCheck = (id: string, checked: boolean): void => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };
  const submitCopy = point.stale
    ? copy.use_old_scan
    : index === 0
      ? copy.use_starting_point
      : copy.use_other_scan;
  const groups = groupChecksByCategory(point.checks);
  return (
    <ActionForm locale={locale} siteId={siteId} action="choose_baseline" className="mt-5">
      <input type="hidden" name="scan" value={point.scanId} />
      <fieldset>
        <legend className="font-bold">{say(copy.selection_label, locale)}</legend>
        <p className="mt-1 text-sm text-base-content/70">
          {say(copy.selected_summary, locale, { count: String(selectedIds.size) })}
        </p>
        <details
          open={index === 0}
          className="group/checks mt-3 rounded-2xl border border-base-300/60 bg-base-100/80 p-3.5"
        >
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-1 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
            <span>{say(copy.individual_checks, locale)}</span>
            <Icon
              name="ph-caret-down"
              className="size-4 text-base-content/70 transition-transform duration-200 group-open/checks:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <div className="mt-3 space-y-4 border-t border-base-content/10 pt-3">
            {groups.map(([category, checks]) => (
              <div key={category || "all"}>
                {category !== "" && (
                  <p className="mb-2 text-xs font-bold uppercase tracking-[0.1em] text-base-content/70">
                    {displayValue(category)}
                  </p>
                )}
                <ul className="space-y-2.5">
                  {checks.map((check) => (
                    <li key={check.id} className="flex items-start gap-3 text-sm">
                      <input
                        id={`check-${point.scanId}-${check.id}`}
                        type="checkbox"
                        name="selected_checks"
                        value={check.id}
                        defaultChecked={check.selected}
                        disabled={!check.eligible}
                        onChange={(event) => toggleCheck(check.id, event.currentTarget.checked)}
                        className="checkbox checkbox-primary mt-0.5"
                        aria-describedby={`check-${point.scanId}-${check.id}-detail`}
                      />
                      <label htmlFor={`check-${point.scanId}-${check.id}`} className="min-w-0">
                        <span className="font-semibold">{displayValue(check.name)}</span>
                        <span
                          id={`check-${point.scanId}-${check.id}-detail`}
                          className="block text-xs text-base-content/70"
                        >
                          {check.eligible
                            ? say(
                                check.minimumStatus === "partial"
                                  ? copy.match_partial
                                  : copy.match_pass,
                                locale,
                              )
                            : say(copy.failed_ineligible, locale)}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      </fieldset>
      <Button type="submit" variant="primary" size="lg" className="mt-5">
        {say(submitCopy, locale)}
      </Button>
    </ActionForm>
  );
};

const StartingPointOption = ({
  point,
  index,
  view,
  running,
  locale,
}: {
  readonly point: StartingPoint;
  readonly index: number;
  readonly view: SiteView;
  readonly running: boolean;
  readonly locale: Locale;
}): ReactElement => {
  const copy = monitoringCopy.starting_point_copy;
  const eligible = point.checks.filter((check) => check.eligible);
  const scanHref = `/${locale}/scan/${encodeURIComponent(view.site.domain)}`;
  return (
    <Card surface={index === 0 ? "elevated" : "default"} size="lg">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-[0.1em] text-base-content/70">
            {say(copy.scan_result_label, locale)}
          </p>
          <p className="mt-1 font-bold">{checkLabel(point, locale)}</p>
        </div>
        {point.score !== null && (
          <div className="rounded-xl border border-base-300/60 bg-base-100/80 px-3 py-1.5 text-right">
            <span className="font-display text-lg font-bold tabular-nums">{point.score}</span>
            <span className="ml-1.5 text-xs text-base-content/70">
              ({say(copy.score_context, locale)})
            </span>
          </div>
        )}
      </div>
      <Button
        href={scanHref}
        variant="link"
        size="sm"
        trailingIcon="ph-arrow-up-right"
        className="mt-2 min-h-11 px-0"
      >
        {say(copy.open_scan_result, locale)}
      </Button>
      {point.stale && (
        <div className="mt-3 rounded-xl border border-warning/30 bg-warning/10 p-3.5">
          <p className="text-sm font-medium text-warning-strong">
            {say(copy.old_scan_heading, locale)} {say(copy.old_scan_body, locale)}
          </p>
          {index === 0 && !running && (
            <ActionForm
              locale={locale}
              siteId={view.site.id}
              action="start_baseline_scan"
              className="mt-3"
            >
              <Button type="submit" variant="primary">
                {say(copy.fresh_scan_action, locale)}
              </Button>
            </ActionForm>
          )}
        </div>
      )}
      {eligible.length === 0 ? (
        <div className="mt-4">
          <h2 className="font-bold">{say(copy.unusable_heading, locale)}</h2>
          <p className="mt-1 text-sm text-base-content/75">{say(copy.unusable_body, locale)}</p>
          {index === 0 && !running && (
            <ActionForm
              locale={locale}
              siteId={view.site.id}
              action="start_fresh_baseline_scan"
              className="mt-4"
            >
              <Button type="submit" variant="primary">
                {say(copy.fresh_scan_action, locale)}
              </Button>
            </ActionForm>
          )}
        </div>
      ) : (
        <StartingPointCheckList point={point} index={index} siteId={view.site.id} locale={locale} />
      )}
    </Card>
  );
};

const SetupIntroHeader = ({
  eyebrow,
  heading,
  domain,
  body,
  children,
}: {
  readonly eyebrow: string;
  readonly heading: string;
  readonly domain: string;
  readonly body: string;
  readonly children?: ReactNode;
}): ReactElement => (
  <header className="min-w-0 lg:sticky lg:top-28">
    <p className="text-label text-primary">{eyebrow}</p>
    <DisplayHeading editorial level="h1" size="lg" className="mt-3">
      {heading}
    </DisplayHeading>
    <p className="mt-2 break-all text-sm font-bold text-primary">{displayValue(domain)}</p>
    <p className="mt-4 text-base leading-relaxed text-base-content/70">{body}</p>
    {children}
  </header>
);

/** The choice of a starting point. Port of `starting_point_setup/1`. */
const StartingPointSetup = ({
  view,
  locale,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
}): ReactElement => {
  const copy = monitoringCopy.starting_point_copy;
  const options = view.startingPoints ?? [];
  const scan = view.baselineScan;
  const running = scan !== null && (scan.state === "pending" || scan.state === "running");
  const [first, ...rest] = options.slice(0, 5);
  return (
    <section
      id="monitoring-starting-point"
      className="content-product px-4 pb-24 pt-8 sm:px-6 sm:pt-12"
    >
      <SetupSteps
        id="monitoring-starting-point-progress"
        locale={locale}
        steps={copy.steps.map((step) => say(step, locale))}
        current={3}
        label={say(copy.progress_label, locale)}
        mobileStep={say(copy.mobile_step, locale)}
      />
      <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-12">
        <SetupIntroHeader
          eyebrow={say(copy.eyebrow, locale)}
          heading={say(copy.heading, locale)}
          domain={view.site.domain}
          body={say(copy.body, locale)}
        >
          <p className="mt-6 rounded-2xl border border-primary/15 bg-primary/5 p-4 text-sm leading-relaxed">
            {say(copy.alert_explanation, locale)}
          </p>
        </SetupIntroHeader>
        <div className="min-w-0 space-y-5">
          <BaselineScanStatus scan={scan} siteId={view.site.id} showRetry locale={locale} />
          {first === undefined ? (
            !running &&
            scan?.state !== "failed" && <FirstBaselineScan view={view} locale={locale} />
          ) : (
            <>
              <StartingPointOption
                point={first}
                index={0}
                view={view}
                running={running}
                locale={locale}
              />
              {rest.length > 0 && (
                <details
                  id="other-starting-scans"
                  className="group/others rounded-2xl border border-base-300/60 bg-base-200/40 p-4"
                >
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-1 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
                    <span>{say(copy.other_scans, locale)}</span>
                    <Icon
                      name="ph-caret-down"
                      className="size-4 text-base-content/70 transition-transform duration-200 group-open/others:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>
                  <div className="mt-4 space-y-4">
                    {rest.map((point, offset) => (
                      <StartingPointOption
                        key={point.scanId}
                        point={point}
                        index={offset + 1}
                        view={view}
                        running={running}
                        locale={locale}
                      />
                    ))}
                  </div>
                </details>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
};

/** The choice of the check frequency. Port of `alert_schedule_setup/1`. */
const AlertScheduleSetup = ({
  view,
  locale,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
}): ReactElement => {
  const copy = monitoringCopy.alert_schedule_copy;
  return (
    <section
      id="monitoring-alert-schedule"
      className="content-product px-4 pb-24 pt-8 sm:px-6 sm:pt-12"
    >
      <SetupSteps
        id="monitoring-alert-schedule-progress"
        locale={locale}
        steps={copy.steps.map((step) => say(step, locale))}
        current={4}
        label={say(copy.progress_label, locale)}
        mobileStep={say(copy.mobile_step, locale)}
      />
      <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-12">
        <SetupIntroHeader
          eyebrow={say(copy.eyebrow, locale)}
          heading={say(copy.heading, locale)}
          domain={view.site.domain}
          body={say(copy.body, locale)}
        />
        <Card surface="elevated" size="lg" className="min-w-0">
          <ActionForm locale={locale} siteId={view.site.id} action="activate" className="space-y-5">
            <fieldset>
              <legend className="font-bold">{say(copy.frequency_label, locale)}</legend>
              <p className="mt-1 text-sm text-base-content/70">
                {say(copy.frequency_note, locale)}
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {(["daily", "weekly"] as const).map((schedule) => (
                  <label
                    key={schedule}
                    className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl border border-base-content/15 p-4 transition-colors hover:border-primary/40 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:checked]:shadow-sm"
                  >
                    <input
                      type="radio"
                      name="schedule"
                      value={schedule}
                      defaultChecked={schedule === "daily"}
                      className="radio radio-primary mt-0.5 shrink-0"
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold">{text(schedule, locale)}</span>
                      <span className="mt-0.5 block text-sm text-base-content/70">
                        {schedule === "daily"
                          ? say(copy.description, locale)
                          : m.monitoring_one_scheduled_check_every_week_9d6d62af({}, { locale })}
                      </span>
                      {view.activationEstimates && (
                        <span className="mt-1.5 block text-xs text-base-content/70">
                          {say(copy.next_check_label, locale)}{" "}
                          <LocalTime
                            id={`next-check-estimate-${schedule}`}
                            date={new Date(view.activationEstimates[schedule])}
                            locale={locale}
                            prefix={say(
                              monitoringCopy.alert_schedule_copy.next_check_prefix,
                              locale,
                            )}
                          />
                        </span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="rounded-2xl border border-base-300/60 bg-base-100/80 p-4">
              <p className="text-xs font-bold uppercase tracking-[0.1em] text-base-content/70">
                {say(copy.destination_label, locale)}
              </p>
              <p className="mt-1 break-all font-semibold">
                {view.site.maskedEmail ?? text("no_confirmed_address", locale)}
              </p>
              <p className="mt-1 text-xs text-base-content/70">
                {say(copy.confirmed_email, locale)}
              </p>
            </div>
            <details className="group/when rounded-2xl border border-base-300/60 bg-base-200/55 px-4 py-2">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg py-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
                <span>{say(copy.when_email, locale)}</span>
                <Icon
                  name="ph-caret-down"
                  className="size-4 text-base-content/70 transition-transform duration-200 group-open/when:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <ul className="list-disc space-y-1.5 pb-2 pl-5 text-sm leading-relaxed text-base-content/75">
                {copy.email_reasons.map((reason) => (
                  <li key={say(reason, locale)}>{say(reason, locale)}</li>
                ))}
              </ul>
              <p className="border-t border-base-content/10 py-2 text-xs text-base-content/70">
                {say(copy.email_boundary, locale)}
              </p>
            </details>
            <Button type="submit" variant="primary" size="lg" fullWidth>
              {say(copy.activate, locale)}
            </Button>
          </ActionForm>
        </Card>
      </div>
    </section>
  );
};

const tabHref = (locale: Locale, siteId: string, tab: SiteTab): string =>
  tab === "overview"
    ? `/${locale}/monitoring/${siteId}`
    : `/${locale}/monitoring/${siteId}?tab=${tab}`;

/** The dashboard with its three tabs. */
const Dashboard = ({
  view,
  locale,
  tab,
  emailError,
  outcomeNotice,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
  readonly tab: SiteTab;
  readonly emailError: string | null;
  readonly outcomeNotice: Notice | null;
}): ReactElement => (
  <section
    id="monitoring-dashboard"
    className="content-product overflow-x-clip px-4 pb-24 pt-8 sm:px-6 sm:pt-12"
  >
    <header className="min-w-0">
      <p className="text-label text-primary">{text("dashboard_eyebrow", locale)}</p>
      <DisplayHeading editorial level="h1" size="lg" className="mt-3 break-words">
        {text("dashboard_title", locale)}
      </DisplayHeading>
      <p className="mt-2 break-all text-sm font-bold text-base-content/70">
        {displayValue(view.site.domain)}
      </p>
    </header>
    <nav
      aria-label={text("dashboard_title", locale)}
      className="mt-8 flex gap-2 border-b border-base-content/10"
    >
      {(["overview", "history", "settings"] as const).map((item) => (
        <a
          key={item}
          href={tabHref(locale, view.site.id, item)}
          aria-current={item === tab ? "page" : undefined}
          className={`min-h-11 px-3 py-2 font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${item === tab ? "border-b-2 border-primary text-base-content" : "text-base-content/70 hover:text-base-content"}`}
        >
          {text(
            item === "overview" ? "tab_overview" : item === "history" ? "tab_history" : "settings",
            locale,
          )}
        </a>
      ))}
    </nav>
    <div className="mt-6">
      {tab === "overview" && <Overview view={view} locale={locale} />}
      {tab === "history" && <History view={view} locale={locale} />}
      {tab === "settings" && (
        <Settings
          view={view}
          locale={locale}
          emailError={emailError}
          outcomeNotice={outcomeNotice}
        />
      )}
    </div>
  </section>
);

/** The site page. */
export const SitePage = ({
  view,
  locale,
  tab,
  emailError,
  outcomeNotice = null,
}: {
  readonly view: SiteView;
  readonly locale: Locale;
  readonly tab: SiteTab;
  readonly emailError: string | null;
  /** The message of the outcome import panel, which shows inside the panel. */
  readonly outcomeNotice?: Notice | null;
}): ReactElement => (
  <>
    {!view.workspace && view.capability === "manage" && (
      <aside className="content-product min-w-0 px-4 pt-5 sm:px-6">
        <form
          id="save-to-workspace"
          method="post"
          action={`/${locale}/monitoring/workspace`}
          className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/20 bg-primary/5 p-4"
        >
          <p className="min-w-0 text-sm leading-relaxed text-base-content/75">
            {text("workspace_benefit", locale)}
          </p>
          <Button type="submit" variant="outline" icon="ph-bookmark-simple" className="min-h-11">
            {text("save_to_workspace", locale)}
          </Button>
        </form>
      </aside>
    )}
    {view.capability === "manage" && !view.hasPolicy ? (
      <StartingPointSetup view={view} locale={locale} />
    ) : view.hasPolicy &&
      view.site.schedule === null &&
      view.projection.state === "configure_alerts" ? (
      <AlertScheduleSetup view={view} locale={locale} />
    ) : (
      <Dashboard
        view={view}
        locale={locale}
        tab={tab}
        emailError={emailError}
        outcomeNotice={outcomeNotice}
      />
    )}
  </>
);

/** A site route without access. The same page for every site id. */
export const PrivateAccessRequired = ({
  siteId,
  locale,
}: {
  readonly siteId: string;
  readonly locale: Locale;
}): ReactElement => (
  <section className="mx-auto w-full max-w-2xl px-5 py-16 sm:px-8">
    <h1 className="text-editorial-heading text-4xl">{text("private_access_required", locale)}</h1>
    <p className="mt-4 text-lg leading-relaxed text-base-content/70">
      {text("session_expired", locale)}
    </p>
    <Button href={`/${locale}/monitoring`} variant="primary" className="mt-6">
      {text("request_private_link", locale)}
    </Button>
    <details className="group mt-8 rounded-xl border border-base-content/10 p-4">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg py-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
        <span>{text("legacy_access_summary", locale)}</span>
        <Icon
          name="ph-caret-down"
          className="size-4 text-base-content/70 transition-transform duration-200 group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <a
        className="link mt-2 inline-block min-h-11 py-3 font-medium text-primary"
        href={`/${locale}/monitoring/${encodeURIComponent(siteId)}/legacy-access`}
      >
        {text("legacy_access_link", locale)}
      </a>
    </details>
  </section>
);
