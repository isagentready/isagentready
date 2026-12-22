/**
 * The entry page of monitoring without a session. Port of
 * `MonitoringComponents.Acquisition.monitoring_acquisition/1`, the setup and
 * recovery forms, the e-mail confirmation and the workspace sign-in of
 * `Shared` and `Workspace`.
 *
 * Without JavaScript each form posts to `/:locale/monitoring`; the recovery
 * form opens with the link `?recovery=1`. After a post the page renders
 * again with the values, the errors and the state of the form.
 */
import { m } from "@isagentready/i18n";
import type { ActionAnswer, Notice } from "@isagentready/monitoring-page/model";
import { BrandLogo } from "@isagentready/ui/layout/brand-logo";
import { type ReactElement, type ReactNode, useEffect, useRef } from "react";
import { monitoringCopy, noticeText, say, text } from "./copy.ts";
import { TextField } from "./fields.tsx";
import { NoticeCard } from "./notice.tsx";
import { ActionButton, sectionTitle } from "./parts.tsx";
import type { Locale } from "./paths.ts";

type FormState = NonNullable<ActionAnswer["form"]>;

const copy = monitoringCopy.acquisition_copy;

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const fieldError = (form: FormState | null, field: string, locale: Locale): string | undefined => {
  const key = form?.errors[field];
  return key === undefined ? undefined : text(key, locale);
};

/** The notice of the last post, above the button of the form that it answers. */
const FormNotice = ({
  id,
  notice,
  locale,
}: {
  readonly id: string;
  readonly notice: Notice | null;
  readonly locale: Locale;
}): ReactElement | null =>
  notice === null ? null : (
    <NoticeCard id={id} notice={notice}>
      {noticeText(notice.key, locale)}
    </NoticeCard>
  );

type LinkFormProps = {
  readonly locale: Locale;
  readonly actionPath: string;
  readonly form: FormState | null;
  readonly notice: Notice | null;
};

const SetupForm = ({ locale, actionPath, form, notice }: LinkFormProps): ReactElement => (
  <form
    id="monitoring-setup-form"
    method="post"
    action={actionPath}
    className="flex min-w-0 flex-col"
    noValidate
  >
    <input type="hidden" name="_action" value="request_setup" />
    <div className="flex flex-col gap-4">
      <TextField
        id="setup-url"
        name="url"
        type="url"
        size="lg"
        label={say(copy.url_label, locale)}
        icon="ph-globe"
        value={form?.values["url"] ?? ""}
        error={fieldError(form, "url", locale)}
        placeholder="https://example.com"
      />
      <TextField
        id="setup-email"
        name="email"
        type="email"
        size="lg"
        label={say(copy.email_label, locale)}
        icon="ph-envelope-simple"
        value={form?.values["email"] ?? ""}
        error={fieldError(form, "email", locale)}
        note={say(copy.trust_line, locale)}
      />
      <FormNotice id="monitoring-setup-status" notice={notice} locale={locale} />
    </div>
    <ActionButton
      id="monitoring-primary-action"
      type="submit"
      size="lg"
      shape="field"
      trailingIcon="ph-arrow-right-bold"
      className="mt-5 w-full font-semibold!"
    >
      {say(copy.button, locale)}
    </ActionButton>
    <p className="mt-3 flex items-start gap-1.5 self-center text-[13px] leading-4 font-medium text-muted">
      <span className="ph-lock-simple-bold mt-px size-[13px] shrink-0" aria-hidden="true" />
      <span>
        {say(copy.privacy_line, locale)}{" "}
        <a
          href={`/${locale}/privacy`}
          className={`rounded-sm text-base-content underline decoration-1 underline-offset-[3px] ${focusRing}`}
        >
          {m.default_privacy_c4af02ed({}, { locale })}
        </a>
      </span>
    </p>
  </form>
);

const RecoveryForm = ({ locale, actionPath, form, notice }: LinkFormProps): ReactElement => (
  <form
    id="monitoring-recovery-form"
    method="post"
    action={actionPath}
    className="flex min-w-0 flex-col gap-3.5"
    noValidate
  >
    <input type="hidden" name="_action" value="request_recovery" />
    <TextField
      id="recovery-url"
      name="url"
      type="url"
      size="md"
      label={say(copy.url_label, locale)}
      value={form?.values["url"] ?? ""}
      error={fieldError(form, "url", locale)}
      placeholder="https://example.com"
    />
    <TextField
      id="recovery-email"
      name="email"
      type="email"
      size="md"
      label={say(copy.recovery_email_label, locale)}
      value={form?.values["email"] ?? ""}
      error={fieldError(form, "email", locale)}
    />
    <FormNotice id="monitoring-recovery-status" notice={notice} locale={locale} />
    <div className="mt-2 border-t border-border pt-4">
      <ActionButton id="monitoring-recovery-action" type="submit" shape="field">
        {say(copy.recovery_button, locale)}
      </ActionButton>
    </div>
  </form>
);

const EmailConfirmation = ({
  locale,
  actionPath,
  form,
  notice,
}: Omit<LinkFormProps, "form"> & { readonly form: FormState }): ReactElement => {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <section
      ref={ref}
      id="monitoring-email-confirmation"
      aria-live="polite"
      tabIndex={-1}
      className={`mt-3.5 flex min-w-0 flex-wrap items-center gap-3.5 rounded-[18px] border border-dashed border-border bg-base-200 px-[18px] py-4 ${focusRing}`}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-score-high/65 bg-score-high-tint text-score-high-text">
        <span className="ph-envelope-simple-bold size-[18px]" aria-hidden="true" />
      </span>
      <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] leading-5 font-bold text-base-content">
            {say(copy.inbox_heading, locale)}
          </h2>
          <span className="rounded-full bg-score-high-tint px-[7px] py-[3px] font-mono text-[9px] leading-3 font-semibold uppercase tracking-[0.08em] text-score-high-text">
            {m.web_setup_link_sent_d8a5eaed({}, { locale })}
          </span>
        </div>
        <p className="text-[13px] leading-normal text-muted">
          {say(copy.inbox_prefix, locale)}{" "}
          <strong className="font-semibold text-base-content wrap-anywhere">
            {form.maskedEmail}
          </strong>
          . {say(copy.inbox_support, locale)}
        </p>
        {notice !== null && (
          <p
            id="monitoring-resend-status"
            role="status"
            className="text-[13px] leading-normal text-muted"
          >
            {noticeText(notice.key, locale)}
          </p>
        )}
      </div>
      <form method="post" action={actionPath} className="shrink-0">
        <input
          type="hidden"
          name="_action"
          value={form.name === "recovery" ? "request_recovery" : "request_setup"}
        />
        <input type="hidden" name="url" value={form.values["url"] ?? ""} />
        <input type="hidden" name="email" value={form.values["email"] ?? ""} />
        <ActionButton id="resend-monitoring-access" type="submit" tone="outline" size="sm">
          {say(copy.resend, locale)}
        </ActionButton>
      </form>
    </section>
  );
};

/** The workspace sign-in of an owner with an account. Port of `workspace_sign_in/1`. */
export const WorkspaceSignInForm = ({
  locale,
  form,
  notice,
}: {
  readonly locale: Locale;
  readonly form: FormState | null;
  readonly notice: Notice | null;
}): ReactElement => (
  <section
    id="workspace-sign-in"
    aria-labelledby="workspace-sign-in-heading"
    className="content-product min-w-0 px-5 pb-16 font-body sm:px-6"
  >
    <div className="grid min-w-0 gap-5 rounded-[20px] border border-border bg-base-200 p-5 sm:p-6 md:grid-cols-2 md:items-center md:gap-12">
      <div className="min-w-0">
        <h2 id="workspace-sign-in-heading" className={sectionTitle}>
          {text("workspace_sign_in_heading", locale)}
        </h2>
        <p className="mt-2 text-[13px] leading-[19px] text-muted">
          {text("workspace_sign_in_body", locale)}
        </p>
      </div>
      <form
        id="workspace-sign-in-form"
        method="post"
        action={`/${locale}/monitoring`}
        className="flex min-w-0 flex-col gap-3.5"
        noValidate
      >
        <input type="hidden" name="_action" value="request_workspace" />
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-end md:flex-col md:items-stretch xl:flex-row xl:items-end">
          <div className="min-w-0 flex-1">
            <TextField
              id="workspace-email"
              name="email"
              type="email"
              size="md"
              label={text("workspace_email_label", locale)}
              value={form?.values["email"] ?? ""}
              error={fieldError(form, "email", locale)}
            />
          </div>
          <ActionButton type="submit" tone="accent" className="shrink-0">
            {text("workspace_open_action", locale)}
          </ActionButton>
        </div>
        {notice !== null && (
          <p
            id="workspace-sign-in-status"
            role="status"
            className="rounded-[12px] bg-base-300 p-3 text-[13px] leading-[19px] text-base-content"
          >
            {noticeText(notice.key, locale)}
          </p>
        )}
      </form>
    </div>
  </section>
);

const exampleChecks = [
  {
    name: m.scanner_ai_crawler_directives_caf45e05,
    change: m.web_pass_fail_bc27c950,
    reason: m.web_robots_txt_now_disallows_oai_searchbot_446b9497,
    icon: "ph-x-bold",
    tone: "bg-[#E8614D33] text-[#F58A7C]",
  },
  {
    name: m.scanner_xml_sitemap_2ea60ab3,
    change: m.web_pass_partial_ddb34d5d,
    reason: m.web_the_scanner_could_not_reach_a_2e668e0e,
    icon: "ph-minus-bold",
    tone: "bg-[#FBBF2433] text-brand-gold",
  },
] as const;

/** The example alert e-mail. Its content is fixed sample data, and its label says so. */
const ExampleEmail = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <div
    id="monitoring-example"
    role="region"
    aria-labelledby="monitoring-example-heading"
    className="flex min-w-0 flex-col rounded-[24px] bg-ink bg-[radial-gradient(circle_farthest-corner_at_100%_0%_in_oklab,#fdcd501f_0%,#00000000_40%)] px-5 py-6 text-ink-content shadow-[0_40px_80px_-40px_#16181f66] sm:px-7 sm:py-[26px]"
  >
    <p className="font-mono text-[10px] leading-3 text-[#A3AAB9]">
      {m.web_example_email_092a6a84({}, { locale })}
    </p>
    <div className="mt-[18px] flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-[#EFF0F41F] pb-4">
      <span className="flex items-center gap-[9px]">
        <BrandLogo className="h-3.5 w-5 shrink-0 text-ink-content" />
        <span className="font-display text-[13px] leading-none font-extrabold tracking-[0.01em]">
          ISAGENTREADY
        </span>
      </span>
      <span className="font-mono text-[11px] leading-[14px] text-[#A3AAB9]">
        hello@send.isagentready.com
      </span>
    </div>
    <div className="mt-5 flex flex-wrap items-center gap-2.5">
      <span className="rounded-full bg-score-mid px-[9px] py-1 font-mono text-[10px] leading-[13px] font-bold uppercase tracking-[0.08em] text-[#3B2A00]">
        {text("workspace_result_needs_attention", locale)}
      </span>
      <span className="font-mono text-[11px] leading-[14px] font-medium text-[#A3AAB9]">
        {m.web_example_org_to_o_example_org_287e70d8({}, { locale })}
      </span>
    </div>
    <h2
      id="monitoring-example-heading"
      className="mt-3.5 font-display text-[22px] leading-[1.12] font-extrabold tracking-[-0.02em] sm:text-[26px]"
    >
      {m.default_action_needed_selected_checks_got_worse_9677d11c(
        { domain: "example.org" },
        { locale },
      )}
    </h2>
    <ul className="mt-[22px] flex flex-col">
      {exampleChecks.map((check) => (
        <li key={check.icon} className="flex items-start gap-3 border-t border-[#EFF0F41F] py-3.5">
          <span
            className={`flex size-7 shrink-0 items-center justify-center rounded-full ${check.tone}`}
          >
            <span className={`${check.icon} size-3.5`} aria-hidden="true" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm leading-[18px] font-bold">{check.name({}, { locale })}</span>
              <span className="rounded-full bg-[#EFF0F414] px-1.5 py-0.5 font-mono text-[9px] leading-3 font-semibold uppercase tracking-[0.08em] text-[#A3AAB9]">
                {check.change({}, { locale })}
              </span>
            </div>
            <p className="text-xs leading-normal text-[#A3AAB9]">{check.reason({}, { locale })}</p>
          </div>
        </li>
      ))}
    </ul>
    <p className="mt-2.5 flex items-center justify-center gap-2 rounded-full bg-score-high px-[18px] py-[11px] text-center text-sm leading-[18px] font-semibold text-[#06231C]">
      {m.default_open_your_private_monitoring_dashboard_be374665({}, { locale })}
      <span className="ph-arrow-right-bold size-[15px] shrink-0" aria-hidden="true" />
    </p>
    <p className="mt-3.5 self-center text-center font-mono text-[10px] leading-3 text-[#A3AAB9]">
      {m.web_sent_only_when_a_watched_result_8f500afc({}, { locale })}
    </p>
  </div>
);

const benefits: ReadonlyArray<{
  readonly icon: string;
  readonly label: (locale: Locale) => string;
  readonly note: (locale: Locale) => string;
}> = [
  {
    icon: "ph-list-bullets-bold",
    label: (locale) => say(copy.watch_title, locale),
    note: () => "2027-01",
  },
  {
    icon: "ph-file-bold",
    label: (locale) => say(copy.schedule_title, locale),
    note: (locale) => m.web_selected_checks_62b7a7cf({}, { locale }),
  },
  {
    icon: "ph-code-simple-bold",
    label: (locale) => say(copy.email_title, locale),
    note: (locale) => m.web_only_on_change_3b14ea71({}, { locale }),
  },
  {
    icon: "ph-shield-bold",
    label: (locale) => m.web_not_search_rankings_or_traffic_1376e908({}, { locale }),
    note: (locale) => m.web_out_of_scope_609ae4df({}, { locale }),
  },
];

const WhatYouGet = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <div className="mt-5 min-w-0 rounded-[20px] border border-border bg-base-200 px-5 pt-[18px] pb-2 sm:px-[22px]">
    <h2 className="text-[15px] leading-5 font-semibold text-base-content">
      {say(copy.explainer_eyebrow, locale)}
    </h2>
    <ul className="mt-2.5 flex flex-col gap-2.5">
      {benefits.map((benefit) => (
        <li
          key={benefit.icon}
          className="flex items-center gap-2.5 border-t border-border py-[11px]"
        >
          <span
            className={`${benefit.icon} size-[15px] shrink-0 text-primary`}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 text-sm leading-[18px] font-semibold text-base-content">
            {benefit.label(locale)}
          </span>
          <span className="shrink-0 font-mono text-[11px] leading-[14px] font-medium text-muted">
            {benefit.note(locale)}
          </span>
        </li>
      ))}
    </ul>
  </div>
);

const stepNotes = [
  m.web_open_the_private_link_within_30_93d384c3,
  m.web_add_one_dns_txt_record_or_cf560515,
  m.web_pick_the_checks_to_watch_and_886574ae,
] as const;

const EntrySteps = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <section aria-labelledby="setup-steps-heading" className="mt-6 border-t border-border pt-[22px]">
    <h2 id="setup-steps-heading" className="sr-only">
      {say(copy.steps_heading, locale)}
    </h2>
    <ol className="flex flex-col gap-4">
      {copy.steps.map((step, index) => (
        <li key={step({}, { locale })} className="flex min-w-0 items-start gap-3.5">
          <span
            className="flex size-[26px] shrink-0 items-center justify-center rounded-full border border-[var(--field-border)] font-mono text-xs leading-[14px] font-semibold text-muted"
            aria-hidden="true"
          >
            {index + 1}
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-[15px] leading-5 font-bold text-base-content">
              {step({}, { locale })}
            </p>
            <p className="text-[13px] leading-normal text-muted">
              {stepNotes[index]?.({}, { locale })}
            </p>
          </div>
        </li>
      ))}
    </ol>
  </section>
);

const RecoveryCard = ({
  locale,
  closePath,
  heading: Heading = "h2",
  children,
}: {
  readonly locale: Locale;
  readonly closePath: string;
  readonly heading?: "h1" | "h2";
  readonly children: ReactNode;
}): ReactElement => (
  <div
    id="monitoring-recovery-card"
    className="flex min-w-0 flex-col gap-3.5 rounded-[20px] border border-border bg-base-200 p-5 sm:p-6"
  >
    <div className="flex items-start justify-between gap-3">
      <Heading className={sectionTitle}>{say(copy.recovery_heading, locale)}</Heading>
      <a
        href={closePath}
        aria-label={say(copy.close_recovery, locale)}
        className={`-mt-2 -mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:text-base-content ${focusRing}`}
      >
        <span className="ph-x-bold size-[18px]" aria-hidden="true" />
      </a>
    </div>
    <p className="text-[13px] leading-[19px] text-muted">{say(copy.recovery_body, locale)}</p>
    {children}
  </div>
);

const recoveryLinkClass = `relative rounded-sm text-center text-[13px] leading-5 font-medium text-base-content underline decoration-1 underline-offset-[3px] after:absolute after:-inset-x-2 after:-inset-y-3 ${focusRing}`;

const SetupCard = ({
  locale,
  recoveryPath,
  children,
}: {
  readonly locale: Locale;
  readonly recoveryPath: string;
  readonly children: ReactNode;
}): ReactElement => (
  <div
    id="monitoring-setup-card"
    className="flex min-w-0 flex-col rounded-[24px] border border-border bg-[#FBFAF7] px-5 pt-6 pb-6 shadow-[0_40px_70px_-44px_#16181f33,0_2px_6px_#16181f0d] sm:px-[30px] sm:pt-12 sm:pb-7 dark:bg-base-200"
  >
    {children}
    <a
      id="show-monitoring-recovery"
      href={recoveryPath}
      className={`${recoveryLinkClass} mt-2.5 self-center`}
    >
      {say(copy.recovery_link, locale)}
    </a>
    <EntrySteps locale={locale} />
  </div>
);

const linkFormOf = (form: FormState | null): FormState | null =>
  form?.name === "setup" || form?.name === "recovery" ? form : null;

type EntryProps = {
  readonly locale: Locale;
  /** The form of the last post, when it rendered this page. */
  readonly form: FormState | null;
  readonly notice: Notice | null;
  readonly recoveryOpen: boolean;
};

/** The form that the entry shows, its paths and its notice. */
const entryOf = ({ locale, form, notice, recoveryOpen }: EntryProps, newSite: boolean) => {
  const linkForm = linkFormOf(form);
  const actionPath = `/${locale}/monitoring${newSite ? "?new=1" : ""}`;
  return {
    linkForm,
    actionPath,
    recoveryPath: `${actionPath}${newSite ? "&" : "?"}recovery=1`,
    showRecovery: linkForm === null ? recoveryOpen : linkForm.name === "recovery",
    // A notice without a form comes from a redirect. It shows above the page header.
    pageNotice: linkForm === null ? notice : null,
    fields: { locale, actionPath, form: linkForm, notice: linkForm === null ? null : notice },
  };
};

type Entry = ReturnType<typeof entryOf>;

const PageNotice = ({
  notice,
  locale,
}: {
  readonly notice: Notice | null;
  readonly locale: Locale;
}): ReactElement | null =>
  notice === null ? null : (
    <NoticeCard id="monitoring-notice" notice={notice} className="mt-6">
      {noticeText(notice.key, locale)}
    </NoticeCard>
  );

const SentConfirmation = ({
  entry,
  locale,
}: {
  readonly entry: Entry;
  readonly locale: Locale;
}): ReactElement | null =>
  entry.linkForm?.state === "email_sent" ? (
    <EmailConfirmation
      locale={locale}
      actionPath={entry.actionPath}
      form={entry.linkForm}
      notice={entry.fields.notice}
    />
  ) : null;

/** A workspace session adds a website. */
export const NewSite = (props: EntryProps): ReactElement => {
  const { locale } = props;
  const entry = entryOf(props, true);
  return (
    <section
      id="monitoring-new-site"
      className="mx-auto w-full max-w-[560px] px-5 pt-8 pb-16 font-body text-base-content sm:pt-12"
    >
      <PageNotice notice={entry.pageNotice} locale={locale} />
      {entry.showRecovery ? (
        <RecoveryCard locale={locale} closePath={entry.actionPath} heading="h1">
          <RecoveryForm {...entry.fields} />
        </RecoveryCard>
      ) : (
        <div
          id="monitoring-setup-card"
          className="flex min-w-0 flex-col gap-4 rounded-[20px] border border-border bg-base-200 p-5 sm:p-6"
        >
          <h1 className={sectionTitle}>{text("workspace_add_site", locale)}</h1>
          <SetupForm {...entry.fields} />
          <a
            id="show-monitoring-recovery"
            href={entry.recoveryPath}
            className={`${recoveryLinkClass} self-center`}
          >
            {say(copy.recovery_link, locale)}
          </a>
        </div>
      )}
      <SentConfirmation entry={entry} locale={locale} />
    </section>
  );
};

/** The acquisition section. */
export const Acquisition = (props: EntryProps): ReactElement => {
  const { locale } = props;
  const entry = entryOf(props, false);
  return (
    <section
      id="monitoring-acquisition"
      className="content-product min-w-0 px-5 pb-12 font-body text-base-content sm:px-6 sm:pb-16"
    >
      <PageNotice notice={entry.pageNotice} locale={locale} />
      <div className="grid min-w-0 grid-cols-1 items-start gap-10 pt-8 sm:pt-16 min-[960px]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[960px]:gap-12 lg:pt-[86px]">
        <div className="min-w-0">
          <h1
            id="monitoring-heading"
            className="font-display text-[40px] leading-[0.98] font-extrabold tracking-[-0.04em] text-balance sm:text-[56px] lg:text-[68px] lg:leading-[0.94]"
          >
            {say(copy.heading, locale)}
          </h1>
          <p className="mt-[18px] max-w-[600px] text-base leading-[1.6] text-muted sm:text-[17px]">
            {say(copy.body, locale)}
          </p>
          <div className="mt-8 min-w-0">
            {entry.showRecovery ? (
              <RecoveryCard locale={locale} closePath={entry.actionPath}>
                <RecoveryForm {...entry.fields} />
              </RecoveryCard>
            ) : (
              <SetupCard locale={locale} recoveryPath={entry.recoveryPath}>
                <SetupForm {...entry.fields} />
              </SetupCard>
            )}
            <SentConfirmation entry={entry} locale={locale} />
          </div>
        </div>
        <aside className="min-w-0 min-[960px]:sticky min-[960px]:top-24 min-[960px]:pt-[18px]">
          <ExampleEmail locale={locale} />
          <WhatYouGet locale={locale} />
        </aside>
      </div>
    </section>
  );
};
