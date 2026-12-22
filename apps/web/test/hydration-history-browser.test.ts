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

/** The path of the browser after the history had time for each traversal that it started. */
const settledPath = async (page: Page): Promise<string> => {
  await page.waitForTimeout(300);
  return page.evaluate(() => window.location.pathname);
};

/**
 * Makes the history entries Privacy, About and Contact with pushes of the router, goes Back to
 * About, and reloads About. The hydration of the new document does not end before the test ends
 * it.
 */
const reloadAboutBetweenPrivacyAndContact = async (page: Page): Promise<void> => {
  await page.goto(`${origin}/en/privacy`);
  await page.evaluate(async () => {
    const hydration = Reflect.get(window, "hydration");
    await hydration.endHydration();
    hydration.history.push("/en/about");
    await new Promise((resolve) => setTimeout(resolve, 0));
    hydration.history.push("/en/contact");
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await traverse(page, -1);
  expect(await page.evaluate(() => window.location.pathname)).toBe("/en/about");
  await page.reload();
};

/**
 * Registers a blocker that waits until the test calls `window.answer()`. It then refuses the first
 * question and allows the others. `window.asked` lists the questions.
 */
const registerWaitingBlocker = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const hydration = Reflect.get(window, "hydration");
    const answers: Array<(refuse: boolean) => void> = [];
    const asked: Array<string> = [];
    Reflect.set(window, "asked", asked);
    Reflect.set(window, "answer", () => {
      answers.forEach((answer, index) => answer(index === 0));
    });
    hydration.history.block({
      enableBeforeUnload: false,
      blockerFn: ({ action, nextLocation }: { action: string; nextLocation: Location }) => {
        asked.push(`${action} ${nextLocation.pathname}`);
        return new Promise<boolean>((resolve) => answers.push(resolve));
      },
    });
  });

const endHydration = (page: Page): Promise<void> =>
  page.evaluate(() => {
    void Reflect.get(window, "hydration").endHydration();
  });

const answer = (page: Page): Promise<void> => page.evaluate(() => Reflect.get(window, "answer")());

const asked = (page: Page): Promise<ReadonlyArray<string>> =>
  page.evaluate(() => Reflect.get(window, "asked"));

describe("hydrationHistory in Chromium", () => {
  it("returns to the loaded entry when a blocker refuses a Back of the hydration", async () => {
    const page = await openTab();
    await reloadAboutBetweenPrivacyAndContact(page);
    await registerWaitingBlocker(page);

    await traverse(page, -1);
    await endHydration(page);
    await page.waitForFunction(() => Reflect.get(window, "asked").length > 0);
    await answer(page);

    expect(await settledPath(page)).toBe("/en/about");
    expect(await asked(page)).toEqual(["BACK /en/privacy"]);
    await page.close();
  });

  it("stays on the entry of the last traversal when a blocker refuses an earlier Back", async () => {
    // Issue 234: the history applied the distance of the refused Back to the entry of the Forward,
    // and the browser went to Contact.
    const page = await openTab();
    await reloadAboutBetweenPrivacyAndContact(page);
    await registerWaitingBlocker(page);

    // A Back to Privacy during the hydration, and a Forward to About while the blocker waits.
    await traverse(page, -1);
    await endHydration(page);
    await traverse(page, 1);
    await answer(page);

    expect(await settledPath(page)).toBe("/en/about");
    // The blockers get the URL of the browser, not the rendered URL, and one question for each
    // traversal.
    expect(await asked(page)).toEqual(["BACK /en/privacy", "FORWARD /en/about"]);
    await page.close();
  });
});
