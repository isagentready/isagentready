/**
 * A test page with the router, its scroll restoration and the rules of `page-start.ts`, wired as
 * the router module does. The links use the link renderer of the web app. Each page is 4000 pixels
 * high and has the section "Section" at 1000 pixels, with a scroll area below it. `window.loadDelay` delays the loader of a
 * page, in milliseconds. `window.loads` counts the loads that ended. `window.router` is the router.
 */
import { createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import {
  afterHydration,
  routerHistoryOption,
  useHydrationEnd,
} from "../../../src/shell/hydration-history.ts";
import { pageStart } from "../../../src/shell/page-start.ts";
import { renderRouterLink } from "../../../src/shell/router-link.tsx";
import { routerUrlOptions } from "../../../src/shell/router-url-options.ts";

const hrefs = [
  "/en/privacy",
  "/en/about",
  "/en/about?view=2",
  "/en/about#section",
  "/en/about#missing",
  "/en/about#inner",
  // The router writes this query as `q=a+b`.
  "/en/about?q=a%20b",
];

const page = (title: string) => (): ReactElement => {
  useHydrationEnd();
  return createElement(
    "main",
    null,
    createElement("h1", { style: { margin: 0, height: 100 } }, title),
    createElement(
      "nav",
      { style: { height: 900 } },
      ...hrefs.map((href) =>
        createElement("div", { key: href }, renderRouterLink({ href, children: href })),
      ),
    ),
    createElement("h2", { id: "section", style: { margin: 0 } }, "Section"),
    createElement(
      "div",
      { id: "area", style: { height: 150, overflow: "auto" } },
      createElement("div", { style: { height: 600 } }),
      createElement("p", { id: "inner", style: { margin: 0, height: 300 } }, "Inner"),
    ),
    createElement("div", { style: { height: 2850 } }),
  );
};

Reflect.set(window, "loads", 0);
const loader = async (): Promise<null> => {
  await new Promise((resolve) => {
    setTimeout(resolve, Number(Reflect.get(window, "loadDelay") ?? 0));
  });
  return null;
};

const rootRoute = createRootRoute();
const router = createRouter({
  routeTree: rootRoute.addChildren([
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/en/privacy",
      loader,
      component: page("Privacy"),
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/en/about",
      loader,
      component: page("About"),
    }),
  ]),
  scrollRestoration: true,
  ...routerUrlOptions,
  ...routerHistoryOption(),
});
const { navigate } = router;
const startPage = pageStart(router);
router.navigate = (options) => afterHydration(() => startPage(options, () => navigate(options)));
router.subscribe("onRendered", () => {
  Reflect.set(window, "loads", Number(Reflect.get(window, "loads")) + 1);
});
Reflect.set(window, "router", router);

document.body.style.margin = "0";
const root = document.createElement("div");
document.body.replaceChildren(root);
createRoot(root).render(createElement(RouterProvider, { router }));
