// @vitest-environment happy-dom
/**
 * The loading sign of the navigation island, in the page layout with a router. The test completes
 * each slow load itself, and the clock of the sign is a fake clock.
 */
import { baseLocale, locales, m, overwriteGetLocale } from "@isagentready/i18n";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { defaultShellConfig, type ShellConfig } from "../src/shell/context.ts";
import { PageLayout } from "../src/shell/page-layout.tsx";

type Context = { readonly shell: ShellConfig };

/**
 * The loads that wait for the test. Each page loads in `beforeLoad`, as the scan page does. The
 * router then also waits for that load when the page on screen loads its data again.
 */
let waiting: Array<() => void> = [];
const slowLoad = (): Promise<void> => new Promise((resolve) => waiting.push(resolve));

const rootRoute = createRootRouteWithContext<Context>()();
const localeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "$locale",
  beforeLoad: () => ({ locale: baseLocale }),
  component: PageLayout,
});
const page = (path: string, beforeLoad: () => Promise<void> | undefined) =>
  createRoute({
    getParentRoute: () => localeRoute,
    path,
    beforeLoad,
    component: (): ReactElement => <h1>{path}</h1>,
  });
let aboutIsSlow = false;
const routeTree = rootRoute.addChildren([
  localeRoute.addChildren([
    page("about", () => (aboutIsSlow ? slowLoad() : undefined)),
    page("rankings", slowLoad),
    page("privacy", slowLoad),
  ]),
]);

const createTestRouter = () =>
  createRouter({
    routeTree,
    context: { shell: defaultShellConfig },
    history: createMemoryHistory({ initialEntries: ["/en/about"] }),
  });

let root: Root | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  overwriteGetLocale(() => baseLocale);
  waiting = [];
  aboutIsSlow = false;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const pass = (milliseconds: number): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });

const mount = async (): Promise<ReturnType<typeof createTestRouter>> => {
  const router = createTestRouter();
  await router.load();
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<RouterProvider router={router} />);
    await vi.advanceTimersByTimeAsync(0);
  });
  return router;
};

const start = (router: ReturnType<typeof createTestRouter>, href: string): Promise<void> =>
  act(async () => {
    void router.navigate({ href });
    await vi.advanceTimersByTimeAsync(0);
  });

const completeLoads = (): Promise<void> =>
  act(async () => {
    for (const complete of waiting.splice(0)) {
      complete();
    }
    await vi.advanceTimersByTimeAsync(0);
  });

/** The line and the text of the sign. Both show, or neither does. */
const sign = (): { readonly line: boolean; readonly text: string | null | undefined } => ({
  line: document.querySelector("[data-nav-island] > .nav-loading[data-shown]") !== null,
  text: document.querySelector("[data-nav-island] > [role=status]")?.textContent,
});
const hidden = { line: false, text: "" };
const shown = { line: true, text: "Loading" };
const heading = (): string | undefined => document.querySelector("h1")?.textContent ?? undefined;

describe("the loading sign of a navigation", () => {
  it("shows 300 ms after the start and goes when the page is on screen", async () => {
    const router = await mount();
    await start(router, "/en/rankings");
    await pass(299);
    expect(sign()).toEqual(hidden);
    await pass(1);
    expect(sign()).toEqual(shown);
    expect(heading()).toBe("about");

    await completeLoads();
    expect(heading()).toBe("rankings");
    expect(sign()).toEqual(hidden);
  });

  it("does not show for a page that is ready within 300 ms, also not later", async () => {
    const router = await mount();
    await start(router, "/en/rankings");
    await pass(200);
    await completeLoads();
    await pass(1000);
    expect(heading()).toBe("rankings");
    expect(sign()).toEqual(hidden);
  });

  it("waits again for the next navigation", async () => {
    const router = await mount();
    await start(router, "/en/rankings");
    await pass(300);
    await completeLoads();
    await start(router, "/en/privacy");
    await pass(299);
    expect(sign()).toEqual(hidden);
    await pass(1);
    expect(sign()).toEqual(shown);
  });

  it("stays when the visitor chooses another page during the load", async () => {
    const router = await mount();
    await start(router, "/en/rankings");
    await pass(300);
    await start(router, "/en/privacy");
    expect(sign()).toEqual(shown);
    await completeLoads();
    expect(heading()).toBe("privacy");
    expect(sign()).toEqual(hidden);
  });

  it.for(["beforeunload", "pagehide"])(
    "goes at %s, when the browser loads a document, and comes for the next navigation",
    async (type) => {
      const router = await mount();
      await start(router, "/en/rankings");
      await pass(300);
      expect(sign()).toEqual(shown);

      // The visitor stops the load of the document, so this page stays.
      act(() => {
        window.dispatchEvent(new Event(type));
      });
      await pass(1000);
      expect(sign()).toEqual(hidden);

      await start(router, "/en/privacy");
      expect(sign()).toEqual(shown);
    },
  );

  it("does not show when the page on screen loads its data again", async () => {
    const router = await mount();
    aboutIsSlow = true;
    await act(async () => {
      void router.invalidate();
      await vi.advanceTimersByTimeAsync(0);
    });
    await pass(1000);
    expect(waiting).toHaveLength(1);
    expect(router.state.isLoading).toBe(true);
    expect(sign()).toEqual(hidden);
    await completeLoads();
  });

  it("has a text in each language", () => {
    expect(locales.map((locale) => m.default_loading_5ad37485({}, { locale }))).toEqual([
      "Loading",
      "Laden",
    ]);
  });
});
