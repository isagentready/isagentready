/**
 * The print colors of the category tones follow the `--color-cat-<tone>` tokens. The PDF report
 * reads `categoryTonePrintHex`, so a changed token must change the print color too.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  type CategoryTone,
  categoryTonePrintHex,
  headlineCategoryTones,
} from "../src/tokens/category-tones.ts";
import { headlineCategoryStyles } from "../src/lib/helpers.tsx";
import { extractBlock, extractCustomProp, parseColorToLinearRgb } from "./color-contrast.ts";

const css = readFileSync(path.join(import.meta.dirname, "../src/styles/app.css"), "utf8");
const darkTheme = extractBlock(css, /@plugin "daisyui\/theme"\s*\{\s*name:\s*"dark"/);

const toHex = (raw: string): string =>
  `#${parseColorToLinearRgb(raw)
    .map((channel) => {
      const srgb = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
      return Math.round(srgb * 255)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")
    .toUpperCase()}`;

const tones: ReadonlyArray<CategoryTone> = [
  "discovery",
  "search",
  "protocols",
  "semantics",
  "security",
];

describe("category tone print colors", () => {
  it.each(tones)("%s matches the brand value of its token", (tone) => {
    const token = extractCustomProp(darkTheme, `--color-cat-${tone}`);
    expect(token).not.toBeNull();
    expect(categoryTonePrintHex[tone].color).toBe(toHex(token ?? ""));
  });

  it("gives each headline category style the tone of the shared table", () => {
    expect(
      Object.fromEntries(Object.entries(headlineCategoryStyles).map(([key, s]) => [key, s.tone])),
    ).toEqual(headlineCategoryTones);
  });
});
