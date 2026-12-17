/**
 * The ownership proof of a pending setup. Port of
 * `MonitoringComponents.Setup.site_verification_setup/1` and the proof parts
 * of `Shared` (method choice, DNS and file instructions, copy values, hand-off
 * note, check form).
 *
 * Each choice is a form post. The check posts to
 * `/:locale/monitoring/ownership/check`; with JavaScript, the page shows a
 * running check in a live region while the post runs.
 */
import { m } from "@isagentready/i18n";
import type { ProofInstructions } from "@isagentready/monitoring-page/model";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { CopyButton } from "@isagentready/ui/atoms/copy-button";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import { Icon } from "@isagentready/ui/core/icon";
import { expiry } from "@isagentready/ui/monitoring-format";
import { type ReactElement, useState } from "react";
import { displayValue } from "./display.ts";
import { monitoringCopy, noticeText, say, text } from "./copy.ts";
import type { Locale } from "./paths.ts";

const PROOF_PATH = "/.well-known/isagentready-verification.txt";

type Copy = typeof monitoringCopy.verification_copy;

const stepStyle = {
  done: { bar: "bg-success", badge: "bg-success/15 text-success-strong" },
  current: { bar: "bg-primary", badge: "bg-primary text-primary-content" },
  next: { bar: "bg-base-content/10", badge: "bg-base-200 text-base-content/70" },
};

const stepStatus = (index: number, current: number): "done" | "current" | "next" =>
  index < current ? "done" : index === current ? "current" : "next";

const stepAnnouncement = (
  status: "done" | "current" | "next",
  announceState: boolean,
  locale: Locale,
): string | null => {
  if (!announceState || status === "next") {
    return null;
  }
  const copy = monitoringCopy.verification_copy;
  return `${say(status === "done" ? copy.completed_state : copy.current_state, locale)}: `;
};

const SetupStepItem = ({
  step,
  index,
  current,
  announceState,
  locale,
}: {
  readonly step: string;
  readonly index: number;
  readonly current: number;
  readonly announceState: boolean;
  readonly locale: Locale;
}): ReactElement => {
  const status = stepStatus(index, current);
  const style = stepStyle[status];
  const prefix = stepAnnouncement(status, announceState, locale);
  return (
    <li aria-current={status === "current" ? "step" : undefined} className="min-w-0">
      <div aria-hidden="true" className={`h-1.5 rounded-full ${style.bar}`} />
      <div className="mt-2 flex items-start gap-2">
        <span
          aria-hidden="true"
          className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${style.badge}`}
        >
          {status === "done" ? <Icon name="ph-check" className="size-3.5" /> : index}
        </span>
        <span
          className={`pt-0.5 text-xs font-semibold leading-tight ${status === "current" ? "text-base-content" : "text-base-content/70"}`}
        >
          {prefix !== null && <span className="sr-only">{prefix}</span>}
          {step}
        </span>
      </div>
    </li>
  );
};

/** The progress of the five setup steps. Port of `verification_progress/1` and `setup_progress/1`. */
export const SetupSteps = ({
  id,
  locale,
  steps,
  current,
  label,
  mobileStep,
  announceState = false,
}: {
  readonly id: string;
  readonly locale: Locale;
  readonly steps: ReadonlyArray<string>;
  readonly current: number;
  readonly label: string;
  readonly mobileStep: string;
  readonly announceState?: boolean;
}): ReactElement => (
  <nav id={id} aria-label={label}>
    <div className="flex items-center gap-3 sm:hidden">
      <span
        aria-hidden="true"
        className="grid size-9 place-items-center rounded-full bg-primary font-bold text-primary-content"
      >
        {current}
      </span>
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-base-content/70">
          {mobileStep}
        </p>
        <p className="font-semibold">{steps[current - 1]}</p>
      </div>
    </div>
    <ol className="sr-only grid-cols-5 gap-2 sm:not-sr-only sm:grid">
      {steps.map((step, offset) => (
        <SetupStepItem
          key={step}
          step={step}
          index={offset + 1}
          current={current}
          announceState={announceState}
          locale={locale}
        />
      ))}
    </ol>
  </nav>
);

/** A choice of a proof method: a submit button of a form. Port of `method_choice/1`. */
const MethodChoice = ({
  action,
  method,
  selected,
  icon,
  title,
  detail,
  siteId,
  locale,
}: {
  readonly action: "select_proof_method" | "select_reverification_method";
  readonly method: "dns" | "file";
  readonly selected: boolean;
  readonly icon: string;
  readonly title: string;
  readonly detail: string;
  readonly siteId: string | null;
  readonly locale: Locale;
}): ReactElement => (
  <form
    method="post"
    action={siteId === null ? `/${locale}/monitoring` : `/${locale}/monitoring/${siteId}`}
  >
    <input type="hidden" name="_action" value={action} />
    <button
      type="submit"
      name="method"
      value={method}
      aria-pressed={selected}
      className={`min-h-32 w-full rounded-2xl border p-4 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${selected ? "border-primary bg-primary/8 ring-1 ring-primary/30" : "border-base-content/10 bg-base-200/45 hover:border-primary/35 hover:bg-primary/5"}`}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="grid size-10 place-items-center rounded-xl bg-base-100 text-primary shadow-sm">
          <Icon name={icon} className="size-5" />
        </span>
        {selected && <Icon name="ph-check-circle-fill" className="size-5 text-primary" />}
      </span>
      <span className="mt-3 block font-bold leading-snug">{title}</span>
      <span className="mt-1 block text-sm leading-relaxed text-base-content/70">{detail}</span>
    </button>
  </form>
);

/** The two proof methods. */
export const MethodChoices = ({
  locale,
  instructions,
  action,
  siteId,
}: {
  readonly locale: Locale;
  readonly instructions: ProofInstructions | null;
  readonly action: "select_proof_method" | "select_reverification_method";
  readonly siteId: string | null;
}): ReactElement => {
  const copy = monitoringCopy.verification_copy;
  return (
    <div className="mt-5 grid gap-3 sm:grid-cols-2">
      <MethodChoice
        action={action}
        method="dns"
        selected={instructions?.method === "dns"}
        icon="ph-globe-hemisphere-west"
        title={say(copy.domain_choice, locale)}
        detail={say(copy.domain_examples, locale)}
        siteId={siteId}
        locale={locale}
      />
      <MethodChoice
        action={action}
        method="file"
        selected={instructions?.method === "file"}
        icon="ph-code"
        title={say(copy.website_choice, locale)}
        detail={say(copy.website_examples, locale)}
        siteId={siteId}
        locale={locale}
      />
    </div>
  );
};

/** One value with a copy button and accessible copy feedback. Port of `copy_value/1`. */
const CopyValue = ({
  id,
  label,
  actionLabel,
  successText,
  failureText,
  value,
}: {
  readonly id: string;
  readonly label: string;
  readonly actionLabel: string;
  readonly successText: string;
  readonly failureText: string;
  readonly value: string;
}): ReactElement => (
  <div
    id={id}
    data-copy-feedback=""
    className="rounded-2xl border border-base-300/60 bg-base-200/60 px-4 py-3"
  >
    <dt className="text-xs font-semibold uppercase tracking-[0.1em] text-base-content/70">
      {label}
    </dt>
    <dd className="mt-1 flex min-w-0 items-center gap-3">
      <code className="min-w-0 flex-1 break-all bg-transparent p-0 text-sm font-semibold text-base-content">
        {value}
      </code>
      <CopyButton
        text={value}
        label={actionLabel}
        size="sm"
        variant="default"
        data-copy-success={successText}
        data-copy-failure={failureText}
      />
    </dd>
    <p data-copy-status="" role="status" aria-live="polite" className="sr-only" />
    <p
      data-copy-error=""
      role="alert"
      className="mt-1 hidden text-xs font-medium text-error-strong"
    />
  </div>
);

/** The note for a provider or a developer. Port of `verification_handoff/3`. */
const handoffNote = (
  instructions: ProofInstructions,
  domain: string,
  locale: Locale,
  copy: Copy,
): { readonly text: string; readonly summary: ReadonlyArray<string> } => {
  const dns = instructions.method === "dns";
  const purpose = say(copy.handoff_purpose, locale);
  const domainLine = say(copy.handoff_domain, locale, { domain });
  const location = say(copy.handoff_location, locale, {
    handoff_location: (dns ? instructions.recordName : instructions.proofUrl) ?? "",
  });
  const impact = say(copy.handoff_non_impact, locale);
  const reportBack = say(
    dns
      ? m.monitoring_tell_me_when_the_record_is_2fd99a8b
      : m.monitoring_tell_me_when_the_file_is_e671e683,
    locale,
  );
  const expires =
    instructions.expiresAt === null
      ? ""
      : new Date(instructions.expiresAt).toISOString().replace(".000Z", "Z");
  const lines = [
    purpose,
    domainLine,
    `${say(copy.handoff_method_label, locale)}: ${say(dns ? copy.handoff_dns_method : copy.handoff_file_method, locale)}`,
    location,
    `${say(copy.handoff_value_label, locale)}: ${instructions.challenge}`,
    `${say(copy.handoff_expiry_label, locale)}: ${expires}`,
    impact,
    reportBack,
    m.web_website_domain_07635d31({ domain }, { locale }),
  ];
  return { text: lines.join("\n"), summary: [purpose, domainLine, location, impact, reportBack] };
};

/** The check of a proof, with the live region of a running check. */
const CheckForm = ({
  label,
  locale,
  action,
  siteId,
}: {
  readonly label: string;
  readonly locale: Locale;
  readonly action: "check_proof" | "reverify_ownership";
  readonly siteId: string | null;
}): ReactElement => {
  const [checking, setChecking] = useState(false);
  return (
    <form
      action={
        action === "check_proof"
          ? `/${locale}/monitoring/ownership/check`
          : `/${locale}/monitoring/${siteId ?? ""}`
      }
      method="post"
      className="mt-5"
      onSubmit={() => setChecking(true)}
    >
      {action === "reverify_ownership" && (
        <input type="hidden" name="_action" value="reverify_ownership" />
      )}
      <Button
        type="submit"
        variant="primary"
        size="lg"
        fullWidth
        loading={checking}
        aria-describedby="verification-check-status"
      >
        {label}
      </Button>
      <p
        id="verification-check-status"
        role="status"
        aria-live="polite"
        className="mt-3 text-sm text-base-content/70"
      >
        {checking ? text("verification_checking", locale) : ""}
      </p>
    </form>
  );
};

const ProofHandoff = ({
  instructions,
  domain,
  locale,
}: {
  readonly instructions: ProofInstructions;
  readonly domain: string;
  readonly locale: Locale;
}): ReactElement => {
  const copy = monitoringCopy.verification_copy;
  const dns = instructions.method === "dns";
  const handoff = handoffNote(instructions, displayValue(domain), locale, copy);
  return (
    <Card
      id={dns ? "domain-provider-handoff" : "developer-handoff"}
      surface="default"
      size="sm"
      className="mt-5"
      data-copy-feedback=""
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="font-bold">
            {say(dns ? copy.provider_handoff : copy.developer_handoff, locale)}
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-base-content/70">
            {say(copy.handoff_body, locale)}
          </p>
        </div>
        <CopyButton
          text={handoff.text}
          label={say(dns ? copy.copy_provider_handoff : copy.copy_developer_handoff, locale)}
          size="sm"
          variant="default"
          data-copy-success={say(copy.instructions_copied, locale)}
          data-copy-failure={say(copy.copy_failed, locale)}
        />
      </div>
      <p data-copy-status="" role="status" aria-live="polite" className="sr-only" />
      <p
        data-copy-error=""
        role="alert"
        className="mt-2 hidden text-xs font-medium text-error-strong"
      />
      <div className="mt-3 space-y-1 text-xs leading-relaxed text-base-content/70 wrap-anywhere">
        {handoff.summary.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    </Card>
  );
};

/** The instructions of the selected method. Port of `dns_instructions/1` and `file_instructions/1`. */
export const ProofSteps = ({
  locale,
  domain,
  instructions,
  checkAction,
  siteId,
  headingLevel = "h2",
}: {
  readonly locale: Locale;
  readonly domain: string;
  readonly instructions: ProofInstructions;
  readonly checkAction: "check_proof" | "reverify_ownership";
  readonly siteId: string | null;
  readonly headingLevel?: "h2" | "h4";
}): ReactElement => {
  const copy = monitoringCopy.verification_copy;
  const dns = instructions.method === "dns";
  const Heading = headingLevel;
  const expires =
    instructions.expiresAt === null ? "" : expiry(new Date(instructions.expiresAt), locale);
  return (
    <Card
      tag="section"
      id={dns ? "dns-verification-instructions" : "file-verification-instructions"}
      aria-labelledby={dns ? "dns-instructions-heading" : "file-instructions-heading"}
      surface="elevated"
      size="lg"
      className="mt-5"
    >
      <p className="text-label text-primary">
        {say(dns ? copy.domain_method : copy.website_method, locale)}
      </p>
      <Heading
        id={dns ? "dns-instructions-heading" : "file-instructions-heading"}
        className="text-editorial-heading mt-2 text-2xl"
      >
        {say(dns ? copy.domain_heading : copy.website_heading, locale)}
      </Heading>
      <p className="mt-2 text-sm leading-relaxed text-base-content/65">
        {say(dns ? copy.domain_body : copy.website_body, locale)}
      </p>
      <dl className="mt-5 space-y-3">
        {dns ? (
          <>
            <CopyValue
              id="verification-record-type"
              label={say(copy.record_type, locale)}
              actionLabel={say(copy.copy_record_type, locale)}
              successText={say(copy.type_copied, locale)}
              failureText={say(copy.copy_failed, locale)}
              value="TXT"
            />
            <CopyValue
              id="verification-record-host"
              label={say(copy.record_host, locale)}
              actionLabel={say(copy.copy_record_host, locale)}
              successText={say(copy.host_copied, locale)}
              failureText={say(copy.copy_failed, locale)}
              value={instructions.recordName ?? ""}
            />
            <CopyValue
              id="verification-record-value"
              label={say(copy.record_value, locale)}
              actionLabel={say(copy.copy_verification_value, locale)}
              successText={say(copy.value_copied, locale)}
              failureText={say(copy.copy_failed, locale)}
              value={instructions.challenge}
            />
          </>
        ) : (
          <>
            <CopyValue
              id="verification-file-path"
              label={say(copy.file_path, locale)}
              actionLabel={say(copy.copy_file_path, locale)}
              successText={say(copy.path_copied, locale)}
              failureText={say(copy.copy_failed, locale)}
              value={PROOF_PATH}
            />
            <CopyValue
              id="verification-file-content"
              label={say(copy.file_content, locale)}
              actionLabel={say(copy.copy_verification_value, locale)}
              successText={say(copy.value_copied, locale)}
              failureText={say(copy.copy_failed, locale)}
              value={instructions.challenge}
            />
            <CopyValue
              id="verification-file-url"
              label={say(copy.public_url, locale)}
              actionLabel={say(copy.copy_public_url, locale)}
              successText={say(copy.url_copied, locale)}
              failureText={say(copy.copy_failed, locale)}
              value={instructions.proofUrl ?? ""}
            />
          </>
        )}
      </dl>
      {dns && (
        <p className="mt-4 flex gap-2 text-sm text-base-content/70">
          <Icon name="ph-clock" className="mt-0.5 size-4 shrink-0" />
          <span>{say(copy.domain_timing, locale)}</span>
        </p>
      )}
      <p className="mt-2 text-xs text-base-content/70">
        {say(copy.expires_label, locale)}: {expires}
      </p>
      <ProofHandoff instructions={instructions} domain={domain} locale={locale} />
      <CheckForm
        label={say(dns ? copy.check_domain : copy.check_file, locale)}
        locale={locale}
        action={checkAction}
        siteId={siteId}
      />
    </Card>
  );
};

/** The setup page. */
export const SetupPage = ({
  locale,
  domain,
  instructions,
  notice,
}: {
  readonly locale: Locale;
  readonly domain: string;
  readonly instructions: ProofInstructions | null;
  readonly notice: { readonly kind: "status" | "alert"; readonly key: string } | null;
}): ReactElement => {
  const copy = monitoringCopy.verification_copy;
  const shownDomain = displayValue(domain);
  const steps = copy.steps.map((step) => say(step, locale));
  return (
    <section
      id="site-verification"
      aria-label={text("complete_monitoring_setup", locale)}
      className="content-product px-4 pb-24 pt-8 sm:px-6 sm:pt-12"
    >
      <SetupSteps
        id="site-verification-progress"
        locale={locale}
        steps={steps}
        current={2}
        label={say(copy.progress_label, locale)}
        mobileStep={say(copy.mobile_step, locale)}
        announceState
      />
      <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-12">
        <header className="min-w-0 lg:sticky lg:top-28">
          <p className="text-label text-primary">{say(copy.eyebrow, locale)}</p>
          <DisplayHeading
            editorial
            id="site-verification-heading"
            tabIndex={-1}
            level="h1"
            size="lg"
            className="mt-3"
          >
            {say(copy.heading, locale)}
            <span className="mt-2 block break-words font-sans text-xl font-bold leading-tight tracking-tight text-primary [overflow-wrap:anywhere] sm:text-[1.65rem]">
              {shownDomain}
            </span>
          </DisplayHeading>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-base-content/65 sm:text-lg">
            {say(copy.body, locale)}
          </p>
          <div className="mt-6 rounded-2xl border border-primary/15 bg-primary/5 p-4">
            <div className="flex gap-3">
              <Icon name="ph-shield-check" className="mt-0.5 size-5 shrink-0 text-primary" />
              <div>
                <p className="font-semibold">{say(copy.confirmation_title, locale)}</p>
                <p className="mt-1 text-sm leading-relaxed text-base-content/65">
                  {say(copy.confirmation_body, locale)}
                </p>
              </div>
            </div>
          </div>
          <form
            method="post"
            action={`/${locale}/monitoring`}
            className="mt-5"
            onSubmit={(event) => {
              if (!window.confirm(say(copy.cancel_confirm, locale))) {
                event.preventDefault();
              }
            }}
          >
            <input type="hidden" name="_action" value="cancel_setup" />
            <Button
              id="cancel-monitoring-setup"
              type="submit"
              variant="link"
              size="sm"
              className="min-h-11 px-0 text-base-content/70 hover:text-base-content"
            >
              {say(copy.cancel_setup, locale)}
            </Button>
          </form>
        </header>
        <section aria-labelledby="verification-choice-heading" className="min-w-0">
          {notice !== null && (
            <p
              id={
                notice.kind === "alert"
                  ? "site-verification-error"
                  : "verification-method-switch-warning"
              }
              role={notice.kind === "alert" ? "alert" : "status"}
              className={`mb-5 rounded-2xl border px-4 py-3 text-sm font-medium ${notice.kind === "alert" ? "border-error/30 bg-error/10 text-error-strong" : "border-warning/30 bg-warning/10 text-warning-strong"}`}
            >
              {noticeText(notice.key, locale)}
            </p>
          )}
          <Card surface="elevated" size="lg">
            <p className="text-label text-base-content/70">{say(copy.choice_eyebrow, locale)}</p>
            <h2
              id="verification-choice-heading"
              className="text-editorial-heading mt-2 text-2xl sm:text-3xl"
            >
              {say(copy.choice_heading, locale)}
            </h2>
            <MethodChoices
              locale={locale}
              instructions={instructions}
              action="select_proof_method"
              siteId={null}
            />
            <details
              id="site-verification-help"
              className="group mt-4 rounded-xl border border-base-300/60 bg-base-200/60 px-4 py-3"
            >
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg py-2 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
                <span className="inline-flex items-center gap-2">
                  <Icon name="ph-question" className="size-4 text-primary" />
                  {say(copy.not_sure, locale)}
                </span>
                <Icon
                  name="ph-caret-down"
                  className="size-4 text-base-content/70 transition-transform duration-200 group-open:rotate-180"
                />
              </summary>
              <p className="mt-2 text-sm leading-relaxed text-base-content/70">
                {say(copy.not_sure_body, locale)}
              </p>
            </details>
          </Card>
          {instructions !== null && (
            <ProofSteps
              locale={locale}
              domain={domain}
              instructions={instructions}
              checkAction="check_proof"
              siteId={null}
            />
          )}
        </section>
      </div>
    </section>
  );
};
