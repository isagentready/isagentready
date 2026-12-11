import { scoreBandColor } from "../score-scale.ts";

export type ChartTheme = "light" | "dark";

/** A chart color with one value for each theme. */
type ThemedColor = { readonly dark: string; readonly light: string };

/**
 * The named colors. The dark values are the brand colors. The light values keep the hue family
 * and have at least 3:1 contrast on the light surfaces (WCAG 1.4.11). Their lightness also
 * differs, so neighbouring colors stay apart for readers with a color vision deficiency.
 * `test/chart-palette-contrast.test.tsx` checks both properties.
 */
const colors: Readonly<Record<string, ThemedColor>> = {
  coral: { dark: "#E8614D", light: "#A52014" },
  teal: { dark: "#2DD4A8", light: "#1A895F" },
  cyan: { dark: "#67E8F9", light: "#075378" },
  gold: { dark: "#FBBF24", light: "#AA6A08" },
  violet: { dark: "#6B5CF6", light: "#5942E3" },
  sage: { dark: "#9EAEAD", light: "#4D6666" },
};

/** The category colors. Both values match the `--color-cat-*` tokens of the theme. */
const categoryColors: Readonly<Record<string, ThemedColor>> = {
  discovery: { dark: "#7C6BF0", light: "#5057DC" },
  search: { dark: "#5ABDC6", light: "#075378" },
  protocols: { dark: "#D4A843", light: "#AA6A08" },
  semantics: { dark: "#2DD4A8", light: "#1A895F" },
  security: { dark: "#E05A4A", light: "#A52014" },
};

/** The fallback colors of the score bands. They follow the success, warning and error tokens. */
const scoreColors: Readonly<Record<string, ThemedColor>> = {
  green: { dark: "#2DD4A8", light: "#1A895F" },
  orange: { dark: "#D4A843", light: "#AA6A08" },
  red: { dark: "#E05A4A", light: "#A52014" },
};

/** Each color name that `getColor` resolves. Other values go through unchanged as CSS colors. */
export const chartColorNames: ReadonlyArray<string> = [
  ...Object.keys(colors),
  ...Object.keys(categoryColors),
  ...Object.keys(scoreColors),
];

/** The color names of series and segments without their own color, in order. */
export const colorSequence: ReadonlyArray<string> = [
  "coral",
  "teal",
  "violet",
  "gold",
  "cyan",
  "sage",
];

/** The color name of the series or segment at the index. */
export const sequenceColor = (index: number): string =>
  colorSequence[index % colorSequence.length] ?? "coral";

let colorContext: CanvasRenderingContext2D | null = null;

/**
 * A CSS color as the canvas serializes it: `#rrggbb` or `rgba(r, g, b, a)`. Null without a
 * canvas. The caller makes sure that the value is a valid color.
 */
const canvasColor = (raw: string): string | null => {
  colorContext ??= document.createElement("canvas").getContext("2d");
  if (colorContext === null) {
    return null;
  }
  colorContext.fillStyle = "#000000";
  colorContext.fillStyle = raw;
  return typeof colorContext.fillStyle === "string" ? colorContext.fillStyle : null;
};

/** Reads a CSS color token and converts it to a color that canvas and SVG accept. */
const resolveCssColor = (token: string, element: Element, fallback: string): string => {
  const raw = getComputedStyle(element).getPropertyValue(`--${token}`).trim();
  if (raw === "") {
    return fallback;
  }
  return canvasColor(raw) ?? fallback;
};

/** The theme of the nearest element with a `data-theme`. A light card in a dark page is light. */
export const chartTheme = (element: Element = document.documentElement): ChartTheme =>
  element.closest("[data-theme]")?.getAttribute("data-theme") === "dark" ? "dark" : "light";

/**
 * The chart color on a coral, teal, cyan or gold card: the ink token. No palette color has 3:1
 * contrast on each of these fills, so each series and each score band of such a chart is ink.
 * Put a chart with more than one series on a neutral card.
 */
const cardFillInk = "#1A1D23";

/** True when the nearest element with a `data-theme` is a card with a bright fill. */
const onCardFill = (element: Element): boolean =>
  element.closest("[data-theme]")?.hasAttribute("data-card-fill") === true;

/** The color of a score band from the theme tokens of the element. */
export const getScoreBandColor = (
  band: string | null | undefined,
  element: Element = document.documentElement,
): string | null =>
  scoreBandColor(band, (token) =>
    onCardFill(element)
      ? cardFillInk
      : resolveCssColor(
          token,
          element,
          scoreColors[band ?? ""]?.[chartTheme(element)] ?? "#000000",
        ),
  );

/** A named color, a category color or a score color for the theme of the element, or the value itself. */
export const getColor = (name: string, element: Element = document.documentElement): string => {
  const themed = colors[name] ?? categoryColors[name] ?? scoreColors[name];
  if (themed === undefined) {
    return name;
  }
  return onCardFill(element) ? cardFillInk : themed[chartTheme(element)];
};

export type ThemeColors = {
  readonly text: string;
  readonly textMuted: string;
  readonly gridLine: string;
  readonly bg: string;
};

/** The chart colors of the theme of the element. */
export const getThemeColors = (element: Element): ThemeColors => {
  const dark = chartTheme(element) === "dark";
  const themeRoot = element.closest("[data-theme]") ?? document.documentElement;
  return {
    text: dark ? "rgba(255,255,255,0.87)" : "rgba(0,0,0,0.87)",
    textMuted: dark ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.45)",
    gridLine: dark ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.08)",
    bg: resolveCssColor("color-base-200", themeRoot, dark ? "#252830" : "#F5F0E5"),
  };
};

/**
 * The track color of a gauge: the named color, or the grid line color without a name. On a bright
 * card fill a palette name would turn to ink, like the value arc, so the track keeps the grid line
 * color. A CSS color goes through unchanged, because the caller chose it.
 */
export const getTrackColor = (name: string | null, element: Element): string =>
  name === null || (onCardFill(element) && chartColorNames.includes(name))
    ? getThemeColors(element).gridLine
    : getColor(name, element);

/** The relative luminance (WCAG 2) of the sRGB channels, each in 0 to 255. */
const channelLuminance = (red: number, green: number, blue: number): number => {
  const linear = (channel: number): number => {
    const srgb = Math.min(Math.max(channel, 0), 255) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
};

/** A color as sRGB channels in 0 to 255 and an alpha value in 0 to 1. */
type Rgba = readonly [red: number, green: number, blue: number, alpha: number];

/** A number or a percentage of the scale, or null for another value. */
const colorComponent = (token: string, scale: number): number | null => {
  const match = /^(\d+(?:\.\d*)?|\.\d+)(%?)$/.exec(token);
  if (match === null) {
    return null;
  }
  const value = Number(match[1]);
  return match[2] === "%" ? (value / 100) * scale : value;
};

/**
 * The components of the arguments of `rgb()`: three channels and an optional alpha value. The
 * comma form is `r, g, b` or `r, g, b, a`. The space form is `r g b` or `r g b / a`.
 */
const rgbTokens = (inner: string): ReadonlyArray<string> => {
  if (inner.includes(",")) {
    return inner.split(",").map((token) => token.trim());
  }
  const [channels = "", ...alpha] = inner.split("/");
  return [...channels.trim().split(/\s+/), ...alpha.map((token) => token.trim())];
};

/**
 * The channels and the alpha value of an `rgb()` or `rgba()` color. Channels are numbers or
 * percentages. The alpha value is a number or a percentage.
 */
const parseRgbFunction = (value: string): Rgba | null => {
  const inner = /^rgba?\(([^()]*)\)$/i.exec(value)?.[1] ?? "";
  const tokens = rgbTokens(inner.trim());
  if (tokens.length < 3 || tokens.length > 4) {
    return null;
  }
  const [red, green, blue, alpha = 1] = tokens.map((token, index) =>
    colorComponent(token, index < 3 ? 255 : 1),
  );
  return red == null || green == null || blue == null || alpha === null
    ? null
    : [red, green, blue, Math.min(Math.max(alpha, 0), 1)];
};

/** The channels and the alpha value of a `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` color. */
const parseHexColor = (value: string): Rgba | null => {
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value)?.[1];
  if (hex === undefined) {
    return null;
  }
  const full = hex.length <= 4 ? hex.replaceAll(/./g, "$&$&") : hex;
  const byte = (index: number): number => Number.parseInt(full.slice(index, index + 2), 16);
  return [byte(0), byte(2), byte(4), full.length === 8 ? byte(6) / 255 : 1];
};

/**
 * The channels and the alpha value of a CSS color, or null for a value that it cannot read. In
 * a browser, the canvas converts another valid color (a name, `hsl()`) to a form it reads.
 */
const parseColor = (color: string): Rgba | null => {
  const value = color.trim();
  const parsed = parseHexColor(value) ?? parseRgbFunction(value);
  if (parsed !== null || typeof CSS === "undefined" || !CSS.supports("color", value)) {
    return parsed;
  }
  const normalized = canvasColor(value);
  return normalized === null ? null : (parseHexColor(normalized) ?? parseRgbFunction(normalized));
};

/** A color over a backdrop. The browser blends the sRGB channels, so this function does too. */
const composite = (color: Rgba, backdrop: Rgba): Rgba => {
  const mix = (index: 0 | 1 | 2): number =>
    color[index] * color[3] + backdrop[index] * (1 - color[3]);
  return [mix(0), mix(1), mix(2), 1];
};

/** The relative luminance of an opaque color, or null for a value that `parseColor` cannot read. */
const colorLuminance = (color: string): number | null => {
  const parsed = parseColor(color);
  return parsed === null ? null : channelLuminance(parsed[0], parsed[1], parsed[2]);
};

/** The label colors on a filled shape, in order of preference, with their luminance. */
const labelColors: ReadonlyArray<readonly [color: string, luminance: number]> = [
  ["#FFFFFF", 1],
  [cardFillInk, colorLuminance(cardFillInk) ?? 0],
  ["#000000", 0],
];

/**
 * The color of text on a fill: white, ink or black. The first color with 4.5:1 contrast on the
 * fill wins (WCAG 1.4.3). White or black always has at least 4.58:1 on an opaque color, so a fill
 * that `parseColor` reads always gets a readable color. A fill in another format keeps white.
 *
 * The backdrop is the stack of layers below the fill, from the bottom up. A translucent fill
 * lies over that stack. The bottom layer counts as opaque. Without a backdrop, the fill counts
 * as opaque too.
 */
export const labelColorOn = (fill: string, ...backdrop: ReadonlyArray<string>): string => {
  const fillColor = parseColor(fill);
  if (fillColor === null) {
    return "#FFFFFF";
  }
  const layers = backdrop.map(parseColor).filter((layer) => layer !== null);
  const surface =
    [...layers, fillColor].reduce<Rgba | null>(
      (below, layer) =>
        below === null ? [layer[0], layer[1], layer[2], 1] : composite(layer, below),
      null,
    ) ?? fillColor;
  const fillLuminance = channelLuminance(surface[0], surface[1], surface[2]);
  const contrast = (luminance: number): number =>
    (Math.max(luminance, fillLuminance) + 0.05) / (Math.min(luminance, fillLuminance) + 0.05);
  const readable = labelColors.find(([, luminance]) => contrast(luminance) >= 4.5);
  return readable?.[0] ?? "#FFFFFF";
};
