/**
 * Guards the single focus-ring token across the design system stylesheet and components:
 * 1. `--focus-ring` meets WCAG 1.4.11 non-text contrast (>= 3:1) against every surface in both
 *    light and dark themes (including the ink footer and every colored card fill).
 * 2. The stylesheet applies `var(--color-focus-ring)` to every interactive element on
 *    `:focus-visible` and overrides DaisyUI focus rules.
 * 3. No UI or web component uses ad-hoc focus-ring color classes or the pulsing outline utility.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { build, type Rolldown } from "vite-plus";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import {
  contrastRatio,
  extractBlock,
  extractCustomProp,
  parseColorToLinearRgb,
} from "./color-contrast.ts";

const entry = path.join(import.meta.dirname, "../src/styles/app.css");
const uiSourceRoot = path.join(import.meta.dirname, "../src");
const webSourceRoot = path.join(import.meta.dirname, "../../../apps/web/src");

const isOutput = (value: unknown): value is Rolldown.RolldownOutput =>
  typeof value === "object" && value !== null && "output" in value;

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

const collectSourceFiles = (dir: string): ReadonlyArray<string> => {
  const results: Array<string> = [];
  for (const entryItem of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entryItem.name);
    if (entryItem.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (
      (entryItem.name.endsWith(".ts") || entryItem.name.endsWith(".tsx")) &&
      !entryItem.name.endsWith(".test.ts") &&
      !entryItem.name.endsWith(".test.tsx")
    ) {
      results.push(full);
    }
  }
  return results;
};

describe("focus-ring token and consistency guard", () => {
  let css = "";

  beforeAll(async () => {
    css = await buildCss();
  }, 120_000);

  it("defines --focus-ring with at least 3:1 contrast against every surface in both themes", () => {
    const sourceCss = readFileSync(entry, "utf8");
    const lightTheme = extractBlock(sourceCss, /@plugin "daisyui\/theme"\s*\{\s*name:\s*"light"/);
    const darkTheme = extractBlock(sourceCss, /@plugin "daisyui\/theme"\s*\{\s*name:\s*"dark"/);
    const sharedTheme = extractBlock(sourceCss, /@theme\s*\{/);
    const inkOverride = extractBlock(sourceCss, /\.bg-ink\s*\{/);

    const lightRingRaw = extractCustomProp(lightTheme, "--focus-ring");
    const darkRingRaw = extractCustomProp(darkTheme, "--focus-ring");
    const inkRingRaw = extractCustomProp(inkOverride, "--focus-ring");

    expect(lightRingRaw, "light theme must define --focus-ring").not.toBeNull();
    expect(darkRingRaw, "dark theme must define --focus-ring").not.toBeNull();
    expect(inkRingRaw, ".bg-ink surface must define --focus-ring").not.toBeNull();
    expect(sourceCss).toContain("--color-focus-ring: var(--focus-ring)");

    const lightRing = parseColorToLinearRgb(lightRingRaw ?? "");
    const darkRing = parseColorToLinearRgb(darkRingRaw ?? "");
    const inkRing = parseColorToLinearRgb(inkRingRaw ?? "");

    const lightSurfaces: ReadonlyArray<readonly [string, string | null]> = [
      ["light base-100", extractCustomProp(lightTheme, "--color-base-100")],
      ["light base-200", extractCustomProp(lightTheme, "--color-base-200")],
      ["light base-300", extractCustomProp(lightTheme, "--color-base-300")],
      ["card-coral", extractCustomProp(sharedTheme, "--color-card-coral")],
      ["card-teal", extractCustomProp(sharedTheme, "--color-card-teal")],
      ["card-cyan", extractCustomProp(sharedTheme, "--color-card-cyan")],
      ["card-gold", extractCustomProp(sharedTheme, "--color-card-gold")],
    ];

    for (const [label, surfaceRaw] of lightSurfaces) {
      expect(surfaceRaw, `${label} token must exist`).not.toBeNull();
      const ratio = contrastRatio(lightRing, parseColorToLinearRgb(surfaceRaw ?? ""));
      expect(
        ratio,
        `${label} contrast (${ratio.toFixed(2)}:1) must be >= 3:1`,
      ).toBeGreaterThanOrEqual(3);
    }

    const darkSurfaces: ReadonlyArray<readonly [string, string | null]> = [
      ["dark base-100", extractCustomProp(darkTheme, "--color-base-100")],
      ["dark base-200", extractCustomProp(darkTheme, "--color-base-200")],
      ["dark base-300", extractCustomProp(darkTheme, "--color-base-300")],
      ["ink", extractCustomProp(sharedTheme, "--color-ink")],
      ["card-violet", extractCustomProp(sharedTheme, "--color-card-violet")],
    ];

    for (const [label, surfaceRaw] of darkSurfaces) {
      expect(surfaceRaw, `${label} token must exist`).not.toBeNull();
      const ratio = contrastRatio(darkRing, parseColorToLinearRgb(surfaceRaw ?? ""));
      expect(
        ratio,
        `${label} contrast (${ratio.toFixed(2)}:1) must be >= 3:1`,
      ).toBeGreaterThanOrEqual(3);
    }

    const inkSurfaceRaw = extractCustomProp(sharedTheme, "--color-ink");
    const inkRatio = contrastRatio(inkRing, parseColorToLinearRgb(inkSurfaceRaw ?? ""));
    expect(
      inkRatio,
      `ink footer contrast (${inkRatio.toFixed(2)}:1) must be >= 3:1`,
    ).toBeGreaterThanOrEqual(3);
  });

  it("applies var(--focus-ring) directly on :focus-visible so nested surfaces resolve their own token", () => {
    expect(css).toMatch(/a\[href\][^}]*:focus-visible\s*\{[^}]*var\(--focus-ring\)/s);
    expect(css).toMatch(
      /\.btn[^}]*\.input[^}]*\.select[^}]*\.textarea[^}]*:focus-visible\s*\{[^}]*var\(--focus-ring\)/s,
    );
    expect(css).not.toMatch(/--color-focus-ring\s*:\s*var\(--focus-ring\)/);
  });

  it("shows one focus ring on a collapse when its summary has the keyboard focus", () => {
    // daisyUI 5.8 draws a base-content outline on `.collapse:has(summary:focus-visible)`.
    // The summary has its own focus ring, so an unlayered rule removes the second outline.
    const topLevelRule = /^\.collapse:has\(\s*>\s*summary:focus-visible\)\s*\{([^}]*)\}/m.exec(css);
    expect(topLevelRule?.[1] ?? "").toMatch(/outline:\s*none/);
  });

  it("rounds the focus ring of a collapse summary like the collapse", () => {
    // Since daisyUI 5.6 a collapse does not clip its summary, so the summary needs the radius.
    const titleRule = /^\.collapse\s*>\s*\.collapse-title\s*\{([^}]*)\}/m.exec(css);
    expect(titleRule?.[1] ?? "").toMatch(/border-radius:\s*var\(--radius-box\)/);
  });

  it("forbids ad-hoc focus outline colors and pulsing focus rings in UI and web sources", () => {
    const banned =
      /\b(?:focus-visible|focus):outline-(?!(?:focus-ring|none|solid|dashed|dotted|double|hidden|\d+|offset-\S+)\b)[a-z0-9/[\]-]+|\banimate-focus-ring\b/g;
    const violations: Array<string> = [];
    for (const root of [uiSourceRoot, webSourceRoot]) {
      for (const file of collectSourceFiles(root)) {
        const content = readFileSync(file, "utf8");
        const matches = [...content.matchAll(banned)].map((match) => match[0]);
        if (matches.length > 0) {
          violations.push(
            `${path.relative(path.join(uiSourceRoot, "../../.."), file)}: ${matches.join(", ")}`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
