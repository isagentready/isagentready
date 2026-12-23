/**
 * The scroll position after a Back, in Chromium, with the router on the hydration history. The
 * router keeps the position of each history entry under the key of the entry.
 */
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  origin,
  startHistoryPages,
  type HistoryPages,
} from "./fixtures/hydration-history/browser.ts";

const pages: Promise<HistoryPages> = startHistoryPages("router-page.ts");

// The build of the script, and the start and the end of Chromium take long on a loaded machine.
beforeAll(() => pages, 120_000);

afterAll(async () => {
  await (await pages).close();
}, 60_000);

const scrollPosition = (page: Page): Promise<number> =>
  page.evaluate(() => Math.round(window.scrollY));

/** Waits until the scroll position stays the same, and returns it. */
const restedPosition = async (page: Page): Promise<number> => {
  let last = await scrollPosition(page);
  for (let same = 0; same < 3;) {
    await page.waitForTimeout(100);
    const now = await scrollPosition(page);
    same = now === last ? same + 1 : 0;
    last = now;
  }
  return last;
};

/** Follows a link of the page without a scroll to that link. */
const follow = (page: Page, text: string): Promise<void> =>
  page.getByRole("link", { name: text }).evaluate((link: HTMLElement) => link.click());

/** Scrolls down, opens the About page and goes Back. Returns both scroll positions. */
const leaveAndReturn = async (
  page: Page,
): Promise<{ readonly left: number; readonly returned: number }> => {
  await page.mouse.move(100, 100);
  await page.mouse.wheel(0, 900);
  const left = await restedPosition(page);
  await follow(page, "About");
  await page.getByRole("heading", { name: "About" }).waitFor();
  await page.evaluate(() => window.history.back());
  await page.getByRole("heading", { name: "Section" }).waitFor();
  return { left, returned: await restedPosition(page) };
};

describe("scroll restoration in Chromium", { timeout: 30_000 }, () => {
  it("returns to the scroll position after a contents link, not to the heading", async () => {
    // Issue 281: the entry of the link had no state, and the history gave it a new key at each
    // read. The router did not find the position, and the page went to the heading.
    const page = await (await pages).openTab();
    await page.goto(`${origin}/en/privacy`);
    await follow(page, "Contents");
    await page.waitForFunction(() => window.scrollY > 0);
    const heading = await restedPosition(page);

    const { left, returned } = await leaveAndReturn(page);

    expect(left).toBe(heading + 900);
    expect(returned).toBe(left);
    await page.close();
  });

  /**
   * Opens a page whose script waits, as on a slow connection. The page keeps its height during the
   * first render, as with the server HTML. `hydrate` lets the script run.
   */
  const openSlowly = async (
    path: string,
  ): Promise<{ readonly page: Page; readonly hydrate: () => Promise<void> }> => {
    const page = await (await pages).openTab();
    let release = (): void => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/page.js", async (route) => {
      await released;
      await route.fallback();
    });
    await page.goto(`${origin}${path}`, { waitUntil: "commit" });
    await page.locator("h1").waitFor();
    await page.evaluate(() => {
      document.body.style.minHeight = "4000px";
      document.body.style.overflowAnchor = "none";
    });
    const hydrate = async (): Promise<void> => {
      release();
      await page.getByRole("heading", { name: "Section" }).waitFor();
    };
    return { page, hydrate };
  };

  it("keeps a scroll from before the hydration, and a Back returns to it", async () => {
    const { page, hydrate } = await openSlowly("/en/privacy");
    await page.evaluate(() => window.scrollTo(0, 900));

    await hydrate();
    expect(await restedPosition(page)).toBe(900);

    await follow(page, "About");
    await page.getByRole("heading", { name: "About" }).waitFor();
    await page.evaluate(() => window.history.back());
    await page.getByRole("heading", { name: "Section" }).waitFor();
    expect(await restedPosition(page)).toBe(900);
    await page.close();
  });

  it("goes to a target that the browser did not find before the hydration", async () => {
    // The server HTML of the test page has no section, so the browser stays at the top.
    const { page, hydrate } = await openSlowly("/en/privacy#section");
    expect(await scrollPosition(page)).toBe(0);

    await hydrate();
    await restedPosition(page);

    const heading = page.getByRole("heading", { name: "Section" });
    expect((await heading.boundingBox())?.y).toBeCloseTo(0, 0);
    await page.close();
  });

  it("returns to the scroll position after a reload", async () => {
    const page = await (await pages).openTab();
    await page.goto(`${origin}/en/privacy`);
    await page.getByRole("heading", { name: "Section" }).waitFor();
    await page.mouse.move(100, 100);
    await page.mouse.wheel(0, 900);
    expect(await restedPosition(page)).toBe(900);

    await page.reload();
    await page.getByRole("heading", { name: "Section" }).waitFor();

    expect(await restedPosition(page)).toBe(900);
    await page.close();
  });

  it("returns to the scroll position of an entry without a fragment", async () => {
    const page = await (await pages).openTab();
    await page.goto(`${origin}/en/privacy`);
    await page.getByRole("heading", { name: "Section" }).waitFor();

    expect(await leaveAndReturn(page)).toEqual({ left: 900, returned: 900 });
    await page.close();
  });
});
