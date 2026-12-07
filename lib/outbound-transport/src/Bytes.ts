/**
 * Byte helpers of the transport. Elixir keeps header values as binaries. The
 * transport needs two of their properties: `String.valid?/1` for a
 * `Location` value, and a text form for the response map.
 */

import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

const utf8 = new TextDecoder("utf-8");

/** The UTF-16 code unit of the first character, or 0 for an empty text. */
export const charCode = (char: string): number =>
  Option.getOrElse(Str.charCodeAt(char, 0), () => 0);

/** `String.downcase(text, :ascii)`: only A to Z change. */
export const lowerAscii = (text: string): string =>
  Arr.join(
    Arr.map(Array.from(text), (char) =>
      char >= "A" && char <= "Z" ? Str.toLowerCase(char) : char,
    ),
    "",
  );

/**
 * The lead bytes of UTF-8 (RFC 3629, table 3-7 of Unicode): the range of the
 * lead byte, the length of the sequence, and the range of the second byte.
 * The other continuation bytes are 0x80 to 0xBF. A byte outside the table
 * (0x80 to 0xC1, 0xF5 to 0xFF) is invalid.
 */
const leadBytes: ReadonlyArray<
  readonly [low: number, high: number, length: number, secondLow: number, secondHigh: number]
> = [
  [0x00, 0x7f, 1, 0x80, 0xbf],
  [0xc2, 0xdf, 2, 0x80, 0xbf],
  [0xe0, 0xe0, 3, 0xa0, 0xbf],
  [0xe1, 0xec, 3, 0x80, 0xbf],
  [0xed, 0xed, 3, 0x80, 0x9f],
  [0xee, 0xef, 3, 0x80, 0xbf],
  [0xf0, 0xf0, 4, 0x90, 0xbf],
  [0xf1, 0xf3, 4, 0x80, 0xbf],
  [0xf4, 0xf4, 4, 0x80, 0x8f],
];

const inRange = (byte: number | undefined, low: number, high: number): boolean =>
  byte !== undefined && byte >= low && byte <= high;

/** The length of the UTF-8 sequence at `index`, or 0 when it is invalid (overlong, surrogate, above U+10FFFF). */
const sequenceLength = (bytes: Uint8Array, index: number): number => {
  const first = bytes[index] ?? 0;
  const lead = Arr.findFirst(leadBytes, ([low, high]) => first >= low && first <= high);
  if (lead._tag === "None") return 0;
  const [, , length, secondLow, secondHigh] = lead.value;
  if (length > 1 && !inRange(bytes[index + 1], secondLow, secondHigh)) return 0;
  for (let offset = 2; offset < length; offset += 1) {
    if (!inRange(bytes[index + offset], 0x80, 0xbf)) return 0;
  }
  return length;
};

/** `String.valid?/1`: the bytes are valid UTF-8. */
export const isValidUtf8 = (bytes: Uint8Array): boolean => {
  let index = 0;
  while (index < bytes.length) {
    const length = sequenceLength(bytes, index);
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
