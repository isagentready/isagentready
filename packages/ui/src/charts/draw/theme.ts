import { scoreBandColor } from "../score-scale.ts";

const colors: Readonly<Record<string, string>> = {
  coral: "#E8614D",
  teal: "#2DD4A8",
  cyan: "#67E8F9",
  gold: "#FBBF24",
  violet: "#6B5CF6",
  sage: "#9EAEAD",
};

/** The category colors. They match the `--color-cat-*` tokens. */
const categoryColors: Readonly<Record<string, string>> = {
  discovery: "#7C6BF0",
  search: "#5ABDC6",
  protocols: "#D4A843",
  semantics: "#2DD4A8",
  security: "#E05A4A",
};

/** The fallback colors of the score bands. They match the success, warning and error tokens. */
const scoreColors: Readonly<Record<string, string>> = {
  green: "#2DD4A8",
  orange: "#D4A843",
  red: "#E05A4A",
};

/** Each color name that `getColor` resolves. Other values go through unchanged as CSS colors. */
export const chartColorNames: ReadonlyArray<string> = [
  ...Object.keys(colors),
  ...Object.keys(categoryColors),
  ...Object.keys(scoreColors),
];

export const colorSequence: ReadonlyArray<string> = [
  "#E8614D",
  "#2DD4A8",
  "#6B5CF6",
  "#FBBF24",
  "#67E8F9",
  "#9EAEAD",
];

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

/** The color of a score band from the theme tokens of the element. */
export const getScoreBandColor = (
  band: string | null | undefined,
  element: Element = document.documentElement,
): string | null =>
  scoreBandColor(band, (token) =>
    resolveCssColor(token, element, scoreColors[band ?? ""] ?? "#000000"),
  );

/** A named color, a category color, a score color, or the value itself. */
export const getColor = (name: string): string =>
  colors[name] ?? categoryColors[name] ?? scoreColors[name] ?? name;

/** True when the element is in the dark theme. */
const isDarkMode = (element: Element = document.documentElement): boolean =>
  element.getAttribute("data-theme") === "dark" || element.closest("[data-theme=dark]") !== null;

export type ThemeColors = {
  readonly text: string;
  readonly textMuted: string;
  readonly gridLine: string;
  readonly bg: string;
};

/** The chart colors of the theme of the element. */
export const getThemeColors = (element: Element): ThemeColors => {
  const dark = isDarkMode(element);
  const themeRoot = element.closest("[data-theme]") ?? document.documentElement;
  return {
    text: dark ? "rgba(255,255,255,0.87)" : "rgba(0,0,0,0.87)",
    textMuted: dark ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.45)",
    gridLine: dark ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.08)",
    bg: resolveCssColor("color-base-200", themeRoot, dark ? "#252830" : "#F5F0E5"),
  };
};
