/**
 * The SQL statements of one view of the public rankings pages, on the read
 * model of `0011_rankings_read_model.sql`. The module builds text and bound
 * values only, so the stack lane can run the same statements against D1 and
 * measure the rows that each one reads (`test/stack/rankings-cost.test.ts`).
 *
 * Every value from a request is a bound parameter. Only the names of sort
 * columns, which come from closed lists below, become SQL text.
 *
 * Cost rules (docs/architecture/rankings-pages.md):
 * - The totals and the statistics read `ranking_score_counts`: at most 101
 *   rows for one industry. A category total reads the same score range in `ranking_category_counts`.
 * - The page reads an index in the order of the sort: the offset plus the
 *   page size. A grade filter on a sort that is not by score reads more rows
 *   of the same index, up to the size of the industry.
 * - A search of three or more characters reads the websites of its rarest
 *   trigram, then checks each domain with `instr`. A search of one or two characters reads the domains that start
 *   with it.
 */

import * as Arr from "effect/Array";

/** A statement with positional (`?`) parameters. */
export interface PageStatement {
  readonly sql: string;
  readonly params: ReadonlyArray<string | number>;
}

/** The sort orders of the public rankings. Port of the sort values of `RankingsLive`. */
export type PageSort = "score_desc" | "score_asc" | "domain" | "newest";

/** The validated options of one rankings view. */
export interface PageQuery {
  /** The page number, from 1. The caller bounds it. */
  readonly page: number;
  readonly perPage: number;
  readonly sort: PageSort;
  /** A stored category id (`scan_categories.category`). It overrides `sort`, as in Phoenix. */
  readonly category: string | null;
  /** A stored industry name (`websites.category`). */
  readonly industry: string | null;
  /** The inclusive score range of the grade filter. */
  readonly scoreRange: readonly [number, number] | null;
  /** The normalized search text: lower case, without control characters. Empty: no search. */
  readonly search: string;
}

/** The statements of one view, in the order of the batch. */
export interface PageStatements {
  /** The ranked websites per score of the industry, or of all websites. */
  readonly scoreCounts: PageStatement;
  /** The number of matching websites for a search or a category. */
  readonly searchTotal: PageStatement | null;
  /**
   * The websites of the page, in order. `categories` is a JSON array of
   * `[category, score, max_score, weight, highlights]` by category id.
   * The verified headline supplies the category scores and checkpoint highlights.
   */
  readonly rows: PageStatement;
}

/** The shortest search that the trigram index serves. */
export const TRIGRAM_LENGTH = 3;

const ranked = `w.latest_ranked_scan_id IS NOT NULL AND w.latest_ranked_overall_score IS NOT NULL
    AND w.latest_ranked_inserted_at IS NOT NULL`;

/** One key of an order: a column expression and its direction. */
type OrderKey = readonly [expression: string, direction: "ASC" | "DESC"];

/** The order of each sort. Port of `ranking_website_sort/2`. */
const websiteOrder: Readonly<Record<PageSort, ReadonlyArray<OrderKey>>> = {
  score_desc: [
    ["w.latest_ranked_overall_score", "DESC"],
    ["w.latest_ranked_completed_at", "DESC"],
    ["w.latest_ranked_scan_id", "DESC"],
    ["w.domain", "ASC"],
  ],
  score_asc: [
    ["w.latest_ranked_overall_score", "ASC"],
    ["w.latest_ranked_completed_at", "DESC"],
    ["w.latest_ranked_scan_id", "DESC"],
    ["w.domain", "ASC"],
  ],
  domain: [["w.domain", "ASC"]],
  newest: [
    ["w.latest_ranked_completed_at", "DESC"],
    ["w.latest_ranked_scan_id", "DESC"],
    ["w.domain", "ASC"],
  ],
};

/** The order of the category sort. Port of `ranking_website_order/3`. */
const categoryOrder: ReadonlyArray<OrderKey> = [
  ["r.percentage", "DESC"],
  ["r.overall_score", "DESC"],
  ["r.completed_at", "DESC"],
  ["r.scan_id", "DESC"],
  ["r.domain", "ASC"],
];

/** The distinct trigrams of a text, by code point. */
export const trigrams = (text: string): ReadonlyArray<string> => {
  const points = Array.from(text);
  return points.length < TRIGRAM_LENGTH
    ? []
    : Arr.dedupe(
        Arr.makeBy(points.length - TRIGRAM_LENGTH + 1, (index) =>
          Arr.join(Arr.take(Arr.drop(points, index), TRIGRAM_LENGTH), ""),
        ),
      );
};

/** The highest code point. A prefix plus this character bounds the prefix range. */
const AFTER_PREFIX = "\u{10FFFF}";

interface Parts {
  readonly ctes: ReadonlyArray<string>;
  readonly cteParams: ReadonlyArray<string | number>;
  readonly from: string;
  readonly where: ReadonlyArray<string>;
  readonly whereParams: ReadonlyArray<string | number>;
  readonly order: ReadonlyArray<OrderKey>;
}

/** The search part: a CTE of candidate websites, or a prefix range. */
const searchParts = (
  search: string,
  trigramJson: string,
): Pick<Parts, "ctes" | "cteParams" | "where" | "whereParams"> & { readonly join: string } => {
  if (search === "") {
    return { ctes: [], cteParams: [], join: "", where: [], whereParams: [] };
  }
  if (Array.from(search).length < TRIGRAM_LENGTH) {
    return {
      ctes: [],
      cteParams: [],
      join: "",
      where: ["w.domain >= ? AND w.domain < ?"],
      whereParams: [search, `${search}${AFTER_PREFIX}`],
    };
  }
  return {
    ctes: [
      `query(trigram) AS (SELECT value FROM json_each(?))`,
      `rarest(trigram) AS (
        SELECT q.trigram FROM query AS q LEFT JOIN trigram_counts AS c ON c.trigram = q.trigram
        ORDER BY coalesce(c.websites, 0), q.trigram LIMIT 1)`,
      `candidates(website_id) AS (
        SELECT t.website_id FROM rarest AS x JOIN website_trigrams AS t ON t.trigram = x.trigram)`,
    ],
    cteParams: [trigramJson],
    join: "candidates AS cand CROSS JOIN ",
    // `instr` and not LIKE: D1 refuses a LIKE pattern over 50 bytes, and `instr` has no
    // wildcard to escape. Stored domains and the normalized search are lower case.
    where: ["instr(w.domain, ?) > 0"],
    whereParams: [search],
  };
};

/** One condition with its bound values. */
interface Condition {
  readonly where: ReadonlyArray<string>;
  readonly params: ReadonlyArray<string | number>;
}

const noCondition: Condition = { where: [], params: [] };

/** `column = ?` for a value, or no condition without one. */
const equals = (column: string, value: string | null): Condition =>
  value === null ? noCondition : { where: [`${column} = ?`], params: [value] };

/** `column BETWEEN ? AND ?` for a range, or no condition without one. */
const between = (column: string, range: PageQuery["scoreRange"]): Condition =>
  range === null
    ? noCondition
    : { where: [`${column} BETWEEN ? AND ?`], params: [range[0], range[1]] };

/** The tables of each source: the category sort reads its projection, each other sort `websites`. */
const sources = {
  category: {
    from: "ranked_category_scores AS r JOIN websites AS w ON w.id = r.website_id",
    fromCandidates: `websites AS w ON w.id = cand.website_id
            CROSS JOIN ranked_category_scores AS r ON r.website_id = w.id`,
    industry: "r.industry",
    score: "r.overall_score",
  },
  websites: {
    from: "websites AS w",
    fromCandidates: "websites AS w ON w.id = cand.website_id",
    industry: "w.category",
    score: "w.latest_ranked_overall_score",
  },
} as const;

const parts = (query: PageQuery, trigramJson: string): Parts => {
  const search = searchParts(query.search, trigramJson);
  const source = query.category === null ? sources.websites : sources.category;
  const conditions: ReadonlyArray<Condition> = [
    query.category === null
      ? { where: [ranked], params: [] }
      : equals("r.category", query.category),
    equals(source.industry, query.industry),
    between(source.score, query.scoreRange),
    { where: search.where, params: search.whereParams },
  ];
  return {
    ctes: search.ctes,
    cteParams: search.cteParams,
    from: search.join === "" ? source.from : `${search.join}${source.fromCandidates}`,
    where: Arr.flatMap(conditions, (condition) => condition.where),
    whereParams: Arr.flatMap(conditions, (condition) => condition.params),
    order: query.category === null ? websiteOrder[query.sort] : categoryOrder,
  };
};

const withClause = (ctes: ReadonlyArray<string>): string =>
  Arr.isReadonlyArrayEmpty(ctes) ? "" : `WITH ${Arr.join(ctes, ",\n  ")}\n`;

const orderBy = (keys: ReadonlyArray<OrderKey>): string =>
  Arr.join(
    Arr.map(keys, ([expression, direction]) => `${expression} ${direction}`),
    ", ",
  );

const where = (p: Parts): string => Arr.join(p.where, " AND ");

/**
 * The page subquery: the website id of each row of the page and the keys of
 * its order. The subquery reads only the sort index; the outer statement
 * joins the other tables for the rows of the page.
 */
const pageSelect = (p: Parts): string =>
  `SELECT w.id AS website_id, w.latest_ranked_scan_id AS scan_id, ${Arr.join(
    Arr.map(p.order, ([expression], index) => `${expression} AS k${index}`),
    ", ",
  )}
  FROM ${p.from}
  WHERE ${where(p)}
  ORDER BY ${orderBy(p.order)}
  LIMIT ? OFFSET ?`;

/** The order of the page rows in the outer statement. */
const pageOrder = (p: Parts): string =>
  orderBy(Arr.map(p.order, ([, direction], index): OrderKey => [`page.k${index}`, direction]));

const offset = (query: PageQuery): number => (query.page - 1) * query.perPage;

/**
 * The first domains of the default order (score, then completion time), for
 * the `ItemList` of the structured data. It reads `limit` rows of
 * `websites_rankings_score_desc_index`.
 */
export const topDomainsStatement = (limit: number): PageStatement => ({
  sql: `SELECT w.domain FROM websites AS w WHERE ${ranked}
  ORDER BY ${orderBy(websiteOrder.score_desc)} LIMIT ?`,
  params: [limit],
});

/**
 * The latest public results: ranked scans, and scans of websites that are not measurable.
 * Each branch reads `limit` rows of its completion time index.
 */
export const latestResultsStatement = (limit: number): PageStatement => ({
  sql: `SELECT domain, score, letter_grade, completed_at FROM (
    SELECT * FROM (
      SELECT w.domain, w.latest_ranked_overall_score AS score,
        s.ranking_letter_grade AS letter_grade, w.latest_ranked_completed_at AS completed_at
      FROM websites AS w JOIN scans AS s ON s.id = w.latest_ranked_scan_id
      WHERE ${ranked} AND w.latest_ranked_completed_at IS NOT NULL
      ORDER BY w.latest_ranked_completed_at DESC, w.latest_ranked_scan_id DESC LIMIT ?)
    UNION ALL
    SELECT * FROM (
      SELECT w.domain, NULL, NULL, u.completed_at
      FROM unranked_results AS u JOIN websites AS w ON w.id = u.website_id
      WHERE u.result_group = 'not-measurable' AND u.completed_at IS NOT NULL
      ORDER BY u.completed_at DESC, u.scan_id DESC LIMIT ?)
  ) ORDER BY completed_at DESC, domain LIMIT ?`,
  params: [limit, limit, limit],
});

/**
 * The websites with a completed scan per week in which the service first saw them, for the growth
 * line of the home page. It reads one row and one entry of `scans_completed_by_website` per
 * website (5 336 websites at the production count), because the table has no index on the time.
 */
export const websitesPerWeekStatement: PageStatement = {
  sql: `SELECT inserted_at / 604800000 AS week, count(*) AS websites FROM websites AS w
  WHERE EXISTS (SELECT 1 FROM scans AS s WHERE s.website_id = w.id AND s.status = 'completed')
  GROUP BY week ORDER BY week`,
  params: [],
};

/**
 * The ranked websites per industry. The key of `ranking_score_counts` starts with the industry, so
 * the statement reads at most 101 rows per industry. The empty industry holds the total.
 */
export const industryCountsStatement: PageStatement = {
  sql: `SELECT industry, sum(websites) AS websites FROM ranking_score_counts
  WHERE industry > '' AND websites > 0 GROUP BY industry`,
  params: [],
};

/** The websites without a rank per result group. It reads one index entry per website. */
export const unrankedCountsStatement: PageStatement = {
  sql: `SELECT result_group, count(*) AS websites FROM unranked_results GROUP BY result_group`,
  params: [],
};

/**
 * The rank of a ranked scan in the default order, the number of ranked websites and their median. It reads the
 * score counts and the websites with the same score. A scan that is not the ranked one gives no row.
 */
export const rankStatement = (scanId: string): PageStatement => ({
  sql: `SELECT 1
    + (SELECT coalesce(sum(c.websites), 0) FROM ranking_score_counts AS c
       WHERE c.industry = '' AND c.score > w.latest_ranked_overall_score)
    + (SELECT count(*) FROM websites AS o
       WHERE o.latest_ranked_scan_id IS NOT NULL AND o.latest_ranked_inserted_at IS NOT NULL
         AND o.latest_ranked_overall_score = w.latest_ranked_overall_score
         AND (o.latest_ranked_completed_at > w.latest_ranked_completed_at
           OR (o.latest_ranked_completed_at = w.latest_ranked_completed_at
             AND o.latest_ranked_scan_id > w.latest_ranked_scan_id))) AS rank,
    (SELECT coalesce(sum(websites), 0) FROM ranking_score_counts WHERE industry = '') AS total,
    (SELECT min(score) FROM (
       SELECT score, sum(websites) OVER (ORDER BY score) AS up_to, sum(websites) OVER () AS every
       FROM ranking_score_counts WHERE industry = '' AND websites > 0)
     WHERE up_to * 2 >= every) AS median
  FROM scans AS s JOIN websites AS w ON w.id = s.website_id
  WHERE s.id = ? AND w.latest_ranked_scan_id = s.id AND ${ranked}`,
  params: [scanId],
});

const filteredTotal = (query: PageQuery, p: Parts): PageStatement | null => {
  if (query.search !== "") {
    return {
      sql: `${withClause(p.ctes)}SELECT count(*) AS total FROM ${p.from} WHERE ${where(p)}`,
      params: [...p.cteParams, ...p.whereParams],
    };
  }
  if (query.category === null) return null;
  const [minimum, maximum] = query.scoreRange ?? [0, 100];
  return {
    sql: `SELECT coalesce(sum(websites), 0) AS total FROM ranking_category_counts
      WHERE category = ? AND industry = ? AND score BETWEEN ? AND ?`,
    params: [query.category, query.industry ?? "", minimum, maximum],
  };
};

/**
 * The statements of one rankings view. `trigramJson` is the JSON array of
 * `trigrams(query.search)`; the caller encodes it, so that an encoding
 * failure stays in its error channel.
 */
export const pageStatements = (query: PageQuery, trigramJson: string): PageStatements => {
  const p = parts(query, trigramJson);
  const paging = [query.perPage, offset(query)];
  const scoreCounts: PageStatement = {
    sql: `SELECT score, websites FROM ranking_score_counts WHERE industry = ? AND websites > 0
  ORDER BY score`,
    params: [query.industry ?? ""],
  };
  const searchTotal = filteredTotal(query, p);
  const rows: PageStatement = {
    sql: `${withClause([...p.ctes, `page AS MATERIALIZED (${pageSelect(p)})`])}SELECT w.domain,
    w.category AS industry, page.scan_id, w.latest_ranked_overall_score AS overall_score,
    s.ranking_letter_grade AS letter_grade, s.methodology_version, s.completed_at,
    (SELECT json_group_array(json_array(h.value ->> 'id', h.value ->> 'percentage',
       100, h.value ->> 'weight', json(coalesce(h.value -> 'highlights', '[]'))))
     FROM json_each(s.ranking_headline, '$.categories') AS h
     WHERE h.value ->> 'percentage' IS NOT NULL) AS categories
  FROM page
  CROSS JOIN websites AS w ON w.id = page.website_id
  CROSS JOIN scans AS s ON s.id = page.scan_id
  ORDER BY ${pageOrder(p)}`,
    params: [...p.cteParams, ...p.whereParams, ...paging],
  };
  return { scoreCounts, searchTotal, rows };
};
