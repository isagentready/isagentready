/**
 * The footer holds version names such as "2027-01" and "AGPL-3.0". A browser can break a line after
 * the hyphen, so "2027-" and "01" end up on two lines. The bottom row also has dividers between
 * the items, and a divider must not stand alone at the start or the end of a line.
 * A Dutch label is longer than the English one, and a label must stay inside its column.
 */
import { overwriteGetLocale } from "@isagentready/i18n";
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
  /** Each label that is wider than its column. */
  readonly wideLabels: ReadonlyArray<string>;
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

/**
 * Runs in the page: the visible dividers without an item on the same line at both sides. A divider
 * is a hidden span between two items, or a line that an item draws before itself. A clipped line
 * is not visible.
 */
const countDanglingDividers = (): number => {
  const sameLine = (a: DOMRect, b: DOMRect | undefined): boolean =>
    b !== undefined && a.top < b.bottom - 2 && b.top < a.bottom - 2;
  const spans = [...document.querySelectorAll('footer span[aria-hidden="true"]')].filter(
    (divider) => {
      const rect = divider.getBoundingClientRect();
      const before = divider.previousElementSibling?.getBoundingClientRect();
      const after = divider.nextElementSibling?.getBoundingClientRect();
      return rect.width > 0 && !(sameLine(rect, before) && sameLine(rect, after));
    },
  );
  const lines = [...document.querySelectorAll("footer *")]
    .filter((item) => getComputedStyle(item, "::before").width === "1px")
    .filter((item) => {
      const rect = item.getBoundingClientRect();
      const x = rect.left + Number.parseFloat(getComputedStyle(item, "::before").left);
      const parent = item.parentElement ?? document.body;
      const clipped =
        getComputedStyle(parent).overflowX !== "visible" && x < parent.getBoundingClientRect().left;
      const before = item.previousElementSibling?.getBoundingClientRect();
      return !clipped && !(sameLine(rect, before) && (before?.right ?? Infinity) <= x);
    });
  return spans.length + lines.length;
};

/** Runs in the page: each label of a link group that ends past the edge of its column or the grid. */
const findWideLabels = (): ReadonlyArray<string> =>
  [...document.querySelectorAll("[data-footer-navigation] :is(h2, li a)")]
    .filter((label) => {
      const column = label.closest("[data-footer-navigation]") ?? label;
      const range = document.createRange();
      range.selectNodeContents(label);
      const grid = column.parentElement ?? column;
      const end = Math.min(
        column.getBoundingClientRect().right,
        grid.getBoundingClientRect().right,
      );
      return range.getBoundingClientRect().right > end + 0.5;
    })
    .map((label) => label.textContent ?? "");

/** Runs in the page: the number of items that draw a line before themselves. */
const countDrawnLines = (): number =>
  [...document.querySelectorAll("footer *")].filter(
    (item) => getComputedStyle(item, "::before").width === "1px",
  ).length;

describe("the footer", () => {
  let css = "";
  let browser: Browser | null = null;
  let drawnLines = 0;

  beforeAll(async () => {
    css = await buildCss(siteStylesheetEntry);
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  const measure = async (locale: string, width: number): Promise<Layout> => {
    overwriteGetLocale(() => (locale === "nl" ? "nl" : "en"));
    // The site footer adds a settings button to the legal links. Its Dutch label is the longest.
    const settings = locale === "nl" ? "Analyticsinstellingen" : "Analytics settings";
    const markup = renderToStaticMarkup(
      <Footer locale={locale} year={2026} legalExtra={<button type="button">{settings}</button>} />,
    );
    const page = await (browser ?? (await chromium.launch())).newPage({
      viewport: { width, height: 900 },
    });
    await page.setContent(
      `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body>${markup}</body></html>`,
    );
    const brokenTokens = await page.evaluate(findBrokenTokens);
    const danglingDividers = await page.evaluate(countDanglingDividers);
    const wideLabels = await page.evaluate(findWideLabels);
    drawnLines = await page.evaluate(countDrawnLines);
    const layout = { brokenTokens, danglingDividers, wideLabels };
    await page.close();
    return layout;
  };

  it("draws the dividers of the bottom row as lines before the items", async () => {
    await measure("en", 1440);
    expect(drawnLines).toBe(2);
  });

  it("renders the Dutch labels in the Dutch cases", async () => {
    await measure("nl", 390);
    expect(renderToStaticMarkup(<Footer locale="nl" year={2026} />)).toContain("CLI-documentatie");
  });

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
    ["en", 1024],
    ["nl", 1152],
    ["en", 1280],
    ["nl", 1280],
    ["nl", 1440],
  ])("shows no divider alone at a line edge in %s at %i px", async (locale, width) => {
    const { danglingDividers } = await measure(locale, width);
    expect(danglingDividers).toBe(0);
  });

  it.each([
    ["nl", 320],
    ["nl", 360],
    ["nl", 390],
    ["en", 1024],
    ["nl", 1024],
    ["nl", 1152],
    ["nl", 1280],
    ["nl", 1440],
  ])("keeps each label inside its column in %s at %i px", async (locale, width) => {
    const { wideLabels } = await measure(locale, width);
    expect(wideLabels).toEqual([]);
  });
});
