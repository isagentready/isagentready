// @vitest-environment happy-dom
/**
 * A client navigation whose server function request fails. The browser gives
 * "TypeError: Failed to fetch" for a request without an answer. The visitor must then see the error
 * page, and the console must show the error (#455).
 */
import { overwriteGetLocale } from "@isagentready/i18n";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { rankingsLoader } from "../src/pages/rankings-route.ts";
import { defaultShellConfig, type RouterContext } from "../src/shell/context.ts";
import { ServerErrorPage } from "../src/shell/error-pages.tsx";
import { PageLayout } from "../src/shell/page-layout.tsx";

const loadRankings = vi.hoisted(() => vi.fn());
vi.mock("../src/server/rankings-page.ts", () => ({ loadRankings }));

overwriteGetLocale(() => "en");

/** The layout, the rankings loader and the error page of the website, with two pages. */
const testRouter = () => {
  const root = createRootRouteWithContext<RouterContext>()();
  const layout = createRoute({
    getParentRoute: () => root,
    path: "/en",
    beforeLoad: () => ({ locale: "en" as const }),
    component: PageLayout,
  });
  const about = createRoute({
    getParentRoute: () => layout,
    path: "/about",
    component: () => <h1>About</h1>,
  });
  const rankings = createRoute({
    getParentRoute: () => layout,
    path: "/rankings",
    loader: ({ context }) => rankingsLoader({ locale: "en", industry: null, context, raw: {} }),
    component: () => <h1>Rankings</h1>,
  });
  return createRouter({
    routeTree: root.addChildren([layout.addChildren([about, rankings])]),
    context: { shell: defaultShellConfig },
    defaultErrorComponent: () => <ServerErrorPage locale="en" shell={defaultShellConfig} />,
    history: createMemoryHistory({ initialEntries: ["/en/about"] }),
  });
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("shows the error page and logs the error when the request of a navigation fails", async ({
  onTestFinished,
}) => {
  const failure = new TypeError("Failed to fetch");
  loadRankings.mockRejectedValue(failure);
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const router = testRouter();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
  await act(async () => {
    await router.load();
    root.render(<RouterProvider router={router} />);
  });
  expect(document.querySelector("h1")?.textContent).toBe("About");

  await act(() => router.navigate({ href: "/en/rankings" }));

  await vi.waitFor(() => expect(document.querySelector("h1")?.textContent).toBe("Server error"));
  expect(document.querySelectorAll("h1")).toHaveLength(1);
  expect(document.querySelectorAll("main")).toHaveLength(1);
  expect(consoleError.mock.calls.flat()).toContain(failure);
});
