/**
 * The machine-readable resources that this origin publishes for agents. A port of
 * `IsagentreadyWeb.AgentResources`. The `Link` response header and the `<link>` tags in the
 * document head come from this list.
 */

type AgentResource = {
  readonly key: string;
  readonly path: string;
  readonly rel: string | null;
  readonly type: string;
  readonly headLink: boolean;
};

const agentResources: ReadonlyArray<AgentResource> = [
  {
    key: "api_catalog",
    path: "/.well-known/api-catalog",
    rel: "api-catalog",
    type: "application/linkset+json",
    headLink: false,
  },
  {
    key: "ai_catalog",
    path: "/.well-known/ai-catalog.json",
    rel: "ai-catalog",
    type: "application/json",
    headLink: true,
  },
  {
    key: "openapi",
    path: "/openapi.json",
    rel: "service-desc",
    type: "application/openapi+json;version=3.0",
    headLink: false,
  },
  {
    key: "openapi_doc",
    path: "/openapi.json",
    rel: "service-doc",
    type: "application/openapi+json;version=3.0",
    headLink: false,
  },
  {
    key: "sitemap",
    path: "/sitemap.xml",
    rel: "sitemap",
    type: "application/xml",
    headLink: false,
  },
  { key: "llms", path: "/llms.txt", rel: "describedby", type: "text/plain", headLink: false },
  {
    key: "mcp_card",
    path: "/mcp/server-card",
    rel: "related",
    type: "application/mcp-server-card+json",
    headLink: false,
  },
  {
    key: "mcp_legacy_discovery",
    path: "/.well-known/mcp.json",
    rel: "related",
    type: "application/json",
    headLink: false,
  },
  {
    key: "a2a_card",
    path: "/.well-known/agent-card.json",
    rel: "related",
    type: "application/json",
    headLink: false,
  },
  {
    key: "agent_skills",
    path: "/.well-known/agent-skills/index.json",
    rel: "related",
    type: "application/json",
    headLink: false,
  },
  { key: "auth_md", path: "/auth.md", rel: null, type: "text/markdown", headLink: false },
];

/** The RFC 8288 `Link` header value. `baseUrl` comes from the site config, never from the request. */
export const linkHeader = (baseUrl: string): string =>
  agentResources
    .filter((resource) => resource.rel !== null)
    .map(
      (resource) =>
        `<${baseUrl}${resource.path}>; rel="${resource.rel ?? ""}"; type="${resource.type}"`,
    )
    .join(", ");

/** The resources that also belong in the document head as `<link>` tags. */
export const headLinks: ReadonlyArray<AgentResource> = agentResources.filter(
  (resource) => resource.headLink,
);
