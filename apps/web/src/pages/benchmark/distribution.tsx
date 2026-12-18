import { m } from "@isagentready/i18n";
import type { BenchmarkReportView } from "@isagentready/rankings-page/benchmark-model";
import type { ReactElement } from "react";
import { ticksOf } from "./chart-scale.ts";
import { countText, scoredSites } from "./numbers.ts";
import { DataTable } from "./table.tsx";

type Props = { readonly report: BenchmarkReportView; readonly locale: string };

/** The baseline and the top line of the plot, in pixels from the top of the chart. */
const BASELINE = 286;
const TOP = 34;
const AXIS_TEXT = "fill-muted font-mono text-[10px]";

/**
 * The bars of the score ranges. Each horizontal position is a percentage, so the chart fills the
 * card and the text keeps its size on a phone. The table below holds the same numbers.
 */
const Chart = ({ report, locale }: Props): ReactElement => {
  const bins = report.scoreBins;
  const ticks = ticksOf(Math.max(0, ...bins.map((bin) => bin.value)));
  const top = ticks.at(-1) ?? 1;
  const slot = 100 / bins.length;
  const heightOf = (value: number): number => (value / top) * (BASELINE - TOP);
  return (
    <div id="benchmark-profile-distribution" className="mt-[22px] pl-12">
      <svg
        width="100%"
        height="320"
        className="block overflow-visible"
        role="img"
        aria-label={m.web_scored_sites_per_score_range_75db95b1()}
      >
        {ticks.map((tick) => {
          const y = BASELINE - heightOf(tick);
          return (
            <g key={tick}>
              <line
                x1="0"
                x2="100%"
                y1={y}
                y2={y}
                className={tick === 0 ? "stroke-base-content/20" : "stroke-base-content/[0.07]"}
              />
              <text x="-10" y={y + 3} textAnchor="end" className={AXIS_TEXT}>
                {countText(tick, locale)}
              </text>
            </g>
          );
        })}
        {bins.map((bin, index) => {
          const height = heightOf(bin.value);
          const center = `${(index + 0.5) * slot}%`;
          return (
            <g key={bin.label}>
              <rect
                x={`${(index + 0.029) * slot}%`}
                y={BASELINE - height}
                width={`${0.942 * slot}%`}
                height={height}
                rx={Math.min(4, height / 2)}
                className="fill-primary"
              />
              <text
                x={center}
                y={BASELINE - height - 6}
                textAnchor="middle"
                className="fill-base-content font-mono text-[10px] font-semibold"
              >
                {countText(bin.value, locale)}
              </text>
              <text x={center} y={308} textAnchor="middle" className={AXIS_TEXT}>
                {bin.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export const Distribution = ({ report, locale }: Props): ReactElement | null =>
  report.scoreBins.length === 0 ? null : (
    <section
      aria-labelledby="profile-distribution-title"
      className="rounded-[24px] border border-border bg-base-200 px-5 pb-[22px] pt-[26px] sm:px-7"
    >
      <h2
        id="profile-distribution-title"
        className="mt-2 font-display text-[22px] font-extrabold leading-[110%] tracking-[-0.015em] text-base-content"
      >
        {m.web_figure_number_title_83d31f78({
          number: "1",
          title: m.web_scored_sites_per_score_range_75db95b1(),
        })}
      </h2>
      <Chart report={report} locale={locale} />
      {report.cohortMembers !== null && (
        <p className="mt-3 font-body text-xs leading-4 text-muted">
          {m.web_version_edition_sample_scored_scored_sites_ec54072e({
            version: report.version,
            scored: countText(scoredSites(report), locale),
            cohort: countText(report.cohortMembers, locale),
          })}
        </p>
      )}
      <div className="mt-5 border-t border-border pt-4">
        <h3 className="font-body text-sm font-semibold leading-[18px] tracking-normal text-base-content">
          {m.web_table_number_title_efe82fba({
            number: "1",
            title: m.default_profile_score_distribution_a6bb2680(),
          })}
        </h3>
        <DataTable
          look="plain"
          className="mt-[10px]"
          label={m.default_profile_score_distribution_table_92320584()}
          columns={[m.default_score_range_eb49a2ea(), m.web_scored_sites_1847cc21()]}
          rows={report.scoreBins.map((bin) => ({
            key: bin.label,
            cells: [bin.label, countText(bin.value, locale)],
          }))}
        />
      </div>
    </section>
  );
