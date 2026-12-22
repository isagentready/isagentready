/**
 * The routes of the discovery documents. Port of the `:well_known` and
 * `:agent_markdown` scopes of the router and of the `cache_control` plug of
 * `WellKnownController`: each document is public for an hour (a day at the
 * CDN) and readable from any origin. The `:well_known` scope accepts only
 * JSON clients, as `accepts(["json"])` does.
 *
 * `/openapi.json` is the document of `IsAgentReadyApi` (`contract/document.ts`),
 * which `pnpm api:contract` compares with the contract.
 */
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import type { ServerFeatures } from "../config/features.ts";
import { notModified } from "../http/frame/conditional.ts";
import { encodeJson } from "../http/frame/json.ts";
import { contractDocument } from "../http/contract/document.ts";
import { notAcceptable, requestAcceptsJson } from "../http/frame/negotiation.ts";
import {
  agentCard,
  agentsDirectory,
  aiCatalog,
  apiCatalog,
  agentsMarkdown,
  authMarkdown,
  mcpDocument,
  serverCard,
} from "./documents.ts";
import { skillMarkdown, skillsIndex } from "../mcp/agentContract.ts";
import { baseUrlOf, type Site, siteForHost } from "./sites.ts";

const WELL_KNOWN_HEADERS = {
  "cache-control": "public, max-age=3600, s-maxage=86400",
  "access-control-allow-origin": "*",
};

const json = (body: unknown, contentType: string): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(body, {
    contentType: `${contentType}; charset=utf-8`,
    headers: WELL_KNOWN_HEADERS,
  });

/** A route of the `:well_known` scope: JSON clients only. */
const wellKnown = (
  path: HttpRouter.PathInput,
  render: (site: Site) => HttpServerResponse.HttpServerResponse,
) =>
  HttpRouter.add(
    "GET",
    path,
    Effect.map(Effect.service(HttpServerRequest.HttpServerRequest), (request) =>
      requestAcceptsJson(request) ? render(siteForHost(request.headers["host"])) : notAcceptable(),
    ),
  );

/** A route of the `:agent_markdown` scope: Markdown for any client. */
const markdown = (path: HttpRouter.PathInput, render: (site: Site) => string) =>
  HttpRouter.add(
    "GET",
    path,
    Effect.map(Effect.service(HttpServerRequest.HttpServerRequest), (request) =>
      HttpServerResponse.text(render(siteForHost(request.headers["host"])), {
        contentType: "text/markdown; charset=utf-8",
        headers: WELL_KNOWN_HEADERS,
      }),
    ),
  );

/** `skills_index/1` of the site: JSON clients only, as the `:well_known` scope. */
const skillsIndexRoute = (path: HttpRouter.PathInput, features: ServerFeatures) =>
  HttpRouter.add(
    "GET",
    path,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (!requestAcceptsJson(request)) {
        return notAcceptable();
      }
      const site = siteForHost(request.headers["host"]);
      return json(yield* skillsIndex(baseUrlOf(site), features), "application/json");
    }),
  );

/** `skill/2`: one skill file, or `404` with a plain text body. */
const skillRoute = (features: ServerFeatures) =>
  HttpRouter.add(
    "GET",
    "/.well-known/agent-skills/:name/SKILL.md",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (!requestAcceptsJson(request)) {
        return notAcceptable();
      }
      const params = yield* HttpRouter.params;
      return Option.match(skillMarkdown(params["name"] ?? "", features), {
        onNone: () =>
          HttpServerResponse.text("Skill not found", {
            status: 404,
            contentType: "text/plain; charset=utf-8",
            headers: WELL_KNOWN_HEADERS,
          }),
        onSome: (text) =>
          HttpServerResponse.text(text, {
            contentType: "text/markdown; charset=utf-8",
            headers: WELL_KNOWN_HEADERS,
          }),
      });
    }),
  );

/**
 * The text of the contract, built on the first request for it. The build takes about 13 ms of
 * CPU. At the top level it ran at each start of the Worker, and the start of the Worker has a
 * CPU limit (docs/operations/cutover.md, gap 11).
 */
const openApiCache = new Map<boolean, string>();
const openApiText = (pageScans: boolean): string => {
  const cached = openApiCache.get(pageScans);
  if (cached !== undefined) {
    return cached;
  }
  const text = Option.getOrElse(encodeJson(contractDocument(pageScans)), () => "{}");
  openApiCache.set(pageScans, text);
  return text;
};

/**
 * `Plug.Static` of `priv/static/openapi.json`: public, with a strong entity
 * tag. A matching `If-None-Match` gets `304`.
 */
const openApi = (pageScans: boolean) =>
  HttpRouter.add(
    "GET",
    "/openapi.json",
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const text = openApiText(pageScans);
      const digest = yield* Effect.promise(() =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
      );
      const headers = {
        "cache-control": "public",
        etag: `"${Str.slice(0, 16)(Hex.encode(new Uint8Array(digest)))}"`,
      };
      return notModified(request, headers.etag)
        ? HttpServerResponse.empty({ status: 304, headers })
        : HttpServerResponse.text(text, { contentType: "application/json", headers });
    }),
  );

/**
 * The discovery routes. `mcpApp` lists the entry tools and the resource of the app view.
 * `pageScans` lists the page scan endpoints in `/openapi.json`.
 */
export const discoveryRoutes = (
  features: ServerFeatures,
): Layer.Layer<never, never, HttpRouter.HttpRouter> =>
  Layer.mergeAll(
    wellKnown("/.well-known/agent.json", (site) => json(agentCard(site), "application/json")),
    wellKnown("/.well-known/agent-card.json", (site) => json(agentCard(site), "application/json")),
    wellKnown("/.well-known/mcp/server-card.json", (site) =>
      json(serverCard(site), "application/mcp-server-card+json"),
    ),
    wellKnown("/mcp/server-card", (site) =>
      json(serverCard(site), "application/mcp-server-card+json"),
    ),
    wellKnown("/.well-known/agents.json", (site) =>
      json(agentsDirectory(site), "application/json"),
    ),
    wellKnown("/.well-known/api-catalog", (site) =>
      json(apiCatalog(site), "application/linkset+json"),
    ),
    wellKnown("/.well-known/ai-catalog.json", (site) => json(aiCatalog(site), "application/json")),
    wellKnown("/.well-known/mcp.json", (site) =>
      json(mcpDocument(site, features), "application/json"),
    ),
    skillsIndexRoute("/.well-known/agent-skills/index.json", features),
    skillsIndexRoute("/.well-known/skills/index.json", features),
    skillRoute(features),
    markdown("/auth.md", authMarkdown),
    markdown("/AGENTS.md", (site) => agentsMarkdown(site, features)),
    openApi(features.pageScans),
  );
