import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { rankingsHead } from "../../../pages/rankings-head.ts";
import { RankingsRouteView } from "../../../pages/rankings-page.tsx";
import {
  rankingsLoadOf,
  rankingsLoader,
  validateRankingsSearch,
} from "../../../pages/rankings-route.ts";

/** Phoenix: `/:locale/rankings` (`RankingsLive`). */
const Page = (): ReactElement | null => (
  <RankingsRouteView context={Route.useRouteContext()} loaded={Route.useLoaderData()} />
);

export const Route = createFileRoute("/$locale/rankings/")({
  validateSearch: validateRankingsSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ params, context, deps }) =>
    rankingsLoader({ locale: params.locale, industry: null, context, raw: deps }),
  head: ({ match, loaderData }) => rankingsHead(match, rankingsLoadOf(loaderData)),
  component: Page,
});
