/**
 * The request facts that every page needs: the site of the host and the public configuration.
 * The Worker computes them for each request. The router sends them to the browser with the
 * dehydrated state, so a client navigation uses the same values.
 */
import type { Locale } from "@isagentready/i18n";
import { sites, type Site, type SiteKey } from "./site.ts";

/** The PostHog ingestion configuration. It is null when analytics is off. */
export type AnalyticsConfig = { readonly token: string; readonly host: string };

/** The Fallow Cloud browser coverage configuration. It is null when browser coverage is off. */
export type BrowserCoverageConfig = {
  readonly apiKey: string;
  readonly commitSha: string;
  readonly endpoint: string;
  readonly projectId: string;
};

/** The facts of the current methodology that the pages show. The server reads them from the scanner. */
export type MethodologyFacts = {
  readonly version: string;
  readonly checkpointCount: number;
  readonly categoryCount: number;
};

export type ShellConfig = {
  readonly siteKey: SiteKey;
  readonly methodology: MethodologyFacts;
  readonly analytics: AnalyticsConfig | null;
  readonly browserCoverage: BrowserCoverageConfig | null;
  /** The e-mail address of the contact point in the site JSON-LD. */
  readonly contactEmail: string | null;
  /** Shows the notice that the rankings are rebuilt after the cutover. */
  readonly rankingsRebuildNotice: boolean;
  /** True when at least one published benchmark report exists. */
  readonly publishedBenchmark: boolean;
};

/** The router context of the application. */
export type RouterContext = { readonly shell: ShellConfig };

/** The context of a route below `/$locale`. */
export type PageContext = RouterContext & { readonly locale: Locale };

export const defaultShellConfig: ShellConfig = {
  siteKey: "isagentready",
  methodology: { version: "", checkpointCount: 0, categoryCount: 0 },
  analytics: null,
  browserCoverage: null,
  contactEmail: null,
  rankingsRebuildNotice: false,
  publishedBenchmark: false,
};

export const shellSite = (shell: ShellConfig): Site => {
  const base = sites[shell.siteKey];
  if (shell.siteKey !== "isagentready" || shell.publishedBenchmark) {
    return base;
  }
  return {
    ...base,
    navLinks: base.navLinks.map((key) => (key === "research" ? "methodology" : key)),
  };
};
