/**
 * The navigation state that a page gives the layout. A port of the `nav_*` assigns of
 * `IsagentreadyWeb.NavAssigns`. A route returns `{ nav }` from `beforeLoad`, and the layout reads
 * the value of the deepest match.
 */
import type { ScoreBand } from "@isagentready/ui/helpers";
import type { Breadcrumb } from "@isagentready/ui/layout/app-nav";
import type { WebMcpToolSet } from "./web-mcp.tsx";

export type PageNav = {
  /** The breadcrumb of a page that is not a scan page, for example a blog post. */
  readonly breadcrumb?: Breadcrumb | undefined;
  /** The headline of the scan of a scan page. The scan page unit sets it. */
  readonly scanStatus?: string | undefined;
  readonly scanScore?: number | undefined;
  readonly scanBand?: ScoreBand | undefined;
  readonly scanGrade?: string | undefined;
  /** The scan of a scan page, for the analytics page element. The scan page unit sets them. */
  readonly analyticsScanId?: string | undefined;
  readonly analyticsScanStatus?: string | undefined;
  /** The slug of a blog post, for the analytics page metadata. */
  readonly blogSlug?: string | undefined;
  /** The WebMCP tool set of the page. The default is the public set. */
  readonly webMcp?: WebMcpToolSet | undefined;
};

/** The domain of a scan page path, as `extract_scan_domain` in Phoenix. */
export const scanDomainFromPath = (path: string): string | undefined => {
  if (!path.startsWith("/scan/")) {
    return undefined;
  }
  const domain = path.slice("/scan/".length).split("/")[0];
  return domain === undefined || domain === "" ? undefined : domain;
};

/** The URL of the scan page for a domain or URL that a visitor enters. */
export const scanPath = (locale: string, input: string): string => {
  const trimmed = input.trim();
  const host = URL.canParse(trimmed)
    ? new URL(trimmed).hostname
    : (trimmed.replace(/^\/+/, "").split(/[/?#]/)[0] ?? "");
  return host === "" ? `/${locale}/scan` : `/${locale}/scan/${encodeURIComponent(host)}`;
};
