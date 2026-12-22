import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  hasUnsafeCharacter,
  isUnsafeCodePoint,
  neutralizeControls,
  unsafeRanges,
} from "../src/text.ts";

const hex4 = (value: number): string =>
  `\\u${Str.padStart(4, "0")(Str.toUpperCase(value.toString(16)))}`;

/** The escape of a code point: a surrogate pair of escapes above U+FFFF. */
const escapeHex = (codePoint: number): string =>
  codePoint <= 0xffff
    ? hex4(codePoint)
    : `${hex4(0xd800 + Math.floor((codePoint - 0x10000) / 0x400))}${hex4(0xdc00 + ((codePoint - 0x10000) % 0x400))}`;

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

  it("writes a tag character as a surrogate pair of escapes", () => {
    expect(neutralizeControls("a\u{E0069}b")).toBe("a\\uDB40\\uDC69b");
    expect(hasUnsafeCharacter("a\u{E0069}b")).toBe(true);
    const decoded = Schema.decodeResult(Schema.fromJsonString(Schema.String))(
      `"${neutralizeControls("\u{E0069}")}"`,
    );
    expect(Result.getOrNull(decoded)).toBe("\u{E0069}");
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

  it("pins the ends of the tag character range independently of the exported table", () => {
    expect(neutralizeControls("a\u{E0000}b\u{E0FFF}c")).toBe("a\\uDB40\\uDC00b\\uDB43\\uDFFFc");
    expect(neutralizeControls("a\u{DFFFF}b\u{E1000}c")).toBe("a\u{DFFFF}b\u{E1000}c");
  });

  it("pins all required unsafe ranges independently of the exported table", () => {
    const sample =
      "\u0000\u001F\u007F\u009F\u00AD\u061C\u180E\u200B\u200F\u2028\u202E\u2060\u2064\u2066\u206F\uFEFF\uFFF9\uFFFB";
    expect(neutralizeControls(sample)).toBe(
      "\\u0000\\u001F\\u007F\\u009F\\u00AD\\u061C\\u180E\\u200B\\u200F\\u2028\\u202E\\u2060\\u2064\\u2066\\u206F\\uFEFF\\uFFF9\\uFFFB",
    );
    expect(neutralizeControls("\u0020\u007E\u00A0\u2065\uFFFC")).toBe(
      "\u0020\u007E\u00A0\u2065\uFFFC",
    );
  });
});
