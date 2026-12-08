/**
 * The route options that `/:locale/rankings` and `/:locale/rankings/:industry` share: the
 * search parameters, the loader and its status. The components live in `rankings-page.tsx`, so
 * the router can load them in the chunk of the route.
 */
import type { RankingsView } from "@isagentready/rankings-page/model";
import {
  MAX_PAGE,
  type RankingsParams,
  type RawParams,
  rankingsPath,
  rawParam,
  parseParams,
} from "@isagentready/rankings-page/params";
import { redirect } from "@tanstack/react-router";
import { loadRankings, type RankingsLoad } from "../server/rankings-page.ts";
import { parseSortChoice } from "./rankings-sort.ts";
import { type PageContext, shellSite } from "../shell/context.ts";

type RankingsSearch = RawParams & { readonly industry?: string | undefined };

/** The router decodes `true`, `false` and numbers, so a query value comes back as a string here. */
const searchString = (value: unknown): string | undefined =>
  ["string", "number", "boolean"].includes(typeof value) ? rawParam(String(value)) : undefined;

/** The known query keys as bounded strings. Each other key is dropped. */
export const validateRankingsSearch = (raw: Record<string, unknown>): RankingsSearch => ({
  page: searchString(raw["page"]),
  sort: searchString(raw["sort"]),
  category: searchString(raw["category"]),
  grade: searchString(raw["grade"]),
  search: searchString(raw["search"]),
  industry: searchString(raw["industry"]),
});

const INDUSTRY_SLUG_PATTERN = /^[a-z0-9-]+$/i;

/**
 * The parameters of a filter form that the browser sent without JavaScript. A sort of the select
 * removes the category, as the client form does (`formFilter`). The category order keeps it.
 */
const formParams = (raw: RankingsSearch, defaultCategory: string | null): RankingsParams => {
  const choice = parseSortChoice(raw.sort ?? "");
  const parsed = parseParams(
    {
      page: undefined,
      sort: choice === null ? raw.sort : choice.sort,
      category: raw.category,
      grade: raw.grade,
      search: raw.search,
    },
    {
      categories: ["access-discovery", "readable-content", "interaction", "agent-interfaces"],
      grades: ["high", "mid", "low"],
      defaultCategory,
    },
  );
  return choice === null || choice.category ? parsed : { ...parsed, category: null };
};

const redirectIndustry = (
  locale: "en" | "nl",
  site: "isagentready" | "webmcpaudit",
  raw: RankingsSearch,
): RankingsLoad | ReturnType<typeof redirect> => {
  const value = raw.industry ?? "";
  const isAll = value === "" || value === "all";
  if (!isAll && (value.length > 40 || !INDUSTRY_SLUG_PATTERN.test(value))) {
    return { kind: "not-found", status: 200 };
  }
  const slug = isAll ? null : value.toLowerCase();
  const defaultCategory = site === "webmcpaudit" ? "agent-interfaces" : null;
  const params = formParams(raw, defaultCategory);
  return redirect({
    href: `/${locale}${rankingsPath(slug, params, defaultCategory)}`,
    statusCode: 302,
  });
};

/**
 * Loads one view. A no-JS submission of the filter form sends `?industry=<slug>` and redirects
 * to the canonical path. An unknown industry and a page after the end render empty states with
 * `noindex, follow` instead of a 404.
 */
export const rankingsLoader = async (input: {
  readonly locale: string;
  readonly industry: string | null;
  readonly context: PageContext;
  readonly raw: RankingsSearch;
}): Promise<RankingsLoad | ReturnType<typeof redirect>> => {
  const locale = input.locale === "nl" ? "nl" : "en";
  const site = shellSite(input.context.shell).key;
  if (input.raw.industry !== undefined) {
    return redirectIndustry(locale, site, input.raw);
  }
  return loadRankings({
    data: {
      locale,
      industry: input.industry,
      site,
      raw: {
        page: input.raw.page,
        sort: input.raw.sort,
        category: input.raw.category,
        grade: input.raw.grade,
        search: input.raw.search,
      },
    },
  });
};

const isLoad = (value: unknown): value is RankingsLoad =>
  typeof value === "object" && value !== null && "kind" in value;

export const rankingsLoadOf = (loaded: unknown): RankingsLoad | undefined =>
  isLoad(loaded) ? loaded : undefined;

/**
 * A view that is past the last available page (or past `MAX_PAGE`).
 * The page renders an empty state with `noindex, follow`.
 */
export const isPastEnd = (view: RankingsView): boolean =>
  view.params.page > MAX_PAGE || (view.params.page > 1 && view.params.page > view.pages);
