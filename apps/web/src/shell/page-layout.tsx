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
import { AnalyticsPageElement, analyticsPage } from "./analytics.tsx";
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

const useLayoutState = (): LayoutState =>
  useRouterState({
    select: (state) => {
      const context = layoutContext(state.matches);
      return {
        context,
        pathname: state.location.pathname,
        path: pathWithoutLocale(state.location.pathname, context.locale),
        nav: leafNav(state.matches),
      };
    },
    structuralSharing: false,
  });

export const PageLayout = (): ReactElement => {
  const { context, pathname, path, nav } = useLayoutState();
  const navigate = useNavigate();
  const site = shellSite(context.shell);
  const leadRoute = isLeadPath(pathname);
  return (
    <LinkProvider value={linkRendererForPath(pathname)}>
      <AppNav
        locale={context.locale}
        currentPath={path}
        siteConfig={site}
        navScanDomain={scanDomainFromPath(path)}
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
  <Footer locale={context.locale} siteConfig={shellSite(context.shell)} />
);
