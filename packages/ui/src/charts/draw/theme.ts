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

/**
 * The category colors follow the Paper category tones. The light values match the
 * `--color-cat-*` tokens; protocols is lifted to `#9A5E06` so it stays apart from
 * security for readers with deuteranopia. The dark values are the accessible dark
 * theme tokens. `test/chart-palette-contrast.test.tsx` checks both properties.
 */
const categoryColors: Readonly<Record<string, ThemedColor>> = {
  discovery: { dark: "#6B83FB", light: "#5057DC" },
  search: { dark: "#55B7CF", light: "#075378" },
  protocols: { dark: "#D4A843", light: "#9A5E06" },
  semantics: { dark: "#2DD4A8", light: "#12714D" },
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

/** Reads a CSS color token and converts it to a color that canvas and SVG accept. */
const resolveCssColor = (token: string, element: Element, fallback: string): string => {
  const raw = getComputedStyle(element).getPropertyValue(`--${token}`).trim();
  if (raw === "") {
    return fallback;
  }
  colorContext ??= document.createElement("canvas").getContext("2d");
  if (colorContext === null) {
    return fallback;
  }
  colorContext.fillStyle = "#000000";
  colorContext.fillStyle = raw;
  return typeof colorContext.fillStyle === "string" ? colorContext.fillStyle : fallback;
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
  const match = /^(\d+(?:\.\d+)?|\.\d+)(%?)$/.exec(token);
  if (match === null) {
    return null;
  }
  const value = Number(match[1]);
  return match[2] === "%" ? (value / 100) * scale : value;
};

/** A channel value as the byte that the browser paints, or null. */
const roundChannel = (value: number | null): number | null =>
  value === null ? null : Math.round(Math.min(Math.max(value, 0), 255));

/** The value without CSS whitespace at the ends. A no-break space is not CSS whitespace. */
const trimCss = (value: string): string => {
  const isCssSpace = (index: number): boolean => " \t\n\r\f".includes(value.charAt(index));
  let start = 0;
  let end = value.length;
  while (start < end && isCssSpace(start)) {
    start += 1;
  }
  while (end > start && isCssSpace(end - 1)) {
    end -= 1;
  }
  return value.slice(start, end);
};

/**
 * The components of the arguments of `rgb()`: three channels and an optional alpha value. The
 * comma form is `r, g, b` or `r, g, b, a`. The space form is `r g b` or `r g b / a`.
 */
const rgbTokens = (inner: string): ReadonlyArray<string> => {
  if (inner.includes(",")) {
    const tokens = inner.split(",").map(trimCss);
    // The comma form needs one unit for all channels: three numbers or three percentages.
    const units = new Set(tokens.slice(0, 3).map((token) => token.endsWith("%")));
    return units.size === 1 ? tokens : [];
  }
  const [channels = "", ...alpha] = inner.split("/");
  const channelTokens = trimCss(channels).split(/[ \t\n\r\f]+/);
  // Without a slash, the space form has no alpha value: a fourth token makes the color invalid.
  return channelTokens.length === 3 ? [...channelTokens, ...alpha.map(trimCss)] : [];
};

/**
 * The channels and the alpha value of an `rgb()` or `rgba()` color. Channels are numbers or
 * percentages. The alpha value is a number or a percentage.
 */
const parseRgbFunction = (value: string): Rgba | null => {
  const inner = /^rgba?\(([^()]*)\)$/i.exec(value)?.[1] ?? "";
  const tokens = rgbTokens(trimCss(inner));
  if (tokens.length < 3 || tokens.length > 4) {
    return null;
  }
  // The browser paints each channel as a byte, so a percentage channel is rounded.
  const [red, green, blue, alpha = 1] = tokens.map((token, index) =>
    index < 3 ? roundChannel(colorComponent(token, 255)) : colorComponent(token, 1),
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

/** The channels and the alpha value of a hex or `rgb()` color, or null for another value. */
const parseColor = (color: string): Rgba | null => {
  const value = trimCss(color);
  return parseHexColor(value) ?? parseRgbFunction(value);
};

/** The relative luminance of a color without its alpha value, or null for a value that `parseColor` cannot read. */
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

/** The relative luminance of an opaque hex or `rgb()` color, or null for another value. */
const opaqueLuminance = (fill: string): number | null => {
  const color = parseColor(fill);
  return color === null || color[3] < 1 ? null : channelLuminance(color[0], color[1], color[2]);
};

/** The contrast ratio (WCAG 2) of two relative luminance values. */
const luminanceContrast = (first: number, second: number): number =>
  (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);

/** The color of a text label, and the color of an outline around it, or null for no outline. */
export type LabelPaint = { readonly color: string; readonly halo: string | null };

/**
 * The paint of text that lies on each of the fills in turn, for example the possible pixels below
 * a segment: white, ink or black. The first color with 4.5:1 contrast on each fill wins (WCAG
 * 1.4.3). When no color has 4.5:1 on each fill, the color with the highest lowest contrast wins,
 * with an outline in the opposite extreme. The text then has 4.5:1 or more on its own outline.
 *
 * A translucent fill, or a fill in another format, gives white without an outline. The color below
 * a translucent fill is not known here. `paintLayers` gives the opaque color of a stack of fills.
 */
export const labelPaintOnEach = (fills: ReadonlyArray<string>): LabelPaint => {
  const luminances = fills.flatMap((fill) => {
    const luminance = opaqueLuminance(fill);
    return luminance === null ? [] : [luminance];
  });
  if (luminances.length === 0 || luminances.length < fills.length) {
    return { color: "#FFFFFF", halo: null };
  }
  const lowest = (label: number): number =>
    Math.min(...luminances.map((luminance) => luminanceContrast(label, luminance)));
  const readable = labelColors.find(([, luminance]) => lowest(luminance) >= 4.5);
  if (readable !== undefined) {
    return { color: readable[0], halo: null };
  }
  const [best] = labelColors.reduce((first, second) =>
    lowest(second[1]) > lowest(first[1]) ? second : first,
  );
  return { color: best, halo: best === "#FFFFFF" ? "#000000" : "#FFFFFF" };
};

/**
 * The color of text on a fill: white, ink or black. The first color with 4.5:1 contrast on the
 * fill wins (WCAG 1.4.3). White or black always has at least 4.58:1 on an opaque color, so an
 * opaque fill that `parseColor` reads always gets a readable color. A translucent fill gives white.
 */
export const labelColorOn = (fill: string): string => labelPaintOnEach([fill]).color;

/** One layer of paint: a CSS color and the opacity of the layer. */
export type PaintLayer = { readonly color: string; readonly opacity: number };

let pixelContext: CanvasRenderingContext2D | null | undefined;

/**
 * The pixel that the layers give when the browser paints them in order on a transparent canvas,
 * as `rgb(r g b / a)`. The browser converts each color format and blends the layers in sRGB with
 * 8-bit channels, as it does on the page. An invalid color paints black, as an invalid SVG fill.
 * Null when the environment has no canvas.
 */
export const paintLayers = (layers: ReadonlyArray<PaintLayer>): string | null => {
  if (pixelContext === undefined) {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    pixelContext = canvas.getContext("2d", { willReadFrequently: true });
  }
  const context = pixelContext;
  if (context === null) {
    return null;
  }
  context.clearRect(0, 0, 1, 1);
  for (const layer of layers) {
    context.globalAlpha = layer.opacity;
    context.fillStyle = "#000000";
    context.fillStyle = layer.color;
    context.fillRect(0, 0, 1, 1);
  }
  context.globalAlpha = 1;
  const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data;
  return `rgb(${red} ${green} ${blue} / ${alpha / 255})`;
};

/**
 * The color with each channel `step` lighter and `step` darker, as `rgb()` colors. A color that
 * `parseColor` cannot read comes back unchanged.
 */
export const channelSpread = (color: string, step: number): ReadonlyArray<string> => {
  const parsed = parseColor(color);
  if (parsed === null) {
    return [color];
  }
  const [red, green, blue, alpha] = parsed;
  return [step, -step].map((delta) => {
    const [r, g, b] = [red, green, blue].map((channel) =>
      Math.min(Math.max(channel + delta, 0), 255),
    );
    return `rgb(${r} ${g} ${b} / ${alpha})`;
  });
};

/** The alpha value of a color in 0 to 1, as the browser paints it, or null without a canvas. */
export const paintedAlpha = (color: string): number | null => {
  const pixel = paintLayers([{ color, opacity: 1 }]);
  return pixel === null ? null : (parseColor(pixel)?.[3] ?? null);
};
