/** WCAG contrast helpers of the theme tests. They read OKLCH and hex colors from the stylesheet. */

export type Rgb = readonly [r: number, g: number, b: number];

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/** Converts an OKLCH color (L in 0..1, C, H in degrees) to linear-light sRGB. */
const oklchToLinearRgb = (lNorm: number, chroma: number, hueDeg: number): Rgb => {
  const radians = (hueDeg * Math.PI) / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  const lPrime = lNorm + 0.3963377774 * a + 0.2158037573 * b;
  const mPrime = lNorm - 0.1055613458 * a - 0.0638541728 * b;
  const sPrime = lNorm - 0.0894841775 * a - 1.291485548 * b;
  const l = lPrime ** 3;
  const m = mPrime ** 3;
  const s = sPrime ** 3;
  return [
    clamp01(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp01(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp01(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
};

const srgbChannelToLinear = (channel: number): number =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

export const parseColorToLinearRgb = (raw: string): Rgb => {
  const value = raw.trim();
  const hexMatch = /^#([0-9a-f]{6})$/i.exec(value);
  if (hexMatch?.[1] !== undefined) {
    const hex = Number.parseInt(hexMatch[1], 16);
    return [
      srgbChannelToLinear(((hex >> 16) & 255) / 255),
      srgbChannelToLinear(((hex >> 8) & 255) / 255),
      srgbChannelToLinear((hex & 255) / 255),
    ];
  }
  const oklchMatch = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(value);
  if (oklchMatch !== null) {
    const lightness = Number(oklchMatch[1]);
    const lNorm = oklchMatch[2] === "%" ? lightness / 100 : lightness;
    return oklchToLinearRgb(lNorm, Number(oklchMatch[3]), Number(oklchMatch[4]));
  }
  return [Number.NaN, Number.NaN, Number.NaN];
};

const relativeLuminance = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export const contrastRatio = (foreground: Rgb, background: Rgb): number => {
  const fgLum = relativeLuminance(foreground);
  const bgLum = relativeLuminance(background);
  const lighter = Math.max(fgLum, bgLum);
  const darker = Math.min(fgLum, bgLum);
  return (lighter + 0.05) / (darker + 0.05);
};

export const extractCustomProp = (block: string, name: string): string | null => {
  const match = new RegExp(`${name}\\s*:\\s*([^;}\\n]+)`).exec(block);
  return match?.[1]?.trim() ?? null;
};

export const extractBlock = (css: string, headerPattern: RegExp): string => {
  const match = new RegExp(`${headerPattern.source}([^}]*)\\}`, "s").exec(css);
  return match?.[1] ?? "";
};

/** Parses `rgba(r, g, b, a)` and lays it over an opaque background, in linear-light sRGB. */
export const compositeRgba = (raw: string, background: Rgb): Rgb => {
  const match = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/.exec(raw.trim());
  if (match === null) {
    return [Number.NaN, Number.NaN, Number.NaN];
  }
  const alpha = Number(match[4]);
  const toSrgb = (channel: number): number =>
    channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
  const mix = (index: 0 | 1 | 2): number =>
    srgbChannelToLinear(
      (Number(match[index + 1]) / 255) * alpha + toSrgb(background[index]) * (1 - alpha),
    );
  return [mix(0), mix(1), mix(2)];
};

/** The Machado (2009) matrices of a full color vision deficiency, for linear-light sRGB. */
export const colorVisionDeficiencies: Readonly<Record<string, readonly [Rgb, Rgb, Rgb]>> = {
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};

/** The color as a reader with the deficiency of the matrix sees it. */
export const simulateDeficiency = (color: Rgb, matrix: readonly [Rgb, Rgb, Rgb]): Rgb => {
  const row = ([a, b, c]: Rgb): number => clamp01(a * color[0] + b * color[1] + c * color[2]);
  return [row(matrix[0]), row(matrix[1]), row(matrix[2])];
};

/** The Euclidean distance of two colors in OKLab. 0.02 is about the smallest visible step. */
export const oklabDistance = (first: Rgb, second: Rgb): number => {
  const oklab = ([r, g, b]: Rgb): Rgb => {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const [a, b] = [oklab(first), oklab(second)];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
};
