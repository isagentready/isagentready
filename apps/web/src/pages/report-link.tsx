/**
 * The message of a report download link that gives no PDF. The route renders
 * it as its own document (`server/report-link-document.tsx`), with the status.
 */
import { m, type Locale } from "@isagentready/i18n";
import { Card } from "@isagentready/ui/cards/card";
import { Button } from "@isagentready/ui/core/button";
import type { ReactElement } from "react";

type ReportLinkStatus = 404 | 410 | 503;

export const ReportLinkFailure = ({
  locale,
  status,
}: {
  readonly locale: Locale;
  readonly status: ReportLinkStatus;
}): ReactElement => {
  const unavailable = status === 503;
  return (
    <section
      aria-labelledby="report-link-heading"
      className="min-h-[70vh] px-5 py-10 sm:grid sm:place-items-center sm:px-8 sm:py-16"
    >
      <Card surface="elevated" className="mx-auto w-full max-w-xl">
        <div
          role="alert"
          className="flex flex-col items-center justify-center py-10 text-center sm:py-12"
        >
          <div
            className={`mb-6 flex size-16 items-center justify-center rounded-full ${unavailable ? "bg-error/15 text-error" : "bg-base-content/[0.06] text-base-content/65"}`}
          >
            <span
              aria-hidden="true"
              className={unavailable ? "ph-warning-circle size-8" : "ph-link-break size-8"}
            />
          </div>
          <h1 id="report-link-heading" className="text-editorial-heading text-2xl sm:text-3xl">
            {unavailable
              ? m.default_could_not_load_report_please_try_9b8ec664({}, { locale })
              : m.default_invalid_or_expired_download_link_97590d48({}, { locale })}
          </h1>
          <div className="mt-6">
            <Button href={`/${locale}`} variant="primary" size="lg" icon="ph-house-bold">
              {m.web_back_to_home_34c37c0c({}, { locale })}
            </Button>
          </div>
        </div>
      </Card>
    </section>
  );
};
