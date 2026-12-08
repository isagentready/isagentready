/**
 * UTF-8 decoding with the rules of Erlang `unicode:characters_to_binary/1`.
 *
 * A well-formed sequence follows table 3-7 of the Unicode standard (no
 * overlong form, no surrogate, nothing above U+10FFFF).
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

const replacement = String.fromCharCode(0xfffd);

/**
 * The well-formed lead bytes (table 3-7 of the Unicode standard): the lowest
 * and highest lead byte, the sequence length, and the range of the second byte.
 */
const leadRanges: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [0xc2, 0xdf, 2, 0x80, 0xbf],
  [0xe0, 0xe0, 3, 0xa0, 0xbf],
  [0xe1, 0xec, 3, 0x80, 0xbf],
  [0xed, 0xed, 3, 0x80, 0x9f],
  [0xee, 0xef, 3, 0x80, 0xbf],
  [0xf0, 0xf0, 4, 0x90, 0xbf],
  [0xf1, 0xf3, 4, 0x80, 0xbf],
  [0xf4, 0xf4, 4, 0x80, 0x8f],
];

/** The indexes from `from` up to, not including, `to`. `Arr.range` is inclusive and never empty. */
const indexes = (from: number, to: number): ReadonlyArray<number> =>
  from < to ? Arr.range(from, to - 1) : [];

const isContinuation = (value: number | undefined, low = 0x80, high = 0xbf): boolean =>
  value !== undefined && value >= low && value <= high;

/** The length of the well-formed sequence at `index`, or 0 when it is not well-formed. */
const sequenceLength = (bytes: Uint8Array, index: number): number => {
  const first = bytes[index] ?? 0;
  if (first < 0x80) {
    return 1;
  }
  const range = Arr.findFirst(leadRanges, ([low, high]) => first >= low && first <= high);
  if (Option.isNone(range)) {
    return 0;
  }
  const [, , length, secondLow, secondHigh] = range.value;
  const tailValid = Arr.every(indexes(2, length), (offset) =>
    isContinuation(bytes[index + offset]),
  );
  return isContinuation(bytes[index + 1], secondLow, secondHigh) && tailValid ? length : 0;
};

/** The sequence length that Erlang reads from a lead byte, without the ranges of table 3-7. */
const erlangLength = (first: number): number => {
  if (first >= 0xc0 && first <= 0xdf) {
    return 2;
  }
  if (first >= 0xe0 && first <= 0xef) {
    return 3;
  }
  return first >= 0xf0 && first <= 0xf7 ? 4 : 0;
};

/**
 * True when the bytes from `index` to the end are an incomplete sequence for
 * Erlang: a lead byte 0xC0 to 0xF7, fewer bytes than its length, and only
 * continuation bytes after it. Erlang does not check the ranges of table 3-7
 * here, so `F0 80` at the end gives one U+FFFD.
 */
const isIncompleteTail = (bytes: Uint8Array, index: number): boolean => {
  const expected = erlangLength(bytes[index] ?? 0);
  return (
    expected > 0 &&
    bytes.length - index < expected &&
    Arr.every(indexes(index + 1, bytes.length), (offset) => isContinuation(bytes[offset]))
  );
};

const decodeSequence = (bytes: Uint8Array, index: number, length: number): string => {
  const first = bytes[index] ?? 0;
  if (length === 1) {
    return String.fromCharCode(first);
  }
  const masks = [0, 0, 0x1f, 0x0f, 0x07];
  let codePoint = first & (masks[length] ?? 0);
  for (let offset = 1; offset < length; offset += 1) {
    codePoint = (codePoint << 6) | ((bytes[index + offset] ?? 0) & 0x3f);
  }
  return String.fromCodePoint(codePoint);
};

/**
 * `Fetcher.sanitize_text_body/1`: valid UTF-8 text. Each invalid byte becomes
 * one U+FFFD. An incomplete sequence at the end becomes one U+FFFD.
 * `TextDecoder` replaces a maximal invalid subpart with one U+FFFD, so it
 * can give fewer replacement characters.
 */
export const sanitizeUtf8 = (bytes: Uint8Array): string =>
  wellFormedText(bytes) ?? sanitizeBytewise(bytes);

/**
 * The native WHATWG decoder, which keeps a byte order mark. For well-formed input it gives the
 * same text as the byte loop. Each ill-formed part becomes U+FFFD, possibly fewer of them than
 * Erlang gives, so the result counts only when the input is well-formed.
 */
const nativeDecoder = new TextDecoder("utf-8", { ignoreBOM: true });

/**
 * The text of well-formed input, or undefined. The input is well-formed exactly when the decoded
 * text has no U+FFFD that the input does not hold as the bytes EF BF BD.
 */
const wellFormedText = (bytes: Uint8Array): string | undefined => {
  const text = nativeDecoder.decode(bytes);
  return Str.includes(replacement)(text) &&
    replacementCount(text) !== encodedReplacementCount(bytes)
    ? undefined
    : text;
};

const replacementCount = (text: string): number => Str.split(replacement)(text).length - 1;

/** The number of encoded U+FFFD (EF BF BD) in the input. */
const encodedReplacementCount = (bytes: Uint8Array): number => {
  let count = 0;
  for (let index = bytes.indexOf(0xef); index !== -1; index = bytes.indexOf(0xef, index + 1)) {
    if (bytes[index + 1] === 0xbf && bytes[index + 2] === 0xbd) {
      count += 1;
    }
  }
  return count;
};

/** The byte loop with the replacement rules of Erlang, for ill-formed input. */
const sanitizeBytewise = (bytes: Uint8Array): string => {
  const parts: Array<string> = [];
  let index = 0;
  let runStart = 0;
  while (index < bytes.length) {
    const first = bytes[index] ?? 0;
    if (first < 0x80) {
      index += 1;
      continue;
    }
    const length = sequenceLength(bytes, index);
    if (length > 0) {
      parts.push(asciiRun(bytes, runStart, index), decodeSequence(bytes, index, length));
      index += length;
      runStart = index;
      continue;
    }
    parts.push(asciiRun(bytes, runStart, index), replacement);
    if (isIncompleteTail(bytes, index)) {
      return Arr.join(parts, "");
    }
    index += 1;
    runStart = index;
  }
  parts.push(asciiRun(bytes, runStart, bytes.length));
  return Arr.join(parts, "");
};

const asciiDecoder = new TextDecoder();

/** The text of bytes below 0x80: for ASCII, UTF-8 decoding gives each byte as its character. */
const asciiRun = (bytes: Uint8Array, start: number, end: number): string =>
  asciiDecoder.decode(bytes.subarray(start, end));

/** Decodes UTF-8 bytes. Returns `undefined` for an invalid sequence, as `String.valid?/1`. */
export const decodeUtf8 = (bytes: Uint8Array): string | undefined => wellFormedText(bytes);

/** Encodes a string as UTF-8. */
export const encodeUtf8 = (value: string): Uint8Array => new TextEncoder().encode(value);
