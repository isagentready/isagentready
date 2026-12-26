/**
 * The request pipeline of the Worker: one place for the URL rules, the response headers and the
 * hand-off to TanStack Start. A port of the endpoint, the router pipelines and the plugs of
 * Phoenix. `server.ts` gives the real dependencies, the tests give fakes.
 */
import { preferredLocale, type Locale } from "@isagentready/i18n";
import {
  aboutMarkdown,
  contactMarkdown,
  homeMarkdown,
  markdownResponse,
  mergeVary,
  notFoundMarkdown,
  prefersMarkdown,
  privacyMarkdown,
} from "../server/site-markdown.ts";
import { boundedBody } from "./bounded-body.ts";
import { internalApi } from "../server/internal-api.ts";
import { isScanReportPath, scanReportMarkdown } from "../server/scan-markdown.ts";
import { linkHeader } from "./agent-resources.ts";
import { shellConfig } from "./config.ts";
import type { ShellConfig } from "./context.ts";
import { blockedRobotsTxt, indexingHeaders, searchIndexing } from "@isagentready/api/indexing";
import { hostRedirect, localeRedirect, rootRedirect, type Redirect } from "./redirects.ts";
import { browserHeaders, createNonce, defaultCacheControl, pageCacheControl } from "./security.ts";
import { isLeadPath, leadCsp, leadHeaders } from "./leads-private.ts";
import {
  isMonitoringPath,
  isMonitoringTokenPath,
  monitoringHeaders,
} from "./monitoring-private.ts";
import { type PagePath, scanPrivateHeaders } from "./page-scan-private.ts";
import type { ApiFetcher } from "../server/internal-api.ts";
import { outcomeImportPost, outcomeImportTarget } from "../server/monitoring-outcomes.ts";
import {
  auditHeaders,
  brandRedirect,
  isAuditPath,
  PRIVATE_MARK,
  withOwnerToken,
} from "./site-audit-session.ts";
import { siteBaseUrl, siteForHost, type Site } from "./site.ts";

/** How a path is served, from the route table of the router. */
type PathKind =
  /** A page or a server route below `/:locale`: the browser pipeline. */
  | "locale"
  /** A route outside `/:locale` that the router serves, for example `/sitemap.xml`. */
  | "plain"
  /** A path of the API unit. The Worker forwards it to the API Worker. */
  | "api"
  /** No route. */
  | "none";

export type PipelineDependencies = {
  readonly env: object;
  /** The TanStack Start handler. */
  readonly start: (
    request: Request,
    context: { readonly shell: ShellConfig; readonly nonce: string },
  ) => Promise<Response>;
  /** The API Worker behind the service binding. */
  readonly api: (request: Request) => Promise<Response>;
  /** The same binding with the shared secret of the internal endpoints (`server/internal-api.ts`). */
  readonly internal: ApiFetcher;
  /** The kind of a path and the HTTP methods of its route. */
  readonly route: (pathname: string) => RouteInfo;
  /** Reports whether a published benchmark exists for navigation links. */
  readonly publishedBenchmark?: (() => Promise<boolean>) | undefined;
};

export type RouteInfo = { readonly kind: PathKind; readonly methods: ReadonlySet<string> };

/** The base path of the TanStack Start server functions. */
const serverFunctionBase = "/_serverFn/";

/**
 * The largest body of a request that reaches the router. TanStack Start reads
 * and parses the whole body of a server function call before its validator
 * runs, so the pipeline bounds the body of each request first, whatever its
 * path: the router can match a server function on a path that differs from
 * `/_serverFn/` in its encoding. The largest body of the product, a tool form
 * with a paste of 256 KiB, is far below.
 */
const maxRouterBody = 1024 * 1024;

const tooLarge = (): Response =>
  new Response("Request Entity Too Large", {
    status: 413,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

/** A request with its body read up to the limit, or `null` for a larger body. */
const boundedRequest = async (request: Request): Promise<Request | null> => {
  if (request.method === "GET" || request.method === "HEAD") {
    return request;
  }
  const body = await boundedBody(request, maxRouterBody);
  return body === null
    ? null
    : new Request(request.url, { method: request.method, headers: request.headers, body });
};

/** The paths of the API unit (`docs/architecture/web-routes.md`). */
const apiPrefixes = ["/api/", "/a2a/"];
const apiPaths = new Set([
  "/api",
  // The Stripe webhook of the site audits. The API Worker reads its raw body.
  "/billing/site-audits/webhook",
  "/mcp",
  "/mcp/server-card",
  "/AGENTS.md",
  "/auth.md",
  "/openapi.json",
  "/.well-known/agent.json",
  "/.well-known/agent-card.json",
  "/.well-known/mcp.json",
  "/.well-known/mcp/server-card.json",
  "/.well-known/agents.json",
  "/.well-known/api-catalog",
  "/.well-known/ai-catalog.json",
  "/.well-known/agent-skills/index.json",
  "/.well-known/skills/index.json",
]);
const skillPath = /^\/\.well-known\/agent-skills\/[^/]+\/SKILL\.md$/;

/** A path of the API unit. Each other `/.well-known` path is a 404 of the shell, as in Phoenix. */
const isApiPath = (pathname: string): boolean =>
  apiPaths.has(pathname) ||
  skillPath.test(pathname) ||
  apiPrefixes.some((prefix) => pathname.startsWith(prefix));

const withHeaders = (
  response: Response,
  headers: ReadonlyArray<readonly [string, string]>,
): Response => {
  const result = new Response(response.body, response);
  for (const [name, value] of headers) {
    result.headers.set(name, value);
  }
  return result;
};

const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** The body of `Phoenix.Controller.redirect/2`. */
const redirectBody = (location: string): string =>
  `<html><body>You are being <a href="${escapeHtml(location)}">redirected</a>.</body></html>`;

const redirectResponse = (redirect: Redirect): Response =>
  new Response(redirectBody(redirect.location), {
    status: redirect.status,
    headers: {
      location: redirect.location,
      "content-type": "text/html; charset=utf-8",
      ...(redirect.vary === undefined ? {} : { vary: redirect.vary }),
    },
  });

/** Plug sets `cache-control` on each response that has none. */
const withDefaultCacheControl = (response: Response): Response =>
  response.headers.has("cache-control")
    ? response
    : withHeaders(response, [["cache-control", defaultCacheControl]]);

/** A redirect of the router gets the body of a Phoenix redirect. */
const withRedirectBody = async (response: Response): Promise<Response> => {
  const location = response.headers.get("location");
  if (response.status < 300 || response.status >= 400 || location === null) {
    return response;
  }
  await response.body?.cancel();
  const headers = new Headers(response.headers);
  headers.set("content-type", "text/html; charset=utf-8");
  return new Response(redirectBody(location), { status: response.status, headers });
};

/**
 * Phoenix accepts `html`, `md` and `json` on the pages and renders HTML for each. TanStack Start
 * answers 406 when `Accept` names no HTML. The pipeline gives the router an HTML `Accept` for
 * these formats, and keeps the other values, which give 406 in both applications.
 */
const acceptedPageFormats =
  /(^|,)\s*(text\/html|\*\/\*|text\/\*|text\/markdown|application\/json|application\/\*)\s*(;|,|$)/i;

const pageRequest = (request: Request): Request => {
  const accept = request.headers.get("accept");
  if (
    accept === null ||
    /(^|,)\s*(\*\/\*|text\/html)/i.test(accept) ||
    !acceptedPageFormats.test(accept)
  ) {
    return request;
  }
  const headers = new Headers(request.headers);
  headers.set("accept", "text/html");
  return new Request(request, { headers });
};

type MarkdownSitePage = "home" | "about" | "contact" | "privacy";

type PageMarkdownTarget = {
  readonly locale: Locale;
  readonly page: MarkdownSitePage;
};

/**
 * `PublicReportNegotiation` for the site pages: `/:locale`, `/:locale/about`, `/:locale/contact`
 * and `/:locale/privacy`.
 */
const pageMarkdownTarget = (pathname: string): PageMarkdownTarget | null => {
  const [locale, page, ...rest] = pathname.split("/").filter((segment) => segment !== "");
  if ((locale !== "en" && locale !== "nl") || rest.length > 0) {
    return null;
  }
  switch (page) {
    case undefined:
      return { locale, page: "home" };
    case "about":
    case "contact":
    case "privacy":
      return { locale, page };
    default:
      return null;
  }
};

const renderPageMarkdown = (target: PageMarkdownTarget, site: Site, shell: ShellConfig): string => {
  switch (target.page) {
    case "home":
      return homeMarkdown(site, target.locale);
    case "about":
      return aboutMarkdown(site, shell, target.locale);
    case "contact":
      return contactMarkdown(site, shell, target.locale);
    case "privacy":
      return privacyMarkdown(site, target.locale);
  }
};

/** `NotFound.render/1` asks JSON clients for problem details. */
const acceptsJson = (accept: string | null): boolean => {
  const value = (accept ?? "").toLowerCase();
  return value.includes("application/json") && !value.includes("text/html");
};

const problemNotFound = (origin: string, pathname: string): Response => {
  const detail = `${pathname} does not exist. Start from /sitemap.xml or /llms.txt.`;
  return new Response(
    JSON.stringify({
      type: `${origin}/problems/not-found`,
      title: "Not found",
      status: 404,
      detail,
      instance: pathname,
      error: "not_found",
      message: detail,
    }),
    { status: 404, headers: { "content-type": "application/problem+json; charset=utf-8" } },
  );
};

/** The 404 in the representation that the client asks for, as `NotFound.render/1`. */
const notFoundRepresentation = async (
  response: Response,
  request: Request,
  site: Site,
  pathname: string,
): Promise<Response> => {
  const accept = request.headers.get("accept");
  if (response.status !== 404 || (!prefersMarkdown(accept) && !acceptsJson(accept))) {
    return response;
  }
  await response.body?.cancel();
  return prefersMarkdown(accept)
    ? markdownResponse(404, notFoundMarkdown(site, pathname), null)
    : problemNotFound(siteBaseUrl(site), pathname);
};

type Context = {
  readonly request: Request;
  readonly url: URL;
  readonly site: Site;
  readonly shell: ShellConfig;
  readonly nonce: string;
  readonly links: ReadonlyArray<readonly [string, string]>;
  readonly browser: ReadonlyArray<readonly [string, string]>;
  readonly dependencies: PipelineDependencies;
};

const readOnlyMethods = new Set(["GET", "HEAD"]);

const isReadOnly = (context: Context): boolean => readOnlyMethods.has(context.request.method);

const scanExportFormats = new Set(["markdown", "prompt"]);

const hasScanExport = (url: URL): boolean => {
  const format = url.searchParams.get("export");
  return format !== null && scanExportFormats.has(format);
};

type MarkdownNegotiation =
  | { readonly kind: "none" }
  | { readonly kind: "site"; readonly target: PageMarkdownTarget }
  | { readonly kind: "scan" };

const markdownNegotiation = (context: Context): MarkdownNegotiation => {
  if (!isReadOnly(context)) {
    return { kind: "none" };
  }
  const target = pageMarkdownTarget(context.url.pathname);
  if (target !== null) {
    return { kind: "site", target };
  }
  return !hasScanExport(context.url) && isScanReportPath(context.url.pathname)
    ? { kind: "scan" }
    : { kind: "none" };
};

/** Whether the pipeline negotiates the response on `Accept` (representation, 404 or 406). */
const isAcceptNegotiated = (context: Context, response: Response): boolean =>
  response.status === 404 ||
  response.status === 406 ||
  (isReadOnly(context) && context.url.pathname === "/") ||
  markdownNegotiation(context).kind !== "none";

/** A response of the browser pipeline: the security headers, `Link`, `cache-control` and `Vary`. */
const browserResponse = (context: Context, response: Response): Response =>
  withHeaders(response, [
    ...context.browser,
    [
      "cache-control",
      // The page rule applies to a page only: an error or a 404 must not stay in the cache.
      (response.status === 200 ? pageCacheControl(context.url.pathname) : null) ??
        response.headers.get("cache-control") ??
        defaultCacheControl,
    ],
    ...(isAcceptNegotiated(context, response)
      ? [["vary", mergeVary(response.headers.get("vary"), "Accept")] as const]
      : []),
  ]);

/**
 * The 404 of a path without a route, or of a method that the route does not have. The router
 * renders its 404 page for a path that no route matches, in the locale of the path.
 */
const notFound = async (context: Context): Promise<Response> => {
  const locale = context.url.pathname.split("/")[1] === "nl" ? "nl" : "en";
  const missing = new URL(`/${locale}/__no-such-page`, context.url);
  const page = await context.dependencies.start(
    pageRequest(new Request(missing, { headers: context.request.headers })),
    { shell: context.shell, nonce: context.nonce },
  );
  return browserResponse(
    context,
    await notFoundRepresentation(page, context.request, context.site, context.url.pathname),
  );
};

/** `Phoenix.NotAcceptableError`: the browser pipeline accepts HTML, Markdown and JSON. */
const notAcceptable = (context: Context): Response =>
  browserResponse(
    context,
    new Response("Not Acceptable", {
      status: 406,
      headers: { "content-type": "text/html; charset=utf-8" },
    }),
  );

const acceptable = (request: Request): boolean => {
  const accept = request.headers.get("accept");
  return accept === null || accept.trim() === "" || acceptedPageFormats.test(accept);
};

const healthPaths = new Set(["/health", "/health/"]);

const health = (context: Context): Promise<Response> | Response =>
  isReadOnly(context)
    ? new Response("ok", {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": defaultCacheControl,
        },
      })
    : notFound(context);

/** `GET /`: the Markdown overview for a Markdown client, else the redirect by `Accept-Language`. */
const root = (context: Context): Response => {
  const acceptLanguage = context.request.headers.get("accept-language");
  const response = prefersMarkdown(context.request.headers.get("accept"))
    ? markdownResponse(
        200,
        homeMarkdown(context.site, preferredLocale(acceptLanguage)),
        "Accept, Accept-Language",
      )
    : redirectResponse(rootRedirect(acceptLanguage));
  return browserResponse(context, response);
};

/** The server functions of TanStack Start. A call without a function id is a 404. */
const serverFunction = async (context: Context): Promise<Response> =>
  context.url.pathname.length > serverFunctionBase.length
    ? withDefaultCacheControl(
        privateServerFunction(
          await context.dependencies.start(context.request, {
            shell: context.shell,
            nonce: context.nonce,
          }),
        ),
      )
    : notFound(context);

/**
 * A server function that answers private data (an audit order) marks its response. The pipeline
 * then gives it the private headers of the audit pages and removes the mark.
 */
const privateServerFunction = (response: Response): Response => {
  if (response.headers.get(PRIVATE_MARK) !== "1") {
    return response;
  }
  const result = withHeaders(response, auditHeaders);
  result.headers.delete(PRIVATE_MARK);
  return result;
};

/** A page below `/:locale`, or a legacy path that redirects into it. */
const page = async (context: Context, route: RouteInfo): Promise<Response> => {
  const redirect =
    route.kind === "locale"
      ? null
      : localeRedirect(
          context.url.pathname,
          (rest) => context.dependencies.route(`/en${rest}`).kind === "locale",
        );
  if (redirect !== null) {
    return browserResponse(context, redirectResponse(redirect));
  }
  if (route.kind !== "locale") {
    return notFound(context);
  }
  const response = await withRedirectBody(
    await context.dependencies.start(pageRequest(context.request), {
      shell: context.shell,
      nonce: context.nonce,
    }),
  );
  return browserResponse(
    context,
    await notFoundRepresentation(response, context.request, context.site, context.url.pathname),
  );
};

/** A route outside `/:locale`, for example `/sitemap.xml`. It answers only its methods. */
const plainRoute = async (context: Context, route: RouteInfo): Promise<Response> =>
  route.methods.has(context.request.method)
    ? withDefaultCacheControl(
        await context.dependencies.start(context.request, {
          shell: context.shell,
          nonce: context.nonce,
        }),
      )
    : notFound(context);

/**
 * The Markdown of a completed scan report (`PublicReportNegotiation`), with its canonical path in
 * `Link` before the links of the site. `null` when no completed report exists for the path.
 */
const scanMarkdownOf = async (context: Context): Promise<Response | null> => {
  // `/internal/*` of the API Worker requires the shared secret of the binding.
  const api = internalApi({
    API: { fetch: context.dependencies.api },
    INTERNAL_API_SECRET: Reflect.get(context.dependencies.env, "INTERNAL_API_SECRET"),
  });
  const report = await scanReportMarkdown(
    context.url.pathname,
    context.request,
    context.site.key,
    (request) => api.fetch(request),
  );
  if (report === null) {
    return null;
  }
  const response = browserResponse(context, markdownResponse(200, report.text, null));
  // `PublicReportNegotiation` halts before the `CacheControl` plug: the Phoenix default stays.
  response.headers.set("cache-control", "max-age=0, private, must-revalidate");
  const canonical = `<${siteBaseUrl(context.site)}${report.path}>; rel="canonical"; type="text/markdown"`;
  const links = response.headers.get("link");
  response.headers.set("link", links === null ? canonical : `${canonical}, ${links}`);
  return response;
};

const negotiatedMarkdown = (
  context: Context,
  negotiation: MarkdownNegotiation,
): Promise<Response | null> | Response | null => {
  if (negotiation.kind === "none" || !prefersMarkdown(context.request.headers.get("accept"))) {
    return null;
  }
  return negotiation.kind === "site"
    ? browserResponse(
        context,
        markdownResponse(
          200,
          renderPageMarkdown(negotiation.target, context.site, context.shell),
          "Accept, Accept-Language",
        ),
      )
    : scanMarkdownOf(context);
};

/** A page, a legacy path or a Markdown page of the browser pipeline. */
const browserRoute = async (context: Context, route: RouteInfo): Promise<Response> => {
  if (!acceptable(context.request)) {
    return notAcceptable(context);
  }
  const negotiation = markdownNegotiation(context);
  const markdown = await negotiatedMarkdown(context, negotiation);
  if (markdown !== null) {
    return markdown;
  }
  if (!route.methods.has(context.request.method) && !isReadOnly(context)) {
    return notFound(context);
  }
  return page(context, route);
};

const exportPath = /^\/(en|nl)\/audits\/[^/]+\/export\//;
const exportPolicy = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'";

/**
 * A path below `/:locale/audits`: the brand redirect, the owner token and the private headers of
 * `SiteAuditSession`, around the route.
 */
const auditRoute = async (context: Context): Promise<Response> => {
  const redirect = brandRedirect(context.site, context.url);
  if (redirect !== null) {
    return withHeaders(
      browserResponse(context, redirectResponse({ status: 302, location: redirect })),
      auditHeaders,
    );
  }
  const session = withOwnerToken(context.request);
  const route = context.dependencies.route(context.url.pathname);
  const response = await (route.kind === "plain" ? plainRoute : browserRoute)(
    { ...context, request: session.request },
    route,
  );
  const result = withHeaders(response, [
    ...auditHeaders,
    // An export is a file, not a page: a browser that opens it in place runs no script and sends no request.
    ...(exportPath.test(context.url.pathname)
      ? [["content-security-policy", exportPolicy] as const]
      : []),
  ]);
  if (session.setCookie !== null) {
    result.headers.append("set-cookie", session.setCookie);
  }
  return result;
};

/** Applies sensitive headers for audit, monitoring, lead token and page scan routes. */
const withSensitiveHeaders = (response: Response, url: PagePath, nonce?: string): Response => {
  const { pathname } = url;
  if (isAuditPath(pathname)) {
    return withHeaders(response, auditHeaders);
  }
  if (isMonitoringPath(pathname)) {
    return withHeaders(response, monitoringHeaders);
  }
  if (isLeadPath(pathname)) {
    return withHeaders(response, [
      ...leadHeaders,
      ...(nonce !== undefined && response.headers.has("content-security-policy")
        ? [["content-security-policy", leadCsp(nonce)] as const]
        : []),
    ]);
  }
  const scanHeaders = scanPrivateHeaders(url);
  return scanHeaders.length === 0 ? response : withHeaders(response, scanHeaders);
};

/** The routes of the router and the paths of the shell, after the forward to the API Worker. */
const routed = async (context: Context): Promise<Response> => {
  if (isAuditPath(context.url.pathname)) {
    return auditRoute(context);
  }
  if (context.url.pathname.startsWith(serverFunctionBase)) {
    return serverFunction(context);
  }
  const route = context.dependencies.route(context.url.pathname);
  const response = await (route.kind === "plain" ? plainRoute : browserRoute)(context, route);
  return withSensitiveHeaders(response, context.url, context.nonce);
};

/**
 * Plug splits the path at each slash and drops the empty segments, so `/en//about` is
 * `/en/about`. A path that starts with `//` is a 404, as `SetLocale` answers.
 */
const normalizedPath = (pathname: string): string =>
  pathname.startsWith("//") ? pathname : pathname.replace(/\/{2,}/g, "/");

const dispatch = async (context: Context): Promise<Response> => {
  const { pathname } = context.url;
  if (healthPaths.has(pathname)) {
    return health(context);
  }
  // An outcome import carries files up to 25 MiB: it has its own bound (`monitoring-outcomes.ts`).
  const upload = context.request.method === "POST" ? outcomeImportTarget(pathname) : null;
  if (upload !== null) {
    const response = await outcomeImportPost(
      context.dependencies.internal,
      context.request,
      upload,
    );
    return withSensitiveHeaders(response, context.url, context.nonce);
  }
  const request = await boundedRequest(context.request);
  if (request === null) {
    return withSensitiveHeaders(tooLarge(), context.url, context.nonce);
  }
  return shellRoutes({ ...context, request });
};

/** The paths of the shell and the router, with a body of at most `maxRouterBody` bytes. */
const shellRoutes = async (context: Context): Promise<Response> => {
  const { pathname } = context.url;
  if (pathname === "/") {
    return acceptable(context.request)
      ? isReadOnly(context)
        ? root(context)
        : notFound(context)
      : notAcceptable(context);
  }
  return pathname.startsWith("//") ? notFound(context) : routed(context);
};

export const handleRequest = async (
  request: Request,
  dependencies: PipelineDependencies,
): Promise<Response> => {
  const original = new URL(request.url);
  const host = hostRedirect(original);
  if (host !== null) {
    return withSensitiveHeaders(redirectResponse(host), {
      pathname: original.pathname.replace(/\/{2,}/g, "/"),
      searchParams: original.searchParams,
    });
  }
  const url = new URL(original);
  url.pathname = normalizedPath(original.pathname);
  // Short-circuit read-only health checks before loading shell config, nonces, or benchmark flags.
  if (healthPaths.has(url.pathname) && readOnlyMethods.has(request.method)) {
    return new Response("ok", {
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": defaultCacheControl,
      },
    });
  }
  const site = siteForHost(url.hostname);
  const links: ReadonlyArray<readonly [string, string]> = [["link", linkHeader(siteBaseUrl(site))]];
  const forwarded = url.href === original.href ? request : new Request(url, request);
  // Short-circuit API/MCP/discovery proxy routes before page-only middleware work.
  if (isApiPath(url.pathname)) {
    return dependencies.api(forwarded).then(
      (response) => withHeaders(response, links),
      () => {
        const baseShell: ShellConfig = {
          ...shellConfig(dependencies.env, site.key),
          publishedBenchmark: false,
        };
        const nonce = createNonce();
        const browser = [
          ...browserHeaders(nonce, baseShell.analytics, baseShell.browserCoverage),
          ...links,
        ];
        const fallbackContext: Context = {
          request: forwarded,
          url,
          site,
          shell: baseShell,
          nonce,
          links,
          browser,
          dependencies,
        };
        return withSensitiveHeaders(
          browserResponse(
            fallbackContext,
            new Response("Internal Server Error", {
              status: 500,
              headers: { "content-type": "text/html; charset=utf-8" },
            }),
          ),
          url,
          nonce,
        );
      },
    );
  }
  const needsBenchmarkFlag =
    site.key === "isagentready" &&
    !healthPaths.has(url.pathname) &&
    !url.pathname.startsWith(serverFunctionBase) &&
    dependencies.publishedBenchmark !== undefined;
  const publishedBenchmark = needsBenchmarkFlag
    ? await dependencies.publishedBenchmark().catch(() => false)
    : false;
  const baseShell: ShellConfig = {
    ...shellConfig(dependencies.env, site.key),
    publishedBenchmark,
  };
  const leadRoute = isLeadPath(url.pathname);
  // A page of a lead or monitoring token gets the strict CSP of Phoenix and no analytics: an
  // analytics script reads `location.href`.
  const tokenRoute = leadRoute || isMonitoringTokenPath(url.pathname);
  const shell = tokenRoute ? { ...baseShell, analytics: null, browserCoverage: null } : baseShell;
  const nonce = createNonce();
  const browser = [
    ...browserHeaders(nonce, shell.analytics, shell.browserCoverage),
    ...(tokenRoute ? [["content-security-policy", leadCsp(nonce)] as const] : []),
    ...links,
  ];
  const context: Context = {
    request: forwarded,
    url,
    site,
    shell,
    nonce,
    links,
    browser,
    dependencies,
  };
  return dispatch(context).catch((): Response =>
    withSensitiveHeaders(
      browserResponse(
        context,
        new Response("Internal Server Error", {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      ),
      url,
      nonce,
    ),
  );
};

/**
 * The Worker entry of one request: the pipeline, and the search indexing rule of the stage. On
 * a stage that blocks indexing, each response gets `X-Robots-Tag`, and `/robots.txt` disallows
 * every path (`@isagentready/api/indexing`). A private path keeps its own `X-Robots-Tag`.
 */
export const handleStageRequest = async (
  request: Request,
  dependencies: PipelineDependencies,
): Promise<Response> => {
  const indexing = searchIndexing(Reflect.get(dependencies.env, "ISAGENTREADY_ENV"));
  const headers = indexingHeaders(indexing);
  if (headers.length > 0 && new URL(request.url).pathname === "/robots.txt") {
    return withHeaders(
      new Response(blockedRobotsTxt, { headers: { "content-type": "text/plain; charset=utf-8" } }),
      headers,
    );
  }
  const response = await handleRequest(request, dependencies);
  const missing = headers.filter(([name]) => !response.headers.has(name));
  return missing.length === 0 ? response : withHeaders(response, missing);
};
