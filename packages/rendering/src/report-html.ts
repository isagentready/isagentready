/**
 * The print HTML of the PDF report. Port of `report.html.heex` with these
 * rules:
 *
 * - The document loads nothing. A Content-Security-Policy allows only inline
 *   styles and `data:` fonts and images, and no script. The fonts come in as
 *   `data:` URIs. The renderer also blocks every request (see the decision
 *   document), so a mistake in one layer does not load a resource.
 * - Each value of a scanned site comes from `reportModel`, which bounds and
 *   cleans it, and passes `escapeMarkup` here. No value of a scanned site is
 *   an attribute other than text, a URL, a style or a color.
 * - The output depends only on the input: no clock, no random value. The same
 *   input gives the same HTML. (The PDF of one HTML is not byte for byte the
 *   same twice: Chromium writes the print time into it.)
 */
import * as Arr from "effect/Array";
import * as Record from "effect/Record";
import { LOGO_PATHS, LOGO_VIEW_BOX } from "./logo.ts";
import {
  categoryBgHex,
  categoryHex,
  NEUTRAL_BG_HEX,
  NEUTRAL_HEX,
  scoreBgHex,
  scoreHex,
  scoreTextHex,
} from "./palette.ts";
import { type Radar, radarOf } from "./radar.ts";
import type {
  CategoryBlock,
  CheckpointRow,
  CheckpointStatus,
  ProfileState,
  ReportModel,
} from "./report-model.ts";
import { escapeMarkup } from "./text.ts";
import { formatDate, type RenderTexts } from "./texts.ts";

/** One bundled font file, as base64 of the WOFF2 bytes. */
export interface EmbeddedFont {
  readonly family: "Archivo" | "DM Sans";
  /** A CSS weight: `700`, or a range such as `400 700`. */
  readonly weight: string;
  readonly woff2Base64: string;
}

export interface ReportHtmlInput {
  readonly model: ReportModel;
  readonly texts: RenderTexts;
  readonly fonts: ReadonlyArray<EmbeddedFont>;
  /** ISO 8601 time of the report request: the "generated" date. */
  readonly generatedAt: string;
}

/**
 * The policy of the print document. `default-src 'none'` blocks every fetch
 * that the next directives do not name. No `script-src`: no script runs.
 */
export const PRINT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const WEIGHT = /^\d{3}( \d{3})?$/;

const PAPER_GROUND = "#F7F5F0";
const PAPER_CARD = "#FFFFFF";
const PAPER_BORDER = "rgba(22, 24, 31, 0.10)";
const PAPER_HAIRLINE = "rgba(22, 24, 31, 0.06)";
const PAPER_INK = "#16181F";
const PAPER_MUTED = "#525660";
const PAPER_TEAL = "#08695B";
const PAPER_HIGH_BG = "#EDFDF8";
const PAPER_MID_TEXT = "#8A5306";
const PAPER_LOW_TEXT = "#B02A2A";
const PAPER_MONO = '"JetBrains Mono", ui-monospace, monospace';

/** The `@font-face` rules. A font whose bytes or weight do not match the pattern is left out. */
const fontFaces = (fonts: ReadonlyArray<EmbeddedFont>): string =>
  Arr.join(
    Arr.map(
      Arr.filter(fonts, (font) => BASE64.test(font.woff2Base64) && WEIGHT.test(font.weight)),
      (font) =>
        `@font-face{font-family:"${font.family}";src:url("data:font/woff2;base64,${font.woff2Base64}") format("woff2");font-weight:${font.weight};font-style:normal;}`,
    ),
    "",
  );

const e = escapeMarkup;

export const REPORT_STYLE = `
@page { size: A4; margin: 0; }
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: "DM Sans", sans-serif; background: ${PAPER_GROUND}; color: ${PAPER_MUTED}; font-size: 11px; line-height: 1.6; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
strong { font-weight: 600; color: ${PAPER_INK}; }
h1, h2, h3 { font-weight: inherit; }
.section { break-before: page; }
.accent-line { height: 3px; background: linear-gradient(90deg, #5057DC, #12714D 35%, #075378 65%, #8C5506 88%, #A52014); }
.cover { min-height: 1122px; display: flex; flex-direction: column; align-items: center; text-align: center; padding: 0 32px; position: relative; background: ${PAPER_GROUND}; }
.cover .accent-line { position: absolute; top: 0; left: 0; right: 0; }
.cover-brand-row { display: flex; align-items: center; justify-content: center; gap: 8px; margin-top: 48px; }
.cover-logo { width: 28px; height: 28px; }
.cover-brand { font-family: "Archivo", sans-serif; font-weight: 700; font-size: 14px; letter-spacing: 0.02em; text-transform: uppercase; color: ${PAPER_INK}; }
.cover-subtitle { font-size: 11px; font-weight: 500; color: ${PAPER_MUTED}; letter-spacing: 3px; text-transform: uppercase; margin-top: 6px; margin-bottom: 40px; }
.cover-domain { font-family: "Archivo", sans-serif; font-weight: 800; font-size: 28px; color: ${PAPER_INK}; margin-top: 8px; overflow-wrap: anywhere; letter-spacing: -0.01em; max-width: 100%; }
.cover-date { font-size: 11px; color: ${PAPER_MUTED}; margin-top: 8px; }
.hero-row { display: flex; align-items: center; justify-content: center; gap: 24px; margin-top: 24px; width: 100%; }
.hero-left { display: flex; flex-direction: column; align-items: center; }
.gauge-wrap { position: relative; width: 180px; height: 180px; }
.gauge-center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 0 28px; }
.gauge-score { font-family: "Archivo", sans-serif; font-size: 48px; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; }
.gauge-score.unavailable { font-size: 18px; line-height: 1.2; }
.gauge-label { font-size: 9px; color: ${PAPER_MUTED}; margin-top: 4px; line-height: 1.3; }
.grade-badge { display: inline-flex; align-items: center; justify-content: center; padding: 5px 20px; border-radius: 10px; font-family: "Archivo", sans-serif; font-size: 22px; font-weight: 800; margin-top: 12px; border: 1px solid; }
.cover-summary { max-width: 460px; margin: 16px auto 0; font-size: 11px; color: ${PAPER_MUTED}; line-height: 1.7; }
.profiles { list-style: none; }
.cover-footer { margin-top: auto; padding-bottom: 14px; width: 100%; }
.footer-line { height: 1px; background: ${PAPER_BORDER}; margin-bottom: 10px; }
.footer-text, .page-footer { display: flex; justify-content: space-between; font-size: 9px; color: ${PAPER_MUTED}; }
.footer-brand { color: ${PAPER_TEAL}; font-weight: 600; }
.page-footer { margin-top: 36px; padding-top: 12px; border-top: 1px solid ${PAPER_BORDER}; }
.page-content { padding: 20px 32px 0; }
.section-header { margin-bottom: 20px; }
.section-num { font-family: "Archivo", sans-serif; font-size: 11px; font-weight: 600; color: ${PAPER_MUTED}; letter-spacing: 2px; margin-bottom: 2px; }
.section-title { font-family: "Archivo", sans-serif; font-size: 20px; font-weight: 700; color: ${PAPER_INK}; letter-spacing: 0.02em; text-transform: uppercase; padding-bottom: 8px; border-bottom: 1px solid ${PAPER_BORDER}; }
.section-desc { font-size: 11px; color: ${PAPER_MUTED}; margin-top: 6px; }
.cat-bars { list-style: none; display: flex; flex-direction: column; gap: 8px; }
.cat-bar-row { display: flex; align-items: center; gap: 12px; padding: 12px 16px; background: ${PAPER_CARD}; border: 1px solid ${PAPER_BORDER}; border-radius: 12px; break-inside: avoid; }
.cat-bar-name { flex: 0 0 190px; font-size: 12px; font-weight: 600; color: ${PAPER_INK}; }
.cat-bar-weight { font-size: 10px; font-weight: 400; color: ${PAPER_MUTED}; }
.cat-bar-track { flex: 1; height: 6px; background: ${PAPER_GROUND}; border-radius: 3px; overflow: hidden; }
.cat-bar-fill { height: 100%; border-radius: 3px; }
.cat-bar-pct { flex: 0 0 auto; min-width: 40px; text-align: right; font-family: "Archivo", sans-serif; font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; }
.cat-bar-grade { flex: 0 0 32px; text-align: center; font-family: "Archivo", sans-serif; font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 8px; }
.category-block { margin-bottom: 20px; }
.cat-block-header { display: flex; align-items: center; justify-content: space-between; padding: 10px 16px; border-radius: 12px 12px 0 0; border: 1px solid ${PAPER_BORDER}; break-after: avoid; }
.cat-block-left { display: flex; align-items: center; gap: 10px; }
.cat-block-dot { width: 8px; height: 8px; border-radius: 50%; }
.cat-block-name { font-family: "Archivo", sans-serif; font-size: 14px; font-weight: 700; color: ${PAPER_INK}; text-transform: uppercase; letter-spacing: 0.02em; }
.cat-block-weight { font-size: 9px; font-weight: 500; color: ${PAPER_MUTED}; background: ${PAPER_GROUND}; padding: 2px 8px; border-radius: 8px; }
.cat-block-score { font-family: "Archivo", sans-serif; font-size: 14px; font-weight: 700; color: ${PAPER_INK}; font-variant-numeric: tabular-nums; }
.checkpoint-table { width: 100%; border-collapse: collapse; table-layout: fixed; background: ${PAPER_CARD}; }
.checkpoint-table thead { display: table-header-group; }
.checkpoint-table th { text-align: left; font-size: 9px; font-weight: 600; color: ${PAPER_MUTED}; text-transform: uppercase; letter-spacing: 0.08em; padding: 8px 12px; background: ${PAPER_GROUND}; border-bottom: 1px solid ${PAPER_BORDER}; }
.checkpoint-table td { padding: 7px 12px; font-size: 11px; border-bottom: 1px solid ${PAPER_HAIRLINE}; vertical-align: top; overflow-wrap: anywhere; }
.checkpoint-table tr { break-inside: avoid; }
.checkpoint-table tbody tr:nth-child(even) td { background: #FBFAF8; }
.col-status { width: 72px; }
.col-name { width: 38%; font-weight: 500; color: ${PAPER_INK}; }
.col-score { width: 56px; text-align: right; color: ${PAPER_MUTED}; font-variant-numeric: tabular-nums; }
.col-details { color: ${PAPER_MUTED}; font-size: 10px; }
.status { font-weight: 700; font-size: 10px; white-space: nowrap; }
.status-mark { display: inline-block; vertical-align: -1px; }
.status-pass { color: ${PAPER_TEAL}; }
.status-partial { color: ${PAPER_MID_TEXT}; }
.status-fail { color: ${PAPER_LOW_TEXT}; }
.status-skip { color: ${PAPER_MUTED}; }
.cp-meta { display: block; font-family: ${PAPER_MONO}; font-size: 8px; color: ${PAPER_MUTED}; font-weight: 400; }
.rec-list { list-style: none; }
.rec-item { display: flex; gap: 12px; padding: 14px 16px; border-radius: 12px; margin-bottom: 8px; break-inside: avoid; background: ${PAPER_CARD}; border: 1px solid ${PAPER_BORDER}; }
.rec-item.top { border-color: rgba(8, 105, 91, 0.22); background: ${PAPER_HIGH_BG}; }
.rec-number { flex: 0 0 28px; height: 28px; display: flex; align-items: center; justify-content: center; border-radius: 50%; font-family: "Archivo", sans-serif; font-size: 12px; font-weight: 700; background: ${PAPER_GROUND}; color: ${PAPER_MUTED}; }
.rec-item.top .rec-number { background: ${PAPER_TEAL}; color: ${PAPER_CARD}; }
.rec-content { flex: 1; min-width: 0; }
.rec-header { display: flex; align-items: baseline; gap: 8px; margin-bottom: 3px; }
.rec-name { font-size: 12px; font-weight: 600; color: ${PAPER_INK}; overflow-wrap: anywhere; }
.rec-category { font-size: 9px; font-weight: 500; color: ${PAPER_MUTED}; background: ${PAPER_GROUND}; padding: 2px 8px; border-radius: 8px; white-space: nowrap; }
.rec-gain { font-size: 10px; font-weight: 700; margin-left: auto; color: ${PAPER_TEAL}; white-space: nowrap; font-variant-numeric: tabular-nums; }
.rec-text { font-size: 11px; color: ${PAPER_MUTED}; line-height: 1.5; overflow-wrap: anywhere; }
`;

export const logo = (): string =>
  `<svg class="cover-logo" xmlns="http://www.w3.org/2000/svg" viewBox="${LOGO_VIEW_BOX}" fill="none" aria-hidden="true">${Arr.join(
    Arr.map(LOGO_PATHS, (path) => `<path fill="${path.fill}" d="${path.d}"/>`),
    "",
  )}</svg>`;

export const GAUGE_CIRCUMFERENCE = 502.65;

/** `ReportHTML.gauge_dashoffset/1`. */
export const gaugeOffset = (score: number): number =>
  Math.round(GAUGE_CIRCUMFERENCE * (1 - Math.min(Math.max(score, 0), 100) / 100) * 100) / 100;

const gauge = (model: ReportModel, texts: RenderTexts): string => {
  const score = model.headline?.score ?? null;
  const color = scoreHex(score);
  const arc =
    score === null
      ? ""
      : `<circle cx="100" cy="100" r="80" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${GAUGE_CIRCUMFERENCE}" stroke-dashoffset="${gaugeOffset(score)}" transform="rotate(-90 100 100)"/>`;
  const center =
    score === null
      ? `<div class="gauge-score unavailable" style="color:${scoreTextHex(null)}">${e(texts.scoreUnavailable)}</div><div class="gauge-label">${e(model.headlineCategory ?? texts.coverage)}</div>`
      : `<div class="gauge-score" style="color:${scoreTextHex(score)}">${score}</div><div class="gauge-label">${e(model.headlineCategory ?? texts.coverageOutOf100)}</div>`;
  const grade =
    model.headline === null
      ? ""
      : `<div class="grade-badge" style="background:${scoreBgHex(score)};color:${scoreTextHex(score)};border-color:${color}">${e(texts.grade(model.headline.grade))}</div>`;
  return `<div class="hero-left"><div class="gauge-wrap"><svg viewBox="0 0 200 200" width="180" height="180" aria-hidden="true" style="display:block"><circle cx="100" cy="100" r="96" fill="none" stroke="#ECE8E0" stroke-width="0.5"/><circle cx="100" cy="100" r="80" fill="none" stroke="#E5E1DA" stroke-width="8"/>${arc}<circle cx="100" cy="100" r="64" fill="none" stroke="#ECE8E0" stroke-width="0.5"/></svg><div class="gauge-center">${center}</div></div>${grade}</div>`;
};

/** The grid and the axes of a radar on the report cover. */
const radarFrameSvg = <K extends string>(
  radar: Radar<K>,
): { readonly grid: string; readonly axes: string } => ({
  grid: Arr.join(
    Arr.map(
      radar.gridLevels,
      (grid) =>
        `<polygon points="${grid.points}" fill="none" stroke="${grid.level % 40 === 0 ? "#E5E1DA" : "#ECE8E0"}" stroke-width="${grid.level === 100 ? "1.5" : "0.8"}"/>`,
    ),
    "",
  ),
  axes: Arr.join(
    Arr.map(
      radar.axisLines,
      (point) =>
        `<line x1="${radar.cx}" y1="${radar.cy}" x2="${point.x}" y2="${point.y}" stroke="#E5E1DA" stroke-width="0.8" stroke-dasharray="4 4"/>`,
    ),
    "",
  ),
});

/** The radar of the cover. The labels are fixed category names; the values are numbers. */
export const radarSvg = (model: ReportModel, texts: RenderTexts): string => {
  const radar = radarOf(
    Record.fromEntries(
      Arr.flatMap(model.categories, (category) =>
        category.id === null ? [] : [[category.id, category.percentage] as const],
      ),
    ),
  );
  const color = scoreHex(model.headline?.score ?? null);
  const description = Arr.join(
    Arr.map(
      radar.labels,
      (label) =>
        `${texts.categoryShort[label.key]} ${label.percentage === null ? texts.notAvailable : `${label.percentage}%`}`,
    ),
    ", ",
  );
  const { grid, axes } = radarFrameSvg(radar);
  const polygon =
    radar.scorePoints.length === 0
      ? ""
      : `<polygon points="${radar.scorePolygon}" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>${Arr.join(
          Arr.map(
            radar.scorePoints,
            (point) =>
              `<circle cx="${point.x}" cy="${point.y}" r="4" fill="${point.color}" stroke="#FFFFFF" stroke-width="2"/>`,
          ),
          "",
        )}`;
  const labels = Arr.join(
    Arr.map(
      radar.labels,
      (label) =>
        `<text x="${label.x}" y="${label.y - 4}" text-anchor="${label.anchor}" fill="${label.color}" font-family="Archivo, sans-serif" font-size="13" font-weight="700">${e(texts.categoryShort[label.key])}</text><text x="${label.x}" y="${label.y + 12}" text-anchor="${label.anchor}" fill="#525660" font-family="DM Sans, sans-serif" font-size="11" font-weight="500">${label.percentage === null ? e(texts.notAvailable) : `${label.percentage}%`}</text>`,
    ),
    "",
  );
  return `<svg width="340" height="320" viewBox="0 0 480 450" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="radar-title"><title id="radar-title">${e(`${texts.radarTitle}: ${description}`)}</title>${grid}${axes}${polygon}${labels}</svg>`;
};

const profileText = (state: ProfileState, texts: RenderTexts): string => {
  switch (state._tag) {
    case "Score":
      return texts.scoreOutOf100(state.score);
    case "Legacy":
      return texts.profileLegacy;
    case "NotApplicable":
      return texts.profileNotApplicable;
    case "Incomplete":
      return texts.profileIncomplete;
    case "Unknown":
      return texts.profileUnknown;
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
};

export const footer = (texts: RenderTexts, generated: string, className: string): string =>
  `<footer class="${className}"><span class="footer-brand">${e(texts.generatedBy)}</span><span>${e(generated)}</span></footer>`;

const cover = (input: ReportHtmlInput, generated: string): string => {
  const { model, texts } = input;
  const category = model.headlineCategory;
  const summaryScore =
    category === null
      ? model.headline === null
        ? texts.summaryUnavailable
        : texts.summaryScore(model.headline.score, model.headline.grade)
      : model.headline === null
        ? texts.summaryCategoryUnavailable(category)
        : texts.v4.summaryCategoryScore(category, model.headline.score, model.headline.grade);
  return `<section class="cover"><div class="accent-line"></div>
<div class="cover-brand-row">${logo()}<div class="cover-brand">IsAgentReady.com</div></div>
<p class="cover-subtitle">${e(texts.reportTitle)}</p>
<h1 class="cover-domain">${e(model.domain)}</h1>
<p class="cover-date">${e(texts.scannedOn(formatDate(model.scannedAt, texts.locale)))}</p>
<div class="cover-summary"><strong>${e(texts.profilesIntro)}</strong><ul class="profiles">${Arr.join(
    Arr.map(
      model.profiles,
      (profile) =>
        `<li>${e(texts.profileLabel[profile.id])}: ${e(profileText(profile.state, texts))}</li>`,
    ),
    "",
  )}</ul></div>
<div class="hero-row">${gauge(model, texts)}<div class="hero-right">${radarSvg(model, texts)}</div></div>
<p class="cover-summary">${e(texts.summary(model.domain))} ${e(summaryScore)}<br><strong>${e(texts.methodology(model.methodologyVersion))}</strong></p>
<div class="cover-footer"><div class="footer-line"></div>${footer(texts, generated, "footer-text")}</div></section>`;
};

/** A section header. A `null` note leaves out the description line. */
export const sectionHeader = (number: string, title: string, note: string | null): string =>
  `<header class="section-header"><div class="section-num" aria-hidden="true">${number}</div><h2 class="section-title">${e(title)}</h2>${note === null ? "" : `<p class="section-desc">${e(note)}</p>`}</header>`;

const accent = (id: CategoryBlock["id"]): string => (id === null ? NEUTRAL_HEX : categoryHex[id]);

const breakdown = (input: ReportHtmlInput, generated: string): string => {
  const { model, texts } = input;
  const rows = Arr.join(
    Arr.map(model.categories, (category) => {
      const color = accent(category.id);
      const value =
        category.percentage === null
          ? `<div class="cat-bar-pct" style="color:${scoreTextHex(null)}">${e(texts.scoreUnavailable)}</div>`
          : `<div class="cat-bar-track" aria-hidden="true"><div class="cat-bar-fill" style="width:${Math.min(Math.max(category.percentage, 0), 100)}%;background:${color}"></div></div><div class="cat-bar-pct" style="color:${scoreTextHex(category.percentage)}">${category.percentage}%</div>${
              category.grade === null
                ? ""
                : `<div class="cat-bar-grade" style="background:${scoreBgHex(category.percentage)};color:${scoreTextHex(category.percentage)}">${e(category.grade)}</div>`
            }`;
      return `<li class="cat-bar-row" style="border-top-color:${color}"><div class="cat-bar-name">${e(category.label)} <span class="cat-bar-weight">(${e(texts.weight(category.weight))})</span></div>${value}</li>`;
    }),
    "",
  );
  return `<section class="section"><div class="accent-line"></div><div class="page-content">${sectionHeader("02", texts.categoryBreakdown, texts.categoryBreakdownNote)}<ul class="cat-bars">${rows}</ul>${footer(texts, generated, "page-footer")}</div></section>`;
};

/**
 * The status marks as shapes, not glyphs: the bundled fonts have no check
 * mark, and a fallback font of the system would differ per renderer.
 */
const STATUS_MARK: Readonly<Record<CheckpointStatus, string>> = {
  pass: '<path d="M2 6.5l2.5 2.5L10 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  partial:
    '<circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6 1.5a4.5 4.5 0 0 1 0 9z" fill="currentColor"/>',
  fail: '<path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  skip: '<path d="M3 6h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
};

export const statusMark = (status: CheckpointStatus): string =>
  `<svg class="status-mark" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">${STATUS_MARK[status]}</svg>`;

const checkpointMeta = (checkpoint: CheckpointRow, texts: RenderTexts): string =>
  Arr.join(
    [
      texts.evidence(checkpoint.evidenceTier),
      texts.role(checkpoint.scoreRole),
      ...(checkpoint.profiles.length === 0
        ? []
        : [
            texts.profiles(
              Arr.join(
                Arr.map(checkpoint.profiles, (id) => texts.profileLabel[id]),
                ", ",
              ),
            ),
          ]),
    ],
    "; ",
  );

const checkpointRow = (checkpoint: CheckpointRow, texts: RenderTexts): string =>
  `<tr><td class="col-status"><span class="status status-${checkpoint.status}">${statusMark(checkpoint.status)} ${e(texts.status[checkpoint.status])}</span></td><td class="col-name">${e(checkpoint.name)}<span class="cp-meta">${e(checkpointMeta(checkpoint, texts))}</span></td><td class="col-score">${checkpoint.score}/${checkpoint.maxScore}</td><td class="col-details">${checkpoint.details === "" ? "-" : e(checkpoint.details)}</td></tr>`;

const details = (input: ReportHtmlInput, generated: string): string => {
  const { model, texts } = input;
  const blocks = Arr.join(
    Arr.map(model.categories, (category) => {
      const color = accent(category.id);
      const background = category.id === null ? NEUTRAL_BG_HEX : categoryBgHex[category.id];
      const score =
        category.score !== null && category.percentage !== null
          ? texts.coreScore(category.score, category.maxScore)
          : texts.coreScoreUnavailable;
      return `<section class="category-block"><div class="cat-block-header" style="border-top-color:${color};background:${background}"><div class="cat-block-left"><div class="cat-block-dot" style="background:${color}" aria-hidden="true"></div><h3 class="cat-block-name">${e(category.label)}</h3><span class="cat-block-weight">${e(texts.weight(category.weight))}</span></div><div class="cat-block-score">${e(score)}</div></div><table class="checkpoint-table"><thead><tr><th class="col-status" scope="col">${e(texts.columnStatus)}</th><th class="col-name" scope="col">${e(texts.columnCheckpoint)}</th><th class="col-score" scope="col">${e(texts.columnScore)}</th><th class="col-details" scope="col">${e(texts.columnDetails)}</th></tr></thead><tbody>${Arr.join(
        Arr.map(category.checkpoints, (checkpoint) => checkpointRow(checkpoint, texts)),
        "",
      )}</tbody></table></section>`;
    }),
    "",
  );
  return `<section class="section"><div class="accent-line"></div><div class="page-content">${sectionHeader("03", texts.detailedResults, texts.detailedResultsNote)}${blocks}${footer(texts, generated, "page-footer")}</div></section>`;
};

const recommendations = (input: ReportHtmlInput, generated: string): string => {
  const { model, texts } = input;
  if (model.recommendations.length === 0) {
    return "";
  }
  const items = Arr.join(
    Arr.map(
      model.recommendations,
      (recommendation, index) =>
        `<li class="rec-item${index < 3 ? " top" : ""}"><div class="rec-number" aria-hidden="true">${index + 1}</div><div class="rec-content"><div class="rec-header"><span class="rec-name">${e(recommendation.name)}</span><span class="rec-category">${e(recommendation.categoryLabel)}</span>${
          recommendation.potentialGain > 0
            ? `<span class="rec-gain">${e(texts.points(recommendation.potentialGain))}</span>`
            : ""
        }</div>${recommendation.text === "" ? "" : `<p class="rec-text">${e(recommendation.text)}</p>`}</div></li>`,
    ),
    "",
  );
  return `<section class="section"><div class="accent-line"></div><div class="page-content">${sectionHeader("04", texts.topRecommendations, texts.topRecommendationsNote)}<ol class="rec-list">${items}</ol>${footer(texts, generated, "page-footer")}</div></section>`;
};

/** The complete print document of one report. */
export const reportHtml = (input: ReportHtmlInput): string => {
  const generated = input.texts.generatedOn(formatDate(input.generatedAt, input.texts.locale));
  return printDocument(
    input,
    input.model.domain,
    Arr.join(
      [
        cover(input, generated),
        breakdown(input, generated),
        details(input, generated),
        recommendations(input, generated),
      ],
      "\n",
    ),
  );
};

export type PrintOptions = Omit<ReportHtmlInput, "model"> & {
  /** CSS after the shared rules of the report. */
  readonly extraStyle?: string;
};

/** The print document around a body: the CSP, the fonts and the shared rules. */
export const printDocument = (input: PrintOptions, domain: string, body: string): string => {
  return `<!DOCTYPE html>
<html lang="${input.texts.locale}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${PRINT_CSP}">
<meta name="referrer" content="no-referrer">
<title>${e(input.texts.documentTitle(domain))}</title>
<style>${fontFaces(input.fonts)}${REPORT_STYLE}${input.extraStyle ?? ""}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
};
