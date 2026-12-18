/**
 * Checks the computed outline of the daisyUI card in Chromium with the built stylesheet of the
 * site. The design system stylesheet alone has no card rules: daisyUI writes only the components
 * that the scanned sources use. The markup copies the classes of the consent banner
 * (`apps/web/src/shell/analytics.tsx`).
 */
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { buildCss, siteStylesheetEntry } from "./build-css.ts";

const markup = `
<section id="banner" class="fixed bottom-4 inset-x-4 z-50 mx-auto max-w-xl card bg-base-100 border border-base-300 shadow-xl">
  <div class="card-body gap-3"><button type="button" class="btn btn-sm">Allow</button></div>
</section>`;

describe("the outline of the card", () => {
  let css = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    css = await buildCss(siteStylesheetEntry);
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  it.each(["light", "dark"])(
    "draws no outline on a card without focus in forced colors mode (%s)",
    async (theme) => {
      const current = browser ?? (await chromium.launch());
      browser = current;
      const context = await current.newContext({ forcedColors: "active" });
      const page = await context.newPage();
      await page.setContent(
        `<!doctype html><html data-theme="${theme}"><head><style>${css}</style></head><body>${markup}</body></html>`,
      );
      const outline = await page.locator("#banner").evaluate((element) => {
        const { outlineStyle, outlineWidth } = getComputedStyle(element);
        return outlineStyle === "none" || outlineWidth === "0px";
      });
      expect(outline).toBe(true);
      await context.close();
    },
  );
});
