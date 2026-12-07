/**
 * The data of a tool route. After a POST without JavaScript, the server
 * context of the render holds the view of the run (`server/tool-post.ts`).
 * A GET has no view.
 */
import { redirect } from "@tanstack/react-router";
import type { PageContext } from "../../shell/context.ts";
import { localeUrl, sites } from "../../shell/site.ts";
import type { ToolKind, ToolView } from "./view.ts";

const isToolView = (value: unknown, kind: ToolKind): value is ToolView =>
  typeof value === "object" && value !== null && "kind" in value && value.kind === kind;

/** The view in the server context of a loader, or `null`. */
export const postedView = (options: object, kind: ToolKind): ToolView | null => {
  const server = "serverContext" in options ? options.serverContext : undefined;
  const tool =
    typeof server === "object" && server !== null && "tool" in server ? server.tool : undefined;
  return isToolView(tool, kind) ? tool : null;
};

/**
 * `ToolPage.redirect_to_isagentready/2`: the tools exist on IsAgentReady
 * only, so a WebMCP Audit visitor goes to the same path there.
 */
export const webMcpAuditRedirect = (
  context: PageContext,
  path: string,
): ReturnType<typeof redirect> | null =>
  context.shell.siteKey === "webmcpaudit"
    ? redirect({ href: localeUrl(sites.isagentready, context.locale, path), statusCode: 302 })
    : null;
