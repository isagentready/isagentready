import { createFileRoute, redirect } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { text } from "../../../pages/monitoring/copy.ts";
import { MonitoringPage } from "../../../pages/monitoring/page.tsx";
import { postedAnswer, validateMonitoringSearch } from "../../../pages/monitoring/route-data.ts";
import { internalApi } from "../../../server/internal-api.ts";
import { workerEnv } from "../../../server/env.ts";
import { loadMonitoring } from "../../../server/monitoring-page.ts";
import { localeOf, monitoringPost } from "../../../server/monitoring-routes.ts";
import { pageHead } from "../../../shell/head.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";

/** A port of `MonitoringLive` at `/:locale/monitoring`. */
const Page = (): ReactElement => {
  const context = Route.useRouteContext();
  const data = Route.useLoaderData();
  return (
    <>
      {"view" in data && <MonitoringPage data={data} locale={context.locale} />}
      <PageFooter context={context} />
    </>
  );
};

const isWorkspaceView = (view: unknown): boolean =>
  typeof view === "object" && view !== null && Reflect.get(view, "_tag") === "Workspace";

const titleKeyOf = (loaderData: object | undefined): string =>
  loaderData !== undefined && isWorkspaceView(Reflect.get(loaderData, "view"))
    ? "monitoring_workspace_title"
    : "monitoring_setup_title";

export const Route = createFileRoute("/$locale/monitoring/")({
  validateSearch: validateMonitoringSearch,
  loaderDeps: ({ search }) => ({ newSite: search.new === "1", recovery: search.recovery === "1" }),
  loader: async (options) => {
    const load = await loadMonitoring({ data: { siteId: null, newSite: options.deps.newSite } });
    if (load.view?._tag === "Acquisition" && load.view.sessionSiteId !== null) {
      return redirect({
        href: `/${options.params.locale}/monitoring/${load.view.sessionSiteId}`,
        statusCode: 302,
      });
    }
    return {
      view: load.view,
      notice: load.notice,
      posted: postedAnswer(options),
      recoveryOpen: options.deps.recovery,
      tab: "overview" as const,
    };
  },
  head: ({ match, loaderData }) =>
    pageHead(match, {
      pageTitle: text(titleKeyOf(loaderData), match.context.locale),
      seo: { robots: "noindex, nofollow" },
    }),
  server: {
    handlers: {
      POST: async ({ request, params, next }) => {
        const result = await monitoringPost(internalApi(workerEnv()), request, {
          locale: localeOf(params.locale),
          siteId: null,
        });
        return result.kind === "response"
          ? result.response
          : next({ context: { monitoringPosted: result.answer } });
      },
    },
  },
  component: Page,
});
