import type { ReactElement } from "react";
import { CopyButton } from "../atoms/copy-button.tsx";
import { cx } from "../lib/cx.ts";
import { monitoringText as text, type MonitoringLocale } from "./copy.ts";
import { expiry } from "./format.ts";

type Method = "dns" | "file";

export type VerificationInstructions =
  | {
      readonly method: "dns";
      readonly recordName: string;
      readonly challenge: string;
      readonly expiresAt: Date;
    }
  | {
      readonly method: "file";
      readonly proofUrl: string;
      readonly challenge: string;
      readonly expiresAt: Date;
    };

export type OwnershipRecoveryProps = {
  readonly locale: MonitoringLocale;
  readonly domain: string;
  /** The instructions of the chosen method. Without them, the person chooses a method first. */
  readonly instructions?: VerificationInstructions | null | undefined;
  /** Called with the chosen verification method. */
  readonly onSelectMethod?: ((method: Method) => void) | undefined;
};

const locationOf = (instructions: VerificationInstructions): string =>
  instructions.method === "dns" ? instructions.recordName : instructions.proofUrl;

const locationLabel = (method: Method, locale: MonitoringLocale): string =>
  method === "file" ? text.verificationFileLocation(locale) : text.verificationDnsLocation(locale);

const reportBack = (method: Method, locale: MonitoringLocale): string =>
  method === "file"
    ? text.verificationReportBackFile(locale)
    : text.verificationReportBackDns(locale);

/** One note with all the instructions, for the person who changes the domain or the website. */
const handoff = (
  instructions: VerificationInstructions,
  domain: string,
  locale: MonitoringLocale,
): string =>
  [
    text.verificationPurpose(locale),
    `${text.verificationDomainLabel(locale)}: ${domain}`,
    `${locationLabel(instructions.method, locale)}: ${locationOf(instructions)}`,
    `${text.verificationExactValue(locale)}: ${instructions.challenge}`,
    `${text.verificationExpiry(locale)}: ${expiry(instructions.expiresAt, locale)}`,
    text.verificationNonImpact(locale),
    reportBack(instructions.method, locale),
  ].join("\n");

const instructionText = (
  instructions: VerificationInstructions | null,
  locale: MonitoringLocale,
): string => {
  if (instructions === null) {
    return text.verificationChooseMethod(locale);
  }
  return instructions.method === "dns"
    ? text.verificationDnsInstruction(locale)
    : text.verificationFileInstruction(locale);
};

const Feedback = (): ReactElement => (
  <>
    <span data-copy-status="" role="status" aria-live="polite" className="sr-only" />
    <span data-copy-error="" role="alert" className="hidden text-xs text-error" />
  </>
);

const CopyValue = ({
  label,
  value,
  copyLabel,
  locale,
}: {
  readonly label: string;
  readonly value: string;
  readonly copyLabel: string;
  readonly locale: MonitoringLocale;
}): ReactElement => (
  <div className="min-w-0">
    <dt className="text-xs font-bold uppercase tracking-[0.1em] text-base-content/60">{label}</dt>
    <dd
      data-copy-feedback=""
      className="mt-1 break-all rounded-lg bg-base-100 p-3 font-mono text-xs"
    >
      <span className="flex min-w-0 items-center gap-3">
        <code className="min-w-0 flex-1 break-all">{value}</code>
        <CopyButton
          text={value}
          label={copyLabel}
          size="sm"
          data-copy-success={text.verificationCopySuccess(locale)}
          data-copy-failure={text.verificationCopyFailed(locale)}
        />
      </span>
      <Feedback />
    </dd>
  </div>
);

const MethodButton = ({
  method,
  chosen,
  title,
  examples,
  onSelect,
}: {
  readonly method: Method;
  readonly chosen: Method | null;
  readonly title: string;
  readonly examples: string;
  readonly onSelect: ((method: Method) => void) | undefined;
}): ReactElement => (
  <button
    type="button"
    aria-pressed={chosen === method ? "true" : "false"}
    disabled={chosen === method}
    onClick={() => onSelect?.(method)}
    className={cx(
      "min-h-28 rounded-2xl border bg-base-100 p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
      chosen === method && "border-primary ring-1 ring-primary/30",
      chosen !== method && "border-base-content/15",
    )}
  >
    <span className="block font-bold">{title}</span>
    <span className="mt-1 block text-sm text-base-content/60">{examples}</span>
  </button>
);

const Instructions = ({
  instructions,
  domain,
  locale,
}: {
  readonly instructions: VerificationInstructions;
  readonly domain: string;
  readonly locale: MonitoringLocale;
}): ReactElement => {
  const location = locationOf(instructions);
  return (
    <>
      <p className="mt-3 rounded-xl border border-warning/25 bg-warning/10 px-4 py-3 text-sm leading-relaxed text-base-content/70">
        {text.verificationMethodReplacementWarning(locale)}
      </p>
      <dl className="mt-4 space-y-3">
        <CopyValue
          label={locationLabel(instructions.method, locale)}
          value={location}
          copyLabel={text.verificationCopyLocation(locale)}
          locale={locale}
        />
        <CopyValue
          label={text.verificationExactValue(locale)}
          value={instructions.challenge}
          copyLabel={text.verificationCopyValue(locale)}
          locale={locale}
        />
        <div className="min-w-0">
          <dt className="text-xs font-bold uppercase tracking-[0.1em] text-base-content/60">
            {text.verificationExpiry(locale)}
          </dt>
          <dd className="mt-1 text-sm font-semibold">{expiry(instructions.expiresAt, locale)}</dd>
        </div>
      </dl>
      <div
        data-copy-feedback=""
        className="mt-4 rounded-xl border border-base-content/10 bg-base-100 p-4"
      >
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="font-bold">{text.verificationHandoffHeading(locale)}</h4>
            <p className="mt-1 text-sm text-base-content/60">
              {text.verificationHandoffBody(locale)}
            </p>
          </div>
          <CopyButton
            text={handoff(instructions, domain, locale)}
            label={text.verificationCopyHandoff(locale)}
            size="sm"
            data-copy-success={text.verificationCopySuccess(locale)}
            data-copy-failure={text.verificationCopyFailed(locale)}
          />
        </div>
        <div className="mt-3 space-y-1 text-xs leading-relaxed text-base-content/65">
          <p>{text.verificationPurpose(locale)}</p>
          <p>{`${text.verificationDomainLabel(locale)}: ${domain}`}</p>
          <p>{`${locationLabel(instructions.method, locale)}: ${location}`}</p>
          <p>{text.verificationNonImpact(locale)}</p>
          <p>{reportBack(instructions.method, locale)}</p>
        </div>
        <Feedback />
      </div>
    </>
  );
};

/** The recovery of the site ownership, before and after the choice of a verification method. */
export const OwnershipRecovery = ({
  locale,
  domain,
  instructions = null,
  onSelectMethod,
}: OwnershipRecoveryProps): ReactElement => {
  const chosen = instructions?.method ?? null;
  return (
    <section
      id="monitoring-verification-recovery"
      aria-labelledby="monitoring-verification-recovery-heading"
      className="mt-6 rounded-2xl border border-error/20 bg-error/5 p-4 sm:p-5"
    >
      <h3 id="monitoring-verification-recovery-heading" className="font-black">
        {text.verificationRestoreHeading(locale)}
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-base-content/70">
        {instructionText(instructions, locale)}
      </p>
      <h4 className="mt-4 font-bold">{text.verificationChoiceHeading(locale)}</h4>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <MethodButton
          method="dns"
          chosen={chosen}
          title={text.verificationChooseDns(locale)}
          examples={text.verificationDomainExamples(locale)}
          onSelect={onSelectMethod}
        />
        <MethodButton
          method="file"
          chosen={chosen}
          title={text.verificationChooseFile(locale)}
          examples={text.verificationWebsiteExamples(locale)}
          onSelect={onSelectMethod}
        />
      </div>
      <details className="mt-3 rounded-xl bg-base-100/70 px-4 py-2">
        <summary className="min-h-11 cursor-pointer py-3 font-bold">
          {text.verificationNotSure(locale)}
        </summary>
        <p className="pb-3 text-sm leading-relaxed text-base-content/65">
          {text.verificationNotSureBody(locale)}
        </p>
      </details>
      {instructions !== null && (
        <Instructions instructions={instructions} domain={domain} locale={locale} />
      )}
    </section>
  );
};
