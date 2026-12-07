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
import type { ActionAnswer } from "@isagentready/monitoring-page/model";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { Icon } from "@isagentready/ui/core/icon";
import { FormInput } from "@isagentready/ui/forms/form-input";
import { UrlInput } from "@isagentready/ui/forms/url-input";
import { type ReactElement, useEffect, useRef } from "react";
import { monitoringCopy, text } from "./copy.ts";
import type { Locale } from "./paths.ts";

type FormState = NonNullable<ActionAnswer["form"]>;

const copyOf = (locale: Locale) => {
  const copy = monitoringCopy.acquisition_copy;
  const t = (message: (inputs: Record<string, never>, options: { locale: Locale }) => string) =>
    message({}, { locale });
  return {
    eyebrow: t(copy.eyebrow),
    heading: t(copy.heading),
    body: t(copy.body),
    boundedPromise: t(copy.bounded_promise),
    urlLabel: t(copy.url_label),
    emailLabel: t(copy.email_label),
    trustLine: t(copy.trust_line),
    privacyLine: t(copy.privacy_line),
    button: t(copy.button),
    recoveryLink: t(copy.recovery_link),
    recoveryHeading: t(copy.recovery_heading),
    recoveryBody: t(copy.recovery_body),
    recoveryEmailLabel: t(copy.recovery_email_label),
    recoveryButton: t(copy.recovery_button),
    closeRecovery: t(copy.close_recovery),
    inboxHeading: t(copy.inbox_heading),
    inboxPrefix: t(copy.inbox_prefix),
    inboxSupport: t(copy.inbox_support),
    resend: t(copy.resend),
    stepsHeading: t(copy.steps_heading),
    effort: t(copy.effort),
    steps: copy.steps.map((step) => t(step)),
    helpExpectation: t(copy.help_expectation),
    explainerEyebrow: t(copy.explainer_eyebrow),
    explainerHeading: t(copy.explainer_heading),
    watchTitle: t(copy.watch_title),
    watchBody: t(copy.watch_body),
    scheduleTitle: t(copy.schedule_title),
    scheduleBody: t(copy.schedule_body),
    emailTitle: t(copy.email_title),
    emailBody: t(copy.email_body),
    exampleLabel: t(copy.example_label),
    exampleSite: t(copy.example_site),
    exampleAction: t(copy.example_action),
    exampleStatus: t(copy.example_status),
    exampleDetail: t(copy.example_detail),
    exampleChecksLabel: t(copy.example_checks_label),
    exampleCheckOne: t(copy.example_check_one),
    exampleCheckTwo: t(copy.example_check_two),
    exampleAttention: t(copy.example_attention),
    exampleDeliveryLabel: t(copy.example_delivery_label),
    exampleDelivery: t(copy.example_delivery),
    exampleNextLabel: t(copy.example_next_label),
    exampleNext: t(copy.example_next),
    exampleNote: t(copy.example_note),
  };
};

type Copy = ReturnType<typeof copyOf>;

const StatusMessage = ({ message }: { readonly message: string | null }): ReactElement | null =>
  message === null ? null : (
    <p
      id="monitoring-setup-status"
      role="alert"
      className="rounded-xl border border-warning/45 bg-warning/10 px-4 py-3 text-sm"
    >
      {message}
    </p>
  );

const fieldError = (form: FormState | null, field: string, locale: Locale): string | undefined => {
  const key = form?.errors[field];
  return key === undefined ? undefined : text(key, locale);
};

const SetupTrustLines = ({
  locale,
  copy,
}: {
  readonly locale: Locale;
  readonly copy: Copy;
}): ReactElement => (
  <div className="space-y-1.5 text-xs leading-relaxed text-base-content/70 sm:text-sm">
    <p className="flex gap-2">
      <Icon name="ph-lock-key" className="mt-0.5 size-4 shrink-0 text-primary" />
      <span>{copy.trustLine}</span>
    </p>
    <p className="flex gap-2">
      <Icon name="ph-shield-check" className="mt-0.5 size-4 shrink-0 text-primary" />
      <span>
        {copy.privacyLine}{" "}
        <a href={`/${locale}/privacy`} className="link link-hover font-medium text-base-content">
          {m.default_privacy_c4af02ed({}, { locale })}
        </a>
      </span>
    </p>
  </div>
);

const linkFormFields = (kind: "setup" | "recovery", copy: Copy) =>
  kind === "setup"
    ? {
        action: "request_setup",
        emailLabel: copy.emailLabel,
        buttonId: "monitoring-primary-action",
        buttonSize: "md" as const,
        buttonClass: "sm:h-14",
        buttonLabel: copy.button,
      }
    : {
        action: "request_recovery",
        emailLabel: copy.recoveryEmailLabel,
        buttonId: "monitoring-recovery-action",
        buttonSize: "lg" as const,
        buttonClass: undefined,
        buttonLabel: copy.recoveryButton,
      };

const LinkForm = ({
  kind,
  locale,
  actionPath,
  copy,
  form,
  message,
}: {
  readonly kind: "setup" | "recovery";
  readonly locale: Locale;
  readonly actionPath: string;
  readonly copy: Copy;
  readonly form: FormState | null;
  readonly message: string | null;
}): ReactElement => {
  const fields = linkFormFields(kind, copy);
  return (
    <form
      id={`monitoring-${kind}-form`}
      method="post"
      action={actionPath}
      className="space-y-3 sm:space-y-4"
      noValidate
    >
      <input type="hidden" name="_action" value={fields.action} />
      <UrlInput
        id={`${kind}-url`}
        name="url"
        label={copy.urlLabel}
        value={form?.values["url"] ?? ""}
        error={fieldError(form, "url", locale)}
        required
        autoComplete="url"
        placeholder="https://example.com"
      />
      <FormInput
        id={`${kind}-email`}
        name="email"
        type="email"
        label={fields.emailLabel}
        value={form?.values["email"] ?? ""}
        error={fieldError(form, "email", locale)}
        shape="pill"
        required
        autoComplete="email"
        inputMode="email"
      />
      {kind === "setup" && <SetupTrustLines locale={locale} copy={copy} />}
      <StatusMessage message={message} />
      <Button
        id={fields.buttonId}
        type="submit"
        variant="primary"
        size={fields.buttonSize}
        fullWidth
        className={fields.buttonClass}
      >
        {fields.buttonLabel}
      </Button>
    </form>
  );
};

const EmailConfirmation = ({
  actionPath,
  copy,
  form,
  message,
}: {
  readonly actionPath: string;
  readonly copy: Copy;
  readonly form: FormState;
  readonly message: string | null;
}): ReactElement => {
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
      className="mt-6 rounded-[1.75rem] border border-primary/20 bg-primary/5 p-6 sm:p-7"
    >
      <div
        className="flex size-11 items-center justify-center rounded-full bg-primary text-primary-content"
        aria-hidden="true"
      >
        <Icon name="ph-envelope-simple" className="size-5" />
      </div>
      <h2 className="text-editorial-heading mt-5 text-3xl">{copy.inboxHeading}</h2>
      <p className="mt-3 max-w-xl leading-relaxed text-base-content/70">
        {copy.inboxPrefix}{" "}
        <strong className="font-semibold text-base-content">{form.maskedEmail}</strong>.
      </p>
      <p className="mt-3 text-sm leading-relaxed text-base-content/70">{copy.inboxSupport}</p>
      {message !== null && (
        <p
          id="monitoring-resend-status"
          role="status"
          className="mt-3 text-sm text-base-content/70"
        >
          {message}
        </p>
      )}
      <form method="post" action={actionPath} className="mt-5">
        <input
          type="hidden"
          name="_action"
          value={form.name === "recovery" ? "request_recovery" : "request_setup"}
        />
        <input type="hidden" name="url" value={form.values["url"] ?? ""} />
        <input type="hidden" name="email" value={form.values["email"] ?? ""} />
        <Button
          id="resend-monitoring-access"
          type="submit"
          variant="link"
          size="sm"
          className="min-h-11 px-0"
        >
          {copy.resend}
        </Button>
      </form>
    </section>
  );
};

/** The workspace sign-in of an owner with an account. Port of `workspace_sign_in/1`. */
export const WorkspaceSignInForm = ({
  locale,
  form,
  message,
}: {
  readonly locale: Locale;
  readonly form: FormState | null;
  readonly message: string | null;
}): ReactElement => {
  const error = fieldError(form, "email", locale);
  return (
    <section
      id="workspace-sign-in"
      aria-labelledby="workspace-sign-in-heading"
      className="content-product border-t border-base-content/10 px-4 py-12 sm:px-6 sm:py-16"
    >
      <Card
        surface="default"
        size="lg"
        className="grid min-w-0 gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-end"
      >
        <div className="min-w-0">
          <DisplayHeading editorial id="workspace-sign-in-heading" level="h2" size="md">
            {text("workspace_sign_in_heading", locale)}
          </DisplayHeading>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-base-content/65 sm:text-base">
            {text("workspace_sign_in_body", locale)}
          </p>
        </div>
        <form
          id="workspace-sign-in-form"
          method="post"
          action={`/${locale}/monitoring`}
          className="min-w-0"
          noValidate
        >
          <input type="hidden" name="_action" value="request_workspace" />
          <label
            htmlFor="workspace-email"
            className="mb-1.5 block text-xs font-bold uppercase tracking-[0.06em] text-base-content/70"
          >
            {text("workspace_email_label", locale)}
          </label>
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start">
            <div className="min-w-0 flex-1">
              <FormInput
                id="workspace-email"
                name="email"
                type="email"
                value={form?.values["email"] ?? ""}
                error={error}
                autoComplete="email"
                inputMode="email"
              />
            </div>
            <Button type="submit" variant="outline" className="min-h-11 shrink-0">
              {text("workspace_open_action", locale)}
            </Button>
          </div>
          {message !== null && (
            <p
              id="workspace-sign-in-status"
              role="status"
              className="mt-3 text-sm leading-relaxed text-base-content/70"
            >
              {message}
            </p>
          )}
        </form>
      </Card>
    </section>
  );
};

const ExampleUpdate = ({ copy }: { readonly copy: Copy }): ReactElement => (
  <aside
    id="monitoring-example"
    aria-labelledby="monitoring-example-heading"
    className="min-w-0 min-[960px]:sticky min-[960px]:top-28"
  >
    <Card surface="inverse" size="lg">
      <p
        id="monitoring-example-heading"
        className="text-xs font-semibold uppercase tracking-[0.16em] text-base-content/60"
      >
        {copy.exampleLabel}
      </p>
      <div className="mt-4 flex items-center justify-between gap-4 border-b border-base-content/10 pb-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-base-content/50">
            {copy.exampleSite}
          </p>
          <p className="mt-1 font-display text-xl">example.com</p>
        </div>
        <span className="rounded-full bg-warning/15 px-3 py-1.5 text-xs font-bold text-warning">
          {copy.exampleAction}
        </span>
      </div>
      <div className="py-6">
        <div className="flex items-center gap-3">
          <span
            className="flex size-10 items-center justify-center rounded-full bg-warning/15 text-warning"
            aria-hidden="true"
          >
            <Icon name="ph-warning" className="size-5" />
          </span>
          <p className="text-xl font-bold leading-tight">{copy.exampleStatus}</p>
        </div>
        <p className="mt-4 text-sm leading-relaxed text-base-content/65">{copy.exampleDetail}</p>
      </div>
      <div className="space-y-2.5" role="group" aria-label={copy.exampleChecksLabel}>
        {[copy.exampleCheckOne, copy.exampleCheckTwo].map((check) => (
          <div
            key={check}
            className="flex items-center justify-between gap-3 rounded-xl bg-base-content/[0.06] px-4 py-3"
          >
            <span className="text-sm text-base-content/75">{check}</span>
            <span className="text-xs font-bold text-warning">{copy.exampleAttention}</span>
          </div>
        ))}
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-base-content/10 pt-5">
        <div>
          <dt className="flex items-center gap-1.5 text-xs text-base-content/60">
            <Icon name="ph-envelope-simple" className="size-4" />
            {copy.exampleDeliveryLabel}
          </dt>
          <dd className="mt-1 text-sm font-semibold">{copy.exampleDelivery}</dd>
        </div>
        <div>
          <dt className="flex items-center gap-1.5 text-xs text-base-content/60">
            <Icon name="ph-calendar-blank" className="size-4" />
            {copy.exampleNextLabel}
          </dt>
          <dd className="mt-1 text-sm font-semibold">{copy.exampleNext}</dd>
        </div>
      </dl>
    </Card>
    <p className="mt-3 text-xs leading-relaxed text-base-content/70">{copy.exampleNote}</p>
  </aside>
);

/** The acquisition section. */
export const Acquisition = ({
  locale,
  form,
  message,
  recoveryOpen,
  newSite = false,
}: {
  readonly locale: Locale;
  /** The form of the last post, when it rendered this page. */
  readonly form: FormState | null;
  readonly message: string | null;
  readonly recoveryOpen: boolean;
  /** True when opened from a workspace via `?new=1`, so posts and toggles keep `new=1`. */
  readonly newSite?: boolean;
}): ReactElement => {
  const copy = copyOf(locale);
  const actionPath = newSite ? `/${locale}/monitoring?new=1` : `/${locale}/monitoring`;
  const recoveryPath = newSite
    ? `/${locale}/monitoring?new=1&recovery=1`
    : `/${locale}/monitoring?recovery=1`;
  const linkForm = form?.name === "setup" || form?.name === "recovery" ? form : null;
  const showRecovery = linkForm === null ? recoveryOpen : linkForm.name === "recovery";
  return (
    <section
      id="monitoring-acquisition"
      className="content-product px-4 pb-20 pt-4 sm:px-6 sm:pt-12 lg:pt-16"
    >
      <header className="max-w-5xl">
        <p className="text-label text-primary">{copy.eyebrow}</p>
        <h1
          id="monitoring-heading"
          className="text-editorial-heading mt-3 text-[2rem] leading-[1.03] sm:text-5xl lg:text-[3.6rem]"
        >
          {copy.heading}
        </h1>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-base-content/70 sm:mt-4 sm:text-lg">
          {copy.body}
        </p>
        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-base-content/70 sm:mt-3 sm:text-sm">
          {copy.boundedPromise}
        </p>
      </header>
      <div className="mt-5 grid items-start gap-10 sm:mt-8 min-[960px]:grid-cols-[minmax(0,7fr)_minmax(20rem,5fr)] min-[960px]:gap-8">
        <section aria-labelledby="monitoring-heading" className="min-w-0">
          {linkForm?.state === "email_sent" ? (
            <EmailConfirmation
              actionPath={actionPath}
              copy={copy}
              form={linkForm}
              message={message}
            />
          ) : showRecovery ? (
            <Card surface="elevated" size="lg">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-editorial-heading text-2xl">{copy.recoveryHeading}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-base-content/70">
                    {copy.recoveryBody}
                  </p>
                </div>
                <a
                  href={actionPath}
                  aria-label={copy.closeRecovery}
                  className="btn btn-ghost btn-circle min-h-11 text-base-content/70 hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                >
                  <Icon name="ph-x" className="size-5" />
                </a>
              </div>
              <div className="mt-5">
                <LinkForm
                  kind="recovery"
                  locale={locale}
                  actionPath={actionPath}
                  copy={copy}
                  form={linkForm}
                  message={message}
                />
              </div>
            </Card>
          ) : (
            <Card id="monitoring-setup-card" surface="elevated" size="lg">
              <LinkForm
                kind="setup"
                locale={locale}
                actionPath={actionPath}
                copy={copy}
                form={linkForm}
                message={message}
              />
              <a
                id="show-monitoring-recovery"
                href={recoveryPath}
                className="btn btn-link btn-sm mx-auto mt-4 flex min-h-11 font-normal text-base-content/70 hover:text-base-content"
              >
                {copy.recoveryLink}
              </a>
            </Card>
          )}
          <section aria-labelledby="setup-steps-heading" className="mt-7">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <h2 id="setup-steps-heading" className="text-label text-base-content/70">
                {copy.stepsHeading}
              </h2>
              <p className="text-xs text-base-content/70">{copy.effort}</p>
            </div>
            <ol className="mt-3 grid gap-3 sm:grid-cols-3">
              {copy.steps.map((step, index) => (
                <Card key={step} tag="li" surface="default" size="sm" className="flex gap-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-base-content text-xs font-bold text-base-100">
                    {index + 1}
                  </span>
                  <span className="pt-1 text-sm font-semibold leading-tight">{step}</span>
                </Card>
              ))}
            </ol>
            <p className="mt-3 text-sm leading-relaxed text-base-content/70">
              {copy.helpExpectation}
            </p>
          </section>
        </section>
        <ExampleUpdate copy={copy} />
      </div>
      <section
        aria-labelledby="monitoring-explainer"
        className="mt-14 border-t border-base-content/10 pt-10 sm:mt-16"
      >
        <div className="max-w-2xl">
          <p className="text-label text-primary">{copy.explainerEyebrow}</p>
          <h2 id="monitoring-explainer" className="text-editorial-heading mt-2 text-3xl">
            {copy.explainerHeading}
          </h2>
        </div>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {(
            [
              ["ph-check-circle", copy.watchTitle, copy.watchBody],
              ["ph-calendar-check", copy.scheduleTitle, copy.scheduleBody],
              ["ph-bell-ringing", copy.emailTitle, copy.emailBody],
            ] as const
          ).map(([icon, title, body]) => (
            <Card key={title} tag="article" surface="default">
              <Icon name={icon} className="size-6 text-primary" />
              <h3 className="mt-4 font-bold">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-base-content/65">{body}</p>
            </Card>
          ))}
        </div>
      </section>
    </section>
  );
};
