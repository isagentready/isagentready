/**
 * The description of an empty state can hold a domain that a person typed. A domain label has up
 * to 63 characters and no break opportunity, so the text must wrap anywhere to fit a phone.
 */
import { chromium, type Browser } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { EmptyState } from "../src/features/empty-state.tsx";
import { buildCss, siteStylesheetEntry } from "./build-css.ts";

const domain = `${"b".repeat(63)}.example`;

describe("the empty state", () => {
  let css = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    css = await buildCss(siteStylesheetEntry);
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  it("keeps a description with a long domain inside a phone viewport", async () => {
    const markup = renderToStaticMarkup(
      <EmptyState title="Scan not found" description={`No scan results found for ${domain}.`} />,
    );
    const page = await (browser ?? (await chromium.launch())).newPage({
      viewport: { width: 375, height: 812 },
    });
    await page.setContent(
      `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body><main class="px-4">${markup}</main></body></html>`,
    );
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await page.close();
  });
});
