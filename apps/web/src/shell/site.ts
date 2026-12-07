/**
 * The sites that this Worker serves. A port of `Isagentready.SiteConfig` and of the host rules of
 * `IsagentreadyWeb.Plugs.SiteResolver`.
 */
import { m } from "@isagentready/i18n";
import type { AppNavProps } from "@isagentready/ui/layout/app-nav";

type LayoutSiteConfig = NonNullable<AppNavProps["siteConfig"]>;

export type SiteKey = "isagentready" | "webmcpaudit";

export type Site = LayoutSiteConfig & {
  readonly key: SiteKey;
  readonly host: string;
  readonly showBlog: boolean;
  readonly showCompare: boolean;
};

const isagentready: Site = {
  key: "isagentready",
  name: "IsAgentReady",
  displayName: "ISAGENTREADY",
  tagline: m.web_ai_agent_readiness_scanner_24c27c62,
  host: "isagentready.com",
  showBlog: true,
  showCompare: true,
  navLinks: [
    "scanner",
    "rankings",
    "compare",
    "blog",
    "monitoring",
    "research",
    "tools",
    "developers",
    "about",
  ],
  crossLink: null,
  crossLinkLabel: null,
};

const webmcpaudit: Site = {
  key: "webmcpaudit",
  name: "WebMCP Audit",
  displayName: "WEBMCPAUDIT",
  tagline: m.default_webmcp_readiness_auditor_eb09680f,
  host: "webmcpaudit.com",
  showBlog: false,
  showCompare: false,
  navLinks: ["scanner", "rankings", "about"],
  crossLink: "https://isagentready.com",
  crossLinkLabel: "Full AI Readiness Audit",
};

export const sites: Readonly<Record<SiteKey, Site>> = { isagentready, webmcpaudit };

/** The base URL of a site, without a trailing slash. */
export const siteBaseUrl = (site: Site): string => `https://${site.host}`;

/** An absolute URL with the locale prefix. `path` starts with `/`. */
export const localeUrl = (site: Site, locale: string, path: string): string =>
  `${siteBaseUrl(site)}/${locale}${path}`;

/** The site of a request host. Each unknown host gets the main site, as in Phoenix. */
export const siteForHost = (host: string): Site =>
  host.toLowerCase().replace(/^www\./, "") === webmcpaudit.host ? webmcpaudit : isagentready;
