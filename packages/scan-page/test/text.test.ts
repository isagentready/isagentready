import { describe, expect, it, vi } from "@effect/vitest";
import { unsafeRanges } from "@isagentready/report/text";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { boundedOptional, boundedText, visibleText } from "../src/text.ts";

const hex4 = (value: number): string =>
  `\\u${Str.padStart(4, "0")(Str.toUpperCase(value.toString(16)))}`;

/** The escape of a code point: a surrogate pair of escapes above U+FFFF. */
const escapeHex = (codePoint: number): string =>
  codePoint <= 0xffff
    ? hex4(codePoint)
    : `${hex4(0xd800 + Math.floor((codePoint - 0x10000) / 0x400))}${hex4(0xdc00 + ((codePoint - 0x10000) % 0x400))}`;

const expectedVisibleChar = (codePoint: number): string => {
  if (codePoint === 0x09 || codePoint === 0x0a) {
    return String.fromCodePoint(codePoint);
  }
  if (codePoint === 0x0d) {
    return "\n";
  }
  const unsafe = Arr.some(unsafeRanges, ([low, high]) => codePoint >= low && codePoint <= high);
  return unsafe ? escapeHex(codePoint) : String.fromCodePoint(codePoint);
};

describe("visibleText", () => {
  it("keeps clean ASCII including tabs and line feeds unchanged", () => {
    const clean = "line one\n\tindented line two with printable ASCII ~!@#$%^&*()";
    expect(visibleText("")).toBe("");
    expect(visibleText(clean)).toBe(clean);
  });

  it("keeps clean Unicode and surrogate pairs unchanged", () => {
    const unicode = "Ünïcödé 日本語 𝔘 😀\n\tnext line";
    expect(visibleText(unicode)).toBe(unicode);
  });

  it("normalizes CRLF and lone CR to LF", () => {
    expect(visibleText("a\r\nb\rc\r\r\nd")).toBe("a\nb\nc\n\nd");
    expect(visibleText("😀\r\n𝔘\r\tkept")).toBe("😀\n𝔘\n\tkept");
  });

  it("handles every boundary code point in the unsafe range table", () => {
    const extraPoints = [0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e];
    for (const point of extraPoints) {
      expect(visibleText(`a${String.fromCodePoint(point)}b`)).toBe(
        `a${expectedVisibleChar(point)}b`,
      );
    }

    for (const [low, high] of unsafeRanges) {
      const candidates = [low > 0 ? low - 1 : low, low, high, high + 1];
      for (const codePoint of candidates) {
        const ch = String.fromCodePoint(codePoint);
        expect(visibleText(`a${ch}b`)).toBe(`a${expectedVisibleChar(codePoint)}b`);
      }
    }
  });

  it("escapes unsafe characters while preserving surrogate pairs and lone surrogates", () => {
    expect(visibleText("😀\u0000\r\n\t\u202E𝔘\uD800\uFEFF")).toBe(
      "😀\\u0000\n\t\\u202E𝔘\uD800\\uFEFF",
    );
  });

  it("pins the ends of the tag character range independently of the exported table", () => {
    expect(visibleText("a\u{E0000}b\u{E0FFF}c")).toBe("a\\uDB40\\uDC00b\\uDB43\\uDFFFc");
    expect(visibleText("a\u{DFFFF}b\u{E1000}c")).toBe("a\u{DFFFF}b\u{E1000}c");
  });

  it("pins all required unsafe ranges independently of the exported table", () => {
    const sample =
      "\u0000\u0008\t\n\u000B\r\u001F\u007F\u009F\u00AD\u061C\u180E\u200B\u200F\u2028\u202E\u2060\u2064\u2066\u206F\uFEFF\uFFF9\uFFFB";
    expect(visibleText(sample)).toBe(
      "\\u0000\\u0008\t\n\\u000B\n\\u001F\\u007F\\u009F\\u00AD\\u061C\\u180E\\u200B\\u200F\\u2028\\u202E\\u2060\\u2064\\u2066\\u206F\\uFEFF\\uFFF9\\uFFFB",
    );
  });
});

describe("boundedText", () => {
  it("returns clean strings within the bound unchanged", () => {
    expect(boundedText("", 0)).toBe("");
    expect(boundedText("hello", 5)).toBe("hello");
    expect(boundedText("hello", 10)).toBe("hello");
  });

  it("counts surrogate pairs as single code points when bounding", () => {
    expect(boundedText("😀😀", 2)).toBe("😀😀");
    expect(boundedText("😀😀😀", 2)).toBe("😀😀…");
    expect(boundedText("😀", 1.5)).toBe("😀");
    expect(boundedText("a", 0)).toBe("…");
  });

  it("matches Array.take semantics for fractional, negative, NaN, and infinite limits", () => {
    expect(boundedText("abc", 1.5)).toBe("a…");
    expect(boundedText("abc", Number.NaN)).toBe("…");
    expect(boundedText("", Number.NaN)).toBe("…");
    expect(boundedText("abc", -1)).toBe("…");
    expect(boundedText("", -1)).toBe("…");
    expect(boundedText("abc", Number.POSITIVE_INFINITY)).toBe("abc");
  });

  it("bounds after visibleText escaping", () => {
    expect(boundedText("a\u0000b", 7)).toBe("a\\u0000…");
    expect(boundedText("a\u0000b", 8)).toBe("a\\u0000b");
  });

  it("does not allocate code-point arrays via Array.from on clean strings", () => {
    const spy = vi.spyOn(Array, "from");
    expect(visibleText("Clean ASCII text\n\twith tab and 😀")).toBe(
      "Clean ASCII text\n\twith tab and 😀",
    );
    expect(boundedText("Clean ASCII text\n\twith tab and 😀", 100)).toBe(
      "Clean ASCII text\n\twith tab and 😀",
    );
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("boundedOptional", () => {
  it("returns null for non-strings and blank strings", () => {
    expect(boundedOptional(null, 10)).toBeNull();
    expect(boundedOptional(undefined, 10)).toBeNull();
    expect(boundedOptional(42, 10)).toBeNull();
    expect(boundedOptional("   \t\n ", 10)).toBeNull();
  });

  it("bounds non-empty strings", () => {
    expect(boundedOptional("abcdef", 4)).toBe("abcd…");
  });
});
