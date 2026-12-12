/**
 * The link renderer of the design system. An internal link navigates with the router, so the
 * page does not load again. Each other link, and each click with a modifier key, keeps the
 * default behaviour of the browser. A link to the other locale also loads the document, as the
 * language switch does: the document language and the messages follow the locale of the document.
 */
import { localeFromPath } from "@isagentready/i18n";
import type { LinkProps, RenderLink } from "@isagentready/ui/link";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { MouseEvent, ReactElement } from "react";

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

const localeServerOnly = /^\/(en|nl)\/(reports\/|feed\.xml$)/;

const pathOf = (href: string): string => href.split(/[?#]/, 1)[0] ?? href;

/** The query of the href, without the fragment. */
const queryOf = (href: string): URLSearchParams =>
  new URLSearchParams(href.split("#", 1)[0]?.split("?").slice(1).join("?") ?? "");

/** The server answers `?export=` with a download, so the router does not handle it. */
const serverOnlyParams: ReadonlyArray<string> = ["export"];

const isServerOnly = (href: string): boolean => {
  const path = pathOf(href);
  const query = queryOf(href);
  return (
    serverOnlyParams.some((name) => query.has(name)) ||
    serverOnlyPaths.has(path) ||
    serverOnlyPrefixes.some((prefix) => path.startsWith(prefix)) ||
    localeServerOnly.test(path)
  );
};

const isInternal = (href: string): boolean =>
  href.startsWith("/") && !href.startsWith("//") && !isServerOnly(href);

const isPlainClick = (event: MouseEvent<HTMLAnchorElement>): boolean =>
  event.button === 0 && ![event.metaKey, event.ctrlKey, event.shiftKey, event.altKey].some(Boolean);

/** The path of an internal href, with its dot segments resolved as the browser resolves them. */
const resolvedPath = (href: string): string => new URL(href, "https://router.invalid").pathname;

/**
 * Each page route of the router is below a locale. A path in another locale, or without a
 * locale, loads its document: the Worker redirects or serves it.
 */
const keepsLocale = (href: string, currentPath: string): boolean => {
  const target = localeFromPath(resolvedPath(href));
  return target !== undefined && target === localeFromPath(currentPath);
};

/**
 * The router handles a plain click on an internal link that opens in the same tab and stays in
 * the locale of the page.
 */
const routerHandles = (
  event: MouseEvent<HTMLAnchorElement>,
  props: LinkProps,
  currentPath: string,
): boolean =>
  [
    !event.defaultPrevented,
    isPlainClick(event),
    isInternal(props.href),
    keepsLocale(props.href, currentPath),
    [undefined, "_self"].includes(props.target),
    props.download === undefined,
  ].every(Boolean);

const RouterAnchor = (props: LinkProps): ReactElement => {
  const navigate = useNavigate();
  const router = useRouter();
  return (
    <a
      {...props}
      onClick={(event) => {
        props.onClick?.(event);
        if (routerHandles(event, props, router.history.location.pathname)) {
          event.preventDefault();
          void navigate({ href: props.href });
        }
      }}
    />
  );
};

export const renderRouterLink: RenderLink = (props) => <RouterAnchor {...props} />;
