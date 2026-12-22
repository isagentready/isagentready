// @vitest-environment happy-dom
/**
 * Renders every page route and shell view in Dutch (`/nl`) and fails when
 * known untranslated English UI strings appear in visible text or attributes.
 */
import { overwriteGetLocale, type Locale } from "@isagentready/i18n";
import { paraglideMiddleware } from "@isagentready/i18n/server";
import { AppNav } from "@isagentready/ui/layout/app-nav";
import { Footer } from "@isagentready/ui/layout/footer";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterContextProvider,
  RouterProvider,
} from "@tanstack/react-router";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { listPosts } from "../src/blog/posts.ts";
import { BenchmarkRouteView } from "../src/pages/benchmark-page.tsx";
import { CompareLoadView } from "../src/pages/compare-page.tsx";
import { UnsubscribeLeadPage, VerifyLeadPage } from "../src/pages/leads/page.tsx";
import { InvalidLink, LegacyAccess, LinkConfirmation } from "../src/pages/monitoring/links.tsx";
import { MonitoringPage } from "../src/pages/monitoring/page.tsx";
import { RankingsRouteView } from "../src/pages/rankings-page.tsx";
import { FailureView, MissingView, ScanFormView } from "../src/pages/scan/state-views.tsx";
import { CheckoutUnavailable, NoticeFlash } from "../src/pages/site-audit.tsx";
import { LlmsPage } from "../src/pages/tools/llms-page.tsx";
import { RobotsPage } from "../src/pages/tools/robots-page.tsx";
import { StructuredDataPage } from "../src/pages/tools/structured-data-page.tsx";
import { Route as AboutRoute } from "../src/routes/$locale/about.tsx";
import { Route as AuditsRoute } from "../src/routes/$locale/audits/index.tsx";
import { BlogPostView } from "../src/routes/$locale/blog/$slug.tsx";
import { BlogIndexView } from "../src/routes/$locale/blog/index.tsx";
import { ContactView } from "../src/routes/$locale/contact.tsx";
import { DevelopersView } from "../src/routes/$locale/developers.tsx";
import { Route as HomeRoute } from "../src/routes/$locale/index.tsx";
import { Route as CheckpointRoute } from "../src/routes/$locale/methodology/checkpoints/$id.tsx";
import { Route as MethodologyRoute } from "../src/routes/$locale/methodology/index.tsx";
import { PrivacyView } from "../src/routes/$locale/privacy.tsx";
import { Route as ToolsIndexRoute } from "../src/routes/$locale/tools/index.tsx";
import { checkpointPage, methodologyPage } from "../src/server/methodology.ts";
import { defaultShellConfig, shellSite, type PageContext } from "../src/shell/context.ts";
import { NotFoundPage, ServerErrorPage } from "../src/shell/error-pages.tsx";

const nlContext: PageContext = {
  locale: "nl",
  shell: {
    ...defaultShellConfig,
    methodology: { version: "2027-01", checkpointCount: 59, categoryCount: 4 },
  },
};

/**
 * Known English UI strings that must never appear in Dutch (`/nl`) chrome,
 * controls, headings, placeholders or labels.
 */
const forbiddenEnglishUi: ReadonlyArray<RegExp> = [
  /\bScan Now\b/i,
  /\bEnter website URL\b/i,
  /\bLearn more\b/i,
  /\bRead more\b/i,
  /\bTry again\b/i,
  /\bBack to home\b/i,
  /\bHelpful destinations\b/i,
  /\bFree tools\b/i,
  /\bScan Not Found\b/,
  /\bStart a scan from the homepage\b/i,
  /\bThis could not be saved\b/i,
  /\bMonitoring access required\b/i,
  /\bCheckout is currently unavailable\b/i,
  /\bPage not found\b/i,
  /\bSomething went wrong\b/i,
  /\bShow all websites\b/i,
  /\bSearch domain\b/i,
  /\bAll grades\b/i,
  /\bHighest Score\b/i,
  /\bAll Industries\b/i,
  /\bSource code\b/i,
  /^Developers$/,
  /^Rankings$/,
  /^Research$/,
  /^Site audit$/,
  /^Previous$/,
  /^Next$/,
  /^Settings$/,
  /^Loading\.{0,3}$/,
];

/** Extracts visible text chunks and user-facing attribute values, excluding code/script/style. */
const extractUiChunks = (html: string): ReadonlyArray<string> => {
  const withoutNonUi = html
    .replaceAll(/<script[\s\S]*?<\/script>/gi, " ")
    .replaceAll(/<style[\s\S]*?<\/style>/gi, " ")
    .replaceAll(/<pre[\s\S]*?<\/pre>/gi, " ")
    .replaceAll(/<code[\s\S]*?<\/code>/gi, " ");
  const attrs = [...withoutNonUi.matchAll(/(?:aria-label|placeholder|title|alt)="([^"]+)"/g)].map(
    (match) => match[1] ?? "",
  );
  const text = withoutNonUi
    .replaceAll(/<[^>]+>/g, "\n")
    .replaceAll(/&[a-z#0-9]+;/gi, " ")
    .split(/\n+/);
  return [...text, ...attrs]
    .map((chunk) => chunk.trim().replaceAll(/\s+/g, " "))
    .filter((chunk) => chunk.length > 1);
};

const findEnglishLeaks = (html: string): ReadonlyArray<string> => {
  const leaks = new Set<string>();
  for (const chunk of extractUiChunks(html)) {
    for (const pattern of forbiddenEnglishUi) {
      if (pattern.test(chunk)) {
        leaks.add(chunk);
        break;
      }
    }
  }
  return [...leaks];
};

const renderWithRouter = (element: ReactElement, pathname: string): string => {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: [pathname] }),
  });
  return renderToStaticMarkup(
    <RouterContextProvider router={router}>{element}</RouterContextProvider>,
  );
};

const renderRoute = async (
  path: string,
  component: typeof AboutRoute.options.component,
  loaderData?: unknown,
): Promise<string> => {
  const rootRoute = createRootRoute({ component: Outlet });
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path,
    beforeLoad: () => nlContext,
    loader: () => loaderData,
    ...(component === undefined ? {} : { component }),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  const response = await paraglideMiddleware(
    new Request(`https://isagentready.com${path}`),
    () => new Response(renderToStaticMarkup(<RouterProvider router={router} />)),
  );
  return response.text();
};

let activeLocale: Locale = "nl";
overwriteGetLocale(() => activeLocale);

afterEach(() => {
  activeLocale = "nl";
});

describe("Dutch (/nl) UI localization coverage", () => {
  it("catches English UI strings in the positive control", () => {
    const sample =
      '<form><input placeholder="Enter website URL..." /><button>Scan Now</button></form>';
    expect(findEnglishLeaks(sample)).toEqual(["Scan Now", "Enter website URL..."]);
  });

  const syncRoutes: ReadonlyArray<readonly [name: string, render: () => string]> = [
    [
      "shell header and footer",
      () =>
        renderToStaticMarkup(
          <>
            <AppNav locale="nl" currentPath="/" siteConfig={shellSite(nlContext.shell)} />
            <Footer locale="nl" siteConfig={shellSite(nlContext.shell)} />
          </>,
        ),
    ],
    ["/nl/contact", () => renderToStaticMarkup(<ContactView context={nlContext} />)],
    ["/nl/privacy", () => renderToStaticMarkup(<PrivacyView context={nlContext} />)],
    ["/nl/developers", () => renderToStaticMarkup(<DevelopersView context={nlContext} />)],
    [
      "/nl/blog",
      () =>
        renderToStaticMarkup(
          <BlogIndexView context={nlContext} tag={undefined} page={undefined} />,
        ),
    ],
    [
      "/nl/blog/:slug",
      () => {
        const post = listPosts("nl")[0];
        expect(post).toBeDefined();
        return post === undefined
          ? ""
          : renderToStaticMarkup(<BlogPostView context={nlContext} post={post} related={[]} />);
      },
    ],
    [
      "/nl/scan missing + form error + failure",
      () =>
        renderWithRouter(
          <>
            <MissingView domain="example.com" locale="nl" />
            <MissingView domain={null} locale="nl" />
            <ScanFormView locale="nl" value="bad" error="Ongeldige URL" />
            <FailureView failure={{ kind: "unavailable" }} />
            <FailureView failure={{ kind: "rate-limited", retryAfterSeconds: 60 }} />
          </>,
          "/nl/scan/example.com",
        ),
    ],
    [
      "/nl/rankings",
      () =>
        renderWithRouter(
          <RankingsRouteView
            context={nlContext}
            loaded={{
              kind: "view",
              view: {
                industry: null,
                params: { page: 1, sort: "score_desc", category: null, grade: null, search: "" },
                defaultCategory: null,
                categories: [{ slug: "access-discovery", label: "Toegang en vindbaarheid" }],
                grades: [{ id: "high", label: "A-B", min: 75, max: 100, tone: "green" }],
                industries: [{ slug: "finance", label: "Financiën" }],
                stats: { total: 6, average: 78, green: 5, greenMinimum: 75 },
                total: 0,
                pages: 0,
                rows: [],
                topList: null,
              },
            }}
          />,
          "/nl/rankings",
        ),
    ],
    [
      "/nl/compare",
      () =>
        renderWithRouter(
          <CompareLoadView
            context={nlContext}
            loaded={{ kind: "form", domainA: "", domainB: "", error: null }}
          />,
          "/nl/compare",
        ),
    ],
    [
      "/nl/research/state-of-agent-ready-web",
      () =>
        renderToStaticMarkup(<BenchmarkRouteView context={nlContext} loaded={{ kind: "empty" }} />),
    ],
    [
      "/nl/tools/*",
      () =>
        renderWithRouter(
          <>
            <RobotsPage
              locale="nl"
              checkpointCount={nlContext.shell.methodology.checkpointCount}
              initial={null}
            />
            <LlmsPage
              locale="nl"
              checkpointCount={nlContext.shell.methodology.checkpointCount}
              initial={null}
            />
            <StructuredDataPage
              locale="nl"
              checkpointCount={nlContext.shell.methodology.checkpointCount}
              initial={null}
            />
          </>,
          "/nl/tools/robots-txt-tester",
        ),
    ],
    [
      "/nl/monitoring/*",
      () =>
        renderToStaticMarkup(
          <>
            <MonitoringPage
              locale="nl"
              data={{
                view: { _tag: "Acquisition", sessionSiteId: null },
                notice: null,
                posted: null,
                recoveryOpen: false,
                tab: "overview",
              }}
            />
            <MonitoringPage
              locale="nl"
              data={{
                view: null,
                notice: null,
                posted: null,
                recoveryOpen: false,
                tab: "overview",
              }}
            />
            <LinkConfirmation
              kind="access"
              locale="nl"
              action="/nl/monitoring/access"
              ready={false}
            />
            <InvalidLink locale="nl" />
            <LegacyAccess locale="nl" action="/nl/monitoring/id/legacy-access" state="form" />
          </>,
        ),
    ],
    [
      "/nl/audits fragments",
      () =>
        renderToStaticMarkup(
          <>
            <CheckoutUnavailable locale="nl" />
            <NoticeFlash page="order" notice="checkout_unavailable" />
            <NoticeFlash page="acquisition" notice="checkout_limited" />
            <NoticeFlash page="acquisition" notice="access_limited" />
          </>,
        ),
    ],
    [
      "/nl/verify and /nl/unsubscribe",
      () =>
        renderToStaticMarkup(
          <>
            <VerifyLeadPage locale="nl" token="tok" outcome={null} />
            <UnsubscribeLeadPage locale="nl" token="tok" outcome={null} />
          </>,
        ),
    ],
    [
      "/nl 404 and 500 error pages",
      () =>
        renderToStaticMarkup(
          <>
            <NotFoundPage locale="nl" />
            <ServerErrorPage locale="nl" />
          </>,
        ),
    ],
  ];

  for (const [name, render] of syncRoutes) {
    it(`renders ${name} without known English UI strings`, () => {
      activeLocale = "nl";
      expect(findEnglishLeaks(render())).toEqual([]);
    });
  }

  it("renders /nl home route without known English UI strings", async () => {
    const html = await renderRoute("/nl", HomeRoute.options.component, {
      home: {
        kind: "view",
        view: {
          stats: { total: 6, average: 78, green: 5, greenMinimum: 75 },
          categories: [],
          grades: [],
          rows: [],
        },
      },
    });
    expect(findEnglishLeaks(html)).toEqual([]);
  });

  it("renders /nl/about route without known English UI strings", async () => {
    const html = await renderRoute("/nl/about", AboutRoute.options.component);
    expect(findEnglishLeaks(html)).toEqual([]);
  });

  it("links /nl/about to the public repository in the page and in the footer", async () => {
    const html = await renderRoute("/nl/about", AboutRoute.options.component);
    const page = new DOMParser().parseFromString(html, "text/html");
    const repository = "https://github.com/isagentready/isagentready";
    const named = (scope: Element | null, name: string): ReadonlyArray<HTMLAnchorElement> =>
      [...(scope?.querySelectorAll<HTMLAnchorElement>(`a[href="${repository}"]`) ?? [])].filter(
        (link) => link.textContent?.trim() === name,
      );
    expect(named(page.querySelector("#about-methodology-link"), "Lees de broncode")).toHaveLength(
      1,
    );
    expect(named(page.querySelector("footer"), "GitHub (AGPL-3.0)")).toHaveLength(1);
  });

  it("renders /nl/tools index route without known English UI strings", async () => {
    const html = await renderRoute("/nl/tools", ToolsIndexRoute.options.component);
    expect(findEnglishLeaks(html)).toEqual([]);
  });

  it("renders /nl/audits acquisition route without known English UI strings", async () => {
    const html = await renderRoute("/nl/audits", AuditsRoute.options.component, {
      available: false,
      plans: [{ id: "standard", maxPages: 100, amountCents: 3900 }],
    });
    expect(findEnglishLeaks(html)).toEqual([]);
    expect(html).not.toContain("Readinessaudit");
    expect(html).not.toContain('id="audit-checkout"');
    expect(html).not.toContain("bg-card-gold");
  });

  it("uses natural Dutch in titles and blog post headlines", () => {
    activeLocale = "nl";
    expect(shellSite(nlContext.shell).tagline()).toBe("Scanner voor AI-agentgereedheid");
    for (const post of listPosts("nl")) {
      expect(post.title).not.toMatch(
        /\b(Negeren|Maar|Echte|Betekent|Waarom|Nieuwe|Serveert|Plaats|Belangrijkste|Inzichten)\b/,
      );
    }
  });

  it("renders /nl/methodology route without known English UI strings", async () => {
    const data = methodologyPage("nl");
    expect(data).not.toBeNull();
    const html = await renderRoute("/nl/methodology", MethodologyRoute.options.component, data);
    expect(findEnglishLeaks(html)).toEqual([]);
  });

  it("renders /nl/methodology/checkpoints/:id route without known English UI strings", async () => {
    const data = checkpointPage("nl", "ia.a2a-agent-card");
    expect(data).not.toBeNull();
    const html = await renderRoute(
      "/nl/methodology/checkpoints/ia.a2a-agent-card",
      CheckpointRoute.options.component,
      data,
    );
    expect(findEnglishLeaks(html)).toEqual([]);
  });
});
