/** Text helpers of the exports: escapes, JSON text and backtick fences. */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

/** The code point ranges that a text export never writes raw. */
export const unsafeRanges: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x001f], // C0 controls, with line feed and carriage return
  [0x007f, 0x009f], // DEL and C1 controls
  [0x00ad, 0x00ad], // soft hyphen
  [0x061c, 0x061c], // Arabic letter mark
  [0x180e, 0x180e], // Mongolian vowel separator
  [0x200b, 0x200f], // zero-width characters, left-to-right and right-to-left marks
  [0x2028, 0x202e], // line and paragraph separators, bidi embeddings and overrides
  [0x2060, 0x2064], // word joiner and invisible operators
  [0x2066, 0x206f], // bidi isolates and deprecated format characters
  [0xfeff, 0xfeff], // byte order mark
  [0xfff9, 0xfffb], // interlinear annotation characters
  [0xe0000, 0xe0fff], // tag characters and the variation selectors supplement
];

const hex = (codePoint: number): string =>
  Str.padStart(4, "0")(Str.toUpperCase(codePoint.toString(16)));

/** A pattern that matches one code point of the ranges. */
export const rangePattern = (ranges: ReadonlyArray<readonly [number, number]>): RegExp =>
  new RegExp(
    `[${Arr.join(
      Arr.map(ranges, ([low, high]) =>
        low === high ? `\\u{${hex(low)}}` : `\\u{${hex(low)}}-\\u{${hex(high)}}`,
      ),
      "",
    )}]`,
    "u",
  );

/**
 * The visible escape of a code point: `\uXXXX`, or two such escapes (a
 * surrogate pair) above U+FFFF. Both are valid JSON escapes.
 */
export const escapeOf = (codePoint: number): string => {
  if (codePoint <= 0xffff) {
    return `\\u${hex(codePoint)}`;
  }
  const offset = codePoint - 0x10000;
  return `\\u${hex(0xd800 + Math.floor(offset / 0x400))}\\u${hex(0xdc00 + (offset % 0x400))}`;
};

/** Compiled pattern matching any code point in `unsafeRanges`. */
const unsafePattern = rangePattern(unsafeRanges);

/** True for a control character, a line break or an invisible format character. */
export const isUnsafeCodePoint = (codePoint: number): boolean => {
  if (codePoint < 0x0000 || (codePoint >= 0x0020 && codePoint <= 0x007e)) {
    return false;
  }
  for (const [low, high] of unsafeRanges) {
    if (codePoint >= low && codePoint <= high) {
      return true;
    }
  }
  return false;
};

const codePointOf = (character: string): number =>
  Option.getOrElse(Str.codePointAt(0)(character), () => 0);

/**
 * Writes each unsafe character as a visible `\uXXXX` escape. In a JSON text
 * the escape is a valid JSON escape of the same character.
 */
export const neutralizeControls = (value: string): string => {
  if (!unsafePattern.test(value)) {
    return value;
  }
  let out = "";
  for (const character of value) {
    const codePoint = codePointOf(character);
    out += isUnsafeCodePoint(codePoint) ? escapeOf(codePoint) : character;
  }
  return out;
};

/** True when the text holds a character that `neutralizeControls` escapes. */
export const hasUnsafeCharacter = (value: string): boolean => unsafePattern.test(value);

const encodeJson = Schema.encodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

/** The JSON text of a value, or `null` for a value that JSON cannot hold. */
export const jsonText = (value: unknown): string =>
  Result.getOrElse(encodeJson(value), () => "null");

/** The length of the longest run of backticks in a text. */
export const longestBacktickRun = (value: string): number => {
  let longest = 0;
  let current = 0;
  for (const character of value) {
    current = character === "`" ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return longest;
};

/** `String.trim_trailing/1` of Elixir: removes trailing Unicode white space. */
export const trimTrailing = (value: string): string => {
  const characters = Array.from(value);
  let end = characters.length;
  while (end > 0 && /^[\s\u0085]$/u.test(characters[end - 1] ?? "")) {
    end -= 1;
  }
  return Arr.join(Arr.take(characters, end), "");
};

/** Whitespace runs become one space, without leading or trailing space. */
export const collapseWhitespace = (value: string): string =>
  Arr.join(
    Arr.filter(Str.split(value, /\s+/u), (part) => part !== ""),
    " ",
  );
