/**
 * Checks the edge of an unchecked checkbox, an unchecked radio and an empty field in Chromium
 * with the built stylesheet of the site. Each edge needs a contrast of 3:1 or more against
 * its surface (WCAG 1.4.11). The markup copies the classes of the check list and the schedule
 * choice (`apps/web/src/pages/monitoring/site.tsx`), of the e-mail field
 * (`packages/ui/src/monitoring/workspace-sign-in.tsx`) and of the fields in
 * `packages/ui/src/core/input.tsx`.
 */
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { buildCss, siteStylesheetEntry } from "./build-css.ts";

const controls = `
<input id="checkbox" type="checkbox" class="checkbox checkbox-primary mt-0.5" />
<input id="checkbox-plain" type="checkbox" class="checkbox checkbox-sm" />
<input id="radio" type="radio" name="schedule" class="radio radio-primary mt-0.5 shrink-0" />
<input id="input" type="email" class="input min-h-11 w-full min-w-0" />
<input id="field" type="text" class="w-full input" />
<select id="select" class="w-full select"><option>One</option></select>
<textarea id="textarea" class="w-full textarea"></textarea>`;

const states = `
<span id="primary" class="text-primary">Primary</span>
<span id="text" class="text-base-content">Text</span>
<input id="checked" type="checkbox" checked class="checkbox checkbox-primary" />
<input id="focused" type="email" class="input min-h-11 w-full min-w-0" />`;

const markup = `
<main id="surface-base-100" class="bg-base-100 p-4">${controls}</main>
<section class="bg-base-200 p-4">${controls.replaceAll('id="', 'id="on-200-')}</section>
<aside class="bg-base-100 p-4">${states}</aside>`;

const selectors = ["checkbox", "checkbox-plain", "radio", "input", "field", "select", "textarea"];

type Edge = { readonly width: number; readonly contrast: number };

/**
 * Reads the top border of an element and its contrast against the background of its parent.
 * A canvas paints the background and then the border color, so a translucent border color
 * mixes with the surface as it does on the page.
 */
const edgeOf = (page: Page, selector: string): Promise<Edge> =>
  page.locator(selector).evaluate((element) => {
    const style = getComputedStyle(element);
    const surface = element.parentElement === null ? "" : getComputedStyle(element.parentElement);
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null || surface === "") {
      return { width: 0, contrast: 0 };
    }
    const pixel = (color: string): readonly number[] => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
    };
    const back = pixel(surface.backgroundColor);
    const edge = pixel(style.borderTopColor);
    const luminance = (rgb: readonly number[]): number => {
      const [r = 0, g = 0, b = 0] = rgb.map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const lighter = Math.max(luminance(back), luminance(edge));
    const darker = Math.min(luminance(back), luminance(edge));
    return {
      width: Number.parseFloat(style.borderTopWidth),
      contrast: (lighter + 0.05) / (darker + 0.05),
    };
  });

describe("the edge of an empty form control", () => {
  let css = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    css = await buildCss(siteStylesheetEntry);
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  const open = async (theme: "light" | "dark"): Promise<Page> => {
    const current = browser ?? (await chromium.launch());
    browser = current;
    const context = await current.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.setContent(
      `<!doctype html><html data-theme="${theme}"><head><style>${css}</style></head><body>${markup}</body></html>`,
    );
    await page.evaluate(() =>
      Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
    );
    return page;
  };

  for (const theme of ["light", "dark"] as const) {
    for (const prefix of ["", "on-200-"]) {
      const surface = prefix === "" ? "base-100" : "base-200";
      it(`draws a visible edge with 3:1 contrast on ${surface} (${theme})`, async () => {
        const page = await open(theme);
        for (const id of selectors) {
          const edge = await edgeOf(page, `#${prefix}${id}`);
          expect({ id, width: edge.width }).toEqual({ id, width: 1 });
          expect(edge.contrast, `${id} on ${surface}`).toBeGreaterThanOrEqual(3);
        }
        await page.context().close();
      });
    }

    it(`keeps the checked and focus states of daisyUI (${theme})`, async () => {
      const page = await open(theme);
      const style = (selector: string, property: "color" | "borderTopColor"): Promise<string> =>
        page
          .locator(selector)
          .evaluate((element, name) => getComputedStyle(element)[name], property);
      await page.focus("#focused");
      await page.evaluate(() =>
        Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
      );
      expect(await style("#checked", "borderTopColor")).toBe(await style("#primary", "color"));
      expect(await style("#focused", "borderTopColor")).toBe(await style("#text", "color"));
      await page.context().close();
    });
  }
});
