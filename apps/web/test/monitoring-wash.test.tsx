/**
 * The color band of a monitoring dashboard sits behind the floating navigation. Below it the page
 * content starts. The band must end where the content starts, so it does not cut through the title.
 */
import { chromium, type Browser } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { buildCss, siteStylesheetEntry } from "../../../packages/ui/test/build-css.ts";
import { PageWash } from "../src/pages/monitoring/parts.tsx";

type Band = { readonly band: number; readonly contentTop: number };

describe("the color band of a monitoring dashboard", () => {
  let css = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    css = await buildCss(siteStylesheetEntry);
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  const measure = async (width: number): Promise<Band> => {
    const markup = renderToStaticMarkup(
      <PageWash tone="bar">
        <h1 id="title">example.org</h1>
      </PageWash>,
    );
    const page = await (browser ?? (await chromium.launch())).newPage({
      viewport: { width, height: 900 },
    });
    await page.setContent(
      `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body><div style="height: 200px"></div>${markup}</body></html>`,
    );
    const band = await page.evaluate((): Band => {
      const title = document.getElementById("title");
      const wash = title?.parentElement;
      const size = wash === null || wash === undefined ? "" : getComputedStyle(wash).backgroundSize;
      const washTop = wash?.getBoundingClientRect().top ?? 0;
      return {
        band: Number.parseFloat(size.split(" ")[1] ?? ""),
        contentTop: (title?.getBoundingClientRect().top ?? 0) - washTop,
      };
    });
    await page.close();
    return band;
  };

  it.each([640, 768, 900])("ends where the content starts at %i px", async (width) => {
    const { band, contentTop } = await measure(width);
    expect(band).toBeCloseTo(contentTop, 0);
  });

  it.each([1024, 1440])("ends 20 px below the start of the content at %i px", async (width) => {
    const { band, contentTop } = await measure(width);
    expect(band).toBeCloseTo(contentTop + 20, 0);
  });
});
