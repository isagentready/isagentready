/**
 * The columns and rows of the rankings table. Each sortable column header is a link with the
 * same parameters as the sort and category controls had, so each link of today keeps its result
 * set. The query orders by a category when the view has one; the other sorts apply without a
 * category.
 */
import { m } from "@isagentready/i18n";
import type { RankingsView } from "@isagentready/rankings-page/model";
import {
  type RankingsParams,
  type SortId,
  rankingsPath,
  withFilter,
} from "@isagentready/rankings-page/params";
import type {
  RankingTableCategory,
  RankingTableRow,
  SortableHeader,
  SortDirection,
} from "@isagentready/ui/features/ranking-table";
import { type HeadlineCategory, isHeadlineCategory } from "@isagentready/ui/helpers";
import { rankingBand } from "./ranking-colors.ts";
import type { SortChoice } from "./rankings-sort.ts";

/** The short text of the narrow category columns. */
const shortLabels: Readonly<Record<HeadlineCategory, () => string>> = {
  "access-discovery": m.web_access_94dc3a29,
  "readable-content": m.web_content_25617934,
  interaction: m.web_interact_86ec9e85,
  "agent-interfaces": m.web_interfaces_decba8a3,
};

const gradeLabels: Readonly<Record<string, () => string>> = {
  A: m.web_agent_ready_5a428846,
  B: m.web_strong_c70de34c,
  C: m.web_developing_9c26a914,
  D: m.web_weak_922ce3ef,
  F: m.web_not_ready_b7625e9b,
};

const gradeLabel = (grade: string): string => gradeLabels[grade.slice(0, 1)]?.() ?? grade;

type TableHeaders = {
  readonly website: SortableHeader;
  readonly score: SortableHeader;
  readonly scanned: SortableHeader;
  readonly categories: ReadonlyArray<RankingTableCategory>;
};

const pathOf = (locale: string, view: RankingsView, params: RankingsParams): string =>
  `/${locale}${rankingsPath(view.industry?.slug ?? null, params, view.defaultCategory)}`;

/**
 * The parameters of a change in the filter form. The query orders by a category when the view
 * has one. A sort choice removes the category, as the column headers do. The category choice
 * keeps the category and the sort.
 */
export const formFilter = (
  params: RankingsParams,
  change: Pick<RankingsParams, "search" | "grade"> & { readonly sort: SortChoice },
): RankingsParams => {
  const { search, grade } = change;
  const { sort, category } = change.sort;
  return category
    ? withFilter(params, { search, grade, sort })
    : withFilter(params, { search, grade, sort, category: null });
};

/** The sort of the view, when no category orders it. */
const activeSort = (view: RankingsView): SortId | null =>
  view.params.category === null ? view.params.sort : null;

/** A link that orders by a sort without a category. */
const sortPath = (locale: string, view: RankingsView, sort: SortId): string =>
  pathOf(locale, view, withFilter(view.params, { sort, category: null }));

const scoreHeader = (locale: string, view: RankingsView): SortableHeader => {
  const sort = activeSort(view);
  const active: SortDirection | null =
    sort === "score_desc" ? "descending" : sort === "score_asc" ? "ascending" : null;
  return {
    label: m.web_score_4785b26f(),
    // A second click on the active score column turns the order around.
    href: sortPath(locale, view, sort === "score_desc" ? "score_asc" : "score_desc"),
    active,
  };
};

/** The headers of the table, with the link and the state of each sort. */
export const tableHeaders = (locale: string, view: RankingsView): TableHeaders => {
  const sort = activeSort(view);
  return {
    website: {
      label: m.web_domain_24b258a7(),
      href: sortPath(locale, view, "domain"),
      active: sort === "domain" ? "ascending" : null,
    },
    score: scoreHeader(locale, view),
    scanned: {
      label: m.web_scanned_510fbf45(),
      href: sortPath(locale, view, "newest"),
      active: sort === "newest" ? "descending" : null,
    },
    categories: view.categories.flatMap((category): ReadonlyArray<RankingTableCategory> =>
      isHeadlineCategory(category.slug)
        ? [
            {
              slug: category.slug,
              label: category.label,
              shortLabel: shortLabels[category.slug](),
              href: pathOf(locale, view, withFilter(view.params, { category: category.slug })),
              active: view.params.category === category.slug ? "descending" : null,
            },
          ]
        : [],
    ),
  };
};

/**
 * The short month names of each locale. The page does not use `Intl` month names: the ICU data
 * of workerd and of a browser differ ("Sept" and "Sep"), and the hydration then fails.
 */
const monthNames: Readonly<Record<string, ReadonlyArray<string>>> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  nl: ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"],
};

/**
 * The scan date of a row: the UTC day, so the server and the browser give the same text. The
 * column is narrow, so the year is only in the ISO value.
 */
export const scannedDate = (
  locale: string,
  completedAt: number | null | undefined,
): RankingTableRow["scanned"] => {
  if (completedAt === null || completedAt === undefined) {
    return null;
  }
  const date = new Date(completedAt);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const month = (monthNames[locale] ?? monthNames["en"])?.[date.getUTCMonth()] ?? "";
  return {
    text: `${date.getUTCDate()} ${month}`,
    dateTime: date.toISOString().slice(0, 10),
  };
};

/** The rows of the table, with a value for each category column. */
export const tableRows = (
  locale: string,
  view: RankingsView,
  categories: ReadonlyArray<RankingTableCategory>,
): ReadonlyArray<RankingTableRow> =>
  view.rows.map((row) => ({
    rank: row.rank,
    domain: row.label,
    href: `/${locale}/scan/${encodeURIComponent(row.domain)}`,
    score: row.score,
    grade: row.grade,
    gradeLabel: gradeLabel(row.grade),
    band: rankingBand(row.score, view.grades),
    categories: categories.map(
      (column) => row.categories.find((category) => category.slug === column.slug)?.score ?? null,
    ),
    scanned: scannedDate(locale, row.completedAt),
    industry: row.industry ?? null,
  }));
