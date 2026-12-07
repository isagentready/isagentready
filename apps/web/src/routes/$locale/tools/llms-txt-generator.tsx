import { m } from "@isagentready/i18n";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { LlmsPage } from "../../../pages/tools/llms-page.tsx";
import { toolHead } from "../../../pages/tools/parts.tsx";
import { postedView, webMcpAuditRedirect } from "../../../pages/tools/route-data.ts";
import { postedTool } from "../../../server/tool-post.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";

/** A port of `LlmsTxtGeneratorLive` at `/:locale/tools/llms-txt-generator`. */
const Page = (): ReactElement => {
  const context = Route.useRouteContext();
  return (
    <>
      <LlmsPage
        locale={context.locale}
        checkpointCount={context.shell.methodology.checkpointCount}
        initial={Route.useLoaderData()}
      />
      <PageFooter context={context} />
    </>
  );
};

export const Route = createFileRoute("/$locale/tools/llms-txt-generator")({
  loader: (options) =>
    webMcpAuditRedirect(options.context, "/tools/llms-txt-generator") ??
    postedView(options, "llms"),
  head: ({ match }) =>
    toolHead(
      match,
      "llms",
      m.default_llms_txt_generator_050d8774(),
      m.default_free_llms_txt_generator_draft_an_6ea22e74(),
    ),
  server: {
    handlers: {
      POST: async ({ request, params, next }) =>
        next({ context: { tool: await postedTool(request, "llms", params) } }),
    },
  },
  component: Page,
});
