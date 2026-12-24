/** The earlier scans of the site, and the comparison with one of them. */
import { m } from "@isagentready/i18n";
import type { ComparisonView, ScanPage } from "@isagentready/scan-page/model";
import { Badge } from "@isagentready/ui/atoms/badge";
import { Button } from "@isagentready/ui/core/button";
import { ResultDisclosure } from "@isagentready/ui/features/result-disclosure";
import { legacyScoreBands, scoreColor } from "@isagentready/ui/helpers";
import type { ReactElement, ReactNode } from "react";
import { comparisonUnavailable, signedDelta } from "./copy.ts";
import { cx } from "./cx.ts";
import {
  comparisonHref,
  isoTime,
  latestPath,
  scanClock,
  scanDate,
  scanTime,
  snapshotPath,
} from "./paths.ts";
import { reportGradeBand } from "./report-copy.ts";

const historyTone = (id: string, current: string, compareTo: string | null): string => {
  if (id === current) {
    return "border-primary/30 bg-primary/[0.06]";
  }
  return id === compareTo
    ? "border-base-content/25 bg-base-content/[0.04]"
    : "border-base-content/10";
};

type HistoryEntry = ScanPage["history"][number];

/** The color of an earlier score. Only an entry of contract 4.0 has a report grade. */
const historyScoreColor = (entry: HistoryEntry): string | null => {
  const band = reportGradeBand(entry.report_grade);
  return band === undefined
    ? scoreColor(entry.overall_score, legacyScoreBands)
    : { green: "text-success", orange: "text-warning", red: "text-error" }[band];
};

/** The link of one history entry to its snapshot. */
const HistoryLink = ({
  entry,
  page,
  locale,
}: {
  readonly entry: HistoryEntry;
  readonly page: ScanPage;
  readonly locale: string;
}): ReactElement => (
  <a
    href={snapshotPath(locale, page.domain, entry.id)}
    aria-current={entry.id === page.scan.id ? "page" : undefined}
    className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg px-2.5 py-1.5 hover:bg-base-content/[0.04]"
  >
    <time
      className="flex min-w-0 flex-1 flex-col leading-tight"
      dateTime={isoTime(entry.completed_at) ?? undefined}
    >
      <span className="font-medium">{scanDate(entry.completed_at)}</span>
      <span className="text-xs text-base-content/65">{scanClock(entry.completed_at)}</span>
    </time>
    <span className={cx("shrink-0 font-bold tabular-nums", historyScoreColor(entry))}>
      {entry.overall_score === null
        ? m.default_score_unavailable_ec5089d1()
        : `${entry.overall_score}/100`}
    </span>
  </a>
);

/** The badge of the current scan, or the compare action of another scan. */
const HistoryAction = ({
  entry,
  page,
  locale,
}: {
  readonly entry: HistoryEntry;
  readonly page: ScanPage;
  readonly locale: string;
}): ReactElement => {
  if (entry.id === page.scan.id) {
    return (
      <Badge variant="subtle" size="sm" className="mr-1.5 shrink-0">
        {m.default_current_69706c1c()}
      </Badge>
    );
  }
  const compared = entry.id === page.compare_to;
  const href = compared
    ? page.snapshot
      ? snapshotPath(locale, page.domain, page.scan.id)
      : latestPath(locale, page.domain)
    : comparisonHref(locale, page.domain, page.scan.id, page.snapshot, entry.id);
  return (
    <Button
      href={href}
      variant={compared ? "outline" : "ghost"}
      size="sm"
      icon="ph-arrows-left-right-bold"
      aria-current={compared ? "true" : undefined}
      className="min-h-11 shrink-0 font-semibold"
    >
      {compared ? m.default_comparing_20b329f5() : m.default_compare_d78c5032()}
    </Button>
  );
};

/** One entry of `history_entries/1`. */
const HistoryRow = ({
  entry,
  page,
  locale,
}: {
  readonly entry: HistoryEntry;
  readonly page: ScanPage;
  readonly locale: string;
}): ReactElement => (
  <div
    data-current-scan={entry.id === page.scan.id ? "true" : undefined}
    data-compared-scan={entry.id === page.compare_to ? "true" : undefined}
    className={cx(
      "flex min-w-0 items-center gap-1 rounded-xl border p-1 text-sm transition-colors",
      historyTone(entry.id, page.scan.id, page.compare_to),
    )}
  >
    <HistoryLink entry={entry} page={page} locale={locale} />
    <HistoryAction entry={entry} page={page} locale={locale} />
  </div>
);

/** `history_entries/1`. */
const HistoryEntries = ({
  page,
  locale,
}: {
  readonly page: ScanPage;
  readonly locale: string;
}): ReactElement => (
  <div
    data-scan-history-entries=""
    className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3"
  >
    {page.history.map((entry) => (
      <HistoryRow key={entry.id} entry={entry} page={page} locale={locale} />
    ))}
  </div>
);

const ComparisonCheckpoint = ({
  id,
  name,
}: {
  readonly id: string;
  readonly name: string | null;
}): ReactElement => (
  <span className="flex gap-2">
    <span className="shrink-0 font-mono text-xs leading-5 text-base-content/65">{id}</span>
    {name !== null && <span>{name}</span>}
  </span>
);

type ComparisonItems = Extract<ComparisonView, { readonly comparable: true }>["new_issues"];

const ChangeList = ({ items }: { readonly items: ComparisonItems }): ReactElement => (
  <ul className="mt-2 space-y-1 text-sm">
    {items.map((item) => (
      <li key={item.id}>
        <ComparisonCheckpoint id={item.id} name={item.name} />
      </li>
    ))}
    {items.length === 0 && <li className="text-base-content/70">{m.default_none_8287dd25()}</li>}
  </ul>
);

const ChangeColumn = ({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement => (
  <div>
    <h3 className="text-sm font-semibold leading-[18px] text-base-content">{title}</h3>
    {children}
  </div>
);

/** The checks that are in no column, because their rule changed between the two scans. */
const CorrectedChecks = ({ items }: { readonly items: ComparisonItems }): ReactElement => (
  <p data-corrected-checks="" className="px-4 pb-4 text-sm text-muted">
    {m.web_the_rule_of_this_check_changed_322273ab({
      count: items.length,
      checks: items.map((item) => item.name ?? item.id).join(", "),
    })}
  </p>
);

/** `scan_comparison/1`. */
const ScanComparison = ({ comparison }: { readonly comparison: ComparisonView }): ReactElement => {
  if (!comparison.comparable) {
    return (
      <div
        id="scan-comparison"
        className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-[14px] border border-border bg-base-100 px-4 py-3 text-sm"
      >
        <span className="ph-arrows-left-right-bold size-4" aria-hidden="true" />
        <span className="font-semibold">{m.default_changes_since_selected_scan_548ad9fc()}</span>
        <span className="ml-auto text-muted">{comparisonUnavailable(comparison.reason)}</span>
      </div>
    );
  }
  return (
    <details
      id="scan-comparison"
      open
      className="result-disclosure rounded-[14px] border border-border bg-base-100"
    >
      <summary className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[14px] px-4 py-3 text-sm focus-visible:outline-2 focus-visible:outline-focus-ring">
        <span className="ph-arrows-left-right-bold size-4" aria-hidden="true" />
        <span className="font-semibold">{m.default_changes_since_selected_scan_548ad9fc()}</span>
        <span className="ml-auto font-bold">
          {m.default_score_change_delta_c3605196({
            delta: signedDelta(comparison.overall_score_delta),
          })}
        </span>
        <span
          className="result-disclosure-caret ph-caret-down-bold size-4 shrink-0 transition-transform duration-200"
          aria-hidden="true"
        />
      </summary>
      <div className="grid gap-4 border-t border-border p-4 md:grid-cols-3">
        <ChangeColumn title={m.default_resolved_f42882fb()}>
          <ChangeList items={comparison.resolved} />
        </ChangeColumn>
        <ChangeColumn title={m.default_new_issues_de86061d()}>
          <ChangeList items={comparison.new_issues} />
        </ChangeColumn>
        <ChangeColumn title={m.default_category_changes_76dc73fa()}>
          <ul className="mt-2 space-y-1 text-sm">
            {comparison.category_deltas.map((delta) => (
              <li key={delta.id} className="flex justify-between gap-3">
                <span>{delta.label}</span>
                <span className="font-bold tabular-nums">{signedDelta(delta.delta)}</span>
              </li>
            ))}
            {comparison.category_deltas.length === 0 && (
              <li className="text-muted">{m.default_none_8287dd25()}</li>
            )}
          </ul>
        </ChangeColumn>
      </div>
      {comparison.corrected !== undefined && <CorrectedChecks items={comparison.corrected} />}
    </details>
  );
};

/** `report_history/1`. */
export const ReportHistory = ({
  fullScanScores,
  page,
  locale,
  className,
}: {
  readonly page: ScanPage;
  readonly locale: string;
  readonly fullScanScores: boolean;
  readonly className?: string | undefined;
}): ReactElement => (
  <section id="scan-history" className={cx("space-y-3", className)}>
    <ResultDisclosure
      id="scan-history-disclosure"
      icon="ph-clock-counter-clockwise-bold"
      title={m.default_scan_history_92cf851e()}
      subtitle={
        page.scan.completed_at === null
          ? null
          : m.default_scanned_time_5eb33f39({ time: scanTime(page.scan.completed_at) })
      }
      open={page.compare_to !== null}
      data-scan-history-layout="disclosure"
    >
      {fullScanScores && <p>{m.web_full_scan_score_4736e9ad()}</p>}
      <HistoryEntries page={page} locale={locale} />
    </ResultDisclosure>
    {page.comparison !== null && (
      <ScanComparison key={page.compare_to ?? "none"} comparison={page.comparison} />
    )}
  </section>
);
