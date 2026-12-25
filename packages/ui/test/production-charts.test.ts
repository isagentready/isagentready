// @vitest-environment happy-dom
/**
 * The production build tree-shakes `d3`, which declares no side effects. A lazy renderer chunk
 * then can lose the `d3-transition` side effect that adds `selection.transition()`. The unit tests
 * of the source do not see this, so this test builds the renderers for production first.
 */
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { build } from "vite-plus";
import { afterAll, afterEach, beforeAll, expect, test } from "vite-plus/test";

const entry = path.join(import.meta.dirname, "fixtures/bundle/animated-charts.ts");
const cache = path.join(import.meta.dirname, "../node_modules/.cache");
await mkdir(cache, { recursive: true });
const root = await mkdtemp(path.join(cache, "animated-charts-"));
const builtDir = path.join(root, "built");

beforeAll(async () => {
  await build({
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      outDir: builtDir,
      emptyOutDir: true,
      minify: true,
      rollupOptions: {
        input: entry,
        output: { entryFileNames: "entry.js", chunkFileNames: "[name]-[hash].js" },
      },
    },
  });
}, 60_000);

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

afterEach(() => {
  document.body.replaceChildren();
  delete document.body.dataset["chart"];
  delete document.body.dataset["chartErrors"];
});

const charts = [
  "segmented bar",
  "bar chart",
  "donut chart",
  "line chart",
  "radar chart",
  "segmented gauge",
];

test.each(charts)(
  "the %s draws and handles hover from its own copy of the production build with the animation on",
  async (chart) => {
    // A separate directory copy gives the chart its own ESM module copy of D3. A transition that
    // another chart registered on the shared prototype then cannot hide a missing import.
    const outDir = path.join(root, chart.replaceAll(" ", "-"));
    await cp(builtDir, outDir, { recursive: true });
    document.body.dataset["chart"] = chart;
    await import(/* @vite-ignore */ path.join(outDir, "entry.js"));
    const errors: unknown = JSON.parse(document.body.dataset["chartErrors"] ?? "null");
    expect(errors).toEqual([]);
  },
  60_000,
);
