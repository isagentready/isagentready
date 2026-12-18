/**
 * The OG image of a report 4.0 (methodology 2027-01) as SVG: the Grade Panel
 * layout. A white left panel holds the brand, the domain and the four steps
 * of the agent (Get in, Find, Read, Act). A full bleed panel on the right
 * holds the grade and the score in the solid color of the grade band, so the
 * color itself tells the result in a feed.
 *
 * - Every value comes from `reportV4Model`, which bounds and cleans the text.
 *   Each value passes `escapeMarkup` here. No value of the report becomes a
 *   color, a URL or an attribute other than text.
 * - Each text uses a family that the renderer loads: Archivo for the large
 *   parts and the grade, DM Sans for the step labels and the caption. No text
 *   is smaller than `OG_MIN_TEXT`.
 * - The panel colors come from `gradePanelHex`, the WCAG AA grade text tokens
 *   of the design system: white text passes 4.5:1 on each of them.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { LOGO_PATHS, LOGO_VIEW_BOX } from "./logo.ts";
import {
  DISPLAY_FAMILY,
  fitText,
  OG_FONT_FAMILY,
  OG_HEIGHT,
  OG_WIDTH,
  textWidth,
} from "./og-card.ts";
import { GRADE_PANEL_INK, GRADE_PANEL_MUTED, GRADE_PANEL_WHITE, gradePanelHex } from "./palette.ts";
import {
  type JourneyStep,
  journeySteps,
  type ReportV4Model,
  type Tone,
  unscoredHeading,
} from "./report-v4-model.ts";
import { escapeMarkup } from "./text.ts";
import type { RenderTexts } from "./texts.ts";

const e = escapeMarkup;

/**
 * The smallest text size of the card, in SVG units: 4 % of the card height.
 * At a thumbnail of 500 pixels wide this is about 10 pixels.
 */
export const OG_MIN_TEXT = Math.ceil(OG_HEIGHT * 0.04);

const GRADE_PANEL_WIDTH = 420;
const GRADE_PANEL_X = OG_WIDTH - GRADE_PANEL_WIDTH;
const LEFT_PADDING_X = 80;
const LEFT_RIGHT_PADDING = 72;
const LEFT_TOP = 64;
const LEFT_BOTTOM = OG_HEIGHT - 60;
const LEFT_INNER_WIDTH = GRADE_PANEL_X - LEFT_PADDING_X - LEFT_RIGHT_PADDING;
const PANEL_PADDING_X = 56;
const PANEL_INNER_LEFT = GRADE_PANEL_X + PANEL_PADDING_X;
const PANEL_INNER_WIDTH = GRADE_PANEL_WIDTH - PANEL_PADDING_X * 2;
const PANEL_TOP = 64;
const PANEL_BOTTOM = OG_HEIGHT - 60;

/** The inner width of the left panel: the space of the journey strip. */
export const TILE_INNER_WIDTH = LEFT_INNER_WIDTH;

const BRAND_SIZE = 44;
const BRAND_LINE = 50;
const DOMAIN_LINE = 96;
const DOMAIN_TRACKING = -0.025;
const DOMAIN_SIZES = [88, 80, 72, 64, 56, 48, 40] as const;
const JOURNEY_LABEL_SIZE = 28;
const JOURNEY_LABEL_LINE = 34;
const JOURNEY_GAP_Y = 8;
const JOURNEY_VALUE_LINE = 50;
const JOURNEY_HEIGHT = JOURNEY_LABEL_LINE + JOURNEY_GAP_Y + JOURNEY_VALUE_LINE;
const JOURNEY_GAPS = [36, 28, 20, 16, 12, 8] as const;
const GRADE_LABEL_LINE = 62;
const SCORE_LINE = 196;
const CAPTION_LINE = 38;
const UNSCORED_LINE = 60;
const UNKNOWN = "Unknown";

const px = (value: number): number => Math.round(value * 100) / 100;

/** The baseline of a line of Archivo text in a fixed line box. */
const archivoBaseline = (top: number, lineHeight: number, size: number): number =>
  top + (lineHeight - size * 1.11) / 2 + size * 0.89;

/** The baseline of a line of DM Sans text in a fixed line box. */
const sansBaseline = (top: number, lineHeight: number, size: number): number =>
  top + (lineHeight - size * 1.2) / 2 + size * 0.96;

const FREE_VERTICAL = LEFT_BOTTOM - LEFT_TOP - BRAND_LINE - DOMAIN_LINE - JOURNEY_HEIGHT;
const BLOCK_GAP = FREE_VERTICAL / 2;
const BRAND_BASELINE = archivoBaseline(LEFT_TOP, BRAND_LINE, BRAND_SIZE);
const DOMAIN_TOP = LEFT_TOP + BRAND_LINE + BLOCK_GAP;
const JOURNEY_TOP = DOMAIN_TOP + DOMAIN_LINE + BLOCK_GAP;
const JOURNEY_LABEL_BASELINE = sansBaseline(JOURNEY_TOP, JOURNEY_LABEL_LINE, JOURNEY_LABEL_SIZE);
const JOURNEY_VALUE_TOP = JOURNEY_TOP + JOURNEY_LABEL_LINE + JOURNEY_GAP_Y;

interface FittedText {
  readonly text: string;
  readonly size: number;
}

interface WrappedText {
  readonly size: number;
  readonly lines: ReadonlyArray<string>;
}

interface JourneyItem {
  readonly label: string;
  readonly value: string;
  readonly tone: Tone;
}

interface JourneyLayout {
  readonly valueSize: number;
  readonly columns: ReadonlyArray<{ readonly x: number; readonly width: number }>;
}

interface LeftPanelParts {
  readonly brand: string;
  readonly domain: string;
  readonly journey: string;
}

const brandName = (model: ReportV4Model): string =>
  model.headline._tag === "Category" ? "WebMCP Audit" : "IsAgentReady.com";

const brandBlock = (name: string): string => {
  const logoWidth = 80;
  const logoHeight = 48;
  const logoX = LEFT_PADDING_X;
  const logoY = LEFT_TOP;
  const paths = Arr.join(
    Arr.map(LOGO_PATHS, (path) => `<path fill="${path.fill}" d="${path.d}"/>`),
    "",
  );
  return `<svg data-part="logo" x="${logoX}" y="${logoY}" width="${logoWidth}" height="${logoHeight}" viewBox="${LOGO_VIEW_BOX}">${paths}</svg><text data-part="brand" x="${logoX + logoWidth + 14}" y="${px(BRAND_BASELINE)}" fill="${GRADE_PANEL_INK}" font-family="${DISPLAY_FAMILY}" font-size="${BRAND_SIZE}" font-weight="800">${e(name)}</text>`;
};

const fitDomainText = (domain: string): FittedText => {
  for (const size of DOMAIN_SIZES) {
    const tracking = DOMAIN_TRACKING * size;
    if (textWidth(domain, size, "archivo", tracking) <= LEFT_INNER_WIDTH) {
      return { text: domain, size };
    }
  }
  const size = DOMAIN_SIZES[DOMAIN_SIZES.length - 1] ?? 40;
  return fitText(domain, {
    sizes: [size],
    maxWidth: LEFT_INNER_WIDTH,
    font: "archivo",
    tracking: DOMAIN_TRACKING * size,
  });
};

const domainBlock = (domain: string): string => {
  const fitted = fitDomainText(domain);
  const tracking = DOMAIN_TRACKING * fitted.size;
  return `<text data-part="domain" x="${LEFT_PADDING_X}" y="${px(archivoBaseline(DOMAIN_TOP, DOMAIN_LINE, fitted.size))}" fill="${GRADE_PANEL_INK}" font-family="${DISPLAY_FAMILY}" font-size="${fitted.size}" font-weight="800" letter-spacing="${px(tracking)}">${e(fitted.text)}</text>`;
};

const gateValue = (passed: boolean | null): string =>
  passed === true ? "Yes" : passed === false ? "No" : UNKNOWN;

const gateTone = (passed: boolean | null): Tone =>
  passed === true ? "high" : passed === false ? "low" : "none";

const stepValueText = (step: JourneyStep, texts: RenderTexts): string => {
  if (step.categories.length === 0) {
    return texts.notAvailable;
  }
  const values = Arr.map(step.categories, (category) =>
    category.percentage === null ? UNKNOWN : String(category.percentage),
  );
  if (Arr.every(values, (value) => value === UNKNOWN)) {
    return UNKNOWN;
  }
  return Arr.join(values, texts.locale === "nl" ? " en " : " and ");
};

const journeyItems = (model: ReportV4Model, texts: RenderTexts): ReadonlyArray<JourneyItem> => [
  {
    label: texts.v4.stepLabel.get_in,
    value: gateValue(model.gate.passed),
    tone: gateTone(model.gate.passed),
  },
  ...Arr.map(journeySteps(model), (step) => ({
    label: texts.v4.stepLabel[step.id],
    value: stepValueText(step, texts),
    tone: step.tone,
  })),
];

const columnsOf = (
  widths: ReadonlyArray<number>,
  gap: number,
): ReadonlyArray<{ readonly x: number; readonly width: number }> => {
  const columns: Array<{ readonly x: number; readonly width: number }> = [];
  let x = LEFT_PADDING_X;
  for (const width of widths) {
    columns.push({ x, width });
    x += width + gap;
  }
  return columns;
};

const fitJourney = (items: ReadonlyArray<JourneyItem>, scored: boolean): JourneyLayout => {
  const sizes = scored ? [44, 40, 36, 32, 28] : [40, 36, 32, 28];
  for (const valueSize of sizes) {
    const widths = Arr.map(items, (item) =>
      Math.max(
        textWidth(item.label, JOURNEY_LABEL_SIZE, "archivo"),
        textWidth(item.value, valueSize, "archivo"),
      ),
    );
    const total = Arr.reduce(widths, 0, (sum, width) => sum + width);
    for (const gap of JOURNEY_GAPS) {
      if (total + gap * Math.max(items.length - 1, 0) <= TILE_INNER_WIDTH) {
        return { valueSize, columns: columnsOf(widths, gap) };
      }
    }
  }
  const valueSize = sizes[sizes.length - 1] ?? 28;
  const widths = Arr.map(items, (item) =>
    Math.max(
      textWidth(item.label, JOURNEY_LABEL_SIZE, "archivo"),
      textWidth(item.value, valueSize, "archivo"),
    ),
  );
  const gap = JOURNEY_GAPS[JOURNEY_GAPS.length - 1] ?? 8;
  return { valueSize, columns: columnsOf(widths, gap) };
};

const journeyBlock = (items: ReadonlyArray<JourneyItem>, layout: JourneyLayout): string =>
  Arr.join(
    Arr.map(items, (item, index) => {
      const column = layout.columns[index];
      if (column === undefined) {
        return "";
      }
      const valueBaseline = archivoBaseline(
        JOURNEY_VALUE_TOP,
        JOURNEY_VALUE_LINE,
        layout.valueSize,
      );
      return `<g data-part="step"><text data-part="step-label" x="${px(column.x)}" y="${px(JOURNEY_LABEL_BASELINE)}" fill="${GRADE_PANEL_MUTED}" font-family="${OG_FONT_FAMILY}" font-size="${JOURNEY_LABEL_SIZE}" font-weight="500">${e(item.label)}</text><text data-part="step-value" x="${px(column.x)}" y="${px(valueBaseline)}" fill="${gradePanelHex[item.tone]}" font-family="${DISPLAY_FAMILY}" font-size="${layout.valueSize}" font-weight="800">${e(item.value)}</text></g>`;
    }),
    "",
  );

const leftPanel = (model: ReportV4Model, texts: RenderTexts): string => {
  const items = journeyItems(model, texts);
  const layout = fitJourney(items, model.outcome._tag === "Scored");
  const parts: LeftPanelParts = {
    brand: brandBlock(brandName(model)),
    domain: domainBlock(model.domain),
    journey: journeyBlock(items, layout),
  };
  return `${parts.brand}${parts.domain}${parts.journey}`;
};

const wrapWords = (text: string, size: number, maxWidth: number): ReadonlyArray<string> => {
  const words = Arr.filter(Str.split(" ")(text), (word) => word !== "");
  if (words.length === 0) {
    return [text];
  }
  const lines: Array<string> = [];
  let current = "";
  for (const word of words) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (current === "" || textWidth(candidate, size, "archivo") <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  return lines;
};

const fitWrapped = (
  segments: ReadonlyArray<string>,
  sizes: ReadonlyArray<number>,
  maxWidth: number,
): WrappedText => {
  for (const size of sizes) {
    const lines = Arr.flatMap(segments, (segment) => wrapWords(segment, size, maxWidth));
    if (Arr.every(lines, (line) => textWidth(line, size, "archivo") <= maxWidth)) {
      return { size, lines };
    }
  }
  const fallbackSize = sizes[sizes.length - 1] ?? OG_MIN_TEXT;
  const fitted = fitText(Arr.join(segments, " "), {
    sizes: [fallbackSize],
    maxWidth,
    font: "archivo",
  });
  return { size: fallbackSize, lines: [fitted.text] };
};

const fitScore = (score: number): FittedText => {
  const text = String(score);
  const sizes = [236, 220, 204, 190, 176, 164, 150, 140];
  for (const size of sizes) {
    if (textWidth(text, size, "archivo", -0.05 * size) <= PANEL_INNER_WIDTH) {
      return { text, size };
    }
  }
  const size = sizes[sizes.length - 1] ?? 140;
  return fitText(text, {
    sizes: [size],
    maxWidth: PANEL_INNER_WIDTH,
    font: "archivo",
    tracking: -0.05 * size,
  });
};

const panelColor = (model: ReportV4Model): string =>
  model.outcome._tag === "Scored" ? gradePanelHex[model.tone] : gradePanelHex.none;

const topLabelText = (model: ReportV4Model, texts: RenderTexts): string =>
  model.outcome._tag === "Scored" ? texts.grade(model.outcome.grade) : "No grade";

const captionSegments = (model: ReportV4Model, texts: RenderTexts): ReadonlyArray<string> => {
  const outcome = model.outcome;
  if (outcome._tag === "Scored") {
    if (model.headline._tag === "Category" && model.headline.label !== "") {
      return [`${model.headline.label},`, texts.outOf100];
    }
    return [texts.outOf100];
  }
  if (outcome._tag === "Incomplete") {
    if (model.headline._tag === "Category" && model.headline.unscored !== null) {
      return [unscoredHeading(model, texts)];
    }
    return ["The scan did not finish."];
  }
  return [texts.v4.accessShort[outcome.reason]];
};

const rightPanel = (model: ReportV4Model, texts: RenderTexts): string => {
  const color = panelColor(model);
  const top = fitText(topLabelText(model, texts), {
    sizes: [56, 48, 40, 34, 30, OG_MIN_TEXT],
    maxWidth: PANEL_INNER_WIDTH,
    font: "archivo",
  });
  const caption = fitWrapped(
    captionSegments(model, texts),
    [30, 28, OG_MIN_TEXT],
    PANEL_INNER_WIDTH,
  );
  const outcome = model.outcome;
  const score = outcome._tag === "Scored" ? fitScore(outcome.score) : null;
  const unscored =
    score === null
      ? fitWrapped(
          [texts.scoreUnavailable],
          [54, 50, 48, 44, 40, 36, 32, 28, OG_MIN_TEXT],
          PANEL_INNER_WIDTH,
        )
      : null;
  const middleHeight = score !== null ? SCORE_LINE : (unscored?.lines.length ?? 1) * UNSCORED_LINE;
  const bottomHeight = caption.lines.length * CAPTION_LINE;
  const free = PANEL_BOTTOM - PANEL_TOP - GRADE_LABEL_LINE - middleHeight - bottomHeight;
  const gap = Math.max(free / 2, 0);
  const middleTop = PANEL_TOP + GRADE_LABEL_LINE + gap;
  const bottomTop = PANEL_BOTTOM - bottomHeight;
  const topElement = `<text data-part="grade-label" x="${PANEL_INNER_LEFT}" y="${px(archivoBaseline(PANEL_TOP, GRADE_LABEL_LINE, top.size))}" fill="${GRADE_PANEL_WHITE}" font-family="${DISPLAY_FAMILY}" font-size="${top.size}" font-weight="800">${e(top.text)}</text>`;
  const middleElement =
    score !== null
      ? `<text data-part="score" x="${PANEL_INNER_LEFT}" y="${px(archivoBaseline(middleTop, SCORE_LINE, score.size))}" fill="${GRADE_PANEL_WHITE}" font-family="${DISPLAY_FAMILY}" font-size="${score.size}" font-weight="800" letter-spacing="${px(-0.05 * score.size)}">${e(score.text)}</text>`
      : Arr.join(
          Arr.map(unscored?.lines ?? [], (line, index) => {
            const lineTop = middleTop + index * UNSCORED_LINE;
            const size = unscored?.size ?? OG_MIN_TEXT;
            return `<text data-part="outcome" x="${PANEL_INNER_LEFT}" y="${px(archivoBaseline(lineTop, UNSCORED_LINE, size))}" fill="${GRADE_PANEL_WHITE}" font-family="${DISPLAY_FAMILY}" font-size="${size}" font-weight="800">${e(line)}</text>`;
          }),
          "",
        );
  const captionElement = Arr.join(
    Arr.map(caption.lines, (line, index) => {
      const lineTop = bottomTop + index * CAPTION_LINE;
      return `<text data-part="caption" x="${PANEL_INNER_LEFT}" y="${px(sansBaseline(lineTop, CAPTION_LINE, caption.size))}" fill="${GRADE_PANEL_WHITE}" fill-opacity="0.85" font-family="${OG_FONT_FAMILY}" font-size="${caption.size}" font-weight="500">${e(line)}</text>`;
    }),
    "",
  );
  return `<rect data-part="grade-panel" x="${GRADE_PANEL_X}" y="0" width="${GRADE_PANEL_WIDTH}" height="${OG_HEIGHT}" fill="${color}"/>${topElement}${middleElement}${captionElement}`;
};

/** The SVG of the OG image of a report 4.0. */
export const ogCardV4 = (model: ReportV4Model, texts: RenderTexts): string => {
  const left = leftPanel(model, texts);
  const right = rightPanel(model, texts);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" font-family="${OG_FONT_FAMILY}">
<rect data-part="left-panel" x="0" y="0" width="${GRADE_PANEL_X}" height="${OG_HEIGHT}" fill="${GRADE_PANEL_WHITE}"/>
${left}
${right}
</svg>
`;
};
