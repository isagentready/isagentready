import { m } from "@isagentready/i18n";
import type { BenchmarkReportView } from "@isagentready/rankings-page/benchmark-model";
import type { ReactElement } from "react";
import { cx } from "../scan/cx.ts";
import { countText, scoredSites, shareText, sum } from "./numbers.ts";

const Step = ({
  label,
  value,
  members,
  tone,
  note,
  locale,
}: {
  readonly label: string;
  readonly value: number;
  readonly members: number;
  readonly tone: string;
  readonly note: string | null;
  readonly locale: string;
}): ReactElement => (
  <li className="flex flex-col gap-2">
    <div className="flex items-center justify-between gap-3">
      <span className="text-[15px] font-bold leading-5 text-base-content">{label}</span>
      <span className="flex items-baseline gap-2">
        <span className="font-display text-[22px] font-extrabold leading-none tracking-[-0.02em] text-base-content">
          {countText(value, locale)}
        </span>
        <span className="font-mono text-[11px] font-medium leading-[14px] text-muted">
          {shareText(value, members, locale) ?? "-"}
        </span>
      </span>
    </div>
    <span className="block h-[14px] overflow-hidden rounded-[4px] bg-base-300" aria-hidden="true">
      <span
        className={cx("block h-full rounded-[4px]", tone)}
        style={{ width: `${members === 0 ? 0 : (value / members) * 100}%` }}
      />
    </span>
    {note !== null && <p className="text-xs leading-4 text-muted">{note}</p>}
  </li>
);

/** The sites that are left after each step: in the cohort, rescanned and scored. */
export const Funnel = ({
  report,
  locale,
}: {
  readonly report: BenchmarkReportView;
  readonly locale: string;
}): ReactElement | null => {
  const { cohortMembers: members, completedScans: completed } = report;
  if (members === null || completed === null) {
    return null;
  }
  const scored = scoredSites(report);
  const eligible = sum(report.stratumRows.map((row) => row.eligible ?? 0));
  const text = (value: number): string => countText(value, locale);
  return (
    <section
      aria-labelledby="funnel-title"
      className="rounded-[20px] border border-border bg-base-200 px-5 py-6 sm:px-[26px] lg:w-[340px] lg:shrink-0"
    >
      <h2
        id="funnel-title"
        className="mt-2 font-display text-[20px] font-extrabold leading-[110%] tracking-[-0.015em] text-base-content"
      >
        {m.web_who_made_it_to_a_score_ab4bcc64({ version: report.version })}
      </h2>
      <ol className="mt-5 flex flex-col gap-5">
        <Step
          label={m.default_cohort_members_2f5927dd()}
          value={members}
          members={members}
          tone="bg-base-content/20"
          note={
            eligible === 0
              ? null
              : m.web_selected_from_count_eligible_sites_23d47355({ count: text(eligible) })
          }
          locale={locale}
        />
        <Step
          label={m.default_completed_scans_262c2242()}
          value={completed}
          members={members}
          tone="bg-secondary"
          note={m.web_count_failed_or_unavailable_they_stay_4193bf38({
            count: text(members - completed),
          })}
          locale={locale}
        />
        <Step
          label={m.web_scored_a2774751()}
          value={scored}
          members={members}
          tone="bg-primary"
          note={m.web_count_completed_scans_have_no_score_50fb38e1({
            count: text(completed - scored),
          })}
          locale={locale}
        />
      </ol>
    </section>
  );
};
