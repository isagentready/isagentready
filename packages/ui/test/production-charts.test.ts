// @vitest-environment happy-dom
/**
 * The production build tree-shakes `d3`, which declares no side effects. A lazy renderer chunk
 * then can lose the `d3-transition` side effect that adds `selection.transition()`. The unit tests
 * of the source do not see this, so this test builds the renderers for production first.
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { build } from "vite-plus";
import { afterAll, expect, test } from "vite-plus/test";

const entry = path.join(import.meta.dirname, "fixtures/bundle/animated-charts.ts");
const cache = path.join(import.meta.dirname, "../node_modules/.cache");
await mkdir(cache, { recursive: true });
const outDir = await mkdtemp(path.join(cache, "animated-charts-"));

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true });
});

test("each chart renderer draws and handles hover from a production build with the animation on", async () => {
  await build({
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      outDir,
      emptyOutDir: true,
      minify: true,
      rollupOptions: {
        input: entry,
        output: { entryFileNames: "entry.js", chunkFileNames: "[name]-[hash].js" },
      },
    },
  });
  await import(/* @vite-ignore */ path.join(outDir, "entry.js"));
  const errors: unknown = JSON.parse(document.body.dataset["chartErrors"] ?? "null");
  expect(errors).toEqual([]);
}, 60_000);
