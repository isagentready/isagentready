/** The settings of one monitored site. Port of `MonitoringComponents.Dashboard.settings/1`. */
import { m } from "@isagentready/i18n";
import type { Notice } from "@isagentready/monitoring-page/model";
import { Icon } from "@isagentready/ui/core/icon";
import { ShortTime } from "@isagentready/ui/monitoring/local-time";
import type { ReactElement } from "react";
import { ConfirmForm } from "./confirm-dialog.tsx";
import { text } from "./copy.ts";
import { TextField } from "./fields.tsx";
import { OutcomeImportsPanel } from "./outcome-imports.tsx";
import { ActionButton } from "./parts.tsx";
import { SettingsLocked } from "./recovery.tsx";
import {
  ActionForm,
  bodyText,
  SettingsCard,
  type SiteProps,
  sitePath,
  valueLabel,
} from "./site-parts.tsx";

const schedules = ["daily", "weekly"] as const;

const FrequencyChoice = ({
  view,
  locale,
  paused,
}: SiteProps & { readonly paused: boolean }): ReactElement => (
  <fieldset id="monitoring-schedule-select" disabled={paused} className="min-w-0">
    <legend className={valueLabel}>{text("schedule_frequency_label", locale)}</legend>
    <div
      className={`mt-3.5 inline-flex rounded-full bg-base-300 p-1 ${paused ? "opacity-50" : ""}`}
    >
      {schedules.map((schedule) => (
        <label
          key={schedule}
          className="relative flex min-h-9 cursor-pointer items-center rounded-full px-[18px] text-sm leading-[18px] font-medium transition-colors has-[:checked]:bg-white has-[:checked]:font-bold has-[:checked]:shadow-[0_1px_2px_#16181f26] has-[:disabled]:cursor-not-allowed has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus-ring dark:has-[:checked]:bg-base-100 pointer-coarse:min-h-11"
        >
          <input
            type="radio"
            name="schedule"
            value={schedule}
            defaultChecked={(view.site.schedule ?? "daily") === schedule}
            className="absolute inset-0 size-full cursor-pointer appearance-none rounded-full opacity-0"
          />
          {text(schedule, locale)}
        </label>
      ))}
    </div>
  </fieldset>
);

const scheduleFormId = "monitoring-schedule-form";

const ScheduleCard = ({ view, locale }: SiteProps): ReactElement => {
  const paused = view.projection.displayState === "paused";
  const { nextCheckAt } = view.projection;
  const button = { locale, siteId: view.site.id };
  return (
    <SettingsCard
      id="monitoring-schedule-settings"
      headingId="monitoring-schedule-settings-heading"
      title={text("schedule_settings", locale)}
      pill={
        paused
          ? { tone: "neutral", text: m.default_paused_12fc3b8d({}, { locale }) }
          : { tone: "high", text: m.default_active_70f49dfd({}, { locale }) }
      }
      actions={
        paused ? (
          <ActionForm {...button} action="resume">
            <ActionButton type="submit">{text("resume_monitoring", locale)}</ActionButton>
          </ActionForm>
        ) : (
          <>
            <ActionButton type="submit" form={scheduleFormId}>
              {text("save_schedule", locale)}
            </ActionButton>
            <ActionForm {...button} action="pause">
              <ActionButton type="submit" tone="outline">
                {text("pause_monitoring", locale)}
              </ActionButton>
            </ActionForm>
          </>
        )
      }
    >
      <ActionForm {...button} id={scheduleFormId} action="update_schedule">
        <FrequencyChoice view={view} locale={locale} paused={paused} />
      </ActionForm>
      {paused && <p className={bodyText}>{text("scheduled_checks_will_not_run", locale)}</p>}
      {!paused && nextCheckAt !== null && (
        <p className={bodyText}>
          {m.web_next_scheduled_check_around_ac37bac6({}, { locale })}{" "}
          <ShortTime
            id="monitoring-settings-next-check"
            date={new Date(nextCheckAt)}
            locale={locale}
          />
        </p>
      )}
    </SettingsCard>
  );
};

const reasonKeys = [
  "email_reason_worse",
  "email_reason_recovered",
  "email_reason_measurement",
  "email_reason_verification",
] as const;

const EmailReasons = ({ locale }: Pick<SiteProps, "locale">): ReactElement => (
  <details id="monitoring-email-reasons" className="group/reasons">
    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg text-sm leading-5 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
      {text("when_we_email", locale)}
      <Icon
        name="ph-caret-down-bold"
        className="size-3.5 text-muted transition-transform duration-200 group-open/reasons:rotate-180"
      />
    </summary>
    <ul className={`list-disc space-y-1 pl-5 ${bodyText}`}>
      {reasonKeys.map((key) => (
        <li key={key}>{text(key, locale)}</li>
      ))}
    </ul>
    <p className={`mt-2 ${bodyText}`}>{text("no_email_every_check", locale)}</p>
  </details>
);

const emailFormId = "monitoring-recipient-recovery";

const NotificationsCard = ({
  view,
  locale,
  emailError,
}: SiteProps & { readonly emailError: string | null }): ReactElement => (
  <SettingsCard
    id="monitoring-notification-settings"
    headingId="monitoring-notification-settings-heading"
    title={text("notification_settings", locale)}
    pill={{ tone: "mid", text: m.web_fresh_confirmation_0df703d2({}, { locale }) }}
    actions={
      <ActionButton type="submit" form={emailFormId}>
        {text("send_confirmation", locale)}
      </ActionButton>
    }
  >
    <div className="flex flex-col gap-3.5">
      <p className={valueLabel}>{text("notification_recipient", locale)}</p>
      <p className="font-mono text-sm leading-[18px] font-medium wrap-anywhere">
        {view.site.maskedEmail ?? text("no_confirmed_address", locale)}
      </p>
    </div>
    <ActionForm
      id={emailFormId}
      locale={locale}
      siteId={view.site.id}
      action="request_email_change"
      className="scroll-mt-28"
    >
      <TextField
        id="monitoring-new-email"
        name="email"
        type="email"
        size="card"
        label={text("new_email", locale)}
        value=""
        error={emailError ?? undefined}
      />
    </ActionForm>
    <p className={bodyText}>{text("fresh_confirmation_needed", locale)}</p>
    <p className={bodyText}>{m.web_this_change_also_replaces_your_api_ba759b27({}, { locale })}</p>
    <EmailReasons locale={locale} />
  </SettingsCard>
);

const VerificationCard = ({ view, locale }: SiteProps): ReactElement => (
  <SettingsCard
    headingId="monitoring-verification-settings"
    title={text("verification_settings", locale)}
    pill={{ tone: "high", text: m.web_confirmed_1b070adc({}, { locale }) }}
    actions={
      <ActionForm locale={locale} siteId={view.site.id} action="check_site_verification">
        <ActionButton type="submit" tone="outline">
          {text("check_verification", locale)}
        </ActionButton>
      </ActionForm>
    }
  >
    <p className={bodyText}>{text("verification_confirmed", locale)}.</p>
  </SettingsCard>
);

/** The removal. It needs a fresh sign-in, so a session without one first asks for a link. */
const RemoveAction = ({ view, locale }: SiteProps): ReactElement =>
  view.sensitiveReady ? (
    <ConfirmForm
      action={sitePath(locale, view.site.id)}
      fields={{ _action: "remove_monitoring" }}
      heading={m.web_remove_monitoring_0dba7b80({}, { locale })}
      body={text("remove_monitoring_body", locale)}
      confirm={text("remove_now", locale)}
      keep={m.web_keep_monitoring_87dea930({}, { locale })}
      trigger={{ tone: "danger", label: text("remove_now", locale) }}
    />
  ) : (
    <ActionForm locale={locale} siteId={view.site.id} action="request_sensitive_confirmation">
      <ActionButton type="submit" tone="outline">
        {text("request_removal", locale)}
      </ActionButton>
    </ActionForm>
  );

const AdvancedCard = (props: SiteProps): ReactElement => {
  const { view, locale } = props;
  return (
    <SettingsCard
      id="monitoring-advanced-settings"
      headingId="monitoring-advanced-settings-heading"
      title={text("advanced_settings", locale)}
      actions={<RemoveAction {...props} />}
    >
      <h3 className={`${valueLabel} font-body tracking-normal`}>
        {text("connected_services", locale)}
      </h3>
      <p className={bodyText}>{text("connected_services_body", locale)}</p>
      <h3 id="monitoring-remove-heading" className={`${valueLabel} font-body tracking-normal`}>
        {text("remove_monitoring", locale)}
      </h3>
      <p className={bodyText}>{text("remove_monitoring_body", locale)}</p>
      {!view.sensitiveReady && (
        <p className={bodyText}>{text("fresh_confirmation_needed", locale)}</p>
      )}
    </SettingsCard>
  );
};

export const Settings = ({
  emailError,
  outcomeNotice,
  ...props
}: SiteProps & {
  readonly emailError: string | null;
  readonly outcomeNotice: Notice | null;
}): ReactElement => {
  const { view, locale } = props;
  if (view.capability === "reverify") {
    return (
      <div className="max-w-[560px]">
        <SettingsLocked {...props} />
      </div>
    );
  }
  const imports = view.outcomeImports;
  return (
    <div
      id="monitoring-settings"
      className={`grid min-w-0 items-start gap-4 sm:gap-6 ${imports === null ? "max-w-[708px]" : "lg:grid-cols-[minmax(0,1fr)_420px]"}`}
    >
      <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
        <ScheduleCard {...props} />
        <NotificationsCard {...props} emailError={emailError} />
        <VerificationCard {...props} />
        <AdvancedCard {...props} />
      </div>
      {imports !== null && (
        <OutcomeImportsPanel
          imports={imports.imports}
          supplemental={imports.supplemental}
          siteId={view.site.id}
          locale={locale}
          notice={outcomeNotice}
        />
      )}
    </div>
  );
};
