/**
 * Checks in Chromium that the value label of a segmented bar has 4.5:1 contrast on the pixel
 * below it (WCAG 1.4.3), at rest and on hover. A translucent segment shows the card, the track
 * and its glow through it, so only the painted pixel tells the real color below the label.
 */
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite-plus";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { siteStylesheetEntry } from "./build-css.ts";

const renderer = path.join(import.meta.dirname, "../src/charts/draw/segmented-bar.ts");
const cache = path.join(import.meta.dirname, "../node_modules/.cache");
await mkdir(cache, { recursive: true });
const root = await mkdtemp(path.join(cache, "segmented-bar-label-"));

/** The made-up origin of the test page. The test serves each file of the build from `root`. */
const origin = "http://segments.test";

let browser: Browser | null = null;
let stylesheet = "";

beforeAll(async () => {
  await build({
    configFile: false,
    logLevel: "silent",
    plugins: [tailwindcss()],
    build: { outDir: root, emptyOutDir: true, rollupOptions: { input: siteStylesheetEntry } },
  });
  await build({
    configFile: false,
    logLevel: "silent",
    build: {
      outDir: root,
      emptyOutDir: false,
      lib: { entry: renderer, formats: ["iife"], name: "segments", fileName: () => "segments.js" },
    },
  });
  const assets = await readdir(path.join(root, "assets"));
  stylesheet = assets.find((file) => file.endsWith(".css")) ?? "";
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await rm(root, { recursive: true, force: true });
});

/** Opens a page with a card of each theme, `bg-base-100` and `bg-base-200`. */
const openPage = async (): Promise<Page> => {
  const current = browser ?? (await chromium.launch());
  browser = current;
  const page = await current.newPage({ viewport: { width: 600, height: 600 } });
  const card = (theme: string, surface: string): string =>
    `<div data-theme="${theme}" class="${surface}" style="padding: 16px">
       <div class="chart" style="width: 400px"></div></div>`;
  const html = `<!doctype html><html data-theme="light"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/assets/${stylesheet}"></head><body style="margin: 0">
      ${card("light", "bg-base-100")}${card("light", "bg-base-200")}
      ${card("dark", "bg-base-100")}${card("dark", "bg-base-200")}
      <script src="/segments.js"></script></body></html>`;
  await page.route(`${origin}/**`, async (route) => {
    const file = new URL(route.request().url()).pathname;
    await (file === "/"
      ? route.fulfill({ contentType: "text/html; charset=utf-8", body: html })
      : route.fulfill({ path: path.join(root, file) }));
  });
  await page.goto(`${origin}/`);
  return page;
};

/** The contrast of a label color on a pixel color, both as `[r, g, b]` bytes. */
const contrast = (first: ReadonlyArray<number>, second: ReadonlyArray<number>): number => {
  const luminance = (rgb: ReadonlyArray<number>): number => {
    const [r = 0, g = 0, b = 0] = rgb.map((value) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const lighter = Math.max(luminance(first), luminance(second));
  const darker = Math.min(luminance(first), luminance(second));
  return (lighter + 0.05) / (darker + 0.05);
};

type Sample = { readonly label: ReadonlyArray<number>; readonly pixel: ReadonlyArray<number> };

/** The painted pixel below the label of the one segment, with the label hidden. */
const pixelBelowLabel = async (page: Page, chart: number): Promise<ReadonlyArray<number>> => {
  const box = await page.evaluate((index) => {
    const element = document.querySelectorAll(".chart")[index];
    const label = element?.querySelector<SVGTextElement>(".seg-value");
    if (label === null || label === undefined) {
      return null;
    }
    label.style.visibility = "hidden";
    const rect = label.getBoundingClientRect();
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
  }, chart);
  expect(box).not.toBeNull();
  const png = await page.screenshot({
    clip: { x: box?.x ?? 0, y: box?.y ?? 0, width: 1, height: 1 },
  });
  const pixel = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    context?.drawImage(image, 0, 0);
    return Array.from(context?.getImageData(0, 0, 1, 1).data.slice(0, 3) ?? []);
  }, png.toString("base64"));
  await page.evaluate((index) => {
    const label = document
      .querySelectorAll(".chart")
      [index]?.querySelector<SVGTextElement>(".seg-value");
    label?.style.removeProperty("visibility");
  }, chart);
  return pixel;
};

/** The fill of the value label of the chart as `[r, g, b]` bytes. */
const labelColor = (page: Page, chart: number): Promise<ReadonlyArray<number>> =>
  page.evaluate((index) => {
    const text = document.querySelectorAll(".chart")[index]?.querySelector(".seg-value");
    const canvas = document.createElement("canvas").getContext("2d");
    if (text === null || text === undefined || canvas === null) {
      return [];
    }
    canvas.fillStyle = text.getAttribute("fill") ?? "";
    canvas.fillRect(0, 0, 1, 1);
    return Array.from(canvas.getImageData(0, 0, 1, 1).data.slice(0, 3));
  }, chart);

/** Draws one segment of the color in the chart and samples it at rest and on hover. */
const sample = async (
  page: Page,
  chart: number,
  color: string,
): Promise<readonly [rest: Sample, hover: Sample]> => {
  await page.evaluate(
    ([index, fill]) => {
      const element = document.querySelectorAll<HTMLElement>(".chart")[index];
      Reflect.get(window, "segments").renderSegmentedBar(
        element,
        {
          segments: [{ label: "segment", value: 1, color: fill }],
          height: 32,
          showLabels: false,
          showValues: true,
          showPercent: false,
          animate: false,
          barRadius: 8,
          gap: 0,
        },
        false,
      );
    },
    [chart, color] as const,
  );
  const rest = { label: await labelColor(page, chart), pixel: await pixelBelowLabel(page, chart) };
  const segment = page.locator(".chart").nth(chart).locator(".segment");
  await segment.dispatchEvent("mouseenter", { clientX: 0, clientY: 0 });
  const hover = { label: await labelColor(page, chart), pixel: await pixelBelowLabel(page, chart) };
  await segment.dispatchEvent("mouseleave", { clientX: 0, clientY: 0 });
  expect(await labelColor(page, chart), `${color} label after hover`).toEqual(rest.label);
  return [rest, hover];
};

const charts = ["light base-100", "light base-200", "dark base-100", "dark base-200"];

/** Fills that a caller can pass: translucent, opaque in another format, and a named color. */
const fills = [
  "rgb(0 0 0 / 43%)",
  "rgb(0 0 0 / 5%)",
  "rgb(255 255 255 / 50%)",
  "rgb(255 255 255 / 15%)",
  "rgba(45, 212, 168, 0.4)",
  "oklch(0.9 0.05 90)",
  "oklch(0.3 0.05 270 / 60%)",
  "teal",
  "violet",
];

describe("the value label of a segmented bar", () => {
  it("has 4.5:1 contrast on the painted pixel below it, at rest and on hover", async () => {
    const page = await openPage();
    const low: Array<string> = [];
    for (const [chart, name] of charts.entries()) {
      for (const fill of fills) {
        const [rest, hover] = await sample(page, chart, fill);
        for (const [state, { label, pixel }] of [
          ["rest", rest],
          ["hover", hover],
        ] as const) {
          const ratio = contrast(label, pixel);
          if (ratio < 4.5) {
            low.push(`${fill} on ${name} (${state}): ${ratio.toFixed(2)}:1`);
          }
        }
      }
    }
    await page.close();
    expect(low).toEqual([]);
  }, 120_000);
});
