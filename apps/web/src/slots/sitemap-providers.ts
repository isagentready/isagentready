/**
 * The parts of the sitemap that other units own. The shell builds `/sitemap.xml` and
 * `/sitemaps/*.xml` from these providers (`server/sitemap.ts`).
 *
 * - `scannedDomains` (scan page): reads `GET /internal/web/sitemap-domains` through the
 *   internal API service binding (`Scanning.sitemapDomains`).
 * - `industrySlugs` (rankings and compare): `Scanning.all_industries/0`.
 * - `toolPaths` (tools): `IsagentreadyWeb.ToolCatalog.paths/0`.
 */
import {
  createApiClient,
  type ApiResult,
  type ScannedDomain,
  type Visitor,
} from "../server/api-client.ts";
import { workerEnv } from "../server/env.ts";
import { internalApi } from "../server/internal-api.ts";

type SitemapProviders = {
  readonly scannedDomains: (visitor: Visitor) => Promise<ApiResult<ReadonlyArray<ScannedDomain>>>;
  readonly industrySlugs: () => Promise<ReadonlyArray<string>>;
  readonly toolPaths: () => Promise<ReadonlyArray<string>>;
};

export const sitemapProviders: SitemapProviders = {
  scannedDomains: (visitor) => createApiClient(internalApi(workerEnv())).sitemapDomains(visitor),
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
