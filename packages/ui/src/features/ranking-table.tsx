import { m } from "@isagentready/i18n";
import type { ReactElement, ReactNode } from "react";
import { CompanyBadge } from "../atoms/company-badge.tsx";
import { cx } from "../lib/cx.ts";
import type { HeadlineCategory, ScoreBand } from "../lib/helpers.tsx";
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
  /** The visible text of the narrow column. `label` is the accessible name. */
  readonly shortLabel: string;
};

export type RankingTableRow = {
  readonly rank: number;
  /** The domain as the page shows it. */
  readonly domain: string;
  readonly href: string;
  readonly score: number;
  readonly grade: string;
  /** The localized label of the grade, for example Agent-ready. */
  readonly gradeLabel: string;
  readonly band: ScoreBand | undefined;
  /** The percentage of each category of the header, in the same order. `null`: not applicable. */
  readonly categories: ReadonlyArray<number | null>;
  /** The scan date: the visible text and the ISO value of `<time>`. */
  readonly scanned: { readonly text: string; readonly dateTime: string } | null;
  /** The industry below the domain. A phone shows it in place of the scan date. */
  readonly industry?: string | null | undefined;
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
  /** A footer below the rows, for example the pagination. */
  readonly footer?: ReactNode;
  readonly className?: string | undefined;
};

type GradeTone = { readonly box: string; readonly letter: string };

const highTint: GradeTone = {
  box: "border-score-high bg-score-high-tint text-score-high-text",
  letter: "lg:bg-score-high lg:text-[#06231c]",
};
const midTint: GradeTone = {
  box: "border-score-mid bg-score-mid-tint text-score-mid-text",
  letter: "lg:bg-score-mid lg:text-[#06231c]",
};
const lowTint: GradeTone = {
  box: "border-score-low bg-score-low-tint text-score-low-text",
  letter: "lg:bg-score-low lg:text-[#2a0a06]",
};

/** Only the best and the worst grade have a solid fill. */
const gradeTones: Readonly<Record<string, GradeTone>> = {
  A: { box: "border-score-high bg-score-high text-[#06231c]", letter: "lg:bg-white/70" },
  B: highTint,
  C: midTint,
  D: lowTint,
  F: { box: "border-score-low bg-score-low text-[#2a0a06]", letter: "lg:bg-white/70" },
};

export const bandTones: Readonly<Record<ScoreBand, GradeTone>> = {
  green: highTint,
  orange: midTint,
  red: lowTint,
};

export const neutralTone: GradeTone = {
  box: "border-border bg-base-300 text-base-content",
  letter: "lg:bg-base-200",
};

const gradeTone = (grade: string, band: ScoreBand | undefined): GradeTone =>
  gradeTones[grade.slice(0, 1)] ?? (band === undefined ? neutralTone : bandTones[band]);

export const categoryBars: Readonly<Record<HeadlineCategory, string>> = {
  "access-discovery": "bg-cat-discovery",
  "readable-content": "bg-cat-semantics",
  interaction: "bg-cat-interaction",
  "agent-interfaces": "bg-cat-protocols",
};

const sortIcons: Readonly<Record<SortDirection, string>> = {
  ascending: "ph-caret-up-bold",
  descending: "ph-caret-down-bold",
};

export const headerText =
  "font-mono text-[10px] font-semibold leading-3 tracking-[0.08em] uppercase text-left";

const SortLink = ({
  header,
  text,
}: {
  readonly header: SortableHeader;
  readonly text: string;
}): ReactElement => (
  <Link
    href={header.href}
    {...(text === header.label ? {} : { "aria-label": header.label, title: header.label })}
    className={cx(
      "group/sort -my-1 inline-flex items-center gap-[5px] rounded-[4px] py-1 hover:text-base-content",
      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
      header.active === null ? "text-muted" : "text-base-content",
    )}
  >
    <span>{text}</span>
    <span
      aria-hidden="true"
      className={cx(
        "size-[10px] shrink-0",
        header.active === null
          ? "ph-caret-up-down opacity-0 group-hover/sort:opacity-70 group-focus-visible/sort:opacity-70"
          : sortIcons[header.active],
      )}
    />
  </Link>
);

export const HeaderCell = ({
  header,
  text = header.label,
  className,
}: {
  readonly header: SortableHeader;
  readonly text?: string | undefined;
  readonly className?: string | undefined;
}): ReactElement => (
  <th
    scope="col"
    aria-sort={header.active ?? undefined}
    className={cx("py-3", headerText, className)}
  >
    <SortLink header={header} text={text} />
  </th>
);

const Head = ({
  website,
  score,
  scanned,
  categories,
}: Pick<RankingTableProps, "website" | "score" | "scanned" | "categories">): ReactElement => (
  <thead className="hidden bg-base-300 text-muted lg:table-header-group">
    <tr>
      <th scope="col" className={cx("w-[68px] py-3 pl-6 xl:w-[88px]", headerText)}>
        <span aria-hidden="true">#</span>
        <span className="sr-only">{m.web_rank_86fad999()}</span>
      </th>
      <HeaderCell header={website} className="xl:w-[250px]" />
      <HeaderCell header={score} className="w-[84px]" />
      <th scope="col" className={cx("w-[122px] py-3 xl:w-[126px]", headerText)}>
        {m.web_grade_3f78665e()}
      </th>
      {categories.map((category) => (
        <HeaderCell
          key={category.slug}
          header={category}
          text={category.shortLabel}
          className="w-[94px] xl:w-[116px]"
        />
      ))}
      <HeaderCell header={scanned} className="w-[76px] xl:w-20" />
      <td className="w-[44px] xl:w-[60px]" />
    </tr>
  </thead>
);

/** The grade: a square tile on a phone, a pill with the label of the grade on a wide screen. */
const Grade = ({ row }: { readonly row: RankingTableRow }): ReactElement => {
  const tone = gradeTone(row.grade, row.band);
  return (
    <span
      className={cx(
        "inline-flex items-center border max-lg:size-7 max-lg:justify-center max-lg:rounded-[8px]",
        "lg:gap-[7px] lg:rounded-full lg:py-[3px] lg:pl-[3px] lg:pr-[10px]",
        tone.box,
      )}
    >
      <span
        className={cx(
          "font-display text-[15px] font-extrabold leading-[18px]",
          "lg:flex lg:size-5 lg:items-center lg:justify-center lg:rounded-full lg:text-[11px] lg:leading-none",
          tone.letter,
        )}
      >
        {row.grade}
      </span>
      <span className="whitespace-nowrap text-xs font-semibold leading-[14px] max-lg:sr-only">
        {row.gradeLabel}
      </span>
    </span>
  );
};

/** The text of a category that does not apply to the website. */
export const NotApplicable = (): ReactElement => (
  <>
    <span aria-hidden="true">{m.web_n_a_6ceeba9b()}</span>
    <span className="sr-only">{m.default_not_applicable_71bf4fd9()}</span>
  </>
);

/** The scan date, or a dash on a wide screen. */
export const ScanDate = ({ scanned }: Pick<RankingTableRow, "scanned">): ReactElement =>
  scanned === null ? (
    <span aria-hidden="true" className="max-lg:hidden">
      –
    </span>
  ) : (
    <time dateTime={scanned.dateTime}>{scanned.text}</time>
  );

/** A category: a thin bar on a phone, a bar with its value on a wide screen. */
const CategoryValue = ({
  value,
  category,
}: {
  readonly value: number | null;
  readonly category: RankingTableCategory;
}): ReactElement => (
  <span className="flex items-center lg:gap-[10px]">
    <span
      aria-hidden="true"
      className={cx(
        "flex h-1 flex-1 overflow-hidden rounded-full bg-base-300 lg:h-[5px] lg:max-w-10 xl:max-w-14",
        value === null && "lg:hidden",
      )}
    >
      <span
        className={cx("block h-full rounded-full", categoryBars[category.slug])}
        style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%` }}
      />
    </span>
    <span className="sr-only lg:hidden">{`${category.label}: `}</span>
    <span
      className={cx(
        "shrink-0 text-right font-mono text-xs font-semibold leading-[14px] tabular-nums max-lg:sr-only",
        // Without a bar, the text has the width of the bar, the gap and the number.
        value === null ? "w-[76px] text-muted xl:w-[92px]" : "w-[26px] text-base-content",
      )}
    >
      {value ?? <NotApplicable />}
    </span>
  </span>
);

const hasIndustry = ({ industry }: RankingTableRow): boolean =>
  industry !== null && industry !== undefined;

/** The link of a row. Its click area is the full row. */
export const DomainLink = ({ row }: { readonly row: RankingTableRow }): ReactElement => (
  <Link
    href={row.href}
    title={row.domain}
    className="flex min-w-0 items-center gap-3 rounded-[10px] after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
  >
    <CompanyBadge
      url={row.domain}
      name={row.domain}
      size="sm"
      className={cx(
        "!size-[34px] !rounded-[10px] border border-border !bg-base-100 !ring-0 lg:!size-8 lg:!rounded-[9px] lg:!bg-base-200",
        "[&>span]:font-display [&>span]:text-sm [&>span]:font-extrabold [&>span]:leading-[18px] [&>span]:text-base-content lg:[&>span]:leading-none",
      )}
    />
    <span className="flex min-w-0 flex-col gap-0.5">
      <span
        data-ranking-domain=""
        className={cx(
          "truncate text-[15px] font-semibold leading-[18px] text-base-content group-hover/row:text-primary lg:font-bold",
          !hasIndustry(row) && row.scanned !== null && "max-lg:pb-[14px]",
        )}
      >
        {row.domain}
      </span>
      {hasIndustry(row) && (
        <span className="truncate font-mono text-[10px] font-medium uppercase leading-3 tracking-[0.06em] text-muted">
          {row.industry}
        </span>
      )}
    </span>
  </Link>
);

/** The grid column of each category bar on a phone. */
const phoneColumns = [
  "max-lg:col-start-2",
  "max-lg:col-start-3",
  "max-lg:col-start-4",
  "max-lg:col-start-5",
];

// A phone shows each row as a grid: the rank, the website with its industry or scan date, the score and the
// grade on the first line, and the four category bars on the second line. The website, the score
// and the grade share one grid area.
const PHONE_LINE = "max-lg:col-[2/-1] max-lg:row-start-1";

const Row = ({
  row,
  categories,
}: {
  readonly row: RankingTableRow;
  readonly categories: ReadonlyArray<RankingTableCategory>;
}): ReactElement => (
  <tr
    data-ranking-row=""
    className={cx(
      "group/row relative border-border max-lg:grid max-lg:grid-cols-[26px_repeat(4,minmax(0,1fr))] max-lg:items-center",
      "max-lg:gap-x-1.5 max-lg:gap-y-[10px] max-lg:border-t max-lg:py-[14px] max-lg:first:border-t-transparent",
      "lg:h-[62px] lg:border-b lg:hover:bg-base-content/[0.025]",
    )}
  >
    <td
      className={cx(
        "font-mono text-xs font-semibold leading-4 tabular-nums max-lg:col-start-1 max-lg:row-start-1 max-lg:text-muted lg:py-[14px] lg:pl-6 lg:text-[13px]",
        row.rank <= 3 ? "lg:text-base-content" : "lg:font-medium lg:text-muted",
      )}
    >
      {row.rank}
    </td>
    <td className={cx(PHONE_LINE, "max-lg:pr-[92px] lg:py-[14px] lg:pr-2")}>
      <DomainLink row={row} />
    </td>
    <td className={cx(PHONE_LINE, "whitespace-nowrap max-lg:mr-10 max-lg:justify-self-end")}>
      <span className="font-display text-[22px] font-extrabold leading-7 tracking-[-0.02em] tabular-nums text-base-content lg:leading-none">
        {row.score}
      </span>
      <span className="ml-[3px] font-mono text-[10px] leading-3 text-muted max-lg:sr-only">
        /100
      </span>
    </td>
    <td className={cx(PHONE_LINE, "max-lg:justify-self-end")}>
      <Grade row={row} />
    </td>
    {categories.map((category, index) => (
      <td key={category.slug} className={cx("max-lg:row-start-2", phoneColumns[index])}>
        <CategoryValue value={row.categories[index] ?? null} category={category} />
      </td>
    ))}
    <td
      className={cx(
        PHONE_LINE,
        "whitespace-nowrap font-mono text-[10px] leading-3 tracking-[0.06em] uppercase text-muted max-lg:self-end max-lg:pl-[46px] max-lg:pb-px",
        "lg:text-[11px] lg:leading-[14px] lg:tracking-[0.04em]",
        hasIndustry(row) && "max-lg:sr-only",
      )}
    >
      <ScanDate scanned={row.scanned} />
    </td>
    <td className="pr-6 max-lg:hidden">
      <span
        aria-hidden="true"
        className="ph-caret-right-bold ml-auto mr-[2px] block size-3 text-[var(--field-border)]"
      />
    </td>
  </tr>
);

/**
 * The ranked websites as one dense table. Each column header that sorts is a link, so a sort
 * works without JavaScript. A phone shows each website as two lines without column headers: the
 * values keep their labels for assistive technology.
 */
export const RankingTable = ({
  id,
  caption,
  website,
  score,
  scanned,
  categories,
  rows,
  footer,
  className,
}: RankingTableProps): ReactElement => (
  <div
    className={cx(
      "lg:overflow-hidden lg:rounded-[20px] lg:border lg:border-border lg:bg-base-200",
      className,
    )}
  >
    <table
      id={id}
      className="w-full border-collapse max-lg:relative max-lg:block max-lg:rounded-[20px] max-lg:border max-lg:border-border max-lg:bg-base-200 max-lg:px-4 lg:table-fixed"
    >
      <caption className="sr-only">{caption}</caption>
      <Head website={website} score={score} scanned={scanned} categories={categories} />
      <tbody className="max-lg:block">
        {rows.map((row) => (
          <Row key={`${row.rank} ${row.href}`} row={row} categories={categories} />
        ))}
      </tbody>
    </table>
    {footer !== undefined && footer !== null && (
      <div className="max-lg:mt-4 lg:px-6 lg:py-4">{footer}</div>
    )}
  </div>
);
