/**
 * The machine-readable resources that this origin publishes for agents.
 * Port of `IsagentreadyWeb.AgentResources`. The `Link` response header and
 * the ai-catalog entries come from this list. The web app keeps the same
 * list for its document head (`apps/web/src/shell/agent-resources.ts`).
 */
import * as Arr from "effect/Array";
import type { Site } from "./sites.ts";

interface CatalogEntry {
  readonly namespace: string;
  readonly slug: string;
  readonly mediaType?: string;
  readonly displayName: string;
  readonly description: string;
  readonly queries: ReadonlyArray<string>;
}

interface AgentResource {
  readonly key: string;
  readonly path: string;
  readonly rel: string | null;
  readonly type: string;
  readonly catalog: CatalogEntry | null;
}

const agentResources: ReadonlyArray<AgentResource> = [
  {
    key: "api_catalog",
    path: "/.well-known/api-catalog",
    rel: "api-catalog",
    type: "application/linkset+json",
    catalog: null,
  },
  {
    key: "ai_catalog",
    path: "/.well-known/ai-catalog.json",
    rel: "ai-catalog",
    type: "application/json",
    catalog: null,
  },
  {
    key: "openapi",
    path: "/openapi.json",
    rel: "service-desc",
    type: "application/openapi+json;version=3.0",
    catalog: {
      namespace: "api",
      slug: "v1",
      mediaType: "application/openapi+json",
      displayName: "JSON API",
      description: "OpenAPI 3.0 description of the scan, rankings and monitoring endpoints.",
      queries: ["start a scan through the isagentready API", "poll an agent readiness scan result"],
    },
  },
  {
    key: "openapi_doc",
    path: "/openapi.json",
    rel: "service-doc",
    type: "application/openapi+json;version=3.0",
    catalog: null,
  },
  {
    key: "sitemap",
    path: "/sitemap.xml",
    rel: "sitemap",
    type: "application/xml",
    catalog: null,
  },
  { key: "llms", path: "/llms.txt", rel: "describedby", type: "text/plain", catalog: null },
  {
    key: "mcp_card",
    path: "/mcp/server-card",
    rel: "related",
    type: "application/mcp-server-card+json",
    catalog: {
      namespace: "mcp",
      slug: "scanner",
      displayName: "MCP server",
      description:
        "Read-only Streamable HTTP MCP server for scans, rankings and owner-authorized monitoring results.",
      queries: [
        "scan example.com for AI agent readiness",
        "what is the agent readiness score of example.com",
        "show the AI readiness rankings",
      ],
    },
  },
  {
    key: "mcp_legacy_discovery",
    path: "/.well-known/mcp.json",
    rel: "related",
    type: "application/json",
    catalog: null,
  },
  {
    key: "a2a_card",
    path: "/.well-known/agent-card.json",
    rel: "related",
    type: "application/json",
    catalog: {
      namespace: "a2a",
      slug: "scanner",
      mediaType: "application/a2a-agent-card+json",
      displayName: "A2A agent",
      description: "A2A 1.0 agent that scans a website and returns a readiness report as a task.",
      queries: [
        "ask an agent to audit my website for AI agents",
        "check how ready a domain is for AI agents",
      ],
    },
  },
  {
    key: "agent_skills",
    path: "/.well-known/agent-skills/index.json",
    rel: "related",
    type: "application/json",
    catalog: {
      namespace: "skills",
      slug: "index",
      mediaType: "application/agent-skills+json",
      displayName: "Agent Skills",
      description:
        "Task skills for scanning, results, rankings, monitoring setup and readiness updates.",
      queries: [
        "install the isagentready skill",
        "how do I use the isagentready scanner from an agent",
      ],
    },
  },
  { key: "auth_md", path: "/auth.md", rel: null, type: "text/markdown", catalog: null },
];

/** The origin of the production site (`SiteConfig` of `:isagentready`). */
const SITE_HOST = "isagentready.com";
const BASE_URL = `https://${SITE_HOST}`;

/** `AgentResources.link_header/1`: an RFC 8288 `Link` value with each resource that has a relation. */
export const linkHeader = (baseUrl: string = BASE_URL): string =>
  Arr.join(
    Arr.flatMap(agentResources, (resource) =>
      resource.rel === null
        ? []
        : [`<${baseUrl}${resource.path}>; rel="${resource.rel}"; type="${resource.type}"`],
    ),
    ", ",
  );

/** `AgentResources.catalog_entries/1`: ai-catalog 1.0 entries for the site. */
export const catalogEntries = (site: Site): ReadonlyArray<Record<string, unknown>> =>
  Arr.flatMap(agentResources, (resource) => {
    const catalog = resource.catalog;
    if (catalog === null) {
      return [];
    }
    const identifier = `urn:air:${site.host}:${catalog.namespace}:${catalog.slug}`;
    return [
      {
        identifier,
        id: identifier,
        displayName: `${site.name} ${catalog.displayName}`,
        description: catalog.description,
        type: catalog.mediaType ?? resource.type,
        url: `https://${site.host}${resource.path}`,
        representativeQueries: catalog.queries,
      },
    ];
  });
