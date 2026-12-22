/**
 * The stage cards of the home page have a large heading in a narrow card. The Dutch heading
 * "Handelen" is the longest word. A heading must not break inside a word at any width.
 */
import { overwriteGetLocale } from "@isagentready/i18n";
import { chromium, type Browser } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { buildCss, siteStylesheetEntry } from "../../../packages/ui/test/build-css.ts";
import { StagesSection } from "../src/pages/home/stages.tsx";

/** Runs in the page: each word of a stage heading that covers more than one line. */
const findBrokenWords = (): ReadonlyArray<string> =>
  [...document.querySelectorAll("[data-stage] h3")].flatMap((heading) => {
    const text = heading.firstChild;
    if (text === null || text.nodeType !== Node.TEXT_NODE) {
      return [];
    }
    return [...(text.textContent ?? "").matchAll(/\S+/gu)]
      .filter((word) => {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1;
      })
      .map((word) => word[0]);
  });

describe("the stage headings of the home page", () => {
  let css = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    css = await buildCss(siteStylesheetEntry);
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  it.each([
    ["en", 768],
    ["nl", 390],
    ["nl", 768],
    ["nl", 880],
    ["nl", 1024],
    ["nl", 1190],
    ["nl", 1280],
    ["nl", 1440],
  ])("keeps each word whole in %s at %i px", async (locale, width) => {
    overwriteGetLocale(() => (locale === "nl" ? "nl" : "en"));
    const markup = renderToStaticMarkup(<StagesSection />);
    const page = await (browser ?? (await chromium.launch())).newPage({
      viewport: { width, height: 900 },
    });
    await page.setContent(
      `<!doctype html><html lang="${locale}" data-theme="light"><head><style>${css}</style></head><body>${markup}</body></html>`,
    );
    const headings = await page.locator("[data-stage] h3").allTextContents();
    const broken = await page.evaluate(findBrokenWords);
    await page.close();
    expect(headings.length).toBe(3);
    expect(broken).toEqual([]);
  });
});
