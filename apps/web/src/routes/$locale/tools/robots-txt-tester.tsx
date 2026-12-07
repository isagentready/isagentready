import { m } from "@isagentready/i18n";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { toolHead } from "../../../pages/tools/parts.tsx";
import { RobotsPage } from "../../../pages/tools/robots-page.tsx";
import { postedView, webMcpAuditRedirect } from "../../../pages/tools/route-data.ts";
import { postedTool } from "../../../server/tool-post.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";

/** A port of `RobotsTesterLive` at `/:locale/tools/robots-txt-tester`. */
const Page = (): ReactElement => {
  const context = Route.useRouteContext();
  return (
    <>
      <RobotsPage
        locale={context.locale}
        checkpointCount={context.shell.methodology.checkpointCount}
        initial={Route.useLoaderData()}
      />
      <PageFooter context={context} />
    </>
  );
};

export const Route = createFileRoute("/$locale/tools/robots-txt-tester")({
  loader: (options) =>
    webMcpAuditRedirect(options.context, "/tools/robots-txt-tester") ??
    postedView(options, "robots"),
  head: ({ match }) =>
    toolHead(
      match,
      "robots",
      m.default_robots_txt_tester_for_ai_crawlers_a90e70ab(),
      m.default_free_robots_txt_tester_see_if_ae637465(),
    ),
  server: {
    handlers: {
      POST: async ({ request, params, next }) =>
        next({ context: { tool: await postedTool(request, "robots", params) } }),
    },
  },
  component: Page,
});
