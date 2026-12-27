/**
 * String and number functions with the semantics of the Elixir standard
 * library. Use them where the JavaScript built-in gives a different result.
 * The port guide lists each trap with an example.
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import { encodeUtf8 } from "./utf8.ts";

/**
 * The characters that `String.trim/1` removes (measured on Elixir 1.20).
 * JavaScript `trim()` also removes U+FEFF and keeps U+0085.
 */
const whitespaceClass =
  "\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

const leadingWhitespace = new RegExp(`^[${whitespaceClass}]+`);
const whitespaceCharacter = new RegExp(`^[${whitespaceClass}]$`);

/** Returns true for a character that `String.trim/1` removes. */
export const isElixirWhitespace = (character: string): boolean =>
  whitespaceCharacter.test(character);

/**
 * The end of the text without trailing whitespace. A loop from the end, not
 * the regex `[\s]+$`, which takes quadratic time on a long inner whitespace run.
 */
const trailingEnd = (value: string): number => {
  let end = value.length;
  while (end > 0 && isElixirWhitespace(value[end - 1] ?? "")) {
    end -= 1;
  }
  return end;
};

/** `String.trim_trailing/1`. */
export const trimTrailing = (value: string): string => Str.slice(value, 0, trailingEnd(value));

/** `String.trim_leading/1`. */
export const trimLeading = (value: string): string => Str.replace(value, leadingWhitespace, "");

/** `String.trim/1`. */
export const trim = (value: string): string => trimLeading(trimTrailing(value));

/**
 * `String.trim/2` with a string to remove: removes each leading and trailing
 * occurrence of `characters` as a whole unit.
 */
export const trimString = (value: string, characters: string): string => {
  if (characters === "") {
    return value;
  }
  let start = 0;
  let end = value.length;
  while (Str.startsWith(value, characters, start) && start < end) {
    start += characters.length;
  }
  while (end - characters.length >= start && Str.endsWith(value, characters, end)) {
    end -= characters.length;
  }
  return Str.slice(value, start, end);
};

const nonAscii = /[\u0080-\uffff]/;
const asciiUpper = /[A-Z]+/g;

/**
 * `String.downcase/1`. JavaScript `toLowerCase()` maps a final capital sigma
 * to U+03C2, the only context-sensitive lowercase rule in Unicode. Replacing
 * U+03A3 with U+03C3 first gives the same result as lowering each code point
 * on its own.
 */
export const downcase = (value: string): string =>
  Str.includes("\u03a3")(value)
    ? Str.toLowerCase(Str.replaceAll("\u03a3", "\u03c3")(value))
    : Str.toLowerCase(value);

/** `String.upcase/1`, code point by code point. */
export const upcase = (value: string): string => {
  let result = "";
  for (const character of value) {
    result += Str.toUpperCase(character);
  }
  return result;
};

/** `String.downcase(value, :ascii)`: changes `A` to `Z` only. */
export const downcaseAscii = (value: string): string => {
  if (isAscii(value)) {
    return Str.toLowerCase(value);
  }
  asciiUpper.lastIndex = 0;
  let match = asciiUpper.exec(value);
  if (match === null) {
    return value;
  }
  let result = "";
  let cursor = 0;
  while (match !== null) {
    result += Str.slice(value, cursor, match.index) + Str.toLowerCase(match[0]);
    cursor = match.index + match[0].length;
    match = asciiUpper.exec(value);
  }
  return result + Str.slice(value, cursor);
};

/** True when every character is ASCII (`String.ascii_printable?` is stricter; this is the byte check). */
export const isAscii = (value: string): boolean => !nonAscii.test(value);

/**
 * The separators of `String.split/1`: Unicode white space without the
 * no-break spaces U+00A0, U+2007 and U+202F (measured on Elixir 1.20). One
 * class with one quantifier, so the split is linear.
 */
const splitSeparators =
  /[\t\n\v\f\r \u0085\u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]+/u;

/** `String.split/1`: the words of a text, without empty words. */
export const splitWords = (value: string): ReadonlyArray<string> =>
  Arr.filter(Str.split(value, splitSeparators), (word) => word !== "");

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** `String.graphemes/1`. */
export const graphemes = (value: string): ReadonlyArray<string> =>
  Array.from(segmenter.segment(value), (segment) => segment.segment);

const countCrlfRange = (value: string, start: number, end: number, hasCrlf: boolean): number => {
  if (!hasCrlf || end - start <= 1) {
    return 0;
  }
  let count = 0;
  for (let index = start; index < end - 1; index += 1) {
    if (value[index] === "\r" && value[index + 1] === "\n") {
      count += 1;
      index += 1;
    }
  }
  return count;
};

const countAsciiRange = (value: string, start: number, end: number, hasCrlf: boolean): number =>
  end - start - countCrlfRange(value, start, end, hasCrlf);

const countSegmented = (value: string): number => {
  let count = 0;
  for (const _segment of segmenter.segment(value)) {
    count += 1;
  }
  return count;
};

/**
 * Expands a non-ASCII run one unit to the left (and past `\r` if that unit is `\n`) so
 * combining marks or ZWJ cannot lose their ASCII base and CRLF pairs never split.
 */
const expandWindowStart = (value: string, start: number): number => {
  if (start === 0) {
    return 0;
  }
  const left = start - 1;
  return left > 0 && value[left] === "\n" && value[left - 1] === "\r" ? left - 1 : left;
};

/**
 * Expands a non-ASCII run one unit to the right (and past `\n` if that unit is `\r`) so
 * UAX #29 Prepend characters keep their trailing ASCII character and CRLF pairs never split.
 */
const expandWindowEnd = (value: string, end: number): number => {
  if (end >= value.length) {
    return value.length;
  }
  const right = end + 1;
  return right < value.length && value[end] === "\r" && value[right] === "\n" ? right + 1 : right;
};

/**
 * BMP characters that are guaranteed by UAX #29 to be standalone single-grapheme clusters when
 * combined only with each other (aside from CRLF): tab, LF, CR, printable ASCII (`U+0020..U+007E`),
 * Latin-1/Extended/IPA/Modifiers (`U+00A0..U+02FF`, below combining marks at `U+0300`), common
 * punctuation (`U+2010..U+2027`), and the Euro sign (`U+20AC`).
 */
const complexGrapheme = /[^\t\n\r\u0020-\u007e\u00a0-\u02ff\u2010-\u2027\u20ac]/;
const MAX_MIXED_WINDOWS = 32;

const countMixedGraphemes = (value: string, hasCrlf: boolean): number => {
  const pattern = /[^\t\n\r\u0020-\u007e\u00a0-\u02ff\u2010-\u2027\u20ac]+/g;
  let total = 0;
  let asciiCursor = 0;
  let windowStart = -1;
  let windowEnd = -1;
  let windows = 0;
  for (let match = pattern.exec(value); match !== null; match = pattern.exec(value)) {
    const nextStart = expandWindowStart(value, match.index);
    const nextEnd = expandWindowEnd(value, match.index + match[0].length);
    if (windowStart === -1) {
      windowStart = nextStart;
      windowEnd = nextEnd;
    } else if (nextStart <= windowEnd) {
      windowEnd = nextEnd;
    } else {
      windows += 1;
      if (windows > MAX_MIXED_WINDOWS) {
        return countSegmented(value);
      }
      total += countAsciiRange(value, asciiCursor, windowStart, hasCrlf);
      total += countSegmented(Str.slice(windowStart, windowEnd)(value));
      asciiCursor = windowEnd;
      windowStart = nextStart;
      windowEnd = nextEnd;
    }
  }
  if (windowStart !== -1) {
    total += countAsciiRange(value, asciiCursor, windowStart, hasCrlf);
    total += countSegmented(Str.slice(windowStart, windowEnd)(value));
    asciiCursor = windowEnd;
  }
  return total + countAsciiRange(value, asciiCursor, value.length, hasCrlf);
};

/** `String.length/1` counts grapheme clusters, not UTF-16 code units. */
export const length = (value: string): number => {
  const hasCrlf = Str.includes("\r\n")(value);
  return !complexGrapheme.test(value)
    ? countAsciiRange(value, 0, value.length, hasCrlf)
    : countMixedGraphemes(value, hasCrlf);
};

const scanClusterWindow = (
  prefix: string,
  start: number,
  end: number,
): { readonly count: number; readonly fromOffset: number; readonly toOffset: number } => {
  let count = 0;
  let fromOffset = prefix.length;
  let toOffset = 0;
  for (const segment of segmenter.segment(prefix)) {
    if (count === start) {
      fromOffset = segment.index;
    }
    if (count === end) {
      return { count: count + 1, fromOffset, toOffset };
    }
    count += 1;
    toOffset = segment.index + segment.segment.length;
  }
  return { count, fromOffset, toOffset };
};

const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;

/**
 * Clusters `[start, end)` of `value`. The function segments a window at the
 * start of the text and doubles it until the window holds more than `end`
 * clusters. A boundary before the last cluster of a window is final, because
 * a boundary depends only on the text before it and the character after it.
 * Extending past a trailing high surrogate prevents splitting a surrogate pair.
 */
const sliceClusters = (value: string, start: number, end: number): string => {
  let window = Math.max(end * 4, 64);
  for (;;) {
    const endIndex =
      window < value.length && Option.exists(Str.charCodeAt(window - 1)(value), isHighSurrogate)
        ? window + 1
        : window;
    const prefix = endIndex >= value.length ? value : Str.slice(value, 0, endIndex);
    const { count, fromOffset, toOffset } = scanClusterWindow(prefix, start, end);
    if (count > end || prefix === value) {
      return fromOffset >= toOffset ? "" : Str.slice(value, fromOffset, toOffset);
    }
    window *= 2;
  }
};

/** `String.slice/3` with a start and a count of grapheme clusters. */
export const slice = (value: string, start: number, count: number): string => {
  const take = Math.max(count, 0);
  if (take === 0 || value === "") {
    return "";
  }
  if (start >= 0) {
    const end = start + take;
    // Check only the prefix plus one lookahead code unit so a short slice never scans a long tail.
    const lookahead = value.length <= end ? value : Str.slice(value, 0, end + 1);
    if (isAscii(lookahead) && !Str.includes("\r\n")(lookahead)) {
      return Str.slice(value, start, end);
    }
    return sliceClusters(value, start, end);
  }
  if (isAscii(value) && !Str.includes("\r\n")(value)) {
    const from = Math.max(value.length + start, 0);
    return Str.slice(value, from, from + take);
  }
  const clusters = graphemes(value);
  const from = Math.max(clusters.length + start, 0);
  return Arr.join(clusters.slice(from, from + take), "");
};

const codePointByteSize = (character: string): number =>
  character < "\u0080" ? 1 : character < "\u0800" ? 2 : character.length === 2 ? 4 : 3;

/** `byte_size/1` of the UTF-8 encoding. */
export const byteSize = (value: string): number => {
  if (value.length === 1) {
    return codePointByteSize(value);
  }
  if (isAscii(value)) {
    return value.length;
  }
  if (value.length <= 32) {
    let size = 0;
    for (const character of value) {
      size += codePointByteSize(character);
    }
    return size;
  }
  return encodeUtf8(value).length;
};

/** `binary_slice(value, 0, maxBytes)` without a split UTF-8 sequence at the end. */
export const takeBytes = (value: string, maxBytes: number): string => {
  if (value.length <= maxBytes / 3 || byteSize(value) <= maxBytes) {
    return value;
  }
  let size = 0;
  let index = 0;
  for (const character of value) {
    const characterSize = codePointByteSize(character);
    if (size + characterSize > maxBytes) {
      break;
    }
    size += characterSize;
    index += character.length;
  }
  return Str.slice(value, 0, index);
};

/** `Kernel.round/1`: rounds half away from zero. `Math.round(-2.5)` gives -2, Elixir gives -3. */
export const round = (value: number): number =>
  value < 0 ? -Math.round(-value) : Math.round(value);

/** `Kernel.div/2`: integer division that truncates toward zero. */
export const div = (dividend: number, divisor: number): number => Math.trunc(dividend / divisor);

/** `Kernel.rem/2`: the remainder has the sign of the dividend, as `%` in JavaScript. */
export const rem = (dividend: number, divisor: number): number => dividend % divisor;

const hasSurrogate = /[\ud800-\udfff]/;

/** Compares two strings by code point, which is the byte order of their UTF-8 forms. */
export const compareCodePoints = (left: string, right: string): number => {
  if (left === right) {
    return 0;
  }
  if (!hasSurrogate.test(left) && !hasSurrogate.test(right)) {
    return left < right ? -1 : 1;
  }
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    const leftPoint = Option.getOrElse(Str.codePointAt(leftIndex)(left), () => 0);
    const rightPoint = Option.getOrElse(Str.codePointAt(rightIndex)(right), () => 0);
    if (leftPoint !== rightPoint) {
      return leftPoint - rightPoint;
    }
    leftIndex += leftPoint > 0xffff ? 2 : 1;
    rightIndex += rightPoint > 0xffff ? 2 : 1;
  }
  return leftIndex < left.length ? 1 : -1;
};

/**
 * The iteration order of an Elixir map with string keys, for output that a
 * checker builds from a map (for example `Enum.map(dictionary, ...)`).
 *
 * A map of up to 32 keys iterates in key order: binaries compare by byte, so
 * `"B"` comes before `"a"` and U+FFFF before U+1F600 (a JavaScript sort puts
 * U+1F600 first). A larger map iterates in hash order, which the port does not
 * reproduce. This function then also sorts by key (see the port guide).
 * `Map`, a JSON object and `Record` keep insertion order, so use this
 * function where the order is visible in a result.
 */
export const elixirMapEntries = <V>(
  entries: Iterable<readonly [string, V]>,
): ReadonlyArray<readonly [string, V]> =>
  [...entries].sort(([left], [right]) => compareCodePoints(left, right));
