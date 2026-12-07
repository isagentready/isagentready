/**
 * The two-part readiness badge as standalone SVG. Port of
 * `IsagentreadyWeb.BadgeSVG`: a dark label on the left and a colored value on
 * the right. The text is escaped, and the badge has a `<title>` and an
 * `aria-label` for screen readers.
 */
import { pipe } from "effect/Function";
import * as Str from "effect/String";
import { currentColourBands } from "@isagentready/scanner/current-version";

const HEIGHT = 20;
const FONT_SIZE = 11;
const TEXT_BASELINE = 14;
const CHAR_WIDTH = 6.5;
const SIDE_PADDING = 10;
const FONT_FAMILY = "Verdana,Geneva,DejaVu Sans,sans-serif";
const LABEL = "AI-ready";
/** `ReportHTML.ink_hex/0`. */
const INK = "#1A1D23";

/** `ReportHTML.score_text_hex/1`. */
const scoreTextHex = (score: number | null): string => {
  if (score === null) {
    return "#625D55";
  }
  // The colours of the ranked version: only scans of 2027-01 rank (D5).
  if (score >= currentColourBands.high[0]) {
    return "#0C7B6B";
  }
  return score >= currentColourBands.mid[0] ? "#A16207" : "#C53030";
};

/** `Phoenix.HTML.html_escape/1`. */
const escape = (text: string): string =>
  pipe(
    text,
    Str.replaceAll("&", "&amp;"),
    Str.replaceAll("<", "&lt;"),
    Str.replaceAll(">", "&gt;"),
    Str.replaceAll('"', "&quot;"),
    Str.replaceAll("'", "&#39;"),
  );

/**
 * `String.length/1` counts graphemes. The badge text is a grade, a score or
 * a fixed label: ASCII in each case, so the code unit count is the same.
 */
const sectionWidth = (text: string): number =>
  Math.ceil(Str.length(text) * CHAR_WIDTH) + SIDE_PADDING;

/** An Elixir float prints with a trailing `.0`. `/` in Elixir always gives a float. */
const elixirFloat = (value: number): string =>
  Number.isInteger(value) ? `${value}.0` : String(value);

export const renderBadge = (label: string, value: string, color: string): string => {
  const labelWidth = sectionWidth(label);
  const valueWidth = sectionWidth(value);
  const width = labelWidth + valueWidth;
  const accessible = escape(`${label}: ${value}`);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}" role="img" aria-label="${accessible}">` +
    `<title>${accessible}</title>` +
    `<linearGradient id="s" x2="0" y2="100%"><stop offset="0" stop-color="#bbb" stop-opacity=".1"/><stop offset="1" stop-opacity=".1"/></linearGradient>` +
    `<clipPath id="r"><rect width="${width}" height="${HEIGHT}" rx="3" fill="#fff"/></clipPath>` +
    `<g clip-path="url(#r)">` +
    `<rect width="${labelWidth}" height="${HEIGHT}" fill="${INK}"/>` +
    `<rect x="${labelWidth}" width="${valueWidth}" height="${HEIGHT}" fill="${escape(color)}"/>` +
    `<rect width="${width}" height="${HEIGHT}" fill="url(#s)"/>` +
    `</g>` +
    `<g fill="#fff" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${FONT_SIZE}" aria-hidden="true">` +
    `<text x="${elixirFloat(labelWidth / 2)}" y="${TEXT_BASELINE}">${escape(label)}</text>` +
    `<text x="${elixirFloat(labelWidth + valueWidth / 2)}" y="${TEXT_BASELINE}">${escape(value)}</text>` +
    `</g>` +
    `</svg>\n`
  );
};

/** The badge of a ranked score with its letter grade. */
export const rankedBadge = (score: number, grade: string): string =>
  renderBadge(LABEL, `${grade} ${score}`, scoreTextHex(score));

/** The neutral badge of a domain without a ranked headline. */
export const neutralBadge = (
  value: "not scanned" | "not measurable" | "incomplete" | "score unavailable",
): string => renderBadge(LABEL, value, scoreTextHex(null));

/** The neutral badge for a client that is over its badge quota. */
export const rateLimitedBadge = (): string =>
  renderBadge(LABEL, "rate limited", scoreTextHex(null));
