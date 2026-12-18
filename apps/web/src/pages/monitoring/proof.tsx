/**
 * The ownership proof: the two methods with their values, the note for a colleague and the check.
 * The setup page and the recovery of a lost proof use the same panel. Port of the proof parts of
 * `Shared` (method choice, DNS and file instructions, copy values, hand-off note, check form).
 *
 * Each choice is a form post. The check posts to `/:locale/monitoring/ownership/check`. With
 * JavaScript, a live region tells that the check runs.
 */
import { m } from "@isagentready/i18n";
import type { ProofInstructions } from "@isagentready/monitoring-page/model";
import { Icon } from "@isagentready/ui/core/icon";
import { expiry } from "@isagentready/ui/monitoring-format";
import { CopyAction, CopyStatus } from "@isagentready/ui/monitoring/copy-action";
import { type ReactElement, type ReactNode, useState } from "react";
import { monitoringCopy, say, text } from "./copy.ts";
import { displayValue } from "./display.ts";
import { ActionButton, ActionLink, fieldSurface, StatusPill } from "./parts.tsx";
import type { Locale } from "./paths.ts";

const PROOF_PATH = "/.well-known/isagentready-verification.txt";

const copy = monitoringCopy.verification_copy;

type Method = ProofInstructions["method"];
type CheckAction = "check_proof" | "reverify_ownership";
type Label = Parameters<typeof say>[0];

const selectActions = {
  check_proof: "select_proof_method",
  reverify_ownership: "select_reverification_method",
} as const;

const methods = {
  dns: {
    id: "dns-verification-instructions",
    headingId: "dns-instructions-heading",
    icon: "ph-rows",
    title: m.web_dns_txt_record_d5ba015f,
    place: m.web_at_your_dns_provider_868400f3,
    tag: m.web_recommended_c4eb9c0e,
    tone: "high",
    choice: copy.domain_choice,
    body: copy.domain_body,
    offer: copy.domain_body,
    note: m.web_dns_changes_can_take_time_to_4261ceaf,
    waiting: m.web_waiting_for_the_txt_record_b401390f,
    notFound: m.web_not_found_yet_check_again_when_4f25d3fc,
    ready: m.web_check_when_the_record_is_live_4736db47,
    handoffId: "domain-provider-handoff",
    handoff: m.web_provider_handoff_67348428,
    handoffMethod: copy.handoff_dns_method,
    copyHandoff: copy.copy_provider_handoff,
    reportBack: m.monitoring_tell_me_when_the_record_is_2fd99a8b,
  },
  file: {
    id: "file-verification-instructions",
    headingId: "file-instructions-heading",
    icon: "ph-file",
    title: m.web_verification_file_a6dd99e2,
    place: m.web_on_your_web_server_8053beea,
    tag: m.web_no_dns_access_needed_c2af6ea0,
    tone: "quiet",
    choice: copy.website_choice,
    body: m.web_upload_a_plain_text_file_with_8300d878,
    offer: m.web_upload_a_plain_text_file_it_10535d5e,
    note: m.web_served_as_text_plain_over_https_ce697576,
    waiting: m.web_waiting_for_the_verification_file_48ef1e41,
    notFound: m.web_not_found_yet_check_again_when_19e17021,
    ready: m.web_check_when_the_file_is_live_eca79e5a,
    handoffId: "developer-handoff",
    handoff: m.web_developer_handoff_ded08609,
    handoffMethod: copy.handoff_file_method,
    copyHandoff: copy.copy_developer_handoff,
    reportBack: m.monitoring_tell_me_when_the_file_is_e671e683,
  },
} as const;

const siteUrl = (locale: Locale, siteId: string | null): string =>
  siteId === null ? `/${locale}/monitoring` : `/${locale}/monitoring/${siteId}`;

const fieldLabel =
  "font-mono text-[10px] leading-3 font-medium tracking-[0.08em] uppercase text-muted";

/** A value that the visitor types or picks by hand. */
const PlainValue = ({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}): ReactElement => (
  <div className="flex min-w-0 flex-col gap-[7px]">
    <dt className={fieldLabel}>{label}</dt>
    <dd className="flex min-h-[42px] grow items-center rounded-[12px] border border-border bg-base-100 px-3.5 py-2.5 font-mono text-[13px] leading-[18px] font-semibold wrap-anywhere">
      {value}
    </dd>
  </div>
);

/** One value with a copy button and accessible copy feedback. Port of `copy_value/1`. */
const CopyValue = ({
  id,
  label,
  action,
  success,
  value,
  locale,
  className = "",
}: {
  readonly id: string;
  readonly label: string;
  readonly action: Label;
  readonly success: Label;
  readonly value: string;
  readonly locale: Locale;
  readonly className?: string | undefined;
}): ReactElement => (
  <div id={id} data-copy-feedback="" className={`flex min-w-0 flex-col gap-[7px] ${className}`}>
    <dt className={fieldLabel}>{label}</dt>
    <dd className="flex min-w-0 grow flex-col gap-[7px]">
      <div
        className={`flex min-w-0 grow items-center gap-2.5 rounded-[12px] border border-[var(--field-border)] py-[7px] pr-2 pl-3.5 max-sm:flex-col max-sm:items-start max-sm:p-3 ${fieldSurface}`}
      >
        <code className="min-w-0 grow font-mono text-[13px] leading-[18px] font-medium wrap-anywhere">
          {value}
        </code>
        <CopyAction
          value={value}
          label={say(action, locale)}
          copied={m.default_copied_2afe717b({}, { locale })}
          success={say(success, locale)}
          failure={say(copy.copy_failed, locale)}
        >
          {m.web_copy_204f9a1a({}, { locale })}
        </CopyAction>
      </div>
      <CopyStatus />
    </dd>
  </div>
);

type ValuesProps = { readonly instructions: ProofInstructions; readonly locale: Locale };

const DnsValues = ({ instructions, locale }: ValuesProps): ReactElement => (
  <dl className="mt-[18px] grid min-w-0 grid-cols-2 gap-x-2.5 gap-y-3 sm:grid-cols-[72px_minmax(0,1fr)_72px]">
    <PlainValue label={m.web_type_24b688cb({}, { locale })} value="TXT" />
    <CopyValue
      id="verification-record-host"
      label={m.web_host_847539bd({}, { locale })}
      action={copy.copy_record_host}
      success={copy.host_copied}
      value={instructions.recordName ?? ""}
      locale={locale}
      className="max-sm:order-1 max-sm:col-span-2"
    />
    <PlainValue label={m.web_ttl_f3248d5d({}, { locale })} value="3600" />
    <CopyValue
      id="verification-record-value"
      label={m.web_value_054164d0({}, { locale })}
      action={copy.copy_verification_value}
      success={copy.value_copied}
      value={instructions.challenge}
      locale={locale}
      className="order-2 col-span-full"
    />
  </dl>
);

const FileValues = ({ instructions, locale }: ValuesProps): ReactElement => (
  <>
    <dl className="mt-[18px] flex min-w-0 flex-col gap-3">
      <CopyValue
        id="verification-file-path"
        label={m.web_path_e8af6854({}, { locale })}
        action={copy.copy_file_path}
        success={copy.path_copied}
        value={PROOF_PATH}
        locale={locale}
      />
      <CopyValue
        id="verification-file-content"
        label={m.web_file_contents_108c04a9({}, { locale })}
        action={copy.copy_verification_value}
        success={copy.value_copied}
        value={instructions.challenge}
        locale={locale}
      />
    </dl>
    <div className="mt-3 flex min-w-0 flex-wrap items-center gap-2.5" data-copy-feedback="">
      <a
        href={`data:text/plain;charset=utf-8,${encodeURIComponent(instructions.challenge)}`}
        download="isagentready-verification.txt"
        className="inline-flex items-center justify-center gap-2 rounded-full border border-[var(--field-border)] px-3.5 py-2 text-[13px] leading-[17px] font-semibold transition-colors hover:bg-base-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"
      >
        <Icon name="ph-download-simple-bold" className="size-3.5 shrink-0" />
        {m.web_download_file_98e6af83({}, { locale })}
      </a>
      {instructions.proofUrl !== null && (
        <CopyAction
          form="compact"
          value={instructions.proofUrl}
          copied={m.default_copied_2afe717b({}, { locale })}
          success={say(copy.url_copied, locale)}
          failure={say(copy.copy_failed, locale)}
        >
          {m.web_copy_public_url_3c3775ce({}, { locale })}
        </CopyAction>
      )}
      <CopyStatus />
    </div>
  </>
);

const MethodNote = ({
  icon,
  children,
}: {
  readonly icon: string;
  readonly children: ReactNode;
}): ReactElement => (
  <p className="flex items-start gap-1.5 text-xs leading-4 font-medium text-muted">
    <Icon name={icon} className="mt-px size-[13px] shrink-0" />
    <span className="min-w-0">{children}</span>
  </p>
);

/** The radio of a method: a submit button. Without a choice, the complete card is its target. */
const MethodRadio = ({
  method,
  selected,
  action,
  siteId,
  locale,
}: {
  readonly method: Method;
  readonly selected: boolean;
  readonly action: CheckAction;
  readonly siteId: string | null;
  readonly locale: Locale;
}): ReactElement => (
  <form method="post" action={siteUrl(locale, siteId)} className="contents">
    <input type="hidden" name="_action" value={selectActions[action]} />
    <button
      type="submit"
      name="method"
      value={method}
      aria-pressed={selected}
      aria-label={say(methods[method].choice, locale)}
      className={`flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-full border-2 after:absolute after:rounded-[20px] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus-ring ${selected ? "border-primary after:top-3 after:left-3 after:size-11" : "border-[var(--field-border)] after:inset-0"}`}
    >
      {selected && <span className="size-2.5 rounded-full bg-primary" />}
    </button>
  </form>
);

type PanelProps = {
  readonly locale: Locale;
  readonly instructions: ProofInstructions | null;
  readonly action: CheckAction;
  readonly siteId: string | null;
  readonly headingLevel: "h2" | "h4";
  /** One column, for a panel in a narrow place. */
  readonly stacked?: boolean;
};

const SelectedValues = ({ instructions, locale }: ValuesProps): ReactElement =>
  instructions.method === "dns" ? (
    <DnsValues instructions={instructions} locale={locale} />
  ) : (
    <FileValues instructions={instructions} locale={locale} />
  );

const MethodCard = ({
  method,
  instructions,
  action,
  siteId,
  locale,
  headingLevel: Heading,
}: Omit<PanelProps, "stacked"> & { readonly method: Method }): ReactElement => {
  const facts = methods[method];
  const selected = instructions?.method === method;
  const expiresAt = selected ? instructions.expiresAt : null;
  return (
    <article
      id={facts.id}
      aria-labelledby={facts.headingId}
      className={`relative flex min-w-0 flex-col rounded-[20px] bg-base-200 px-5 py-[22px] sm:px-6 ${selected ? "border-2 border-primary shadow-[0_0_0_4px] shadow-primary/12" : "border border-border transition-colors hover:border-base-content/35"}`}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <MethodRadio
            method={method}
            selected={selected}
            action={action}
            siteId={siteId}
            locale={locale}
          />
          <span
            aria-hidden="true"
            className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-base-300"
          >
            <Icon name={facts.icon} className="size-[19px]" />
          </span>
          <div className="flex min-w-0 flex-col gap-[3px]">
            <Heading
              id={facts.headingId}
              className="font-body text-lg leading-[22px] font-bold tracking-normal break-words"
            >
              {facts.title({}, { locale })}
            </Heading>
            <span className="font-mono text-[10px] leading-3 font-medium text-muted">
              {facts.place({}, { locale })}
            </span>
          </div>
        </div>
        <StatusPill tone={facts.tone} className="text-[9px]!">
          {facts.tag({}, { locale })}
        </StatusPill>
      </div>
      <p className="mt-3.5 text-sm leading-[21px] text-muted">
        {say(selected ? facts.body : facts.offer, locale)}
      </p>
      {selected && <SelectedValues instructions={instructions} locale={locale} />}
      <div className="mt-4 flex flex-col gap-2">
        <MethodNote icon="ph-info-bold">{facts.note({}, { locale })}</MethodNote>
        {expiresAt !== null && (
          <MethodNote icon="ph-clock-bold">
            {m.web_use_this_value_before_date_ebded2e9(
              { date: expiry(new Date(expiresAt), locale) },
              { locale },
            )}
          </MethodNote>
        )}
      </div>
    </article>
  );
};

/** The two proof methods. The selected method shows its values. */
export const MethodCards = ({ stacked = false, ...props }: PanelProps): ReactElement => (
  <div
    className={`grid min-w-0 gap-4 font-body text-base-content ${stacked ? "" : "lg:grid-cols-2"}`}
  >
    <MethodCard method="dns" {...props} />
    <MethodCard method="file" {...props} />
  </div>
);

/** The note for a provider or a developer. Port of `verification_handoff/3`. */
const handoffNote = (
  instructions: ProofInstructions,
  domain: string,
  locale: Locale,
): { readonly text: string; readonly summary: ReadonlyArray<string> } => {
  const facts = methods[instructions.method];
  const purpose = say(copy.handoff_purpose, locale);
  const domainLine = say(copy.handoff_domain, locale, { domain });
  const location = say(copy.handoff_location, locale, {
    handoff_location:
      (instructions.method === "dns" ? instructions.recordName : instructions.proofUrl) ?? "",
  });
  const impact = say(copy.handoff_non_impact, locale);
  const reportBack = facts.reportBack({}, { locale });
  const expires =
    instructions.expiresAt === null
      ? ""
      : new Date(instructions.expiresAt).toISOString().replace(".000Z", "Z");
  const lines = [
    purpose,
    domainLine,
    `${say(copy.handoff_method_label, locale)}: ${say(facts.handoffMethod, locale)}`,
    location,
    `${say(copy.handoff_value_label, locale)}: ${instructions.challenge}`,
    `${say(copy.handoff_expiry_label, locale)}: ${expires}`,
    impact,
    reportBack,
    m.web_website_domain_07635d31({ domain }, { locale }),
  ];
  return { text: lines.join("\n"), summary: [purpose, domainLine, location, impact, reportBack] };
};

/** The bar with the note for a colleague. The description opens to show the note. */
const ProofHandoff = ({
  instructions,
  domain,
  locale,
}: ValuesProps & { readonly domain: string }): ReactElement => {
  const facts = methods[instructions.method];
  const handoff = handoffNote(instructions, displayValue(domain), locale);
  return (
    <article
      id={facts.handoffId}
      data-copy-feedback=""
      className="flex min-w-0 flex-wrap items-start gap-3 rounded-[20px] border border-border bg-base-200 p-5 sm:px-[22px]"
    >
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-ink text-score-high"
      >
        <Icon name="ph-upload-simple-bold" className="size-[19px]" />
      </span>
      <div className="flex min-w-0 flex-1 basis-80 flex-col max-sm:basis-44 gap-[3px]">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 className="font-body text-[17px] leading-[22px] font-bold tracking-normal">
            {facts.handoff({}, { locale })}
          </h3>
          <StatusPill tone="quiet" className="text-[9px]!">
            {m.web_no_account_needed_fff98de4({}, { locale })}
          </StatusPill>
        </div>
        <details className="group/note min-w-0 text-[13px] leading-[19.5px] text-muted">
          <summary className="cursor-pointer list-none rounded-sm hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
            {say(copy.handoff_body, locale)}{" "}
            <Icon
              name="ph-caret-down-bold"
              className="inline-block size-3 align-[-1px] transition-transform duration-200 group-open/note:rotate-180"
            />
          </summary>
          <div className="mt-2 space-y-1">
            {handoff.summary.map((line) => (
              <p key={line} className="min-w-0 wrap-anywhere">
                {line}
              </p>
            ))}
          </div>
        </details>
        <CopyStatus />
      </div>
      <CopyAction
        form="pill"
        value={handoff.text}
        copied={m.default_copied_2afe717b({}, { locale })}
        success={say(copy.instructions_copied, locale)}
        failure={say(copy.copy_failed, locale)}
      >
        {say(facts.copyHandoff, locale)}
      </CopyAction>
    </article>
  );
};

const checkUrls = {
  check_proof: (locale: Locale): string => `/${locale}/monitoring/ownership/check`,
  reverify_ownership: siteUrl,
} as const;

/** The check of a proof, with the live region of a running check. */
const CheckForm = ({
  locale,
  action,
  siteId,
}: {
  readonly locale: Locale;
  readonly action: CheckAction;
  readonly siteId: string | null;
}): ReactElement => {
  const [checking, setChecking] = useState(false);
  return (
    <form
      action={checkUrls[action](locale, siteId)}
      method="post"
      onSubmit={() => setChecking(true)}
    >
      {action === "reverify_ownership" && (
        <input type="hidden" name="_action" value="reverify_ownership" />
      )}
      <ActionButton
        type="submit"
        size="lg"
        disabled={checking}
        icon={checking ? undefined : "ph-arrow-counter-clockwise-bold"}
        aria-describedby="verification-check-status"
        className="font-semibold! max-sm:w-full"
      >
        {checking
          ? m.web_checking_d4a16bb7({}, { locale })
          : m.web_check_verification_ffd7b988({}, { locale })}
      </ActionButton>
      <p id="verification-check-status" role="status" aria-live="polite" className="sr-only">
        {checking ? text("verification_checking", locale) : ""}
      </p>
    </form>
  );
};

/** The panel of a selected method: the values, the note for a colleague and the check. */
export const ProofSteps = ({
  locale,
  domain,
  instructions,
  checkAction,
  siteId,
  notFound = false,
  headingLevel = "h2",
  stacked = false,
}: {
  readonly locale: Locale;
  readonly domain: string;
  readonly instructions: ProofInstructions;
  readonly checkAction: CheckAction;
  readonly siteId: string | null;
  /** The last check did not find the proof. */
  readonly notFound?: boolean;
  readonly headingLevel?: "h2" | "h4";
  readonly stacked?: boolean;
}): ReactElement => {
  const facts = methods[instructions.method];
  return (
    <div className="flex min-w-0 flex-col gap-[18px] font-body text-base-content">
      <MethodCards
        locale={locale}
        instructions={instructions}
        action={checkAction}
        siteId={siteId}
        headingLevel={headingLevel}
        stacked={stacked}
      />
      <ProofHandoff instructions={instructions} domain={domain} locale={locale} />
      <div className="flex min-w-0 flex-col gap-4 border-t border-border pt-[22px] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="size-7 shrink-0 rounded-full border-[3px] border-primary/18 border-t-primary"
          />
          <div className="flex min-w-0 flex-col gap-[3px]">
            <p className="text-[15px] leading-5 font-bold">{facts.waiting({}, { locale })}</p>
            <p className="font-mono text-[10px] leading-3 font-medium text-muted">
              {(notFound ? facts.notFound : facts.ready)({}, { locale })}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 max-sm:flex-col-reverse max-sm:items-stretch">
          <ActionLink
            href={siteId === null ? `/${locale}` : siteUrl(locale, siteId)}
            tone="outline"
            size="lg"
            icon="ph-arrow-left-bold"
            className="border-border!"
          >
            {m.web_back_e039167c({}, { locale })}
          </ActionLink>
          <CheckForm locale={locale} action={checkAction} siteId={siteId} />
        </div>
      </div>
    </div>
  );
};

/** The help with the choice of a method. */
export const MethodHelp = ({
  id,
  locale,
}: {
  readonly id: string;
  readonly locale: Locale;
}): ReactElement => (
  <details
    id={id}
    className="group/help min-w-0 rounded-[16px] border border-border bg-base-200 px-5 font-body text-base-content"
  >
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-lg text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden">
      <span>{say(copy.not_sure, locale)}</span>
      <Icon
        name="ph-caret-down-bold"
        className="size-3.5 shrink-0 text-muted transition-transform duration-200 group-open/help:rotate-180"
      />
    </summary>
    <p className="pb-4 text-sm leading-[21px] text-muted">{say(copy.not_sure_body, locale)}</p>
  </details>
);
