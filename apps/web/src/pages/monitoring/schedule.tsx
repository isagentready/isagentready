/** The choice of the check frequency. Port of `MonitoringComponents.Setup.alert_schedule_setup/1`. */
import { m } from "@isagentready/i18n";
import { Icon } from "@isagentready/ui/core/icon";
import { ShortTime } from "@isagentready/ui/monitoring/local-time";
import { type ReactElement, useState } from "react";
import { monitoringCopy, say, text } from "./copy.ts";
import { displayValue } from "./display.ts";
import { ActionButton, cardClass, fieldSurface, monoLine, sectionTitle } from "./parts.tsx";
import { SetupFrame } from "./setup-steps.tsx";
import { ActionForm, bodyText, type SiteProps, smallText } from "./site-parts.tsx";

const copy = monitoringCopy.alert_schedule_copy;

const schedules = {
  daily: copy.description,
  weekly: m.monitoring_one_scheduled_check_every_week_9d6d62af,
} as const;

const smallLabel =
  "font-mono text-[10px] leading-3 font-semibold tracking-[0.08em] text-muted uppercase";

const FrequencyTile = ({
  schedule,
  view,
  locale,
}: SiteProps & { readonly schedule: keyof typeof schedules }): ReactElement => {
  const estimate = view.activationEstimates?.[schedule];
  return (
    <label
      className={`flex min-w-0 cursor-pointer flex-col gap-2 rounded-[16px] border border-[var(--field-border)] p-[18px] transition-colors hover:border-primary/60 has-[:checked]:border-primary has-[:checked]:shadow-[inset_0_0_0_1px_var(--color-primary),0_0_0_4px_color-mix(in_srgb,var(--color-primary)_15%,transparent)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-focus-ring ${fieldSurface}`}
    >
      <span className="flex items-center gap-2.5">
        <input
          type="radio"
          name="schedule"
          value={schedule}
          defaultChecked={schedule === "daily"}
          className="radio radio-primary size-5! shrink-0 outline-none!"
        />
        <span className="text-base leading-5 font-bold">{text(schedule, locale)}</span>
      </span>
      <span className={smallText}>{say(schedules[schedule], locale)}</span>
      {estimate !== undefined && (
        <>
          <span className={smallLabel}>{say(copy.next_check_label, locale)}</span>
          <ShortTime
            id={`next-check-estimate-${schedule}`}
            date={new Date(estimate)}
            locale={locale}
            prefix={say(copy.next_check_prefix, locale)}
            className="text-sm leading-5 font-semibold"
          />
        </>
      )}
    </label>
  );
};

const ScheduleForm = ({ view, locale }: SiteProps): ReactElement => {
  const [busy, setBusy] = useState(false);
  return (
    <ActionForm
      locale={locale}
      siteId={view.site.id}
      action="activate"
      onSubmit={() => setBusy(true)}
      className={`flex min-w-0 flex-col gap-4 p-5 sm:p-7 ${cardClass}`}
    >
      <fieldset className="min-w-0">
        <legend className={sectionTitle}>{say(copy.frequency_label, locale)}</legend>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <FrequencyTile schedule="daily" view={view} locale={locale} />
          <FrequencyTile schedule="weekly" view={view} locale={locale} />
        </div>
      </fieldset>
      <p className={`${monoLine} leading-4! text-muted`}>{say(copy.utc_note, locale)}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[12px] bg-base-300 p-3.5">
        <Icon name="ph-envelope-simple-bold" className="size-[18px] shrink-0" />
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
          <p className={smallLabel}>{say(copy.destination_label, locale)}</p>
          <p className="font-mono text-[13px] leading-[18px] font-medium wrap-anywhere">
            {view.site.maskedEmail ?? text("no_confirmed_address", locale)}
          </p>
        </div>
        {view.site.maskedEmail !== null && (
          <p className="text-xs leading-4 font-semibold text-muted">
            {say(copy.confirmed_email, locale)}
          </p>
        )}
      </div>
      <p className={smallText}>{say(copy.email_boundary, locale)}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 border-t border-border pt-4">
        <ActionButton type="submit" disabled={busy} className="min-h-12! px-6! text-[15px]!">
          {say(busy ? copy.activating : copy.activate, locale)}
        </ActionButton>
        <p className="text-[13px] leading-[18px] text-muted">{say(copy.frequency_note, locale)}</p>
      </div>
    </ActionForm>
  );
};

export const AlertScheduleSetup = ({ view, locale }: SiteProps): ReactElement => (
  <SetupFrame
    id="monitoring-alert-schedule"
    label={displayValue(view.site.domain)}
    locale={locale}
    heading={say(copy.heading, locale)}
    body={say(copy.body, locale)}
    current={4}
    copy={copy}
  >
    <div className="grid min-w-0 items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
      <ScheduleForm view={view} locale={locale} />
      <aside className={`flex min-w-0 flex-col gap-3 p-5 sm:p-6 ${cardClass}`}>
        <h2 className={sectionTitle}>{say(copy.when_email, locale)}</h2>
        <ul className={`list-disc space-y-1.5 pl-5 ${bodyText}`}>
          {copy.email_reasons.map((reason) => (
            <li key={say(reason, locale)}>{say(reason, locale)}</li>
          ))}
        </ul>
      </aside>
    </div>
  </SetupFrame>
);
