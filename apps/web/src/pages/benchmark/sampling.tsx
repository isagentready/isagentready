import { m } from "@isagentready/i18n";
import type {
  BenchmarkReportView,
  BenchmarkStratumRow,
} from "@isagentready/rankings-page/benchmark-model";
import type { ReactElement } from "react";
import { countText, sum } from "./numbers.ts";
import { TableCard } from "./table-card.tsx";
import { DataTable } from "./table.tsx";

const isShort = (row: BenchmarkStratumRow): boolean =>
  row.requested !== null && row.actual !== null && row.actual < row.requested;

/** How the sites were selected, when the report uses the algorithm that this text describes. */
const noteOf = (report: BenchmarkReportView): string | undefined => {
  const short = report.stratumRows.filter(isShort).length;
  const parts = [
    report.selectionAlgorithm === "sha256-domain-seed-v1"
      ? m.web_each_stratum_takes_the_sites_with_97389e50()
      : "",
    short > 0 ? m.web_count_industry_had_fewer_eligible_sites_32375461({ count: short }) : "",
  ].filter((part) => part !== "");
  return parts.length === 0 ? undefined : parts.join(" ");
};

export const Sampling = ({
  report,
  locale,
}: {
  readonly report: BenchmarkReportView;
  readonly locale: string;
}): ReactElement | null => {
  const rows = report.stratumRows;
  if (rows.length === 0) {
    return null;
  }
  const text = (value: number | null): string => (value === null ? "-" : countText(value, locale));
  const total = (key: "requested" | "actual" | "eligible"): string =>
    countText(sum(rows.map((row) => row[key] ?? 0)), locale);
  return (
    <TableCard
      id="sampling-title"
      title={m.web_table_number_title_efe82fba({
        number: "3",
        title: m.default_sampling_by_industry_bd4d583f(),
      })}
      note={noteOf(report)}
    >
      <DataTable
        look="card"
        label={m.default_sampling_frame_by_industry_table_79cc33c2()}
        columns={[
          m.default_industry_c7d9cec1(),
          m.default_requested_3eece3dd(),
          m.default_selected_c22e5822(),
          m.default_eligible_fec72426(),
        ]}
        rows={rows.map((row) => ({
          key: row.stratum,
          cells: [
            row.stratum,
            text(row.requested),
            isShort(row) ? (
              <strong className="font-bold text-score-mid-text">{text(row.actual)}</strong>
            ) : (
              text(row.actual)
            ),
            text(row.eligible),
          ],
        }))}
        total={[m.web_total_69fe8813(), total("requested"), total("actual"), total("eligible")]}
      />
    </TableCard>
  );
};
