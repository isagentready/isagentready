/**
 * The contracts of the stylesheet, checked on the CSS that Tailwind builds. A port of the CSS
 * checks in `assets/scripts/navigation-contract.test.mjs`.
 */
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { build, type Rolldown } from "vite-plus";
import { beforeAll, describe, expect, it } from "vite-plus/test";

const entry = path.join(import.meta.dirname, "../src/styles/app.css");

const isOutput = (value: unknown): value is Rolldown.RolldownOutput =>
  typeof value === "object" && value !== null && "output" in value;

/** Builds the stylesheet without minification and returns the CSS. Lightning CSS still shortens values. */
const buildCss = async (): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [tailwindcss()],
    build: { write: false, minify: false, cssMinify: false, rollupOptions: { input: entry } },
  });
  return (Array.isArray(result) ? result : [result])
    .filter(isOutput)
    .flatMap((output) => output.output)
    .map((file) => (file.type === "asset" && typeof file.source === "string" ? file.source : ""))
    .join("\n");
};

/** The rule blocks inside each `prefers-reduced-motion: reduce` media query. */
const reducedMotionBlocks = (css: string): ReadonlyArray<string> =>
  css.split("@media (prefers-reduced-motion: reduce)").slice(1);

/** The declarations of the first rule for the selector in a block, or an empty string. */
const ruleOf = (block: string, selector: RegExp): string => {
  const match = new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`).exec(block);
  return match?.[1] ?? "";
};

describe("the built stylesheet", () => {
  let css = "";

  beforeAll(async () => {
    css = await buildCss();
  }, 120_000);

  it("keeps the dynamic desktop navigation icons", () => {
    for (const icon of [
      "ph-scan-duotone",
      "ph-arrows-left-right-duotone",
      "ph-bell-duotone",
      "ph-flask-duotone",
      "ph-code-duotone",
      "ph-info-duotone",
      "ph-folder-open-duotone",
    ]) {
      expect(css).toContain(`.${icon} {`);
    }
  });

  it("collapses every transition and animation with reduced motion", () => {
    const universal = reducedMotionBlocks(css)
      .map((block) => ruleOf(block, /\*, \*?::?before, \*?::?after/))
      .find((rule) => rule !== "");
    expect(universal).toMatch(/transition-duration: 0?\.01ms !important/);
    expect(universal).toMatch(/animation-duration: 0?\.01ms !important/);
    expect(universal).toMatch(/animation-iteration-count: 1 !important/);
  });

  it("stops the press transitions, the mobile menu and its items with reduced motion", () => {
    const blocks = reducedMotionBlocks(css);
    const reduced = (selector: RegExp): ReadonlyArray<string> =>
      blocks.map((block) => ruleOf(block, selector)).filter((rule) => rule !== "");
    for (const utility of [/\.btn-transition/, /\.icon-btn-transition/, /\.card-transition/]) {
      expect(reduced(utility).join("\n"), utility.source).toMatch(/transition: none !important/);
    }
    expect(reduced(/\.mobile-menu /).join("\n")).toMatch(/transition: none !important/);
    expect(reduced(/\.mobile-menu-item/).join("\n")).toMatch(
      /animation-duration: 0?\.01ms !important/,
    );
  });

  it("keeps the code block copy button visible on touch devices without hover", () => {
    expect(css).toMatch(
      /@media\s*\(hover:\s*none\)\s*\{\s*\.code-block-copy\s*\{[^}]*opacity:\s*1/s,
    );
  });

  it("keeps table headers at full base-content so Eyebrow table headers pass contrast", () => {
    expect(css).toMatch(
      /\.table\s+:where\(thead,\s*tfoot\)\s*\{\s*color:\s*var\(--color-base-content\)/,
    );
  });

  it("gives scrollable code blocks inner code padding and an overflow fade cue", () => {
    expect(css).toMatch(/\.code-block\s+pre\.highlight\s+code\s*\{[^}]*display:\s*inline-block/s);
    expect(css).toMatch(
      /\.code-block-body\[data-overflow-right="true"\]:?:after\s*\{[^}]*linear-gradient/s,
    );
  });

  it("wraps long compound words in headings without horizontal overflow", () => {
    expect(css).toMatch(/h1,\s*h2,\s*h3,\s*h4\s*\{[^}]*overflow-wrap:\s*break-word/s);
    expect(css).toMatch(/h1,\s*h2,\s*h3,\s*h4\s*\{[^}]*hyphens:\s*auto/s);
    for (const utility of [/\.text-editorial-heading/, /\.text-display/, /\.text-card-title/]) {
      const rule = ruleOf(css, utility);
      expect(rule, utility.source).toMatch(/overflow-wrap:\s*break-word/);
      expect(rule, utility.source).toMatch(/hyphens:\s*auto/);
    }
  });

  it("declares metric-matched fallback fonts for Clash Display and DM Sans", () => {
    expect(css).toContain('"Clash Display Fallback"');
    expect(css).toContain('"DM Sans Fallback"');
    expect(css).toContain("size-adjust:");
    expect(css).toMatch(/--font-display:\s*"Clash Display",\s*"Clash Display Fallback"/);
    expect(css).toMatch(/--font-body:\s*"DM Sans",\s*"DM Sans Fallback"/);
  });
});
