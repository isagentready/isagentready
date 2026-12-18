/** The recovery of a lost site verification. Port of `MonitoringComponents.Recovery`. */
import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { text } from "./copy.ts";
import { ActionButton, ActionLink, cardClass, sectionTitle } from "./parts.tsx";
import { MethodCards, MethodHelp, ProofSteps } from "./proof.tsx";
import {
  ActionForm,
  bodyText,
  SettingsCard,
  sideTitle,
  type SiteProps,
  smallText,
  sitePath,
} from "./site-parts.tsx";

const introKeys = {
  dns: "verification_dns_instruction",
  file: "verification_file_instruction",
} as const;

/** The panel with the values and the check. It uses the panel of the setup. */
export const VerificationRecovery = ({ view, locale }: SiteProps): ReactElement => {
  const { instructions } = view;
  const introKey =
    instructions === null ? "verification_choose_method" : introKeys[instructions.method];
  return (
    <section
      id="monitoring-verification-recovery"
      aria-labelledby="monitoring-verification-recovery-heading"
      className={`flex min-w-0 scroll-mt-28 flex-col gap-[18px] p-5 sm:p-8 ${cardClass}`}
    >
      <div className="flex flex-col gap-2">
        <h3 id="monitoring-verification-recovery-heading" className={sectionTitle}>
          {text("verification_restore_heading", locale)}
        </h3>
        <p className={bodyText}>{text(introKey, locale)}</p>
        {instructions !== null && (
          <p className={smallText}>{text("verification_method_replacement_warning", locale)}</p>
        )}
      </div>
      {instructions === null ? (
        <MethodCards
          locale={locale}
          instructions={null}
          action="reverify_ownership"
          siteId={view.site.id}
          headingLevel="h4"
          stacked
        />
      ) : (
        <ProofSteps
          locale={locale}
          domain={view.site.domain}
          instructions={instructions}
          checkAction="reverify_ownership"
          siteId={view.site.id}
          headingLevel="h4"
          notFound
          stacked
        />
      )}
      <MethodHelp id="monitoring-verification-help" locale={locale} />
    </section>
  );
};

const lockedKeys = [
  "schedule_settings",
  "notification_settings",
  "outcome_imports",
  "remove_monitoring",
] as const;

/** The settings without a current proof: what is locked, and the way back. */
export const SettingsLocked = ({
  view,
  locale,
  compact = false,
}: SiteProps & {
  /** The small note beside the recovery panel. */
  readonly compact?: boolean;
}): ReactElement => {
  const title = m.web_settings_locked_487b58bc({}, { locale });
  if (compact) {
    return (
      <section className="flex min-w-0 flex-col gap-1 rounded-[16px] border border-dashed border-[var(--field-border)] p-4">
        <h2 className={`${sideTitle} font-semibold!`}>{title}</h2>
        <p className="text-[13px] leading-[19px]">{text("settings_locked", locale)}</p>
      </section>
    );
  }
  return (
    <SettingsCard
      headingId="monitoring-settings-locked"
      title={title}
      pill={{ tone: "low", text: text("verification_needed", locale) }}
      actions={
        view.instructions === null ? (
          <ActionLink
            href={`${sitePath(locale, view.site.id)}#monitoring-verification-recovery`}
            className="font-bold!"
          >
            {text("verification_restore_heading", locale)}
          </ActionLink>
        ) : (
          <ActionForm locale={locale} siteId={view.site.id} action="reverify_ownership">
            <ActionButton type="submit">{text("check_verification", locale)}</ActionButton>
          </ActionForm>
        )
      }
    >
      <p className="rounded-[12px] bg-score-low-tint p-3 text-[13px] leading-[19px] font-semibold text-score-low-text">
        {text("verification_lost", locale)}
      </p>
      <ul>
        {lockedKeys.map((key) => (
          <li
            key={key}
            className="flex items-center justify-between gap-3 border-t border-border py-3 text-sm leading-[18px]"
          >
            {text(key, locale)}
            <span className="font-mono text-[10px] leading-3 font-semibold tracking-[0.08em] text-muted uppercase">
              {m.web_locked_fc4e902d({}, { locale })}
            </span>
          </li>
        ))}
      </ul>
      <p className={bodyText}>{text("settings_locked", locale)}</p>
    </SettingsCard>
  );
};
