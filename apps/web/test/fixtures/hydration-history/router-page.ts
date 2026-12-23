/**
 * A test page with the router and its scroll restoration, on the hydration history. The router has
 * two pages. The privacy page has a contents link to a section, as the page of the web app.
 */
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  RouterProvider,
} from "@tanstack/react-router";
import { createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { routerHistoryOption, useHydrationEnd } from "../../../src/shell/hydration-history.ts";

const Privacy = (): ReactElement => {
  useHydrationEnd();
  return createElement(
    "main",
    null,
    createElement("a", { href: "#section" }, "Contents"),
    createElement("div", { style: { height: 1000 } }),
    createElement("h2", { id: "section" }, "Section"),
    createElement("div", { style: { height: 3000 } }),
    createElement(Link, { to: "/en/about" }, "About"),
  );
};

const About = (): ReactElement => createElement("h1", null, "About");

const rootRoute = createRootRoute();
const router = createRouter({
  routeTree: rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/en/privacy", component: Privacy }),
    createRoute({ getParentRoute: () => rootRoute, path: "/en/about", component: About }),
  ]),
  scrollRestoration: true,
  ...routerHistoryOption(),
});

const root = document.createElement("div");
document.body.replaceChildren(root);
// The router has its matches before the first render, as after the server HTML.
void router.load().then(() => {
  createRoot(root).render(createElement(RouterProvider, { router }));
});
