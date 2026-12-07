import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { text } from "../../../../pages/monitoring/copy.ts";
import { MonitoringPage } from "../../../../pages/monitoring/page.tsx";
import { postedAnswer, siteTitleKeyOf } from "../../../../pages/monitoring/route-data.ts";
import type { SiteTab } from "../../../../pages/monitoring/site.tsx";
import { internalApi } from "../../../../server/internal-api.ts";
import { workerEnv } from "../../../../server/env.ts";
import { loadMonitoring } from "../../../../server/monitoring-page.ts";
import { localeOf, monitoringPost } from "../../../../server/monitoring-routes.ts";
import { pageHead } from "../../../../shell/head.ts";
import { PageFooter } from "../../../../shell/page-layout.tsx";

/** A port of `MonitoringLive` at `/:locale/monitoring/:site_id`. */
const Page = (): ReactElement => {
  const context = Route.useRouteContext();
  const { siteId } = Route.useParams();
  const data = Route.useLoaderData();
  return (
    <>
      <MonitoringPage
        data={data}
        locale={context.locale}
        retryHref={`/${context.locale}/monitoring/${encodeURIComponent(siteId)}`}
      />
      <PageFooter context={context} />
    </>
  );
};

const tabOf = (value: unknown): SiteTab =>
  value === "history" || value === "settings" ? value : "overview";

export const Route = createFileRoute("/$locale/monitoring/$siteId/")({
  validateSearch: (search: Record<string, unknown>): { readonly tab?: string } =>
    search["tab"] === "history" || search["tab"] === "settings" ? { tab: search["tab"] } : {},
  loaderDeps: ({ search }) => ({ tab: tabOf(search.tab) }),
  loader: async (options) => {
    const load = await loadMonitoring({ data: { siteId: options.params.siteId, newSite: false } });
    return {
      view: load.view,
      notice: load.notice,
      posted: postedAnswer(options),
      recoveryOpen: false,
      tab: options.deps.tab,
    };
  },
  head: ({ match, loaderData }) =>
    pageHead(match, {
      pageTitle: text(siteTitleKeyOf(loaderData), match.context.locale),
      seo: { robots: "noindex, nofollow" },
    }),
  server: {
    handlers: {
      POST: async ({ request, params, next }) => {
        const result = await monitoringPost(internalApi(workerEnv()), request, {
          locale: localeOf(params.locale),
          siteId: params.siteId.slice(0, 64),
        });
        return result.kind === "response"
          ? result.response
          : next({ context: { monitoringPosted: result.answer } });
      },
    },
  },
  component: Page,
});
