import { m } from "@isagentready/i18n";
import type { ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";
import {
  bandTones,
  categoryBars,
  DomainLink,
  HeaderCell,
  headerText,
  neutralTone,
  NotApplicable,
  type RankingTableCategory,
  type RankingTableProps,
  type RankingTableRow,
  ScanDate,
} from "./ranking-table.tsx";

export type CategoryRankingTableProps = Omit<RankingTableProps, "categories"> & {
  /** The category that orders the table. Its value is the first one of `row.categories`. */
  readonly category: RankingTableCategory;
  readonly footer?: ReactNode;
};

const Row = ({
  row,
  category,
}: {
  readonly row: RankingTableRow;
  readonly category: RankingTableCategory;
}): ReactElement => {
  const value = row.categories[0] ?? null;
  return (
    <tr
      data-ranking-row=""
      className={cx(
        "group/row relative border-t border-border hover:bg-base-content/[0.025] max-lg:grid max-lg:grid-cols-[26px_minmax(0,1fr)_auto] max-lg:items-center",
        "max-lg:gap-x-1.5 max-lg:gap-y-[10px] max-lg:py-[14px] max-lg:first:border-t-transparent lg:h-[60px]",
      )}
    >
      <td className="font-mono text-xs font-medium leading-4 tabular-nums text-muted lg:text-[13px]">
        {row.rank}
      </td>
      <td className="min-w-0 lg:pr-4">
        {/* The date is in its own column, so the name keeps no space for it on a phone. */}
        <DomainLink row={{ ...row, scanned: null }} />
      </td>
      <td className="max-lg:col-[2/-1] max-lg:row-start-2">
        <span className="flex items-center gap-3">
          <span className="sr-only lg:hidden">{`${category.label}: `}</span>
          <span
            className={cx(
              "shrink-0 leading-6 tabular-nums",
              value === null
                ? "font-mono text-xs font-semibold text-muted"
                : "w-[34px] font-display text-xl font-extrabold text-base-content",
            )}
          >
            {value ?? <NotApplicable />}
          </span>
          <span
            aria-hidden="true"
            className={cx(
              "flex h-1.5 flex-1 overflow-hidden rounded-full bg-base-300 lg:max-w-[120px]",
              value === null && "hidden",
            )}
          >
            <span
              className={cx("block h-full rounded-full", categoryBars[category.slug])}
              style={{ width: `${value ?? 0}%` }}
            />
          </span>
        </span>
      </td>
      <td className="whitespace-nowrap max-lg:col-start-3 max-lg:row-start-1">
        <span className="flex items-center gap-2 text-[15px] font-semibold leading-5 text-base-content">
          <span>
            {row.score}
            <span className="ml-1 text-xs font-normal text-muted">/100</span>
          </span>
          <span
            title={row.gradeLabel}
            className={cx(
              "flex size-[22px] shrink-0 items-center justify-center rounded-full border font-display text-[11px] font-extrabold leading-3",
              (row.band === undefined ? neutralTone : bandTones[row.band]).box,
            )}
          >
            {row.grade}
          </span>
        </span>
      </td>
      <td className="whitespace-nowrap text-right font-mono text-[11px] uppercase leading-[14px] text-muted max-lg:sr-only">
        <ScanDate scanned={row.scanned} />
      </td>
    </tr>
  );
};

/**
 * The ranked websites in the order of one category. The category has the wide column, and the
 * overall score with its grade comes after it. WebMCP Audit uses it for the agent interfaces.
 */
export const CategoryRankingTable = ({
  id,
  caption,
  website,
  score,
  scanned,
  category,
  rows,
  footer,
  className,
}: CategoryRankingTableProps): ReactElement => (
  <div className={className}>
    <div className="rounded-[20px] border border-border bg-base-200 px-4 lg:px-6 lg:py-2">
      <table id={id} className="w-full border-collapse max-lg:relative max-lg:block lg:table-fixed">
        <caption className="sr-only">{caption}</caption>
        <thead className="hidden text-muted lg:table-header-group">
          <tr>
            <th scope="col" className={cx("w-12 py-4", headerText)}>
              <span aria-hidden="true">#</span>
              <span className="sr-only">{m.web_rank_86fad999()}</span>
            </th>
            <HeaderCell header={website} />
            <HeaderCell
              header={category}
              className="w-[216px] [&_a]:text-[var(--color-cat-protocols)]"
            />
            <HeaderCell header={score} className="w-[166px]" />
            <HeaderCell header={scanned} className="w-20 text-right" />
          </tr>
        </thead>
        <tbody className="max-lg:block">
          {rows.map((row) => (
            <Row key={`${row.rank} ${row.href}`} row={row} category={category} />
          ))}
        </tbody>
      </table>
    </div>
    {footer !== undefined && footer !== null && <div className="mt-4">{footer}</div>}
  </div>
);
