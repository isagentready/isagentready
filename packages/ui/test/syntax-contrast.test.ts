/**
 * Each syntax token color of a code block is readable text (WCAG 1.4.3, 4.5:1). A code block has a
 * transparent background, so each token must pass on each base surface of its theme.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  contrastRatio,
  extractBlock,
  extractCustomProp,
  parseColorToLinearRgb,
} from "./color-contrast.ts";

const css = readFileSync(path.join(import.meta.dirname, "../src/styles/app.css"), "utf8");

const themes = [
  {
    name: "light",
    theme: extractBlock(css, /@plugin "daisyui\/theme"\s*\{\s*name:\s*"light"/),
    syntax: extractBlock(css, /\n\.code-block\s*\{/),
  },
  {
    name: "dark",
    theme: extractBlock(css, /@plugin "daisyui\/theme"\s*\{\s*name:\s*"dark"/),
    syntax: extractBlock(css, /\[data-theme="dark"\] \.code-block\s*\{/),
  },
];

const tokens = [
  "keyword",
  "module",
  "function",
  "string",
  "atom",
  "number",
  "comment",
  "operator",
  "punct",
  "tag",
  "text",
  "escape",
];

const surfaces = ["--color-base-100", "--color-base-200"];

const cases = themes.flatMap(({ name, theme, syntax }) =>
  tokens.flatMap((token) =>
    surfaces.map((surface) => ({
      label: `${name} ${token} on ${surface}`,
      foreground: extractCustomProp(syntax, `--syntax-${token}`),
      background: extractCustomProp(theme, surface),
    })),
  ),
);

describe("code block syntax colors", () => {
  it.each(cases)("$label has 4.5:1", ({ foreground, background }) => {
    expect(foreground).not.toBeNull();
    expect(background).not.toBeNull();
    const ratio = contrastRatio(
      parseColorToLinearRgb(foreground ?? ""),
      parseColorToLinearRgb(background ?? ""),
    );
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });
});
