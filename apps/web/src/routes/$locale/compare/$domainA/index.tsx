import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { CompareLoadView } from "../../../../pages/compare-page.tsx";
import {
  compareHead,
  compareLoadOf,
  normalizeCompareDomain,
  webMcpRedirect,
} from "../../../../pages/compare-route.ts";

/** Phoenix: `/:locale/compare/:domain_a` (`CompareLive`): the form with the first domain. */
const Page = (): ReactElement | null => (
  <CompareLoadView context={Route.useRouteContext()} loaded={Route.useLoaderData()} />
);

export const Route = createFileRoute("/$locale/compare/$domainA/")({
  loader: ({ params, context }) =>
    webMcpRedirect(context, params.locale) ?? {
      kind: "view" as const,
      view: {
        state: "select" as const,
        domainA: normalizeCompareDomain(params.domainA),
        domainB: "",
        errorA: null,
        errorB: null,
      },
    },
  head: ({ match, loaderData }) => compareHead(match, compareLoadOf(loaderData)),
  component: Page,
});
