/**
 * The view model of the rankings pages: one value with every fact that a
 * view renders. The API Worker builds it (`build.ts`) and sends it as JSON;
 * the web app decodes it on the server and renders it. The page derives no
 * score, order, label, category or grade band of its own, so a new
 * methodology changes the data, not the page.
 *
 * The browser imports the types of this module only (`import type`), so the
 * schema stays out of the browser bundle.
 *
 * The labels of categories and industries are the English Gettext msgids of
 * the default domain; the web app translates them on the server. The names
 * of checkpoints are already in the locale of the request.
 *
 * Text from scanned sites (domains) is data. The page renders it as text.
 */
import * as Schema from "effect/Schema";

const Int = Schema.Int;

export const Sort = Schema.Literals(["score_desc", "score_asc", "domain", "newest"]);

/** The normalized parameters of the view. Port of the filters of `RankingsLive`. */
export const ViewParams = Schema.Struct({
  page: Int,
  sort: Sort,
  category: Schema.NullOr(Schema.String),
  grade: Schema.NullOr(Schema.String),
  search: Schema.String,
});
export type ViewParams = typeof ViewParams.Type;

/** A category of the methodology: the slug of the filter and the translated label. */
export const CategoryOption = Schema.Struct({
  slug: Schema.String,
  label: Schema.String,
});
export type CategoryOption = typeof CategoryOption.Type;

/**
 * A grade filter: a score range and its label from the grade bands of the
 * methodology (`A-B`, `C`, `D-F` today). `tone` is the score color.
 */
export const GradeOption = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  min: Int,
  max: Int,
  tone: Schema.Literals(["green", "orange", "red"]),
});
export type GradeOption = typeof GradeOption.Type;

export const IndustryOption = Schema.Struct({
  slug: Schema.String,
  label: Schema.String,
});
export type IndustryOption = typeof IndustryOption.Type;

export const Highlight = Schema.Struct({
  name: Schema.String,
  status: Schema.Literals(["pass", "fail", "partial", "skip"]),
  score: Int,
  maxScore: Int,
});
export type Highlight = typeof Highlight.Type;

/** A category of a row: the percentage, its grade and the highlighted checkpoints. */
export const RowCategory = Schema.Struct({
  slug: Schema.String,
  label: Schema.String,
  score: Int,
  weight: Int,
  grade: Schema.String,
  highlights: Schema.Array(Highlight),
});
export type RowCategory = typeof RowCategory.Type;

export const Row = Schema.Struct({
  rank: Int,
  /** The stored domain, for the link and the key. */
  domain: Schema.String,
  /** The domain as the page shows it (`visibleDomain`). */
  label: Schema.String,
  score: Int,
  grade: Schema.String,
  methodologyVersion: Schema.NullOr(Schema.String),
  /**
   * The completion time of the ranked scan, in milliseconds since the epoch (UTC). The key is
   * optional, so a web Worker of this version also reads a view of an older API Worker.
   */
  completedAt: Schema.optionalKey(Schema.NullOr(Int)),
  categories: Schema.Array(RowCategory),
});
export type Row = typeof Row.Type;

/** The statistics of the scope (all websites, or one industry). Port of `rankings_stats/1`. */
export const Stats = Schema.Struct({
  total: Int,
  average: Int,
  /** The websites in the green score band. */
  green: Int,
  /** The lowest score of the green band, for the text of the statistics. */
  greenMinimum: Int,
});
export type Stats = typeof Stats.Type;

/** The `ItemList` of the structured data: the first 10 websites by score. */
export const TopList = Schema.Struct({
  total: Int,
  domains: Schema.Array(Schema.String),
});
export type TopList = typeof TopList.Type;

export const RankingsView = Schema.Struct({
  industry: Schema.NullOr(IndustryOption),
  params: ViewParams,
  /** The category of a view without the parameter (`agent-interfaces` on webmcpaudit.com). */
  defaultCategory: Schema.NullOr(Schema.String),
  categories: Schema.Array(CategoryOption),
  grades: Schema.Array(GradeOption),
  industries: Schema.Array(IndustryOption),
  stats: Stats,
  total: Int,
  pages: Int,
  rows: Schema.Array(Row),
  topList: Schema.NullOr(TopList),
});
export type RankingsView = typeof RankingsView.Type;

/**
 * The live sections of the home page: the statistics of all ranked websites and the best
 * websites by score. Port of `load_home_data/0` of `HomeLive`.
 */
export const HomeView = Schema.Struct({
  stats: Stats,
  /** The headline categories in the order of the columns of a row. */
  categories: Schema.Array(CategoryOption),
  grades: Schema.Array(GradeOption),
  rows: Schema.Array(Row),
});
export type HomeView = typeof HomeView.Type;

export const UnrankedGroup = Schema.Literals(["not-measurable", "incomplete", "historical"]);
export type UnrankedGroup = typeof UnrankedGroup.Type;

export const UnrankedView = Schema.Struct({
  group: UnrankedGroup,
  page: Int,
  hasNext: Schema.Boolean,
  sites: Schema.Array(
    Schema.Struct({
      domain: Schema.String,
      scanId: Schema.String,
      reason: Schema.NullOr(Schema.String),
      methodologyVersion: Schema.NullOr(Schema.String),
    }),
  ),
});
export type UnrankedView = typeof UnrankedView.Type;
