import type { RankingsView } from "@isagentready/rankings-page/model";
import { type RankingsParams, rankingsPath } from "@isagentready/rankings-page/params";

/** The locale path of a view of a given industry and filter params. */
export const pathForIndustry = (
  locale: string,
  industrySlug: string | null,
  params: RankingsParams,
  defaultCategory: string | null,
): string => `/${locale}${rankingsPath(industrySlug, params, defaultCategory)}`;

/** The locale path of a view of the same scope. */
export const pathOf = (locale: string, view: RankingsView, params: RankingsParams): string =>
  pathForIndustry(locale, view.industry?.slug ?? null, params, view.defaultCategory);

/** The id of the results region. The focus moves here after a filter change. */
export const RESULTS_ID = "rankings-results";
export const FORM_ID = "rankings-filter-form";
export const SEARCH_ID = "rankings-search";
