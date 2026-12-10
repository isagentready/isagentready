import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import {
  hasFormActionPath,
  scanAnchorHrefValues,
  scanHrefValues,
  scanMarkdownCode,
  scanMarkdownLinkTexts,
} from "../../../src/checkers/agent-protocols/markup-scan.ts";
import { repeat } from "../../support/text.ts";
import { expectLinearTime, heavyTestTimeout } from "@isagentready/test-support/scaling";

// The Elixir patterns with `\s` as ASCII whitespace. JavaScript gives the
// same matches as PCRE for them; it is only slow on some inputs.
const s = "[\\t\\n\\v\\f\\r ]";
const anchorHref = new RegExp(`<a\\b[^>]*\\bhref${s}*=${s}*["']([^"']+)["']`, "gi");
const href = new RegExp(`\\bhref${s}*=${s}*["']([^"']+)["']`, "gi");
const formCart = /<form[^>]+action=["'][^"']*\/cart/i;
const markdownLink = new RegExp(`\\[([^\\]]+)\\]\\([^)\\t\\n\\v\\f\\r ]+\\)`, "g");
const markdownCode = /```[^\n]*\n([\s\S]*?)```|`([^`\n]+)`/g;

/**
 * The `href` scan, but only the matches of an attribute named `href` or
 * `xlink:href`: the name starts the input or follows white space, a slash or
 * a quote. A match of another name still takes its text.
 */
const scanHrefAttributes = (input: string): ReadonlyArray<string> =>
  Arr.flatMap(Array.from(Str.matchAll(input, href)), (match) => {
    const start = match.index ?? 0;
    const nameStart = /^xlink:$/i.test(Str.slice(input, Math.max(0, start - 6), start))
      ? start - 6
      : start;
    const before = input[nameStart - 1];
    return before === undefined || /[\t\n\v\f\r /"']/.test(before) ? [match[1] ?? ""] : [];
  });

/** `Regex.scan(..., capture: :all_but_first) |> List.flatten()` with PCRE group reporting. */
const scanCaptures = (pattern: RegExp, input: string): ReadonlyArray<string> =>
  Arr.flatMap(Array.from(Str.matchAll(input, pattern)), (match) => {
    const groups = match.slice(1);
    // PCRE reports the groups up to the last set one; an unset earlier group is "".
    let last = groups.length;
    while (last > 0 && groups[last - 1] === undefined) {
      last -= 1;
    }
    return Arr.map(groups.slice(0, last), (group) => group ?? "");
  });

// A small seeded generator, so a failure is reproducible.
const random = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
};

const sample = (
  pieces: ReadonlyArray<string>,
  count: number,
  seed: number,
): ReadonlyArray<string> => {
  const next = random(seed);
  return Array.from({ length: count }, () =>
    Arr.join(
      Array.from(
        { length: Math.floor(next() * 14) },
        () => pieces[Math.floor(next() * pieces.length)] ?? "",
      ),
      "",
    ),
  );
};

const htmlPieces = [
  "<a",
  "<A ",
  "<a\n",
  "<form",
  "<FORM ",
  "href",
  "HREF",
  "xhref",
  "data-",
  "xlink:",
  "XLINK:",
  ":",
  "/",
  " ",
  "\t",
  "=",
  '"',
  "'",
  ">",
  "/cart",
  "/CART",
  "action=",
  "x",
  "<ab",
  "_",
];
const markdownPieces = ["[", "]", "(", ")", " ", "\n", "`", "```", "x", "CLI", "\t"];

describe("linear body scans", () => {
  it("anchor hrefs match the PCRE pattern", () => {
    for (const input of sample(htmlPieces, 4000, 1)) {
      expect(scanAnchorHrefValues(input), input).toEqual(scanCaptures(anchorHref, input));
    }
  });

  it("hrefs match the PCRE pattern", () => {
    for (const input of sample(htmlPieces, 4000, 2)) {
      expect(scanHrefValues(input), input).toEqual(scanHrefAttributes(input));
    }
  });

  it("form actions match the PCRE pattern", () => {
    for (const input of sample(htmlPieces, 4000, 3)) {
      expect(hasFormActionPath(input, "cart"), input).toBe(formCart.test(input));
    }
  });

  it("Markdown links match the PCRE pattern", () => {
    for (const input of sample(markdownPieces, 4000, 4)) {
      expect(scanMarkdownLinkTexts(input), input).toEqual(scanCaptures(markdownLink, input));
    }
  });

  it("Markdown code matches the PCRE pattern", () => {
    for (const input of sample(markdownPieces, 4000, 5)) {
      expect(scanMarkdownCode(input), input).toEqual(scanCaptures(markdownCode, input));
    }
  });

  it("reproduces the Elixir capture shape of inline and fenced code", () => {
    // Regex.scan(..., "a `x` b ```js\ncode\n``` `y`") on Elixir 1.20.5.
    expect(scanMarkdownCode("a `x` b ```js\ncode\n``` `y`")).toEqual(["", "x", "code\n", "", "y"]);
  });

  it.each([
    [
      "scanAnchorHrefValues on unclosed anchor href",
      4_000,
      (size: number) => `${repeat("<a ", size)}href="${repeat("x", 3 * size)}`,
      scanAnchorHrefValues,
    ],
    [
      "scanAnchorHrefValues on repeated unclosed href",
      2_000,
      (size: number) => repeat('href="', size),
      scanAnchorHrefValues,
    ],
    [
      "scanHrefValues on long unclosed anchor href",
      4_000,
      (size: number) => `${repeat("<a ", size)}href="${repeat("x", 3 * size)}`,
      scanHrefValues,
    ],
    [
      "scanHrefValues on repeated unclosed href",
      2_000,
      (size: number) => repeat('href="', size),
      scanHrefValues,
    ],
    [
      "hasFormActionPath on unclosed form action",
      2_000,
      (size: number) => `${repeat("<form ", size)}action='${repeat("x", 6 * size)}`,
      (input: string) => hasFormActionPath(input, "cart"),
    ],
    [
      "scanMarkdownLinkTexts on unclosed brackets",
      12_000,
      (size: number) => repeat("[", size),
      scanMarkdownLinkTexts,
    ],
    [
      "scanMarkdownLinkTexts on bare bracket pairs",
      4_000,
      (size: number) => repeat("[x]", size),
      scanMarkdownLinkTexts,
    ],
    [
      "scanMarkdownCode on unclosed backticks",
      12_000,
      (size: number) => repeat("`", size),
      scanMarkdownCode,
    ],
    [
      "scanMarkdownCode on unclosed code fences",
      4_000,
      (size: number) => `${repeat("```", size)}\n`,
      scanMarkdownCode,
    ],
  ] as const)(
    "stays linear for %s",
    (_name, size, make, run) => {
      expectLinearTime(size, make, run);
    },
    heavyTestTimeout,
  );

  it("matches the PCRE patterns on hand-made edge cases", () => {
    for (const input of [
      "][a](b)",
      "x][ab](c d)(e) [t](u)",
      "<a href='x'",
      '<a href = "x">',
      '<a\thref\n=\n"x">',
      'href="a"href="b"',
      "<a b><a href='x'>",
      "<form action='/x/cart'",
      '<a data-href="x" href="y">',
      '<a :href="x"/href="y">',
      '<a title="t"href="x">',
      '<a xlink:href="x" data-xlink:href="y" :href="z">',
      'xlink:href="x"',
      "<a data-href=\"a href='b'\">",
    ]) {
      expect(scanAnchorHrefValues(input), input).toEqual(scanCaptures(anchorHref, input));
      expect(scanHrefValues(input), input).toEqual(scanHrefAttributes(input));
      expect(scanMarkdownLinkTexts(input), input).toEqual(scanCaptures(markdownLink, input));
      expect(hasFormActionPath(input, "cart"), input).toBe(formCart.test(input));
    }
  });

  it("matches the PCRE patterns on random input built from whole matches", () => {
    const pieces = [
      '<a href="x">',
      "<a href='y'",
      "<a ",
      'href="z"',
      "href = 'w'",
      "[t](u)",
      "[",
      "](",
      ")",
      "<form action='/a/cart'>",
      "<form ",
      '"',
      ">",
      " ",
    ];
    for (const input of sample(pieces, 3000, 6)) {
      expect(scanAnchorHrefValues(input), input).toEqual(scanCaptures(anchorHref, input));
      expect(scanHrefValues(input), input).toEqual(scanHrefAttributes(input));
      expect(scanMarkdownLinkTexts(input), input).toEqual(scanCaptures(markdownLink, input));
      expect(hasFormActionPath(input, "cart"), input).toBe(formCart.test(input));
    }
  });
});
