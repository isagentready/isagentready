/** The evidence outside the score: emerging practices, drafts, web security and usage preferences. */
import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { CheckpointDetail } from "./checkpoint-detail.tsx";
import { cx } from "./cx.ts";
import { MoreRows } from "./more-rows.tsx";
import type { PageCheckpoint, PageReport } from "./report-copy.ts";
import {
  countResults,
  listText,
  resultTexts,
  sectionHeading,
  sectionNote,
} from "./report-figures.ts";

type Panel = PageReport["panels"][number];
type Status = PageCheckpoint["status"];

type Mark = { readonly icon: string; readonly tone: string };

const none: Mark = { icon: "ph-dot-bold", tone: "bg-[var(--field-border)]" };

const marks: Readonly<Record<Status, Mark>> = {
  pass: { icon: "ph-check-bold", tone: "bg-score-high" },
  partial: { icon: "ph-minus-bold", tone: "bg-score-mid" },
  fail: none,
  skip: none,
  not_measured: none,
};

const detectedTexts: Readonly<Record<Status, () => string>> = {
  pass: m.web_detected_df1dc7f5,
  partial: m.web_partly_detected_df57aaf1,
  fail: m.web_not_detected_a8333362,
  skip: m.default_not_applicable_71bf4fd9,
  not_measured: m.rendering_not_measured_0f06cd50,
};

const resultLabels: Readonly<Record<Status, () => string>> = {
  ...detectedTexts,
  pass: m.web_pass_cbacfc16,
  partial: m.web_partial_6fc229a0,
  fail: m.web_fail_36964a8f,
};

/** The short result of a signal. A usage preference is a declaration, so it has no failure. */
const signalText = (panel: Panel, status: Status): string => {
  if (panel.id === "usage_preferences") {
    if (status === "partial") return m.web_partial_6fc229a0();
    return status === "pass" ? m.web_declared_afcad399() : m.web_not_declared_648fb2b2();
  }
  return panel.id === "hygiene" ? resultLabels[status]() : detectedTexts[status]();
};

/** One signal. It opens to show what the scan found and the fix. */
const SignalRow = ({
  panel,
  checkpoint: cp,
}: {
  readonly panel: Panel;
  readonly checkpoint: PageCheckpoint;
}): ReactElement => {
  const mark = marks[cp.status];
  return (
    <details
      id={`cp-${cp.checkpoint_id}`}
      data-checkpoint={cp.checkpoint_id}
      className="border-b border-border last:border-b-0"
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-md py-[11px] hover:bg-base-content/[0.02] focus-visible:outline-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <span
          className={cx(
            "flex size-5 shrink-0 items-center justify-center rounded-full text-[#16181f]",
            mark.tone,
          )}
          aria-hidden="true"
        >
          <span className={cx(mark.icon, "size-3")} />
        </span>
        <span className="min-w-0 flex-1 text-sm font-semibold leading-[18px] break-words text-base-content">
          {cp.name}
        </span>
        <span className="shrink-0 text-right font-mono text-[11px] lowercase leading-[14px] tracking-[0.02em] text-muted">
          {signalText(panel, cp.status)}
        </span>
      </summary>
      <div className="mb-4 flex flex-col gap-3 rounded-[14px] border border-border bg-base-100 p-4">
        <CheckpointDetail checkpoint={cp} />
      </div>
    </details>
  );
};

/** The number of signals with each result, and the adoption of the emerging practices. */
const panelSummary = (panel: Panel, rows: ReadonlyArray<PageCheckpoint>): string => {
  const counts = countResults(rows);
  const results =
    panel.id === "usage_preferences"
      ? [
          m.web_count_declared_25aef47d({ count: counts.pass + counts.partial }),
          m.web_count_not_declared_90c9860e({ count: counts.skip + counts.fail }),
        ]
      : resultTexts(counts, ["pass", "partial", "fail", "skip", "not_measured"]);
  const summary = m.web_count_check_results_0a85f74c({
    count: rows.length,
    results: listText(results),
  });
  return panel.adoption_percentage === null
    ? summary
    : `${summary} ${m.web_adoption_percentage_6867092f({ percentage: panel.adoption_percentage })}.`;
};

const shownRows = 3;

const PanelCard = ({ panel }: { readonly panel: Panel }): ReactElement => {
  const rows = panel.checkpoints.filter(
    (checkpoint) => checkpoint.status !== "skip" || panel.id === "usage_preferences",
  );
  const hidden = rows.slice(shownRows);
  const row = (checkpoint: PageCheckpoint): ReactElement => (
    <SignalRow key={checkpoint.checkpoint_id} panel={panel} checkpoint={checkpoint} />
  );
  return (
    <article
      id={`panel-${panel.id}`}
      className="flex min-w-0 flex-col rounded-[20px] border border-border bg-base-200 p-5 sm:px-[26px] sm:pt-10 sm:pb-6"
    >
      <h3 className="font-display text-[22px] font-extrabold leading-[115%] tracking-[-0.015em] text-base-content">
        {panel.label}
      </h3>
      <p className="mt-1.5 text-sm leading-[150%] text-muted">{panel.note}</p>
      <div className="mt-3.5">
        {rows.slice(0, shownRows).map(row)}
        {hidden.length > 0 && (
          <MoreRows
            summary={panelSummary(panel, rows)}
            action={m.web_show_all_count_checks_49952a5e({ count: rows.length })}
            className="-mb-3.5"
          >
            {hidden.map(row)}
          </MoreRows>
        )}
      </div>
      {hidden.length === 0 && (
        <p className="mt-3.5 text-[13px] leading-[18px] text-muted">{panelSummary(panel, rows)}</p>
      )}
    </article>
  );
};

/** The signals never change the score of the report. */
export const signalsNote = (score: number | null): string =>
  score === null
    ? m.web_they_help_you_plan_ahead_and_d08b4b0f()
    : m.web_they_help_you_plan_ahead_and_75e4b5d4({ score });

/** The panels that never change the score. */
export const Signals = ({
  panels,
  note,
  className,
}: {
  readonly panels: ReadonlyArray<Panel>;
  /** What the signals do not change. */
  readonly note: string;
  readonly className: string;
}): ReactElement | null =>
  panels.length === 0 ? null : (
    <section id="report-panels" className={className}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
        <h2 className={sectionHeading}>{m.web_signals_we_track_but_never_score_656c2572()}</h2>
        <p className={cx(sectionNote, "lg:w-[360px] lg:shrink-0")}>{note}</p>
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {panels.map((panel) => (
          <PanelCard key={panel.id} panel={panel} />
        ))}
      </div>
    </section>
  );
