/**
 * The footer holds version names such as "2027-01" and "AGPL-3.0". A browser can break a line after
 * the hyphen, so "2027-" and "01" end up on two lines. The bottom row also has dividers between
 * the items, and a divider must not stand alone at the start or the end of a line.
 */
import { chromium, type Browser } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { Footer } from "../src/layout/footer.tsx";
import { buildCss, siteStylesheetEntry } from "./build-css.ts";

type Layout = {
  /** Each hyphenated token that the browser shows on more than one line. */
  readonly brokenTokens: ReadonlyArray<string>;
  /** The number of visible dividers without an item on the same line at both sides. */
  readonly danglingDividers: number;
};

/** Runs in the page: each hyphenated token of the footer text that covers more than one line. */
const findBrokenTokens = (): ReadonlyArray<string> => {
  const broken: Array<string> = [];
  const footer = document.querySelector("footer") ?? document.body;
  const walker = document.createTreeWalker(footer, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    for (const match of (node.textContent ?? "").matchAll(/[\p{L}\p{N}.]+(?:-[\p{L}\p{N}.]+)+/gu)) {
      const range = document.createRange();
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
      broken.push(...(lines.size > 1 ? [match[0]] : []));
    }
  }
  return broken;
};

/** Runs in the page: the visible dividers without an item on the same line at both sides. */
const countDanglingDividers = (): number => {
  const sameLine = (a: DOMRect, b: DOMRect | undefined): boolean =>
    b !== undefined && a.top < b.bottom - 2 && b.top < a.bottom - 2;
  const dividers = [...document.querySelectorAll('footer span[aria-hidden="true"]')];
  return dividers.filter((divider) => {
    const rect = divider.getBoundingClientRect();
    const visible = rect.width > 0;
    const before = divider.previousElementSibling?.getBoundingClientRect();
    const after = divider.nextElementSibling?.getBoundingClientRect();
    return visible && !(sameLine(rect, before) && sameLine(rect, after));
  }).length;
};

describe("the footer", () => {
  let css = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    css = await buildCss(siteStylesheetEntry);
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  const measure = async (locale: string, width: number): Promise<Layout> => {
    const markup = renderToStaticMarkup(<Footer locale={locale} year={2026} />);
    const page = await (browser ?? (await chromium.launch())).newPage({
      viewport: { width, height: 900 },
    });
    await page.setContent(
      `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body>${markup}</body></html>`,
    );
    const brokenTokens = await page.evaluate(findBrokenTokens);
    const danglingDividers = await page.evaluate(countDanglingDividers);
    const layout = { brokenTokens, danglingDividers };
    await page.close();
    return layout;
  };

  it.each([
    ["en", 390],
    ["nl", 390],
    ["en", 768],
    ["nl", 768],
    ["en", 1024],
    ["nl", 1024],
    ["nl", 1440],
  ])("keeps each hyphenated name on one line in %s at %i px", async (locale, width) => {
    const { brokenTokens } = await measure(locale, width);
    expect(brokenTokens).toEqual([]);
  });

  it.each([
    ["en", 390],
    ["nl", 390],
    ["nl", 640],
    ["nl", 1024],
  ])("shows no divider alone at a line edge in %s at %i px", async (locale, width) => {
    const { danglingDividers } = await measure(locale, width);
    expect(danglingDividers).toBe(0);
  });
});
