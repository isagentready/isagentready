/**
 * The Grade Panel layout of every OG card as SVG, 1200 by 630 units. A white
 * panel holds the brand, the domain and the detail of the report. A panel in
 * the color of the grade holds the grade, the score and a caption, so the
 * color itself tells the result in a feed.
 *
 * - The SVG references nothing: no `<image>`, no `href`, no external font. The
 *   renderer gets the font files as bytes and loads no system font.
 * - Each text passes `escapeMarkup` here. No text becomes a color, a URL or an
 *   attribute.
 * - The two panels share their baselines: the domain with the score, and the
 *   last line of the detail with the caption.
 * - No text is smaller than `OG_MIN_TEXT`.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { LOGO_PATHS, LOGO_VIEW_BOX } from "./logo.ts";
import { GRADE_PANEL_INK, GRADE_PANEL_MUTED, GRADE_PANEL_WHITE, gradePanelHex } from "./palette.ts";
import type { Tone } from "./report-v4-model.ts";
import { escapeMarkup } from "./text.ts";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
/** The PNG has twice the size of the SVG: the pixel density of the production image. */
const OG_SCALE = 2;
export const OG_PIXEL_WIDTH = OG_WIDTH * OG_SCALE;
export const OG_PIXEL_HEIGHT = OG_HEIGHT * OG_SCALE;

/** The font family of the labels and the sentences. The renderer must load this family. */
export const OG_FONT_FAMILY = "DM Sans";
/** The font family of the brand, the domain, the values, the score and the grade. */
export const DISPLAY_FAMILY = "Archivo";

/**
 * The smallest text size of the card, in SVG units: 4 % of the card height.
 * At a thumbnail of 500 pixels wide this is about 10 pixels.
 */
export const OG_MIN_TEXT = Math.ceil(OG_HEIGHT * 0.04);

/**
 * The advance width of each character of DM Sans Medium, in em
 * (`fonts/DMSans-Medium.ttf`, 1000 units per em). A test reads the same values
 * from the file. A character outside the table counts as the widest.
 */
export const DM_SANS_MEDIUM_ADVANCE: Readonly<Record<string, number>> = {
  "0": 0.69,
  "1": 0.328,
  "2": 0.576,
  "3": 0.595,
  "4": 0.621,
  "5": 0.613,
  "6": 0.63,
  "7": 0.535,
  "8": 0.616,
  "9": 0.63,
  A: 0.678,
  B: 0.614,
  C: 0.723,
  D: 0.694,
  E: 0.571,
  F: 0.542,
  G: 0.764,
  H: 0.691,
  I: 0.246,
  J: 0.514,
  K: 0.606,
  L: 0.537,
  M: 0.855,
  N: 0.703,
  O: 0.777,
  P: 0.591,
  Q: 0.777,
  R: 0.605,
  S: 0.588,
  T: 0.572,
  U: 0.664,
  V: 0.681,
  W: 0.984,
  X: 0.624,
  Y: 0.597,
  Z: 0.553,
  a: 0.557,
  b: 0.635,
  c: 0.583,
  d: 0.636,
  e: 0.579,
  f: 0.35,
  g: 0.57,
  h: 0.589,
  i: 0.251,
  j: 0.253,
  k: 0.527,
  l: 0.237,
  m: 0.907,
  n: 0.588,
  o: 0.598,
  p: 0.635,
  q: 0.636,
  r: 0.382,
  s: 0.511,
  t: 0.405,
  u: 0.587,
  v: 0.539,
  w: 0.781,
  x: 0.52,
  y: 0.571,
  z: 0.468,
  ë: 0.579,
  é: 0.579,
  ï: 0.237,
  ö: 0.598,
  ü: 0.587,
  ".": 0.215,
  ",": 0.202,
  "-": 0.552,
  "/": 0.403,
  " ": 0.256,
  ":": 0.219,
  "(": 0.383,
  ")": 0.383,
  "…": 0.604,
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
  "+": 0.649,
  "?": 0.612,
};

type OgFont = "dm-sans" | "archivo";

const ADVANCES: Readonly<Record<OgFont, Readonly<Record<string, number>>>> = {
  "dm-sans": DM_SANS_MEDIUM_ADVANCE,
  archivo: ARCHIVO_EXTRABOLD_ADVANCE,
};
const WIDEST = 1.15;

/** A text style: the font and the letter spacing in em. */
interface TextStyle {
  readonly font: OgFont;
  readonly tracking: number;
}

const BRAND: TextStyle = { font: "archivo", tracking: -0.01 };
const DOMAIN: TextStyle = { font: "archivo", tracking: -0.025 };
const STEP_NUMBER: TextStyle = { font: "archivo", tracking: -0.03 };
const STEP_WORD: TextStyle = { font: "archivo", tracking: -0.02 };
const GRADE: TextStyle = { font: "archivo", tracking: -0.02 };
const SCORE: TextStyle = { font: "archivo", tracking: -0.05 };
const OUTCOME: TextStyle = { font: "archivo", tracking: -0.025 };
const BODY: TextStyle = { font: "dm-sans", tracking: -0.02 };

const PANEL_WIDTH = 420;
const PANEL_X = OG_WIDTH - PANEL_WIDTH;
const SITE_LEFT = 64;
/** The inner width of the white panel. */
export const SITE_INNER_WIDTH = PANEL_X - SITE_LEFT - 56;
const PANEL_PADDING = 52;
const PANEL_LEFT = PANEL_X + PANEL_PADDING;
/** The inner width of the grade panel. */
export const PANEL_INNER_WIDTH = PANEL_WIDTH - PANEL_PADDING * 2;

/** The three baselines that the two panels share. */
const TOP_BASELINE = 100;
const MIDDLE_BASELINE = 387;
const BOTTOM_BASELINE = 560;

const STEP_COLUMN = 165;
const STEP_LABEL_BASELINE = 484;
const SENTENCE_LINE = 56;
const OUTCOME_LINE = 56;
const CAPTION_LINE = 44;
const DOMAIN_LINE_RATIO = 1.12;

const DOMAIN_ONE_LINE_SIZES = [104, 96, 88, 80, 72, 64];
const DOMAIN_TWO_LINE_SIZES = [60, 56, 52, 48, 44];
const DOMAIN_SMALLEST = 44;
/** More characters than two lines at the smallest size can hold. */
const DOMAIN_TAIL = 120;

const px = (value: number): number => Math.round(value * 100) / 100;

/** The width of a text in SVG units at a size. */
const textWidth = (text: string, size: number, style: TextStyle): number =>
  Arr.reduce(
    Arr.fromIterable(text),
    0,
    (total, character) =>
      total + ((ADVANCES[style.font][character] ?? WIDEST) + style.tracking) * size,
  );

interface FittedLines {
  readonly size: number;
  readonly lines: ReadonlyArray<string>;
}

/**
 * Splits a domain after a dot or a hyphen, with the longest first line that
 * fits. `null` when it has no such place, or when the second line is too wide.
 */
const twoLines = (domain: string, size: number): ReadonlyArray<string> | null => {
  const characters = Arr.fromIterable(domain);
  for (let end = characters.length - 1; end > 0; end -= 1) {
    const last = characters[end - 1];
    if (last !== "." && last !== "-") {
      continue;
    }
    const first = Arr.join(Arr.take(characters, end), "");
    if (textWidth(first, size, DOMAIN) <= SITE_INNER_WIDTH) {
      const second = Arr.join(Arr.drop(characters, end), "");
      return textWidth(second, size, DOMAIN) <= SITE_INNER_WIDTH ? [first, second] : null;
    }
  }
  return null;
};

/**
 * The domain on one line at the largest size that fits, or else on two lines.
 * A longer domain loses its start: the end names the site.
 */
export const fitDomain = (domain: string): FittedLines => {
  for (const size of DOMAIN_ONE_LINE_SIZES) {
    if (textWidth(domain, size, DOMAIN) <= SITE_INNER_WIDTH) {
      return { size, lines: [domain] };
    }
  }
  for (const size of DOMAIN_TWO_LINE_SIZES) {
    const lines = twoLines(domain, size);
    if (lines !== null) {
      return { size, lines };
    }
  }
  const size = DOMAIN_SMALLEST;
  const characters = Arr.fromIterable(domain);
  for (
    let start = Math.max(1, characters.length - DOMAIN_TAIL);
    start < characters.length;
    start += 1
  ) {
    const rest = `…${Arr.join(Arr.drop(characters, start), "")}`;
    const lines = textWidth(rest, size, DOMAIN) <= SITE_INNER_WIDTH ? [rest] : twoLines(rest, size);
    if (lines !== null) {
      return { size, lines };
    }
  }
  return { size, lines: ["…"] };
};

const wrapWords = (
  text: string,
  size: number,
  maxWidth: number,
  style: TextStyle,
): ReadonlyArray<string> =>
  Arr.reduce(Str.split(" ")(text), Arr.empty<string>(), (lines, word) => {
    const current = lines.at(-1);
    const candidate = `${current} ${word}`;
    return current !== undefined && textWidth(candidate, size, style) <= maxWidth
      ? [...Arr.dropRight(lines, 1), candidate]
      : [...lines, word];
  });

/**
 * The texts at the largest size that fits the width and the number of lines.
 * Each text starts a line and wraps at a space.
 */
const fitLines = (
  texts: ReadonlyArray<string>,
  sizes: Arr.NonEmptyReadonlyArray<number>,
  box: { readonly width: number; readonly lines: number },
  style: TextStyle,
): FittedLines => {
  const at = (size: number): FittedLines => ({
    size,
    lines: Arr.flatMap(texts, (text) => wrapWords(text, size, box.width, style)),
  });
  for (const size of sizes) {
    const fitted = at(size);
    if (
      fitted.lines.length <= box.lines &&
      Arr.every(fitted.lines, (line) => textWidth(line, size, style) <= box.width)
    ) {
      return fitted;
    }
  }
  return at(Arr.lastNonEmpty(sizes));
};

interface TextElement {
  readonly part: string;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly style: TextStyle;
  readonly fill: string;
  readonly text: string;
}

const textElement = (element: TextElement): string => {
  const { style, size } = element;
  const font =
    style.font === "archivo"
      ? `font-family="${DISPLAY_FAMILY}" font-size="${size}" font-weight="800"`
      : `font-family="${OG_FONT_FAMILY}" font-size="${size}" font-weight="500"`;
  return `<text data-part="${element.part}" x="${element.x}" y="${px(element.y)}" fill="${element.fill}" ${font} letter-spacing="${px(style.tracking * size)}">${escapeMarkup(element.text)}</text>`;
};

/** Lines of text with the last line on the baseline `bottom`. */
const textBlock = (
  fitted: FittedLines,
  lineHeight: number,
  element: Omit<TextElement, "y" | "size" | "text"> & { readonly bottom: number },
): string =>
  Arr.join(
    Arr.map(fitted.lines, (text, index) =>
      textElement({
        ...element,
        y: element.bottom - (fitted.lines.length - 1 - index) * lineHeight,
        size: fitted.size,
        text,
      }),
    ),
    "",
  );

/** One step of the agent: a number from 0 to 100, or a word. */
export interface PanelStep {
  readonly label: string;
  readonly value: string;
  readonly tone: Tone;
}

/** The detail below the domain: the steps of the agent, or sentences that each start a line. */
export type PanelDetail =
  | { readonly _tag: "Steps"; readonly steps: ReadonlyArray<PanelStep> }
  | { readonly _tag: "Sentences"; readonly sentences: ReadonlyArray<string> };

/** The large text of the grade panel: a score, or words for a report without a score. */
export type PanelResult =
  | { readonly _tag: "Score"; readonly score: number }
  | { readonly _tag: "Words"; readonly text: string };

/** The content of a card. The caller cleans each text with `plainText`. */
export interface PanelCard {
  readonly brand: string;
  readonly domain: string;
  readonly detail: PanelDetail;
  /** The tone of the grade panel. */
  readonly tone: Tone;
  readonly grade: string;
  readonly result: PanelResult;
  /** Each text starts a line. */
  readonly caption: ReadonlyArray<string>;
}

const brandBlock = (name: string): string =>
  `<svg data-part="logo" x="${SITE_LEFT}" y="61" width="80" height="48" viewBox="${LOGO_VIEW_BOX}">${Arr.join(
    Arr.map(LOGO_PATHS, (path) => `<path fill="${path.fill}" d="${path.d}"/>`),
    "",
  )}</svg>${textElement({ part: "brand", x: SITE_LEFT + 94, y: TOP_BASELINE, size: 44, style: BRAND, fill: GRADE_PANEL_INK, text: name })}`;

const domainBlock = (domain: string): string => {
  const fitted = fitDomain(domain);
  return textBlock(fitted, Math.round(fitted.size * DOMAIN_LINE_RATIO), {
    part: "domain",
    x: SITE_LEFT,
    bottom: MIDDLE_BASELINE,
    style: DOMAIN,
    fill: GRADE_PANEL_INK,
  });
};

/** A value of at most three characters is large: "100", "Yes" and "n/a" fit a column. */
const stepBlock = (step: PanelStep, index: number): string => {
  const x = SITE_LEFT + index * STEP_COLUMN;
  const large = step.value.length <= 3;
  return `<g data-part="step">${textElement({ part: "step-label", x, y: STEP_LABEL_BASELINE, size: 36, style: BODY, fill: GRADE_PANEL_MUTED, text: step.label })}${textElement({ part: "step-value", x, y: BOTTOM_BASELINE, size: large ? 76 : 32, style: large ? STEP_NUMBER : STEP_WORD, fill: gradePanelHex[step.tone], text: step.value })}</g>`;
};

const detailBlock = (detail: PanelDetail): string =>
  detail._tag === "Steps"
    ? Arr.join(Arr.map(detail.steps, stepBlock), "")
    : textBlock(
        fitLines(detail.sentences, [40, 36, 32], { width: SITE_INNER_WIDTH, lines: 2 }, BODY),
        SENTENCE_LINE,
        {
          part: "sentence",
          x: SITE_LEFT,
          bottom: BOTTOM_BASELINE,
          style: BODY,
          fill: GRADE_PANEL_MUTED,
        },
      );

const resultBlock = (result: PanelResult): string => {
  const place = { x: PANEL_LEFT, bottom: MIDDLE_BASELINE, fill: GRADE_PANEL_WHITE };
  if (result._tag === "Words") {
    return textBlock(
      fitLines(
        [result.text],
        [50, 46, 42, 38, 34],
        { width: PANEL_INNER_WIDTH, lines: 3 },
        OUTCOME,
      ),
      OUTCOME_LINE,
      { ...place, part: "outcome", style: OUTCOME },
    );
  }
  const score = String(result.score);
  return textBlock({ size: score.length > 2 ? 180 : 248, lines: [score] }, 0, {
    ...place,
    part: "score",
    style: SCORE,
  });
};

const gradePanel = (card: PanelCard): string => {
  const place = { x: PANEL_LEFT, fill: GRADE_PANEL_WHITE };
  const grade = textBlock(
    fitLines([card.grade], [60, 54, 48, 42, 36], { width: PANEL_INNER_WIDTH, lines: 1 }, GRADE),
    0,
    { ...place, part: "grade-label", bottom: TOP_BASELINE, style: GRADE },
  );
  const caption = textBlock(
    fitLines(card.caption, [36, 32, 28], { width: PANEL_INNER_WIDTH, lines: 3 }, BODY),
    CAPTION_LINE,
    { ...place, part: "caption", bottom: BOTTOM_BASELINE, style: BODY },
  );
  return `<rect data-part="grade-panel" x="${PANEL_X}" y="0" width="${PANEL_WIDTH}" height="${OG_HEIGHT}" fill="${gradePanelHex[card.tone]}"/>${grade}${resultBlock(card.result)}${caption}`;
};

/** The SVG of a card. The output depends only on the input. */
export const panelCardSvg = (card: PanelCard): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" font-family="${OG_FONT_FAMILY}">
<rect data-part="left-panel" x="0" y="0" width="${PANEL_X}" height="${OG_HEIGHT}" fill="${GRADE_PANEL_WHITE}"/>
${brandBlock(card.brand)}${domainBlock(card.domain)}${detailBlock(card.detail)}
${gradePanel(card)}
</svg>
`;
