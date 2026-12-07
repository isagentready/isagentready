import { m } from "@isagentready/i18n";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { toolHead } from "../../../pages/tools/parts.tsx";
import { postedView, webMcpAuditRedirect } from "../../../pages/tools/route-data.ts";
import { StructuredDataPage } from "../../../pages/tools/structured-data-page.tsx";
import { postedTool } from "../../../server/tool-post.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";

/** A port of `StructuredDataValidatorLive` at `/:locale/tools/structured-data-validator`. */
const Page = (): ReactElement => {
  const context = Route.useRouteContext();
  return (
    <>
      <StructuredDataPage
        locale={context.locale}
        checkpointCount={context.shell.methodology.checkpointCount}
        initial={Route.useLoaderData()}
      />
      <PageFooter context={context} />
    </>
  );
};

export const Route = createFileRoute("/$locale/tools/structured-data-validator")({
  loader: (options) =>
    webMcpAuditRedirect(options.context, "/tools/structured-data-validator") ??
    postedView(options, "structured-data"),
  head: ({ match }) =>
    toolHead(
      match,
      "structured-data",
      m.default_structured_data_validator_for_json_ld_32427e40(),
      m.default_free_structured_data_validator_check_the_28112452(),
    ),
  server: {
    handlers: {
      POST: async ({ request, params, next }) =>
        next({ context: { tool: await postedTool(request, "structured-data", params) } }),
    },
  },
  component: Page,
});
