/**
 * The layout of the pages under `/:locale`. A port of `app.html.heex`: the navigation, the
 * WebMCP tool element, the main element and the flash notices. Each page renders its own footer
 * with `PageFooter`, as each Phoenix page does.
 */
import { AppNav } from "@isagentready/ui/layout/app-nav";
import { FlashGroup } from "@isagentready/ui/layout/flash-group";
import { Footer } from "@isagentready/ui/layout/footer";
import { LinkProvider, type RenderLink } from "@isagentready/ui/link";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { createContext, type ReactElement } from "react";
import {
  AnalyticsPageElement,
  AnalyticsSettingsButton,
  analyticsPage,
  type AnalyticsPageData,
} from "./analytics.tsx";
import { defaultShellConfig, shellSite, type PageContext } from "./context.ts";
import { pathWithoutLocale } from "./head.ts";
import { useHydrationEnd } from "./hydration-history.ts";
import { isLeadPath } from "./leads-private.ts";
import { NavigationLoading } from "./navigation-loading.tsx";
import { scanDomainFromPath, scanPath, type PageNav } from "./page-nav.ts";
import { renderRouterLink } from "./router-link.tsx";
import { WebMcpTools } from "./web-mcp.tsx";

/** True when a route renders inside `PageLayout`, which already owns the header and `<main>`. */
export const InsidePageLayoutContext = createContext(false);

type LayoutState = {
  readonly context: PageContext;
  readonly pathname: string;
  readonly path: string;
  /** The path of the page on screen. It differs from `path` during a pending navigation. */
  readonly screenPath: string;
  readonly nav: PageNav;
  /** The analytics page of the rendered route. A not-found page has none (#314). */
  readonly page: AnalyticsPageData | null;
  /** The pathname of the rendered route. The analytics client counts one page view per key. */
  readonly pageKey: string;
};

const renderNativeLink: RenderLink = (props) => <a {...props} />;

/** Returns native anchor navigation on lead token pages so leaving resets strict CSP. */
export const linkRendererForPath = (pathname: string): RenderLink =>
  isLeadPath(pathname) ? renderNativeLink : renderRouterLink;

const hasNav = (context: object): context is { readonly nav: PageNav } => "nav" in context;

const isPageContext = (context: object): context is PageContext =>
  "locale" in context && "shell" in context;

type Match = {
  readonly routeId: string;
  readonly pathname: string;
  readonly context: object;
  readonly status?: string | undefined;
  readonly _notFound?: boolean | undefined;
  readonly loaderData?: unknown;
};

/**
 * True when the router renders an error or not-found page. The root head uses the first three
 * tests for the 404 or 500 title. A loader can also return `notFound: true` in its data and render
 * its own 404 page, as the scan route does for a path without a valid domain.
 */
const isErrorOrNotFound = (matches: ReadonlyArray<Match>): boolean =>
  matches.some(
    (match) =>
      match.status === "error" ||
      match.status === "notFound" ||
      match._notFound === true ||
      (typeof match.loaderData === "object" &&
        match.loaderData !== null &&
        Reflect.get(match.loaderData, "notFound") === true),
  );

const readString = (value: unknown, key: string): string | undefined => {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const field: unknown = Reflect.get(value, key);
  return typeof field === "string" ? field : undefined;
};

const leafCheckpointId = (matches: ReadonlyArray<Match>): string | undefined => {
  const leaf = matches.at(-1);
  if (
    leaf?.routeId !== "/$locale/methodology/checkpoints/$id" ||
    typeof leaf.loaderData !== "object" ||
    leaf.loaderData === null ||
    Reflect.get(leaf.loaderData, "kind") !== "found"
  ) {
    return undefined;
  }
  const data: unknown = Reflect.get(leaf.loaderData, "data");
  const definition: unknown =
    typeof data === "object" && data !== null ? Reflect.get(data, "definition") : undefined;
  return readString(definition, "id");
};

const leafMethodologyVersion = (matches: ReadonlyArray<Match>): string | undefined => {
  const leaf = matches.at(-1);
  return leaf?.routeId === "/$locale/methodology/$version"
    ? readString(leaf.loaderData, "version")
    : undefined;
};

const layoutContext = (matches: ReadonlyArray<Match>): PageContext => {
  const layout = matches.find((match) => match.routeId === "/$locale")?.context;
  return layout !== undefined && isPageContext(layout)
    ? layout
    : { shell: defaultShellConfig, locale: "en" };
};

const leafNav = (matches: ReadonlyArray<Match>): PageNav => {
  const leaf = matches.at(-1)?.context;
  return leaf !== undefined && hasNav(leaf) ? leaf.nav : {};
};

type RouterSnapshot = {
  readonly matches: ReadonlyArray<Match>;
  readonly location: { readonly pathname: string };
  readonly resolvedLocation?: { readonly pathname: string } | undefined;
};

/**
 * The state of the layout. During a pending navigation the router already has the new location,
 * but the screen still shows the old page. `screenPath` names the page on screen, so the scan
 * breadcrumb does not show on top of the home page before the scan page has loaded. The other
 * parts keep the new location.
 *
 * The analytics page comes from the matches alone: the path, the blog slug, the scan data and the
 * not-found state then all describe the same route. The matches change before and after the
 * location during a navigation, so a mix of the two sent one page under the key of another.
 */
export const layoutState = (state: RouterSnapshot): LayoutState => {
  const context = layoutContext(state.matches);
  const pathname = state.location.pathname;
  const nav = leafNav(state.matches);
  const pageKey = state.matches.at(-1)?.pathname ?? pathname;
  return {
    context,
    pathname,
    path: pathWithoutLocale(pathname, context.locale),
    screenPath: pathWithoutLocale(
      (state.resolvedLocation ?? state.location).pathname,
      context.locale,
    ),
    nav,
    page: isErrorOrNotFound(state.matches)
      ? null
      : analyticsPage(context.locale, pathWithoutLocale(pageKey, context.locale), {
          blogSlug: nav.blogSlug,
          checkpointId: leafCheckpointId(state.matches),
          methodologyVersion: leafMethodologyVersion(state.matches),
        }),
    pageKey,
  };
};

const useLayoutState = (): LayoutState =>
  useRouterState({ select: layoutState, structuralSharing: false });

export const PageLayout = (): ReactElement => {
  useHydrationEnd();
  const { context, pathname, path, screenPath, nav, page, pageKey } = useLayoutState();
  const navigate = useNavigate();
  const site = shellSite(context.shell);
  const leadRoute = isLeadPath(pathname);
  return (
    <LinkProvider value={linkRendererForPath(pathname)}>
      <AppNav
        locale={context.locale}
        currentPath={path}
        siteConfig={site}
        navScanDomain={scanDomainFromPath(screenPath)}
        navScanStatus={nav.scanStatus}
        navScanScore={nav.scanScore}
        navScanBand={nav.scanBand}
        navScanGrade={nav.scanGrade}
        navBreadcrumb={nav.breadcrumb}
        loadingSign={<NavigationLoading />}
        onScan={(url) => {
          const target = scanPath(context.locale, url);
          if (leadRoute) {
            window.location.assign(target);
            return;
          }
          void navigate({ href: target });
        }}
      />
      <WebMcpTools set={nav.webMcp ?? "default"} />
      <main id="main-content" className="relative z-0 flex flex-1 flex-col">
        <AnalyticsPageElement
          config={context.shell.analytics}
          browserCoverage={context.shell.browserCoverage}
          page={page}
          pageKey={pageKey}
          scanId={nav.analyticsScanId}
          scanStatus={nav.analyticsScanStatus}
        />
        <InsidePageLayoutContext.Provider value={true}>
          <Outlet />
        </InsidePageLayoutContext.Provider>
      </main>
      <FlashGroup flash={{}} />
    </LinkProvider>
  );
};

/** The site footer. Each page renders it at the end of its content, as in Phoenix. */
export const PageFooter = ({ context }: { readonly context: PageContext }): ReactElement => (
  <Footer
    locale={context.locale}
    siteConfig={shellSite(context.shell)}
    legalExtra={
      context.shell.analytics === null && context.shell.browserCoverage === null ? null : (
        <AnalyticsSettingsButton locale={context.locale} />
      )
    }
  />
);
