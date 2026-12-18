/**
 * `GET /pages/{locale}/rankings[/{industry}]`: the view model of one view of
 * the rankings pages (`packages/rankings-page`). The web app calls it through
 * the service binding and renders the page. The route is not part of the
 * public API: the web Worker does not forward `/pages/*`, and the response
 * holds only public ranking data.
 *
 * Query parameters: `page`, `sort`, `category`, `grade` and `search` as the
 * visitor sent them, and `site` (`webmcpaudit` for the default category of
 * webmcpaudit.com). The view model gives the normalized values back.
 *
 * The labels are English Gettext msgids; the web app translates them. The
 * checkpoint names come from the checkpoint catalog in the locale.
 *
 * Status: 200 with the view, 404 for an unknown locale or industry.
 *
 * `GET /pages/{locale}/home` gives the view model of the live sections of
 * the home page (`HomeView`): the statistics, the best websites and the latest scans.
 */
import { Rankings } from "@isagentready/db/Rankings";
import {
  HOME_LATEST_COUNT,
  TOP_LIST_SIZE,
  buildHomeView,
  buildView,
  homeQuery,
  resolveIndustry,
  resolveView,
} from "@isagentready/rankings-page/build";
import { UnrankedGroup } from "@isagentready/rankings-page/model";
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import {
  PAGE_SIZE,
  MAX_PAGE,
  parsePage,
  PARAM_KEYS,
  type RawParams,
  rawParam,
} from "@isagentready/rankings-page/params";
import { definitions202701 } from "@isagentready/scanner/checkpoint-catalog-2027-01";
import { localize, makeCheckpointCatalog } from "@isagentready/scanner/checkpoint-catalog";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import { type PageLocale, pageJson, pageLocale, pageNotFound, requestUrl } from "./pageRequest.ts";

const definitions = new Map(
  Arr.map(
    definitions202701(makeCheckpointCatalog({ host: "isagentready.com" })),
    (entry) => [entry.id, entry] as const,
  ),
);

/** The name of a checkpoint in the locale; the id for an id that the catalog does not know. */
const checkpointName =
  (locale: PageLocale) =>
  (id: string): string => {
    const definition = definitions.get(id);
    return definition === undefined ? id : localize(definition, locale).name;
  };

const rawParams = (url: URL): RawParams => {
  const value = (key: (typeof PARAM_KEYS)[number]): string | undefined =>
    rawParam(url.searchParams.get(key) ?? undefined);
  return {
    page: value("page"),
    sort: value("sort"),
    category: value("category"),
    grade: value("grade"),
    search: value("search"),
  };
};

type Industry = ReturnType<typeof resolveIndustry>;

/** The industry of the path: `null` without a segment, `undefined` for an unknown slug. */
const pathIndustry = (slug: string | undefined): Industry | undefined =>
  slug === undefined ? null : (resolveIndustry(slug) ?? undefined);

const rankingsView = (locale: PageLocale, industry: Industry, url: URL) =>
  Effect.gen(function* () {
    const defaultCategory =
      url.searchParams.get("site") === "webmcpaudit" ? "agent-interfaces" : null;
    const resolved = resolveView(rawParams(url), industry?.name ?? null, defaultCategory);
    const rankings = yield* Rankings;
    const [data, sizes] = yield* Effect.all(
      [rankings.pageView(resolved.query, resolved.topList ? TOP_LIST_SIZE : 0), rankings.listSizes],
      { concurrency: 2 },
    );
    return buildView({
      industry: industry?.option ?? null,
      resolved,
      defaultCategory,
      data,
      sizes,
      checkpointName: checkpointName(locale),
    });
  });

const unrankedView = (group: UnrankedGroup) =>
  Effect.gen(function* () {
    const page = parsePage((yield* requestUrl).searchParams.get("page") ?? undefined);
    if (page > MAX_PAGE) return pageNotFound();
    const rankings = yield* Rankings;
    const [sites, sizes, ranked] = yield* Effect.all(
      [
        rankings.unranked(group, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE),
        rankings.listSizes,
        rankings.countRanked,
      ],
      { concurrency: 3 },
    );
    if (page > 1 && sites.length === 0) return pageNotFound();
    return pageJson({
      group,
      page,
      hasNext: page < MAX_PAGE && sites.length > PAGE_SIZE,
      sizes: { ...sizes.unranked, ranked },
      sites: sites.slice(0, PAGE_SIZE),
    });
  });

const view = Effect.gen(function* () {
  const params = yield* HttpRouter.params;
  const locale = pageLocale(params["locale"]);
  const group = params["industry"];
  if (locale === null) return pageNotFound();
  if (Schema.is(UnrankedGroup)(group)) return yield* unrankedView(group);
  const industry = pathIndustry(params["industry"]);
  if (industry === undefined) {
    return pageNotFound();
  }
  return pageJson(yield* rankingsView(locale, industry, yield* requestUrl));
}).pipe(Effect.orDie);

/** `GET /pages/{locale}/home`: the statistics and the top rankings of the home page. */
const home = Effect.gen(function* () {
  const locale = pageLocale((yield* HttpRouter.params)["locale"]);
  if (locale === null) return pageNotFound();
  const rankings = yield* Rankings;
  const [data, activity] = yield* Effect.all(
    [rankings.pageView(homeQuery(), 0), rankings.homeActivity(HOME_LATEST_COUNT)],
    { concurrency: 2 },
  );
  return pageJson(buildHomeView(data, activity, checkpointName(locale)));
}).pipe(Effect.orDie);

export const rankingsPageRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/pages/:locale/home", home),
  HttpRouter.add("GET", "/pages/:locale/rankings", view),
  HttpRouter.add("GET", "/pages/:locale/rankings/:industry", view),
);
