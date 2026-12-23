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
export const origin = "http://history.test";

/** A browser with the script of the test pages. */
export type HistoryPages = {
  /** Opens a tab that serves the test pages. */
  readonly openTab: () => Promise<Page>;
  /** Closes the browser and removes the build. */
  readonly close: () => Promise<void>;
};

/**
 * Builds the script of the test pages and launches Chromium. `page.ts` has only the history.
 * `router-page.ts` has the router with two pages. `start-page.ts` also has the rules of
 * `page-start.ts`.
 */
export const startHistoryPages = async (
  script: "page.ts" | "router-page.ts" | "start-page.ts" = "page.ts",
): Promise<HistoryPages> => {
  const cache = path.join(import.meta.dirname, "../../../node_modules/.cache");
  await mkdir(cache, { recursive: true });
  const root = await mkdtemp(path.join(cache, "hydration-history-"));
  await build({
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    // The production build of React has no JSX function for development.
    oxc: { jsx: { runtime: "automatic", development: false } },
    build: {
      outDir: root,
      emptyOutDir: true,
      minify: false,
      lib: {
        entry: path.join(import.meta.dirname, script),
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
  await page.waitForFunction(
    () => !Reflect.get(window, "hydrationEnding") || Reflect.get(window, "hydrationDone"),
  );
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

/** A location as a blocker gets it. */
type BlockerLocation = {
  readonly pathname: string;
  readonly state: { readonly __TSR_index: number };
};

/**
 * Registers a blocker that waits with each traversal question until the test answers it with
 * `answer`. It allows each push and each replace at once. `window.asked` lists the questions.
 * `window.indexes` lists the history index of the current and the next location of each question.
 * When `window.allowAll` is true, the blocker allows each traversal at once.
 */
export const registerWaitingBlocker = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const hydration = Reflect.get(window, "hydration");
    const answers: Array<(refuse: boolean) => void> = [];
    const asked: Array<string> = [];
    const indexes: Array<ReadonlyArray<number>> = [];
    Reflect.set(window, "asked", asked);
    Reflect.set(window, "answers", answers);
    Reflect.set(window, "indexes", indexes);
    hydration.history.block({
      enableBeforeUnload: false,
      blockerFn: ({
        action,
        currentLocation,
        nextLocation,
      }: {
        action: string;
        currentLocation: BlockerLocation;
        nextLocation: BlockerLocation;
      }) => {
        if (action === "PUSH" || action === "REPLACE") {
          return false;
        }
        asked.push(`${action} ${nextLocation.pathname}`);
        indexes.push([currentLocation.state.__TSR_index, nextLocation.state.__TSR_index]);
        return Reflect.get(window, "allowAll") === true
          ? false
          : new Promise<boolean>((resolve) => answers.push(resolve));
      },
    });
  });

/** Allows each open question and each later question of the waiting blocker. */
export const allowAll = (page: Page): Promise<void> =>
  page.evaluate(() => {
    Reflect.set(window, "allowAll", true);
    for (const resolve of Reflect.get(window, "answers")) {
      resolve(false);
    }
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
 * true when the history decided the traversals of the hydration. Only the first call ends the
 * hydration: a later call of `endHydration` does not wait for the decision.
 */
export const endHydration = (page: Page): Promise<void> =>
  page.evaluate(() => {
    if (Reflect.get(window, "hydrationEnding")) {
      return;
    }
    Reflect.set(window, "hydrationEnding", true);
    void Reflect.get(window, "hydration")
      .endHydration()
      .then(() => Reflect.set(window, "hydrationDone", true));
  });

export const asked = (page: Page): Promise<ReadonlyArray<string>> =>
  page.evaluate(() => Reflect.get(window, "asked"));

/** Follows a link to a fragment of the page, and waits for the `popstate` event of the link. */
export const followFragment = (page: Page, id: string): Promise<void> =>
  page.evaluate(
    (fragment) =>
      new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
        const link = document.createElement("a");
        link.href = `#${fragment}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      }),
    id,
  );

/** Pushes a route as the router does, and waits until the browser has its entry. */
export const pushRoute = (page: Page, path: string): Promise<void> =>
  page.evaluate(async (next) => {
    Reflect.get(window, "hydration").history.push(next);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }, path);

/** The entry that the router history reports. */
export const routerEntry = (
  page: Page,
): Promise<{ readonly href: string; readonly index: number; readonly key: string }> =>
  page.evaluate(() => {
    const { href, state } = Reflect.get(window, "hydration").history.location;
    return { href, index: state.__TSR_index, key: state.__TSR_key };
  });
