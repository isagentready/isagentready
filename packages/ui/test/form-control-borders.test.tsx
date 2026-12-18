/**
 * Checks the edge of an unchecked checkbox, an unchecked radio and an empty field in Chromium
 * with the built stylesheet of the site. Each edge needs a contrast of 3:1 or more against
 * its surface (WCAG 1.4.11). The fixture renders the e-mail field of `WorkspaceSignIn` and the
 * fields of `Input`. It reads the classes of the check list and the schedule choice from the
 * source of the monitoring setup pages, so a class change on those pages also changes the test.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { Input } from "../src/core/input.tsx";
import { WorkspaceSignIn } from "../src/monitoring/workspace-sign-in.tsx";
import { buildCss, siteStylesheetEntry } from "./build-css.ts";

const sitePage = ["starting-point.tsx", "schedule.tsx"]
  .map((file) =>
    readFileSync(
      path.join(import.meta.dirname, "../../../apps/web/src/pages/monitoring", file),
      "utf8",
    ),
  )
  .join("\n");

/** The class attribute of the one input of the setup pages with the given daisyUI class. */
const sitePageClass = (control: "checkbox" | "radio"): string => {
  const found = [...sitePage.matchAll(/className="([^"]*)"/g)]
    .map((match) => match[1] ?? "")
    .filter((value) => value.split(/\s+/).includes(control));
  expect(found, `${control} classes on the monitoring setup pages`).toHaveLength(1);
  return found[0] ?? "";
};

const controls = (prefix: string): string =>
  [
    `<input id="${prefix}checkbox" type="checkbox" class="${sitePageClass("checkbox")}" />`,
    `<input id="${prefix}radio" type="radio" name="${prefix}schedule" class="${sitePageClass("radio")}" />`,
    `<input id="${prefix}checkbox-neutral" type="checkbox" class="checkbox checkbox-neutral" />`,
    `<input id="${prefix}radio-neutral" type="radio" class="radio radio-neutral" />`,
    renderToStaticMarkup(<Input type="checkbox" id={`${prefix}checkbox-plain`} name="plain" />),
    renderToStaticMarkup(<Input type="text" id={`${prefix}field`} name="field" />),
    renderToStaticMarkup(
      <Input type="select" id={`${prefix}select`} name="select" options={[["One", "one"]]} />,
    ),
    renderToStaticMarkup(<Input type="textarea" id={`${prefix}textarea`} name="textarea" />),
    renderToStaticMarkup(<WorkspaceSignIn locale="en" />).replaceAll(
      'id="workspace-',
      `id="${prefix}workspace-`,
    ),
  ].join("\n");

const states = `
<span id="primary" class="text-primary">Primary</span>
<span id="error" class="text-error">Error</span>
<span id="text" class="text-base-content">Text</span>
<input id="checked" type="checkbox" checked class="checkbox checkbox-primary" />
<input id="unchecked-primary" type="checkbox" class="checkbox checkbox-primary" />
<input id="mixed" type="checkbox" aria-checked="mixed" class="checkbox checkbox-primary" />
<input id="invalid-checkbox" type="checkbox" aria-invalid="true" class="checkbox validator" />
<input id="invalid-radio" type="radio" aria-invalid="true" class="radio validator" />
<input id="invalid-neutral" type="checkbox" aria-invalid="true" class="checkbox checkbox-neutral validator" />
<input id="focused" type="email" class="input min-h-11 w-full min-w-0" />
<label id="wrapper" class="input"><input type="text" /><span id="nested-badge" class="badge">Tag</span></label>
<span id="badge" class="badge">Tag</span>
<div class="input"><input type="tel" /><select id="nested-select" class="select" aria-label="Country"><option>NL</option></select></div>
<select id="select-alone" class="select" aria-label="Country"><option>NL</option></select>`;

const markup = `
<main class="bg-base-100 p-4">${controls("")}</main>
<section class="bg-base-200 p-4">${controls("on-200-")}</section>
<aside class="bg-base-100 p-4">${states}</aside>`;

const selectors = [
  "checkbox",
  "radio",
  "checkbox-neutral",
  "radio-neutral",
  "checkbox-plain",
  "field",
  "select",
  "textarea",
  "workspace-email",
];

type Edge = { readonly width: number; readonly contrast: number };

/**
 * Reads the top border of an element and its contrast against the first ancestor with a
 * background.
 * A canvas paints the background and then the border color, so a translucent border color
 * mixes with the surface as it does on the page.
 */
const edgeOf = (page: Page, selector: string): Promise<Edge> =>
  page.locator(selector).evaluate((element) => {
    const style = getComputedStyle(element);
    let parent = element.parentElement;
    while (parent !== null && getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)") {
      parent = parent.parentElement;
    }
    const surface = parent === null ? "" : getComputedStyle(parent);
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
    // The site uses no neutral variant, so Tailwind writes it only for an extra source.
    const entry = path.join(mkdtempSync(path.join(tmpdir(), "form-control-borders-")), "entry.css");
    writeFileSync(
      entry,
      `@import "${siteStylesheetEntry}";\n@source inline("checkbox-neutral radio-neutral");\n`,
    );
    css = await buildCss(entry);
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

    it(`keeps the color, validator, checked and focus states of daisyUI (${theme})`, async () => {
      const page = await open(theme);
      const style = (
        selector: string,
        property: "color" | "borderTopColor" | "borderTopWidth",
      ): Promise<string> =>
        page
          .locator(selector)
          .evaluate((element, name) => getComputedStyle(element)[name], property);
      await page.focus("#focused");
      await page.evaluate(() =>
        Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
      );
      const primary = await style("#primary", "color");
      const error = await style("#error", "color");
      expect(await style("#checked", "borderTopColor")).toBe(primary);
      expect(await style("#unchecked-primary", "borderTopColor")).toBe(primary);
      expect(await style("#mixed", "borderTopColor")).toBe(primary);
      expect(await style("#invalid-checkbox", "borderTopColor")).toBe(error);
      expect(await style("#invalid-radio", "borderTopColor")).toBe(error);
      expect(await style("#invalid-neutral", "borderTopColor")).toBe(error);
      expect(await style("#focused", "borderTopColor")).toBe(await style("#text", "color"));
      expect(await style("#nested-badge", "borderTopWidth")).toBe(
        await style("#badge", "borderTopWidth"),
      );
      expect(await style("#nested-select", "borderTopWidth")).toBe("1px");
      expect(await style("#select-alone", "borderTopWidth")).toBe("1px");
      await page.context().close();
    });
  }
});
