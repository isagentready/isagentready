/**
 * Bounds for text from a scanned site. A page or a client shows each value as text,
 * so markup stays inert. These rules also keep a value from hiding or
 * reordering the text around it.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { escapeOf, isUnsafeCodePoint, rangePattern, unsafeRanges } from "./text.ts";

/** Line feed and tab stay: a code example and a long detail use them. */
const keptControls: ReadonlyArray<number> = [0x09, 0x0a];

/** Excludes `keptControls` from `unsafeRanges` and includes carriage return (`0x0d`). */
const deriveTransformRanges = (
  ranges: ReadonlyArray<readonly [number, number]>,
): ReadonlyArray<readonly [number, number]> => {
  const out: Array<readonly [number, number]> = [[0x0d, 0x0d]];
  for (const [low, high] of ranges) {
    let cursor = low;
    for (const kept of keptControls) {
      if (kept >= cursor && kept <= high) {
        if (kept > cursor) {
          out.push([cursor, kept - 1]);
        }
        cursor = kept + 1;
      }
    }
    if (cursor <= high) {
      out.push([cursor, high]);
    }
  }
  return out;
};

/** Compiled pattern matching any character that `visibleText` must escape or normalize. */
const needsTransformPattern = rangePattern(deriveTransformRanges(unsafeRanges));

/** The unsafe characters of the exports of `packages/report`, without line feed and tab. */
const isUnsafe = (codePoint: number): boolean =>
  codePoint !== 0x09 && codePoint !== 0x0a && isUnsafeCodePoint(codePoint);

/**
 * Writes each control, bidi or invisible format character as a visible
 * `\uXXXX` escape, as the Markdown export does. A carriage return becomes a
 * line feed first.
 */
export const visibleText = (value: string): string => {
  if (!needsTransformPattern.test(value)) {
    return value;
  }
  const normalized = Str.includes("\r")(value)
    ? Str.replaceAll("\r", "\n")(Str.replaceAll("\r\n", "\n")(value))
    : value;
  if (!needsTransformPattern.test(normalized)) {
    return normalized;
  }
  let out = "";
  for (const point of normalized) {
    const codePoint = Option.getOrElse(Str.codePointAt(0)(point), () => 0);
    out += isUnsafe(codePoint) ? escapeOf(codePoint) : point;
  }
  return out;
};

/**
 * A site text on one line. A tab and a line break also become a visible
 * escape, so the text cannot look like more than one field of a report.
 */
export const lineText = (value: string): string =>
  Str.replaceAll("\t", escapeOf(0x09))(Str.replaceAll("\n", escapeOf(0x0a))(visibleText(value)));

/** The ellipsis that ends a cut value. */
const ellipsis = "…";

/** Cuts a value at `max` code points, after `visibleText`. */
export const boundedText = (value: string, max: number): string => {
  const visible = visibleText(value);
  if (visible.length <= max) {
    return visible;
  }
  const limit = Number.isNaN(max) ? 0 : Math.max(0, Math.floor(max));
  const parts: Array<string> = [];
  for (const point of visible) {
    if (parts.length >= limit) {
      return `${Arr.join(parts, "")}${ellipsis}`;
    }
    parts.push(point);
  }
  return parts.length <= max ? visible : `${Arr.join(parts, "")}${ellipsis}`;
};

/** The limits of each text field, in code points. */
export const limits = {
  name: 300,
  details: 2_000,
  why: 2_000,
  recommendation: 4_000,
  codeExample: 8_000,
  errorMessage: 1_000,
  provider: 100,
  referenceTitle: 240,
  referenceUrl: 2_048,
  trainingDetails: 1_000,
} as const;
