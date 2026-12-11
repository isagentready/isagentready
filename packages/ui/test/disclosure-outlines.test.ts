/**
 * Checks the computed outlines of the daisyUI collapse and card in Chromium with the built
 * stylesheet of the site. The design system stylesheet alone has no collapse rules: daisyUI
 * writes only the components that the scanned sources use. The markup copies the classes of the optional findings on the audit page
 * (`apps/web/src/pages/site-audit.tsx`) and of the consent banner
 * (`apps/web/src/shell/analytics.tsx`).
 */
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { buildCss, siteStylesheetEntry } from "./build-css.ts";

const summaryFocus =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring";
const evidenceSummary =
  "inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const markup = `
<button id="start" type="button">Start</button>
<details id="optional" open class="collapse collapse-arrow rounded-[1.25rem] border border-base-300/60 bg-base-200">
  <summary id="optional-summary" class="collapse-title font-semibold ${summaryFocus}">Optional opportunities</summary>
  <div class="collapse-content space-y-4">
    <details class="group mt-4">
      <summary id="evidence-summary" class="${evidenceSummary}">Evidence</summary>
      <p>One URL</p>
    </details>
  </div>
</details>
<details id="closed" class="collapse collapse-arrow rounded-[1.25rem] border border-base-300/60 bg-base-200">
  <summary class="collapse-title font-semibold ${summaryFocus}">Closed</summary>
  <div class="collapse-content"><p>Hidden</p></div>
</details>
<section id="banner" class="fixed bottom-4 inset-x-4 z-50 mx-auto max-w-xl card bg-base-100 border border-base-300 shadow-xl">
  <div class="card-body gap-3"><button type="button" class="btn btn-sm">Allow</button></div>
</section>`;

type Outline = { readonly style: string; readonly width: string };

const outlineOf = (page: Page, selector: string): Promise<Outline> =>
  page.locator(selector).evaluate((element) => {
    const style = getComputedStyle(element);
    return { style: style.outlineStyle, width: style.outlineWidth };
  });

/**
 * Presses Tab and waits for the transitions that the focus starts. The reduced motion rule
 * of the site shortens each transition, but the first frame still shows the start value.
 */
const tab = async (page: Page): Promise<void> => {
  await page.keyboard.press("Tab");
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
  );
};

/** True when the outline paints nothing. */
const isHidden = (outline: Outline): boolean => outline.style === "none" || outline.width === "0px";

/** The rotation of the arrow of a collapse, in degrees from 0 to 360. */
const arrowRotation = (page: Page, selector: string): Promise<number> =>
  page.locator(selector).evaluate((element) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(element, "::after").transform);
    return ((((Math.atan2(matrix.b, matrix.a) * 180) / Math.PI) % 360) + 360) % 360;
  });

describe("the outlines of the collapse and the card", () => {
  let css = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    css = await buildCss(siteStylesheetEntry);
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  const open = async (options: {
    readonly theme: "light" | "dark";
    readonly forcedColors?: "active" | "none";
  }): Promise<Page> => {
    const current = browser ?? (await chromium.launch());
    browser = current;
    const context = await current.newContext({
      reducedMotion: "reduce",
      forcedColors: options.forcedColors ?? "none",
    });
    const page = await context.newPage();
    await page.setContent(
      `<!doctype html><html data-theme="${options.theme}"><head><style>${css}</style></head><body>${markup}</body></html>`,
    );
    await page.focus("#start");
    return page;
  };

  for (const theme of ["light", "dark"] as const) {
    it(`shows only the summary ring when the collapse summary has the keyboard focus (${theme})`, async () => {
      const page = await open({ theme });
      await tab(page);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("optional-summary");
      expect(await outlineOf(page, "#optional-summary")).toEqual({ style: "solid", width: "2px" });
      expect(isHidden(await outlineOf(page, "#optional"))).toBe(true);
      await page.context().close();
    });

    it(`shows only the summary ring when a nested summary has the keyboard focus (${theme})`, async () => {
      const page = await open({ theme });
      await tab(page);
      await tab(page);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("evidence-summary");
      expect(await outlineOf(page, "#evidence-summary")).toEqual({ style: "solid", width: "2px" });
      expect(isHidden(await outlineOf(page, "#optional"))).toBe(true);
      await page.context().close();
    });

    it(`points the arrow of an open collapse up with reduced motion (${theme})`, async () => {
      const page = await open({ theme });
      const openArrow = await arrowRotation(page, "#optional-summary");
      const closedArrow = await arrowRotation(page, "#closed > summary");
      expect(Math.round(openArrow)).toBe(225);
      expect(Math.round(closedArrow)).toBe(45);
      await page.context().close();
    });

    it(`rounds the summary like the collapse (${theme})`, async () => {
      const page = await open({ theme });
      const radius = (selector: string): Promise<string> =>
        page.locator(selector).evaluate((element) => getComputedStyle(element).borderTopLeftRadius);
      expect(await radius("#optional-summary")).toBe(await radius("#optional"));
      await page.context().close();
    });

    it(`draws no outline on a card without focus in forced colors mode (${theme})`, async () => {
      const page = await open({ theme, forcedColors: "active" });
      expect(isHidden(await outlineOf(page, "#banner"))).toBe(true);
      await page.context().close();
    });
  }
});
