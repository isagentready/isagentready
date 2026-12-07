/**
 * Hostile sites for the registry tests. A hostile site answers every request
 * of every checker: the page, the text resources, the JSON documents and the
 * POST requests. Each answer holds site text in each place where a checker
 * reads one. The transport sits under the real fetcher, so the fetcher rules
 * (body limit, JSON decode, header normalisation) run as in a scan.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import {
  Fetcher,
  makeFetcher,
  type OutboundTransportShape,
  type TransportRequest,
  type TransportResponse,
} from "../../src/fetcher.ts";
import { TransportError } from "../../src/fetch-errors.ts";
import { encodeUtf8 } from "../../src/utf8.ts";
import { jsonText } from "../support/json.ts";

/** One hostile site: a text for each slot, and the shape of the documents. */
export interface HostileSite {
  readonly name: string;
  /** The site text for one slot. The slot name keeps each value apart. */
  readonly text: (slot: string) => string;
  /** The page, when the site has its own page shape (for example a deep tree). */
  readonly page?: string;
  /** A JSON document, when the site has its own document shape. */
  readonly document?: string;
  /** The status of every answer. */
  readonly status?: number;
  /** The media type of robots.txt, when the site serves it as another type. */
  readonly robotsType?: string;
  /** The media type of the page. */
  readonly pageType?: string;
  /** The status of robots.txt, when it differs from `status`. */
  readonly robotsStatus?: number;
  /** A transport failure of each robots.txt request, in place of an answer. */
  readonly robotsFailure?: string;
}

const json = (value: unknown): string => jsonText(value);

/** One JSON document with the members that each document format of the checkers reads. */
const universalDocument = (site: HostileSite): string => {
  const t = site.text;
  const operation = {
    operationId: t("operation-id"),
    summary: t("summary"),
    description: t("description"),
    security: [],
    parameters: [{ name: t("parameter"), in: "query", schema: { type: "string" } }],
    responses: { "200": { description: t("response") }, "404": { description: t("missing") } },
  };
  return json({
    openapi: "3.1.0",
    swagger: "2.0",
    info: { title: t("title"), description: t("info"), version: t("version") },
    servers: [{ url: `https://example.com/${t("server")}` }, { url: "/api" }],
    paths: {
      "/items": { get: operation, post: operation },
      [`/${t("path")}`]: { get: operation },
    },
    components: { securitySchemes: { key: { type: "apiKey", name: t("key"), in: "header" } } },
    name: t("name"),
    description: t("document-description"),
    version: t("document-version"),
    protocolVersion: t("protocol"),
    url: `https://example.com/${t("url")}`,
    transport: { type: "http", endpoint: "/mcp" },
    endpoints: [{ url: "/mcp", transport: t("transport") }],
    capabilities: { tools: {}, resources: {}, payments: t("payments") },
    skills: [{ id: t("skill-id"), name: t("skill"), description: t("skill-description") }],
    supportedInterfaces: [{ url: "https://example.com/a2a", transport: t("interface") }],
    agents: [{ name: t("agent"), url: "https://example.com/agent", description: t("agent-d") }],
    linkset: [
      {
        anchor: "https://example.com/api",
        "service-desc": [{ href: `https://example.com/${t("desc")}`, type: t("type") }],
        item: [{ href: "https://example.com/openapi.json" }],
      },
    ],
    specVersion: t("spec"),
    entries: [{ name: t("entry"), url: `https://example.com/${t("entry-url")}`, kind: t("kind") }],
    $schema: t("schema"),
    jsonrpc: "2.0",
    id: 1,
    result: {
      protocolVersion: "2025-06-18",
      serverInfo: { name: t("server-name"), version: t("server-version") },
      capabilities: { tools: {}, resources: {} },
      tools: [
        {
          name: t("tool"),
          description: t("tool-description"),
          inputSchema: { type: "object", properties: { [t("property")]: { type: "string" } } },
        },
      ],
      resources: [{ uri: `ui://${t("resource")}`, mimeType: t("mime"), name: t("resource-name") }],
      contents: [{ uri: `ui://${t("content")}`, mimeType: t("content-mime"), text: t("ui") }],
    },
    error: { code: t("error-code"), message: t("error-message") },
    policies: [{ uid: t("policy"), permission: [{ action: t("action") }] }],
    keys: [{ kty: "OKP", crv: "Ed25519", x: t("jwk"), kid: t("kid") }],
    authorization_servers: [`https://example.com/${t("auth")}`],
    scopes_supported: [t("scope")],
    issuer: `https://example.com/${t("issuer")}`,
    checkout_sessions: `https://example.com/${t("checkout")}`,
  });
};

const hostileHeaders = (site: HostileSite, contentType: string): TransportResponse["headers"] => {
  const t = site.text;
  return {
    "content-type": contentType,
    link: `</${t("link")}>; rel="service-desc", </llms.txt>; rel="alternate"; type="${t("link-type")}", </.well-known/api-catalog>; rel="api-catalog"`,
    "strict-transport-security": `max-age=${t("hsts")}; includeSubDomains`,
    "content-security-policy": `default-src 'self'; script-src ${t("csp")}`,
    "x-frame-options": t("xfo"),
    "x-content-type-options": t("nosniff"),
    "referrer-policy": t("referrer"),
    "permissions-policy": t("permissions"),
    "access-control-allow-origin": t("cors-origin"),
    "access-control-allow-methods": t("cors-methods"),
    "access-control-allow-headers": t("cors-headers"),
    vary: t("vary"),
    "www-authenticate": `Bearer resource_metadata="https://example.com/${t("rm")}", scope="${t("scope-header")}"`,
    ratelimit: `limit=10, remaining=${t("remaining")}, reset=${t("reset")}`,
    "ratelimit-policy": t("policy-header"),
    "retry-after": t("retry"),
    "x-robots-tag": t("x-robots"),
    "content-signal": t("signal"),
    "last-modified": t("last-modified"),
    server: t("server-header"),
    "mcp-session-id": t("session"),
    "mcp-protocol-version": t("protocol-header"),
  };
};

const defaultPage = (site: HostileSite): string => {
  const t = site.text;
  const ld = json({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": ["Organization", t("org-type")],
        name: t("org"),
        url: "https://example.com",
        sameAs: [t("same")],
      },
      { "@type": ["Product", t("ld-type")], name: t("product"), offers: { "@type": "Offer" } },
      { "@type": "FAQPage", mainEntity: [{ "@type": "Question", name: t("question") }] },
      { "@type": "Article", author: { "@type": "Person", name: t("author") } },
    ],
  });
  return `<!DOCTYPE html><html lang="${t("lang")}"><head><title>${t("page-title")}</title>
<meta name="description" content="${t("meta")}"><meta name="robots" content="${t("meta-robots")}">
<link rel="service-desc" href="/${t("head-link")}"><link rel="alternate" type="text/markdown" href="/${t("md")}">
<link rel="mcp" href="/mcp"><link rel="ai-catalog" href="/${t("catalog-link")}">
<script type="application/ld+json">${ld}</script></head>
<body><header><nav aria-label="${t("nav")}"><a href="/docs/${t("docs-link")}">${t("docs-text")} API docs</a>
<a href="/checkout/${t("checkout-link")}">Checkout</a><a href="/cart">Cart</a></nav></header>
<main><h1>${t("h1")}</h1><h3>${t("h3")}</h3><p>${t("paragraph")}</p>
<img src="/${t("img")}" alt="${t("alt")}"><button aria-label="${t("button")}"></button>
<form action="/cart/${t("form")}" method="post" toolname="${t("toolname")}" tooldescription="${t("tooldesc")}">
<label for="q">${t("label")}</label><input id="q" name="${t("input")}" type="search" autocomplete="${t("auto")}">
<select name="${t("select")}"><option>${t("option")}</option></select></form>
<pre><code class="language-${t("code-lang")}">npm install ${t("package")}</code></pre>
<div role="tab" aria-selected="${t("selected")}" data-shopify="1">${t("tab")}</div></main></body></html>`;
};

const robots = (site: HostileSite): string =>
  `User-agent: *\nAllow: /\nDisallow: /${site.text("disallow")}\nContent-Signal: ${site.text("robots-signal")}\n` +
  `User-agent: GPTBot\nDisallow: /\nSitemap: https://example.com/sitemap.xml\nSitemap: https://example.com/${site.text("sitemap")}\n`;

const sitemap = (site: HostileSite): string =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
  `<url><loc>https://example.com/${site.text("loc")}</loc><lastmod>${site.text("lastmod")}</lastmod></url>` +
  `<url><loc>https://example.com/docs</loc></url></urlset>`;

const llms = (site: HostileSite): string =>
  `# ${site.text("llms-title")}\n\n> ${site.text("llms-summary")}\n\n## Docs\n\n- [${site.text("llms-link")}](https://example.com/docs): ${site.text("llms-d")}\n\n\`\`\`\nnpm install ${site.text("llms-package")}\n\`\`\`\n`;

const pathOf = (url: string): string => {
  const parsed = URL.parse(url);
  return parsed === null ? url : Str.toLowerCase(parsed.pathname);
};

const isJsonPath = (path: string): boolean =>
  Str.endsWith(path, ".json") ||
  path === "/mcp" ||
  Arr.some(["/.well-known/", "openapi", "swagger", "/api", "dns-query", "a2a"], (part) =>
    Str.includes(path, part),
  );

type Route = readonly [
  (path: string, request: TransportRequest) => boolean,
  (site: HostileSite) => readonly [body: string, contentType: string],
];

/** The answer of each kind of request, in order. The page answers every other request. */
const routes: ReadonlyArray<Route> = [
  [
    (path) => Str.endsWith(path, "robots.txt"),
    (site) => [robots(site), site.robotsType ?? "text/plain"],
  ],
  [(path) => Str.includes(path, "sitemap"), (site) => [sitemap(site), "application/xml"]],
  [
    (path) => Str.endsWith(path, ".txt") || Str.endsWith(path, ".md"),
    (site) => [llms(site), "text/markdown"],
  ],
  [
    (path, request) => request.method === "POST" || isJsonPath(path),
    (site) => [site.document ?? universalDocument(site), "application/json"],
  ],
];

/** The answer of a hostile site to one request. */
const answer = (site: HostileSite, request: TransportRequest): TransportResponse => {
  const path = pathOf(request.url);
  const route = Arr.findFirst(routes, ([matches]) => matches(path, request));
  const [body, contentType] =
    route._tag === "Some"
      ? route.value[1](site)
      : [site.page ?? defaultPage(site), site.pageType ?? "text/html; charset=utf-8"];
  const robotsStatus = Str.endsWith(path, "robots.txt") ? site.robotsStatus : undefined;
  return {
    status: robotsStatus ?? site.status ?? 200,
    headers: hostileHeaders(site, contentType),
    body: encodeUtf8(body),
    final_url: request.url,
  };
};

/** The transport of a hostile site. Every request gets an answer. */
const hostileTransport = (site: HostileSite): OutboundTransportShape => ({
  exchange: (request) =>
    site.robotsFailure !== undefined && Str.endsWith(pathOf(request.url), "robots.txt")
      ? Effect.fail(new TransportError({ reason: site.robotsFailure }))
      : Effect.sync(() => answer(site, request)),
  tcpReachable: () => Effect.succeed(true),
});

/** The `Fetcher` of a hostile site: the scanner fetcher on the hostile transport. */
export const hostileFetcher = (site: HostileSite): Layer.Layer<Fetcher> =>
  Layer.succeed(Fetcher)(makeFetcher(hostileTransport(site)));
