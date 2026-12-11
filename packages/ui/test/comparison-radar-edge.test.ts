/**
 * Checks in Chromium that each axis label of the comparison radar stays at least 8 px inside a
 * card with 16 px padding. happy-dom does no text layout, so only a browser measures the real label width.
 */
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { build } from "vite-plus";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { buildCss, siteStylesheetEntry } from "./build-css.ts";

const renderer = path.join(import.meta.dirname, "../src/charts/draw/comparison-radar-chart.ts");
const cache = path.join(import.meta.dirname, "../node_modules/.cache");
await mkdir(cache, { recursive: true });
const root = await mkdtemp(path.join(cache, "comparison-radar-edge-"));

let browser: Browser | null = null;
let css = "";
let script = "";

beforeAll(async () => {
  css = await buildCss(siteStylesheetEntry);
  await build({
    configFile: false,
    logLevel: "silent",
    build: {
      outDir: root,
      emptyOutDir: true,
      lib: { entry: renderer, formats: ["iife"], name: "radar", fileName: () => "radar.js" },
    },
  });
  script = await readFile(path.join(root, "radar.js"), "utf8");
}, 120_000);

afterAll(async () => {
  await browser?.close();
  await rm(root, { recursive: true, force: true });
});

const shortAxes = ["Access", "Content", "Speed", "Security"];
const longAxes = ["Access and discovery", "Readable content", "Agent interfaces", "Interaction"];

test.each([
  { name: "short names in a square container", width: 456, height: 456, axes: shortAxes },
  { name: "short names at the compare page height", width: 456, height: 420, axes: shortAxes },
  { name: "long names in a wide container", width: 460, height: 420, axes: longAxes },
  { name: "long names in a narrow container", width: 358, height: 420, axes: longAxes },
])(
  "each comparison radar label stays inside the card ($name)",
  async (fixture) => {
    const current = browser ?? (await chromium.launch());
    browser = current;
    const page = await current.newPage();
    await page.setContent(
      `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body>
      <div id="card" style="padding: 16px; overflow: hidden; width: ${fixture.width + 32}px">
        <div id="chart" class="relative flex justify-center w-full"></div>
      </div><script>${script}</script></body></html>`,
    );
    await page.evaluate(() => document.fonts.ready);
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
    expect(result?.count).toBe(fixture.axes.length);
    // A label keeps at least 8 px free between its edge and the edge of the card.
    expect(result?.left).toBeGreaterThanOrEqual(8);
    expect(result?.right).toBeGreaterThanOrEqual(8);
  },
  60_000,
);
