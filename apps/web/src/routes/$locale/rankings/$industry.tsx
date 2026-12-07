import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { rankingsHead } from "../../../pages/rankings-head.ts";
import { RankingsRouteView } from "../../../pages/rankings-page.tsx";
import {
  rankingsLoadOf,
  rankingsLoader,
  validateRankingsSearch,
} from "../../../pages/rankings-route.ts";

/** Phoenix: `/:locale/rankings/:industry` (`RankingsLive`). */
const Page = (): ReactElement | null => (
  <RankingsRouteView context={Route.useRouteContext()} loaded={Route.useLoaderData()} />
);

export const Route = createFileRoute("/$locale/rankings/$industry")({
  validateSearch: validateRankingsSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ params, context, deps }) =>
    rankingsLoader({ locale: params.locale, industry: params.industry, context, raw: deps }),
  head: ({ match, loaderData }) => rankingsHead(match, rankingsLoadOf(loaderData)),
  component: Page,
});
