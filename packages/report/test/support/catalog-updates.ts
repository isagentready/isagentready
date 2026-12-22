/**
 * Deliberate difference 13: the fix and verify texts of the checkpoint
 * catalog follow the data files of `priv/methodology`. The Elixir reference
 * holds the texts of the catalog at the time of the port. A standards review
 * (2026-12-22) corrected names, links and examples and kept each score.
 *
 * Each update names a checkpoint by its stable and its legacy id, and lists
 * pairs of a reference text and the current text. The test puts the current
 * text into the expected outputs, only inside that checkpoint: in a JSON
 * object with that `id` or `checkpoint_id`, and in the block of that
 * checkpoint in the Markdown export. The inputs (the stored scans) stay as
 * they are.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { isFields } from "../../src/values.ts";

interface CatalogUpdate {
  readonly ids: ReadonlyArray<string>;
  readonly pairs: ReadonlyArray<readonly [string, string]>;
}

/** The catalog texts that changed after the port, by checkpoint. */
const catalogUpdates: ReadonlyArray<CatalogUpdate> = [
  {
    ids: ["ia.a2a-agent-card", "4.3"],
    pairs: [
      [
        "JSON document with name, description, url, capabilities",
        "JSON document with name, description, version, capabilities and a supportedInterfaces entry with url, protocolBinding and protocolVersion",
      ],
      [
        "Serve an A2A Agent Card with name, description, url, capabilities and supportedInterfaces.",
        "Serve an A2A Agent Card with name, description, version, capabilities, supportedInterfaces, default input and output modes, and skills.",
      ],
      [
        '{\n  "name": "Example agent",\n  "description": "Answers questions about Example products",\n  "url": "https://example.com/a2a",\n  "version": "1.0.0",\n  "capabilities": {"streaming": false},\n  "supportedInterfaces": [{"url": "https://example.com/a2a", "protocolBinding": "JSONRPC"}],\n  "skills": [{"id": "search", "name": "Search", "description": "Search the catalog"}]\n}',
        '{\n  "name": "Example agent",\n  "description": "Answers questions about Example products",\n  "version": "1.0.0",\n  "capabilities": {"streaming": false},\n  "supportedInterfaces": [{"url": "https://example.com/a2a", "protocolBinding": "JSONRPC", "protocolVersion": "1.0"}],\n  "defaultInputModes": ["text/plain"],\n  "defaultOutputModes": ["text/plain"],\n  "skills": [{"id": "search", "name": "Search", "description": "Search the catalog", "tags": ["search"]}]\n}',
      ],
      [
        "/.well-known/agent-card.json | jq -e '.name and .url'",
        '/.well-known/agent-card.json | jq -e \'all(.name, .description, .version; type == "string" and length > 0) and (.capabilities | type == "object" and length > 0) and any(.supportedInterfaces[]?; (.url | type == "string" and startswith("https://")) and (.protocolBinding | IN("JSONRPC", "GRPC", "HTTP+JSON")) and (.protocolVersion | type == "string" and length > 0))\'',
      ],
    ],
  },
  {
    ids: ["ia.acp-manifest", "4.15"],
    pairs: [["https://agenticcommerce.org", "https://www.agenticcommerce.dev"]],
  },
  {
    ids: ["ia.agent-skills-index", "4.11"],
    pairs: [
      [
        '{\n  "version": "0.2.0",\n  "skills": [{\n    "name": "search-products",\n    "type": "skill-md",\n    "description": "Search the product catalog",\n    "url": "https://example.com/.well-known/agent-skills/search-products/SKILL.md",\n    "digest": "sha256:<64 hex>"\n  }]\n}',
        '{\n  "$schema": "https://schemas.agentskills.io/discovery/0.2.0/schema.json",\n  "skills": [{\n    "name": "search-products",\n    "type": "skill-md",\n    "description": "Search the product catalog",\n    "url": "https://example.com/.well-known/agent-skills/search-products/SKILL.md",\n    "digest": "sha256:<64 hex>"\n  }]\n}',
      ],
    ],
  },
  {
    ids: ["ia.ai-catalog", "4.21"],
    pairs: [
      [
        '{\n  "specVersion": "1.0",\n  "entries": [\n    {\n      "identifier": "urn:air:example:mcp",\n      "type": "application/mcp-server-card+json",\n      "url": "https://example.com/mcp/server-card"\n    },\n    {\n      "identifier": "urn:air:example:openapi",\n      "type": "application/openapi+json",\n      "url": "https://example.com/openapi.json"\n    }\n  ]\n}',
        '{\n  "specVersion": "0.9",\n  "entries": [\n    {\n      "identifier": "urn:air:example.com:docs:mcp",\n      "type": "application/mcp-server-card+json",\n      "url": "https://example.com/mcp/server-card"\n    },\n    {\n      "identifier": "urn:air:example.com:api:openapi",\n      "type": "application/openapi+json",\n      "url": "https://example.com/openapi.json"\n    }\n  ]\n}',
      ],
      [
        "Serve the file as application/json with HTTP 200.",
        "Serve the file with HTTP 200 as application/ai-catalog+json. Also answer a request with Accept: application/json.",
      ],
    ],
  },
  {
    ids: ["ia.ai-crawler-directives", "1.2"],
    pairs: [
      [
        "Find the rules in robots.txt that block AI user agents such as GPTBot, ClaudeBot and PerplexityBot.",
        "Find the rules in robots.txt that block AI search and user agents such as OAI-SearchBot, Claude-SearchBot, PerplexityBot and ChatGPT-User. A training opt-out for GPTBot or ClaudeBot does not affect this checkpoint.",
      ],
      [
        "User-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /\n\nUser-agent: PerplexityBot\nAllow: /",
        "User-agent: OAI-SearchBot\nAllow: /\n\nUser-agent: Claude-SearchBot\nAllow: /\n\nUser-agent: PerplexityBot\nAllow: /",
      ],
      [
        "No Disallow: / rule applies to GPTBot, ClaudeBot or the * group",
        "No Disallow: / rule applies to OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, Amazonbot or the * group",
      ],
      ["OpenAI GPTBot documentation", "OpenAI crawlers and user agents"],
      [
        "https://platform.openai.com/docs/bots/gptbot",
        "https://developers.openai.com/api/docs/bots",
      ],
    ],
  },
  {
    ids: ["ia.ap2", "4.16"],
    pairs: [
      [
        "Agent Payments Protocol (AP2) declares payment capability via the A2A Agent Card. The canonical encoding is an entry in the `extensions` array whose `uri` references AP2; agents inspect this array to know your service can transact.",
        "Agent Payments Protocol (AP2) declares payment capability via the A2A Agent Card. The card lists the AP2 extension in capabilities.extensions; agents inspect this array to know your service can transact.",
      ],
      [
        "Add an AP2 entry to the extensions array of the A2A Agent Card.",
        "Add the AP2 extension to capabilities.extensions of the A2A Agent Card.",
      ],
      [
        "Add an extensions entry with a uri that points to the AP2 specification.",
        "Add an entry with the AP2 extension URI to capabilities.extensions. Methodology 2026-10-30 and older do not read capabilities.extensions. They read the legacy top-level extensions entry, or capabilities.payments or capabilities.ap2 set to true.",
      ],
      [
        '"extensions": [{"uri": "https://google.github.io/A2A/extensions/ap2", "required": false}]',
        '"capabilities": {"extensions": [{"uri": "https://github.com/google-agentic-commerce/ap2/v1", "required": false}]}',
      ],
      [
        "/.well-known/agent-card.json | jq -e '[.extensions[]?.uri | test(\"ap2\")] | any'",
        '/.well-known/agent-card.json | jq -e \'[.capabilities.extensions[]?.uri | sub("/+$"; "")] | index("https://github.com/google-agentic-commerce/ap2/v1") != null\'',
      ],
      ["https://github.com/google/A2A/blob/main/docs/payments.md", "https://ap2-protocol.org"],
    ],
  },
  {
    ids: ["ia.dns-aid", "1.14"],
    pairs: [
      [
        "Add _mcp._agents and _a2a._agents records only for protocols that you serve.",
        "Let the index point to the registry of your agents, for example your AI Catalog.",
      ],
      [
        "draft-mozleywilliams-dnsop-dnsaid: DNS for AI Discovery",
        "draft-mozleywilliams-dawn-dnsaid: DNS for AI Discovery",
      ],
      [
        "https://datatracker.ietf.org/doc/draft-mozleywilliams-dnsop-dnsaid/",
        "https://datatracker.ietf.org/doc/draft-mozleywilliams-dawn-dnsaid/",
      ],
    ],
  },
  {
    ids: ["ia.high-value-schema", "2.3"],
    pairs: [
      [
        "Schema types such as Article, Product and FAQPage give agents typed entities to extract instead of free text. They also make the page eligible for rich results.",
        "Schema types such as Article, Product and FAQPage give agents typed entities to extract instead of free text. Some types, such as Product and Article, also make the page eligible for rich results in Google Search.",
      ],
    ],
  },
  {
    ids: ["ia.hsts", "5.3"],
    pairs: [
      [
        "HSTS prevents protocol downgrade attacks by telling browsers to always use HTTPS. AI agents that follow redirects benefit from HSTS as it eliminates insecure initial connections.",
        "HSTS prevents protocol downgrade attacks by telling browsers to always use HTTPS. After the first HTTPS response, clients that support HSTS skip insecure connections to the site. Only the HSTS preload list also protects the first visit.",
      ],
      [
        "Add the Strict-Transport-Security header to all HTTPS responses.",
        "Add the Strict-Transport-Security header to all HTTPS responses. If your domain is on the HSTS preload list, also keep the preload directive.",
      ],
    ],
  },
  {
    ids: ["ia.mcp-discovery", "4.4"],
    pairs: [
      [
        "The Model Context Protocol (MCP) by Anthropic is the standard for connecting AI assistants to external tools and data. A discovery document lets AI systems find and connect to your MCP server. SEP-1649 (modelcontextprotocol PR 2127) defines the new server-card.json schema with serverInfo, transport, and capabilities fields.",
        "The Model Context Protocol (MCP) by Anthropic is the standard for connecting AI assistants to external tools and data. A discovery document lets AI systems find and connect to your MCP server. SEP-2127 defines the server card: the name, version and description of a server and its remote endpoints.",
      ],
      [
        "Publish an MCP server card with serverInfo and a transport object.",
        "Publish an MCP server card with a name, a version and a remote endpoint.",
      ],
      [
        "Create /.well-known/mcp/server-card.json with serverInfo.name and a transport.",
        "Publish the server card at the MCP endpoint followed by /server-card, for example https://example.com/mcp/server-card.",
      ],
      [
        '{\n  "serverInfo": {"name": "Example MCP", "version": "1.0.0"},\n  "transport": {"type": "streamable-http", "endpoint": "https://example.com/mcp"}\n}',
        '{\n  "$schema": "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",\n  "name": "com.example/docs",\n  "version": "1.0.0",\n  "description": "Search and read product docs.",\n  "remotes": [{"type": "streamable-http", "url": "https://example.com/mcp"}]\n}',
      ],
      [
        "Link the MCP endpoint from llms.txt and the AI Catalog.",
        "List the server card in the AI Catalog of the site and link the MCP endpoint from llms.txt.",
      ],
      [
        "/.well-known/mcp/server-card.json | jq -e '.serverInfo.name or .name'",
        '/mcp/server-card | jq -e \'all(.name, .version; type == "string" and length > 0) and any(.remotes[]?; .type == "streamable-http" and (.url | type == "string" and startswith("https://")))\'',
      ],
      ["https://spec.modelcontextprotocol.io", "https://modelcontextprotocol.io/specification"],
      ["SEP-1649 server card", "SEP-2127 MCP Server Cards"],
      [
        "https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2127",
        "https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2127-mcp-server-cards.md",
      ],
    ],
  },
  {
    ids: ["ia.mcp-live", "4.20"],
    pairs: [
      [
        "Make sure that the MCP endpoint answers initialize and tools/list.",
        "Make sure that the MCP endpoint answers server/discover (or initialize for an older protocol version) and tools/list.",
      ],
      [
        "Answer initialize and tools/list without auth for public tools.",
        "Answer server/discover, or initialize for an older protocol version, and tools/list without auth for public tools.",
      ],
      ["https://spec.modelcontextprotocol.io", "https://modelcontextprotocol.io/specification"],
    ],
  },
  {
    ids: ["ia.mcp-server-card", "4.18"],
    pairs: [
      [
        "Add serverInfo, a description, a transport, capabilities and auth to the server card.",
        "Give the server card a name, a version, a description, a remote endpoint, capabilities and auth.",
      ],
      [
        "Complete the server card with all SEP-1649 fields.",
        "Complete the server card with the SEP-2127 fields. Also add capabilities and auth: this checkpoint reads them, but SEP-2127 does not define them.",
      ],
      [
        '{\n  "serverInfo": {"name": "Example MCP", "version": "1.0.0"},\n  "description": "Search and read product docs.",\n  "transport": {"type": "streamable-http", "endpoint": "https://example.com/mcp"},\n  "capabilities": {"tools": {}},\n  "auth": {"type": "oauth2"}\n}',
        '{\n  "$schema": "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",\n  "name": "com.example/docs",\n  "version": "1.0.0",\n  "description": "Search and read product docs.",\n  "remotes": [{"type": "streamable-http", "url": "https://example.com/mcp"}],\n  "capabilities": {"tools": {}},\n  "auth": {"type": "oauth2"}\n}',
      ],
      [
        "/.well-known/mcp/server-card.json | jq -e '.serverInfo and .transport and .capabilities'",
        '/mcp/server-card | jq -e \'all(.name, .version, .description; type == "string" and length > 0) and any(.remotes[]?; .type == "streamable-http" and (.url | type == "string" and startswith("https://"))) and (.capabilities | type == "object" and length > 0) and .auth != null\'',
      ],
      ["https://spec.modelcontextprotocol.io", "https://modelcontextprotocol.io/specification"],
      ["SEP-1649 server card", "SEP-2127 MCP Server Cards"],
      [
        "https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2127",
        "https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2127-mcp-server-cards.md",
      ],
    ],
  },
  {
    ids: ["ia.meta-robots", "1.5"],
    pairs: [
      [
        "Meta robots tags and X-Robots-Tag headers control per-page indexing. Restrictive directives like noindex or noai prevent AI systems from using your content.",
        "Meta robots tags and X-Robots-Tag headers control per-page indexing. Restrictive directives like noindex or nosnippet can keep your content out of search results and AI answers.",
      ],
    ],
  },
  {
    ids: ["ia.mpp", "4.13"],
    pairs: [
      [
        "The Merchant Payments Protocol (MPP) extends OpenAPI with x-payment-info on individual operations so agents know which calls are paid and how to settle them.",
        "The Machine Payments Protocol (MPP) extends OpenAPI with x-payment-info on individual operations so agents know which calls are paid and how to settle them.",
      ],
      [
        "Add an x-payment-info object to each paid operation in the OpenAPI document.",
        "Add an x-payment-info object with offers to each paid operation in the OpenAPI document. Keep the existing responses of the operation and add a 402 response. Give each amount in base units.",
      ],
      [
        '"x-payment-info": {"price": "0.01", "currency": "USD", "protocols": ["x402"]}',
        '"x-payment-info": {\n  "offers": [\n    {"amount": "100", "currency": "usd", "description": "Generate a report", "intent": "charge", "method": "stripe"}\n  ]\n},\n"responses": {\n  "200": {"description": "The report", "content": {"application/json": {"schema": {"$ref": "#/components/schemas/Report"}}}},\n  "402": {"description": "Payment Required"}\n}',
      ],
      ["Merchant Payments Protocol", "Machine Payments Protocol"],
      ["https://merchantpaymentsprotocol.org", "https://mpp.dev"],
    ],
  },
  {
    ids: ["ia.robots-txt", "1.1"],
    pairs: [
      [
        "robots.txt is the universal standard for telling crawlers what they can access. AI crawlers like GPTBot, ClaudeBot and Googlebot-Extended check this file first before crawling your site.",
        "robots.txt is the universal standard for telling crawlers what they can access. AI crawlers like GPTBot, ClaudeBot and OAI-SearchBot check this file first before crawling your site.",
      ],
    ],
  },
  {
    ids: ["ia.tdmrep", "te.3"],
    pairs: [
      [
        "https://www.w3.org/community/reports/tdmrep/CG-FINAL-tdmrep-20240202/",
        "https://www.w3.org/community/reports/tdmrep/CG-FINAL-tdmrep-20240510/",
      ],
    ],
  },
  {
    ids: ["ia.trust-pages", "2.9"],
    pairs: [
      [
        "Google Search Quality Rater Guidelines: E-E-A-T and trust",
        "Google: Creating helpful, reliable, people-first content",
      ],
    ],
  },
  {
    ids: ["ia.ucp", "4.14"],
    pairs: [
      [
        "Universal Commerce Profile (UCP) at /.well-known/ucp publishes a machine-readable profile of a merchant's commerce capabilities so agents can negotiate purchases.",
        "A Universal Commerce Protocol (UCP) profile at /.well-known/ucp publishes a machine-readable profile of a merchant's commerce capabilities so agents can negotiate purchases.",
      ],
      [
        "Serve a Universal Commerce Profile at /.well-known/ucp.",
        "Serve a Universal Commerce Protocol profile at /.well-known/ucp.",
      ],
      ["Universal Commerce Profile", "Universal Commerce Protocol"],
      ["https://universalcommerce.org", "https://ucp.dev"],
    ],
  },
  {
    ids: ["ia.web-bot-auth", "te.5"],
    pairs: [
      [
        "Publish the public key as a JWKS in the signatures directory.",
        "Publish the public key as a JWKS in the signatures directory. Serve it as application/http-message-signatures-directory+json.",
      ],
      [
        "HTTP Message Signatures directory draft",
        "IETF Web Bot Auth: HTTP Message Signatures for automated traffic",
      ],
      [
        "https://datatracker.ietf.org/doc/draft-meunier-http-message-signatures-directory/",
        "https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/",
      ],
    ],
  },
];

type Pairs = ReadonlyArray<readonly [string, string]>;

const pairsOf = (id: string): Pairs =>
  Arr.flatMap(
    Arr.filter(catalogUpdates, (update: CatalogUpdate) => Arr.contains(update.ids, id)),
    (update: CatalogUpdate) => update.pairs,
  );

/** The tokens that `escape/1` of `src/markdown.ts` escapes, in its order. */
const markdownTokens = ["\\", "`", "*", "_", "[", "]", "(", ")", "#", "<", ">", "|"];

const escaped = (text: string): string =>
  Arr.reduce(markdownTokens, text, (out, token) => Str.replaceAll(token, `\\${token}`)(out));

/** The lines of a code block of a fix step in the Markdown export. */
const codeLines = (code: string): string =>
  Arr.join(
    Arr.map(Str.split(code, "\n"), (line) => `       ${line}\n`),
    "",
  );

/** The special characters of a regular expression. */
const regexSpecial = /[.*+?^${}()|[\]\\]/g;

const literal = (text: string): string => Str.replace(regexSpecial, "\\$&")(text);

/** Each form of each pair, once and longest first: the code block, the escaped text and the text. */
const formsOf = (pairs: Pairs): Pairs =>
  Arr.sort(
    Arr.dedupeWith(
      Arr.flatMap(pairs, ([from, to]) => [
        [codeLines(from), codeLines(to)] as const,
        [escaped(from), escaped(to)] as const,
        [from, to] as const,
      ]),
      (left: readonly [string, string], right: readonly [string, string]) => left[0] === right[0],
    ),
    Order.mapInput(Order.flip(Order.Number), ([from]: readonly [string, string]) => from.length),
  );

/**
 * One pass over `text`: each found form changes one time. A current text
 * can hold its old text, so a second pass would change it again.
 */
const replacedOnce = (pairs: Pairs, text: string): string => {
  const forms = formsOf(pairs);
  if (forms.length === 0) {
    return text;
  }
  const lookup = new Map(forms);
  // `split` with one capture group gives the text between the forms at even
  // indexes and each found form at odd indexes.
  const pattern = new RegExp(
    `(${Arr.join(
      Arr.map(forms, ([from]) => literal(from)),
      "|",
    )})`,
  );
  return Arr.join(
    Arr.map(Str.split(text, pattern), (part, index) =>
      index % 2 === 1 ? (lookup.get(part) ?? part) : part,
    ),
    "",
  );
};

const updatedText = (pairs: Pairs, text: string): string =>
  Option.match(
    Arr.findFirst(pairs, ([from]) => from === text),
    {
      onNone: () => replacedOnce(pairs, text),
      onSome: ([, to]) => to,
    },
  );

/** The id of a checkpoint block of the Markdown export: `- <id> <name>` or `### <id>: <name>`. */
const blockId = (block: string): string =>
  Option.getOrElse(
    Option.flatMapNullishOr(
      Str.match(/^(?:- (\S+) |### (\S+?): )/)(block),
      (found) => found[1] ?? found[2],
    ),
    () => "",
  );

const updatedMarkdown = (text: string): string =>
  Arr.join(
    Arr.map(Str.split(text, /(?=^(?:- |### ))/m), (block) =>
      updatedText(pairsOf(blockId(block)), block),
    ),
    "",
  );

const isMarkdown = (text: string): boolean => Str.startsWith("# AI Agent Readiness Report")(text);

/** The keys that hold inputs of the oracle. Their texts stay as they are. */
const inputKeys: ReadonlySet<string> = new Set(["input", "left", "right"]);

/** A stable checkpoint id (`ia.ai-catalog`) or a legacy id (`4.21`, `te.5`). */
const isCheckpointId = (id: string): boolean =>
  /^(?:ia\.[a-z0-9-]+|(?:[0-9]+|te)\.[0-9]+)$/.test(id);

const checkpointIdOf = (value: Readonly<Record<string, unknown>>): string | undefined => {
  const id = value["checkpoint_id"] ?? value["id"];
  return typeof id === "string" ? id : undefined;
};

const updated = (value: unknown, pairs: Pairs): unknown => {
  if (typeof value === "string") {
    return isMarkdown(value) ? updatedMarkdown(value) : updatedText(pairs, value);
  }
  if (Arr.isArray(value)) {
    return Arr.map(value, (item) => updated(item, pairs));
  }
  if (!isFields(value)) {
    return value;
  }
  // A checkpoint gets the pairs of its own id only, also inside another checkpoint.
  const id = checkpointIdOf(value);
  const scoped = id !== undefined && isCheckpointId(id) ? pairsOf(id) : pairs;
  return Rec.fromEntries(
    Arr.map(Rec.toEntries(value), ([key, item]) =>
      inputKeys.has(key) ? ([key, item] as const) : ([key, updated(item, scoped)] as const),
    ),
  );
};

/** The reference with the current catalog texts in each expected output. */
export const withCatalogUpdates = (value: unknown): unknown => updated(value, []);
