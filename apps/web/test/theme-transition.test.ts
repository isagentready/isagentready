/**
 * The theme toggle animates the change with a view transition. The browser aborts a transition
 * when the page navigates or hides during it, and then rejects its `ready` promise. The theme
 * script handles that rejection, so the page reports no unhandled promise rejection.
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
});
