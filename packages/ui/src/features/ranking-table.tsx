import { m } from "@isagentready/i18n";
import { Fragment, useId, useState, type ReactElement, type ReactNode } from "react";
import { CompanyBadge } from "../atoms/company-badge.tsx";
import { cx } from "../lib/cx.ts";
import { categoryBarBg, type HeadlineCategory, type ScoreBand } from "../lib/helpers.tsx";
import { Link } from "../lib/link.tsx";

/** The state of a sortable column: the direction of the active sort, or `null`. */
export type SortDirection = "ascending" | "descending";

/** The header of a sortable column: its label, the link of its sort and the active direction. */
export type SortableHeader = {
  readonly label: string;
  /** The link that sorts the table on this column. */
  readonly href: string;
  /** The direction when the table is sorted on this column, else `null`. */
  readonly active: SortDirection | null;
};

export type RankingTableCategory = SortableHeader & {
  readonly slug: HeadlineCategory;
};

export type RankingTableRow = {
  readonly rank: number;
  /** The domain as the page shows it. */
  readonly domain: string;
  readonly href: string;
  readonly score: number;
  readonly grade: string;
  readonly band: ScoreBand | undefined;
  /** The percentage of each category of the header, in the same order. `null`: not applicable. */
  readonly categories: ReadonlyArray<number | null>;
  /** The scan date: the visible text and the ISO value of `<time>`. */
  readonly scanned: { readonly text: string; readonly dateTime: string } | null;
};

export type RankingTableProps = {
  readonly id?: string | undefined;
  /** The caption for assistive technology. */
  readonly caption: string;
  readonly website: SortableHeader;
  readonly score: SortableHeader;
  readonly scanned: SortableHeader;
  readonly categories: ReadonlyArray<RankingTableCategory>;
  readonly rows: ReadonlyArray<RankingTableRow>;
  readonly className?: string | undefined;
};

const bandBars: Readonly<Record<ScoreBand, string>> = {
  green: "bg-success",
  orange: "bg-warning",
  red: "bg-error",
};

const bandGrades: Readonly<Record<ScoreBand, string>> = {
  green: "bg-success/12 text-success-strong",
  orange: "bg-warning/14 text-warning-strong",
  red: "bg-error/12 text-error-strong",
};

const sortIcons: Readonly<Record<SortDirection, string>> = {
  ascending: "ph-caret-up-bold",
  descending: "ph-caret-down-bold",
};

/** The `aria-sort` value of a header. Only the active column has one. */
const ariaSort = (header: SortableHeader): SortDirection | undefined => header.active ?? undefined;

/** The columns that a phone hides. The row disclosure shows their values. */
const WIDE = "hidden lg:table-cell";

const SortLink = ({
  header,
  align,
}: {
  readonly header: SortableHeader;
  readonly align: "start" | "end";
}): ReactElement => (
  <Link
    href={header.href}
    className={cx(
      "group/sort inline-flex items-center gap-1 rounded-md py-1 -my-1 hover:text-base-content",
      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
      align === "end" && "flex-row-reverse",
      header.active === null ? "text-base-content/70" : "text-base-content font-semibold",
    )}
  >
    <span>{header.label}</span>
    <span
      aria-hidden="true"
      className={cx(
        "size-3 shrink-0",
        header.active === null
          ? "ph-caret-up-down opacity-0 group-hover/sort:opacity-70 group-focus-visible/sort:opacity-70"
          : sortIcons[header.active],
      )}
    />
  </Link>
);

const HeaderCell = ({
  header,
  align = "start",
  className,
}: {
  readonly header: SortableHeader;
  readonly align?: "start" | "end" | undefined;
  readonly className?: string | undefined;
}): ReactElement => (
  <th
    scope="col"
    aria-sort={ariaSort(header)}
    className={cx(
      "px-2 py-2.5 font-medium sm:px-3",
      align === "end" ? "text-right" : "text-left",
      className,
    )}
  >
    <SortLink header={header} align={align} />
  </th>
);

/** The value of a category that does not apply: a dash, with the words for assistive technology. */
const NotApplicable = (): ReactElement => (
  <span className="text-base-content/65">
    <span aria-hidden="true">–</span>
    <span className="sr-only">{m.default_not_applicable_71bf4fd9()}</span>
  </span>
);

const GradePill = ({
  grade,
  band,
}: {
  readonly grade: string;
  readonly band: ScoreBand | undefined;
}): ReactElement => (
  <span
    className={cx(
      "inline-flex min-w-7 items-center justify-center rounded-md px-1.5 py-0.5 text-xs font-bold tabular-nums",
      band === undefined ? "bg-base-content/8 text-base-content" : bandGrades[band],
    )}
  >
    {grade}
  </span>
);

const ScoreValue = ({
  score,
  band,
}: {
  readonly score: number;
  readonly band: ScoreBand | undefined;
}): ReactElement => (
  <span className="inline-flex items-center justify-end gap-2">
    <span className="font-bold tabular-nums">{score}</span>
    <span
      aria-hidden="true"
      className="hidden sm:block h-1.5 w-11 overflow-hidden rounded-full bg-base-content/8"
    >
      <span
        className={cx(
          "block h-full rounded-full",
          band === undefined ? "bg-base-content/40" : bandBars[band],
        )}
        style={{ width: `${Math.max(0, Math.min(100, score))}%` }}
      />
    </span>
  </span>
);

const Scanned = ({ scanned }: { readonly scanned: RankingTableRow["scanned"] }): ReactNode =>
  scanned === null ? (
    <span aria-hidden="true">–</span>
  ) : (
    <time dateTime={scanned.dateTime}>{scanned.text}</time>
  );

/** The disclosure of a row on a phone: the category scores and the scan date. */
/**
 * Without JavaScript the toggle cannot work, so a phone shows each details row and no toggle.
 * The browser support of `scripting` is wide; an older browser shows the toggle.
 */
const NO_SCRIPT_SHOWN = "max-lg:[@media(scripting:none)]:table-row";
const NO_SCRIPT_HIDDEN = "[@media(scripting:none)]:hidden";

const RowDetails = ({
  id,
  open,
  row,
  categories,
  scannedLabel,
  span,
}: {
  readonly id: string;
  readonly open: boolean;
  readonly row: RankingTableRow;
  readonly categories: ReadonlyArray<RankingTableCategory>;
  readonly scannedLabel: string;
  readonly span: number;
}): ReactElement => (
  <tr
    id={id}
    className={open ? "table-row lg:hidden" : cx("hidden", NO_SCRIPT_SHOWN)}
    data-ranking-details={open ? "open" : "closed"}
  >
    <td colSpan={span} className="px-3 pb-3 pt-0">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-xl bg-base-content/[0.03] p-3 text-sm sm:grid-cols-4">
        {categories.map((category, index) => {
          const value = row.categories[index] ?? null;
          return (
            <div key={category.slug} className="flex min-w-0 flex-col gap-1">
              <dt className="truncate text-xs text-base-content/70">{category.label}</dt>
              <dd className="flex items-center gap-2">
                {value === null ? (
                  <NotApplicable />
                ) : (
                  <>
                    <span className="w-7 font-semibold tabular-nums">{value}</span>
                    <span
                      aria-hidden="true"
                      className="h-1 flex-1 overflow-hidden rounded-full bg-base-content/8"
                    >
                      <span
                        className={cx("block h-full rounded-full", categoryBarBg(category.slug))}
                        style={{ width: `${value}%` }}
                      />
                    </span>
                  </>
                )}
              </dd>
            </div>
          );
        })}
        <div className="col-span-2 flex items-center gap-2 text-xs text-base-content/70 sm:col-span-4">
          <dt>{scannedLabel}</dt>
          <dd>
            <Scanned scanned={row.scanned} />
          </dd>
        </div>
      </dl>
    </td>
  </tr>
);

const DetailsToggle = ({
  open,
  controls,
  domain,
  onToggle,
}: {
  readonly open: boolean;
  readonly controls: string;
  readonly domain: string;
  readonly onToggle: () => void;
}): ReactElement => (
  <button
    type="button"
    aria-expanded={open}
    aria-controls={controls}
    aria-label={m.web_category_scores_of_domain_8819f610({ domain })}
    onClick={onToggle}
    className={cx(
      "inline-flex size-9 items-center justify-center rounded-lg text-base-content/70 hover:bg-base-content/6 hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
      NO_SCRIPT_HIDDEN,
    )}
  >
    <span
      aria-hidden="true"
      className={cx(
        "ph-caret-down-bold size-4 transition-transform duration-200",
        open && "rotate-180",
      )}
    />
  </button>
);

const highlighted = "bg-base-content/[0.035]";

/**
 * The ranked websites as one dense table. Each column header that sorts is a link, so a sort
 * works without JavaScript. A phone shows the rank, the website, the score and the grade; a
 * button in each row opens the category scores.
 */
export const RankingTable = ({
  id,
  caption,
  website,
  score,
  scanned,
  categories,
  rows,
  className,
}: RankingTableProps): ReactElement => {
  // The open rows, by rank and link. A rank is unique on a page and a link can repeat; after a
  // sort, another website has the rank, so its row starts closed.
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const prefix = useId();
  const toggle = (key: string): void =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  const activeCategory = categories.findIndex((category) => category.active !== null);
  // Rank, website, score, grade, the categories, the scan date and the toggle of a phone.
  const span = 4 + categories.length + 2;
  return (
    <div className={cx("surface-default overflow-hidden", className)}>
      <table id={id} className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-xs text-base-content/70">
          <tr className="border-b border-base-content/8">
            <th scope="col" className="w-10 py-2.5 pl-3 pr-1 text-left font-medium sm:w-12 sm:pl-4">
              <span aria-hidden="true">#</span>
              <span className="sr-only">{m.web_rank_86fad999()}</span>
            </th>
            <HeaderCell header={website} />
            <HeaderCell header={score} align="end" />
            <th scope="col" className="px-2 py-2.5 text-center font-medium sm:px-3">
              {m.web_grade_3f78665e()}
            </th>
            {categories.map((category, index) => (
              <HeaderCell
                key={category.slug}
                header={category}
                align="end"
                className={cx(
                  WIDE,
                  "max-w-28 leading-tight",
                  index === activeCategory && highlighted,
                )}
              />
            ))}
            <HeaderCell header={scanned} align="end" className={cx(WIDE, "pr-4")} />
            <td className="w-11 pr-1 lg:hidden" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = `${row.rank} ${row.href}`;
            const detailsId = `${prefix}-details-${row.rank}`;
            const isOpen = open.has(key);
            return (
              <Fragment key={key}>
                <tr
                  data-ranking-row=""
                  className="border-t border-base-content/6 first:border-t-0 hover:bg-base-content/[0.025]"
                >
                  <td className="py-2 pl-3 pr-1 text-xs tabular-nums text-base-content/70 sm:pl-4">
                    {row.rank}
                  </td>
                  <td className="max-w-0 w-full px-2 py-1.5 sm:px-3 lg:w-auto lg:max-w-72">
                    <Link
                      href={row.href}
                      title={row.domain}
                      className="flex min-w-0 items-center gap-2.5 rounded-md font-semibold hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                    >
                      <CompanyBadge
                        url={row.domain}
                        name={row.domain}
                        size="xs"
                        className="max-sm:hidden"
                      />
                      <span className="truncate">{row.domain}</span>
                    </Link>
                  </td>
                  <td className="px-2 py-2 text-right sm:px-3">
                    <ScoreValue score={row.score} band={row.band} />
                  </td>
                  <td className="px-2 py-2 text-center sm:px-3">
                    <GradePill grade={row.grade} band={row.band} />
                  </td>
                  {categories.map((category, index) => {
                    const value = row.categories[index] ?? null;
                    return (
                      <td
                        key={category.slug}
                        className={cx(
                          WIDE,
                          "px-3 py-2 text-right tabular-nums",
                          index === activeCategory
                            ? cx(highlighted, "font-semibold")
                            : "text-base-content/80",
                        )}
                      >
                        {value === null ? <NotApplicable /> : value}
                      </td>
                    );
                  })}
                  <td
                    className={cx(
                      WIDE,
                      "whitespace-nowrap py-2 pl-3 pr-4 text-right text-xs text-base-content/70",
                    )}
                  >
                    <Scanned scanned={row.scanned} />
                  </td>
                  <td className="py-1 pr-1 text-right lg:hidden">
                    <DetailsToggle
                      open={isOpen}
                      controls={detailsId}
                      domain={row.domain}
                      onToggle={() => toggle(key)}
                    />
                  </td>
                </tr>
                {
                  <RowDetails
                    id={detailsId}
                    open={isOpen}
                    row={row}
                    categories={categories}
                    scannedLabel={scanned.label}
                    span={span}
                  />
                }
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
