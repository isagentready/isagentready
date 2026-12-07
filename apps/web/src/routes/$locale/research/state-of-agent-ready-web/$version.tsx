import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { benchmarkHead } from "../../../../pages/benchmark-head.ts";
import { BenchmarkRouteView } from "../../../../pages/benchmark-page.tsx";
import { benchmarkLoadOf, benchmarkLoader } from "../../../../pages/benchmark-route.ts";

/** Phoenix: `/:locale/research/state-of-agent-ready-web/:version` (`BenchmarkLive`). */
const Page = (): ReactElement | null => (
  <BenchmarkRouteView context={Route.useRouteContext()} loaded={Route.useLoaderData()} />
);

export const Route = createFileRoute("/$locale/research/state-of-agent-ready-web/$version")({
  loader: ({ params }) => benchmarkLoader({ locale: params.locale, version: params.version }),
  head: ({ match, loaderData }) => benchmarkHead(match, benchmarkLoadOf(loaderData)),
  component: Page,
});
