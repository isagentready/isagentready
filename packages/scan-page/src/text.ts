/**
 * Bounds for text from a scanned site. The page renders each value as text,
 * so markup stays inert. These rules also keep a value from hiding or
 * reordering the text around it.
 */
import { isUnsafeCodePoint } from "@isagentready/report/text";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/** Line feed and tab stay: a code example and a long detail use them. */
const keptControls: ReadonlyArray<number> = [0x09, 0x0a];

/** The unsafe characters of the exports of `packages/report`, without line feed and tab. */
const isUnsafe = (codePoint: number): boolean =>
  !Arr.contains(keptControls, codePoint) && isUnsafeCodePoint(codePoint);

const escapeOf = (codePoint: number): string =>
  `\\u${Str.padStart(4, "0")(Str.toUpperCase(codePoint.toString(16)))}`;

/** The code points of a text, one string each. */
const codePoints = (value: string): ReadonlyArray<string> => Arr.fromIterable(value);

/**
 * Writes each control, bidi or invisible format character as a visible
 * `\uXXXX` escape, as the Markdown export does. A carriage return becomes a
 * line feed first.
 */
export const visibleText = (value: string): string =>
  Arr.join(
    Arr.map(
      codePoints(Str.replaceAll("\r", "\n")(Str.replaceAll("\r\n", "\n")(value))),
      (point) => {
        const codePoint = Option.getOrElse(Str.codePointAt(0)(point), () => 0);
        return isUnsafe(codePoint) ? escapeOf(codePoint) : point;
      },
    ),
    "",
  );

/** The ellipsis that ends a cut value. */
const ellipsis = "…";

/** Cuts a value at `max` code points, after `visibleText`. */
export const boundedText = (value: string, max: number): string => {
  const points = codePoints(visibleText(value));
  return points.length <= max
    ? Arr.join(points, "")
    : `${Arr.join(Arr.take(points, max), "")}${ellipsis}`;
};

/** `boundedText` for an optional value. An empty value becomes `null`. */
export const boundedOptional = (value: unknown, max: number): string | null =>
  typeof value === "string" && Str.trim(value) !== "" ? boundedText(value, max) : null;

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
