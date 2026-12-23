/**
 * The scroll position at the start of a page, in Chromium. The test page wires `page-start.ts` as
 * the router module does.
 */
import type { Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  origin,
  startHistoryPages,
  type HistoryPages,
} from "./fixtures/hydration-history/browser.ts";

const pages: Promise<HistoryPages> = startHistoryPages("start-page.ts");

// The build of the script, and the start and the end of Chromium take long on a loaded machine.
beforeAll(() => pages, 120_000);

afterAll(async () => {
  await (await pages).close();
}, 60_000);

const top = (page: Page): Promise<number> => page.evaluate(() => Math.round(window.scrollY));

const loads = (page: Page): Promise<number> => page.evaluate(() => Reflect.get(window, "loads"));

/** Opens a page and waits until the router rendered it. */
const open = async (path: string): Promise<Page> => {
  const page = await (await pages).openTab();
  await page.goto(`${origin}${path}`);
  await page.waitForFunction(() => Reflect.get(window, "loads") > 0);
  await page.mouse.move(400, 300);
  return page;
};

/** Scrolls as a page script does, and waits until the page is no longer in motion. */
const restAt = async (page: Page, y: number): Promise<void> => {
  await page.evaluate((value) => window.scrollTo(0, value), y);
  await page.waitForTimeout(400);
  expect(await top(page)).toBe(y);
};

/** Loads the open page again. The router then has no scroll event since the last load. */
const reload = (page: Page): Promise<void> =>
  rendered(page, () => page.evaluate(() => Reflect.get(window, "router").invalidate()));

/** Runs the act, and waits until the router rendered `count` more pages. */
const rendered = async (page: Page, act: () => Promise<void>, count = 1): Promise<void> => {
  const before = await loads(page);
  await act();
  await page.waitForFunction((value) => Reflect.get(window, "loads") >= value, before + count);
};

/** Follows a link without a scroll to that link, and without a pointer event. */
const click = (page: Page, href: string): Promise<void> =>
  page.locator(`a[href="${href}"]`).evaluate((link: HTMLElement) => link.click());

const follow = (page: Page, href: string): Promise<void> => rendered(page, () => click(page, href));

const back = (page: Page): Promise<void> =>
  rendered(page, () => page.evaluate(() => window.history.back()));

describe("a link to the page that is open", { timeout: 30_000 }, () => {
  it("goes to the top", async () => {
    const page = await open("/en/about");
    await restAt(page, 1500);

    await follow(page, "/en/about");

    expect(await top(page)).toBe(0);
    await page.close();
  });

  it("goes to the top after a load without a scroll, and a Back returns there", async () => {
    // The router saves a position only after a scroll event, so it still knows 1500.
    const page = await open("/en/about");
    await restAt(page, 1500);
    await reload(page);

    await follow(page, "/en/about");
    expect(await top(page)).toBe(0);

    await follow(page, "/en/privacy");
    await back(page);
    expect(await top(page)).toBe(0);
    await page.close();
  });

  it("goes to the target of its fragment again", async () => {
    const page = await open("/en/privacy");
    await follow(page, "/en/about#section");
    expect(await top(page)).toBe(1000);
    await restAt(page, 2000);

    await follow(page, "/en/about#section");

    expect(await top(page)).toBe(1000);
    await page.close();
  });

  it("goes to the top when the router writes the query of the link in another way", async () => {
    const page = await open("/en/privacy");
    await follow(page, "/en/about?q=a%20b");
    expect(new URL(page.url()).search).toBe("?q=a+b");
    await restAt(page, 1500);

    await follow(page, "/en/about?q=a%20b");

    expect(await top(page)).toBe(0);
    await page.close();
  });

  it("goes to the top at the click, and keeps a scroll of the visitor during the load", async () => {
    const page = await open("/en/about");
    await restAt(page, 1500);
    await page.evaluate(() => {
      Reflect.get(window, "router").update({
        ...Reflect.get(window, "router").options,
        defaultStaleReloadMode: "blocking",
      });
      Reflect.set(window, "loadDelay", 500);
    });

    await rendered(page, async () => {
      await click(page, "/en/about");
      expect(await top(page)).toBe(0);
      await page.evaluate(() => window.scrollTo(0, 300));
    });

    expect(await top(page)).toBe(300);
    await page.close();
  });

  it("keeps the position when a blocker refuses the navigation", async () => {
    // The router pushes an entry for the same URL when the state of the open entry differs.
    const page = await open("/en/about");
    await rendered(page, () =>
      page.evaluate(() => {
        void Reflect.get(window, "router").navigate({ href: "/en/about", state: { own: true } });
      }),
    );
    await restAt(page, 1500);
    await page.evaluate(() => {
      Reflect.set(window, "refused", 0);
      Reflect.get(window, "router").history.block({
        enableBeforeUnload: false,
        blockerFn: () => {
          Reflect.set(window, "refused", Reflect.get(window, "refused") + 1);
          return true;
        },
      });
    });

    await click(page, "/en/about");
    await page.waitForFunction(() => Reflect.get(window, "refused") === 1);
    await page.waitForTimeout(200);

    expect(await top(page)).toBe(1500);
    await page.close();
  });

  it.for([
    ["during the load", false],
    ["after the load", true],
  ] as const)("stays at the top when the page loads again %s", async ([, waits]) => {
    // The page loads again before the browser sends the scroll event of the restart.
    const page = await open("/en/about");
    await restAt(page, 1500);
    await reload(page);

    await page.evaluate(async (waitsForRender) => {
      const router = Reflect.get(window, "router");
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const restart = router.navigate({ href: "/en/about" });
      if (waitsForRender) {
        await restart;
      }
      await router.invalidate();
    }, waits);
    await page.waitForTimeout(200);

    expect(await top(page)).toBe(0);
    await page.close();
  });

  it("returns to the top after a Back when the visitor leaves at once", async () => {
    const page = await open("/en/about");
    await restAt(page, 1500);
    await reload(page);

    await page.evaluate(async () => {
      const router = Reflect.get(window, "router");
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await router.navigate({ href: "/en/about" });
      await router.navigate({ href: "/en/privacy" });
    });
    await back(page);

    expect(await top(page)).toBe(0);
    await page.close();
  });

  it("shows a target in a scroll area again", async () => {
    const page = await open("/en/privacy");
    await follow(page, "/en/about#inner");
    await page.evaluate(() => document.getElementById("area")?.scrollTo(0, 90));
    await restAt(page, 2000);

    await follow(page, "/en/about#inner");

    const { area, inner } = await page.evaluate(() => ({
      area: document.getElementById("area")?.getBoundingClientRect().top,
      inner: document.getElementById("inner")?.getBoundingClientRect().top,
    }));
    expect(inner).toBe(area);
    await page.close();
  });

  it("keeps the position when the page has no target for the fragment, at each click", async () => {
    const page = await open("/en/about");
    await restAt(page, 1500);

    await follow(page, "/en/about#missing");
    expect(await top(page)).toBe(1500);
    await follow(page, "/en/about#missing");

    expect(await top(page)).toBe(1500);
    await page.close();
  });

  it.for([{ replace: true }, { resetScroll: false }])(
    "keeps the position of a navigation with %o",
    async (options) => {
      const page = await open("/en/about");
      await restAt(page, 1500);

      await rendered(page, () =>
        page.evaluate((given) => {
          void Reflect.get(window, "router").navigate({ href: "/en/about", ...given });
        }, options),
      );

      expect(await top(page)).toBe(1500);
      await page.close();
    },
  );

  it("keeps the position of the previous page after a double click on a slow link", async () => {
    const page = await open("/en/privacy");
    await restAt(page, 1500);
    await page.evaluate(() => Reflect.set(window, "loadDelay", 300));

    await click(page, "/en/about");
    await page.waitForTimeout(50);
    expect(await top(page)).toBe(1500);
    await follow(page, "/en/about");
    expect(await top(page)).toBe(0);

    await back(page);
    expect(await top(page)).toBe(1500);
    await page.close();
  });
});

describe("a link to another page", { timeout: 30_000 }, () => {
  it("goes to the top when the page has no target for the fragment", async () => {
    const page = await open("/en/privacy");
    await restAt(page, 1500);

    await follow(page, "/en/about#missing");

    expect(await top(page)).toBe(0);
    await page.close();
  });

  it("returns to the saved position after a Back, without a target for the fragment", async () => {
    const page = await open("/en/privacy");
    await follow(page, "/en/about#missing");
    await restAt(page, 1850);
    await follow(page, "/en/privacy");

    await back(page);

    expect(await top(page)).toBe(1850);
    await page.close();
  });
});
