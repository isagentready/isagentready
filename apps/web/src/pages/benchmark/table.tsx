import type { ReactElement, ReactNode } from "react";
import { FOCUS } from "../compare/parts.tsx";
import { cx } from "../scan/cx.ts";

/** `plain` stands under a chart. `card` fills a card from edge to edge, and `dense` is lower. */
type Look = "plain" | "card" | "dense";

type Design = {
  readonly head: string;
  readonly headRow: string;
  readonly row: string;
  readonly cell: string;
  readonly name: string;
  readonly number: string;
};

const card: Design = {
  head: "px-1 first:pl-4 last:pr-4 sm:px-4 py-[10px] text-[11px] font-medium leading-[14px]",
  headRow: "",
  row: "border-t border-border",
  cell: "px-1 py-[10px] first:pl-4 last:pr-4 sm:px-4",
  name: "font-mono text-[13px] leading-4 break-words",
  number: "font-body text-sm leading-[18px]",
};

const designs: Readonly<Record<Look, Design>> = {
  plain: {
    head: "py-2 text-[10px] font-normal leading-3 tracking-[0.06em]",
    headRow: "border-b border-border",
    row: "border-b border-border last:border-b-0",
    cell: "py-2",
    name: "font-body text-sm font-medium leading-5",
    number: "font-mono text-[13px] leading-5",
  },
  card,
  dense: {
    ...card,
    head: "px-1 first:pl-4 last:pr-4 sm:px-4 py-2 text-[11px] font-medium leading-[14px]",
    cell: "px-1 py-[9px] first:pl-4 last:pr-4 sm:px-4",
  },
};

type DataRow = {
  readonly key: string;
  readonly cells: ReadonlyArray<ReactNode>;
};

/** A table with a name in the first column and a number in each other column. */
export const DataTable = ({
  look,
  label,
  columns,
  rows,
  total,
  className,
}: {
  readonly look: Look;
  readonly label: string;
  readonly columns: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<DataRow>;
  readonly total?: ReadonlyArray<string> | undefined;
  readonly className?: string | undefined;
}): ReactElement => {
  const design = designs[look];
  const align = (index: number): string => (index === 0 ? "text-left" : "text-right");
  return (
    <div
      data-research-table-scroll=""
      tabIndex={0}
      role="region"
      aria-label={label}
      className={cx("overflow-x-auto", FOCUS, className)}
    >
      <table data-research-table="" className="w-full border-collapse" aria-label={label}>
        <thead>
          <tr className={design.headRow}>
            {columns.map((column, index) => (
              <th
                key={column}
                scope="col"
                className={cx("font-mono uppercase text-muted", design.head, align(index))}
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className={design.row}>
              {row.cells.map((cell, index) => (
                <td
                  key={columns[index]}
                  className={cx(
                    "text-base-content",
                    design.cell,
                    index === 0 ? design.name : cx(design.number, "tabular-nums"),
                    align(index),
                  )}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {total !== undefined && (
          <tfoot>
            <tr className={cx(design.row, "bg-base-300")}>
              {total.map((cell, index) => (
                <td
                  key={columns[index]}
                  className={cx(
                    "font-body text-sm font-bold leading-[18px] tabular-nums text-base-content",
                    design.cell,
                    align(index),
                  )}
                >
                  {cell}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
};
