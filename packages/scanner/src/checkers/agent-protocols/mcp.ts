/**
 * Port of `AgentProtocols.MCP`: 4.4 MCP Discovery and 4.18 MCP server card
 * quality.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { Fetcher, type JsonResponse } from "../../fetcher.ts";
import { reservedCardUrl } from "./live-verification.ts";
import { sameOrigin } from "../../origin.ts";
import { type CatalogCard, mcpCardMediaType } from "./ai-catalog.ts";
import * as Rec from "effect/Record";
import { type Checkpoint, type CheckpointReference, reasonCode } from "../../checkpoint.ts";
import { downcase, trim } from "../../elixir.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import type { JsonObject, Probe } from "./module.ts";
import {
  atEndpoint,
  elixirOr,
  isNonEmptyString,
  fetchFirstJsonMap,
  isValidHttpEndpoint,
  jsonField,
  notFoundAt,
  skipCheckpoint,
} from "./support.ts";
import { limitText } from "../../site-values.ts";
import type { CheckerRules } from "../../checker-rules.ts";

const mcpDiscoveryPaths: ReadonlyArray<string> = [
  "/.well-known/mcp.json",
  "/.well-known/mcp/server-card.json",
  "/.well-known/mcp/server-cards.json",
];

const supportedRemoteTransports: ReadonlyArray<string> = ["streamable-http", "sse"];

const mcpWhy =
  "The Model Context Protocol (MCP) by Anthropic is the standard for connecting AI assistants to external tools and data. A discovery document lets AI systems find and connect to your MCP server. SEP-2127 defines the server card: the name, version and description of a server and its remote endpoints.";

const mcpReferences: ReadonlyArray<CheckpointReference> = [
  { title: "Model Context Protocol", url: "https://modelcontextprotocol.io" },
  { title: "MCP specification", url: "https://modelcontextprotocol.io/specification" },
  {
    title: "SEP-2127 MCP Server Cards",
    url: "https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2127-mcp-server-cards.md",
  },
];

/** An SEP-2127 card plus `capabilities` and `auth`, which 4.18 reads. */
const serverCardExample = (domain: string): string =>
  `{\n  "$schema": "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",\n  "name": "com.example/my-server",\n  "version": "1.0.0",\n  "description": "Search and read product docs.",\n  "remotes": [{"type": "streamable-http", "url": "https://${domain}/mcp"}],\n  "capabilities": {"tools": {}},\n  "auth": {"type": "oauth2"}\n}`;

const nestedValue = (json: JsonObject, outer: string, inner: string): JsonValue | undefined => {
  const nested = jsonField(json, outer);
  return isJsonObject(nested) ? jsonField(nested, inner) : undefined;
};

const isNonEmpty = isNonEmptyString;

const orElse = elixirOr;

const isSupportedRemoteTransport = (value: JsonValue | undefined): boolean =>
  typeof value === "string" && Arr.contains(supportedRemoteTransports, downcase(trim(value)));

/** `mcp_transport_complete?/1`. */
export const isMcpTransportComplete = (json: JsonObject): boolean => {
  const transport = jsonField(json, "transport");
  if (isJsonObject(transport)) {
    return (
      isSupportedRemoteTransport(jsonField(transport, "type")) &&
      Arr.some(["endpoint", "url"], (key) => isValidHttpEndpoint(jsonField(transport, key)))
    );
  }
  const endpoints = jsonField(json, "endpoints");
  if (isJsonArray(endpoints)) {
    return Arr.some(
      endpoints,
      (endpoint) =>
        isJsonObject(endpoint) &&
        isSupportedRemoteTransport(
          orElse(jsonField(endpoint, "type"), jsonField(endpoint, "transport")),
        ) &&
        isValidHttpEndpoint(jsonField(endpoint, "url")),
    );
  }
  const servers = jsonField(json, "mcpServers");
  if (isJsonObject(servers)) {
    return Arr.some(
      Rec.values(servers),
      (server) => isJsonObject(server) && isValidHttpEndpoint(jsonField(server, "url")),
    );
  }
  return false;
};

// ── 4.4 MCP Discovery (10 points) ───────────────────────────────────────────

const classifyMcpDoc = (json: JsonObject, endpoint: string, domain: string): Checkpoint => {
  const sep1649Name = Arr.findFirst(
    [nestedValue(json, "serverInfo", "name"), jsonField(json, "name")],
    (value): value is string => typeof value === "string" && value !== "",
  );
  const hasTransport = isJsonObject(jsonField(json, "transport"));
  const hasEndpoints = isJsonArray(jsonField(json, "endpoints"));
  const transportComplete = isMcpTransportComplete(json);

  if (sep1649Name._tag === "Some" && transportComplete) {
    const bonus =
      hasTransport && hasEndpoints
        ? " Document includes transport object and endpoints array."
        : hasTransport
          ? " Document includes transport object."
          : hasEndpoints
            ? " Document includes endpoints array."
            : "";
    return {
      id: "4.4",
      name: "MCP Discovery",
      status: "pass",
      score: 10,
      max_score: 10,
      details: `Found valid SEP-1649 MCP server card at %{url} (name: %{name}).${bonus}`,
      details_bindings: {
        url: endpoint,
        name: limitText(sep1649Name.value, "name"),
        surface_evidence: ["api", "mcp"],
      },
      recommendation: null,
      why: mcpWhy,
      code_example: null,
      references: mcpReferences,
    };
  }
  if (isJsonObject(jsonField(json, "mcpServers")) && transportComplete) {
    return {
      id: "4.4",
      name: "MCP Discovery",
      status: "pass",
      score: 10,
      max_score: 10,
      details:
        "Found legacy Anthropic mcp.json discovery document at %{url} with mcpServers map. Consider migrating to the new SEP-1649 server card schema (serverInfo, transport, capabilities).",
      details_bindings: { url: endpoint, surface_evidence: ["api", "mcp"] },
      recommendation:
        "Migrate to an SEP-2127 server card with name, version, description and remotes, at the MCP endpoint followed by /server-card.",
      why: mcpWhy,
      code_example: serverCardExample(domain),
      references: mcpReferences,
    };
  }
  return atEndpoint(
    {
      id: "4.4",
      name: "MCP Discovery",
      status: "partial",
      score: 5,
      max_score: 10,
      reason_code: "mcp_discovery_missing_fields",
      details:
        "MCP discovery document at %{url} is missing required fields (no serverInfo.name, no top-level name, and no valid mcpServers map).",
      recommendation:
        "Add a top-level name and a remotes entry with a streamable-http URL, as SEP-2127 describes.",
      why: mcpWhy,
      code_example: serverCardExample(domain),
      references: mcpReferences,
    },
    endpoint,
  );
};

/** The result of `discovery/3`: the 4.4 checkpoint and the discovery document. */
export type McpDiscovery = { readonly checkpoint: Checkpoint } & (
  | { readonly json: JsonObject; readonly endpoint: string }
  | { readonly json: null; readonly endpoint: null }
);

/** `discovery/3`: 4.4. */
export const mcpDiscovery = (baseUrl: string, domain: string): Probe<McpDiscovery> =>
  Effect.map(fetchFirstJsonMap(mcpDiscoveryPaths, baseUrl), (found): McpDiscovery =>
    found === undefined
      ? {
          checkpoint: notFoundAt(
            {
              id: "4.4",
              name: "MCP Discovery",
              status: "fail",
              score: 0,
              max_score: 10,
              reason_code: "mcp_discovery_missing",
              details:
                "No MCP discovery document found at /.well-known/mcp.json, /.well-known/mcp/server-card.json, or /.well-known/mcp/server-cards.json.",
              recommendation:
                "Publish an SEP-2127 server card (name, version, description, remotes) at the MCP endpoint followed by /server-card.",
              why: mcpWhy,
              code_example: serverCardExample(domain),
              references: mcpReferences,
            },
            mcpDiscoveryPaths,
          ),
          json: null,
          endpoint: null,
        }
      : {
          checkpoint: classifyMcpDoc(found.json, found.endpoint, domain),
          json: found.json,
          endpoint: found.endpoint,
        },
  );

// ── 4.18 MCP server card quality (15 points) ────────────────────────────────

const isIdentityComplete = (json: JsonObject): boolean =>
  (isNonEmpty(nestedValue(json, "serverInfo", "name")) || isNonEmpty(jsonField(json, "name"))) &&
  (isNonEmpty(nestedValue(json, "serverInfo", "version")) ||
    isNonEmpty(jsonField(json, "version")));

const areCapabilitiesDeclared = (json: JsonObject): boolean => {
  const capabilities = jsonField(json, "capabilities");
  return (
    isJsonObject(capabilities) &&
    Arr.some(
      ["tools", "resources", "prompts", "logging"],
      (key) => jsonField(capabilities, key) !== undefined,
    )
  );
};

const isAuthDeclared = (json: JsonObject): boolean =>
  Arr.some(
    [
      jsonField(json, "auth"),
      jsonField(json, "authentication"),
      jsonField(json, "securitySchemes"),
      nestedValue(json, "transport", "auth"),
      nestedValue(json, "authorization", "servers"),
    ],
    (value) =>
      (isJsonObject(value) && !Rec.isEmptyRecord(value)) ||
      (isJsonArray(value) && value.length > 0) ||
      isNonEmpty(value),
  );

const knownSchemes: ReadonlyArray<string> = [
  "oauth2",
  "bearer",
  "apikey",
  "none",
  "http",
  "openidconnect",
];

const isHttpsUrl = (value: JsonValue | undefined): boolean =>
  typeof value === "string" && Str.startsWith(value, "https://");

/** One auth declaration: a known scheme name, or an `https` URL of protected resource metadata. */
const isKnownAuthValue = (value: JsonValue | undefined): boolean => {
  if (typeof value === "string") {
    return Arr.contains(knownSchemes, Str.toLowerCase(value)) || isHttpsUrl(value);
  }
  if (isJsonObject(value)) {
    const scheme = jsonField(value, "type") ?? jsonField(value, "scheme");
    return (
      (typeof scheme === "string" && Arr.contains(knownSchemes, Str.toLowerCase(scheme))) ||
      isHttpsUrl(jsonField(value, "resource_metadata")) ||
      isHttpsUrl(jsonField(value, "protected_resource_metadata"))
    );
  }
  return false;
};

/**
 * The auth part of 4.18 under `mcpCardAuth: "known_scheme"` (2027-01): a
 * known scheme or a metadata URL, not any non-empty string.
 */
const isKnownAuth = (json: JsonObject): boolean => {
  const values = [
    jsonField(json, "auth"),
    jsonField(json, "authentication"),
    nestedValue(json, "transport", "auth"),
  ];
  const schemes = jsonField(json, "securitySchemes");
  const servers = nestedValue(json, "authorization", "servers");
  return (
    Arr.some(values, (value) =>
      isJsonArray(value) ? Arr.some(value, isKnownAuthValue) : isKnownAuthValue(value),
    ) ||
    (isJsonObject(schemes) && Arr.some(Rec.values(schemes), isKnownAuthValue)) ||
    (isJsonArray(servers) && servers.length > 0 && Arr.every(servers, isHttpsUrl))
  );
};

const isDescriptionDeclared = (json: JsonObject): boolean =>
  Arr.some(
    [
      jsonField(json, "description"),
      jsonField(json, "instructions"),
      jsonField(json, "usage"),
      nestedValue(json, "serverInfo", "description"),
    ],
    isNonEmpty,
  );

/** The parts of 4.18: the check, its points and the issue when it fails. */
const serverCardParts: ReadonlyArray<readonly [(json: JsonObject) => boolean, number, string]> = [
  [isIdentityComplete, 3, "missing server identity or version"],
  [isMcpTransportComplete, 4, "missing transport type or endpoint"],
  [areCapabilitiesDeclared, 3, "missing tools/resources/prompts capabilities"],
  [isAuthDeclared, 3, "missing auth metadata"],
  [isDescriptionDeclared, 2, "missing description or instructions"],
];

/** Pass from `passAt` points, partial above zero, else fail. */
const thresholdStatus = (score: number, passAt: number): "pass" | "partial" | "fail" => {
  if (score >= passAt) {
    return "pass";
  }
  return score > 0 ? "partial" : "fail";
};

const scoreServerCardQuality = (
  json: JsonObject,
  endpoint: string,
  authRule: CheckerRules["mcpCardAuth"],
): Checkpoint => {
  const results = Arr.map(serverCardParts, ([check, points, issue]) => ({
    points: (
      check === isAuthDeclared && authRule === "known_scheme" ? isKnownAuth(json) : check(json)
    )
      ? points
      : 0,
    issue,
  }));
  const score = Arr.reduce(results, 0, (sum, part) => sum + part.points);
  // In order of the checks. Elixir keeps the observed list in reverse order.
  const issues = Arr.map(
    Arr.filter(results, (part) => part.points === 0),
    (part) => part.issue,
  );
  const status = thresholdStatus(score, 13);
  return {
    id: "4.18",
    name: "MCP server card quality",
    status,
    score,
    max_score: 15,
    reason_code: reasonCode(status, "mcp_server_card_incomplete"),
    observed: { url: endpoint, score, issues: Arr.reverse(issues) },
    details: "Checked MCP discovery document at %{url}. Issues: %{issues}.",
    details_bindings: {
      url: endpoint,
      issues: issues.length === 0 ? "none" : Arr.join(issues, ", "),
    },
    recommendation:
      status === "pass"
        ? null
        : "Publish an SEP-2127 server card with name, version, description and remotes. This checkpoint also reads capabilities and auth metadata, which SEP-2127 does not define.",
    why: "An MCP server card should be actionable, not just discoverable. Agents need identity, transport, capabilities, and auth metadata before they can connect safely.",
    code_example:
      '{\n  "serverInfo": {"name": "Example MCP", "version": "1.0.0"},\n  "description": "Search and read public product docs.",\n  "transport": {"type": "streamable-http", "endpoint": "https://example.com/mcp"},\n  "capabilities": {"tools": {"listChanged": false}, "resources": {}},\n  "auth": {"type": "oauth2", "authorizationServers": ["https://example.com"]}\n}',
    references: mcpReferences,
  };
};

/** `quality/2`: 4.18. */
export const mcpQuality = (
  baseUrl: string,
  authRule: CheckerRules["mcpCardAuth"] = "any_string",
): Probe<Checkpoint> =>
  Effect.map(fetchFirstJsonMap(mcpDiscoveryPaths, baseUrl), (found) =>
    found === undefined
      ? skipCheckpoint("4.18", "MCP server card quality", 0)
      : scoreServerCardQuality(found.json, found.endpoint, authRule),
  );

/** A current card can list multiple transports in remotes. Prefer a local HTTP transport. */
const cardForProbe = (baseUrl: string, card: JsonObject): JsonObject => {
  const remotes = card["remotes"];
  const [own] = listedServer(card["transport"]);
  if (!isJsonArray(remotes) || (own !== undefined && isLocalEndpoint(baseUrl, own.endpoint))) {
    return card;
  }
  const listed = Arr.filter(remotes.slice(0, 100), isJsonObject);
  const remote =
    Option.getOrUndefined(
      Arr.findFirst(
        listed,
        (item) => item["type"] === "streamable-http" && sameOrigin(baseUrl, item["url"]),
      ),
    ) ?? listed[0];
  return remote === undefined
    ? card
    : { ...card, transport: { type: remote["type"] ?? null, endpoint: remote["url"] ?? null } };
};

interface ListedServer {
  readonly type: JsonValue;
  readonly endpoint: string;
}

/** The server that an item of a card names, or nothing for an item without a URL. */
const listedServer = (item: JsonValue | undefined): ReadonlyArray<ListedServer> => {
  if (!isJsonObject(item)) return [];
  const endpoint = Arr.findFirst([item["endpoint"], item["url"]], isNonEmptyString);
  return Option.isSome(endpoint)
    ? [{ type: item["type"] ?? item["transport"] ?? null, endpoint: endpoint.value }]
    : [];
};

/** At most this number of servers per field of a card. */
const maxListedServers = 100;

const listItems = (value: JsonValue | undefined): ReadonlyArray<JsonValue> =>
  isJsonArray(value) ? value.slice(0, maxListedServers) : [];

/** The servers of a card, in the order `transport`, `remotes`, `endpoints`, `mcpServers`. */
const listedServers = (card: JsonObject): ReadonlyArray<ListedServer> => {
  const servers = card["mcpServers"];
  return Arr.flatMap(
    [
      card["transport"],
      ...listItems(card["remotes"]),
      ...listItems(card["endpoints"]),
      ...(isJsonObject(servers) ? Arr.take(Rec.values(servers), maxListedServers) : []),
    ],
    listedServer,
  );
};

/** An absolute URL on the scanned origin, or an absolute path. */
const isLocalEndpoint = (baseUrl: string, value: string): boolean =>
  sameOrigin(baseUrl, value) || (Str.startsWith(value, "/") && !Str.startsWith(value, "//"));

const isHttpTransport = (type: JsonValue): boolean =>
  typeof type === "string" && Str.includes(downcase(type), "http");

/**
 * The card with the server for the live check in `transport`, and without
 * `transport` when the card names no server URL. The live check probes only a
 * streamable HTTP server on the scanned origin, so such a server comes first,
 * then another server on the origin, then the first server.
 */
export const liveProbeCard = (baseUrl: string, card: JsonObject): JsonObject => {
  const servers = listedServers(card);
  const local = Arr.filter(servers, (item) => isLocalEndpoint(baseUrl, item.endpoint));
  const server = Option.getOrUndefined(
    Option.orElse(
      Arr.findFirst(local, (item) => isHttpTransport(item.type)),
      () => Arr.head([...local, ...servers]),
    ),
  );
  const { transport: _transport, endpoints: _endpoints, mcpServers: _servers, ...rest } = card;
  return server === undefined
    ? rest
    : { ...rest, transport: { type: server.type, endpoint: server.endpoint } };
};

const cardMediaTypes = new Set(["", "application/json", mcpCardMediaType]);

const cardBody = (baseUrl: string, response: JsonResponse): JsonObject | null => {
  const { status, headers, final_url, body } = response;
  const media = downcase(trim(Str.split(headers["content-type"] ?? "", ";")[0] ?? ""));
  if (
    status < 200 ||
    status >= 300 ||
    !sameOrigin(baseUrl, final_url) ||
    !cardMediaTypes.has(media)
  )
    return null;
  return isJsonObject(body) && !Rec.isEmptyRecord(body) ? body : null;
};

const readCard = (baseUrl: string, ref: CatalogCard): Probe<JsonObject | null> =>
  Effect.gen(function* () {
    if (ref.data !== undefined) return isJsonObject(ref.data) ? ref.data : null;
    const fetcher = yield* Fetcher;
    if (!sameOrigin(baseUrl, ref.url) || !fetcher.supports("fetchJsonResponse")) return null;
    const reply = yield* Effect.result(fetcher.fetchJsonResponse(ref.url, mcpCardMediaType));
    if (Result.isFailure(reply)) return null;
    return cardBody(baseUrl, reply.success);
  });

const cardWhy =
  "A server card tells clients where to connect. The live check verifies the endpoint.";
const publishCard =
  "Publish the server card in an AI catalog or at the MCP endpoint followed by /server-card.";
const currentCardReferences = [
  {
    title: "MCP Server Cards (SEP-2127)",
    url: "https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/seps/2127-mcp-server-cards.md",
  },
];

const classifiedCard = (
  baseUrl: string,
  domain: string,
  url: string,
  raw: JsonObject,
  advertised: boolean,
): McpDiscovery | undefined => {
  if (
    !advertised &&
    raw["transport"] === undefined &&
    raw["remotes"] === undefined &&
    raw["serverInfo"] === undefined
  )
    return undefined;
  const json = cardForProbe(baseUrl, raw);
  const cp = classifyMcpDoc(json, url, domain);
  return {
    json,
    endpoint: url,
    checkpoint: {
      ...cp,
      why: cardWhy,
      references: currentCardReferences,
      details:
        cp.status === "pass"
          ? "The MCP server card at %{url} names a remote transport."
          : cp.details,
      details_bindings: { ...cp.details_bindings, url: limitText(url, "url") },
    },
  };
};

const legacyCardResult = (legacy: McpDiscovery, advertised: boolean): McpDiscovery => {
  if (legacy.json !== null && legacy.checkpoint.status === "pass") {
    return {
      ...legacy,
      checkpoint: {
        ...legacy.checkpoint,
        why: cardWhy,
        references: currentCardReferences,
        status: "partial",
        score: 5,
        reason_code: "mcp_discovery_legacy_path",
        details: "The site publishes its MCP server card at the legacy location %{url}.",
        recommendation: publishCard,
      },
    };
  }
  if (legacy.json !== null) return legacy;
  return {
    ...legacy,
    checkpoint: {
      ...legacy.checkpoint,
      why: cardWhy,
      references: currentCardReferences,
      details: advertised
        ? "The catalog advertises an MCP server card, but the scanner could not read it."
        : "The scanner found no MCP server card in a catalog or at a known card location.",
      recommendation: publishCard,
    },
  };
};

const readClassifiedCard = (
  baseUrl: string,
  domain: string,
  ref: CatalogCard,
  advertised: boolean,
): Probe<McpDiscovery | undefined> =>
  Effect.map(readCard(baseUrl, ref), (raw) =>
    raw === null ? undefined : classifiedCard(baseUrl, domain, ref.url, raw, advertised),
  );

const findCatalogCard = (baseUrl: string, domain: string, refs: ReadonlyArray<CatalogCard>) =>
  Effect.gen(function* () {
    const conventional = { url: baseUrl + "/mcp/server-card", data: undefined };
    const seen = new Set<string>();
    let partial: McpDiscovery | undefined;
    // At most three catalog entries can cause a card request.
    for (const ref of [...refs.slice(0, 3), conventional]) {
      if (ref.data === undefined && seen.has(ref.url)) continue;
      if (ref.data === undefined) seen.add(ref.url);
      const found = yield* readClassifiedCard(baseUrl, domain, ref, ref !== conventional);
      if (found?.checkpoint.status === "pass") return { found, seen };
      partial ??= found;
    }
    return { found: partial, seen };
  });

export const discoverCatalogCard = (
  baseUrl: string,
  domain: string,
  refs: ReadonlyArray<CatalogCard>,
): Probe<McpDiscovery> =>
  Effect.gen(function* () {
    const { found: partial, seen } = yield* findCatalogCard(baseUrl, domain, refs);
    if (partial?.checkpoint.status === "pass") return partial;
    const legacy = yield* mcpDiscovery(baseUrl, domain);
    const reserved =
      legacy.json === null
        ? undefined
        : reservedCardUrl(baseUrl, liveProbeCard(baseUrl, legacy.json));
    if (reserved !== undefined && !seen.has(reserved)) {
      const found = yield* readClassifiedCard(
        baseUrl,
        domain,
        { url: reserved, data: undefined },
        false,
      );
      if (found !== undefined) return found;
    }
    return partial ?? legacyCardResult(legacy, refs.length > 0);
  });

export const discoveredQuality = (
  card: McpDiscovery,
  rule: CheckerRules["mcpCardAuth"],
): Checkpoint => {
  return card.json === null
    ? skipCheckpoint("4.18", "MCP server card quality", 0)
    : scoreServerCardQuality(card.json, card.endpoint, rule);
};
