import { m } from "@isagentready/i18n";
import { Fragment, type ReactElement, type ReactNode } from "react";

export type TableColumn<Row> = {
  readonly label?: string | undefined;
  readonly render: (row: Row) => ReactNode;
  /** The classes of the header cell and of each body cell of the column. */
  readonly className?: string | undefined;
};

export type TableProps<Row> = {
  readonly id: string;
  readonly rows: ReadonlyArray<Row>;
  readonly columns: ReadonlyArray<TableColumn<Row>>;
  /** The id of a row element. */
  readonly rowId?: ((row: Row) => string) | undefined;
  /** Called on a click on a cell of the row. */
  readonly onRowClick?: ((row: Row) => void) | undefined;
  /** The actions in the last column of each row. */
  readonly actions?: ReadonlyArray<(row: Row) => ReactNode> | undefined;
};

/** A table with generic styling. */
export const Table = <Row,>({
  id,
  rows,
  columns,
  rowId,
  onRowClick,
  actions = [],
}: TableProps<Row>): ReactElement => (
  <table className="table table-zebra">
    <thead>
      <tr>
        {columns.map((column, index) => (
          <th key={index} className={column.className}>
            {column.label}
          </th>
        ))}
        {actions.length > 0 && (
          <th>
            <span className="sr-only">{m.default_actions_1a9594f6()}</span>
          </th>
        )}
      </tr>
    </thead>
    <tbody id={id}>
      {rows.map((row, rowIndex) => (
        <tr key={rowId?.(row) ?? rowIndex} id={rowId?.(row)}>
          {columns.map((column, index) => (
            <td
              key={index}
              onClick={onRowClick === undefined ? undefined : () => onRowClick(row)}
              className={
                [column.className, onRowClick === undefined ? undefined : "hover:cursor-pointer"]
                  .filter((name) => name !== undefined)
                  .join(" ") || undefined
              }
            >
              {column.render(row)}
            </td>
          ))}
          {actions.length > 0 && (
            <td className="w-0 font-semibold">
              <div className="flex gap-4">
                {actions.map((action, index) => (
                  <Fragment key={index}>{action(row)}</Fragment>
                ))}
              </div>
            </td>
          )}
        </tr>
      ))}
    </tbody>
  </table>
);
