/**
 * The machine-readable discovery documents of `WellKnownController` that do
 * not need the MCP tool definitions: the A2A agent card, the MCP server
 * card, the agents directory, the RFC 9727 API catalog, the AI catalog and
 * `auth.md`. Each document follows the site of the request host.
 *
 * The MCP discovery document (`/.well-known/mcp.json`) and `AGENTS.md` also
 * list the MCP tools of `mcp/agentContract.ts`.
 */
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import * as Str from "effect/String";
import { noFeatures, type ServerFeatures } from "../config/features.ts";
import {
  scannerSummary,
  scoringPolicy,
  serverName,
  serverVersion,
  tools,
  toolsMarkdown,
} from "../mcp/agentContract.ts";
import { capabilities, supportedVersions } from "../mcp/protocol.ts";
import { uiResources } from "../mcp/views.ts";
import { catalogEntries } from "./agentResources.ts";
import { baseUrlOf, type Site } from "./sites.ts";

const SERVER_CARD_SCHEMA =
  "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json";

/** `WellKnownController.build_agent/1`: the A2A agent card. */
export const agentCard = (site: Site): Record<string, unknown> => {
  const baseUrl = baseUrlOf(site);
  return {
    name: `${site.name} Scanner`,
    description: `Scans websites for AI agent readiness. ${scoringPolicy}`,
    provider: { organization: site.name, url: baseUrl },
    version: "1.0.0",
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extendedAgentCard: false,
      stateTransitionHistory: false,
    },
    supportedInterfaces: [
      {
        url: `${baseUrl}/a2a/v1`,
        transport: "http",
        protocol: "A2A/1.0",
        protocolBinding: "HTTP+JSON",
        protocolVersion: "1.0",
      },
    ],
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: [
      {
        id: "scan_website",
        name: "Scan Website",
        description:
          `Scan any public website under the ${currentMethodologyVersion} methodology and get ` +
          "a headline score from 4 weighted categories, evidence panels that do not change " +
          "the score, and actionable recommendations.",
        tags: ["scanning", "ai-readiness", "website-analysis"],
        examples: [
          "Scan https://example.com for AI agent readiness",
          "Check how ready example.com is for AI agents",
          "Analyze the AI readiness of https://stripe.com",
        ],
      },
      {
        id: "get_scan_results",
        name: "Get Scan Results",
        description: "Retrieve cached scan results for a domain without triggering a new scan",
        tags: ["results", "lookup"],
        examples: [
          "Get the scan results for example.com",
          "What was the AI readiness score for stripe.com?",
        ],
      },
      {
        id: "explain_checkpoint",
        name: "Explain Checkpoint",
        description:
          "Return one checkpoint definition by stable or legacy id: AR mapping, stage, " +
          "strength, evidence, fix steps, a read-only verify command and aggregate rates. " +
          "Arguments: id, and optional version and domain.",
        tags: ["methodology", "checkpoints", "fixes"],
        examples: [
          "Explain checkpoint ia.robots-txt",
          "How do I fix checkpoint 4.3 on example.com?",
        ],
      },
    ],
  };
};

/** `AgentContract.server_card/2`: the experimental MCP Server Card. */
export const serverCard = (site: Site): Record<string, unknown> => {
  const baseUrl = baseUrlOf(site);
  return {
    $schema: SERVER_CARD_SCHEMA,
    name: serverName(site.host),
    title: "IsAgentReady",
    version: serverVersion,
    description:
      "AI readiness scanning, comparisons, rankings, and owner-authorized monitoring results.",
    websiteUrl: baseUrl,
    remotes: [
      {
        type: "streamable-http",
        url: `${baseUrl}/mcp`,
        supportedProtocolVersions: supportedVersions,
        headers: [
          {
            name: "Authorization",
            description:
              "Optional for public tools. Required as a bearer token for owner monitoring reads.",
            isRequired: false,
            isSecret: true,
            format: "string",
            placeholder: "Bearer <management-token>",
          },
        ],
      },
    ],
    _meta: { "io.isagentready/status": "experimental" },
  };
};

/** `build_agents/1`: the agents directory. */
export const agentsDirectory = (site: Site): Record<string, unknown> => {
  const baseUrl = baseUrlOf(site);
  return {
    agents: [
      {
        name: `${site.name} Scanner`,
        description:
          "Scans websites across 4 weighted categories behind an access gate under " +
          `methodology ${currentMethodologyVersion}`,
        url: baseUrl,
        protocols: {
          mcp: {
            endpoint: `${baseUrl}/mcp`,
            transport: "streamable-http",
            discovery: `${baseUrl}/.well-known/mcp.json`,
          },
          a2a: { agent_card: `${baseUrl}/.well-known/agent-card.json` },
          webmcp: { declarative: true },
          openapi: { spec: `${baseUrl}/openapi.json`, version: "3.0.3" },
          agent_skills: { index: `${baseUrl}/.well-known/agent-skills/index.json` },
        },
        docs: {
          agent_guide: `${baseUrl}/AGENTS.md`,
          developer_hub: `${baseUrl}/en/developers`,
          authentication: `${baseUrl}/auth.md`,
          llms_txt: `${baseUrl}/llms.txt`,
          llms_full: `${baseUrl}/llms-full.txt`,
          methodology: `${baseUrl}/api/v2/methodology`,
          checkpoints: `${baseUrl}/api/v2/checkpoints`,
          changelog: `${baseUrl}/api/v2/methodology/changelog`,
        },
        api: { base_url: `${baseUrl}/api/v1`, docs: `${baseUrl}/openapi.json` },
      },
    ],
  };
};

const OPENAPI_TYPE = "application/openapi+json;version=3.0";

/** `build_api_catalog/1`: the RFC 9727 linkset. */
export const apiCatalog = (site: Site): Record<string, unknown> => {
  const baseUrl = baseUrlOf(site);
  return {
    linkset: [
      {
        anchor: `${baseUrl}/.well-known/api-catalog`,
        item: [{ href: `${baseUrl}/api/v1` }, { href: `${baseUrl}/mcp` }],
      },
      {
        anchor: `${baseUrl}/api/v1`,
        "service-desc": [{ href: `${baseUrl}/openapi.json`, type: OPENAPI_TYPE }],
        "service-doc": [{ href: `${baseUrl}/openapi.json`, type: OPENAPI_TYPE }],
        status: [{ href: `${baseUrl}/health`, type: "application/json" }],
      },
      {
        anchor: `${baseUrl}/mcp`,
        "service-desc": [{ href: `${baseUrl}/.well-known/mcp.json`, type: "application/json" }],
      },
    ],
  };
};

/** `build_ai_catalog/1`: the ai-catalog 1.0 manifest. */
export const aiCatalog = (site: Site): Record<string, unknown> => ({
  specVersion: "1.0",
  host: {
    displayName: site.name,
    identifier: `did:web:${site.host}`,
    documentationUrl: `https://${site.host}/en/developers`,
  },
  entries: catalogEntries(site),
});

/** `build_auth_md/1`. The ownership methods are those of `Monitoring.Capabilities`. */
export const authMarkdown = (site: Site): string => {
  const baseUrl = baseUrlOf(site);
  const name = site.name;
  return `# ${name} auth.md

Authentication guide for agents. Public scan and ranking operations on the
${name} API and MCP server need no API key, token, OAuth flow or
registration. Owner monitoring reads and event methods require a bearer management token.
Modern \`events/list\`, \`events/subscribe\`, and \`events/unsubscribe\` require current site ownership.

## Agent audience

Any agent (MCP client, A2A client, HTTP client) may call the public
endpoints anonymously. Identify yourself with a descriptive User-Agent.

## Endpoints

- MCP (Streamable HTTP): ${baseUrl}/mcp
- A2A (HTTP+JSON): ${baseUrl}/a2a/v1
- JSON API: ${baseUrl}/api/v1
- OpenAPI spec: ${baseUrl}/openapi.json

## Auth scheme

None for the public surface. Send requests directly. There is no OAuth
Authorization Server or OpenID Connect provider for this service, so
${baseUrl}/.well-known/oauth-authorization-server and
${baseUrl}/.well-known/openid-configuration are intentionally not provided.

Browser monitoring uses a one-time email link to create a revocable private
browser session. The browser flow can confirm site control with a
DNS setting or HTTPS file. The email link never contains an API management token.

Monitoring API endpoints (\`/api/v1/monitoring/*\`) are owner-scoped. Creating
a monitoring site immediately returns a one-time bearer management token in
the 201 JSON response. The API token is not emailed. Store it securely and
send it as \`Authorization: Bearer <token>\`. API ownership confirmation
supports the HTTPS file only.

## Permissions and first calls

A management token is restricted to its one monitored site. It permits
managing that site's policy, channels and monitoring data, including
updating or deleting the monitored site, after ownership verification.
It cannot authorize a different site. Permissions are not selectable OAuth
scopes. Protected monitoring reads return the same HTTP 404 for missing,
invalid or unverified credentials to avoid disclosing private sites.

Read the public methodology without credentials:

\`\`\`bash
curl --fail-with-body ${baseUrl}/api/v2/methodology
\`\`\`

After creating a monitoring site and verifying its HTTPS file, read the
site using the management token returned at creation:

\`\`\`bash
curl --fail-with-body \\
  --header "Authorization: Bearer $ISAGENTREADY_TOKEN" \\
  ${baseUrl}/api/v1/monitoring/sites/$ISAGENTREADY_SITE_ID
\`\`\`

The path \`/status\` of the site gives HTTP 404 until the site has a policy, a
schedule and a first monitoring run.

Do not put tokens in URLs or share them. Recovery confirmation through a
verified email channel rotates the token while site ownership is current.
The previous management token becomes invalid. A change of an existing access
email also makes it invalid. Request a recovery to get a new token, then create
the MCP event subscriptions again.

## Agent registration

Registration methods supported:

- \`anonymous\`: the public scan, rankings, MCP and A2A surface. No account,
  registration or credential is created; call the endpoints directly.
- \`owner_token\` (provisioning): \`POST
  ${baseUrl}/api/v1/monitoring/sites\` immediately returns the management
  token and HTTPS file instructions. Then call \`POST
  ${baseUrl}/api/v1/monitoring/sites/{site_id}/verify\` after publishing the
  exact file. The token is used as \`Authorization: Bearer\` on
  \`/api/v1/monitoring/*\` and owner monitoring methods on \`/mcp\`. It can be rotated through recovery.

There is no \`POST /agent/auth\` registration endpoint. Machine-readable
summary (Auth.md agent_auth metadata):

\`\`\`json
{
  "agent_auth": {
    "identity_types_supported": ["anonymous"],
    "anonymous": {
      "credential_types_supported": ["none"],
      "claim_uri": "${baseUrl}/api/v1"
    },
    "register_uri": null,
    "provisioning": {
      "owner_token": "${baseUrl}/api/v1/monitoring/sites"
    }
  }
}
\`\`\`

## Rate limits

Every API, MCP and A2A response carries \`RateLimit-Policy\`, \`RateLimit\`,
\`RateLimit-Limit\`, \`RateLimit-Remaining\` and \`RateLimit-Reset\` headers. A
limited response is HTTP 429 with \`Retry-After\`. Prefer cached results
(\`get_scan_results\`) over repeated scans.
`;
};

const SERVER_DESCRIPTION =
  "AI readiness scanning, comparisons, rankings, and owner-authorized monitoring results.";

/** `build_mcp/1`: the MCP discovery document, with the legacy `mcpServers` map. */
export const mcpDocument = (
  site: Site,
  features: ServerFeatures = noFeatures,
): Record<string, unknown> => {
  const baseUrl = baseUrlOf(site);
  return {
    $schema:
      "https://raw.githubusercontent.com/modelcontextprotocol/modelcontextprotocol/main/schema/server-card.schema.json",
    name: site.name,
    description: SERVER_DESCRIPTION,
    serverInfo: {
      name: serverName(site.host),
      version: serverVersion,
      description: SERVER_DESCRIPTION,
    },
    transport: { type: "streamable-http", endpoint: `${baseUrl}/mcp` },
    auth: {
      public_tools: { type: "none" },
      monitoring_tools: {
        type: "http_bearer",
        header: "Authorization",
        required_for: [
          "get_monitoring_history",
          "get_monitoring_diff",
          "get_monitoring_policy",
          "get_monitoring_status",
        ],
      },
      monitoring_events: {
        type: "http_bearer",
        header: "Authorization",
        required_for: ["events/list", "events/subscribe", "events/unsubscribe"],
      },
    },
    supportedVersions,
    endpoints: [{ url: `${baseUrl}/mcp`, transport: "streamable-http" }],
    capabilities,
    tools: tools("mcp", features),
    resources: uiResources(baseUrl, features.mcpApp),
    documentation: `${baseUrl}/openapi.json`,
    homepage: baseUrl,
    mcpServers: {
      [Str.replaceAll(site.host, ".", "")]: {
        url: `${baseUrl}/mcp`,
        name: site.name,
        description: SERVER_DESCRIPTION,
      },
    },
  };
};

/** `build_agents_md/1`: the agent guide. */
export const agentsMarkdown = (site: Site, features: ServerFeatures = noFeatures): string => {
  const baseUrl = baseUrlOf(site);
  return `# ${site.name}: Agent Guide

This site is an AI agent readiness scanner. Agents are welcome. Public
scan and ranking reads need no authentication; owner monitoring reads use
a bearer management token.

## What you can do here

- Scan any public website for AI agent readiness (0-100 score and letter grade)
- Retrieve cached scan results for a domain${
    features.pageScans
      ? "\n- Scan one page of a website, without a change of the website result"
      : ""
  }
- Read the public rankings of scanned sites
- Review owner-authorized readiness regressions and standards updates

## Scoring policy

${scoringPolicy}

Stored scans of older methodology versions keep their own categories, weights and grade bands.

## How to connect (in order of preference)

1. MCP (Streamable HTTP): ${baseUrl}/mcp
   - Discovery: ${baseUrl}/.well-known/mcp.json
   - Experimental Server Card: ${baseUrl}/mcp/server-card
   - Compatibility alias: ${baseUrl}/.well-known/mcp/server-card.json
2. JSON API (OpenAPI 3.0.3): ${baseUrl}/api/v1
   - Spec: ${baseUrl}/openapi.json
   - Catalog (RFC 9727): ${baseUrl}/.well-known/api-catalog
3. Agent Skills: ${baseUrl}/.well-known/agent-skills/index.json

## Other discovery documents

- A2A Agent Card: ${baseUrl}/.well-known/agent-card.json
- Agents directory: ${baseUrl}/.well-known/agents.json
- Context for LLMs: ${baseUrl}/llms.txt and ${baseUrl}/llms-full.txt
- Methodology (versioned spec): ${baseUrl}/api/v2/methodology
- Checkpoint definitions: ${baseUrl}/api/v2/checkpoints
- Methodology changelog: ${baseUrl}/api/v2/methodology/changelog
- Authentication: ${baseUrl}/auth.md
- Developer hub: ${baseUrl}/en/developers

## Tools

${toolsMarkdown(features)}

## Current scanner output

${scannerSummary()}

Owner monitoring tools are read-only and require the management token in
the HTTP Authorization header. Modern MCP event methods use the same bearer
credential and require current site ownership. Monitoring configuration uses the owner API.

## Fixing findings

Each checkpoint has a stable \`checkpoint_id\` (for example \`ia.robots-txt\`) and keeps its
legacy \`id\`. Call \`get_scan_results\` with \`only_failing: true\`, then use each
checkpoint's \`fix.steps\` and \`verify\` data. \`get_checkpoint\` returns the full definition.
Verify commands are read-only \`curl\` and \`jq\` checks. Do not run them without consent.

## Etiquette

- Results are cached: prefer \`get_scan_results\` before requesting a re-scan.
- One scan per domain at a time.
- Identify your agent with a descriptive User-Agent.
`;
};
