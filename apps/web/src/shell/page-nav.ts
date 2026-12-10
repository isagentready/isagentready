/**
 * The navigation state that a page gives the layout. A port of the `nav_*` assigns of
 * `IsagentreadyWeb.NavAssigns`. A route returns `{ nav }` from `beforeLoad`, and the layout reads
 * the value of the deepest match.
 */
import { scanTarget } from "@isagentready/api/scan-target";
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

/** The host of an input that the scan API refuses, as the scan form found it before. */
const refusedInputHost = (input: string): string =>
  URL.canParse(input)
    ? new URL(input).hostname
    : (input
        .replace(/^[a-z][a-z0-9+\-.]*:\/\//iu, "")
        .replace(/^\/+/u, "")
        .split(/[/?#]/u)[0] ?? "");

/**
 * The URL of the scan page for a domain or URL that a visitor enters. For an input that the
 * scan API accepts, the domain is the one that it scans (`scanTarget`). An internationalized
 * name stays as entered: `new URL` would give punycode.
 */
export const scanPath = (locale: string, input: string): string => {
  const trimmed = input.trim();
  const target = scanTarget(trimmed);
  const domain = target.ok ? target.domain : refusedInputHost(trimmed);
  return domain === "" ? `/${locale}/scan` : `/${locale}/scan/${encodeURIComponent(domain)}`;
};
