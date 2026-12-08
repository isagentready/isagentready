/**
 * The OG image of a scan as SVG, 1200 by 630 units, rasterized at twice that
 * size (2400 by 1260 pixels, as production). Port of the layout of
 * `og_image.html.heex` to fixed SVG coordinates, so a renderer without a
 * browser (resvg) can draw it.
 *
 * - The SVG references nothing: no `<image>`, no `href`, no external font. The
 *   renderer gets the font files as bytes and loads no system font.
 * - The only text of a scanned site is the domain. It passes `plainText` and
 *   `escapeMarkup`, and its font size shrinks to fit the card; a longer
 *   domain ends with an ellipsis.
 * - The output depends only on the input.
 */
import type { ReportV3 } from "@isagentready/report/schema";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { CATEGORY_ORDER, type CategoryId, categoryHex, isCategoryId, scoreHex } from "./palette.ts";
import { LOGO_PATHS, LOGO_VIEW_BOX } from "./logo.ts";
import { radarOf } from "./radar.ts";
import { escapeMarkup, plainText } from "./text.ts";
import type { RenderTexts } from "./texts.ts";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
/** The PNG has twice the size of the SVG: the pixel density of the production image. */
export const OG_SCALE = 2;
export const OG_PIXEL_WIDTH = OG_WIDTH * OG_SCALE;
export const OG_PIXEL_HEIGHT = OG_HEIGHT * OG_SCALE;

/** The font family of the text of the card. The renderer must load this family. */
export const OG_FONT_FAMILY = "DM Sans";
/** The font family of the domain, the score and the grade of the 4.0 card. */
export const DISPLAY_FAMILY = "Archivo";

export interface OgModel {
  readonly domain: string;
  readonly score: number | null;
  readonly grade: string | null;
  readonly categories: Readonly<Record<CategoryId, number | null>>;
  /**
   * The name of the category that the headline measures, or `null` for the
   * site score. The card shows it in place of the coverage subtitle.
   */
  readonly headlineCategory: string | null;
}

/**
 * The headline of a card: a score from 0 to 100 and its grade, or no score.
 * `category` names the category that the score measures; without it the
 * score is the site score.
 */
export interface OgHeadline {
  readonly score: number | null;
  readonly grade: string | null;
  readonly category?: string;
}

/**
 * The OG model of a public v3 report. `headline` replaces the overall score
 * and grade of the report: the card of WebMCP Audit shows the headline of
 * its scan page.
 */
export const ogModel = (
  report: ReportV3,
  headline: OgHeadline = { score: report.overall_score, grade: report.letter_grade },
): OgModel => {
  const percentages = new Map(
    Arr.flatMap(report.categories, (category) =>
      isCategoryId(category.id)
        ? [
            [
              category.id,
              category.percentage === null ? null : Math.round(category.percentage),
            ] as const,
          ]
        : [],
    ),
  );
  const score =
    headline.score === null || headline.grade === null ? null : Math.round(headline.score);
  return {
    domain: plainText(report.domain, 253),
    score,
    grade: score === null || headline.grade === null ? null : plainText(headline.grade, 2),
    headlineCategory: headline.category === undefined ? null : plainText(headline.category, 80),
    categories: {
      discovery: percentages.get("discovery") ?? null,
      structured_data: percentages.get("structured_data") ?? null,
      semantics: percentages.get("semantics") ?? null,
      agent_protocols: percentages.get("agent_protocols") ?? null,
      security: percentages.get("security") ?? null,
    },
  };
};

/**
 * The advance width of each character of DM Sans Bold, in em
 * (`fonts/DMSans-Bold.ttf`, 1000 units per em). A domain holds only these
 * characters after `normalizeDomain`; another character counts as the widest.
 */
export const DM_SANS_BOLD_ADVANCE: Readonly<Record<string, number>> = {
  A: 0.709,
  B: 0.638,
  C: 0.738,
  D: 0.707,
  E: 0.583,
  F: 0.556,
  G: 0.777,
  H: 0.714,
  I: 0.273,
  J: 0.541,
  K: 0.653,
  L: 0.559,
  M: 0.886,
  N: 0.73,
  O: 0.783,
  P: 0.614,
  Q: 0.783,
  R: 0.63,
  S: 0.604,
  T: 0.597,
  U: 0.684,
  V: 0.707,
  W: 1.018,
  X: 0.67,
  Y: 0.635,
  Z: 0.578,
  "0": 0.704,
  "1": 0.364,
  "2": 0.577,
  "3": 0.603,
  "4": 0.65,
  "5": 0.621,
  "6": 0.634,
  "7": 0.536,
  "8": 0.632,
  "9": 0.634,
  ".": 0.252,
  "-": 0.576,
  _: 0.725,
  " ": 0.236,
  "…": 0.8,
};

/**
 * The advance width of each character of Archivo ExtraBold (weight 800, the
 * static instance in `fonts/`, 1000 units per em). Numbers only: the table
 * holds no outline of the font. A test reads the same values from the file.
 */
export const ARCHIVO_EXTRABOLD_ADVANCE: Readonly<Record<string, number>> = {
  A: 0.746,
  B: 0.745,
  C: 0.752,
  D: 0.755,
  E: 0.699,
  F: 0.641,
  G: 0.815,
  H: 0.787,
  I: 0.329,
  J: 0.63,
  K: 0.77,
  L: 0.623,
  M: 0.914,
  N: 0.787,
  O: 0.81,
  P: 0.698,
  Q: 0.81,
  R: 0.75,
  S: 0.697,
  T: 0.675,
  U: 0.783,
  V: 0.729,
  W: 0.979,
  X: 0.736,
  Y: 0.732,
  Z: 0.682,
  "0": 0.625,
  "1": 0.625,
  "2": 0.625,
  "3": 0.625,
  "4": 0.626,
  "5": 0.625,
  "6": 0.625,
  "7": 0.625,
  "8": 0.625,
  "9": 0.625,
  ".": 0.318,
  "-": 0.333,
  _: 0.534,
  " ": 0.189,
  "…": 0.984,
  a: 0.616,
  b: 0.633,
  c: 0.612,
  d: 0.633,
  e: 0.619,
  f: 0.352,
  g: 0.632,
  h: 0.629,
  i: 0.288,
  j: 0.286,
  k: 0.61,
  l: 0.288,
  m: 0.937,
  n: 0.629,
  o: 0.635,
  p: 0.633,
  q: 0.633,
  r: 0.407,
  s: 0.579,
  t: 0.385,
  u: 0.629,
  v: 0.574,
  w: 0.859,
  x: 0.612,
  y: 0.574,
  z: 0.535,
  ë: 0.619,
  é: 0.619,
  ï: 0.288,
  ö: 0.635,
  ü: 0.629,
  ",": 0.318,
  "·": 0.333,
  "–": 0.5,
  "/": 0.302,
};

export type OgFont = "dm-sans" | "archivo";

const ADVANCES: Readonly<Record<OgFont, Readonly<Record<string, number>>>> = {
  "dm-sans": DM_SANS_BOLD_ADVANCE,
  archivo: ARCHIVO_EXTRABOLD_ADVANCE,
};
const WIDEST = 1.15;
/** The letter spacing of the domain, in pixels. */
const DOMAIN_TRACKING = 0.5;

const advance = (font: OgFont, character: string): number => ADVANCES[font][character] ?? WIDEST;

/** The width of a text in pixels at a size, with a letter spacing per character. */
export const textWidth = (text: string, size: number, font: OgFont, tracking = 0): number =>
  Arr.reduce(
    Arr.fromIterable(text),
    0,
    (total, character) => total + advance(font, character) * size + tracking,
  );

const DOMAIN_MAX_WIDTH = 540;
const DOMAIN_SIZES = [38, 34, 30, 26, 22];

/**
 * A text at the largest size of `sizes` that fits `maxWidth`. At the smallest
 * size the text ends with an ellipsis at the width.
 */
export const fitText = (
  text: string,
  options: {
    readonly sizes: ReadonlyArray<number>;
    readonly maxWidth: number;
    readonly font: OgFont;
    readonly tracking?: number;
  },
): { readonly text: string; readonly size: number } => {
  const tracking = options.tracking ?? 0;
  for (const size of options.sizes) {
    if (textWidth(text, size, options.font, tracking) <= options.maxWidth) {
      return { text, size };
    }
  }
  const size = options.sizes.at(-1) ?? 22;
  const ellipsisWidth = textWidth("…", size, options.font, tracking);
  const kept: Array<string> = [];
  let width = 0;
  for (const character of text) {
    const next = advance(options.font, character) * size + tracking;
    if (width + next + ellipsisWidth > options.maxWidth) {
      break;
    }
    kept.push(character);
    width += next;
  }
  return { text: `${Arr.join(kept, "")}…`, size };
};

/** The domain in upper case at the largest size that fits the card. */
export const fitDomain = (
  domain: string,
  font: OgFont = "dm-sans",
): { readonly text: string; readonly size: number } =>
  fitText(Str.toUpperCase(domain), {
    sizes: DOMAIN_SIZES,
    maxWidth: DOMAIN_MAX_WIDTH,
    font,
    tracking: DOMAIN_TRACKING,
  });

const e = escapeMarkup;

/** The grid of the background: a line each 60 units, drawn as one path. */
const GRID_PATH = Arr.join(
  [
    ...Arr.makeBy(OG_WIDTH / 60, (index) => `M${index * 60 + 0.25} 0V${OG_HEIGHT}`),
    ...Arr.makeBy(Math.ceil(OG_HEIGHT / 60), (index) => `M0 ${index * 60 + 0.25}H${OG_WIDTH}`),
  ],
  "",
);

/**
 * A soft color field: a radial gradient on an ellipse that ends where the
 * gradient is transparent. The fields of the production card cover the whole
 * card with a gradient; resvg then shades each pixel of the card three times.
 * The ellipses draw the same fields on fewer pixels.
 */
const field = (
  id: string,
  color: string,
  opacity: string,
  center: readonly [number, number],
  radius: number,
  end: number,
): string => {
  const [cx, cy] = center;
  const ratio = OG_HEIGHT / OG_WIDTH;
  const rx = radius * OG_WIDTH;
  return `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${rx}" gradientTransform="matrix(1 0 0 ${ratio} 0 ${Math.round(cy * (1 - ratio) * 1000) / 1000})"><stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/><stop offset="${end}" stop-color="${color}" stop-opacity="0"/></radialGradient>`;
};

const FIELDS = [
  { id: "mesh-a", color: "#8B7CF6", opacity: "0.08", center: [240, 252], radius: 0.6, end: 0.7 },
  { id: "mesh-b", color: "#5DADE2", opacity: "0.06", center: [960, 157.5], radius: 0.45, end: 0.6 },
  { id: "mesh-c", color: "#2DD4A8", opacity: "0.05", center: [780, 535.5], radius: 0.35, end: 0.6 },
] as const;

/** The background of the card: white, three soft color fields, a grid and the accent line. */
export const OG_BACKGROUND = `<defs>
${Arr.join(
  Arr.map(FIELDS, (item) =>
    field(item.id, item.color, item.opacity, item.center, item.radius, item.end),
  ),
  "\n",
)}
<linearGradient id="accent" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#8B7CF6"/><stop offset="0.25" stop-color="#5DADE2"/><stop offset="0.5" stop-color="#2DD4A8"/><stop offset="0.75" stop-color="#FBBF24"/><stop offset="1" stop-color="#E8614D"/></linearGradient>
</defs>
<rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="#FFFFFF"/>
${Arr.join(
  Arr.map(
    FIELDS,
    (item) =>
      `<ellipse cx="${item.center[0]}" cy="${item.center[1]}" rx="${Math.round(item.radius * item.end * OG_WIDTH * 10) / 10}" ry="${Math.round(item.radius * item.end * OG_HEIGHT * 10) / 10}" fill="url(#${item.id})"/>`,
  ),
  "\n",
)}
<path d="${GRID_PATH}" fill="none" stroke="#0F172A" stroke-opacity="0.03" stroke-width="0.5"/>
<rect width="${OG_WIDTH}" height="4" fill="url(#accent)"/>`;

const radarGroup = (model: OgModel, texts: RenderTexts, color: string): string => {
  const radar = radarOf(model.categories);
  const grid = Arr.join(
    Arr.map(
      radar.gridLevels,
      (level) =>
        `<polygon points="${level.points}" fill="none" stroke="#0F172A" stroke-opacity="${level.level === 100 ? "0.12" : "0.06"}" stroke-width="${level.level === 100 ? "1.5" : "1"}"/>`,
    ),
    "",
  );
  const axes = Arr.join(
    Arr.map(
      radar.axisLines,
      (point) =>
        `<line x1="${radar.cx}" y1="${radar.cy}" x2="${point.x}" y2="${point.y}" stroke="#0F172A" stroke-opacity="0.06" stroke-dasharray="4 4"/>`,
    ),
    "",
  );
  const polygon =
    radar.scorePoints.length === 0
      ? ""
      : `<polygon points="${radar.scorePolygon}" fill="${color}" fill-opacity="0.14" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>${Arr.join(
          Arr.map(
            radar.scorePoints,
            (point) =>
              `<circle cx="${point.x}" cy="${point.y}" r="5" fill="${point.color}" stroke="#FFFFFF" stroke-width="2"/>`,
          ),
          "",
        )}`;
  const labels = Arr.join(
    Arr.map(
      radar.labels,
      (label) =>
        `<text x="${label.x}" y="${label.y - 4}" text-anchor="${label.anchor}" fill="${label.color}" font-size="15" font-weight="700">${e(texts.categoryShort[label.key])}</text><text x="${label.x}" y="${label.y + 14}" text-anchor="${label.anchor}" fill="#0F172A" fill-opacity="0.45" font-size="13" font-weight="500">${label.percentage === null ? e(texts.notAvailable) : `${label.percentage}%`}</text>`,
    ),
    "",
  );
  return `<g transform="translate(30 70)">${grid}${axes}${polygon}${labels}</g>`;
};

const scoreBlock = (model: OgModel, texts: RenderTexts, color: string): string => {
  if (model.score === null || model.grade === null) {
    return `<text x="580" y="290" fill="${color}" font-size="44" font-weight="700">${e(texts.scoreUnavailable)}</text>`;
  }
  const digits = String(model.score);
  const numberWidth = textWidth(digits, 128, "dm-sans") - (digits.length - 1) * 4;
  const metaX = Math.round(580 + numberWidth + 24);
  return `<text x="580" y="310" fill="${color}" font-size="128" font-weight="700" letter-spacing="-4">${digits}</text>
<rect x="${metaX}" y="214" width="2" height="88" fill="#0F172A" fill-opacity="0.08"/>
<text x="${metaX + 26}" y="238" fill="#0F172A" fill-opacity="0.45" font-size="20" font-weight="500">${e(texts.outOf100)}</text>
<rect x="${metaX + 26}" y="252" width="64" height="64" rx="16" fill="${color}" fill-opacity="0.06" stroke="${color}" stroke-opacity="0.35" stroke-width="2"/>
<text x="${metaX + 58}" y="296" text-anchor="middle" fill="${color}" font-size="32" font-weight="700">${e(model.grade)}</text>`;
};

const categoryRows = (model: OgModel, texts: RenderTexts): string =>
  Arr.join(
    Arr.map(CATEGORY_ORDER, (id, index) => {
      const y = 370 + index * 34;
      const value = model.categories[id];
      const bar =
        value === null
          ? ""
          : `<rect x="760" y="${y - 9}" width="250" height="8" rx="4" fill="#0F172A" fill-opacity="0.06"/><rect x="760" y="${y - 9}" width="${Math.round((250 * Math.min(Math.max(value, 0), 100)) / 100)}" height="8" rx="4" fill="${categoryHex[id]}"/>`;
      return `<circle cx="586" cy="${y - 5}" r="5" fill="${categoryHex[id]}"/><text x="602" y="${y}" fill="#0F172A" fill-opacity="0.7" font-size="17" font-weight="500">${e(texts.categoryShort[id])}</text>${bar}<text x="1120" y="${y}" text-anchor="end" fill="${value === null ? "#625D55" : categoryHex[id]}" font-size="17" font-weight="700">${value === null ? e(texts.notAvailable) : value}</text>`;
    }),
    "",
  );

/** The SVG of the OG image of one scan. */
export const ogCardSvg = (model: OgModel, texts: RenderTexts): string => {
  const color = scoreHex(model.score);
  return ogFrame({
    domain: model.domain,
    font: "dm-sans",
    subtitle: model.headlineCategory ?? texts.coverage,
    left: radarGroup(model, texts, color),
    right: scoreBlock(model, texts, color) + categoryRows(model, texts),
  });
};

/** The parts of a card inside the shared frame. */
export interface OgFrameParts {
  /** The domain, already cleaned by `plainText`. */
  readonly domain: string;
  /** The font of the domain and the brand name: DM Sans (v3) or Archivo (4.0). */
  readonly font: OgFont;
  readonly subtitle: string;
  /** The SVG of the left half. */
  readonly left: string;
  /** The SVG inside the card, below the subtitle. */
  readonly right: string;
}

/** The frame of each card: the background, the card with the domain and the subtitle, and the brand. */
export const ogFrame = (parts: OgFrameParts): string => {
  const domain = fitDomain(parts.domain, parts.font);
  const family = parts.font === "archivo" ? ` font-family="${DISPLAY_FAMILY}"` : "";
  // The card loads Archivo at 700 and 800, and DM Sans at 500 and 700.
  const weight = parts.font === "archivo" ? "800" : "700";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" font-family="${OG_FONT_FAMILY}">
${OG_BACKGROUND}
${parts.left}
<rect x="540" y="60" width="620" height="500" rx="24" fill="#FFFFFF" stroke="#0F172A" stroke-opacity="0.08"/>
<text x="580" y="128" fill="#0F172A"${family} font-size="${domain.size}" font-weight="${weight}" letter-spacing="${DOMAIN_TRACKING}">${e(domain.text)}</text>
<text x="580" y="166" fill="#0F172A" fill-opacity="0.45" font-size="16" font-weight="500" letter-spacing="3">${e(Str.toUpperCase(parts.subtitle))}</text>
${parts.right}
<rect x="430" y="597" width="60" height="1" fill="#0F172A" fill-opacity="0.1"/><rect x="742" y="597" width="60" height="1" fill="#0F172A" fill-opacity="0.1"/>
<svg x="506" y="586" width="38" height="23" viewBox="${LOGO_VIEW_BOX}">${Arr.join(
    Arr.map(LOGO_PATHS, (path) => `<path fill="${path.fill}" d="${path.d}"/>`),
    "",
  )}</svg>
<text x="552" y="604" fill="#0F172A" fill-opacity="0.6"${family} font-size="18" font-weight="700" letter-spacing="0.5">IsAgentReady<tspan fill="#2DD4A8">.</tspan>com</text>
</svg>
`;
};
