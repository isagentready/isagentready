/**
 * The advice texts of checkpoints that changed after the Elixir recordings.
 * A standards review corrects a link, a name or a code example and keeps
 * each score. The recorded Elixir result holds the old text. Each update
 * names a checkpoint, a field of that checkpoint, the recorded text and the
 * current text. The updates name checkpoints and fields only, so this file
 * can be public.
 */
import { isJsonArray, isJsonObject, type JsonValue } from "@isagentready/scanner/json";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";

interface AdviceUpdate {
  readonly id: string;
  readonly field: string;
  readonly from: string;
  readonly to: string;
}

type JsonObject = Readonly<Record<string, JsonValue>>;

/** The updates, by checkpoint and field. A text can hold `from` more than one time. */
const adviceUpdates: ReadonlyArray<AdviceUpdate> = [
  // Standards review of 2026-12-22: the old OpenAI page returns 404.
  {
    id: "1.2",
    field: "references",
    from: "OpenAI GPTBot documentation",
    to: "OpenAI crawlers and user agents",
  },
  {
    id: "1.2",
    field: "references",
    from: "https://platform.openai.com/docs/bots/gptbot",
    to: "https://developers.openai.com/api/docs/bots",
  },
  // llms.txt v2.1: the file starts with one H1 that names the site.
  { id: "1.4", field: "code_example", from: "# /llms.txt\n", to: "" },
  { id: "1.4", field: "code_example", from: "\n## Optional\n", to: "\n## Updates\n" },
  // No vendor documents a noai directive.
  {
    id: "1.5",
    field: "why",
    from: "Restrictive directives like noindex or noai prevent AI systems from using your content.",
    to: "Restrictive directives like noindex or nosnippet can keep your content out of search results and AI answers.",
  },
  // Standards review of 2026-12-22: DNS-AID draft name, MCP specification link,
  // SEP-2127 server card and the Agent Skills discovery schema.
  {
    id: "1.14",
    field: "references",
    from: "draft-mozleywilliams-dnsop-dnsaid",
    to: "draft-mozleywilliams-dawn-dnsaid",
  },
  {
    id: "4.4",
    field: "references",
    from: "https://spec.modelcontextprotocol.io",
    to: "https://modelcontextprotocol.io/specification",
  },
  {
    id: "4.18",
    field: "references",
    from: "https://spec.modelcontextprotocol.io",
    to: "https://modelcontextprotocol.io/specification",
  },
  {
    id: "4.20",
    field: "references",
    from: "https://spec.modelcontextprotocol.io",
    to: "https://modelcontextprotocol.io/specification",
  },
  {
    id: "4.4",
    field: "code_example",
    from: '"$schema": "https://modelcontextprotocol.io/schema/server-card.json",\n  "name": "My Server",\n  "serverInfo": {"name": "My Server", "version": "1.0.0"},\n  "transport": {"type": "streamable-http", "endpoint": "https://',
    to: '"$schema": "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",\n  "name": "com.example/my-server",\n  "version": "1.0.0",\n  "description": "Search and read product docs.",\n  "remotes": [{"type": "streamable-http", "url": "https://',
  },
  {
    id: "4.4",
    field: "code_example",
    from: '/mcp"},\n  "capabilities": {"tools": {"listChanged": false}}\n}',
    to: '/mcp"}],\n  "capabilities": {"tools": {}},\n  "auth": {"type": "oauth2"}\n}',
  },
  {
    id: "4.11",
    field: "code_example",
    from: '{\n  "$schema": "https://raw.githubusercontent.com/cloudflare/agent-skills-discovery-rfc/main/schema/index.schema.json",\n  "version": "0.2.0",\n  "skills": [\n    {\n      "name": "search-products",\n      "type": "skill-md",\n      "description": "Search the product catalog",\n      "url": "https://example.com/.well-known/agent-skills/search-products/SKILL.md",\n      "digest": "sha256:abc123..."\n    }\n  ]\n}',
    to: '{\n  "$schema": "https://schemas.agentskills.io/discovery/0.2.0/schema.json",\n  "skills": [\n    {\n      "name": "search-products",\n      "type": "skill-md",\n      "description": "Search the product catalog",\n      "url": "https://example.com/.well-known/agent-skills/search-products/SKILL.md",\n      "digest": "sha256:<64 hex>"\n    }\n  ]\n}',
  },
  {
    id: "4.4",
    field: "references",
    from: "SEP-1649 server card",
    to: "SEP-2127 MCP Server Cards",
  },
  {
    id: "4.4",
    field: "references",
    from: "https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2127",
    to: "https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2127-mcp-server-cards.md",
  },
  {
    id: "4.18",
    field: "references",
    from: "SEP-1649 server card",
    to: "SEP-2127 MCP Server Cards",
  },
  {
    id: "4.18",
    field: "references",
    from: "https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2127",
    to: "https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2127-mcp-server-cards.md",
  },
  {
    id: "4.4",
    field: "why",
    from: "SEP-1649 (modelcontextprotocol PR 2127) defines the new server-card.json schema with serverInfo, transport, and capabilities fields.",
    to: "SEP-2127 defines the server card: the name, version and description of a server and its remote endpoints.",
  },
  // HSTS: hstspreload.org does not recommend preload for most sites.
  {
    id: "5.3",
    field: "why",
    from: "AI agents that follow redirects benefit from HSTS as it eliminates insecure initial connections.",
    to: "After the first HTTPS response, clients that support HSTS skip insecure connections to the site. Only the HSTS preload list also protects the first visit.",
  },
  {
    id: "5.3",
    field: "recommendation",
    from: "If your site is on the HSTS preload list (hstspreload.org), the header is still recommended for first-visit protection.",
    to: "Check that each subdomain serves HTTPS before you add includeSubDomains. If your domain is on the HSTS preload list (hstspreload.org), also keep the preload directive: without it, the list can remove your domain.",
  },
  {
    id: "5.3",
    field: "code_example",
    from: "# Nginx\n",
    to: '# A domain on the HSTS preload list also keeps "; preload".\n\n# Nginx\n',
  },
  {
    id: "5.3",
    field: "code_example",
    from: '; includeSubDomains; preload"',
    to: '; includeSubDomains"',
  },
  {
    id: "4.4",
    field: "recommendation",
    from: "Migrate to the SEP-1649 server card schema with top-level name/serverInfo, transport object, and capabilities.",
    to: "Migrate to an SEP-2127 server card with name, version, description and remotes, at the MCP endpoint followed by /server-card.",
  },
  {
    id: "4.4",
    field: "recommendation",
    from: "Add a top-level name or serverInfo.name and a transport object per SEP-1649.",
    to: "Add a top-level name and a remotes entry with a streamable-http URL, as SEP-2127 describes.",
  },
  {
    id: "4.4",
    field: "recommendation",
    from: "Create an MCP server card at /.well-known/mcp/server-card.json following SEP-1649 (serverInfo.name, transport, capabilities).",
    to: "Publish an SEP-2127 server card (name, version, description, remotes) at the MCP endpoint followed by /server-card.",
  },
  {
    id: "4.18",
    field: "recommendation",
    from: "Publish a SEP-1649 style server card with serverInfo.name/version, transport.type, transport.endpoint, capabilities, auth metadata, and a short description or usage instructions.",
    to: "Publish an SEP-2127 server card with name, version, description and remotes. This checkpoint also reads capabilities and auth metadata, which SEP-2127 does not define.",
  },
  {
    id: "4.11",
    field: "details",
    from: "(cloudflare/agent-skills-discovery-rfc index.schema.json)",
    to: "(https://schemas.agentskills.io/discovery/0.2.0/schema.json)",
  },
  {
    id: "4.11",
    field: "recommendation",
    from: "https://raw.githubusercontent.com/cloudflare/agent-skills-discovery-rfc/main/schema/index.schema.json",
    to: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
  },
  // DNS-AID: the index record points to the agent registry. The recorded
  // texts are templates, so `%{zone}` stays as it is. The code example holds
  // the real zone and has no fixed text to update.
  {
    id: "1.14",
    field: "recommendation",
    from: "for your agent index. Add `_mcp._agents.%{zone}` and `_a2a._agents.%{zone}` only for protocols you serve.",
    to: "that points to the registry of your agents, for example your AI Catalog.",
  },
  // Commerce: current protocol names and links of MPP, UCP, ACP and AP2.
  {
    id: "4.13",
    field: "why",
    from: "The Merchant Payments Protocol (MPP)",
    to: "The Machine Payments Protocol (MPP)",
  },
  {
    id: "4.13",
    field: "recommendation",
    from: "per the Merchant Payments Protocol.",
    to: "per the Machine Payments Protocol.",
  },
  {
    id: "4.13",
    field: "references",
    from: "Merchant Payments Protocol",
    to: "Machine Payments Protocol",
  },
  {
    id: "4.13",
    field: "references",
    from: "https://merchantpaymentsprotocol.org",
    to: "https://mpp.dev",
  },
  {
    id: "4.14",
    field: "why",
    from: "Universal Commerce Profile (UCP) at /.well-known/ucp",
    to: "A Universal Commerce Protocol (UCP) profile at /.well-known/ucp",
  },
  {
    id: "4.14",
    field: "recommendation",
    from: "Serve a Universal Commerce Profile at",
    to: "Serve a Universal Commerce Protocol profile at",
  },
  {
    id: "4.14",
    field: "references",
    from: "Universal Commerce Profile",
    to: "Universal Commerce Protocol",
  },
  {
    id: "4.14",
    field: "references",
    from: "https://universalcommerce.org",
    to: "https://ucp.dev",
  },
  {
    id: "4.15",
    field: "references",
    from: "https://agenticcommerce.org",
    to: "https://www.agenticcommerce.dev",
  },
  {
    id: "4.16",
    field: "references",
    from: "https://github.com/google/A2A/blob/main/docs/payments.md",
    to: "https://ap2-protocol.org",
  },
];

const updatedText = (updates: ReadonlyArray<AdviceUpdate>, text: string): string =>
  Arr.reduce(updates, text, (out, update) => Str.replaceAll(update.from, update.to)(out));

const updatedJson = (updates: ReadonlyArray<AdviceUpdate>, value: JsonValue): JsonValue => {
  if (typeof value === "string") {
    return updatedText(updates, value);
  }
  if (isJsonArray(value)) {
    return Arr.map(value, (item) => updatedJson(updates, item));
  }
  if (isJsonObject(value)) {
    return Rec.map(value, (item) => updatedJson(updates, item));
  }
  return value;
};

/** A value of `field` of checkpoint `id` with the current advice texts. */
export const updatedAdvice = (
  id: string,
  field: string,
  value: JsonValue | undefined,
): JsonValue | undefined => {
  const updates = Arr.filter(adviceUpdates, (update) => update.id === id && update.field === field);
  return value === undefined || updates.length === 0 ? value : updatedJson(updates, value);
};

const updatedCheckpoint = (value: JsonObject, id: string): JsonObject =>
  Rec.map(value, (item, field) => updatedAdvice(id, field, withAdviceUpdates(item)) ?? item);

/** A recorded result with the current advice texts in each checkpoint. */
export const withAdviceUpdates = (value: JsonValue): JsonValue => {
  if (isJsonArray(value)) {
    return Arr.map(value, withAdviceUpdates);
  }
  if (!isJsonObject(value)) {
    return value;
  }
  const id = value["id"];
  return typeof id === "string"
    ? updatedCheckpoint(value, id)
    : Rec.map(value, (item) => withAdviceUpdates(item));
};
