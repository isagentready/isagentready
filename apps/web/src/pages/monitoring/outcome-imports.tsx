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
import { Button } from "@isagentready/ui/core/button";
import { FileUpload } from "@isagentready/ui/forms/file-upload";
import {
  type ChangeEvent,
  type FormEvent,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from "react";
import { text } from "./copy.ts";
import type { Locale } from "./paths.ts";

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

/** One file field: the chosen file and the error of the size limit. */
const UploadField = ({
  id,
  name,
  label,
  kind,
  locale,
  onError,
}: {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly kind: OutcomeImportKind;
  readonly locale: Locale;
  readonly onError: (name: string, failed: boolean) => void;
}): ReactElement => {
  const [file, setFile] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const change = (event: ChangeEvent<HTMLInputElement>): void => {
    const chosen = event.currentTarget.files?.[0];
    const failure =
      chosen === undefined
        ? null
        : !chosen.name.toLowerCase().endsWith(".csv")
          ? text("outcome_upload_not_accepted", locale)
          : chosen.size > fileLimits[kind]
            ? text("outcome_upload_too_large", locale)
            : null;
    setFile(chosen === undefined || failure !== null ? null : chosen.name);
    setError(failure);
    onError(name, failure !== null);
  };
  return (
    <FileUpload
      id={id}
      name={name}
      label={label}
      accept=".csv"
      helperText={limitText(kind, locale)}
      errors={error === null ? [] : [error]}
      files={file === null ? [] : [file]}
      onChange={change}
    />
  );
};

/** One import form. The button shows the running import after the submit. */
const UploadForm = ({
  kind,
  locale,
  siteId,
  className,
}: {
  readonly kind: OutcomeImportKind;
  readonly locale: Locale;
  readonly siteId: string;
  readonly className: string;
}): ReactElement => {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const onError = (name: string, isFailed: boolean): void =>
    setFailed((current) => {
      const next = new Set(current);
      if (isFailed) {
        next.add(name);
      } else {
        next.delete(name);
      }
      return next;
    });
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    if (failed.size > 0) {
      event.preventDefault();
      return;
    }
    setBusy(true);
  };
  const id = kind === "search_console" ? "outcome-search-console-form" : "outcome-crawler-log-form";
  return (
    <form
      id={id}
      method="post"
      encType="multipart/form-data"
      action={actionOf(locale, siteId, kind)}
      onSubmit={submit}
      aria-busy={busy}
      className={className}
    >
      <h4 className="text-sm font-bold">{sourceLabel(kind, locale)}</h4>
      <p className="text-sm text-base-content/65">
        {text(
          kind === "search_console" ? "outcome_search_console_body" : "outcome_crawler_log_body",
          locale,
        )}
      </p>
      {kind === "search_console" ? (
        <>
          <UploadField
            id="outcome-search-console-dates"
            name="search_console_dates"
            label={text("outcome_dates_file", locale)}
            kind={kind}
            locale={locale}
            onError={onError}
          />
          <UploadField
            id="outcome-search-console-filters"
            name="search_console_filters"
            label={text("outcome_filters_file", locale)}
            kind={kind}
            locale={locale}
            onError={onError}
          />
        </>
      ) : (
        <UploadField
          id="outcome-crawler-log"
          name="crawler_log"
          label={text("outcome_crawler_log", locale)}
          kind={kind}
          locale={locale}
          onError={onError}
        />
      )}
      <Button type="submit" variant="outline" fullWidth loading={busy}>
        {text("outcome_import_submit", locale)}
      </Button>
    </form>
  );
};

/** The delete form of one import, with the confirmation of Phoenix. */
const DeleteForm = ({
  batch,
  locale,
  siteId,
}: {
  readonly batch: OutcomeImport;
  readonly locale: Locale;
  readonly siteId: string;
}): ReactElement => {
  const confirmText = text("outcome_import_delete_confirm", locale);
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    if (!window.confirm(confirmText)) {
      event.preventDefault();
    }
  };
  return (
    <form method="post" action={`/${locale}/monitoring/${siteId}`} onSubmit={submit}>
      <input type="hidden" name="_action" value="delete_outcome_import" />
      <input type="hidden" name="batch_id" value={batch.id} />
      <Button type="submit" variant="danger" fullWidth className="mt-2">
        {text("outcome_import_delete", locale)}
      </Button>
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
      className={`mt-3 rounded-xl border p-3 text-sm font-semibold outline-none ${notice.kind === "alert" ? "border-error/30 bg-error/10 text-error-strong" : "border-success/30 bg-success/10 text-success-strong"}`}
    >
      {text(notice.key, locale)}
    </p>
  );
};

/** True for a notice of the panel: the keys of the outcome imports. */
export const isOutcomeNotice = (notice: Notice | null): notice is Notice =>
  notice !== null && notice.key.startsWith("outcome_");

/** The supplemental evidence section. Phoenix shows it when the site has outcome evidence. */
export const SupplementalEvidence = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <section id="monitoring-supplemental-evidence" className="border-t border-base-content/10 pt-5">
    <h3 className="font-black">{text("supplemental_evidence", locale)}</h3>
    <p className="mt-2 text-sm leading-relaxed text-base-content/65">
      {text("supplemental_evidence_body", locale)}
    </p>
    <p className="mt-3 rounded-xl border border-base-300/60 bg-base-100/80 p-3 text-sm leading-relaxed text-base-content/75">
      {text("supplemental_summary", locale)}
    </p>
  </section>
);

/** The panel: the two import forms and the list of imports. */
export const OutcomeImportsPanel = ({
  imports,
  siteId,
  locale,
  notice,
}: {
  readonly imports: ReadonlyArray<OutcomeImport>;
  readonly siteId: string;
  readonly locale: Locale;
  readonly notice: Notice | null;
}): ReactElement => (
  <section
    id="outcome-imports"
    aria-labelledby="outcome-imports-heading"
    className="border-t border-base-content/10 pt-5"
  >
    <h3 id="outcome-imports-heading" className="font-black">
      {text("outcome_imports", locale)}
    </h3>
    <p className="mt-2 text-sm leading-relaxed text-base-content/65">
      {text("outcome_imports_body", locale)}
    </p>
    {notice !== null && <PanelMessage notice={notice} locale={locale} />}
    <UploadForm kind="search_console" locale={locale} siteId={siteId} className="mt-4 space-y-3" />
    <UploadForm
      kind="crawler_log"
      locale={locale}
      siteId={siteId}
      className="mt-5 space-y-3 border-t border-base-content/10 pt-5"
    />
    <h4 id="outcome-import-list-heading" className="mt-5 text-sm font-bold">
      {text("outcome_import_list", locale)}
    </h4>
    {imports.length === 0 ? (
      <p id="outcome-imports-empty" className="mt-2 text-sm text-base-content/65">
        {text("outcome_imports_empty", locale)}
      </p>
    ) : (
      <ul aria-labelledby="outcome-import-list-heading" className="mt-2 space-y-3">
        {imports.map((batch) => (
          <li
            key={batch.id}
            id={`outcome-import-${batch.id}`}
            className="rounded-xl border border-base-300/60 bg-base-100/80 p-3 text-sm"
          >
            <p className="font-bold">{sourceLabel(batch.sourceType, locale)}</p>
            <p className="text-base-content/70">
              {text("outcome_import_dates", locale, {
                from: sourceDay(batch.dateFrom, locale),
                to: sourceDay(batch.dateTo, locale),
              })}
            </p>
            <p className="text-base-content/70">
              {text("outcome_import_rows", locale, {
                accepted: batch.acceptedRows,
                rejected: batch.rejectedRows,
              })}
            </p>
            <p className="text-base-content/70">
              {text("outcome_import_retained", locale, {
                date: outcomeDate(new Date(batch.retainedUntil), locale),
              })}
            </p>
            <DeleteForm batch={batch} locale={locale} siteId={siteId} />
          </li>
        ))}
      </ul>
    )}
  </section>
);
