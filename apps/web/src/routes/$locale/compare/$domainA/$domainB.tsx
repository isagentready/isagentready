import { normalizeCompareInput } from "@isagentready/api/scan-target";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { CompareLoadView } from "../../../../pages/compare-page.tsx";
import {
  compareHead,
  compareLoadOf,
  loadPair,
  webMcpRedirect,
} from "../../../../pages/compare-route.ts";
import { parseNotice } from "../../../../server/compare-request.ts";

/**
 * Phoenix: `/:locale/compare/:domain_a/:domain_b` (`CompareLive`). GET shows the comparison, or
 * the status of the scans. POST starts the missing scans; Phoenix started them when the LiveView
 * connected.
 */
const Page = (): ReactElement | null => {
  const search = Route.useSearch();
  return (
    <CompareLoadView
      context={Route.useRouteContext()}
      loaded={Route.useLoaderData()}
      notice={parseNotice(search.start, search.minutes)}
    />
  );
};

/** The notice of a start of the scans (`compare-scans.ts`): two short values. */
type NoticeSearch = { readonly start?: string | undefined; readonly minutes?: string | undefined };

const shortString = (value: unknown): string | undefined =>
  ["string", "number"].includes(typeof value) ? String(value).slice(0, 20) : undefined;

export const Route = createFileRoute("/$locale/compare/$domainA/$domainB")({
  validateSearch: (raw: Record<string, unknown>): NoticeSearch => ({
    start: shortString(raw["start"]),
    minutes: shortString(raw["minutes"]),
  }),
  loader: async ({ params, context }) =>
    webMcpRedirect(context, params.locale) ??
    (await loadPair(params.locale, params.domainA, params.domainB)),
  head: ({ match, loaderData }) => compareHead(match, compareLoadOf(loaderData)),
  component: Page,
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        const { startScans } = await import("../../../../server/compare-scans.ts");
        return startScans(
          request,
          params.locale === "nl" ? "nl" : "en",
          normalizeCompareInput(params.domainA),
          normalizeCompareInput(params.domainB),
        );
      },
    },
  },
});
