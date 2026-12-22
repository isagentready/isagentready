/** The last scans of the same page. */
import { m } from "@isagentready/i18n";
import type { PageScanView } from "@isagentready/scan-page/page-scan";
import { Badge } from "@isagentready/ui/atoms/badge";
import { ResultDisclosure } from "@isagentready/ui/features/result-disclosure";
import type { ReactElement } from "react";
import { cx } from "../cx.ts";
import { isoTime, pageScanPath, scanClock, scanDate } from "../paths.ts";
import { outcomeLabel } from "../report-copy.ts";

type Entry = PageScanView["history"][number];

const HistoryRow = ({
  entry,
  page,
  locale,
}: {
  readonly entry: Entry;
  readonly page: PageScanView;
  readonly locale: string;
}): ReactElement => {
  const current = entry.id === page.scan.id;
  return (
    <li
      className={cx(
        "flex min-w-0 items-center gap-1 rounded-xl border p-1 text-sm",
        current ? "border-primary/30 bg-primary/[0.06]" : "border-base-content/10",
      )}
    >
      <a
        href={pageScanPath(locale, page.domain, entry.id)}
        aria-current={current ? "page" : undefined}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg px-2.5 py-1.5 hover:bg-base-content/[0.04] focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        <time
          className="flex min-w-0 flex-1 flex-col leading-tight"
          dateTime={isoTime(entry.completed_at) ?? undefined}
        >
          <span className="font-medium">{scanDate(entry.completed_at)}</span>
          <span className="text-xs text-base-content/65">{scanClock(entry.completed_at)}</span>
        </time>
        <span className="shrink-0 text-right text-[13px] font-semibold">
          {entry.outcome === "scored" || entry.outcome === null
            ? m.web_view_result_0da61e7b()
            : outcomeLabel(entry.outcome)}
        </span>
      </a>
      {current && (
        <Badge variant="subtle" size="sm" className="mr-1.5 shrink-0">
          {m.default_current_69706c1c()}
        </Badge>
      )}
    </li>
  );
};

export const PageHistory = ({
  page,
  locale,
}: {
  readonly page: PageScanView;
  readonly locale: string;
}): ReactElement | null =>
  page.history.length < 2 ? null : (
    <section id="scan-history" className="mt-8">
      <ResultDisclosure
        id="scan-history-disclosure"
        icon="ph-clock-counter-clockwise-bold"
        title={m.web_earlier_scans_of_this_page_488218ef()}
        subtitle={m.web_the_last_scan_53e2f267({ count: page.history.length })}
      >
        <ol className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {page.history.map((entry) => (
            <HistoryRow key={entry.id} entry={entry} page={page} locale={locale} />
          ))}
        </ol>
      </ResultDisclosure>
    </section>
  );
