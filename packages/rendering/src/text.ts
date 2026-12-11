/**
 * The rules for untrusted text in rendered output. Text from a scanned site
 * (checkpoint details, recommendations, the domain) can
 * reach a PDF, an SVG or a PNG. Each value passes `plainText` and then the
 * escape of its format:
 *
 * - `plainText` removes control, format and invisible characters, joins
 *   white space to one space and bounds the length. A bidi override can then
 *   not reorder the text, a zero-width character cannot hide text, and a
 *   line feed cannot start a new line.
 * - `escapeMarkup` escapes the five characters of HTML and XML markup. The
 *   result is safe as element text and as a double-quoted attribute value.
 *
 * Each function makes one pass over the input.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

const ELLIPSIS = "…";

type Range = readonly [first: number, last: number];

/**
 * The code points that never reach the output: C0 and C1 controls, DEL,
 * bidi controls, zero-width and other invisible format characters, fillers
 * that print as nothing, variation selectors, the tag characters (an
 * invisible copy of ASCII that a text extraction still reads), the byte
 * order mark, surrogates without a pair and the noncharacters that XML 1.0
 * does not allow (with `isNoncharacter`).
 */
const REMOVED: ReadonlyArray<Range> = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0xad, 0xad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xd800, 0xdfff],
  [0xfdd0, 0xfdef],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff9, 0xfffb],
  [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe0fff],
];

/** White space that becomes one plain space. Checked before `REMOVED`. */
const SPACES: ReadonlyArray<Range> = [
  [0x09, 0x0d],
  [0x20, 0x20],
  [0x85, 0x85],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x2800, 0x2800],
  [0x3000, 0x3000],
];

const unicodeRangePattern = (ranges: ReadonlyArray<Range>): string =>
  Arr.join(
    Arr.map(ranges, ([first, last]) =>
      first === last
        ? `\\u{${first.toString(16)}}`
        : `\\u{${first.toString(16)}}-\\u{${last.toString(16)}}`,
    ),
    "",
  );

/** Noncharacters U+FFFE and U+FFFF across all 17 Unicode planes. */
const NONCHARACTERS: ReadonlyArray<Range> = Arr.makeBy(17, (plane) => {
  const base = plane * 0x10000;
  return [base + 0xfffe, base + 0xffff];
});

/** Any `SPACES` range except plain space `U+0020`. */
const NON_PLAIN_SPACES: ReadonlyArray<Range> = Arr.filter(
  SPACES,
  ([first, last]) => !(first === 0x20 && last === 0x20),
);

/**
 * Matches any character that `plainText` must transform or remove: any
 * non-plain space, any removed code point (including lone surrogates), or any
 * Unicode noncharacter.
 */
const needsPlainTextClean = new RegExp(
  `[${unicodeRangePattern([...NON_PLAIN_SPACES, ...REMOVED, ...NONCHARACTERS])}]`,
  "u",
);

const nonPrintableAscii = /[^\x20-\x7e]/;
const hasDoubleSpace = Str.includes("  ");

const inRanges = (ranges: ReadonlyArray<Range>, code: number): boolean => {
  for (const [first, last] of ranges) {
    if (code >= first && code <= last) {
      return true;
    }
  }
  return false;
};

/** U+FFFE, U+FFFF and the same two at the end of each plane. */
const isNoncharacter = (code: number): boolean => (code & 0xfffe) === 0xfffe;

type Kind = "space" | "removed" | "kept";

const kindOf = (character: string): Kind => {
  const code = Option.getOrElse(Str.codePointAt(0)(character), () => 0);
  if (code === 0x20) {
    return "space";
  }
  if (code > 0x20 && code < 0x7f) {
    return "kept";
  }
  if (inRanges(SPACES, code)) {
    return "space";
  }
  return inRanges(REMOVED, code) || isNoncharacter(code) ? "removed" : "kept";
};

/** The ellipsis takes one code point of the bound, and never follows a space. */
const withEllipsis = (
  parts: ReadonlyArray<string>,
  maxCodePoints: number,
): ReadonlyArray<string> => {
  const room = parts.length >= maxCodePoints ? Arr.dropRight(parts, 1) : parts;
  const trimmed = Arr.last(room).pipe(Option.exists((last) => last === " "))
    ? Arr.dropRight(room, 1)
    : room;
  return Arr.append(trimmed, ELLIPSIS);
};

/**
 * The visible text of an untrusted value on one line, with at most
 * `maxCodePoints` code points. A longer value ends with an ellipsis inside
 * the bound. `null` and `undefined` give the empty string. One pass, which
 * stops at the bound.
 */
export const plainText = (value: string | null | undefined, maxCodePoints: number): string => {
  const limit = Math.floor(maxCodePoints);
  if (value === null || value === undefined || value === "" || !(limit >= 1)) {
    return "";
  }
  if (
    value.length <= limit &&
    value[0] !== " " &&
    value[value.length - 1] !== " " &&
    !hasDoubleSpace(value) &&
    (!nonPrintableAscii.test(value) || !needsPlainTextClean.test(value))
  ) {
    return value;
  }
  const parts: Array<string> = [];
  let pendingSpace = false;
  for (const character of value) {
    const kind = kindOf(character);
    if (kind === "space") {
      pendingSpace = parts.length > 0;
      continue;
    }
    if (kind === "removed") {
      continue;
    }
    const next = pendingSpace ? [" ", character] : [character];
    if (parts.length + next.length > limit) {
      return Arr.join(withEllipsis(parts, limit), "");
    }
    parts.push(...next);
    pendingSpace = false;
  }
  return Arr.join(parts, "");
};

const MARKUP: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const markupPattern = /[&<>"']/;

/** Escapes the markup characters of HTML and XML in one pass. */
export const escapeMarkup = (text: string): string => {
  if (!markupPattern.test(text)) {
    return text;
  }
  let out = "";
  for (const character of text) {
    out += MARKUP[character] ?? character;
  }
  return out;
};

/** `plainText`, then `escapeMarkup`: the form of an untrusted value in HTML or SVG. */
export const safeText = (value: string | null | undefined, maxCodePoints: number): string =>
  escapeMarkup(plainText(value, maxCodePoints));
