// @vitest-environment happy-dom
/**
 * A not-found page inside the page layout must not send a page view (#314). Before the fix, the
 * layout sent a page view for the section of the path, for example `/en/rankings` for
 * `/en/rankings/route-not-listed/extra`. A public page in the same router is the positive
 * control. The file stands alone: the analytics client installs once per module.
 */
import { overwriteGetLocale, isLocale, type Locale } from "@isagentready/i18n";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  notFound,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { AnalyticsConsent } from "../src/shell/analytics.tsx";
import { defaultShellConfig, type ShellConfig } from "../src/shell/context.ts";
import { NotFoundPage } from "../src/shell/error-pages.tsx";
import { PageLayout } from "../src/shell/page-layout.tsx";

overwriteGetLocale(() => "en");

const analyticsOn: ShellConfig = {
  ...defaultShellConfig,
  analytics: { token: "phc_public_client_key", host: "https://eu.i.posthog.com" },
};

type Context = { readonly shell: ShellConfig };

const rootRoute = createRootRouteWithContext<Context>()({
  component: (): ReactElement => (
    <>
      <Outlet />
      <AnalyticsConsent locale="en" />
    </>
  ),
});

const localeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "$locale",
  params: {
    parse: (raw): { readonly locale: Locale } | false =>
      isLocale(raw.locale) ? { locale: raw.locale } : false,
    stringify: (params) => ({ locale: params.locale }),
  },
  beforeLoad: ({ params }) => ({ locale: params.locale }),
  component: PageLayout,
  notFoundComponent: (): ReactElement => <NotFoundPage locale="en" shell={analyticsOn} />,
});

const about = createRoute({
  getParentRoute: () => localeRoute,
  path: "about",
  component: (): ReactElement => <h1>About</h1>,
});

const rankings = createRoute({
  getParentRoute: () => localeRoute,
  path: "rankings",
  component: (): ReactElement => <h1>Rankings</h1>,
});

const blogPost = createRoute({
  getParentRoute: () => localeRoute,
  path: "blog/$slug",
  beforeLoad: ({ params }) => ({ nav: { blogSlug: params.slug } }),
  component: (): ReactElement => <h1>Post</h1>,
});

/** Like the rankings route, its loader returns not-found for an unknown industry. */
const industry = createRoute({
  getParentRoute: () => localeRoute,
  path: "rankings/$industry",
  loader: ({ params }) => (params.industry === "unknown" ? notFound() : {}),
  component: (): ReactElement => <h1>Industry</h1>,
});

/** Like the scan route, it renders its own 404 page with `notFound: true` in its data. */
const scan = createRoute({
  getParentRoute: () => localeRoute,
  path: "scan/$",
  beforeLoad: ({ params }) => ({
    nav: { analyticsScanId: params._splat, analyticsScanStatus: "completed" },
  }),
  loader: ({ params }) => ({ notFound: (params._splat ?? "").includes("/") }),
  component: (): ReactElement => <h1>Scan report</h1>,
});

const routeTree = rootRoute.addChildren([
  localeRoute.addChildren([about, rankings, industry, blogPost, scan]),
]);

/** The page views of the captured requests to the analytics host. */
const pageViews = (spy: ReturnType<typeof vi.fn>): ReadonlyArray<unknown> =>
  spy.mock.calls
    .map((call: ReadonlyArray<unknown>) => {
      const init: unknown = call[1];
      const body =
        typeof init === "object" && init !== null && "body" in init ? String(init.body) : "{}";
      const parsed: unknown = JSON.parse(body);
      return parsed;
    })
    .filter((event) => typeof event === "object" && event !== null && "event" in event)
    .filter((event) => JSON.stringify(event).includes('"$pageview"'));

const settle = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
};

let root: Root | null = null;
let spy = vi.fn(async () => new Response("{}"));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  spy = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", spy);
  localStorage.setItem(
    "iar:analytics-consent",
    JSON.stringify({ choice: "allow", expires: Date.now() + 86_400_000 }),
  );
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const createTestRouter = (path: string) =>
  createRouter({
    routeTree,
    context: { shell: analyticsOn },
    history: createMemoryHistory({ initialEntries: [path] }),
  });

const mount = async (path: string): Promise<ReturnType<typeof createTestRouter>> => {
  history.replaceState(null, "", path);
  const router = createTestRouter(path);
  await router.load();
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<RouterProvider router={router} />);
    await settle();
  });
  return router;
};

/** Starts a navigation and lets each step of the router run, as a click does. */
const navigateTo = async (
  router: ReturnType<typeof createTestRouter>,
  path: string,
): Promise<void> => {
  history.replaceState(null, "", path);
  await act(async () => {
    void router.navigate({ href: path });
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
};

const paths = (): ReadonlyArray<unknown> =>
  pageViews(spy).map((view) =>
    typeof view === "object" && view !== null && "properties" in view
      ? Reflect.get(Object(view.properties), "$pathname")
      : undefined,
  );

describe("the page view of a not-found page inside the page layout", () => {
  it("sends no page view for a path under a collapsed section", async () => {
    await mount("/en/rankings/route-not-listed/extra");
    expect(document.body.textContent).toContain("404");
    expect(document.getElementById("analytics-page")?.dataset["analyticsPage"]).toBe("null");
    expect(pageViews(spy)).toEqual([]);
  });

  // A loader not-found renders the 404 page of `$locale` in place of the layout. This test guards
  // that path; it also passes before #314.
  it("sends no page view when a loader returns not-found on a tracked path", async () => {
    await mount("/en/rankings/unknown");
    expect(document.body.textContent).toContain("404");
    expect(pageViews(spy)).toEqual([]);
  });

  it("sends no page view when the loader data marks the page as not found", async () => {
    await mount("/en/scan/example.org/bad/extra");
    expect(pageViews(spy)).toEqual([]);
  });

  it("keeps the analytics settings control on the not-found page", async () => {
    await mount("/en/rankings/route-not-listed/extra");
    expect(document.querySelector("[data-analytics-settings]")).not.toBeNull();
  });

  it("sends a page view for a public page, and none after a navigation to a missing page", async () => {
    const router = await mount("/en/about");
    expect(pageViews(spy)).toHaveLength(1);
    expect(pageViews(spy)[0]).toMatchObject({ properties: { $pathname: "/en/about" } });

    await act(async () => {
      history.replaceState(null, "", "/en/rankings/route-not-listed/extra");
      await router.navigate({ href: "/en/rankings/route-not-listed/extra" });
      await settle();
    });
    expect(document.body.textContent).toContain("404");
    expect(pageViews(spy)).toHaveLength(1);

    await act(async () => {
      history.replaceState(null, "", "/en/rankings");
      await router.navigate({ href: "/en/rankings" });
      await settle();
    });
    expect(pageViews(spy)).toHaveLength(2);
    expect(pageViews(spy)[1]).toMatchObject({ properties: { $pathname: "/en/rankings" } });
  });

  it("counts each page of a navigation once, under its own path", async () => {
    const router = await mount("/en/about");
    await navigateTo(router, "/en/scan/private.example");
    expect(paths()).toEqual(["/en/about", "/en/scan"]);
    await navigateTo(router, "/en/rankings/route-not-listed/extra");
    await navigateTo(router, "/en/about");
    await navigateTo(router, "/en/blog/a-post");
    expect(paths()).toEqual(["/en/about", "/en/scan", "/en/about", "/en/blog/a-post"]);
    expect(JSON.stringify(pageViews(spy))).not.toContain("private.example");
  });
});
