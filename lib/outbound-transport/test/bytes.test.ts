import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import { bytesText, isValidUtf8, latin1, latin1Bytes, lowerAscii } from "../src/Bytes.ts";

describe("Bytes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates single-byte UTF-8 boundaries across all 256 byte values", () => {
    for (let byte = 0; byte <= 0xff; byte += 1) {
      expect(isValidUtf8(Uint8Array.of(byte))).toBe(byte <= 0x7f);
    }
  });

  it("validates RFC 3629 multibyte UTF-8 boundaries, overlongs, surrogates, and truncation", () => {
    const valid: ReadonlyArray<ReadonlyArray<number>> = [
      [],
      [0x41, 0x7a],
      [0xc2, 0x80],
      [0xdf, 0xbf],
      [0xe0, 0xa0, 0x80],
      [0xe1, 0x80, 0x80],
      [0xec, 0xbf, 0xbf],
      [0xed, 0x80, 0x80],
      [0xed, 0x9f, 0xbf],
      [0xee, 0x80, 0x80],
      [0xef, 0xbf, 0xbf],
      [0xf0, 0x90, 0x80, 0x80],
      [0xf1, 0x80, 0x80, 0x80],
      [0xf3, 0xbf, 0xbf, 0xbf],
      [0xf4, 0x8f, 0xbf, 0xbf],
    ];
    for (const sequence of valid) {
      expect(isValidUtf8(Uint8Array.from(sequence))).toBe(true);
    }

    const invalid: ReadonlyArray<ReadonlyArray<number>> = [
      [0xc0, 0x80],
      [0xc1, 0xbf],
      [0xc2],
      [0xc2, 0x7f],
      [0xc2, 0xc0],
      [0xe0, 0x9f, 0xbf],
      [0xe0, 0xa0],
      [0xe0, 0xa0, 0x7f],
      [0xed, 0xa0, 0x80],
      [0xed, 0xbf, 0xbf],
      [0xee, 0x80],
      [0xf0, 0x8f, 0xbf, 0xbf],
      [0xf0, 0x90, 0x80],
      [0xf0, 0x90, 0x80, 0xc0],
      [0xf4, 0x90, 0x80, 0x80],
      [0xf5, 0x80, 0x80, 0x80],
      [0xff],
    ];
    for (const sequence of invalid) {
      expect(isValidUtf8(Uint8Array.from(sequence))).toBe(false);
    }
  });

  it("decodes valid UTF-8 as UTF-8 and falls back to Latin-1 for invalid bytes", () => {
    expect(bytesText(Uint8Array.of(0xc3, 0xa9))).toBe("é");
    expect(bytesText(Uint8Array.of(0xe9))).toBe("é");
    expect(latin1(latin1Bytes("A\u00ff"))).toBe("A\u00ff");
  });

  it("lowercases only ASCII A-Z without allocating via Array.from", () => {
    const arrayFromSpy = vi.spyOn(Array, "from");
    expect(lowerAscii("Content-Type")).toBe("content-type");
    expect(lowerAscii("already-lower")).toBe("already-lower");
    expect(lowerAscii("ÄÉİΣ")).toBe("ÄÉİΣ");
    expect(lowerAscii("ÄBΣ-D")).toBe("ÄbΣ-d");
    expect(arrayFromSpy).not.toHaveBeenCalled();
  });
});
