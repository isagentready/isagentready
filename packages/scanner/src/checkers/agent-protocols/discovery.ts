/**
 * Port of `AgentProtocols.Discovery`: 4.6 agents.json and 4.10 API Catalog
 * (RFC 9727 and RFC 9264).
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint, CheckpointReference } from "../../checkpoint.ts";
import { downcase, trim } from "../../elixir.ts";
import { Fetcher } from "../../fetcher.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { parseUri } from "../../uri.ts";
import type { JsonObject, Probe } from "./module.ts";
import {
  atEndpoint,
  fetchFirstJson,
  isValidHttpEndpoint,
  isValidHttpUrl,
  jsonField,
} from "./support.ts";

const agentsJsonPaths: ReadonlyArray<string> = ["/.well-known/agents.json", "/agents.json"];
const apiCatalogPath = "/.well-known/api-catalog";

// ── 4.6 agents.json (10 points) ─────────────────────────────────────────────

const agentsJsonWhy =
  "agents.json provides a directory of AI agent endpoints on your site. It helps agent orchestration systems discover and connect to your available AI services.";

const agentsJsonReferences: ReadonlyArray<CheckpointReference> = [
  { title: "A2A 1.0 specification", url: "https://a2a-protocol.org/latest/specification/" },
  { title: "Model Context Protocol", url: "https://modelcontextprotocol.io" },
];

const isValidAgentsJson = (json: JsonObject): boolean => {
  const agents = jsonField(json, "agents");
  return (
    isJsonArray(agents) &&
    Arr.some(
      agents,
      (agent) =>
        isJsonObject(agent) &&
        Arr.some(["endpoint", "url"], (key) => isValidHttpEndpoint(jsonField(agent, key))),
    )
  );
};

/** `agents_json/3`: 4.6. */
export const agentsJson = (baseUrl: string, domain: string): Probe<Checkpoint> =>
  Effect.map(fetchFirstJson(agentsJsonPaths, baseUrl, isValidAgentsJson), (found): Checkpoint =>
    found === undefined
      ? {
          id: "4.6",
          name: "agents.json",
          status: "fail",
          score: 0,
          max_score: 10,
          reason_code: "agents_json_missing",
          observed: { paths: ["/.well-known/agents.json", "/agents.json"] },
          details: "No agents.json found at /.well-known/agents.json or /agents.json.",
          recommendation:
            "Create an agents.json file at /.well-known/agents.json with your agent endpoint definitions.",
          why: agentsJsonWhy,
          code_example: `{\n  "agents": [\n    {\n      "name": "Support Agent",\n      "description": "Handles customer inquiries",\n      "url": "https://${domain}/agents/support",\n      "protocol": "a2a"\n    }\n  ]\n}`,
          references: agentsJsonReferences,
        }
      : {
          id: "4.6",
          name: "agents.json",
          status: "pass",
          score: 10,
          max_score: 10,
          details: "Found valid agents.json at %{url} with agent endpoint definitions.",
          details_bindings: { url: found.endpoint, surface_evidence: ["api"] },
          recommendation: null,
          why: agentsJsonWhy,
          code_example: null,
          references: agentsJsonReferences,
        },
  );

// ── 4.10 API Catalog (10 points) ────────────────────────────────────────────

const apiCatalogWhy =
  "API Catalog (RFC 9727 + RFC 9264 Linkset) gives agents a single discovery endpoint listing every API the site offers, with machine-readable links to OpenAPI specs (service-desc), human docs (service-doc), and health endpoints. Cloudflare's isitagentready.com scores this as part of Level 3 readiness.";

const apiCatalogReferences: ReadonlyArray<CheckpointReference> = [
  { title: "RFC 9727 API Catalog", url: "https://datatracker.ietf.org/doc/rfc9727/" },
  { title: "RFC 9264 Linkset", url: "https://datatracker.ietf.org/doc/rfc9264/" },
];

const apiCatalogExample =
  '{\n  "linkset": [\n    {\n      "anchor": "https://example.com/api/v1",\n      "service-desc": [\n        {"href": "https://example.com/openapi.json", "type": "application/openapi+json"}\n      ],\n      "service-doc": [\n        {"href": "https://example.com/docs", "type": "text/html"}\n      ],\n      "status": [\n        {"href": "https://example.com/health", "type": "application/json"}\n      ]\n    }\n  ]\n}';

const isValidRelationLinks = (links: JsonValue | undefined): boolean =>
  isJsonArray(links) &&
  Arr.some(links, (link) => isJsonObject(link) && isValidHttpEndpoint(jsonField(link, "href")));

/**
 * `valid_api_catalog?/1`. RFC 9727 section 3 allows two link context
 * shapes: the catalog itself with `item` links to each API, and one context
 * per API with service-desc, service-doc or status links.
 */
export const isValidApiCatalog = (linkset: ReadonlyArray<JsonValue>): boolean =>
  Arr.some(
    linkset,
    (entry) =>
      isJsonObject(entry) &&
      isValidHttpUrl(jsonField(entry, "anchor")) &&
      Arr.some(["service-desc", "service-doc", "status", "item"], (relation) =>
        isValidRelationLinks(jsonField(entry, relation)),
      ),
  );

const apiCatalogFromJson = (json: JsonValue, endpoint: string): Checkpoint | undefined => {
  const linkset = isJsonObject(json) ? jsonField(json, "linkset") : undefined;
  if (isJsonArray(linkset)) {
    return isValidApiCatalog(linkset)
      ? {
          id: "4.10",
          name: "API Catalog (RFC 9727)",
          status: "pass",
          score: 10,
          max_score: 10,
          details:
            "Found valid API Catalog at %{url} with linkset entries containing service-desc, service-doc, or status link relations.",
          details_bindings: { url: endpoint, surface_evidence: ["api"] },
          recommendation: null,
          why: apiCatalogWhy,
          code_example: null,
          references: apiCatalogReferences,
        }
      : {
          id: "4.10",
          name: "API Catalog (RFC 9727)",
          status: "partial",
          score: 5,
          max_score: 10,
          reason_code: "api_catalog_linkset_entries_invalid",
          observed: { url: endpoint, linkset_entries: linkset.length },
          details:
            "Found linkset at %{url} but no entries have anchor plus item, service-desc, service-doc, or status link relations.",
          details_bindings: { url: endpoint },
          recommendation:
            "Each linkset entry should have an anchor string and at least one of: item (RFC 9727 catalog context), service-desc, service-doc, or status link relation arrays.",
          why: apiCatalogWhy,
          code_example: apiCatalogExample,
          references: apiCatalogReferences,
        };
  }
  if (isJsonObject(json) || isJsonArray(json)) {
    return atEndpoint(
      {
        id: "4.10",
        name: "API Catalog (RFC 9727)",
        status: "partial",
        score: 5,
        max_score: 10,
        reason_code: "api_catalog_linkset_missing",
        details:
          'Endpoint at %{url} returns JSON but is missing the required "linkset" array (RFC 9264).',
        recommendation:
          'Return application/linkset+json with a top-level "linkset" array per RFC 9264.',
        why: apiCatalogWhy,
        code_example: apiCatalogExample,
        references: apiCatalogReferences,
      },
      endpoint,
    );
  }
  return undefined;
};

const apiFormat = /openapi|swagger|raml|wsdl/;
const dataMediaTypes: ReadonlySet<string> = new Set([
  "",
  "application/json",
  "application/x-yaml",
  "application/yaml",
  "text/x-yaml",
  "text/yaml",
]);

// Files that describe no REST API, also when the path names a format.
const otherFile = /\.(?:atom|html?|md|pdf|rss|txt|xhtml|xsd)$/;
const agentCard = /\/(?:server|agent)-card(?:\.json)?$/;
const agentDocument = /^\/\.well-known\/(?:a2a|acp|agent|ai-|api-catalog|mcp|oauth-|openid-|ucp)/;

const otherDocument = (path: string): boolean =>
  Arr.some([otherFile, agentCard, agentDocument], (pattern) => pattern.test(path));

const canHoldDescription = (media: string, path: string): boolean =>
  dataMediaTypes.has(media) || (apiFormat.test(path) && !Str.includes(media, "html"));

/**
 * A `service-desc` link that can describe a REST API. A catalog can also name
 * an MCP server card, an agent card, a feed or a docs page in this relation.
 * A link with an API format in its media type counts. Any other link counts
 * when it has a JSON or YAML type, or no type, or an API format in its path,
 * and it is no web page and no agent document.
 */
const isApiDescription = (link: JsonObject): boolean => {
  const type = jsonField(link, "type");
  const href = jsonField(link, "href");
  const media = typeof type === "string" ? downcase(trim(Str.split(type, ";")[0])) : "";
  const path = typeof href === "string" ? downcase(parseUri(trim(href)).path ?? "") : "";
  return apiFormat.test(media) || (canHoldDescription(media, path) && !otherDocument(path));
};

/** The URLs of the REST API descriptions that a catalog names, at most 100. */
const apiDescriptions = (json: JsonValue): ReadonlyArray<string> => {
  const linkset = isJsonObject(json) ? jsonField(json, "linkset") : undefined;
  const links = Arr.flatMap(isJsonArray(linkset) ? linkset.slice(0, 100) : [], (entry) => {
    const relation = isJsonObject(entry) ? jsonField(entry, "service-desc") : undefined;
    return isJsonArray(relation) ? relation.slice(0, 100) : [];
  });
  return Arr.take(
    Arr.dedupe(
      Arr.flatMap(links, (link) => {
        const href = isJsonObject(link) && isApiDescription(link) ? jsonField(link, "href") : null;
        return typeof href === "string" && isValidHttpEndpoint(href) ? [trim(href)] : [];
      }),
    ),
    100,
  );
};

/** The REST API descriptions in the API catalog of the site. The scan cache holds the catalog. */
export const catalogApiDescriptions = (baseUrl: string): Probe<ReadonlyArray<string>> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const result = yield* Effect.result(fetcher.fetchJson(baseUrl + apiCatalogPath));
    return Result.isSuccess(result) ? apiDescriptions(result.success) : [];
  });

/**
 * `api_catalog/2`: 4.10. With `markServiceDesc` (methodology 2027-01) a
 * passed catalog records whether it names an API description; the surface
 * rule reads that evidence.
 */
export const apiCatalog = (baseUrl: string, markServiceDesc = false): Probe<Checkpoint> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const endpoint = baseUrl + apiCatalogPath;
    const result = yield* Effect.result(fetcher.fetchJson(endpoint));
    const catalog = Result.isSuccess(result)
      ? apiCatalogFromJson(result.success, endpoint)
      : undefined;
    const found =
      markServiceDesc && catalog !== undefined && Result.isSuccess(result)
        ? { ...catalog, evidence: { service_desc: apiDescriptions(result.success).length > 0 } }
        : catalog;
    return (
      found ?? {
        id: "4.10",
        name: "API Catalog (RFC 9727)",
        status: "fail",
        score: 0,
        max_score: 10,
        reason_code: "api_catalog_missing",
        observed: { url: endpoint },
        details: "No API Catalog found at /.well-known/api-catalog.",
        recommendation:
          "Serve an RFC 9727 API Catalog at /.well-known/api-catalog with a linkset of service-desc, service-doc, and status links.",
        why: apiCatalogWhy,
        code_example: apiCatalogExample,
        references: apiCatalogReferences,
      }
    );
  });
