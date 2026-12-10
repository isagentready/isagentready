import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { hasUnsafeCharacter, isUnsafeCodePoint, neutralizeControls } from "../src/text.ts";

const unsafeRanges: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x00ad, 0x00ad],
  [0x061c, 0x061c],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x206f],
  [0xfeff, 0xfeff],
  [0xfff9, 0xfffb],
];

const escapeHex = (codePoint: number): string =>
  `\\u${Str.padStart(4, "0")(Str.toUpperCase(codePoint.toString(16)))}`;

describe("report text sanitization", () => {
  it("keeps clean ASCII strings unchanged", () => {
    const clean = "No robots.txt file was found (~!@#$%^&*()_+-=[]{}|;':\",./<>? `code`).";
    expect(neutralizeControls("")).toBe("");
    expect(hasUnsafeCharacter("")).toBe(false);
    expect(neutralizeControls(clean)).toBe(clean);
    expect(hasUnsafeCharacter(clean)).toBe(false);
  });

  it("keeps clean Unicode and surrogate pairs unchanged", () => {
    const unicode = "Ünïcödé 日本語 𝔘 😀 🚀";
    expect(neutralizeControls(unicode)).toBe(unicode);
    expect(hasUnsafeCharacter(unicode)).toBe(false);
    // A ZWJ emoji sequence contains U+200D, which is in unsafeRanges.
    expect(hasUnsafeCharacter("👨‍👩‍👧‍👦")).toBe(true);
    expect(neutralizeControls("👨\u200D👩")).toBe("👨\\u200D👩");
  });

  it("leaves lone surrogates untouched", () => {
    const lone = "a\uD800b\uDFFFc";
    expect(isUnsafeCodePoint(0xd800)).toBe(false);
    expect(isUnsafeCodePoint(0xdfff)).toBe(false);
    expect(neutralizeControls(lone)).toBe(lone);
    expect(hasUnsafeCharacter(lone)).toBe(false);
  });

  it("matches every boundary code point in the unsafe range table", () => {
    for (const [low, high] of unsafeRanges) {
      expect(isUnsafeCodePoint(low)).toBe(true);
      expect(isUnsafeCodePoint(high)).toBe(true);

      const lowChar = String.fromCodePoint(low);
      const highChar = String.fromCodePoint(high);
      expect(hasUnsafeCharacter(`a${lowChar}b`)).toBe(true);
      expect(hasUnsafeCharacter(`a${highChar}b`)).toBe(true);
      expect(neutralizeControls(`a${lowChar}b`)).toBe(`a${escapeHex(low)}b`);
      expect(neutralizeControls(`a${highChar}b`)).toBe(`a${escapeHex(high)}b`);

      if (low > 0) {
        const before = low - 1;
        const beforeUnsafe = Arr.some(unsafeRanges, ([a, b]) => before >= a && before <= b);
        expect(isUnsafeCodePoint(before)).toBe(beforeUnsafe);
        const beforeChar = String.fromCodePoint(before);
        expect(hasUnsafeCharacter(`a${beforeChar}b`)).toBe(beforeUnsafe);
        expect(neutralizeControls(`a${beforeChar}b`)).toBe(
          beforeUnsafe ? `a${escapeHex(before)}b` : `a${beforeChar}b`,
        );
      }

      const after = high + 1;
      const afterUnsafe = Arr.some(unsafeRanges, ([a, b]) => after >= a && after <= b);
      expect(isUnsafeCodePoint(after)).toBe(afterUnsafe);
      const afterChar = String.fromCodePoint(after);
      expect(hasUnsafeCharacter(`a${afterChar}b`)).toBe(afterUnsafe);
      expect(neutralizeControls(`a${afterChar}b`)).toBe(
        afterUnsafe ? `a${escapeHex(after)}b` : `a${afterChar}b`,
      );
    }
  });

  it("escapes unsafe characters while preserving surrounding surrogate pairs", () => {
    expect(neutralizeControls("😀\u0000\n\r\u202E𝔘\uFEFF")).toBe(
      "😀\\u0000\\u000A\\u000D\\u202E𝔘\\uFEFF",
    );
    expect(hasUnsafeCharacter("😀\u200B𝔘")).toBe(true);
  });
});
