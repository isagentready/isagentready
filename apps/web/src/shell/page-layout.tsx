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
import { AnalyticsPageElement, AnalyticsSettingsButton, analyticsPage } from "./analytics.tsx";
import { defaultShellConfig, shellSite, type PageContext } from "./context.ts";
import { pathWithoutLocale } from "./head.ts";
import { isLeadPath } from "./leads-private.ts";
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
};

const renderNativeLink: RenderLink = (props) => <a {...props} />;

/** Returns native anchor navigation on lead token pages so leaving resets strict CSP. */
export const linkRendererForPath = (pathname: string): RenderLink =>
  isLeadPath(pathname) ? renderNativeLink : renderRouterLink;

const hasNav = (context: object): context is { readonly nav: PageNav } => "nav" in context;

const isPageContext = (context: object): context is PageContext =>
  "locale" in context && "shell" in context;

type Match = { readonly routeId: string; readonly context: object };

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
 * parts, such as the analytics page view, keep the new location.
 */
export const layoutState = (state: RouterSnapshot): LayoutState => {
  const context = layoutContext(state.matches);
  const pathname = state.location.pathname;
  return {
    context,
    pathname,
    path: pathWithoutLocale(pathname, context.locale),
    screenPath: pathWithoutLocale(
      (state.resolvedLocation ?? state.location).pathname,
      context.locale,
    ),
    nav: leafNav(state.matches),
  };
};

const useLayoutState = (): LayoutState =>
  useRouterState({ select: layoutState, structuralSharing: false });

export const PageLayout = (): ReactElement => {
  const { context, pathname, path, screenPath, nav } = useLayoutState();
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
          page={analyticsPage(context.locale, path, nav.blogSlug)}
          // The blog slug belongs to the new route, so a blog post on screen during a
          // navigation sends no usage event rather than a wrong one.
          screen={
            screenPath === path
              ? analyticsPage(context.locale, path, nav.blogSlug)
              : analyticsPage(context.locale, screenPath, undefined)
          }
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
      context.shell.analytics === null ? null : <AnalyticsSettingsButton locale={context.locale} />
    }
  />
);
