/**
 * The evidence of a failed checkpoint stands next to a code example only when the panel has room for
 * both. In a narrow panel the code goes below the text, so the evidence never wraps inside words.
 */
import path from "node:path";
import { buildScanPage } from "@isagentready/scan-page/build";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Browser } from "playwright";
import * as Result from "effect/Result";
import { renderToStaticMarkup } from "react-dom/server";
import { build, type Rolldown } from "vite-plus";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { dependencies } from "../../../packages/scan-page/test/dependencies.ts";
import { currentScan, pageInput } from "../../../packages/scan-page/test/fixtures.ts";
import type { StoredScan } from "../../../packages/report/src/stored-scan.ts";
import { completeResult } from "../../api/test/support/results.ts";
import { CheckpointDetail } from "../src/pages/scan/checkpoint-detail.tsx";
import type { PageCheckpoint } from "../src/pages/scan/report-copy.ts";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const webRoot = path.join(import.meta.dirname, "..");

const isOutput = (value: unknown): value is Rolldown.RolldownOutput =>
  typeof value === "object" && value !== null && "output" in value;

const buildCss = async (): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    root: webRoot,
    plugins: [tailwindcss()],
    build: {
      write: false,
      minify: false,
      cssMinify: false,
      rollupOptions: { input: path.join(webRoot, "src/styles.css") },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .filter(isOutput)
    .flatMap((output) => output.output)
    .map((file) => (file.type === "asset" && typeof file.source === "string" ? file.source : ""))
    .join("\n");
};

/** A long evidence text, as a real checker writes it. */
const evidence =
  "Found SDK or CLI publication signals; both are not independently documented. No package was installed or executed.";

/** A stored 2027-01 scan in which `1.2` fails, as the snapshot builder reads it. */
const stored = (): StoredScan => {
  const run = completeResult(["1.2"]);
  return currentScan({
    methodology_version: "2027-01",
    surface_classification: { surfaces: run.surfaces },
    categories: run.categories.map((category) => ({
      ...category,
      weight: 0,
      checkpoints: category.checkpoints.map((cp) => ({ ...cp, checkpoint_id: cp.id })),
    })),
  });
};

/** A failed checkpoint of a 4.0 report, with long evidence and a JSON code example. */
const failedCheckpoint = (): PageCheckpoint | null => {
  const source = stored();
  const bundle = Result.getOrThrow(dependencies.builder.snapshotBundle(source, "example.com"));
  const model = buildScanPage(
    dependencies,
    pageInput({ ...source, public_snapshot: bundle, categories: [] }),
  );
  if (model.kind !== "scan" || model.result === null || !("contract_version" in model.result)) {
    return null;
  }
  const checkpoint = model.result.categories
    .flatMap((category) => category.checkpoints)
    .find((candidate) => candidate.status === "fail" && candidate.fix.steps.length > 0);
  if (checkpoint === undefined) {
    return null;
  }
  const steps = checkpoint.fix.steps.map((step, index) =>
    index === 0
      ? {
          ...step,
          code_example: '{\n  "name": "example",\n  "tools": []\n}',
          code_kind: "json" as const,
        }
      : step,
  );
  return { ...checkpoint, details: evidence, fix: { ...checkpoint.fix, steps } };
};

const render = async (
  panel: number,
  viewport: number,
): Promise<{
  readonly text: DOMRect | null;
  readonly code: DOMRect | null;
}> => {
  const checkpoint = failedCheckpoint();
  expect(checkpoint).not.toBeNull();
  expect(browser).not.toBeNull();
  if (checkpoint === null || browser === null) return { text: null, code: null };
  const markup = renderToStaticMarkup(<CheckpointDetail checkpoint={checkpoint} />);
  expect(markup).toContain("<pre");
  const page = await browser.newPage({ viewport: { width: viewport, height: 900 } });
  await page.setContent(
    `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body><div style="width:${panel}px">${markup}</div></body></html>`,
  );
  const boxes = await page.evaluate(() => {
    const box = (selector: string): DOMRect | null =>
      document.querySelector(selector)?.getBoundingClientRect().toJSON() ?? null;
    return { text: box("p.font-medium"), code: box("pre") };
  });
  await page.close();
  return boxes;
};

let css = "";
let browser: Browser | null = null;

describe("the evidence of a failed checkpoint", () => {
  beforeAll(async () => {
    css = await buildCss();
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  it.each([
    [392, 1024],
    [480, 1440],
  ])(
    "keeps the evidence text readable in a %i px panel at a %i px viewport",
    async (panel, viewport) => {
      const { text } = await render(panel, viewport);
      expect(text?.width ?? 0).toBeGreaterThanOrEqual(panel * 0.8);
    },
  );

  it("puts the code example beside the evidence in a wide panel", async () => {
    const { text, code } = await render(900, 1440);
    expect(code).not.toBeNull();
    expect(Math.abs((text?.top ?? 0) - (code?.top ?? Number.POSITIVE_INFINITY))).toBeLessThan(40);
  });
});
