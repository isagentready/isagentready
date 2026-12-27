/**
 * The places where JavaScript and Elixir give different results. Each
 * expectation is the Elixir result (measured on Elixir 1.20, OTP 28).
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import {
  byteSize,
  compareCodePoints,
  div,
  downcase,
  elixirMapEntries,
  downcaseAscii,
  isAscii,
  length,
  rem,
  round,
  slice,
  takeBytes,
  trim,
  trimString,
} from "../src/elixir.ts";
import {
  decodeJson,
  decodeJsonLiterals,
  isJsonArray,
  isJsonObject,
  JsonNumber,
} from "../src/json.ts";
import { truncateBytes } from "../src/text.ts";
import { newUri, parseUri } from "../src/uri.ts";
import { sanitizeUtf8 } from "../src/utf8.ts";
import { repeat } from "./support/text.ts";

const replacementCharacter = String.fromCharCode(0xfffd);

// The formatter writes some escapes as literal characters, so the test builds them.
const bom = String.fromCharCode(0xfeff);
const zeroWidthSpace = String.fromCharCode(0x200b);
const nbsp = String.fromCharCode(0xa0);
const ideographicSpace = String.fromCharCode(0x3000);
const lineSeparator = String.fromCharCode(0x2028);

describe("String.trim/1", () => {
  it("removes U+0085 and keeps U+FEFF and U+200B, unlike JavaScript trim()", () => {
    expect(trim("\u0085x\u0085")).toBe("x");
    expect(Str.trim("\u0085x\u0085")).toBe("\u0085x\u0085");
    expect(trim(`${bom}x`)).toBe(`${bom}x`);
    expect(Str.trim(`${bom}x`)).toBe("x");
    expect(trim(`${zeroWidthSpace}x`)).toBe(`${zeroWidthSpace}x`);
    expect(trim(`${nbsp}${ideographicSpace}x${lineSeparator}`)).toBe("x");
  });

  it("String.trim/2 removes a repeated unit", () => {
    expect(trimString("__a_b__", "_")).toBe("a_b");
    expect(trimString("nnn", "n")).toBe("");
  });
});

describe("String.downcase/1", () => {
  it("maps each code point on its own, without the final sigma rule", () => {
    expect(downcase("ΣΑΣ ΑΣ")).toBe("σασ ασ");
    expect(Str.toLowerCase("ΣΑΣ")).toBe("σας");
    expect(downcase("İSTANBUL ẞ")).toBe("i̇stanbul ß");
    expect(downcase("ASCII ONLY 123")).toBe("ascii only 123");
    expect(downcase("Café - naïve Σ")).toBe("café - naïve σ");
  });

  it("String.downcase(value, :ascii) changes only A to Z", () => {
    expect(downcaseAscii("ÄBC")).toBe("Äbc");
    expect(downcaseAscii("ASCII-123_XYZ")).toBe("ascii-123_xyz");
    expect(downcaseAscii("already lower")).toBe("already lower");
    expect(downcaseAscii("ΣΑΣ-HREF")).toBe("ΣΑΣ-href");
  });

  it("isAscii detects characters above U+007F", () => {
    expect(isAscii("")).toBe(true);
    expect(isAscii("\u0000AZaz09\u007f")).toBe(true);
    expect(isAscii("\u0080")).toBe(false);
    expect(isAscii("abcédef")).toBe(false);
    expect(isAscii("😀")).toBe(false);
  });
});

describe("String.length/1 and String.slice/3", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("count grapheme clusters, not UTF-16 code units", () => {
    expect(length("👍🏽🇳🇱")).toBe(2);
    expect("👍🏽🇳🇱".length).toBe(8);
    expect(length("é")).toBe(1);
    expect(length("a\r\nb")).toBe(3);
    expect(length("a\r\nb\r\n")).toBe(4);
    expect(length("plain ascii")).toBe(11);
    expect(slice("👍🏽👍🏽👍🏽", 1, 1)).toBe("👍🏽");
    expect(slice("a👨‍👩‍👧‍👦bc", 1, 2)).toBe("👨‍👩‍👧‍👦b");
    expect(slice("abc", 10, 2)).toBe("");
    expect(slice("abc", 1, 0)).toBe("");
    expect(slice("abc", -2, 2)).toBe("bc");
    expect(slice("a\r\nb", 1, 1)).toBe("\r\n");
  });

  it("counts and slices non-ASCII clusters without allocating a grapheme array via Array.from", () => {
    const fromSpy = vi.spyOn(Array, "from");
    expect(length("© 2026 • 👍🏽🇳🇱")).toBe(11);
    expect(slice("© 2026 • 👍🏽🇳🇱", 9, 2)).toBe("👍🏽🇳🇱");
    expect(fromSpy.mock.calls.length).toBe(0);
  });

  it("slices a short prefix of a 2M-character string in bounded time and respects lookahead boundaries", () => {
    // Lookahead catches combining marks and CRLF right at the boundary of `end`.
    expect(slice("abc\u0301def", 0, 3)).toBe("abc\u0301");
    expect(slice("ab\r\ncd", 0, 3)).toBe("ab\r\n");
    // Internal window must not split a trailing high surrogate pair at the 64-unit boundary.
    const surrogateBoundary = `a${Str.repeat("\u0301", 62)}\u{E0100}b`;
    expect(slice(surrogateBoundary, 0, 1)).toBe(`a${Str.repeat("\u0301", 62)}\u{E0100}`);

    const longAscii = Str.repeat("a", 2_000_000);
    // Warm up and verify 80 short prefix slices finish well within bounded prefix time.
    expect(slice(longAscii, 0, 20)).toBe(Str.repeat("a", 20));
    const started = performance.now();
    for (let index = 0; index < 80; index += 1) {
      expect(slice(longAscii, 0, 20)).toBe(Str.repeat("a", 20));
    }
    expect(performance.now() - started).toBeLessThan(25);
  });

  it("matches Intl.Segmenter across tricky ASCII and non-ASCII grapheme boundaries", () => {
    const reference = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    const referenceLength = (text: string): number => Array.from(reference.segment(text)).length;
    const cases = [
      "",
      "plain ascii",
      "a\r\nb\r\n",
      "e\u0301",
      "ab\u0301cd",
      "a\r\n\u0301b",
      "\r\né\r\n",
      "\u0600a",
      "\u0600ab",
      "\u0600a\u0301b",
      "\u0600\r\nb",
      "a\u0301b\u0301c\u0301",
      `© 2026 ${String.fromCharCode(0x2014)} All rights reserved • café 👍🏽🇳🇱 👨‍👩‍👧‍👦`,
      `prefix\r\n\u0600x\u0301\r\n${Str.repeat("ascii ", 50)}é${Str.repeat("tail", 20)}\r\n`,
    ];
    for (const sample of cases) {
      expect(length(sample)).toBe(referenceLength(sample));
    }
  });

  it("counts graphemes of large mostly-ASCII text with occasional non-ASCII symbols quickly", () => {
    const chunk = "Welcome to our privacy policy for agents. Copyright © 2026 • Contact: café.\n";
    const doc = Str.repeat(chunk, 2000);
    // Warm up once, then verify 5 calls finish well under the old ~350 ms Intl.Segmenter cost.
    expect(length(doc)).toBe(doc.length);
    const started = performance.now();
    for (let index = 0; index < 5; index += 1) {
      expect(length(doc)).toBe(doc.length);
    }
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe("Elixir map order", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("orders string keys by UTF-8 bytes, as a small Elixir map iterates", () => {
    // Measured: Map.keys/1 of a map with these keys in the Docker image of the application.
    const keys = ["b", "a", "é", "\uFFFF", "😀", "B", "aa", ""];
    expect(
      Arr.map(elixirMapEntries(Arr.map(keys, (key) => [key, 1] as const)), ([key]) => key),
    ).toEqual(["", "B", "a", "aa", "b", "é", "\uFFFF", "😀"]);
  });

  it("accepts the entries of a Map", () => {
    expect(
      elixirMapEntries(
        new Map([
          ["z", 1],
          ["y", 2],
        ]),
      ),
    ).toEqual([
      ["y", 2],
      ["z", 1],
    ]);
  });

  it("compares code points without allocating arrays via Array.from", () => {
    const fromSpy = vi.spyOn(Array, "from");
    expect(compareCodePoints("", "")).toBe(0);
    expect(compareCodePoints("same", "same")).toBe(0);
    expect(compareCodePoints("a", "aa")).toBeLessThan(0);
    expect(compareCodePoints("aa", "a")).toBeGreaterThan(0);
    expect(compareCodePoints("B", "a")).toBeLessThan(0);
    expect(compareCodePoints("\uFFFF", "😀")).toBeLessThan(0);
    expect(compareCodePoints("😀", "\uFFFF")).toBeGreaterThan(0);
    expect(compareCodePoints("a😀b", "a😀c")).toBeLessThan(0);
    expect(compareCodePoints("a😀", "a😀b")).toBeLessThan(0);
    // Unpaired surrogates compare by their single UTF-16 code unit value.
    expect(compareCodePoints("\uD800", "\uD801")).toBeLessThan(0);
    expect(compareCodePoints("\uD800x", "😀")).toBeLessThan(0);
    expect(compareCodePoints("\uDFFF", "\uE000")).toBeLessThan(0);
    expect(fromSpy).not.toHaveBeenCalled();
  });
});

describe("byte_size/1", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("counts UTF-8 bytes", () => {
    expect(byteSize("")).toBe(0);
    expect(byteSize("ascii 123")).toBe(9);
    expect(byteSize("\u007f\u0080\u07ff\u0800\uffff")).toBe(1 + 2 + 2 + 3 + 3);
    expect(byteSize("é😀")).toBe(6);
    expect("é😀".length).toBe(3);
    // Valid surrogate pair counts as 4 bytes; unpaired surrogates count as 3 bytes each.
    expect(byteSize("\ud800\udfff")).toBe(4);
    expect(byteSize("\udfff\ud800")).toBe(6);
  });

  it("binary_slice keeps whole code points, and truncate_bytes stops before a split one", () => {
    expect(takeBytes("aé", 2)).toBe("a");
    expect(truncateBytes("aé€", 4)).toBe("aé");
  });

  it("does not invoke TextEncoder per code point in takeBytes or truncateBytes", () => {
    const bmp = Str.repeat("漢", 1_000);
    const astral = Str.repeat("😀", 1_000);
    const encodeSpy = vi.spyOn(TextEncoder.prototype, "encode");
    expect(takeBytes(bmp, 900)).toBe(Str.repeat("漢", 300));
    expect(encodeSpy.mock.calls.length).toBeLessThanOrEqual(1);
    encodeSpy.mockClear();
    expect(truncateBytes(bmp, 900)).toBe(Str.repeat("漢", 300));
    expect(encodeSpy.mock.calls.length).toBeLessThanOrEqual(1);
    encodeSpy.mockClear();
    expect(takeBytes(astral, 900)).toBe(Str.repeat("😀", 225));
    expect(encodeSpy.mock.calls.length).toBeLessThanOrEqual(1);
    encodeSpy.mockClear();
    expect(truncateBytes(astral, 900)).toBe(Str.repeat("😀", 225));
    expect(encodeSpy.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe("Kernel.round/1, div/2 and rem/2", () => {
  it("rounds half away from zero, unlike Math.round", () => {
    expect(round(-2.5)).toBe(-3);
    expect(Math.round(-2.5)).toBe(-2);
    expect(round(2.5)).toBe(3);
  });

  it("truncates integer division toward zero", () => {
    expect(div(-7, 2)).toBe(-3);
    expect(Math.floor(-7 / 2)).toBe(-4);
    expect(rem(-7, 2)).toBe(-1);
  });
});

describe("URI.parse/1 and URI.new/1", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("parse is lenient and keeps the host as written", () => {
    expect(parseUri("HTTP://User@Ex.com:8080/p?q#f\nx")).toEqual({
      scheme: "http",
      userinfo: "User",
      host: "Ex.com",
      port: 8080,
      path: "/p",
      query: "q",
      fragment: "f",
    });
    expect(parseUri("not a url").host).toBeUndefined();
  });

  it("new rejects what new URL() accepts", () => {
    expect(newUri("https://exämple.com/")).toEqual({ ok: false, part: ":" });
    expect(newUri("https://example.com/a b")).toEqual({ ok: false, part: ":" });
    expect(newUri("https://example.com:99999/").ok).toBe(true);
    expect(newUri("null")).toEqual({
      ok: true,
      uri: {
        scheme: undefined,
        userinfo: undefined,
        host: undefined,
        port: undefined,
        path: "null",
        query: undefined,
        fragment: undefined,
      },
    });
  });

  it("new matches :uri_string.parse/1 edge cases without splitting valid inputs with Array.from", () => {
    expect(newUri("https://user:pass@example.com:8443/p?q=1#f")).toEqual({
      ok: true,
      uri: {
        scheme: "https",
        userinfo: "user:pass",
        host: "example.com",
        port: 8443,
        path: "/p",
        query: "q=1",
        fragment: "f",
      },
    });
    expect(newUri("//user@")).toEqual({
      ok: true,
      uri: {
        scheme: undefined,
        userinfo: "user",
        host: "",
        port: undefined,
        path: undefined,
        query: undefined,
        fragment: undefined,
      },
    });
    expect(newUri("//:")).toEqual({
      ok: true,
      uri: {
        scheme: undefined,
        userinfo: undefined,
        host: "",
        port: undefined,
        path: undefined,
        query: undefined,
        fragment: undefined,
      },
    });
    expect(newUri("//a:b@c:d/")).toEqual({ ok: false, part: "b" });
    expect(newUri("//user@[bad]/")).toEqual({ ok: false, part: "@" });
    expect(newUri("https://[::1]:8443/p")).toEqual({
      ok: true,
      uri: {
        scheme: "https",
        userinfo: undefined,
        host: "::1",
        port: 8443,
        path: "/p",
        query: undefined,
        fragment: undefined,
      },
    });
    expect(newUri("foo😀bar")).toEqual({ ok: false, part: "😀" });

    const arrayFromSpy = vi.spyOn(Array, "from");
    expect(newUri("https://example.com/docs/guide?v=1#top").ok).toBe(true);
    expect(newUri("/relative/path?x=1#y").ok).toBe(true);
    expect(newUri("https://user:pass@example.com:8080/p").ok).toBe(true);
    expect(newUri("https://[::1]/p").ok).toBe(true);
    expect(arrayFromSpy).not.toHaveBeenCalled();
  });

  it("restores Array.from after the spy test", () => {
    expect(vi.isMockFunction(Array.from)).toBe(false);
  });
});

describe("Jason.decode/1", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the first value of a repeated key, unlike JSON.parse", () => {
    const decoded = decodeJson(`{"a":1,"a":2}`);
    expect(Result.isSuccess(decoded) ? decoded.success : undefined).toEqual({ a: 1 });
  });

  it("keeps keys that name members of the object prototype, as Jason does", () => {
    const decoded = decodeJson(
      `{"constructor":1,"toString":"x","hasOwnProperty":true,"__proto__":{"x":1}}`,
    );
    const value = Result.isSuccess(decoded) ? decoded.success : null;
    expect(isJsonObject(value) ? Reflect.ownKeys(value) : []).toEqual([
      "constructor",
      "toString",
      "hasOwnProperty",
      "__proto__",
    ]);
    expect(isJsonObject(value) ? value["__proto__"] : undefined).toEqual({ x: 1 });
  });

  it("gives no value for a missing key that names a prototype member", () => {
    const decoded = decodeJson(`{"a":1}`);
    const value = Result.isSuccess(decoded) ? decoded.success : null;
    expect(isJsonObject(value) ? value["constructor"] : "not an object").toBeUndefined();
  });

  it("rejects an unpaired surrogate escape and a leading BOM", () => {
    expect(Result.isFailure(decodeJson(`"\\ud800"`))).toBe(true);
    expect(Result.isFailure(decodeJson(`${bom}{}`))).toBe(true);
  });

  it("rejects a float outside the double range and keeps an underflow as 0, as Jason does", () => {
    for (const text of ["1e400", "-1e400", "1.5E400", "[1e309]"]) {
      expect(Result.isFailure(decodeJson(text))).toBe(true);
    }
    const tiny = decodeJson("1e-400");
    expect(Result.isSuccess(tiny) ? tiny.success : undefined).toBe(0);
    const largest = decodeJson("1e308");
    expect(Result.isSuccess(largest) ? largest.success : undefined).toBe(1e308);
  });

  it("decodes -0 as the integer 0", () => {
    const decoded = decodeJson("-0");
    expect(Result.isSuccess(decoded) ? Object.is(decoded.success, 0) : false).toBe(true);
  });

  it("drops the sign of a zero without a fraction before the exponent", () => {
    // Measured with Jason: `-0e0` gives 0.0, `-0.0e0` gives -0.0.
    const signless = decodeJson("[-0e0,-0E5,-0.0e0,-1e-400]");
    expect(
      Result.isSuccess(signless) && isJsonArray(signless.success)
        ? Arr.map(signless.success, (value) => Object.is(value, -0))
        : [],
    ).toEqual([false, false, true, true]);
  });

  it("keeps each number literal and its kind in decodeJsonLiterals", () => {
    const decoded = decodeJsonLiterals("[1.0,1,-0,12345678901234567890,-0e0,2.50]");
    const numbers =
      Result.isSuccess(decoded) && Arr.isArray(decoded.success) ? decoded.success : [];
    expect(
      Arr.map(numbers, (number) =>
        number instanceof JsonNumber
          ? [number.literal, number.isFloat, Object.is(number.value, -0)]
          : [],
      ),
    ).toEqual([
      ["1.0", true, false],
      ["1", false, false],
      ["-0", false, true],
      ["12345678901234567890", false, false],
      ["-0e0", true, false],
      ["2.50", true, false],
    ]);
  });

  it("decodes deep nesting without a stack overflow", () => {
    expect(Result.isSuccess(decodeJson(`${repeat("[", 100_000)}${repeat("]", 100_000)}`))).toBe(
      true,
    );
  });

  it("decodes objects, escapes, surrogate pairs, and error positions without Object.defineProperty", () => {
    const defineSpy = vi.spyOn(Object, "defineProperty");
    const decoded = decodeJson(
      `{\n  "plain": "hello",\n  "esc": "a\\nb\\u0041\\ud83d\\ude00",\n  "flags": [true, false, null, 0, -1, 2.5e1]\n}`,
    );
    expect(Result.isSuccess(decoded) ? decoded.success : undefined).toEqual({
      plain: "hello",
      esc: "a\nbA😀",
      flags: [true, false, null, 0, -1, 25],
    });
    expect(defineSpy).not.toHaveBeenCalled();

    expect(decodeJson('"a\nb"')).toEqual(Result.fail({ position: 2 }));
    expect(decodeJson('"\\ud800x"')).toEqual(Result.fail({ position: 7 }));
    expect(decodeJson("-")).toEqual(Result.fail({ position: 1 }));
    expect(decodeJson("1.")).toEqual(Result.fail({ position: 2 }));
    expect(decodeJson("1e+")).toEqual(Result.fail({ position: 3 }));
    expect(decodeJson("true false")).toEqual(Result.fail({ position: 5 }));
  });
});

describe(":unicode.characters_to_binary/1 in Fetcher.sanitize_text_body/1", () => {
  it("replaces each invalid byte, where TextDecoder replaces a maximal subpart", () => {
    const bytes = Uint8Array.from([0xe2, 0x82, 0x41]);
    expect(sanitizeUtf8(bytes)).toBe(`${replacementCharacter}${replacementCharacter}A`);
    expect(new TextDecoder().decode(bytes)).toBe(`${replacementCharacter}A`);
  });

  it("replaces an incomplete sequence at the end once", () => {
    expect(sanitizeUtf8(Uint8Array.from([0x41, 0xf0, 0x80]))).toBe(`A${replacementCharacter}`);
    expect(sanitizeUtf8(Uint8Array.from([0xed, 0xa0, 0x80]))).toBe(
      `${replacementCharacter}${replacementCharacter}${replacementCharacter}`,
    );
  });
});

describe("String.slice/3 on a long text", () => {
  it("reads only the clusters up to the end of the slice", () => {
    const text = Str.repeat("中", 16_000_000);
    const prefixed = `a${text}`;
    // Reading a character makes V8 store each text as one flat string before the measurement.
    expect([Str.charCodeAt(text, 1), Str.charCodeAt(prefixed, 1)]).toEqual([
      Option.some(0x4e2d),
      Option.some(0x4e2d),
    ]);
    const before = process.memoryUsage().heapUsed;
    expect(slice(text, 0, 5)).toBe("中中中中中");
    expect(slice(prefixed, 1, 2)).toBe("中中");
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(16_000_000);
  });

  it("keeps a cluster that a combining mark completes after the cut", () => {
    expect(slice("ééx", 0, 1)).toBe("é");
    expect(slice("ab", 0, 0)).toBe("");
    expect(slice("ab", 0, -1)).toBe("");
    expect(slice("abc", 1, 5)).toBe("bc");
    expect(slice(`${Str.repeat("e\u0301", 40)}x`, 0, 30)).toBe(Str.repeat("e\u0301", 30));
    expect(slice(Str.repeat("a\u0301\u0302\u0303", 100), 0, 99)).toBe(
      Str.repeat("a\u0301\u0302\u0303", 99),
    );
  });
});
