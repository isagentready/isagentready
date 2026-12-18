/**
 * This module builds the print HTML of a report 4.0 PDF (methodology `2027-01`).
 *
 * The report has five sections:
 * 1. Cover: domain, score gauge, grade, access status bar, four category cards,
 *    grade scale, summary and readiness profiles. A not-measurable scan shows
 *    the blocker, access facts and remedy instead of a score.
 * 2. How the score is built: a 100-point bar with all scored categories labeled
 *    in their category colors, followed by one breakdown row per category.
 * 3. What to fix first: top failed and partial checkpoints ordered by the
 *    site score impact, else by the checkpoint points, with numbered fix steps
 *    and verification commands.
 * 4. Detailed results: every headline checkpoint grouped by category.
 * 5. Beyond the score: non-scored panels.
 *
 * CSS `@page` margin boxes draw running headers and pinned footers on content
 * pages. They prevent floating footers and blank trailing pages.
 *
 * Security rules from `report-html.ts` apply. The document loads no external
 * resource. Every site value passes `reportV4Model` and `escapeMarkup`. No site
 * value enters CSS or non-text attributes. Output depends only on input.
 */
import type { ReportV4 } from "@isagentready/report/next/report-v4";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import {
  headlineCategoryBgHex,
  headlineCategoryHex,
  NEUTRAL_BG_HEX,
  NEUTRAL_HEX,
  toneHex,
} from "./palette.ts";
import {
  footer,
  GAUGE_CIRCUMFERENCE,
  gaugeOffset,
  logo,
  printDocument,
  type PrintOptions,
  sectionHeader,
} from "./report-html.ts";
import {
  type AccessReason,
  type ActionV4,
  type CategoryV4,
  composition,
  type CompositionPart,
  type CheckpointRowV4,
  type CheckpointStatusV4,
  gradeRanges,
  type LostSeverity,
  lostSeverity,
  type ReportSite,
  unscoredHeading,
  type ReportV4Model,
  reportV4Model,
  type RobotsValue,
  robotsTone,
  stepOf,
} from "./report-v4-model.ts";
import { escapeMarkup, plainText } from "./text.ts";
import { formatDate, type RenderLocale, type RenderTexts } from "./texts.ts";

const e = escapeMarkup;

const EN_DASH = "\u2013";
const COMPACT_ROW_LIMIT = 6;
const COVER_ACCESS_DETAIL_LIMIT = 140;

const PAPER_GROUND = "#F7F5F0";
const PAPER_CARD = "#FFFFFF";
const PAPER_BORDER = "rgba(22, 24, 31, 0.10)";
const PAPER_HAIRLINE = "rgba(22, 24, 31, 0.06)";
const PAPER_INK = "#16181F";
const PAPER_MUTED = "#525660";
const PAPER_TEAL = "#08695B";
const PAPER_HIGH_BG = "#EDFDF8";
const PAPER_MID_TEXT = "#8A5306";
const PAPER_MID_BG = "#FFF9E6";
const PAPER_LOW_TEXT = "#B02A2A";
const PAPER_LOW_BG = "#FEF0EE";
const PAPER_MONO = '"JetBrains Mono", ui-monospace, monospace';

/** This helper escapes a trusted catalog string for a CSS double-quoted string literal. */
const cssLiteral = (value: string): string =>
  Arr.join(
    Arr.map(Arr.fromIterable(value), (character) => {
      const code = Option.getOrElse(Str.codePointAt(0)(character), () => 0);
      if (code === 0) {
        return "";
      }
      if (code < 0x20 || code === 0x7f) {
        return " ";
      }
      if (character === "<") {
        return "\\3c ";
      }
      if (character === "\\" || character === '"') {
        return `\\${character}`;
      }
      return character;
    }),
    "",
  );

/** The `@page` margin box rules for report 4.0, built strictly from trusted catalog texts. */
const pageStyle = (texts: RenderTexts, generated: string): string => `
@page {
  size: A4;
  margin: 19mm 14mm 18mm 14mm;
  @top-left {
    content: "${cssLiteral(texts.reportTitle)}";
    font-family: "DM Sans", sans-serif;
    font-size: 8.5px;
    font-weight: 500;
    color: ${PAPER_MUTED};
    vertical-align: bottom;
    padding-bottom: 6px;
    margin-bottom: 5mm;
    border-bottom: 1px solid ${PAPER_BORDER};
  }
  @top-center {
    content: "";
    margin-bottom: 5mm;
    border-bottom: 1px solid ${PAPER_BORDER};
  }
  @top-right {
    content: "IsAgentReady.com";
    font-family: "DM Sans", sans-serif;
    font-size: 8.5px;
    font-weight: 600;
    color: ${PAPER_INK};
    vertical-align: bottom;
    padding-bottom: 6px;
    margin-bottom: 5mm;
    border-bottom: 1px solid ${PAPER_BORDER};
  }
  @bottom-left {
    content: "${cssLiteral(texts.generatedBy)}";
    font-family: "DM Sans", sans-serif;
    font-size: 8.5px;
    font-weight: 600;
    color: ${PAPER_TEAL};
    vertical-align: top;
    padding-top: 7px;
    margin-top: 4mm;
    border-top: 1px solid ${PAPER_BORDER};
  }
  @bottom-center {
    content: "";
    margin-top: 4mm;
    border-top: 1px solid ${PAPER_BORDER};
  }
  @bottom-right {
    content: "${cssLiteral(generated)}  \u00B7  ${cssLiteral(texts.v4.pageWord)} " counter(page) " ${cssLiteral(texts.v4.ofWord)} " counter(pages);
    font-family: "DM Sans", sans-serif;
    font-size: 8.5px;
    color: ${PAPER_MUTED};
    vertical-align: top;
    padding-top: 7px;
    margin-top: 4mm;
    border-top: 1px solid ${PAPER_BORDER};
  }
}
@page :first {
  margin: 0;
  @top-left { content: none; }
  @top-center { content: none; }
  @top-right { content: none; }
  @bottom-left { content: none; }
  @bottom-center { content: none; }
  @bottom-right { content: none; }
}
`;

/** The rules of the 4.0 report, after the shared rules of `report-html.ts`. */
const STYLE_V4 = `
body { background: ${PAPER_GROUND}; color: ${PAPER_MUTED}; font-family: "DM Sans", sans-serif; }
.cover-v4 { min-height: 297mm; display: flex; flex-direction: column; align-items: stretch; text-align: center; padding: 0 14mm 12mm; position: relative; background: ${PAPER_GROUND}; }
.cover-v4 .accent-line { position: absolute; top: 0; left: 0; right: 0; height: 4px; background: linear-gradient(90deg, #6B83FB, #00CF9D 35%, #2AC4CC 65%, #F6B900 88%, #E8614D); background: linear-gradient(90deg, #5057DC, #12714D 35%, #075378 65%, #8C5506 88%, #A52014); }
.cover-v4 .cover-brand-row { margin-top: 46px; gap: 10px; }
.cover-v4 .cover-logo { width: 32px; height: 32px; }
.cover-v4 .cover-brand { font-family: "Archivo", sans-serif; font-weight: 700; font-size: 16px; letter-spacing: 0.02em; text-transform: uppercase; color: ${PAPER_INK}; }
.cover-brand-dot { color: ${PAPER_TEAL}; }
.cover-v4 .cover-subtitle { font-size: 10px; font-weight: 600; color: ${PAPER_MUTED}; letter-spacing: 2.8px; text-transform: uppercase; margin-top: 7px; margin-bottom: 30px; }
.cover-v4 .cover-domain { font-family: "Archivo", sans-serif; color: ${PAPER_INK}; font-size: 32px; margin-top: 0; }
.cover-meta { font-size: 11px; color: ${PAPER_MUTED}; margin-top: 10px; }
.cover-meta strong { color: ${PAPER_INK}; font-weight: 600; }
.cover-access-bar { display: flex; align-items: center; justify-content: space-between; gap: 18px; margin-top: 26px; padding: 11px 15px; background: ${PAPER_CARD}; border: 1px solid ${PAPER_BORDER}; border-radius: 12px; text-align: left; }
.cover-access-left { flex: 1; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; font-size: 10px; color: ${PAPER_MUTED}; }
.cover-access-tag { font-size: 8.5px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: ${PAPER_MUTED}; white-space: nowrap; }
.cover-access-status { display: inline-flex; align-items: center; gap: 4px; font-weight: 700; white-space: nowrap; }
.cover-access-detail { color: ${PAPER_MUTED}; font-size: 9.5px; overflow-wrap: anywhere; }
.cover-access-right { flex: 0 0 auto; font-size: 9.8px; font-weight: 600; color: ${PAPER_INK}; white-space: nowrap; text-align: right; }
.cover-v4 .hero-row { align-items: center; justify-content: space-between; gap: 24px; margin-top: 28px; }
.cover-v4 .hero-left { flex: 0 0 auto; }
.cover-v4 .hero-right { flex: 1; min-width: 0; }
.cover-v4 .grade-badge { padding: 5px 18px; border-radius: 10px; font-size: 20px; margin-top: 10px; }
.cover-cats { list-style: none; display: grid; grid-template-columns: 1fr 1fr; gap: 11px; }
.cover-cat { background: ${PAPER_CARD}; border: 1px solid ${PAPER_BORDER}; border-radius: 12px; padding: 13px 14px; text-align: left; }
.cover-cat-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.cover-cat-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.cover-cat-dot { flex: 0 0 8px; height: 8px; border-radius: 50%; }
.cover-cat-name { font-size: 11px; font-weight: 600; color: ${PAPER_INK}; line-height: 1.25; }
.cover-cat-step { font-size: 8px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: ${PAPER_MUTED}; white-space: nowrap; }
.cover-cat-body { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-top: 9px; }
.cover-cat-score { font-family: "Archivo", sans-serif; font-size: 25px; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; }
.cover-cat-out { font-family: "DM Sans", sans-serif; font-size: 10px; font-weight: 500; color: ${PAPER_MUTED}; margin-left: 2px; }
.cover-cat-grade { font-family: "Archivo", sans-serif; font-size: 11px; font-weight: 800; padding: 2px 8px; border-radius: 8px; }
.cover-cat-state { font-size: 11px; font-weight: 500; color: ${PAPER_MUTED}; line-height: 1.3; margin-top: 4px; }
.grade-scale { width: 100%; margin: 26px 0 0; }
.grade-scale-bar { position: relative; display: flex; gap: 3px; height: 9px; }
.grade-band { height: 9px; border-radius: 4px; }
.grade-marker { position: absolute; top: -6px; width: 4px; height: 21px; margin-left: -2px; border-radius: 2px; background: ${PAPER_INK}; }
.grade-scale-labels { display: flex; gap: 3px; margin-top: 7px; font-size: 9px; color: ${PAPER_MUTED}; text-align: left; }
.grade-scale-labels .current { font-weight: 700; }
.cover-summary-box { margin-top: 26px; padding: 16px 18px; background: ${PAPER_CARD}; border: 1px solid ${PAPER_BORDER}; border-radius: 12px; text-align: left; font-size: 11px; color: ${PAPER_MUTED}; line-height: 1.68; overflow-wrap: anywhere; }
.cover-profiles { margin-top: 24px; text-align: left; }
.cover-profiles-title { font-size: 9px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: ${PAPER_MUTED}; margin-bottom: 9px; }
.profile-grid { list-style: none; display: grid; grid-template-columns: repeat(3, 1fr); gap: 11px; }
.profile-card { background: ${PAPER_CARD}; border: 1px solid ${PAPER_BORDER}; border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; justify-content: space-between; gap: 7px; }
.profile-card-name { font-size: 9.8px; font-weight: 500; color: ${PAPER_MUTED}; line-height: 1.3; overflow-wrap: anywhere; }
.profile-card-val { display: flex; align-items: baseline; gap: 6px; font-family: "Archivo", sans-serif; font-size: 19px; font-weight: 800; font-variant-numeric: tabular-nums; line-height: 1.1; }
.profile-card-state { font-size: 10.5px; font-weight: 600; color: ${PAPER_MUTED}; }
.cover-v4 .cover-footer { margin-top: auto; padding-bottom: 0; }
.gate-panel { width: 100%; max-width: 340px; text-align: left; }
.gate-reason { font-size: 11.5px; color: ${PAPER_MUTED}; line-height: 1.55; margin-bottom: 12px; overflow-wrap: anywhere; }
.gate-heading { font-size: 8.5px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: ${PAPER_MUTED}; margin-bottom: 4px; }
.gate-list { list-style: none; border-top: 1px solid ${PAPER_BORDER}; }
.gate-row { display: flex; align-items: center; gap: 8px; padding: 7px 0; border-bottom: 1px solid ${PAPER_HAIRLINE}; font-size: 10.5px; }
.gate-name { flex: 1; color: ${PAPER_INK}; overflow-wrap: anywhere; }
.gate-value { font-weight: 700; font-size: 10px; }
.remedy { margin-top: 14px; padding: 12px 14px; border-radius: 12px; background: ${PAPER_LOW_BG}; border: 1px solid rgba(176, 42, 42, 0.22); }
.remedy-title { font-family: "Archivo", sans-serif; font-size: 13px; font-weight: 700; color: ${PAPER_LOW_TEXT}; margin-bottom: 4px; }
.remedy p { font-size: 10px; color: ${PAPER_MUTED}; line-height: 1.5; overflow-wrap: anywhere; }
.remedy p + p { margin-top: 4px; color: ${PAPER_MUTED}; }
.page-content { padding: 0; }
.section-flow { margin-top: 18px; }
.section-header { margin-bottom: 11px; break-after: avoid; }
.section-num { font-family: "DM Sans", sans-serif; font-size: 9.5px; color: ${PAPER_MUTED}; letter-spacing: 2px; margin-bottom: 1px; }
.section-title { font-family: "Archivo", sans-serif; color: ${PAPER_INK}; font-size: 17px; padding-bottom: 5px; border-bottom: 1px solid ${PAPER_BORDER}; }
.section-desc { font-size: 10px; color: ${PAPER_MUTED}; margin-top: 4px; }
.rescale-note { font-size: 9.5px; color: ${PAPER_MUTED}; margin-top: -6px; margin-bottom: 9px; }
.composition { display: flex; gap: 8px; margin-bottom: 11px; align-items: flex-end; }
.comp-part { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.comp-head { display: flex; align-items: center; gap: 5px; min-height: 20px; }
.comp-dot { flex: 0 0 7px; height: 7px; border-radius: 50%; }
.comp-label { min-width: 0; font-size: 8.5px; font-weight: 700; color: ${PAPER_INK}; line-height: 1.2; overflow-wrap: break-word; }
.comp-track { height: 12px; border-radius: 4px; overflow: hidden; }
.comp-fill { height: 100%; border-radius: 4px; }
.comp-foot { display: flex; justify-content: space-between; align-items: baseline; gap: 4px; font-size: 8.5px; color: ${PAPER_MUTED}; font-variant-numeric: tabular-nums; }
.comp-pct { font-weight: 600; color: ${PAPER_MUTED}; }
.cat-bars-head { display: flex; justify-content: flex-end; font-size: 8px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: ${PAPER_MUTED}; padding: 0 14px 3px; }
.cat-bars { gap: 6px; }
.cat-bar-row { padding: 8px 14px; background: ${PAPER_CARD}; border: 1px solid ${PAPER_BORDER}; border-radius: 12px; gap: 12px; break-inside: avoid; }
.cat-bar-name { flex: 0 0 198px; display: flex; flex-direction: column; gap: 1px; line-height: 1.25; }
.cat-bar-title-row { display: inline-flex; align-items: center; gap: 7px; }
.cat-bar-dot { flex: 0 0 8px; height: 8px; border-radius: 50%; }
.cat-bar-title { font-size: 11px; font-weight: 600; color: ${PAPER_INK}; }
.cat-bar-weight { font-size: 9px; font-weight: 400; color: ${PAPER_MUTED}; padding-left: 15px; }
.cat-bar-track { height: 7px; border-radius: 4px; }
.cat-bar-fill { border-radius: 4px; }
.cat-bar-pct { min-width: 42px; font-family: "Archivo", sans-serif; font-size: 13.5px; font-variant-numeric: tabular-nums; }
.cat-bar-grade { flex: 0 0 28px; font-family: "Archivo", sans-serif; font-size: 10px; padding: 2px 6px; border-radius: 8px; }
.cat-bar-state { flex: 1; font-size: 9.8px; color: ${PAPER_MUTED}; }
.cat-bar-lost { flex: 0 0 54px; text-align: right; font-family: "Archivo", sans-serif; font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; }
.fix-empty { padding: 12px 16px; border-radius: 12px; background: ${PAPER_HIGH_BG}; border: 1px solid rgba(8, 105, 91, 0.18); font-size: 11px; color: ${PAPER_TEAL}; font-weight: 500; display: flex; align-items: center; gap: 8px; }
.fix-list { list-style: none; display: flex; flex-direction: column; gap: 7px; }
.fix-card { padding: 9px 14px; border-radius: 12px; background: ${PAPER_CARD}; border: 1px solid ${PAPER_BORDER}; break-inside: avoid; }
.fix-card.top { background: ${PAPER_HIGH_BG}; border-color: rgba(8, 105, 91, 0.22); }
.fix-header { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.fix-num { flex: 0 0 21px; height: 21px; display: inline-flex; align-items: center; justify-content: center; border-radius: 50%; font-family: "Archivo", sans-serif; font-size: 10px; font-weight: 700; background: ${PAPER_GROUND}; color: ${PAPER_MUTED}; }
.fix-card.top .fix-num { background: ${PAPER_TEAL}; color: ${PAPER_CARD}; }
.fix-name { font-size: 11px; font-weight: 700; color: ${PAPER_INK}; overflow-wrap: anywhere; }
.fix-status { display: inline-flex; align-items: center; gap: 3px; font-size: 8.8px; font-weight: 700; padding: 2px 7px; border-radius: 8px; white-space: nowrap; }
.fix-status-fail { background: ${PAPER_LOW_BG}; color: ${PAPER_LOW_TEXT}; }
.fix-status-partial { background: ${PAPER_MID_BG}; color: ${PAPER_MID_TEXT}; }
.fix-cat { display: inline-flex; align-items: center; gap: 5px; font-size: 8.8px; font-weight: 600; color: ${PAPER_MUTED}; padding: 2px 8px; border-radius: 8px; white-space: nowrap; }
.fix-cat-dot { width: 6px; height: 6px; border-radius: 50%; }
.fix-gain { margin-left: auto; font-family: "Archivo", sans-serif; font-size: 9.8px; font-weight: 700; color: ${PAPER_TEAL}; white-space: nowrap; font-variant-numeric: tabular-nums; }
.fix-summary { font-size: 10px; color: ${PAPER_MUTED}; line-height: 1.45; margin-top: 5px; overflow-wrap: anywhere; }
.fix-steps-block { margin-top: 5px; padding-top: 5px; border-top: 1px solid ${PAPER_HAIRLINE}; }
.fix-sub-label { font-size: 8px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: ${PAPER_MUTED}; }
.fix-steps { margin: 3px 0 0 15px; font-size: 9.6px; color: ${PAPER_MUTED}; line-height: 1.42; }
.fix-steps li + li { margin-top: 1.5px; }
.fix-verify { margin-top: 5px; display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.fix-verify-cmd { font-family: ${PAPER_MONO}; font-size: 9px; color: ${PAPER_INK}; background: ${PAPER_GROUND}; border: 1px solid ${PAPER_HAIRLINE}; padding: 1.5px 6px; border-radius: 4px; overflow-wrap: anywhere; }
.category-block { margin-bottom: 14px; }
.category-block.compact { break-inside: avoid; }
.cat-block-header { padding: 8px 14px; border-radius: 12px 12px 0 0; border: 1px solid ${PAPER_BORDER}; break-inside: avoid; break-after: avoid; }
.cat-block-name { font-family: "Archivo", sans-serif; color: ${PAPER_INK}; font-size: 12.5px; }
.cat-block-weight { background: ${PAPER_CARD}; border: 1px solid ${PAPER_BORDER}; color: ${PAPER_MUTED}; }
.cat-block-score { font-family: "Archivo", sans-serif; color: ${PAPER_INK}; font-size: 12.5px; font-variant-numeric: tabular-nums; }
.panel-note { font-size: 9.2px; color: ${PAPER_MUTED}; padding: 6px 14px; background: ${PAPER_GROUND}; border-left: 1px solid ${PAPER_BORDER}; border-right: 1px solid ${PAPER_BORDER}; border-bottom: 1px solid ${PAPER_BORDER}; break-after: avoid; }
.category-note { font-size: 9.8px; color: ${PAPER_MUTED}; padding: 9px 14px; background: ${PAPER_GROUND}; border: 1px solid ${PAPER_BORDER}; border-top: none; border-radius: 0 0 12px 12px; }
.checkpoint-table { border-left: 1px solid ${PAPER_BORDER}; border-right: 1px solid ${PAPER_BORDER}; border-bottom: 1px solid ${PAPER_BORDER}; }
.checkpoint-table th { padding: 6px 10px; font-size: 8.5px; color: ${PAPER_MUTED}; background: ${PAPER_GROUND}; }
.checkpoint-table td { padding: 5.5px 10px; font-size: 9.8px; line-height: 1.44; }
.checkpoint-table .col-status { width: 108px; }
.checkpoint-table .col-name { width: 27%; font-weight: 600; color: ${PAPER_INK}; }
.checkpoint-table .col-score { width: 54px; text-align: right; color: ${PAPER_MUTED}; font-variant-numeric: tabular-nums; }
.checkpoint-table .col-details { color: ${PAPER_MUTED}; font-size: 9.8px; overflow-wrap: break-word; }
.checkpoint-table tbody tr:first-child { break-before: avoid; }
.status { display: inline-flex; align-items: center; gap: 5px; font-weight: 700; font-size: 9.5px; white-space: nowrap; }
.status-mark { flex: 0 0 auto; display: block; vertical-align: middle; }
.status-pass { color: ${PAPER_TEAL}; }
.status-partial { color: ${PAPER_MID_TEXT}; }
.status-fail { color: ${PAPER_LOW_TEXT}; }
.status-not_measured { color: ${PAPER_MUTED}; }
.dash-muted { color: #9A958C; }
.robots-title { font-family: "Archivo", sans-serif; font-size: 13px; font-weight: 700; color: ${PAPER_INK}; margin: 20px 0 8px; break-after: avoid; }
.robots-group { font-family: ${PAPER_MONO}; font-size: 10px; line-height: 1.6; color: ${PAPER_MUTED}; background: ${PAPER_CARD}; border: 1px solid ${PAPER_BORDER}; border-radius: 12px; padding: 10px 14px; margin-bottom: 8px; white-space: pre-wrap; overflow-wrap: anywhere; break-inside: avoid; }
`;

/** This helper draws vector status marks so PDF output uses no system font glyphs. */
const markOf = (status: CheckpointStatusV4): string => {
  switch (status) {
    case "pass":
      return '<svg class="status-mark" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M2.2 6.3l2.5 2.5L9.8 3.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case "partial":
      return '<svg class="status-mark" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6 1.8a4.2 4.2 0 0 0 0 8.4z" fill="currentColor"/></svg>';
    case "fail":
      return '<svg class="status-mark" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M3.2 3.2l5.6 5.6M8.8 3.2l-5.6 5.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';
    case "skip":
      return '<svg class="status-mark" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M3.8 6h4.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    case "not_measured":
      return '<svg class="status-mark" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2.1 1.6"/></svg>';
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
};

const statusText = (status: CheckpointStatusV4, texts: RenderTexts): string =>
  status === "not_measured" ? texts.notMeasured : texts.status[status];

const robotsColor = (value: RobotsValue): string => toneHex[robotsTone(value)].text;

const robotsMark = (value: RobotsValue): string =>
  value === "pass" || value === "partial" || value === "fail"
    ? markOf(value)
    : markOf("not_measured");

/** A shield with an exclamation mark: the scan stopped at the access gate. */
const shield = (color: string): string =>
  `<svg viewBox="0 0 40 44" width="30" height="33" aria-hidden="true" style="display:block;margin-bottom:6px"><path d="M20 3l16 6v12c0 10-7 17-16 20C11 38 4 31 4 21V9z" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round"/><path d="M20 13v11" stroke="${color}" stroke-width="3.5" stroke-linecap="round"/><circle cx="20" cy="30" r="2.2" fill="${color}"/></svg>`;

/** The category of a category headline, as the model lists it. */
const headlineCategoryOf = (model: ReportV4Model): CategoryV4 | undefined => {
  const headline = model.headline;
  return headline._tag === "Category"
    ? Option.getOrUndefined(
        Arr.findFirst(model.categories, (category) => category.id === headline.id),
      )
    : undefined;
};

/** The note of a category headline without a score on a scored scan: why the category has none. */
const headlineCategoryNote = (model: ReportV4Model, texts: RenderTexts): string => {
  const category = headlineCategoryOf(model);
  return category === undefined ? texts.v4.notScoredUnmeasured : stateText(category, texts);
};

const gauge = (model: ReportV4Model, texts: RenderTexts): string => {
  const outcome = model.outcome;
  const tone = toneHex[outcome._tag === "NotMeasurable" ? "low" : model.tone];
  const arc =
    outcome._tag === "Scored"
      ? `<circle cx="100" cy="100" r="80" fill="none" stroke="${tone.vivid}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${GAUGE_CIRCUMFERENCE}" stroke-dashoffset="${gaugeOffset(outcome.score)}" transform="rotate(-90 100 100)"/>`
      : "";
  const center =
    outcome._tag === "Scored"
      ? `<div class="gauge-score" style="color:${tone.text}">${outcome.score}</div><div class="gauge-label">${e(model.headline._tag === "Category" ? model.headline.label : texts.v4.headlineScore)}, ${e(texts.outOf100)}</div>`
      : `${outcome._tag === "NotMeasurable" ? shield(tone.text) : ""}<div class="gauge-score unavailable" style="color:${tone.text}">${e(outcome._tag === "NotMeasurable" ? texts.notMeasurable : unscoredHeading(model, texts))}</div>`;
  const grade =
    outcome._tag === "Scored"
      ? `<div class="grade-badge" style="background:${tone.bg};color:${tone.text};border-color:${tone.vivid}">${e(texts.grade(outcome.grade))}</div>`
      : "";
  const ring = outcome._tag === "NotMeasurable" ? tone.bg : "#E5E1DA";
  return `<div class="hero-left"><div class="gauge-wrap"><svg viewBox="0 0 200 200" width="180" height="180" aria-hidden="true" style="display:block"><circle cx="100" cy="100" r="96" fill="none" stroke="#ECE8E0" stroke-width="0.5"/><circle cx="100" cy="100" r="80" fill="none" stroke="${ring}" stroke-width="8"/>${arc}<circle cx="100" cy="100" r="64" fill="none" stroke="#ECE8E0" stroke-width="0.5"/></svg><div class="gauge-center">${center}</div></div>${grade}</div>`;
};

/** One cover card per headline category, in its category color with its journey step label. */
const coverCategories = (model: ReportV4Model, texts: RenderTexts): string => {
  const items = Arr.map(model.categories, (category) => {
    const applies = category.state !== "not_applicable";
    const accent = applies ? headlineCategoryHex[category.id] : NEUTRAL_HEX;
    const step = texts.v4.stepLabel[stepOf(category.id)];
    const body =
      category.percentage !== null
        ? `<div class="cover-cat-body"><span class="cover-cat-score" style="color:${toneHex[category.tone].text}">${category.percentage}<span class="cover-cat-out">/100</span></span>${category.grade === null ? "" : `<span class="cover-cat-grade" style="background:${toneHex[category.tone].bg};color:${toneHex[category.tone].text}">${e(category.grade)}</span>`}</div>`
        : `<div class="cover-cat-state">${e(applies ? texts.v4.notScored : texts.profileNotApplicable)}</div>`;
    return `<li class="cover-cat"><div class="cover-cat-head"><span class="cover-cat-title"><span class="cover-cat-dot" style="background:${accent}" aria-hidden="true"></span><span class="cover-cat-name">${e(category.label)}</span></span><span class="cover-cat-step">${e(step)}</span></div>${body}</li>`;
  });
  return `<ol class="cover-cats">${Arr.join(items, "")}</ol>`;
};

/** This helper renders the cover status bar for the access gate and assessed counts. */
const coverAccessBar = (model: ReportV4Model, texts: RenderTexts): string => {
  const counts =
    model.notMeasured === 0
      ? texts.v4.checkpointsAssessed(model.assessed)
      : `${texts.v4.checkpointsAssessed(model.assessed)} · ${texts.v4.notMeasuredCount(model.notMeasured)}`;
  const gate = model.gate.checkpoint;
  const detail = gate === null ? "" : plainText(gate.details, COVER_ACCESS_DETAIL_LIMIT);
  const accessStatus =
    model.gate.passed === true
      ? `<span class="cover-access-status" style="color:${toneHex.high.text}">${markOf("pass")} ${e(texts.v4.accessShort.passed)}</span>${detail === "" ? "" : `<span class="cover-access-detail">· ${e(detail)}</span>`}`
      : model.gate.passed === false
        ? `<span class="cover-access-status" style="color:${toneHex.low.text}">${markOf("fail")} ${e(texts.status.fail)}</span>`
        : `<span class="cover-access-status" style="color:${toneHex.none.text}">${markOf("not_measured")} ${e(texts.notMeasured)}</span>`;
  return `<div class="cover-access-bar"><div class="cover-access-left"><span class="cover-access-tag">${e(texts.v4.stepLabel.get_in)}</span>${accessStatus}</div><div class="cover-access-right">${e(counts)}</div></div>`;
};

const gradeScale = (model: ReportV4Model, score: number, texts: RenderTexts): string => {
  const ranges = gradeRanges(model, score);
  const label = Arr.join(
    Arr.map(ranges, (range) =>
      range.min === 0 ? range.grade : texts.v4.bandFrom(range.grade, range.min),
    ),
    ", ",
  );
  const bar = Arr.join(
    Arr.map(
      ranges,
      (range) =>
        `<div class="grade-band" style="flex:${range.end - range.min} 0 0;background:${toneHex[range.tone].vivid};opacity:${range.current ? "1" : "0.3"}"></div>`,
    ),
    "",
  );
  const labels = Arr.join(
    Arr.map(ranges, (range) =>
      range.current
        ? `<span class="current" style="flex:${range.end - range.min} 0 0;color:${toneHex[range.tone].text}">${e(range.label)}</span>`
        : `<span style="flex:${range.end - range.min} 0 0">${e(range.label)}</span>`,
    ),
    "",
  );
  return `<div class="grade-scale" role="img" aria-label="${e(`${texts.v4.gradeScale}: ${label}`)}"><div class="grade-scale-bar" aria-hidden="true">${bar}<div class="grade-marker" style="left:${Math.min(Math.max(score, 0), 100)}%"></div></div><div class="grade-scale-labels" aria-hidden="true">${labels}</div></div>`;
};

const gateRows = (model: ReportV4Model, texts: RenderTexts, reason: AccessReason): string => {
  const rows: ReadonlyArray<{
    readonly name: string;
    readonly value: string;
    readonly tone: RobotsValue;
  }> = [
    {
      name: model.gate.checkpoint?.name ?? texts.v4.homepageAccess,
      value: texts.v4.accessShort[reason],
      tone: "fail",
    },
    ...Arr.map(model.gate.robots, (fact) => ({
      name: fact.key === "robots_txt" ? "robots.txt" : texts.v4.aiCrawlerDirectives,
      value: fact.value === "unknown" ? texts.notMeasured : texts.v4.robotsStatus[fact.value],
      tone: fact.value,
    })),
  ];
  return `<ul class="gate-list">${Arr.join(
    Arr.map(
      rows,
      (row) =>
        `<li class="gate-row"><span style="color:${robotsColor(row.tone)}">${robotsMark(row.tone)}</span><span class="gate-name">${e(row.name)}</span><span class="gate-value" style="color:${robotsColor(row.tone)}">${e(row.value)}</span></li>`,
    ),
    "",
  )}</ul>`;
};

/**
 * The facts of a failed gate. The blocker and the remedy come from the report
 * in its locale; an older report without them gets the general texts.
 */
const gatePanel = (model: ReportV4Model, texts: RenderTexts, reason: AccessReason): string => {
  const blocker = model.gate.blocker === "" ? texts.v4.accessReason[reason] : model.gate.blocker;
  const remedy =
    model.gate.remedy === ""
      ? `${model.gate.recommendation === "" ? "" : `<p>${e(model.gate.recommendation)}</p>`}<p>${e(texts.v4.rescanNote)}</p>`
      : `<p>${e(model.gate.remedy)}</p>`;
  return `<div class="gate-panel"><p class="gate-reason">${e(blocker)}</p><h2 class="gate-heading">${e(texts.v4.homepageAccess)}</h2>${gateRows(model, texts, reason)}<div class="remedy"><h3 class="remedy-title">${e(texts.v4.remedyTitle)}</h3>${remedy}</div></div>`;
};

/** The robots.txt groups next to a failed gate, as robots.txt lines. */
const robotsGroups = (model: ReportV4Model, texts: RenderTexts): string =>
  model.gate.robotsGroups.length === 0
    ? ""
    : `<h3 class="robots-title">${e(texts.robotsPolicy)}</h3>${Arr.join(
        Arr.map(
          model.gate.robotsGroups,
          (lines) => `<pre class="robots-group">${Arr.join(Arr.map(lines, e), "\n")}</pre>`,
        ),
        "",
      )}`;

const profileTone = (grade: string | null): "high" | "mid" | "low" | "none" => {
  switch (grade) {
    case "A":
    case "B":
      return "high";
    case "C":
      return "mid";
    case "D":
    case "F":
      return "low";
    default:
      return "none";
  }
};

const profiles = (model: ReportV4Model, texts: RenderTexts): string =>
  `<div class="cover-profiles"><div class="cover-profiles-title">${e(texts.v4.readinessProfiles)}</div><ul class="profile-grid">${Arr.join(
    Arr.map(model.profiles, (profile) => {
      const tone = toneHex[profileTone(profile.grade)];
      const value =
        profile.score === null
          ? `<div class="profile-card-state">${e(profile.state === "not_applicable" ? texts.profileNotApplicable : texts.scoreUnavailable)}</div>`
          : `<div class="profile-card-val" style="color:${tone.text}"><span>${profile.score}<span class="cover-cat-out">/100</span></span>${profile.grade === null ? "" : `<span class="cover-cat-grade" style="background:${tone.bg};color:${tone.text}">${e(profile.grade)}</span>`}</div>`;
      return `<li class="profile-card"><span class="profile-card-name">${e(texts.profileLabel[profile.id])}</span>${value}</li>`;
    }),
    "",
  )}</ul></div>`;

/** The outcome sentence of the cover summary. */
const outcomeSummary = (model: ReportV4Model, texts: RenderTexts): string => {
  const { headline, outcome } = model;
  if (headline._tag === "Category" && headline.unscored !== null) {
    return headlineCategoryNote(model, texts);
  }
  switch (outcome._tag) {
    case "Scored":
      return headline._tag === "Category"
        ? texts.v4.summaryCategoryScore(headline.label, outcome.score, outcome.grade)
        : texts.v4.summaryScore(outcome.score, outcome.grade);
    case "NotMeasurable":
      return texts.v4.summaryNotMeasurable;
    case "Incomplete":
      return texts.v4.summaryIncomplete;
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

/**
 * The cover summary: what the report measures, and its outcome. Only a
 * category headline with a score names that category as the headline.
 */
const coverSummary = (model: ReportV4Model, texts: RenderTexts): string => {
  const intro =
    model.headline._tag === "Category" && model.outcome._tag === "Scored"
      ? texts.v4.summaryCategory(model.domain, model.headline.label)
      : texts.v4.summary(model.domain);
  return `<p class="cover-summary-box">${e(intro)} ${e(outcomeSummary(model, texts))}</p>`;
};

const cover = (model: ReportV4Model, texts: RenderTexts, generated: string): string => {
  const outcome = model.outcome;
  const right =
    outcome._tag === "NotMeasurable"
      ? gatePanel(model, texts, outcome.reason)
      : `<div class="hero-right">${coverCategories(model, texts)}</div>`;
  const scannedDate = formatDate(model.scannedAt, texts.locale);
  const metaParts = Arr.filter(
    [
      scannedDate === "" ? "" : e(texts.scannedOn(scannedDate)),
      `<strong>${e(texts.methodology(model.methodologyVersion))}</strong>`,
    ],
    (part) => part !== "",
  );
  return `<section class="cover cover-v4"><div class="accent-line"></div>
<div class="cover-brand-row">${logo()}<div class="cover-brand">IsAgentReady<span class="cover-brand-dot">.</span>com</div></div>
<p class="cover-subtitle">${e(texts.reportTitle)}</p>
<h1 class="cover-domain">${e(model.domain)}</h1>
<p class="cover-meta">${Arr.join(metaParts, " · ")}</p>
${outcome._tag === "NotMeasurable" ? "" : coverAccessBar(model, texts)}
<div class="hero-row">${gauge(model, texts)}${right}</div>
${outcome._tag === "Scored" ? gradeScale(model, outcome.score, texts) : ""}
${coverSummary(model, texts)}
${outcome._tag === "NotMeasurable" ? "" : profiles(model, texts)}
<div class="cover-footer"><div class="footer-line"></div>${footer(texts, generated, "footer-text")}</div></section>`;
};

/** The text of a category without a percentage. */
const stateText = (category: CategoryV4, texts: RenderTexts): string => {
  if (category.state === "not_applicable") {
    return category.id === "agent_interfaces"
      ? texts.v4.notApplicableInterfaces
      : category.id === "interaction"
        ? texts.v4.notApplicableInteraction
        : texts.profileNotApplicable;
  }
  return category.reason === "access_challenge" ||
    category.reason === "access_blocked" ||
    category.reason === "access_error"
    ? texts.v4.notScoredAccess
    : texts.v4.notScoredUnmeasured;
};

const pageSection = (number: number, title: string, note: string, body: string): string =>
  `<section class="section"><div class="page-content">${sectionHeader(number < 10 ? `0${number}` : String(number), title, note)}${body}</div></section>`;

const flowSection = (number: number, title: string, note: string | null, body: string): string =>
  `<section class="section-flow">${sectionHeader(number < 10 ? `0${number}` : String(number), title, note)}${body}</section>`;

/** One bar of 100 points: every scored category labeled in its own category color. */
const compositionBar = (model: ReportV4Model, texts: RenderTexts): string => {
  const parts = composition(model);
  if (parts.length === 0) {
    return "";
  }
  const weightSum = Arr.reduce(parts, 0, (sum, part) => sum + part.category.weight);
  const rescaleNote =
    weightSum > 0 && weightSum !== 100
      ? `<p class="rescale-note">${e(texts.v4.weightsRescaleNote(weightSum))}</p>`
      : "";
  const bars = Arr.join(
    Arr.map(parts, (part) => {
      const color = headlineCategoryHex[part.category.id];
      const bg = headlineCategoryBgHex[part.category.id];
      const fill = Math.min(Math.max(part.category.percentage ?? 0, 0), 100);
      return `<div class="comp-part" style="flex:${Math.round(part.points * 10)} 0 0"><div class="comp-head"><span class="comp-dot" style="background:${color}"></span><span class="comp-label">${e(part.category.label)}</span></div><div class="comp-track" style="background:${bg}"><div class="comp-fill" style="width:${fill}%;background:${color}"></div></div><div class="comp-foot"><span>${e(texts.v4.points(Math.round(part.points)))}</span><span class="comp-pct">${fill}%</span></div></div>`;
    }),
    "",
  );
  return `${rescaleNote}<div class="composition" aria-hidden="true">${bars}</div>`;
};

const formatLost = (lost: number | null, locale: RenderLocale): string => {
  if (lost === null) {
    return "";
  }
  if (lost < 0.05) {
    return "0";
  }
  const rounded = (Math.round(lost * 10) / 10).toFixed(1);
  return `-${locale === "nl" ? Str.replace(".", ",")(rounded) : rounded}`;
};

const LOST_COLOR: Readonly<Record<LostSeverity, string>> = {
  none: "#8E887E",
  minor: "#5C574F",
  mid: "#A16207",
  high: "#C53030",
};

/** The weight of a category, with its share of the 100 points when it has one. */
const weightText = (
  category: CategoryV4,
  part: CompositionPart | undefined,
  texts: RenderTexts,
): string =>
  part === undefined
    ? texts.v4.weight(category.weight)
    : `${texts.v4.weight(category.weight)} · ${texts.v4.points(Math.round(part.points))}`;

const lostCell = (part: CompositionPart | undefined, locale: RenderLocale): string => {
  const lost = part?.lost ?? null;
  const color = LOST_COLOR[lostSeverity(lost)];
  return `<div class="cat-bar-lost" style="color:${color}">${e(formatLost(lost, locale))}</div>`;
};

/** The bar, the percentage and the grade of a category with a score. */
const scoreCells = (category: CategoryV4, color: string, percentage: number): string => {
  const tone = toneHex[category.tone];
  const grade =
    category.grade === null
      ? ""
      : `<div class="cat-bar-grade" style="background:${tone.bg};color:${tone.text}">${e(category.grade)}</div>`;
  return `<div class="cat-bar-track" aria-hidden="true"><div class="cat-bar-fill" style="width:${Math.min(Math.max(percentage, 0), 100)}%;background:${color}"></div></div><div class="cat-bar-pct" style="color:${tone.text}">${percentage}%</div>${grade}`;
};

const breakdownRow = (
  category: CategoryV4,
  part: CompositionPart | undefined,
  scored: boolean,
  texts: RenderTexts,
): string => {
  const color =
    category.state === "not_applicable" ? NEUTRAL_HEX : headlineCategoryHex[category.id];
  const value =
    category.percentage === null
      ? `<div class="cat-bar-state">${e(stateText(category, texts))}</div>`
      : `${scoreCells(category, color, category.percentage)}${scored ? lostCell(part, texts.locale) : ""}`;
  // The points of a category are its share of the site score: a category headline shows the weight only.
  return `<li class="cat-bar-row"><div class="cat-bar-name"><span class="cat-bar-title-row"><span class="cat-bar-dot" style="background:${color}" aria-hidden="true"></span><span class="cat-bar-title">${e(category.label)}</span></span><span class="cat-bar-weight">${e(weightText(category, scored ? part : undefined, texts))}</span></div>${value}</li>`;
};

const breakdown = (model: ReportV4Model, texts: RenderTexts): string => {
  const parts = new Map(Arr.map(composition(model), (part) => [part.category.id, part] as const));
  // The composition and the points lost build the site score. A category
  // headline is not that score, so the breakdown shows only the percentages.
  const scored = model.outcome._tag === "Scored" && model.headline._tag === "Site";
  const rows = Arr.join(
    Arr.map(model.categories, (category) =>
      breakdownRow(category, parts.get(category.id), scored, texts),
    ),
    "",
  );
  const head = scored ? `<div class="cat-bars-head">${e(texts.v4.pointsLost)}</div>` : "";
  const robots = model.outcome._tag === "NotMeasurable" ? robotsGroups(model, texts) : "";
  return `${scored ? compositionBar(model, texts) : ""}${head}<ul class="cat-bars">${rows}</ul>${robots}`;
};

const actionImpactText = (action: ActionV4, scored: boolean, texts: RenderTexts): string => {
  if (!scored) {
    return "";
  }
  if (action.gain !== null && action.gain > 0) {
    return texts.v4.overallPoints(action.gain);
  }
  return action.potentialGain > 0 ? texts.v4.checkpointPoints(action.potentialGain) : "";
};

const actionSummaryText = (action: ActionV4): string =>
  action.fixSummary !== "" ? action.fixSummary : action.recommendation;

const fixCard = (action: ActionV4, index: number, scored: boolean, texts: RenderTexts): string => {
  const color = headlineCategoryHex[action.category];
  const bg = headlineCategoryBgHex[action.category];
  const impact = actionImpactText(action, scored, texts);
  const summary = actionSummaryText(action);
  const steps =
    action.fixSteps.length === 0
      ? ""
      : `<div class="fix-steps-block"><span class="fix-sub-label">${e(texts.v4.howToFix)}</span><ol class="fix-steps">${Arr.join(
          Arr.map(action.fixSteps, (step) => `<li>${e(step)}</li>`),
          "",
        )}</ol></div>`;
  const verify =
    action.verifyCommand === ""
      ? ""
      : `<div class="fix-verify"><span class="fix-sub-label">${e(texts.v4.verify)}</span><code class="fix-verify-cmd">${e(action.verifyCommand)}</code></div>`;
  return `<li class="fix-card${index < 3 ? " top" : ""}"><div class="fix-header"><span class="fix-num" aria-hidden="true">${index + 1}</span><span class="fix-name">${e(action.name)}</span><span class="fix-status fix-status-${action.status}">${markOf(action.status)} ${e(texts.status[action.status])}</span><span class="fix-cat" style="background:${bg}"><span class="fix-cat-dot" style="background:${color}" aria-hidden="true"></span>${e(action.categoryLabel)}</span>${impact === "" ? "" : `<span class="fix-gain">${e(impact)}</span>`}</div>${summary === "" ? "" : `<p class="fix-summary">${e(summary)}</p>`}${steps}${verify}</li>`;
};

const actionPlan = (model: ReportV4Model, texts: RenderTexts): string => {
  if (model.actions.length === 0) {
    return `<div class="fix-empty">${markOf("pass")}<span>${e(texts.v4.allHeadlinePassed)}</span></div>`;
  }
  const scored = model.outcome._tag === "Scored";
  return `<ol class="fix-list">${Arr.join(
    Arr.map(model.actions, (action, index) => fixCard(action, index, scored, texts)),
    "",
  )}</ol>`;
};

const mutedDash = `<span class="dash-muted">${EN_DASH}</span>`;

const table = (checkpoints: ReadonlyArray<CheckpointRowV4>, texts: RenderTexts): string =>
  `<table class="checkpoint-table"><thead><tr><th class="col-status" scope="col">${e(texts.columnStatus)}</th><th class="col-name" scope="col">${e(texts.columnCheckpoint)}</th><th class="col-score" scope="col">${e(texts.columnScore)}</th><th class="col-details" scope="col">${e(texts.columnDetails)}</th></tr></thead><tbody>${Arr.join(
    Arr.map(
      checkpoints,
      (checkpoint) =>
        `<tr><td class="col-status"><span class="status status-${checkpoint.status}">${markOf(checkpoint.status)}<span>${e(statusText(checkpoint.status, texts))}</span></span></td><td class="col-name">${e(checkpoint.name)}</td><td class="col-score">${checkpoint.points === null ? mutedDash : `${checkpoint.points.score}/${checkpoint.points.max}`}</td><td class="col-details">${checkpoint.details === "" ? mutedDash : e(checkpoint.details)}</td></tr>`,
    ),
    "",
  )}</tbody></table>`;

const blockHeader = (
  color: string,
  background: string,
  title: string,
  chip: string,
  score: string,
): string =>
  `<div class="cat-block-header" style="background:${background}"><div class="cat-block-left"><div class="cat-block-dot" style="background:${color}" aria-hidden="true"></div><h3 class="cat-block-name">${e(title)}</h3>${chip === "" ? "" : `<span class="cat-block-weight">${e(chip)}</span>`}</div><div class="cat-block-score">${e(score)}</div></div>`;

const categoryScoreLabel = (category: CategoryV4, texts: RenderTexts): string => {
  if (category.percentage === null) {
    return category.state === "not_applicable" ? texts.profileNotApplicable : texts.v4.notScored;
  }
  return category.grade === null
    ? `${category.percentage}%`
    : `${category.percentage}% · ${category.grade}`;
};

const categoryDetailBody = (category: CategoryV4, texts: RenderTexts): string => {
  if (category.state === "not_applicable") {
    return `<p class="category-note">${e(stateText(category, texts))}</p>`;
  }
  const note =
    category.state === "unavailable"
      ? `<p class="panel-note">${e(stateText(category, texts))}</p>`
      : "";
  return `${note}${table(category.checkpoints, texts)}`;
};

const details = (model: ReportV4Model, texts: RenderTexts): string =>
  Arr.join(
    Arr.map(model.categories, (category) => {
      const applies = category.state !== "not_applicable";
      const color = applies ? headlineCategoryHex[category.id] : NEUTRAL_HEX;
      const background = applies ? headlineCategoryBgHex[category.id] : NEUTRAL_BG_HEX;
      const compact = !applies || category.checkpoints.length <= COMPACT_ROW_LIMIT;
      return `<section class="category-block${compact ? " compact" : ""}">${blockHeader(color, background, category.label, texts.v4.weight(category.weight), categoryScoreLabel(category, texts))}${categoryDetailBody(category, texts)}</section>`;
    }),
    "",
  );

const panels = (model: ReportV4Model, texts: RenderTexts): string =>
  Arr.join(
    Arr.map(model.panels, (panel) => {
      const compact = panel.checkpoints.length <= COMPACT_ROW_LIMIT;
      return `<section class="category-block${compact ? " compact" : ""}">${blockHeader(NEUTRAL_HEX, NEUTRAL_BG_HEX, panel.label, panel.adoption === null ? "" : texts.v4.adoption(panel.adoption), "")}${panel.note === "" ? "" : `<p class="panel-note">${e(panel.note)}</p>`}${table(panel.checkpoints, texts)}</section>`;
    }),
    "",
  );

/** The body of the print document of a report 4.0. */
/**
 * The overview title and note, and the action plan note. A category headline
 * is not the site score, so these texts name the site score where they use
 * it. Without a score impact, the checkpoint points order the actions.
 * Without actions, the action plan has no note.
 */
const sectionTitles = (
  model: ReportV4Model,
  texts: RenderTexts,
): {
  readonly overview: string;
  readonly overviewNote: string;
  readonly fixNote: string | null;
} => {
  const headline = model.headline;
  const ordered = model.actionOrder === "score_impact";
  // Without actions the plan shows the passed confirmation, so no order applies.
  const hasActions = model.actions.length > 0;
  return headline._tag === "Site"
    ? {
        overview: texts.v4.scoreBuilt,
        overviewNote: texts.v4.scoreBreakdownNote,
        fixNote: !hasActions
          ? null
          : ordered
            ? texts.v4.whatToFixFirstNote
            : texts.v4.whatToFixFirstCheckpointNote,
      }
    : {
        overview: texts.categoryBreakdown,
        // The cover names the category as the headline only when it shows its score.
        overviewNote:
          model.outcome._tag === "Scored"
            ? texts.v4.categoryBreakdownNote(headline.label)
            : texts.v4.categoryBreakdownNeutralNote,
        fixNote: !hasActions
          ? null
          : ordered
            ? texts.v4.whatToFixFirstSiteNote
            : texts.v4.whatToFixFirstCheckpointNote,
      };
};

export const reportBodyV4 = (
  model: ReportV4Model,
  texts: RenderTexts,
  generated: string,
): string => {
  const measurable = model.outcome._tag !== "NotMeasurable";
  const titles = sectionTitles(model, texts);
  const showFixes =
    measurable &&
    (model.actions.length > 0 || (model.outcome._tag === "Scored" && model.assessed > 0));
  const overviewBody = showFixes
    ? `${breakdown(model, texts)}${flowSection(3, texts.v4.whatToFixFirst, titles.fixNote, actionPlan(model, texts))}`
    : breakdown(model, texts);
  const detailedNumber = showFixes ? 4 : 3;
  const sections: ReadonlyArray<string> = [
    cover(model, texts, generated),
    pageSection(2, titles.overview, titles.overviewNote, overviewBody),
    ...(measurable
      ? [
          pageSection(
            detailedNumber,
            texts.detailedResults,
            texts.v4.detailedResultsNote,
            details(model, texts),
          ),
          ...(model.panels.length === 0
            ? []
            : [
                pageSection(
                  detailedNumber + 1,
                  texts.v4.beyondScore,
                  texts.v4.beyondScoreNote,
                  panels(model, texts),
                ),
              ]),
        ]
      : []),
  ];
  return Arr.join(sections, "\n");
};

/**
 * The complete print document of a report 4.0. On WebMCP Audit the cover
 * shows the Agent interfaces score, the same headline as the report page.
 */
export const reportHtmlV4 = (
  report: ReportV4,
  options: PrintOptions,
  site: ReportSite = "isagentready",
): string => {
  const model = reportV4Model(report, site);
  const generated = options.texts.generatedOn(
    formatDate(options.generatedAt, options.texts.locale),
  );
  return printDocument(
    { ...options, extraStyle: `${pageStyle(options.texts, generated)}${STYLE_V4}` },
    model.domain,
    reportBodyV4(model, options.texts, generated),
  );
};
