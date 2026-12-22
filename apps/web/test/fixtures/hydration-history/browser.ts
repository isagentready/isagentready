/**
 * The test pages of the hydration history in Chromium, and the acts of a visitor on them. Each
 * test page renders the server HTML of its path and starts the hydration history, as the router
 * module does. The test ends the hydration when it wants, so the visitor can act before that end.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite-plus";
import { expect } from "vite-plus/test";

/** The made-up origin of the test pages. */
const origin = "http://history.test";

/** A browser with the script of the test pages. */
export type HistoryPages = {
  /** Opens a tab that serves the test pages. */
  readonly openTab: () => Promise<Page>;
  /** Closes the browser and removes the build. */
  readonly close: () => Promise<void>;
};

/** Builds the script of the test pages and launches Chromium. */
export const startHistoryPages = async (): Promise<HistoryPages> => {
  const cache = path.join(import.meta.dirname, "../../../node_modules/.cache");
  await mkdir(cache, { recursive: true });
  const root = await mkdtemp(path.join(cache, "hydration-history-"));
  await build({
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      outDir: root,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: path.join(import.meta.dirname, "page.ts"),
        formats: ["iife"],
        name: "page",
        fileName: () => "page.js",
      },
    },
  });
  const browser = await chromium.launch();
  return {
    openTab: () => openTab(browser, root),
    close: async () => {
      await browser.close();
      await rm(root, { recursive: true, force: true });
    },
  };
};

/** The server HTML of a path: the rendered URL, a heading, and the script of the page. */
const serverHtml = (pathname: string): string =>
  `<!doctype html><html data-rendered-url="${pathname}"><head><meta charset="utf-8"></head>` +
  `<body><h1>${pathname}</h1><script src="/page.js"></script></body></html>`;

/** A tab that serves each test page and the script of the build in `root`. */
const openTab = async (browser: Browser, root: string): Promise<Page> => {
  const page = await browser.newPage();
  await page.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    await (pathname === "/page.js"
      ? route.fulfill({ path: path.join(root, "page.js"), contentType: "text/javascript" })
      : route.fulfill({ contentType: "text/html; charset=utf-8", body: serverHtml(pathname) }));
  });
  return page;
};

/** Runs a traversal of the browser, `history.back()` for -1, and waits for its `popstate`. */
export const traverse = (page: Page, delta: number): Promise<void> =>
  page.evaluate(
    (distance) =>
      new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
        window.history.go(distance);
      }),
    delta,
  );

/**
 * The path of the browser and the path of the router history, after the history had time for
 * each traversal that it started.
 */
export const settled = async (
  page: Page,
): Promise<{ readonly browser: string; readonly router: string }> => {
  await page.waitForTimeout(300);
  return page.evaluate(() => ({
    browser: window.location.pathname,
    router: Reflect.get(window, "hydration").history.location.pathname,
  }));
};

/**
 * Makes one history entry for each path with pushes of the router, goes to the entry at
 * `current`, and reloads it. The hydration of the new document does not end before the test ends
 * it.
 */
export const reloadEntry = async (
  page: Page,
  paths: ReadonlyArray<string>,
  current: number,
): Promise<void> => {
  await page.goto(`${origin}${paths[0] ?? "/"}`);
  await page.evaluate(async (later) => {
    const hydration = Reflect.get(window, "hydration");
    await hydration.endHydration();
    for (const next of later) {
      hydration.history.push(next);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }, paths.slice(1));
  if (current !== paths.length - 1) {
    await traverse(page, current - (paths.length - 1));
  }
  expect(await page.evaluate(() => window.location.pathname)).toBe(paths[current]);
  await page.reload();
};

/**
 * Registers a blocker that waits with each traversal question until the test answers it with
 * `answer`. It allows each push and each replace at once. `window.asked` lists the questions.
 */
export const registerWaitingBlocker = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const hydration = Reflect.get(window, "hydration");
    const answers: Array<(refuse: boolean) => void> = [];
    const asked: Array<string> = [];
    Reflect.set(window, "asked", asked);
    Reflect.set(window, "answers", answers);
    hydration.history.block({
      enableBeforeUnload: false,
      blockerFn: ({ action, nextLocation }: { action: string; nextLocation: Location }) => {
        if (action === "PUSH" || action === "REPLACE") {
          return false;
        }
        asked.push(`${action} ${nextLocation.pathname}`);
        return new Promise<boolean>((resolve) => answers.push(resolve));
      },
    });
  });

/** Waits for the question with the number `index`, and answers it. */
export const answer = async (page: Page, index: number, refuse: boolean): Promise<void> => {
  await page.waitForFunction((count) => Reflect.get(window, "answers").length > count, index);
  await page.evaluate(([number, value]) => Reflect.get(window, "answers")[number](value), [
    index,
    refuse,
  ] as const);
};

/**
 * Ends the hydration and does not wait for the blocker questions. `window.hydrationDone` becomes
 * true when the history decided the traversals of the hydration.
 */
export const endHydration = (page: Page): Promise<void> =>
  page.evaluate(() => {
    void Reflect.get(window, "hydration")
      .endHydration()
      .then(() => Reflect.set(window, "hydrationDone", true));
  });

export const asked = (page: Page): Promise<ReadonlyArray<string>> =>
  page.evaluate(() => Reflect.get(window, "asked"));
