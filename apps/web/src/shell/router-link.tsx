/**
 * The link renderer of the design system. An internal link navigates with the router, so the
 * page does not load again. Each other link, and each click with a modifier key, keeps the
 * default behaviour of the browser. A link to the other locale also loads the document, as the
 * language switch does: the document language and the messages follow the locale of the document.
 */
import { localeFromPath } from "@isagentready/i18n";
import type { LinkProps, RenderLink } from "@isagentready/ui/link";
import { type AnyRouter, useNavigate, useRouter } from "@tanstack/react-router";
import type { MouseEvent, ReactElement } from "react";
import { matchRoute } from "./route-match.ts";

const serverOnlyPrefixes: ReadonlyArray<string> = [
  "/api/",
  "/a2a/",
  "/.well-known/",
  "/badge/",
  "/og/",
  "/favicon/",
  "/sitemaps/",
  "/health/",
];

const serverOnlyPaths: ReadonlySet<string> = new Set([
  "/api",
  "/mcp",
  "/mcp/server-card",
  "/openapi.json",
  "/AGENTS.md",
  "/auth.md",
  "/sitemap.xml",
  "/feed.xml",
  "/health",
]);

const routerOrigin = "https://router.invalid";

/**
 * The URL of an internal href, as the browser resolves it on the current origin, or `null`. An
 * href that does not parse, or that resolves to another origin (a backslash after the first
 * slash starts a host), is not internal.
 */
const internalUrl = (href: string): URL | null => {
  if (!href.startsWith("/") || href.startsWith("//") || !URL.canParse(href, routerOrigin)) {
    return null;
  }
  const url = new URL(href, routerOrigin);
  return url.origin === routerOrigin ? url : null;
};

/** The server answers `?export=` with a download, so the router does not handle it. */
const serverOnlyParams: ReadonlyArray<string> = ["export"];

const isServerOnly = (url: URL): boolean =>
  serverOnlyParams.some((name) => url.searchParams.has(name)) ||
  serverOnlyPaths.has(url.pathname) ||
  serverOnlyPrefixes.some((prefix) => url.pathname.startsWith(prefix));

/**
 * The routes of the browser hold the pages only. A route with server handlers alone, for example
 * a download, is not in the browser bundle: the router would show its 404 page for the path.
 */
const isPage = (router: AnyRouter, url: URL): boolean =>
  matchRoute(router, url.pathname).kind === "locale";

/**
 * Each page route of the router is below a locale. A path in another locale, or without a
 * locale, loads its document: the Worker redirects or serves it.
 */
const keepsLocale = (url: URL, currentPath: string): boolean => {
  const target = localeFromPath(url.pathname);
  return target !== undefined && target === localeFromPath(currentPath);
};

const isPlainClick = (event: MouseEvent<HTMLAnchorElement>): boolean =>
  event.button === 0 && ![event.metaKey, event.ctrlKey, event.shiftKey, event.altKey].some(Boolean);

/**
 * The router handles a plain click on an internal link to a page that opens in the same tab and
 * stays in the locale of the page.
 */
const routerHandles = (
  event: MouseEvent<HTMLAnchorElement>,
  props: LinkProps,
  router: AnyRouter,
): boolean => {
  if (
    event.defaultPrevented ||
    !isPlainClick(event) ||
    ![undefined, "_self"].includes(props.target) ||
    props.download !== undefined
  ) {
    return false;
  }
  const url = internalUrl(props.href);
  return (
    url !== null &&
    !isServerOnly(url) &&
    keepsLocale(url, router.history.location.pathname) &&
    isPage(router, url)
  );
};

const RouterAnchor = (props: LinkProps): ReactElement => {
  const navigate = useNavigate();
  const router = useRouter();
  return (
    <a
      {...props}
      onClick={(event) => {
        props.onClick?.(event);
        if (routerHandles(event, props, router)) {
          event.preventDefault();
          void navigate({ href: props.href });
        }
      }}
    />
  );
};

export const renderRouterLink: RenderLink = (props) => <RouterAnchor {...props} />;
