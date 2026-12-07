/**
 * The parts of the sitemap that other units own. The shell builds `/sitemap.xml` and
 * `/sitemaps/*.xml` from these providers (`server/sitemap.ts`).
 *
 * - `scannedDomains` (scan page): the domains with a completed public scan. Phoenix reads them
 *   with `Scanning.list_scanned_domains_for_sitemap/0`. The placeholder has no domains.
 * - `industrySlugs` (rankings and compare): `Scanning.all_industries/0`.
 * - `toolPaths` (tools): `IsagentreadyWeb.ToolCatalog.paths/0`.
 */

export type ScannedDomain = {
  readonly domain: string;
  /** The ISO date and time of the completed scan, or null. */
  readonly completedAt: string | null;
};

type SitemapProviders = {
  readonly scannedDomains: () => Promise<ReadonlyArray<ScannedDomain>>;
  readonly industrySlugs: () => Promise<ReadonlyArray<string>>;
  readonly toolPaths: () => Promise<ReadonlyArray<string>>;
};

export const sitemapProviders: SitemapProviders = {
  scannedDomains: async () => [],
  industrySlugs: async () => [
    "culture",
    "e-commerce",
    "education",
    "energy",
    "entertainment",
    "finance",
    "food",
    "government",
    "health",
    "insurance",
    "jobs",
    "logistics",
    "news",
    "real-estate",
    "sports",
    "tech",
    "telecom",
    "travel",
    "utilities",
    "weather",
  ],
  toolPaths: async () => [
    "/tools/robots-txt-tester",
    "/tools/llms-txt-generator",
    "/tools/structured-data-validator",
  ],
};
