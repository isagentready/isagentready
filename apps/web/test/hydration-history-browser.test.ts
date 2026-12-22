/**
 * The hydration history in Chromium, with the real history of the browser. happy-dom does not
 * traverse history entries, so only a browser shows where a Back or a Forward ends.
 *
 * Each test page renders the server HTML of its path and starts the hydration history, as the
 * router module does. The test ends the hydration when it wants, so the visitor can act before
 * that end.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite-plus";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const entry = path.join(import.meta.dirname, "fixtures/hydration-history/page.ts");
const cache = path.join(import.meta.dirname, "../node_modules/.cache");
await mkdir(cache, { recursive: true });
const root = await mkdtemp(path.join(cache, "hydration-history-"));

/** The made-up origin of the test pages. */
const origin = "http://history.test";

let browser: Browser | null = null;

beforeAll(async () => {
  await build({
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      outDir: root,
      emptyOutDir: true,
      minify: false,
      lib: { entry, formats: ["iife"], name: "page", fileName: () => "page.js" },
    },
  });
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await rm(root, { recursive: true, force: true });
});

/** The server HTML of a path: the rendered URL, a heading, and the script of the page. */
const serverHtml = (pathname: string): string =>
  `<!doctype html><html data-rendered-url="${pathname}"><head><meta charset="utf-8"></head>` +
  `<body><h1>${pathname}</h1><script src="/page.js"></script></body></html>`;

/** A tab that serves each test page and the script of the build. */
const openTab = async (): Promise<Page> => {
  const current = browser ?? (await chromium.launch());
  browser = current;
  const page = await current.newPage();
  await page.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    await (pathname === "/page.js"
      ? route.fulfill({ path: path.join(root, "page.js"), contentType: "text/javascript" })
      : route.fulfill({ contentType: "text/html; charset=utf-8", body: serverHtml(pathname) }));
  });
  return page;
};

/** Runs a traversal of the browser, `history.back()` for -1, and waits for its `popstate`. */
const traverse = (page: Page, delta: number): Promise<void> =>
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
const settled = async (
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
const reloadEntry = async (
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
const registerWaitingBlocker = (page: Page): Promise<void> =>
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
const answer = async (page: Page, index: number, refuse: boolean): Promise<void> => {
  await page.waitForFunction((count) => Reflect.get(window, "answers").length > count, index);
  await page.evaluate(([number, value]) => Reflect.get(window, "answers")[number](value), [
    index,
    refuse,
  ] as const);
};

const endHydration = (page: Page): Promise<void> =>
  page.evaluate(() => {
    void Reflect.get(window, "hydration").endHydration();
  });

const asked = (page: Page): Promise<ReadonlyArray<string>> =>
  page.evaluate(() => Reflect.get(window, "asked"));

const privacyAboutContact = ["/en/privacy", "/en/about", "/en/contact"];

// Each test waits for several traversals of the browser. A loaded machine needs more time than the
// default of 5 seconds.
describe("hydrationHistory in Chromium", { timeout: 30_000 }, () => {
  it("returns to the loaded entry when a blocker refuses a Back of the hydration", async () => {
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await answer(page, 0, true);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    expect(await asked(page)).toEqual(["BACK /en/privacy"]);
    await page.close();
  });

  it("stays on the entry of the last traversal when a blocker refuses an earlier Back", async () => {
    // Issue 234: the history applied the distance of the refused Back to the entry of the Forward,
    // and the browser went to Contact.
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await registerWaitingBlocker(page);

    // A Back to Privacy during the hydration, and a Forward to About while the blocker waits.
    await traverse(page, -1);
    await endHydration(page);
    await traverse(page, 1);
    await answer(page, 0, true);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    // The blockers get the URL of the browser, not the rendered URL. The visitor came back to the
    // loaded entry, so no other question follows.
    expect(await asked(page)).toEqual(["BACK /en/privacy"]);
    await page.close();
  });

  it("asks again about the entry that shows after a traversal during a question", async () => {
    // The visitor goes Back to Terms, Back to Privacy and Forward to Terms. The browser then
    // shows the entry of the first question again. Before the fix, the browser stayed on Terms
    // while the router reported About.
    const page = await openTab();
    await reloadEntry(page, ["/en/privacy", "/en/terms", "/en/about"], 2);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await traverse(page, -1);
    await traverse(page, 1);
    await answer(page, 0, true);
    await answer(page, 1, true);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    expect(await asked(page)).toEqual(["BACK /en/terms", "BACK /en/terms"]);
    await page.close();
  });

  it("goes back to the last allowed entry when a blocker refuses a later traversal", async () => {
    // The blocker allows the Back to Privacy after the visitor went on to Contact. It then refuses
    // Contact. Before the fix, the router reported Contact while the browser showed Privacy.
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await traverse(page, 2);
    await answer(page, 0, false);
    await answer(page, 1, true);

    expect(await settled(page)).toEqual({ browser: "/en/privacy", router: "/en/privacy" });
    expect(await asked(page)).toEqual(["BACK /en/privacy", "GO /en/contact"]);
    await page.close();
  });

  it("drops a navigation of the router during a question, and asks about the next Back", async () => {
    // Before the fix, the push cleared the Forward entries. The `go(1)` of the refusal then did
    // nothing, and the next Back went to Privacy without a question.
    const page = await openTab();
    await reloadEntry(page, privacyAboutContact, 1);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await page.waitForFunction(() => Reflect.get(window, "asked").length > 0);
    await page.evaluate(() => {
      const hydration = Reflect.get(window, "hydration");
      void hydration.afterHydration(async () => hydration.history.push("/en/audits"));
    });
    await answer(page, 0, true);
    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });

    void page.evaluate(() => window.history.back());
    await answer(page, 1, true);

    expect(await settled(page)).toEqual({ browser: "/en/about", router: "/en/about" });
    expect(await asked(page)).toEqual(["BACK /en/privacy", "BACK /en/privacy"]);
    await page.close();
  });
});
