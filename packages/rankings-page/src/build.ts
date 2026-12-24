/**
 * Builds the view model of the rankings pages (`model.ts`) from the rows of
 * `Rankings.pageView`. Port of the derivations of `RankingsLive`,
 * `Scanning.rankings_stats/1` and `Scanning.format_categories_for_ui/1`.
 *
 * The module does no I/O. The API Worker resolves the parameters with
 * `resolveView`, runs the query and calls `buildView`.
 *
 * The categories, the grade filters and the score bands come from the
 * methodology data below and travel to the page in the view. The page has
 * no list of its own. docs/architecture/rankings-pages.md lists what changes
 * at the switch to the next methodology.
 */
import type {
  HomeActivity as HomeActivityRows,
  ListSizes,
  PageRow,
  PageView,
} from "@isagentready/db/Rankings";
import type { PageQuery } from "@isagentready/db/RankingsPageSql";
import { round } from "@isagentready/scanner/elixir";
import { currentGradeBands } from "@isagentready/scanner/current-version";
import { currentColourBands } from "@isagentready/scanner/score-colours";
import { headlineCategoryLabels, version202701 } from "@isagentready/scanner/methodology-2027-01";
import { gradeIn } from "@isagentready/scanner/headline-scoring";

/** The grade bands of the ranking: the bands of the current methodology version (D4, D5). */
const gradeBands = currentGradeBands;

const letterGrade = (score: number): string => gradeIn(gradeBands, score);
import {
  allIndustries,
  industryLabel,
  industryNameToSlugOf,
  industrySlugToName,
} from "@isagentready/scanner/taxonomy";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import type {
  CategoryOption,
  GradeMix,
  GradeOption,
  Highlight,
  HomeActivity,
  HomeView,
  IndustryOption,
  RankingsView,
  RowCategory,
} from "./model.ts";
import {
  MAX_PAGE,
  PAGE_SIZE,
  type RankingsParams,
  type RawParams,
  pageCount,
  parseParams,
  visibleDomain,
} from "./params.ts";

/** The number of websites in the `ItemList` of the structured data. */
export const TOP_LIST_SIZE = 10;

/** The number of websites in the top rankings of the home page (even for the two-column grid). */
export const HOME_TOP_COUNT = 6;

/**
 * The scored categories of the ranking methodology, as slugs of the filter,
 * in the order of the tabs. Port of `RankingsLive.categories/0`.
 */
const headlineCategories = Arr.map(version202701.categories, ({ id }) => ({
  id,
  slug: Str.replaceAll("_", "-")(id),
  label: headlineCategoryLabels[id],
}));
const rankingCategorySlugs = Arr.map(headlineCategories, ({ slug }) => slug);

/**
 * The score bands of the grade filter and of the score colors: the lowest
 * score of each band. Port of `RankingsLive.grade_filters/0` and
 * `Scanning.grade_range_bounds/1`. The grade letters of each band come from
 * the grade bands of the methodology.
 */
const scoreBands: ReadonlyArray<{
  readonly id: string;
  readonly min: number;
  readonly tone: GradeOption["tone"];
}> = [
  { id: "high", min: currentColourBands.high[0], tone: "green" },
  { id: "mid", min: currentColourBands.mid[0], tone: "orange" },
  { id: "low", min: currentColourBands.low[0], tone: "red" },
];

type Translate = (msgid: string) => string;

/**
 * The labels of the view are the English Gettext msgids of the default
 * domain. The web app translates them on the server (`localizeView` in
 * `apps/web/src/server/rankings-page.ts`), as the scanner contract asks:
 * the Worker holds no message catalog.
 */
const msgid: Translate = (text) => text;

/** The grade filters: one per score band, labelled with its grade letters. */
export const gradeOptions = (): ReadonlyArray<GradeOption> =>
  Arr.map(scoreBands, (band, index) => {
    const max = index === 0 ? 100 : (scoreBands[index - 1]?.min ?? 101) - 1;
    const letters = Arr.dedupe(
      Arr.flatMap(gradeBands, ([minimum, grade]) =>
        minimum >= band.min && minimum <= max ? [Str.replaceAll("+", "")(grade)] : [],
      ),
    );
    const first = Arr.head(letters);
    const last = Arr.last(letters);
    const label =
      Option.isSome(first) && Option.isSome(last) && first.value !== last.value
        ? `${first.value}-${last.value}`
        : Option.getOrElse(first, () => band.id);
    return { id: band.id, label, min: band.min, max, tone: band.tone };
  });

export const categoryOptions = (): ReadonlyArray<CategoryOption> =>
  Arr.map(headlineCategories, ({ slug, label }) => ({ slug, label }));

/**
 * The industries, sorted by their English label, with their size when the caller knows it. The web
 * app sorts them again after translation.
 */
export const industryOptions = (
  sizes: ListSizes["industries"] | null = null,
): ReadonlyArray<IndustryOption> =>
  Arr.map(allIndustries(msgid), ([slug, label]) => {
    if (sizes === null) return { slug, label };
    const size = Arr.findFirst(sizes, (row) => row.industry === industrySlugToName(slug));
    return { slug, label, websites: Option.isSome(size) ? size.value.websites : 0 };
  });

/** The label of a stored industry name. An unknown name has no label. */
const storedIndustryLabel = (name: string | null): string | null =>
  name === null ? null : industryLabel(industryNameToSlugOf(name), msgid);

/** An industry of the path, or `null` for an unknown slug. */
export const resolveIndustry = (
  slug: string,
): { readonly option: IndustryOption; readonly name: string } | null => {
  const name = industrySlugToName(slug);
  return name === null
    ? null
    : { option: { slug, label: industryLabel(slug, msgid) ?? name }, name };
};

/** What the Worker needs to run the query of a view. */
export interface ResolvedView {
  readonly params: RankingsParams;
  readonly query: PageQuery;
  /** The view asks for the `ItemList` of the structured data. */
  readonly topList: boolean;
}

/**
 * The parameters and the query of a view. A page after `MAX_PAGE` reads page
 * `MAX_PAGE + 1`, which has no rows; the page then answers 404.
 */
export const resolveView = (
  raw: RawParams,
  industryName: string | null,
  defaultCategory: string | null,
): ResolvedView => {
  const grades = gradeOptions();
  const params = parseParams(raw, {
    categories: rankingCategorySlugs,
    grades: Arr.map(grades, (grade) => grade.id),
    defaultCategory,
  });
  const grade = Arr.findFirst(grades, (option) => option.id === params.grade);
  return {
    params,
    query: {
      page: Math.min(params.page, MAX_PAGE + 1),
      perPage: PAGE_SIZE,
      sort: params.sort,
      category: Option.getOrNull(
        Option.map(
          Arr.findFirst(headlineCategories, ({ slug }) => slug === params.category),
          (category) => category.id,
        ),
      ),
      industry: industryName,
      scoreRange: Option.match(grade, {
        onNone: () => null,
        onSome: (option) => [option.min, option.max] as const,
      }),
      search: params.search,
    },
    topList: industryName === null,
  };
};

/** `category_percentage/2` of `Scanning`: the rounded percentage, 0 without a maximum. */
const percentage = (score: number, maxScore: number): number =>
  maxScore > 0 ? round((score / maxScore) * 100) : 0;

const bySlugOrder = Order.mapInput(Order.Number, (category: RowCategory) => {
  const index = rankingCategorySlugs.indexOf(category.slug);
  return index === -1 ? rankingCategorySlugs.length : index;
});

const rowCategories = (
  row: PageRow,
  translateText: Translate,
  checkpointName: (id: string) => string,
): ReadonlyArray<RowCategory> =>
  Arr.sort(
    Arr.flatMap(row.categories, (category): ReadonlyArray<RowCategory> => {
      const headline = Option.getOrUndefined(
        Arr.findFirst(headlineCategories, ({ id }) => id === category.category),
      );
      if (headline === undefined) {
        return [];
      }
      const score = percentage(category.score, category.maxScore);
      return [
        {
          slug: headline.slug,
          label: translateText(headline.label),
          score,
          weight: category.weight,
          grade: letterGrade(score),
          highlights: Arr.map(category.highlights, (highlight): Highlight => ({
            name: checkpointName(highlight.checkpointId),
            status: highlight.status,
            score: highlight.score,
            maxScore: highlight.maxScore,
          })),
        },
      ];
    }),
    // `@category_display_order`: the order of the tabs.
    bySlugOrder,
  );

/** The inputs of `buildView`. */
export interface BuildInput {
  readonly industry: IndustryOption | null;
  readonly resolved: ResolvedView;
  readonly defaultCategory: string | null;
  readonly data: PageView;
  /** The sizes of the other lists. The home page does not read them. */
  readonly sizes?: ListSizes | undefined;
  /** The translated name of a checkpoint id. */
  readonly checkpointName: (id: string) => string;
}

const sumWebsites = (counts: PageView["scoreCounts"], keep: (score: number) => boolean): number =>
  Arr.reduce(counts, 0, (sum, count) => (keep(count.score) ? sum + count.websites : sum));

/**
 * The query of the home page: the first `HOME_TOP_COUNT` websites by score over all industries.
 * It reads the score counts and the rows of 5 websites, not a full rankings page.
 */
export const homeQuery = (): PageQuery => ({
  ...resolveView({}, null, null).query,
  perPage: HOME_TOP_COUNT,
});

/** The number of latest results on the home page. */
export const HOME_LATEST_COUNT = 4;

/** The number of points of the growth line. */
const GROWTH_WEEKS = 12;

/**
 * The number of scanned websites at the end of each of the last weeks. A week without a new
 * website repeats the previous number.
 */
const growth = (weeks: HomeActivityRows["weeks"]): ReadonlyArray<number> => {
  const last = Arr.last(weeks);
  if (Option.isNone(last)) return [];
  const first = weeks[0]?.week ?? last.value.week;
  const start = Math.max(first, last.value.week - GROWTH_WEEKS + 1);
  return Arr.map(Arr.range(start, last.value.week), (week) =>
    Arr.reduce(weeks, 0, (sum, entry) => (entry.week <= week ? sum + entry.websites : sum)),
  );
};

/** The ranked websites per letter grade. */
const gradeMix = (scoreCounts: PageView["scoreCounts"]): GradeMix =>
  Arr.map(["F", "D", "C", "B", "A"], (grade) => ({
    grade,
    websites: sumWebsites(scoreCounts, (score) => letterGrade(score) === grade),
  }));

const homeActivity = (
  scoreCounts: PageView["scoreCounts"],
  average: number,
  { latest, weeks }: HomeActivityRows,
): HomeActivity => ({
  latest: Arr.map(latest, ({ domain, score, letterGrade: grade, completedAt }) => ({
    domain,
    label: visibleDomain(domain),
    result: score === null ? null : { score, grade: grade ?? letterGrade(score) },
    completedAt,
  })),
  scanned: Arr.reduce(weeks, 0, (sum, week) => sum + week.websites),
  growth: growth(weeks),
  averageGrade: letterGrade(average),
  distribution: gradeMix(scoreCounts),
});

/** The view model of the home page from the rows of `homeQuery` and `Rankings.homeActivity`. */
export const buildHomeView = (
  data: PageView,
  activity: HomeActivityRows,
  checkpointName: (id: string) => string,
): HomeView => {
  const view = buildView({
    industry: null,
    resolved: { ...resolveView({}, null, null), topList: false },
    defaultCategory: null,
    data,
    checkpointName,
  });
  return {
    stats: view.stats,
    categories: view.categories,
    grades: view.grades,
    rows: view.rows.slice(0, HOME_TOP_COUNT),
    activity: homeActivity(data.scoreCounts, view.stats.average, activity),
  };
};

/** The view model of one rankings view. */
export const buildView = (input: BuildInput): RankingsView => {
  const { data, resolved } = input;
  const grades = gradeOptions();
  const greenMinimum = Option.match(
    Arr.findFirst(grades, (grade) => grade.tone === "green"),
    { onNone: () => currentColourBands.high[0], onSome: (grade) => grade.min },
  );
  const scopeTotal = sumWebsites(data.scoreCounts, () => true);
  const scoreSum = Arr.reduce(
    data.scoreCounts,
    0,
    (sum, count) => sum + count.score * count.websites,
  );
  const range = resolved.query.scoreRange;
  const total =
    data.searchTotal ??
    (range === null
      ? scopeTotal
      : sumWebsites(data.scoreCounts, (score) => score >= range[0] && score <= range[1]));
  const offset = (resolved.query.page - 1) * PAGE_SIZE;
  return {
    industry: input.industry,
    params: resolved.params,
    defaultCategory: input.defaultCategory,
    categories: categoryOptions(),
    grades,
    industries: industryOptions(input.sizes?.industries),
    stats: {
      total: scopeTotal,
      average: scopeTotal === 0 ? 0 : round(scoreSum / scopeTotal),
      green: sumWebsites(data.scoreCounts, (score) => score >= greenMinimum),
      greenMinimum,
      gradeMix: gradeMix(data.scoreCounts),
    },
    total,
    pages: Math.min(pageCount(total), MAX_PAGE),
    rows: Arr.map(data.rows, (row, index) => ({
      rank: offset + index + 1,
      domain: row.domain,
      label: visibleDomain(row.domain),
      score: row.overallScore,
      grade: row.letterGrade ?? letterGrade(row.overallScore),
      methodologyVersion: row.methodologyVersion,
      completedAt: row.completedAt,
      industry: storedIndustryLabel(row.industry),
      categories: rowCategories(row, msgid, input.checkpointName),
    })),
    topList: resolved.topList ? { total: scopeTotal, domains: data.topDomains } : null,
    ...(input.sizes === undefined ? {} : { unranked: input.sizes.unranked }),
  };
};
