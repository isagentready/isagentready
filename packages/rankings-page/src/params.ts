/**
 * The query parameters of the rankings pages: their limits, their parsing
 * and the links of each filter, sort and page.
 *
 * The browser bundle imports this module for the links, so it does not
 * import Effect. Port of `RankingsLive.handle_params/3`, `parse_page/1` and
 * `build_params/2`.
 */

/** The rows of one page. Port of `@per_page`. */
export const PAGE_SIZE = 25;

/**
 * The last page that the rankings serve. A page reads the rows before it
 * from the sort index, so the offset bounds the cost of a view: 25 rows per
 * page, at most 10 000 rows. Phoenix allowed 10 000 pages.
 */
export const MAX_PAGE = 400;

/** The longest search, in characters. A domain has at most 253 characters. */
export const MAX_SEARCH_LENGTH = 100;

/** The longest raw value of a parameter that the web app forwards to the API. */
export const MAX_RAW_LENGTH = 400;

/** The sort orders, in the order of the sort menu. */
export const SORTS = ["score_desc", "score_asc", "domain", "newest"] as const;

export type SortId = (typeof SORTS)[number];

export const DEFAULT_SORT: SortId = "score_desc";

/** The normalized parameters of one rankings view. */
export interface RankingsParams {
  readonly page: number;
  readonly sort: SortId;
  /** A category slug of the view, or null for all categories. */
  readonly category: string | null;
  /** The id of a grade filter of the view, or null for all grades. */
  readonly grade: string | null;
  /** The normalized search, or "" for no search. */
  readonly search: string;
}

/** The raw parameters as the router gives them: a string, or nothing. */
export interface RawParams {
  readonly page?: string | undefined;
  readonly sort?: string | undefined;
  readonly category?: string | undefined;
  readonly grade?: string | undefined;
  readonly search?: string | undefined;
}

/** The query keys that the rankings pages read. Other keys do not change the view. */
export const PARAM_KEYS = ["category", "grade", "page", "search", "sort"] as const;

/** The value of a known key as a bounded string, or undefined. */
export const rawParam = (value: unknown): string | undefined =>
  typeof value === "string" ? value.slice(0, MAX_RAW_LENGTH) : undefined;

/**
 * `parse_page/1`: the leading digits of the value, when they are greater than
 * 0. Each other value is page 1. Phoenix gives the same page for `2abc`.
 */
export const parsePage = (value: string | undefined): number => {
  const digits = /^\+?(\d+)/u.exec(value ?? "")?.[1];
  if (digits === undefined) {
    return 1;
  }
  const page = Number(digits.length > 9 ? "999999999" : digits);
  return page > 0 ? page : 1;
};

/**
 * The search as the query uses it: Unicode NFC, lower case, without control,
 * format and other invisible characters (also right-to-left overrides),
 * trimmed, at most `MAX_SEARCH_LENGTH` characters. A domain never contains
 * these characters, so the removal changes no match.
 */
export const normalizeSearch = (value: string | undefined): string =>
  Array.from((value ?? "").normalize("NFC").replace(/\p{C}/gu, "").trim().toLowerCase())
    .slice(0, MAX_SEARCH_LENGTH)
    .join("")
    .trim();

/**
 * A stored domain as the page shows it: each control, format or other
 * invisible character (also a right-to-left override, which would show the
 * domain reversed) becomes U+FFFD. The domain validation of the scan API
 * never stores such a character; this guard keeps a spoofed row visible.
 */
export const visibleDomain = (domain: string): string => domain.replace(/\p{C}/gu, "\uFFFD");

const isSort = (value: string | undefined): value is SortId => SORTS.some((sort) => sort === value);

/** The choices that the view knows. They come from the data, not from this module. */
export interface ParamChoices {
  readonly categories: ReadonlyArray<string>;
  readonly grades: ReadonlyArray<string>;
  /** The category of a view without the parameter (`agent-interfaces` on webmcpaudit.com). */
  readonly defaultCategory: string | null;
}

/**
 * The parameters of a view. An unknown sort, category or grade gives the
 * default, as the queries of Phoenix do. Unlike Phoenix, the page then shows
 * and links the default too, so the controls show what the list shows.
 */
export const parseParams = (raw: RawParams, choices: ParamChoices): RankingsParams => {
  const category =
    raw.category === undefined
      ? choices.defaultCategory
      : raw.category === "all"
        ? null
        : raw.category;
  return {
    page: parsePage(raw.page),
    sort: isSort(raw.sort) ? raw.sort : DEFAULT_SORT,
    category: category !== null && choices.categories.includes(category) ? category : null,
    grade: raw.grade !== undefined && choices.grades.includes(raw.grade) ? raw.grade : null,
    search: normalizeSearch(raw.search),
  };
};

/**
 * The query string of a view, without the default values. The keys are in
 * alphabetical order, as `URI.encode_query/1` writes an Elixir map.
 */
export const queryString = (
  params: RankingsParams,
  defaultCategory: string | null = null,
): string => {
  const entries: ReadonlyArray<readonly [string, string | null]> = [
    ["category", params.category === defaultCategory ? null : (params.category ?? "all")],
    ["grade", params.grade],
    ["page", params.page === 1 ? null : String(params.page)],
    ["search", params.search === "" ? null : params.search],
    ["sort", params.sort === DEFAULT_SORT ? null : params.sort],
  ];
  const search = new URLSearchParams();
  for (const [key, value] of entries) {
    if (value !== null) {
      search.append(key, value);
    }
  }
  return search.toString();
};

/** The path of a rankings view without the locale: `/rankings[/<industry>][?<query>]`. */
export const rankingsPath = (
  industry: string | null,
  params: RankingsParams,
  defaultCategory: string | null = null,
): string => {
  const query = queryString(params, defaultCategory);
  return `/rankings${industry === null ? "" : `/${industry}`}${query === "" ? "" : `?${query}`}`;
};

/** The parameters of a link that changes one filter. A filter change goes to page 1. */
export const withFilter = (
  params: RankingsParams,
  change: Partial<Omit<RankingsParams, "page">>,
): RankingsParams => ({ ...params, ...change, page: 1 });

/** The number of pages of a total. */
export const pageCount = (total: number): number => Math.ceil(total / PAGE_SIZE);
