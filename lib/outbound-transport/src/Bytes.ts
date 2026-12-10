/**
 * Byte helpers of the transport. Elixir keeps header values as binaries. The
 * transport needs two of their properties: `String.valid?/1` for a
 * `Location` value, and a text form for the response map.
 */

import * as Option from "effect/Option";
import * as Str from "effect/String";

const utf8 = new TextDecoder("utf-8");
const nonAscii = /[\u0080-\uffff]/;
const asciiUpper = /[A-Z]+/g;

/** The UTF-16 code unit of the first character, or 0 for an empty text. */
export const charCode = (char: string): number =>
  Option.getOrElse(Str.charCodeAt(char, 0), () => 0);

/** `String.downcase(text, :ascii)`: only A to Z change. */
export const lowerAscii = (text: string): string => {
  if (!nonAscii.test(text)) return Str.toLowerCase(text);
  asciiUpper.lastIndex = 0;
  let match = asciiUpper.exec(text);
  if (match === null) return text;
  let result = "";
  let cursor = 0;
  while (match !== null) {
    result += Str.slice(text, cursor, match.index) + Str.toLowerCase(match[0]);
    cursor = match.index + match[0].length;
    match = asciiUpper.exec(text);
  }
  return result + Str.slice(text, cursor);
};

const isContinuation = (byte: number | undefined): boolean =>
  byte !== undefined && byte >= 0x80 && byte <= 0xbf;

const threeByteLength = (
  bytes: Uint8Array,
  index: number,
  first: number,
  second: number,
): number => {
  const low = first === 0xe0 ? 0xa0 : 0x80;
  const high = first === 0xed ? 0x9f : 0xbf;
  return second >= low && second <= high && isContinuation(bytes[index + 2]) ? 3 : 0;
};

const fourByteLength = (
  bytes: Uint8Array,
  index: number,
  first: number,
  second: number,
): number => {
  const low = first === 0xf0 ? 0x90 : 0x80;
  const high = first === 0xf4 ? 0x8f : 0xbf;
  return second >= low &&
    second <= high &&
    isContinuation(bytes[index + 2]) &&
    isContinuation(bytes[index + 3])
    ? 4
    : 0;
};

/**
 * The length of the multibyte UTF-8 sequence at `index` (RFC 3629, table 3-7
 * of Unicode), or 0 when invalid (overlong, surrogate, above U+10FFFF).
 */
const multiByteLength = (bytes: Uint8Array, index: number, first: number): number => {
  const second = bytes[index + 1];
  if (second === undefined || first < 0xc2) return 0;
  if (first <= 0xdf) return isContinuation(second) ? 2 : 0;
  if (first <= 0xef) return threeByteLength(bytes, index, first, second);
  if (first <= 0xf4) return fourByteLength(bytes, index, first, second);
  return 0;
};

/** `String.valid?/1`: the bytes are valid UTF-8. */
export const isValidUtf8 = (bytes: Uint8Array): boolean => {
  let index = 0;
  while (index < bytes.length) {
    const first = bytes[index] ?? 0;
    if (first <= 0x7f) {
      index += 1;
      continue;
    }
    const length = multiByteLength(bytes, index, first);
    if (length === 0) return false;
    index += length;
  }
  return true;
};

/** One character for each byte (ISO 8859-1). */
export const latin1 = (bytes: Uint8Array): string => {
  let text = "";
  for (let start = 0; start < bytes.length; start += 8192) {
    text += String.fromCharCode(...bytes.subarray(start, start + 8192));
  }
  return text;
};

/** Header bytes as text: UTF-8 when the bytes are valid UTF-8, else one character for each byte. */
export const bytesText = (bytes: Uint8Array): string =>
  isValidUtf8(bytes) ? utf8.decode(bytes) : latin1(bytes);

/** The bytes of a Latin-1 text (each character below 256 is one byte). */
export const latin1Bytes = (text: string): Uint8Array =>
  Uint8Array.from(text, (char) => charCode(char) & 0xff);
