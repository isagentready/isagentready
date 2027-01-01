import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { QueryError } from "./Errors.ts";
import { Blob, JsonText, ScanCategoryRow, ScanCheckpointRow } from "./Rows.ts";
import {
  type PageQuery,
  type PageStatement,
  pageStatements,
  industryCountsStatement,
  latestResultsStatement,
  rankStatement,
  topDomainsStatement,
  trigrams,
  unrankedCountsStatement,
  websitesPerWeekStatement,
} from "./RankingsPageSql.ts";
import { makeDatabase, type DatabaseServices } from "./Sql.ts";

/** Rankings pages stop here, so the offset stays small. Port of `@max_ranking_page`. */
export const MAX_RANKING_PAGE = 10_000;

/** A category of the scanner, as stored in `scan_categories.category`. */
export type Category = ScanCategoryRow["category"];

/** The sort orders of the public rankings. */
export type RankingSort = "score_desc" | "score_asc" | "domain" | "newest";

/** The score ranges of the grade filter. Port of `grade_range_bounds/1`. */
export const GRADE_RANGES = {
  high: [70, 100],
  mid: [40, 69],
  low: [0, 39],
} as const;

export type GradeRange = keyof typeof GRADE_RANGES;

/** The score colours of a ranking: the inclusive score range of each colour band. */
export interface ColourBands {
  readonly high: readonly [number, number];
  readonly mid: readonly [number, number];
  readonly low: readonly [number, number];
}

/** The options of a rankings page. Port of the keyword options of `list_rankings/1`. */
export interface RankingOptions {
  readonly page?: number | undefined;
  readonly perPage?: number | undefined;
  /** Sort by the score of this category. It overrides `sort`. */
  readonly category?: Category | undefined;
  readonly sort?: RankingSort | undefined;
  readonly search?: string | undefined;
  readonly gradeRange?: GradeRange | undefined;
  readonly industry?: string | undefined;
  readonly rankNlOnly?: boolean | undefined;
  /**
   * The score colours of the ranking, from its methodology version. The
   * ranking scope (0013) decides which scans rank. Without colours, the grade
   * filter falls back to `GRADE_RANGES`.
   */
  readonly colours?: ColourBands | undefined;
}

/** One ranked website on a rankings page. */
export const RankingSummary = Schema.Struct({
  id: Schema.String,
  domain: Schema.String,
  methodology_version: Schema.NullOr(Schema.String),
  completed_at: Schema.NullOr(Schema.Int),
  ranking_overall_score: Schema.Int,
  ranking_letter_grade: Schema.String,
  ranking_profile_results: Schema.NullOr(JsonText),
  ranking_v1_profile_results: Schema.NullOr(JsonText),
  /** The SHA-256 of the R2 scan document, so a reader needs no second query. */
  document_sha256: Schema.NullOr(Blob),
});

export type RankingSummary = typeof RankingSummary.Type;

/** A page of results and the numbers of the pager. */
export interface RankingPage<A> {
  readonly entries: ReadonlyArray<A>;
  readonly total: number;
  readonly page: number;
  readonly perPage: number;
  readonly totalPages: number;
}

/** A highlighted checkpoint of a category on a rankings row. */
export interface RankingCheckpoint {
  readonly checkpointId: string;
  readonly status: ScanCheckpointRow["status"];
  readonly score: number;
  readonly maxScore: number;
}

/** A category of a rankings row, with its 4 most important checkpoints. */
export interface RankingCategory {
  readonly category: Category;
  readonly score: number;
  readonly maxScore: number;
  readonly weight: number;
  readonly checkpoints: ReadonlyArray<RankingCheckpoint>;
}

const CategoryRow = Schema.Struct({
  scan_id: Schema.String,
  category: ScanCategoryRow.fields.category,
  score: Schema.Int,
  max_score: Schema.Int,
  weight: Schema.Int,
  checkpoint_id: Schema.NullOr(Schema.String),
  checkpoint_status: Schema.NullOr(ScanCheckpointRow.fields.status),
  checkpoint_score: Schema.NullOr(Schema.Int),
  checkpoint_max_score: Schema.NullOr(Schema.Int),
});

const Stats = Schema.Struct({
  total: Schema.Int,
  avg_score: Schema.NullOr(Schema.Finite),
  green: Schema.NullOr(Schema.Int),
  orange: Schema.NullOr(Schema.Int),
  red: Schema.NullOr(Schema.Int),
});

const Count = Schema.Struct({ total: Schema.Int });

const Badge = Schema.Union([
  Schema.Struct({ outcome: Schema.Literals(["not-measurable", "incomplete", "unavailable"]) }),
  Schema.Struct({ score: Schema.Int, grade: Schema.String, domain: Schema.String }),
]);

/** The headline numbers of the rankings. Port of the result of `rankings_stats/1`. */
export interface RankingStats {
  readonly total: number;
  readonly avgScore: number;
  readonly green: number;
  readonly orange: number;
  readonly red: number;
}

/** One checkpoint of the highlights of a category on a rankings page. */
export interface PageHighlight {
  readonly checkpointId: string;
  readonly status: ScanCheckpointRow["status"];
  readonly score: number;
  readonly maxScore: number;
}

/** One category of a row of a rankings page. */
export interface PageCategory {
  readonly category: string;
  readonly score: number;
  readonly maxScore: number;
  readonly weight: number;
  readonly highlights: ReadonlyArray<PageHighlight>;
}

/** One ranked website of a rankings page. */
export interface PageRow {
  readonly domain: string;
  readonly scanId: string;
  readonly overallScore: number;
  readonly letterGrade: string | null;
  readonly methodologyVersion: string | null;
  readonly completedAt: number | null;
  /** The stored industry name, or `null` for a website without one. */
  readonly industry: string | null;
  readonly categories: ReadonlyArray<PageCategory>;
}

/** The data of one view of the rankings pages, from one D1 batch. */
export interface PageView {
  /** The ranked websites of the scope (all, or one industry) per score. */
  readonly scoreCounts: ReadonlyArray<{ readonly score: number; readonly websites: number }>;
  /** The number of websites that match the search, or `null` without a search. */
  readonly searchTotal: number | null;
  readonly rows: ReadonlyArray<PageRow>;
  /** The first domains of the default order, when the caller asked for them. */
  readonly topDomains: ReadonlyArray<string>;
}

/** A result set of websites without a current rank. */
export type UnrankedGroup = "not-measurable" | "incomplete" | "historical";

/** The sizes of the lists that the rankings pages link to. */
export interface ListSizes {
  /** The ranked websites per stored industry name. */
  readonly industries: ReadonlyArray<{ readonly industry: string; readonly websites: number }>;
  readonly unranked: Readonly<Record<UnrankedGroup, number>>;
}

/** The place of a ranked scan in the default order. */
export interface RankPosition {
  readonly rank: number;
  readonly total: number;
  /** The lower median score of the ranked websites. */
  readonly median: number;
}

/** One of the latest public results. A website that is not measurable has no score. */
export interface LatestResult {
  readonly domain: string;
  readonly score: number | null;
  readonly letterGrade: string | null;
  readonly completedAt: number;
}

/** The scan activity of the home page. */
export interface HomeActivity {
  readonly latest: ReadonlyArray<LatestResult>;
  /** The websites per week of their first scan, in order. `week` counts from the epoch. */
  readonly weeks: ReadonlyArray<{ readonly week: number; readonly websites: number }>;
}

const LatestResultRow = Schema.Struct({
  domain: Schema.String,
  score: Schema.NullOr(Schema.Int),
  letter_grade: Schema.NullOr(Schema.String),
  completed_at: Schema.Int,
});

const WeekCount = Schema.Struct({ week: Schema.Int, websites: Schema.Int });

const IndustryCount = Schema.Struct({ industry: Schema.String, websites: Schema.Int });

const UnrankedCount = Schema.Struct({
  result_group: Schema.Literals(["not-measurable", "incomplete", "historical"]),
  websites: Schema.Int,
});

const RankRow = Schema.Struct({ rank: Schema.Int, total: Schema.Int, median: Schema.Int });

const DomainRow = Schema.Struct({ domain: Schema.String });

const ScoreCount = Schema.Struct({ score: Schema.Int, websites: Schema.Int });

const Highlight = Schema.Tuple([
  Schema.String,
  ScanCheckpointRow.fields.status,
  Schema.Int,
  Schema.Int,
]);

const PageCategoryJson = Schema.Tuple([
  Schema.String,
  Schema.Int,
  Schema.Int,
  Schema.Int,
  Schema.Array(Highlight),
]);

const PageRowSchema = Schema.Struct({
  domain: Schema.String,
  industry: Schema.NullOr(Schema.String),
  scan_id: Schema.String,
  overall_score: Schema.Int,
  letter_grade: Schema.NullOr(Schema.String),
  methodology_version: Schema.NullOr(Schema.String),
  completed_at: Schema.NullOr(Schema.Int),
  categories: Schema.fromJsonString(Schema.Array(PageCategoryJson)),
});

/**
 * Groups the category rows of each scan. The rows come ordered by scan,
 * category and priority. Port of `ranking_categories/1`.
 */
const groupCategories = (
  rows: ReadonlyArray<typeof CategoryRow.Type>,
): ReadonlyMap<string, ReadonlyArray<RankingCategory>> => {
  const byScan = new Map<string, Map<Category, RankingCategory>>();
  for (const row of rows) {
    const categories = byScan.get(row.scan_id) ?? new Map<Category, RankingCategory>();
    byScan.set(row.scan_id, categories);
    const current = categories.get(row.category) ?? {
      category: row.category,
      score: row.score,
      maxScore: row.max_score,
      weight: row.weight,
      checkpoints: [],
    };
    categories.set(
      row.category,
      row.checkpoint_id === null || row.checkpoint_status === null
        ? current
        : {
            ...current,
            checkpoints: [
              ...current.checkpoints,
              {
                checkpointId: row.checkpoint_id,
                status: row.checkpoint_status,
                score: row.checkpoint_score ?? 0,
                maxScore: row.checkpoint_max_score ?? 0,
              },
            ],
          },
    );
  }
  return new Map(
    Arr.map([...byScan], ([scanId, categories]) => [scanId, [...categories.values()]]),
  );
};

const make = Effect.gen(function* () {
  const db = yield* makeDatabase;
  const { sql } = db;

  // Port of `rankings_filter_search/2`: a substring without regard to ASCII case.
  // `instr` and not LIKE: D1 refuses a LIKE pattern over 50 bytes, and `instr`
  // has no wildcard to escape.
  const searchClause = (search: string | undefined) =>
    search === undefined || search === ""
      ? []
      : [sql`instr(lower(w.domain), lower(${search})) > 0`];

  const rangeClause = (options: RankingOptions) => {
    const bands = options.colours ?? GRADE_RANGES;
    const range = options.gradeRange === undefined ? undefined : bands[options.gradeRange];
    return range === undefined
      ? []
      : [sql`w.latest_ranked_overall_score BETWEEN ${range[0]} AND ${range[1]}`];
  };

  /** The optional clauses of the ranking filter: each option adds one clause. */
  const optionalFilters = (options: RankingOptions) => [
    ...searchClause(options.search),
    ...rangeClause(options),
    ...(options.industry === undefined ? [] : [sql`w.category = ${options.industry}`]),
    ...(options.rankNlOnly === true ? [sql`w.rank_nl IS NOT NULL`] : []),
  ];

  /** The WHERE clause of `ranking_websites_query/1`. */
  const filters = (options: RankingOptions) =>
    sql.and([
      sql`w.latest_ranked_scan_id IS NOT NULL`,
      sql`w.latest_ranked_overall_score IS NOT NULL`,
      sql`w.latest_ranked_inserted_at IS NOT NULL`,
      ...optionalFilters(options),
    ]);

  /**
   * The order of `ranking_website_order/3`. The projection columns of
   * `websites` equal the columns of the ranked scan, so one order serves
   * the website page and the scan rows.
   */
  const order = (options: RankingOptions) => {
    if (options.category !== undefined) {
      return sql`CASE WHEN c.max_score > 0 THEN c.score * 100.0 / c.max_score ELSE 0 END DESC,
        w.latest_ranked_overall_score DESC, w.latest_ranked_completed_at DESC NULLS LAST,
        w.latest_ranked_scan_id DESC, w.domain`;
    }
    switch (options.sort ?? "score_desc") {
      case "score_asc":
        return sql`w.latest_ranked_overall_score ASC, w.latest_ranked_completed_at DESC NULLS LAST,
          w.latest_ranked_scan_id DESC, w.domain`;
      case "domain":
        return sql`w.domain`;
      case "newest":
        return sql`w.latest_ranked_completed_at DESC NULLS LAST, w.latest_ranked_scan_id DESC, w.domain`;
      case "score_desc":
        return sql`w.latest_ranked_overall_score DESC, w.latest_ranked_completed_at DESC NULLS LAST,
          w.latest_ranked_scan_id DESC, w.domain`;
    }
  };

  const categoryJoin = (options: RankingOptions) =>
    options.category === undefined
      ? sql``
      : sql`LEFT JOIN scan_categories AS c
          ON c.scan_id = w.latest_ranked_scan_id AND c.category = ${options.category}`;

  /**
   * One page of ranked websites. Port of `list_ranking_summaries/1` and
   * `list_rankings/1`. Every completed scan has the current projection
   * version, so the port reads the stored projection only.
   */
  const summaries = (
    options: RankingOptions = {},
  ): Effect.Effect<RankingPage<RankingSummary>, QueryError> =>
    Effect.gen(function* () {
      const page = Math.max(1, Math.min(options.page ?? 1, MAX_RANKING_PAGE));
      const perPage = options.perPage ?? 25;
      const results = yield* db.batch("rankings.summaries", [
        sql`SELECT count(*) AS total FROM websites AS w WHERE ${filters(options)}`,
        sql`SELECT s.id, w.domain, s.methodology_version, s.completed_at, s.ranking_overall_score,
              s.ranking_letter_grade, s.ranking_profile_results, s.ranking_v1_profile_results,
              s.document_sha256
            FROM websites AS w
            JOIN scans AS s ON s.id = w.latest_ranked_scan_id AND s.website_id = w.id
            ${categoryJoin(options)}
            WHERE ${filters(options)} AND s.status = 'completed'
              AND s.ranking_overall_score IS NOT NULL
            ORDER BY ${order(options)}
            LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`,
      ]);
      const total = Option.match(
        Arr.head(yield* db.decodeAll("rankings.count", Count, results[0])),
        { onNone: () => 0, onSome: (row) => row.total },
      );
      const entries = yield* db.decodeAll("rankings.summaries", RankingSummary, results[1]);
      return {
        entries,
        total,
        page,
        perPage,
        totalPages: total > 0 ? Math.ceil(total / perPage) : 0,
      };
    });

  /**
   * The categories and the 4 most important checkpoints of each scan, in one
   * statement. Port of `ranking_categories_by_scan/1` (`04_rankings_rows.sql`).
   */
  const categoriesByScan = (
    scanIds: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyMap<string, ReadonlyArray<RankingCategory>>, QueryError> =>
    Effect.gen(function* () {
      if (Arr.isReadonlyArrayEmpty(scanIds)) {
        return new Map();
      }
      const ids = yield* db.json(scanIds);
      const rows = yield* db.all(
        "rankings.categoriesByScan",
        CategoryRow,
        sql`WITH page(scan_id) AS (SELECT value FROM json_each(${ids})),
            ranked AS (
              SELECT c.scan_id, c.category, c.checkpoint_id, c.status, c.score, c.max_score,
                row_number() OVER (
                  PARTITION BY c.scan_id, c.category
                  ORDER BY CASE c.status WHEN 'fail' THEN 0 WHEN 'partial' THEN 1
                    WHEN 'pass' THEN 2 ELSE 3 END, c.max_score DESC, c.checkpoint_id
                ) AS priority
              FROM scan_checkpoints AS c
              WHERE c.scan_id IN (SELECT scan_id FROM page)
            )
            SELECT cat.scan_id, cat.category, cat.score, cat.max_score, cat.weight,
              r.checkpoint_id, r.status AS checkpoint_status, r.score AS checkpoint_score,
              r.max_score AS checkpoint_max_score
            FROM scan_categories AS cat
            LEFT JOIN ranked AS r
              ON r.scan_id = cat.scan_id AND r.category = cat.category AND r.priority <= 4
            WHERE cat.scan_id IN (SELECT scan_id FROM page)
            ORDER BY cat.scan_id, cat.category, r.priority`,
      );
      return groupCategories(rows);
    });

  /** A rankings page with the categories of each row. Port of `list_ranking_rows/1`. */
  const rows = (
    options: RankingOptions = {},
  ): Effect.Effect<
    RankingPage<RankingSummary & { readonly categories: ReadonlyArray<RankingCategory> }>,
    QueryError
  > =>
    Effect.gen(function* () {
      const page = yield* summaries(options);
      const categories = yield* categoriesByScan(Arr.map(page.entries, (entry) => entry.id));
      return {
        ...page,
        entries: Arr.map(page.entries, (entry) => ({
          ...entry,
          categories: categories.get(entry.id) ?? [],
        })),
      };
    });

  /**
   * Port of `rankings_stats/1`. The average is rounded, as in Elixir. The
   * caller gives the score colours of the ranking. Reads `ranking_score_counts`
   * (at most 101 rows per industry) instead of scanning `websites`.
   */
  const stats = (
    colours: ColourBands,
    industry?: string,
  ): Effect.Effect<RankingStats, QueryError> =>
    Effect.gen(function* () {
      if (industry === "") {
        return { total: 0, avgScore: 0, green: 0, orange: 0, red: 0 };
      }
      const row = yield* db.first(
        "rankings.stats",
        Stats,
        sql`SELECT coalesce(sum(websites), 0) AS total,
              CASE WHEN coalesce(sum(websites), 0) > 0
                THEN sum(score * websites) * 1.0 / sum(websites)
                ELSE NULL END AS avg_score,
              coalesce(sum(CASE WHEN score >= ${colours.high[0]} THEN websites ELSE 0 END), 0) AS green,
              coalesce(sum(CASE WHEN score >= ${colours.mid[0]} AND score < ${colours.high[0]}
                THEN websites ELSE 0 END), 0) AS orange,
              coalesce(sum(CASE WHEN score < ${colours.mid[0]} THEN websites ELSE 0 END), 0) AS red
            FROM ranking_score_counts WHERE industry = ${industry ?? ""}`,
      );
      return Option.match(row, {
        onNone: () => ({ total: 0, avgScore: 0, green: 0, orange: 0, red: 0 }),
        onSome: (value) => ({
          total: value.total,
          avgScore: value.avg_score === null ? 0 : Math.round(value.avg_score),
          green: value.green ?? 0,
          orange: value.orange ?? 0,
          red: value.red ?? 0,
        }),
      });
    });

  /** Port of `count_ranked_websites/0`. Reads `ranking_score_counts` (at most 101 rows). */
  const countRanked: Effect.Effect<number, QueryError> = Effect.map(
    db.first(
      "rankings.countRanked",
      Count,
      sql`SELECT coalesce(sum(websites), 0) AS total FROM ranking_score_counts WHERE industry = ''`,
    ),
    Option.match({ onNone: () => 0, onSome: (row) => row.total }),
  );

  /**
   * The badge of a ranked domain. The caller normalizes the domain.
   * Port of `fetch_ranked_badge/1`.
   */
  const badge = (domain: string) =>
    db.first(
      "rankings.badge",
      Badge,
      sql`SELECT w.domain, s.ranking_overall_score AS score, s.ranking_letter_grade AS grade,
            CASE WHEN s.methodology_version = '2027-01' AND
              (w.latest_ranked_scan_id IS NOT s.id OR s.ranking_letter_grade IS NULL)
              THEN coalesce(r.result_group, 'unavailable') END AS outcome
          FROM websites AS w JOIN scans AS s ON s.id = (
            SELECT latest.id FROM scans AS latest
            WHERE latest.website_id = w.id AND latest.status = 'completed'
            ORDER BY latest.completed_at DESC, latest.inserted_at DESC, latest.id DESC LIMIT 1
          )
          LEFT JOIN unranked_results AS r ON r.website_id = w.id
          WHERE w.domain = ${domain} AND (s.methodology_version = '2027-01' OR
            (s.ranking_overall_score IS NOT NULL AND s.ranking_letter_grade IS NOT NULL))`,
    );

  const unranked = (group: UnrankedGroup, limit: number, offset: number) =>
    db.all(
      "rankings.unranked",
      Schema.Struct({
        domain: Schema.String,
        scanId: Schema.String,
        reason: Schema.NullOr(Schema.String),
        methodologyVersion: Schema.NullOr(Schema.String),
        completedAt: Schema.NullOr(Schema.Int),
      }),
      sql`SELECT w.domain, r.scan_id AS scanId, r.reason, r.methodology_version AS methodologyVersion,
            r.completed_at AS completedAt
          FROM unranked_results AS r JOIN websites AS w ON w.id = r.website_id
          WHERE r.result_group = ${group} ORDER BY r.completed_at DESC, r.scan_id DESC
          LIMIT ${limit} OFFSET ${offset}`,
    );

  const unsafe = (statement: PageStatement) =>
    sql.unsafe<Readonly<Record<string, unknown>>>(statement.sql, statement.params);

  /**
   * One view of the rankings pages in one D1 batch: the score counts of the
   * scope, the search total and the rows of the page. The statements read
   * the projections of `0011_rankings_read_model.sql`; `RankingsPageSql.ts`
   * states the cost of each one.
   */
  const pageView = (query: PageQuery, topDomains = 0): Effect.Effect<PageView, QueryError> =>
    Effect.gen(function* () {
      const statements = pageStatements(query, yield* db.json(trigrams(query.search)));
      const search = statements.searchTotal;
      const top = topDomains > 0 ? topDomainsStatement(topDomains) : null;
      const results = yield* db.batch("rankings.pageView", [
        unsafe(statements.scoreCounts),
        unsafe(statements.rows),
        ...(search === null ? [] : [unsafe(search)]),
        ...(top === null ? [] : [unsafe(top)]),
      ]);
      const scoreCounts = yield* db.decodeAll("rankings.pageView", ScoreCount, results[0]);
      const rows = yield* db.decodeAll("rankings.pageView", PageRowSchema, results[1]);
      const searchTotal =
        search === null
          ? null
          : (yield* db.decodeOne("rankings.pageView", Count, results[2])).total;
      const domains =
        top === null
          ? []
          : yield* db.decodeAll("rankings.pageView", DomainRow, results[search === null ? 2 : 3]);
      return {
        scoreCounts,
        searchTotal,
        topDomains: Arr.map(domains, (row) => row.domain),
        rows: Arr.map(rows, (row) => ({
          domain: row.domain,
          industry: row.industry,
          scanId: row.scan_id,
          overallScore: row.overall_score,
          letterGrade: row.letter_grade,
          methodologyVersion: row.methodology_version,
          completedAt: row.completed_at,
          categories: Arr.map(
            row.categories,
            ([category, score, maxScore, weight, highlights]) => ({
              category,
              score,
              maxScore,
              weight,
              highlights: Arr.map(highlights, ([checkpointId, status, pointScore, pointMax]) => ({
                checkpointId,
                status,
                score: pointScore,
                maxScore: pointMax,
              })),
            }),
          ),
        })),
      };
    });

  /** The sizes of the industries and of the lists without a rank, in one batch. */
  const listSizes: Effect.Effect<ListSizes, QueryError> = Effect.gen(function* () {
    const results = yield* db.batch("rankings.listSizes", [
      unsafe(industryCountsStatement),
      unsafe(unrankedCountsStatement),
    ]);
    const industries = yield* db.decodeAll("rankings.listSizes", IndustryCount, results[0]);
    const groups = yield* db.decodeAll("rankings.listSizes", UnrankedCount, results[1]);
    const size = (group: UnrankedGroup): number =>
      Option.match(
        Arr.findFirst(groups, (row) => row.result_group === group),
        { onNone: () => 0, onSome: (row) => row.websites },
      );
    return {
      industries,
      unranked: {
        "not-measurable": size("not-measurable"),
        incomplete: size("incomplete"),
        historical: size("historical"),
      },
    };
  });

  /** The place of a scan in the rankings. None for a scan that is not the ranked one. */
  const rankOf = (scanId: string): Effect.Effect<Option.Option<RankPosition>, QueryError> =>
    db.first("rankings.rankOf", RankRow, unsafe(rankStatement(scanId)));

  /** The latest public results and the growth of the scanned websites, in one batch. */
  const homeActivity = (limit: number): Effect.Effect<HomeActivity, QueryError> =>
    Effect.gen(function* () {
      const results = yield* db.batch("rankings.homeActivity", [
        unsafe(latestResultsStatement(limit)),
        unsafe(websitesPerWeekStatement),
      ]);
      const latest = yield* db.decodeAll("rankings.homeActivity", LatestResultRow, results[0]);
      const weeks = yield* db.decodeAll("rankings.homeActivity", WeekCount, results[1]);
      return {
        latest: Arr.map(latest, (row) => ({
          domain: row.domain,
          score: row.score,
          letterGrade: row.letter_grade,
          completedAt: row.completed_at,
        })),
        weeks,
      };
    });

  return {
    summaries,
    rows,
    categoriesByScan,
    stats,
    countRanked,
    badge,
    pageView,
    homeActivity,
    listSizes,
    rankOf,
    unranked,
  } as const;
});

/** The public rankings. Port of the ranking functions of `Isagentready.Scanning`. */
export class Rankings extends Context.Service<Rankings, Effect.Success<typeof make>>()(
  "@isagentready/db/Rankings",
) {
  static readonly layer: Layer.Layer<Rankings, never, DatabaseServices> = Layer.effect(
    Rankings,
    make,
  );
}
