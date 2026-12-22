/**
 * The theme toggle animates the change with a view transition. The browser aborts a transition
 * when the page navigates or hides during it, and then rejects its `ready` promise. The theme
 * script handles that rejection, so the page reports no unhandled promise rejection.
 *
 * A Back can restore a page from the back/forward cache. The restored page keeps the theme
 * attributes that it had when the visitor left it. The theme script applies the stored choice
 * again at `pageshow`, before the browser paints the restored page.
 *
 * A page that the visitor leaves during the animation of the theme cancels that animation. Chromium
 * 159 can crash when a page comes back from the back/forward cache with that animation, and the
 * visitor then changes the theme again. The headless shell of these tests has no back/forward
 * cache, so a test sends the `pagehide` event.
 */
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { themeScript } from "../src/shell/theme-script.ts";

/** Replaces `startViewTransition` with one that runs the update and then aborts. */
const abortingTransition = `
  document.startViewTransition = (update) => {
    update();
    const aborted = new DOMException("Transition was aborted because of timeout in DOM update.", "TimeoutError");
    return { ready: Promise.reject(aborted), finished: Promise.resolve(), updateCallbackDone: Promise.resolve() };
  };
`;

/** Makes each write to `localStorage` fail, like a full storage. A read still works. */
const fullStorage = `
  Storage.prototype.setItem = () => {
    throw new DOMException("The storage is full.", "QuotaExceededError");
  };
`;

describe("the theme script", () => {
  let browser: Browser | null = null;

  beforeAll(async () => {
    browser = await chromium.launch();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
  });

  it("handles an aborted view transition of the theme toggle", async () => {
    const page = await (browser ?? (await chromium.launch())).newPage({
      reducedMotion: "no-preference",
    });
    const errors: Array<string> = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setContent(
      `<!doctype html><html><head><script>${abortingTransition}</script><script>${themeScript()}</script></head><body><button id="toggle">Theme</button></body></html>`,
    );
    await page.focus("#toggle");
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("phx:set-theme", { detail: { value: "dark" } }));
    });
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => document.documentElement.getAttribute("data-theme"))).toBe(
      "dark",
    );
    expect(errors).toEqual([]);
    await page.close();
  });

  it.each([
    { event: "no event", hide: false, running: 1 },
    { event: "pagehide", hide: true, running: 0 },
  ])("keeps $running theme animations running after $event", async ({ hide, running }) => {
    const page = await (browser ?? (await chromium.launch())).newPage({
      reducedMotion: "no-preference",
    });
    await page.setContent(
      `<!doctype html><html><head><script>${themeScript()}</script></head><body><button id="toggle">Theme</button></body></html>`,
    );
    await page.focus("#toggle");
    // The page checks the animation in the task that sends the event, so the animation cannot end
    // between the two.
    const facts = await page.evaluate(async (hidden) => {
      const reveals = () =>
        document
          .getAnimations()
          .filter(
            ({ effect }) =>
              effect instanceof KeyframeEffect &&
              effect.pseudoElement === "::view-transition-new(root)" &&
              effect.getTiming().duration === 500,
          ).length;
      window.dispatchEvent(new CustomEvent("phx:set-theme", { detail: { value: "dark" } }));
      while (reveals() === 0) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      if (hidden) {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      }
      return { running: reveals(), theme: document.documentElement.getAttribute("data-theme") };
    }, hide);
    expect(facts).toEqual({ running, theme: "dark" });
    await page.close();
  });

  it("marks the choice of the toggle until the transition applies it", async () => {
    const page = await (browser ?? (await chromium.launch())).newPage({
      reducedMotion: "no-preference",
    });
    // The browser runs the update of a transition in a later frame. This stub holds the update
    // until the test runs it.
    await page.setContent(
      `<!doctype html><html><head><script>
        document.startViewTransition = (update) => {
          window.heldUpdate = update;
          return { ready: new Promise(() => {}), finished: new Promise(() => {}), updateCallbackDone: new Promise(() => {}) };
        };
      </script><script>${themeScript()}</script></head><body><button id="toggle">Theme</button></body></html>`,
    );
    await page.focus("#toggle");
    const facts = await page.evaluate(() => {
      const html = document.documentElement;
      const read = () => ({
        choice: html.getAttribute("data-theme-choice"),
        pending: html.getAttribute("data-theme-pending"),
      });
      window.dispatchEvent(new CustomEvent("phx:set-theme", { detail: { value: "dark" } }));
      const held = read();
      const update: unknown = Reflect.get(window, "heldUpdate");
      if (typeof update === "function") {
        update();
      }
      return { held, applied: read() };
    });
    expect(facts).toEqual({
      held: { choice: "system", pending: "dark" },
      applied: { choice: "dark", pending: null },
    });
    await page.close();
  });

  it("keeps the mark of a later choice when an earlier update runs", async () => {
    const page = await (browser ?? (await chromium.launch())).newPage({
      reducedMotion: "no-preference",
    });
    await page.setContent(
      `<!doctype html><html><head><script>
        window.heldUpdates = [];
        document.startViewTransition = (update) => {
          window.heldUpdates.push(update);
          return { ready: new Promise(() => {}), finished: new Promise(() => {}), updateCallbackDone: new Promise(() => {}) };
        };
      </script><script>${themeScript()}</script></head><body><button id="toggle">Theme</button></body></html>`,
    );
    await page.focus("#toggle");
    const facts = await page.evaluate(() => {
      const html = document.documentElement;
      const read = () => ({
        choice: html.getAttribute("data-theme-choice"),
        pending: html.getAttribute("data-theme-pending"),
      });
      const runNext = () => {
        const updates: unknown = Reflect.get(window, "heldUpdates");
        const update: unknown = Array.isArray(updates) ? updates.shift() : undefined;
        if (typeof update === "function") {
          update();
        }
      };
      window.dispatchEvent(new CustomEvent("phx:set-theme", { detail: { value: "light" } }));
      window.dispatchEvent(new CustomEvent("phx:set-theme", { detail: { value: "dark" } }));
      runNext();
      const between = read();
      runNext();
      return { between, applied: read() };
    });
    expect(facts).toEqual({
      between: { choice: "light", pending: "dark" },
      applied: { choice: "dark", pending: null },
    });
    await page.close();
  });

  it("applies the stored choice when the back/forward cache restores the page", async () => {
    const page = await (browser ?? (await chromium.launch())).newPage();
    // The page needs a real origin for `localStorage`.
    await page.route("https://isagentready.com/en", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><script>${themeScript()}</script></head><body></body></html>`,
      }),
    );
    await page.goto("https://isagentready.com/en");
    // Another page of the site changed the choice while this page was in the cache.
    const facts = await page.evaluate(() => {
      localStorage.setItem("phx:theme", "dark");
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      return {
        choice: document.documentElement.getAttribute("data-theme-choice"),
        theme: document.documentElement.getAttribute("data-theme"),
      };
    });
    expect(facts).toEqual({ choice: "dark", theme: "dark" });
    await page.close();
  });

  it("keeps the choice of the page at a restore when the browser blocks the storage", async () => {
    const page = await (browser ?? (await chromium.launch())).newPage({ reducedMotion: "reduce" });
    // A page without an origin has no `localStorage`, like a browser that blocks site data.
    await page.setContent(
      `<!doctype html><html><head><script>${themeScript()}</script></head><body></body></html>`,
    );
    const facts = await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("phx:set-theme", { detail: { value: "dark" } }));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      return document.documentElement.getAttribute("data-theme-choice");
    });
    expect(facts).toBe("dark");
    await page.close();
  });

  it("shows the stored choice and writes nothing when an old storage event arrives", async () => {
    const page = await (browser ?? (await chromium.launch())).newPage();
    await page.route("https://isagentready.com/en", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><script>${themeScript()}</script></head><body></body></html>`,
      }),
    );
    await page.goto("https://isagentready.com/en");
    // Another page chose light and then dark. The browser sends the queued events later.
    const facts = await page.evaluate(() => {
      localStorage.setItem("phx:theme", "dark");
      const queued = { key: "phx:theme", oldValue: null, newValue: "light" };
      window.dispatchEvent(new StorageEvent("storage", queued));
      return {
        choice: document.documentElement.getAttribute("data-theme-choice"),
        stored: localStorage.getItem("phx:theme"),
      };
    });
    expect(facts).toEqual({ choice: "dark", stored: "dark" });
    await page.close();
  });

  it("keeps the choice of the page at a restore when the storage is full", async () => {
    const page = await (browser ?? (await chromium.launch())).newPage({ reducedMotion: "reduce" });
    await page.route("https://isagentready.com/en", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><script>${themeScript()}</script></head><body></body></html>`,
      }),
    );
    await page.goto("https://isagentready.com/en");
    await page.evaluate(fullStorage);
    const choice = await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("phx:set-theme", { detail: { value: "dark" } }));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      return document.documentElement.getAttribute("data-theme-choice");
    });
    expect(choice).toBe("dark");
    await page.close();
  });

  it("shows the system choice when another page clears the storage", async () => {
    const page = await (browser ?? (await chromium.launch())).newPage({ reducedMotion: "reduce" });
    await page.route("https://isagentready.com/en", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><script>${themeScript()}</script></head><body></body></html>`,
      }),
    );
    await page.goto("https://isagentready.com/en");
    const choice = await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("phx:set-theme", { detail: { value: "dark" } }));
      // `localStorage.clear()` on another page sends a storage event without a key.
      localStorage.clear();
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
      return document.documentElement.getAttribute("data-theme-choice");
    });
    expect(choice).toBe("system");
    await page.close();
  });
});
