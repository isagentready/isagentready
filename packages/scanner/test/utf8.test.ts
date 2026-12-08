import { describe, expect, it } from "@effect/vitest";
import * as Str from "effect/String";
import { decodeUtf8, encodeUtf8, sanitizeUtf8 } from "../src/utf8.ts";

const bytes = (...values: ReadonlyArray<number>): Uint8Array => Uint8Array.from(values);

/** A small seeded generator, so a failure names the same input on each run. */
const generator = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state;
  };
};

/** Bytes near the edges of table 3-7: ASCII, lead bytes, continuation bytes and invalid bytes. */
const interesting = [
  0x00, 0x41, 0x7f, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xe1, 0xec,
  0xed, 0xee, 0xef, 0xf0, 0xf1, 0xf3, 0xf4, 0xf5, 0xf7, 0xf8, 0xff, 0xbb,
];

const randomText = (next: () => number): string => {
  const points = [0x41, 0xe9, 0x3b1, 0x20ac, 0xfeff, 0xfffd, 0xd7ff, 0xe000, 0x1f600, 0x10ffff];
  const length = next() % 12;
  let text = "";
  for (let index = 0; index < length; index += 1) {
    text += String.fromCodePoint(points[next() % points.length] ?? 0x41);
  }
  return text;
};

/** Mostly well-formed characters, with an edge byte from `interesting` in about one unit of five. */
const randomBytes = (next: () => number): Uint8Array => {
  const units = next() % 8;
  const parts: Array<number> = [];
  for (let unit = 0; unit < units; unit += 1) {
    if (next() % 5 === 0) {
      parts.push(interesting[next() % interesting.length] ?? 0);
    } else {
      parts.push(...encodeUtf8(Str.slice(0, 2)(randomText(next))));
    }
  }
  return Uint8Array.from(parts);
};

/**
 * The well-formed text of the input, or undefined. The WHATWG decoder replaces each ill-formed
 * part with U+FFFD, so the input is well-formed exactly when the text encodes to the same bytes.
 */
const lenientDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
const oracle = (input: Uint8Array): string | undefined => {
  const text = lenientDecoder.decode(input);
  const encoded = encodeUtf8(text);
  return encoded.length === input.length && encoded.every((value, index) => value === input[index])
    ? text
    : undefined;
};

describe("sanitizeUtf8", () => {
  it("keeps a byte order mark", () => {
    expect(sanitizeUtf8(bytes(0xef, 0xbb, 0xbf, 0x41))).toBe("\u{feff}A");
  });

  it("replaces each invalid byte with one U+FFFD", () => {
    expect(sanitizeUtf8(bytes(0x41, 0xc0, 0xaf, 0x42))).toBe("A\u{fffd}\u{fffd}B");
    expect(sanitizeUtf8(bytes(0xed, 0xa0, 0x80))).toBe("\u{fffd}\u{fffd}\u{fffd}");
    expect(sanitizeUtf8(bytes(0xf4, 0x90, 0x80, 0x80))).toBe("\u{fffd}\u{fffd}\u{fffd}\u{fffd}");
  });

  it("replaces an incomplete sequence at the end with one U+FFFD", () => {
    expect(sanitizeUtf8(bytes(0x41, 0xe2, 0x82))).toBe("A\u{fffd}");
    expect(sanitizeUtf8(bytes(0x41, 0xf0, 0x80))).toBe("A\u{fffd}");
  });

  it("decodes well-formed text as the text", () => {
    const next = generator(7);
    for (let round = 0; round < 2_000; round += 1) {
      const text = randomText(next);
      expect(sanitizeUtf8(encodeUtf8(text))).toBe(text);
    }
  });

  it("gives the WHATWG text for each well-formed input", () => {
    const next = generator(11);
    let wellFormed = 0;
    for (let round = 0; round < 20_000; round += 1) {
      const input = randomBytes(next);
      const expected = oracle(input);
      if (expected !== undefined) {
        wellFormed += 1;
        expect(sanitizeUtf8(input)).toBe(expected);
      }
    }
    expect(wellFormed).toBeGreaterThan(1_000);
  });
});

describe("decodeUtf8", () => {
  it("accepts exactly the well-formed inputs", () => {
    const next = generator(13);
    for (let round = 0; round < 20_000; round += 1) {
      const input = randomBytes(next);
      expect(decodeUtf8(input)).toBe(oracle(input));
    }
  });

  it("tells an encoded U+FFFD from a replaced part", () => {
    expect(decodeUtf8(bytes(0xef, 0xbf, 0xbd))).toBe("\u{fffd}");
    expect(decodeUtf8(bytes(0xe2, 0xef, 0xbf, 0xbd))).toBeUndefined();
    expect(sanitizeUtf8(bytes(0xf0, 0x9f, 0xef, 0xbf, 0xbd))).toBe("\u{fffd}\u{fffd}\u{fffd}");
  });

  it("refuses a surrogate and an overlong form", () => {
    expect(decodeUtf8(bytes(0xed, 0xa0, 0x80))).toBeUndefined();
    expect(decodeUtf8(bytes(0xc0, 0x80))).toBeUndefined();
    expect(decodeUtf8(bytes(0x41, 0xe2, 0x82, 0xac))).toBe("A\u{20ac}");
  });

  it("decodes only the slice of a nonzero-offset view", () => {
    const ascii = Uint8Array.of(0x58, 0x41, 0x59).subarray(1, 2);
    expect(sanitizeUtf8(ascii)).toBe("A");
    expect(decodeUtf8(ascii)).toBe("A");

    const besideInvalid = Uint8Array.of(0xef, 0xbf, 0xbd, 0x41, 0x80).subarray(3, 4);
    expect(sanitizeUtf8(besideInvalid)).toBe("A");
    expect(decodeUtf8(besideInvalid)).toBe("A");

    const illFormed = Uint8Array.of(0x58, 0x80, 0x59).subarray(1, 2);
    expect(sanitizeUtf8(illFormed)).toBe("\u{fffd}");
    expect(decodeUtf8(illFormed)).toBeUndefined();
  });
});
