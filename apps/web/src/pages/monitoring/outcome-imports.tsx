/**
 * The outcome import panel of the monitoring settings. Port of
 * `OutcomeComponents.panel/1` and of the supplemental evidence section of
 * `MonitoringComponents.Dashboard`.
 *
 * Each form posts `multipart/form-data` without JavaScript. With JavaScript,
 * the page shows the chosen file, refuses a file above the limit before the
 * upload, shows the running import on the button, and asks for a
 * confirmation before a delete, as the `data-confirm` of Phoenix did.
 */
import type { Notice, OutcomeImport, OutcomeImportKind } from "@isagentready/monitoring-page/model";
import { m } from "@isagentready/i18n";
import {
  type ChangeEvent,
  type FormEvent,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from "react";
import { ConfirmForm } from "./confirm-dialog.tsx";
import { text } from "./copy.ts";
import { ActionButton, cardClass, fieldSurface, monoLine } from "./parts.tsx";
import type { Locale } from "./paths.ts";
import { bodyText, cardTitle, sitePath, smallText } from "./site-parts.tsx";

const MIB = 1024 * 1024;

/** `CsvLimits`: the largest file of each kind. */
const fileLimits: Readonly<Record<OutcomeImportKind, number>> = {
  search_console: 2 * MIB,
  crawler_log: 25 * MIB,
};

const actionOf = (locale: Locale, siteId: string, kind: OutcomeImportKind): string =>
  `/${locale}/monitoring/${siteId}/outcome-imports/${kind === "crawler_log" ? "crawler-log" : "search-console"}`;

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** `MonitoringFormatter.date/2`: "July 1, 2026" or "01-07-2026", in UTC. */
export const outcomeDate = (date: Date, locale: Locale): string => {
  const day = date.getUTCDate();
  const month = date.getUTCMonth();
  const year = date.getUTCFullYear();
  return locale === "nl"
    ? `${String(day).padStart(2, "0")}-${String(month + 1).padStart(2, "0")}-${year}`
    : `${months[month] ?? ""} ${day}, ${year}`;
};

/** A source day (`YYYY-MM-DD`) as a date of the page. */
const sourceDay = (value: string, locale: Locale): string => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : outcomeDate(date, locale);
};

const limitText = (kind: OutcomeImportKind, locale: Locale): string =>
  text("outcome_file_limit", locale, { megabytes: fileLimits[kind] / MIB });

const sourceLabel = (kind: OutcomeImportKind, locale: Locale): string =>
  text(kind === "search_console" ? "outcome_search_console" : "outcome_crawler_log", locale);

/** The reason to refuse a chosen file before the upload, or `null`. */
const refusal = (file: File, kind: OutcomeImportKind): string | null => {
  if (!file.name.toLowerCase().endsWith(".csv")) {
    return "outcome_upload_not_accepted";
  }
  return file.size > fileLimits[kind] ? "outcome_upload_too_large" : null;
};

const fileSize = (bytes: number, locale: Locale): string => {
  const large = bytes >= MIB;
  const value = new Intl.NumberFormat(locale, { maximumFractionDigits: large ? 1 : 0 });
  return `${value.format(Math.max(large ? bytes / MIB : bytes / 1024, large ? 0 : 1))} ${large ? "MB" : "KB"}`;
};

type Chosen = {
  readonly name: string;
  readonly size: number;
  /** The text key of the reason that the page refuses the file. */
  readonly failure: string | null;
};

const ChosenFile = ({
  label,
  chosen,
}: {
  readonly label: string;
  readonly chosen: { readonly name: string; readonly detail: string; readonly failed: boolean };
}): ReactElement => (
  <>
    <span className="sr-only">{label}: </span>
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-[8px] bg-base-300 font-mono text-[9px] leading-3 font-bold"
    >
      CSV
    </span>
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="font-mono text-[13px] leading-[18px] font-medium wrap-anywhere">
        {chosen.name}
      </span>
      <span className={`${monoLine} ${chosen.failed ? "text-score-low-text" : "text-muted"}`}>
        {chosen.detail}
      </span>
    </span>
  </>
);

const EmptyFile = ({
  label,
  limit,
}: {
  readonly label: string;
  readonly limit: string;
}): ReactElement => (
  <span className="flex w-full flex-col items-center gap-1 text-center">
    <span className="text-sm leading-5 font-bold">{label}</span>
    <span className="text-xs leading-4 text-muted">{limit}</span>
  </span>
);

const dropClass = (chosen: Chosen | null): string => {
  if (chosen === null) {
    return "border-[1.5px] border-dashed border-[var(--field-border)] p-[18px] hover:border-primary";
  }
  return `p-3 ${fieldSurface} ${chosen.failure === null ? "border border-[var(--field-border)]" : "border-2 border-score-low-text"}`;
};

/** One file field: the complete box opens the file picker. It shows the chosen file or the error. */
const UploadField = ({
  id,
  name,
  label,
  prompt,
  kind,
  locale,
  onError,
}: {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  /** The text of the empty field. */
  readonly prompt: string;
  readonly kind: OutcomeImportKind;
  readonly locale: Locale;
  readonly onError: (name: string, failed: boolean) => void;
}): ReactElement => {
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const change = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.currentTarget.files?.[0];
    const failure = file === undefined ? null : refusal(file, kind);
    setChosen(file === undefined ? null : { name: file.name, size: file.size, failure });
    onError(name, failure !== null);
  };
  const failure = chosen?.failure ?? null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label
        htmlFor={id}
        className={`relative flex min-w-0 cursor-pointer items-center gap-3 rounded-[12px] transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus-ring ${dropClass(chosen)}`}
      >
        {chosen === null ? (
          <EmptyFile label={prompt} limit={limitText(kind, locale)} />
        ) : (
          <ChosenFile
            label={label}
            chosen={{
              name: chosen.name,
              detail: fileSize(chosen.size, locale),
              failed: failure !== null,
            }}
          />
        )}
        <input
          type="file"
          id={id}
          name={name}
          accept=".csv"
          aria-invalid={failure === null ? undefined : true}
          aria-describedby={failure === null ? undefined : `${id}-error`}
          onChange={change}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      </label>
      {failure !== null && (
        <p
          id={`${id}-error`}
          role="alert"
          className="rounded-[12px] bg-score-low-tint p-3 text-[13px] leading-[19px] font-semibold text-score-low-text"
        >
          {text(failure, locale)}
        </p>
      )}
    </div>
  );
};

type UploadSource = {
  readonly formId: string;
  readonly body: string;
  readonly files: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly label: string;
  }>;
};

/** The form of each source: its text and its files. The labels are keys of `text`. */
const sources: Readonly<Record<OutcomeImportKind, UploadSource>> = {
  search_console: {
    formId: "outcome-search-console-form",
    body: "outcome_search_console_body",
    files: [
      {
        id: "outcome-search-console-dates",
        name: "search_console_dates",
        label: "outcome_dates_file",
      },
      {
        id: "outcome-search-console-filters",
        name: "search_console_filters",
        label: "outcome_filters_file",
      },
    ],
  },
  crawler_log: {
    formId: "outcome-crawler-log-form",
    body: "outcome_crawler_log_body",
    files: [{ id: "outcome-crawler-log", name: "crawler_log", label: "outcome_crawler_log" }],
  },
};

/** One import form. The button shows the running import after the submit. */
const UploadForm = ({
  kind,
  locale,
  siteId,
}: {
  readonly kind: OutcomeImportKind;
  readonly locale: Locale;
  readonly siteId: string;
}): ReactElement => {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const source = sources[kind];
  const onError = (name: string, isFailed: boolean): void =>
    setFailed((current) => {
      const others = [...current].filter((item) => item !== name);
      return new Set(isFailed ? [...others, name] : others);
    });
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    if (failed.size > 0) {
      event.preventDefault();
      return;
    }
    setBusy(true);
  };
  return (
    <form
      id={source.formId}
      method="post"
      encType="multipart/form-data"
      action={actionOf(locale, siteId, kind)}
      onSubmit={submit}
      aria-busy={busy}
      className={`flex min-w-0 flex-col gap-3 p-5 sm:p-[22px] ${cardClass}`}
    >
      <h3 className="font-display text-[22px] leading-7 font-bold tracking-normal">
        {sourceLabel(kind, locale)}
      </h3>
      <p className={`${bodyText} wrap-anywhere`}>{text(source.body, locale)}</p>
      {source.files.map((file) => (
        <UploadField
          key={file.id}
          id={file.id}
          name={file.name}
          label={text(file.label, locale)}
          prompt={
            kind === "crawler_log"
              ? m.web_choose_a_crawler_log_b1203493({}, { locale })
              : m.web_choose_file_f5726e53({ file: text(file.label, locale) }, { locale })
          }
          kind={kind}
          locale={locale}
          onError={onError}
        />
      ))}
      <div className="mt-1 flex border-t border-border pt-3.5">
        <ActionButton type="submit" shape="field" disabled={busy || failed.size > 0}>
          {busy ? m.web_importing_9216d554({}, { locale }) : text("outcome_import_submit", locale)}
        </ActionButton>
      </div>
    </form>
  );
};

/**
 * The message of the last import or delete. It takes focus for a screen reader
 * without a focus ring, as the message of Phoenix shows none.
 */
const PanelMessage = ({
  notice,
  locale,
}: {
  readonly notice: Notice;
  readonly locale: Locale;
}): ReactElement => {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [notice]);
  return (
    <p
      ref={ref}
      id="outcome-import-message"
      role={notice.kind === "alert" ? "alert" : "status"}
      tabIndex={-1}
      className={`flex items-start gap-2 rounded-[12px] p-3 text-[13px] leading-[19px] font-semibold outline-none ${notice.kind === "alert" ? "bg-score-low-tint text-score-low-text" : "bg-score-high-tint"}`}
    >
      <span
        className={`mt-0.5 size-4 shrink-0 ${notice.kind === "alert" ? "ph-warning-circle-bold" : "ph-check-bold text-score-high-text"}`}
        aria-hidden="true"
      />
      <span>{text(notice.key, locale)}</span>
    </p>
  );
};

/** True for a notice of the panel: the keys of the outcome imports. */
export const isOutcomeNotice = (notice: Notice | null): notice is Notice =>
  notice !== null && notice.key.startsWith("outcome_");

/** The note about the imported evidence. Phoenix shows it when the site has outcome evidence. */
const SupplementalEvidence = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <section
    id="monitoring-supplemental-evidence"
    aria-labelledby="monitoring-supplemental-heading"
    className={`flex min-w-0 flex-col gap-3 p-5 sm:p-[22px] ${cardClass}`}
  >
    <h3 id="monitoring-supplemental-heading" className={cardTitle}>
      {text("supplemental_evidence", locale)}
    </h3>
    <p className={bodyText}>{text("supplemental_summary", locale)}</p>
  </section>
);

const ImportRow = ({
  batch,
  siteId,
  locale,
}: {
  readonly batch: OutcomeImport;
  readonly siteId: string;
  readonly locale: Locale;
}): ReactElement => (
  <li
    id={`outcome-import-${batch.id}`}
    className="flex min-w-0 flex-col items-start gap-1.5 border-t border-border pt-3.5"
  >
    <div className="flex w-full flex-wrap justify-between gap-x-3 gap-y-1">
      <h4 className="font-body text-[15px] leading-[18px] font-bold tracking-normal">
        {sourceLabel(batch.sourceType, locale)}
      </h4>
      <p className="font-mono text-xs leading-4 text-muted">
        {text("outcome_import_dates", locale, {
          from: sourceDay(batch.dateFrom, locale),
          to: sourceDay(batch.dateTo, locale),
        })}
      </p>
    </div>
    <p className={smallText}>
      {text("outcome_import_rows", locale, {
        accepted: batch.acceptedRows,
        rejected: batch.rejectedRows,
      })}{" "}
      {text("outcome_import_retained", locale, {
        date: outcomeDate(new Date(batch.retainedUntil), locale),
      })}
    </p>
    <ConfirmForm
      action={sitePath(locale, siteId)}
      fields={{ _action: "delete_outcome_import", batch_id: batch.id }}
      heading={m.web_delete_this_import_f6736ffa({}, { locale })}
      body={text("outcome_import_delete_confirm", locale)}
      confirm={text("outcome_import_delete", locale)}
      keep={m.web_cancel_fcec7c35({}, { locale })}
      trigger={{
        tone: "strong",
        size: "sm",
        className: "mt-1 font-semibold!",
        "aria-describedby": `outcome-import-${batch.id}`,
        label: text("outcome_import_delete", locale),
      }}
    />
  </li>
);

const ImportList = ({
  imports,
  siteId,
  locale,
}: {
  readonly imports: ReadonlyArray<OutcomeImport>;
  readonly siteId: string;
  readonly locale: Locale;
}): ReactElement =>
  imports.length === 0 ? (
    <div
      id="outcome-imports-empty"
      className="flex flex-col items-center gap-1.5 rounded-[12px] border border-dashed border-base-content/20 px-3 py-[22px] text-center"
    >
      <p className="text-[15px] leading-[18px] font-bold">
        {text("outcome_imports_empty", locale)}
      </p>
      <p className={smallText}>
        {m.web_upload_a_search_console_export_or_8bfd4895({}, { locale })}
      </p>
    </div>
  ) : (
    <ul aria-labelledby="outcome-import-list-heading" className="flex flex-col gap-3.5">
      {imports.map((batch) => (
        <ImportRow key={batch.id} batch={batch} siteId={siteId} locale={locale} />
      ))}
    </ul>
  );

/** The panel: the list of imports and the two import forms. */
export const OutcomeImportsPanel = ({
  imports,
  supplemental,
  siteId,
  locale,
  notice,
}: {
  readonly imports: ReadonlyArray<OutcomeImport>;
  readonly supplemental: boolean;
  readonly siteId: string;
  readonly locale: Locale;
  readonly notice: Notice | null;
}): ReactElement => (
  <section
    id="outcome-imports"
    aria-labelledby="outcome-imports-heading"
    className="flex min-w-0 scroll-mt-28 flex-col gap-4 sm:gap-6"
  >
    <div className={`flex min-w-0 flex-col gap-3.5 p-5 sm:p-6 ${cardClass}`}>
      <h2 id="outcome-imports-heading" className={cardTitle}>
        {text("outcome_imports", locale)}
      </h2>
      <p className={bodyText}>{text("outcome_imports_body", locale)}</p>
      {notice !== null && <PanelMessage notice={notice} locale={locale} />}
      <h3
        id="outcome-import-list-heading"
        className="font-body text-[15px] leading-5 font-bold tracking-normal"
      >
        {text("outcome_import_list", locale)}
      </h3>
      <ImportList imports={imports} siteId={siteId} locale={locale} />
    </div>
    <UploadForm kind="search_console" locale={locale} siteId={siteId} />
    <UploadForm kind="crawler_log" locale={locale} siteId={siteId} />
    {supplemental && <SupplementalEvidence locale={locale} />}
  </section>
);
