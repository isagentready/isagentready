/**
 * Checks in Chromium that each axis label of the comparison radar stays at least 8 px inside a
 * card with 16 px padding. happy-dom does no text layout, so only a browser with the site fonts
 * measures the real label width.
 */
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Browser } from "playwright";
import { build } from "vite-plus";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { siteStylesheetEntry } from "./build-css.ts";

const renderer = path.join(import.meta.dirname, "../src/charts/draw/comparison-radar-chart.ts");
const cache = path.join(import.meta.dirname, "../node_modules/.cache");
await mkdir(cache, { recursive: true });
const root = await mkdtemp(path.join(cache, "comparison-radar-edge-"));

/** The made-up origin of the test page. The test serves each file of the build from `root`. */
const origin = "http://radar.test";

let browser: Browser | null = null;
let stylesheet = "";

beforeAll(async () => {
  // The site stylesheet and its fonts go to `root/assets`. The page loads the fonts from there,
  // so the labels have the real font widths.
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
      lib: { entry: renderer, formats: ["iife"], name: "radar", fileName: () => "radar.js" },
    },
  });
  const assets = await readdir(path.join(root, "assets"));
  stylesheet = assets.find((file) => file.endsWith(".css")) ?? "";
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await rm(root, { recursive: true, force: true });
});

const shortAxes = ["Access", "Content", "Speed", "Security"];
const longAxes = ["Access and discovery", "Readable content", "Agent interfaces", "Interaction"];
/** The Dutch names of the four categories. */
const dutchAxes = ["Toegang en vindbaarheid", "Leesbare inhoud", "Agent-interfaces", "Interactie"];

type Fixture = {
  readonly width: number;
  readonly height: number;
  readonly axes: ReadonlyArray<string>;
};

type Measure = {
  readonly count: number;
  readonly left: number;
  readonly right: number;
  readonly radius: number;
};

/** Draws the chart in a card with 16 px padding and measures the labels and the radius. */
const measure = async (fixture: Fixture): Promise<Measure | null> => {
  const current = browser ?? (await chromium.launch());
  browser = current;
  const page = await current.newPage();
  const html = `<!doctype html><html data-theme="light"><head><meta charset="utf-8">
      <link rel="stylesheet" href="/assets/${stylesheet}"></head><body>
      <div id="card" style="padding: 16px; overflow: hidden; width: ${fixture.width + 32}px">
        <div id="chart" class="relative flex justify-center w-full"></div>
      </div><script src="/radar.js"></script></body></html>`;
  await page.route(`${origin}/**`, async (route) => {
    const file = new URL(route.request().url()).pathname;
    await (file === "/"
      ? route.fulfill({ contentType: "text/html; charset=utf-8", body: html })
      : route.fulfill({ path: path.join(root, file) }));
  });
  await page.goto(`${origin}/`);
  // The chart draws once at mount and not again when a font arrives, so each font loads first.
  const fonts = await page.evaluate(async () => {
    const faces = [...document.fonts].filter((face) => !face.family.includes("Fallback"));
    await Promise.allSettled(faces.map((face) => face.load()));
    return faces.map((face) => `${face.family} ${face.status}`);
  });
  expect(fonts.length).toBeGreaterThan(0);
  expect(fonts.filter((font) => !font.endsWith("loaded"))).toEqual([]);
  const result = await page.evaluate(
    (config) => {
      const chart = document.querySelector<HTMLElement>("#chart");
      const card = document.querySelector("#card")?.getBoundingClientRect();
      if (chart === null || card === undefined) {
        return null;
      }
      Reflect.get(window, "radar").mountComparisonRadarChart(chart, config);
      const labels = [...chart.querySelectorAll('g[pointer-events="none"]')].map((group) =>
        group.getBoundingClientRect(),
      );
      return {
        count: labels.length,
        left: Math.min(...labels.map((label) => label.left)) - card.left,
        right: card.right - Math.max(...labels.map((label) => label.right)),
        // The first axis line goes from the center to the outer ring.
        radius: Math.hypot(
          Number(chart.querySelector("line")?.getAttribute("x2")),
          Number(chart.querySelector("line")?.getAttribute("y2")),
        ),
      };
    },
    {
      data1: fixture.axes.map((axis) => ({ axis, value: 100, weight: 25 })),
      data2: fixture.axes.map((axis) => ({ axis, value: 80, weight: 25 })),
      domain1: "example.com",
      domain2: "example.org",
      height: fixture.height,
      showLabels: true,
      showValues: true,
      showWeights: true,
      showGrid: true,
      levels: 5,
      animate: false,
    },
  );
  await page.close();
  return result;
};

test.each([
  { name: "short names in a square container", width: 456, height: 456, axes: shortAxes },
  { name: "short names at the compare page height", width: 456, height: 420, axes: shortAxes },
  { name: "long names in a wide container", width: 460, height: 420, axes: longAxes },
  { name: "long names in a narrow container", width: 358, height: 420, axes: longAxes },
  // The card of the compare page at a viewport of 390 px and of 1440 px.
  { name: "long names on a phone", width: 326, height: 420, axes: longAxes },
  { name: "Dutch names on a phone", width: 326, height: 420, axes: dutchAxes },
  { name: "Dutch names on a desktop", width: 800, height: 420, axes: dutchAxes },
])(
  "each comparison radar label stays inside the card ($name)",
  async (fixture) => {
    const result = await measure(fixture);
    expect(result?.count).toBe(fixture.axes.length);
    // A label keeps at least 8 px free between its edge and the edge of the card.
    expect(result?.left).toBeGreaterThanOrEqual(8);
    expect(result?.right).toBeGreaterThanOrEqual(8);
  },
  60_000,
);

test("the comparison radar never draws a larger radius than its frame", async () => {
  // A narrow frame of 218 px has a label margin of 90 px and a radius of 19 px.
  const result = await measure({ width: 218, height: 420, axes: shortAxes });
  expect(result?.count).toBe(shortAxes.length);
  expect(result?.radius).toBeLessThanOrEqual(19);
}, 60_000);
