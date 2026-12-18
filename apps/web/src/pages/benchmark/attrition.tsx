import { m } from "@isagentready/i18n";
import type { BenchmarkReportView } from "@isagentready/rankings-page/benchmark-model";
import type { ReactElement } from "react";
import { countText, shareText, storedCount, storedText, sum } from "./numbers.ts";
import { TableCard } from "./table-card.tsx";
import { DataTable } from "./table.tsx";

type Props = { readonly report: BenchmarkReportView; readonly locale: string };

export const Attrition = ({ report, locale }: Props): ReactElement | null => {
  const members = report.cohortMembers;
  if (report.attritionRows.length === 0) {
    return null;
  }
  return (
    <TableCard
      id="attrition-title"
      title={m.web_table_number_title_efe82fba({
        number: "4",
        title: m.default_completion_and_attrition_4732a9f0(),
      })}
      note={
        members === null
          ? undefined
          : m.web_every_cohort_member_stays_in_the_1e8cc366({ count: countText(members, locale) })
      }
    >
      <DataTable
        look="dense"
        label={m.default_completion_and_attrition_table_7f91b4d4()}
        columns={[
          m.default_outcome_049ef361(),
          m.default_sites_6a7b7c31(),
          m.web_of_cohort_564a9327(),
        ]}
        rows={report.attritionRows.map((row) => ({
          key: row.key,
          cells: [
            row.key,
            storedText(row.value, locale),
            <span key="share" className="text-muted">
              {shareText(storedCount(row.value), members, locale, 1) ?? "-"}
            </span>,
          ],
        }))}
        total={
          members === null
            ? undefined
            : [m.default_cohort_members_2f5927dd(), countText(members, locale), "100%"]
        }
      />
    </TableCard>
  );
};

export const AttritionReasons = ({ report, locale }: Props): ReactElement | null => {
  if (report.reasonRows.length === 0) {
    return null;
  }
  const total = sum(report.reasonRows.map((row) => storedCount(row.value)));
  return (
    <TableCard
      id="attrition-reasons-title"
      title={m.web_table_number_title_efe82fba({
        number: "5",
        title: m.web_count_site_without_a_completed_rescan_29a523ce({ count: total }),
      })}
      note={m.default_failed_and_unavailable_rescans_remain_in_e4ec5391()}
    >
      <DataTable
        look="dense"
        label={m.default_attrition_reason_table_ddf62e3f()}
        columns={[m.default_reason_code_0b2e3864(), m.default_sites_6a7b7c31()]}
        rows={report.reasonRows.map((row) => ({
          key: row.key,
          cells: [row.key, storedText(row.value, locale)],
        }))}
        total={[m.web_total_69fe8813(), countText(total, locale)]}
      />
    </TableCard>
  );
};
