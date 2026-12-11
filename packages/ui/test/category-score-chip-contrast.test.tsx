/**
 * Guards the contrast of the category score chip (#42):
 * 1. WCAG 1.4.3: the score keeps the text color on hover. A category color on the hover tint
 *    gave 3.42:1 in the light theme.
 * 2. WCAG 1.4.11: each category bar has at least 3:1 against its progress track, at rest and on
 *    hover, on each base surface of both themes.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { CategoryScoreChip } from "../src/features/category-score-chip.tsx";
import type { CategoryTone } from "../src/lib/helpers.tsx";
import {
  contrastRatio,
  extractBlock,
  extractCustomProp,
  parseColorToLinearRgb,
  type Rgb,
} from "./color-contrast.ts";

const css = readFileSync(path.join(import.meta.dirname, "../src/styles/app.css"), "utf8");

const themes = ["light", "dark"] as const;
type Theme = (typeof themes)[number];

const tones: ReadonlyArray<CategoryTone> = [
  "discovery",
  "search",
  "protocols",
  "semantics",
  "security",
];

const surfaces = ["--color-base-100", "--color-base-200", "--color-base-300"] as const;

const themeBlock = (theme: Theme): string =>
  extractBlock(css, new RegExp(`@plugin "daisyui\\/theme"\\s*\\{\\s*name:\\s*"${theme}"`));

const token = (theme: Theme, name: string): string =>
  extractCustomProp(themeBlock(theme), name) ?? "";

const toSrgb = (channel: number): number =>
  channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
const toLinear = (channel: number): number =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

/** Lays a color with an alpha over an opaque background, in linear-light sRGB. */
const over = (color: Rgb, alpha: number, background: Rgb): Rgb => [
  toLinear(toSrgb(color[0]) * alpha + toSrgb(background[0]) * (1 - alpha)),
  toLinear(toSrgb(color[1]) * alpha + toSrgb(background[1]) * (1 - alpha)),
  toLinear(toSrgb(color[2]) * alpha + toSrgb(background[2]) * (1 - alpha)),
];

/**
 * Resolves a theme color over a background. It reads a plain color, `var(--name)`, and
 * `oklch(from var(--name) l c h / <alpha>)`.
 */
const resolve = (theme: Theme, raw: string, background: Rgb): Rgb => {
  const relative = /^oklch\(from var\((--[\w-]+)\) l c h \/ ([\d.]+)\)$/.exec(raw);
  if (relative?.[1] !== undefined && relative[2] !== undefined) {
    return over(
      resolve(theme, token(theme, relative[1]), background),
      Number(relative[2]),
      background,
    );
  }
  const reference = /^var\((--[\w-]+)\)$/.exec(raw);
  if (reference?.[1] !== undefined) {
    return resolve(theme, token(theme, reference[1]), background);
  }
  return parseColorToLinearRgb(raw);
};

/** The chip background classes: `bg-base-content/[0.03]` at rest, `/[0.08]` on hover. */
const chipStates = [
  ["rest", 0.03],
  ["hover", 0.08],
] as const;

const markup = (category: CategoryTone): string =>
  renderToStaticMarkup(<CategoryScoreChip label="Label" score={42} category={category} />);

/** The classes of the score that set no color. Each other class must be a known color class. */
const layoutClasses = new Set(["text-sm", "font-bold", "tabular-nums", "leading-none"]);

/** A text color class: `text-(--x)`, `text-[var(--x)]`, `text-base-content/N` or `[color:var(--x)]`. */
const colorClass =
  /^(?:text-((?:\(--[\w-]+\))|(?:\[var\(--[\w-]+\)\])|base-content(?:\/\S+)?)|\[color:var\((--[\w-]+)\)\])$/;

/**
 * The text color of the score on hover: a `group-hover/chip:` color class first, then a plain
 * color class. `null` means the score inherits the text color. An unknown class gives
 * `"unknown"`, so a new spelling of a color fails the contrast test instead of passing it.
 */
const scoreHoverClass = (html: string): string | null => {
  const classes = /<span class="([^"]*)">42<\/span>/.exec(html)?.[1]?.split(/\s+/) ?? [];
  const extra = classes.filter((name) => !layoutClasses.has(name));
  const colorOf = (name: string): string | null => {
    const match = colorClass.exec(name);
    if (match === null) {
      return null;
    }
    return match[1] ?? `(${match[2] ?? ""})`;
  };
  const hover = extra.filter((name) => name.startsWith("group-hover/chip:"));
  const plain = extra.filter((name) => !name.startsWith("group-hover/chip:"));
  const values = [
    ...hover.map((name) => colorOf(name.slice("group-hover/chip:".length))),
    ...plain.map(colorOf),
  ];
  if (values.includes(null)) {
    return "unknown";
  }
  return values[0] ?? null;
};

/** Resolves a Tailwind text color value over the chip background. Unknown values give NaN. */
const textColor = (theme: Theme, value: string | null, chip: Rgb): Rgb => {
  const content = parseColorToLinearRgb(token(theme, "--color-base-content"));
  if (value === null) {
    return content;
  }
  const variable = /^(?:\[var\((--[\w-]+)\)\]|\((--[\w-]+)\))$/.exec(value);
  const name = variable?.[1] ?? variable?.[2];
  if (name !== undefined) {
    return resolve(theme, token(theme, name), chip);
  }
  const tint = /^base-content(?:\/(?:(\d+)|\[([\d.]+)\]))?$/.exec(value);
  if (tint !== null) {
    const alpha = tint[1] !== undefined ? Number(tint[1]) / 100 : Number(tint[2] ?? 1);
    return over(content, alpha, chip);
  }
  return [Number.NaN, Number.NaN, Number.NaN];
};

describe("category score chip contrast", () => {
  it("finds the score and reads its hover color class", () => {
    const html = markup("semantics");
    expect(html).toMatch(/<span class="[^"]*">42<\/span>/);
    const hovered = html.replace(
      "tabular-nums",
      "tabular-nums group-hover/chip:text-(--color-cat-semantics)",
    );
    expect(scoreHoverClass(hovered)).toBe("(--color-cat-semantics)");
  });

  it.each([
    ["group-hover/chip:text-[var(--color-cat-semantics)]", "[var(--color-cat-semantics)]"],
    ["group-hover/chip:[color:var(--color-cat-semantics)]", "(--color-cat-semantics)"],
    ["[color:var(--color-cat-semantics)]", "(--color-cat-semantics)"],
    ["group-hover/chip:text-base-content/80", "base-content/80"],
    ["group-hover/chip:text-emerald-600", "unknown"],
    ["group-hover/chip:[color:#1a895f]", "unknown"],
    ["hover:text-(--color-cat-semantics)", "unknown"],
  ])("reads the score color class %s as %s", (added, expected) => {
    const html = markup("semantics").replace("tabular-nums", `tabular-nums ${added}`);
    expect(scoreHoverClass(html)).toBe(expected);
  });

  it("draws each progress track with the theme track token, also on hover", () => {
    const html = markup("semantics");
    const tracks = html.match(/class="[^"]*rounded-full[^"]*overflow-hidden[^"]*"/g) ?? [];
    expect(tracks).toHaveLength(2);
    for (const track of tracks) {
      expect(track).toContain("bg-[var(--progress-track)]");
      expect(track).not.toContain("group-hover/chip:bg-");
    }
  });

  describe.each(themes)("%s theme", (theme) => {
    const content = parseColorToLinearRgb(token(theme, "--color-base-content"));
    const track = token(theme, "--progress-track");

    it("defines a progress track token", () => {
      expect(track).not.toBe("");
    });

    it.each(surfaces.flatMap((surface) => tones.map((tone) => [surface, tone] as const)))(
      "gives the hovered score 4.5:1 (%s, %s)",
      (surface, tone) => {
        const chip = over(content, 0.08, parseColorToLinearRgb(token(theme, surface)));
        const score = textColor(theme, scoreHoverClass(markup(tone)), chip);
        expect(contrastRatio(score, chip)).toBeGreaterThanOrEqual(4.5);
      },
    );

    const cases = surfaces.flatMap((surface) =>
      chipStates.flatMap(([state, alpha]) =>
        tones.map((tone) => [surface, state, alpha, tone] as const),
      ),
    );

    it.each(cases)(
      "gives the bar 3:1 on its track (%s, %s chip, %s)",
      (surface, _s, alpha, tone) => {
        const chip = over(content, alpha, parseColorToLinearRgb(token(theme, surface)));
        const bar = parseColorToLinearRgb(token(theme, `--color-cat-${tone}`));
        expect(contrastRatio(bar, resolve(theme, track, chip))).toBeGreaterThanOrEqual(3);
      },
    );

    it.each(surfaces.flatMap((surface) => tones.map((tone) => [surface, tone] as const)))(
      "gives the popout bar 3:1 on its track (popout on %s, %s)",
      (_surface, tone) => {
        const popout = parseColorToLinearRgb(token(theme, "--color-base-100"));
        const bar = parseColorToLinearRgb(token(theme, `--color-cat-${tone}`));
        expect(contrastRatio(bar, resolve(theme, track, popout))).toBeGreaterThanOrEqual(3);
      },
    );
  });
});
