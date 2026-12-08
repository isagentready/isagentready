/**
 * The OG image of a report 4.0 (methodology `2027-01`) as SVG: the journey
 * tiles of the result view. A social platform shows the card as a thumbnail
 * of about 500 pixels wide, so the card holds only large parts: the domain,
 * the score with the grade, and one tile per step of the agent (Get in, Find,
 * Read, Act) with one large value. No text is smaller than `OG_MIN_TEXT`.
 *
 * - Every value comes from `reportV4Model`, which bounds and cleans the text.
 *   Each value passes `escapeMarkup` here. No value of the report becomes a
 *   color, a URL or an attribute other than text.
 * - Each text uses a family that the renderer loads: Archivo for the
 *   large parts, DM Sans for the reason line of a not-measurable scan.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { LOGO_PATHS, LOGO_VIEW_BOX } from "./logo.ts";
import {
  DISPLAY_FAMILY,
  fitText,
  OG_BACKGROUND,
  OG_FONT_FAMILY,
  OG_HEIGHT,
  OG_WIDTH,
  textWidth,
} from "./og-card.ts";
import { INK_HEX, toneHex } from "./palette.ts";
import {
  type AccessReason,
  type JourneyStep,
  journeySteps,
  type ReportV4Model,
  stepValue,
  type Tone,
  unscoredHeading,
} from "./report-v4-model.ts";
import { escapeMarkup } from "./text.ts";
import type { RenderTexts } from "./texts.ts";

const e = escapeMarkup;
const MUTED = "#0F172A";

/**
 * The smallest text size of the card, in SVG units: 4 % of the card height.
 * At a thumbnail of 500 pixels wide this is about 10 pixels.
 */
export const OG_MIN_TEXT = Math.ceil(OG_HEIGHT * 0.04);

const CARD = { x: 48, y: 40, width: 1104, height: 500 } as const;
const LEFT = 96;
const RIGHT = 1104;

const BRAND = "IsAgentReady.com";

/** The logo and the brand name, centered under the card, with a line at each side. */
const brand = (): string => {
  const logoWidth = 50;
  const group = logoWidth + 8 + textWidth(BRAND, 28, "archivo", 0.5);
  const start = Math.round(OG_WIDTH / 2 - group / 2);
  const end = Math.round(start + group);
  return `<rect x="${start - 80}" y="590" width="60" height="1.5" fill="${INK_HEX}" fill-opacity="0.12"/><rect x="${end + 20}" y="590" width="60" height="1.5" fill="${INK_HEX}" fill-opacity="0.12"/><svg x="${start}" y="572" width="${logoWidth}" height="30" viewBox="${LOGO_VIEW_BOX}">${Arr.join(
    Arr.map(LOGO_PATHS, (path) => `<path fill="${path.fill}" d="${path.d}"/>`),
    "",
  )}</svg><text x="${start + logoWidth + 8}" y="600" fill="${INK_HEX}" fill-opacity="0.7" font-family="${DISPLAY_FAMILY}" font-size="28" font-weight="700" letter-spacing="0.5">IsAgentReady<tspan fill="#2DD4A8">.</tspan>com</text>`;
};

const frame = (content: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" font-family="${OG_FONT_FAMILY}">
${OG_BACKGROUND}
<rect x="${CARD.x}" y="${CARD.y}" width="${CARD.width}" height="${CARD.height}" rx="28" fill="#FFFFFF" stroke="${INK_HEX}" stroke-opacity="0.08"/>
${content}
${brand()}
</svg>
`;

const domainText = (domain: string, x: number, y: number, maxWidth: number): string => {
  const fitted = fitText(Str.toUpperCase(domain), {
    sizes: [56, 50, 44, 38, 32, 28],
    maxWidth,
    font: "archivo",
    tracking: 0.5,
  });
  return `<text x="${x}" y="${y}" fill="${INK_HEX}" font-family="${DISPLAY_FAMILY}" font-size="${fitted.size}" font-weight="800" letter-spacing="0.5">${e(fitted.text)}</text>`;
};

/**
 * The name of a category headline under the domain, so the score next to it
 * does not read as the site score. A site headline has no line.
 */
const headlineLabel = (model: ReportV4Model, maxWidth: number): string => {
  if (model.headline._tag === "Site" || model.headline.label === "") {
    return "";
  }
  const fitted = fitText(model.headline.label, {
    sizes: [30, 28, OG_MIN_TEXT],
    maxWidth,
    font: "archivo",
  });
  return `<text data-part="headline-label" x="${LEFT}" y="196" fill="${MUTED}" fill-opacity="0.7" font-family="${DISPLAY_FAMILY}" font-size="${fitted.size}" font-weight="700">${e(fitted.text)}</text>`;
};

/** A check mark, a cross or a dash in a circle, drawn as shapes. */
const mark = (
  kind: "check" | "cross" | "dash",
  cx: number,
  cy: number,
  r: number,
  tone: Tone,
): string => {
  const color = toneHex[tone].text;
  const k = r * 0.42;
  const shapes: Readonly<Record<typeof kind, string>> = {
    check: `<path d="M${cx - k} ${cy + 0.05 * r}l${k * 0.75} ${k * 0.75} ${k * 1.35}-${k * 1.45}" fill="none" stroke="${color}" stroke-width="${r * 0.16}" stroke-linecap="round" stroke-linejoin="round"/>`,
    cross: `<path d="M${cx - k} ${cy - k}l${2 * k} ${2 * k}M${cx + k} ${cy - k}l-${2 * k} ${2 * k}" fill="none" stroke="${color}" stroke-width="${r * 0.16}" stroke-linecap="round"/>`,
    dash: `<path d="M${cx - k} ${cy}h${2 * k}" fill="none" stroke="${color}" stroke-width="${r * 0.16}" stroke-linecap="round"/>`,
  };
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${toneHex[tone].vivid}" fill-opacity="0.16"/>${shapes[kind]}`;
};

const BADGE = 104;
const SCORE_SIZE = 132;
const SLASH = "/100";

/** The left edge of the score and the left edge of "/100", right-aligned at the card edge. */
const scoreLayout = (score: number): { readonly numberX: number; readonly slashX: number } => {
  const digits = String(score);
  const slashX = RIGHT - BADGE - 26 - textWidth(SLASH, 30, "archivo");
  return {
    numberX: slashX - 10 - (textWidth(digits, SCORE_SIZE, "archivo") - (digits.length - 1) * 3),
    slashX,
  };
};

/** The score, "/100" and the grade badge. */
const scoreGroup = (model: ReportV4Model, score: number, grade: string): string => {
  const tone = toneHex[model.tone];
  const { numberX, slashX } = scoreLayout(score);
  const badgeX = RIGHT - BADGE;
  return `<text data-part="score" x="${Math.round(numberX)}" y="168" fill="${tone.vivid}" font-family="${DISPLAY_FAMILY}" font-size="${SCORE_SIZE}" font-weight="800" letter-spacing="-3">${score}</text><text x="${Math.round(slashX)}" y="168" fill="${MUTED}" fill-opacity="0.4" font-family="${DISPLAY_FAMILY}" font-size="30" font-weight="800">${SLASH}</text><rect data-part="grade" x="${badgeX}" y="66" width="${BADGE}" height="${BADGE}" rx="26" fill="${tone.bg}" stroke="${tone.vivid}" stroke-opacity="0.55" stroke-width="2.5"/><text x="${badgeX + BADGE / 2}" y="${66 + BADGE * 0.7}" text-anchor="middle" fill="${tone.text}" font-family="${DISPLAY_FAMILY}" font-size="64" font-weight="800">${e(grade)}</text>`;
};

const TILE = { y: 214, height: 294, gap: 16 } as const;
const TILE_WIDTH = (RIGHT - LEFT - TILE.gap * 3) / 4;
const tileX = (index: number): number => LEFT + index * (TILE_WIDTH + TILE.gap);

/** The inner width of a tile: the space of its label and its value. */
export const TILE_INNER_WIDTH = TILE_WIDTH - 52;

const tile = (index: number, label: string, tone: Tone, body: string): string => {
  const x = tileX(index);
  const fitted = fitText(label, {
    sizes: [38, 34, 30, 28, 26],
    maxWidth: TILE_INNER_WIDTH,
    font: "archivo",
  });
  return `<g data-part="step"><rect x="${x}" y="${TILE.y}" width="${TILE_WIDTH}" height="${TILE.height}" rx="24" fill="#F6F4F1"/><rect x="${x + 24}" y="${TILE.y}" width="${TILE_WIDTH - 48}" height="8" rx="4" fill="${toneHex[tone].vivid}"/><text data-part="step-label" x="${x + 26}" y="${TILE.y + 78}" fill="${INK_HEX}" font-family="${DISPLAY_FAMILY}" font-size="${fitted.size}" font-weight="700">${e(fitted.text)}</text>${body}</g>`;
};

const valueTile = (index: number, step: JourneyStep, texts: RenderTexts): string => {
  const fitted = fitText(stepValue(step, texts.notAvailable), {
    sizes: [104, 92, 80, 68, 58, 48, 40],
    maxWidth: TILE_INNER_WIDTH,
    font: "archivo",
    tracking: -1,
  });
  return tile(
    index,
    texts.v4.stepLabel[step.id],
    step.tone,
    `<text data-part="step-value" x="${tileX(index) + 26}" y="${TILE.y + 236}" fill="${toneHex[step.tone].text}" font-family="${DISPLAY_FAMILY}" font-size="${fitted.size}" font-weight="800" letter-spacing="-1">${e(fitted.text)}</text>`,
  );
};

const GATE_MARK = {
  passed: { kind: "check", tone: "high" },
  failed: { kind: "cross", tone: "low" },
  unknown: { kind: "dash", tone: "none" },
} as const;

const gateTile = (model: ReportV4Model, texts: RenderTexts): string => {
  const state =
    model.gate.passed === true
      ? GATE_MARK.passed
      : model.gate.passed === false
        ? GATE_MARK.failed
        : GATE_MARK.unknown;
  return tile(
    0,
    texts.v4.stepLabel.get_in,
    state.tone,
    mark(state.kind, tileX(0) + 82, TILE.y + 196, 52, state.tone),
  );
};

const journeyTiles = (model: ReportV4Model, texts: RenderTexts): string =>
  `${gateTile(model, texts)}${Arr.join(
    Arr.map(journeySteps(model), (step, index) => valueTile(index + 1, step, texts)),
    "",
  )}`;

/** The heading of a scan without a score, at the largest size that fits. */
const heading = (
  text: string,
  position: { readonly x: number; readonly y: number; readonly anchor: "start" | "end" },
  maxWidth: number,
  color: string,
  sizes: ReadonlyArray<number>,
): string => {
  const fitted = fitText(text, { sizes, maxWidth, font: "archivo" });
  return `<text data-part="outcome" x="${position.x}" y="${position.y}" text-anchor="${position.anchor}" fill="${color}" font-family="${DISPLAY_FAMILY}" font-size="${fitted.size}" font-weight="800">${e(fitted.text)}</text>`;
};

const shield = (cx: number, cy: number): string => {
  const tone = toneHex.low;
  return `<circle cx="${cx}" cy="${cy}" r="150" fill="${tone.bg}"/><circle cx="${cx}" cy="${cy}" r="100" fill="${tone.vivid}" fill-opacity="0.16"/><path d="M${cx} ${cy - 62}l50 19v37c0 32-21 54-50 66c-29-12-50-34-50-66v-37z" fill="${tone.bg}" stroke="${tone.text}" stroke-width="8" stroke-linejoin="round"/><path d="M${cx} ${cy - 32}v34" stroke="${tone.text}" stroke-width="9" stroke-linecap="round"/><circle cx="${cx}" cy="${cy + 22}" r="6" fill="${tone.text}"/>`;
};

const notMeasurable = (model: ReportV4Model, texts: RenderTexts, reason: AccessReason): string => {
  const x = 520;
  const width = RIGHT - x;
  return frame(
    `${shield(290, 290)}${domainText(model.domain, x, 214, width)}${heading(texts.notMeasurable, { x, y: 318, anchor: "start" }, width, toneHex.low.text, [84, 76, 68, 60, 52, 44])}${mark("cross", x + 22, 382, 22, "low")}<text data-part="reason" x="${x + 60}" y="394" fill="${toneHex.low.text}" font-size="34" font-weight="700">${e(texts.v4.accessShort[reason])}</text>`,
  );
};

/** The SVG of the OG image of a report 4.0. */
export const ogCardV4 = (model: ReportV4Model, texts: RenderTexts): string => {
  const outcome = model.outcome;
  switch (outcome._tag) {
    case "NotMeasurable":
      return notMeasurable(model, texts, outcome.reason);
    case "Scored":
      return frame(
        `${domainText(model.domain, LEFT, 150, scoreLayout(outcome.score).numberX - 40 - LEFT)}${headlineLabel(model, scoreLayout(outcome.score).numberX - 40 - LEFT)}${scoreGroup(model, outcome.score, outcome.grade)}${journeyTiles(model, texts)}`,
      );
    case "Incomplete":
      return frame(
        `${domainText(model.domain, LEFT, 150, 560)}${headlineLabel(model, 560)}${heading(unscoredHeading(model, texts), { x: RIGHT, y: 150, anchor: "end" }, 400, toneHex.none.text, [44, 38, 32, 28])}${journeyTiles(model, texts)}`,
      );
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};
