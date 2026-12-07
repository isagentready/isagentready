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
      expect(scanHrefValues(input), input).toEqual(scanCaptures(href, input));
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

  it(
    "stays linear on hostile bodies",
    () => {
      const inputs = (size: number): ReadonlyArray<string> => [
        repeat("<a ", size / 3) + 'href="' + repeat("x", size),
        repeat("<form ", size / 6) + "action='" + repeat("x", size),
        repeat("[", size),
        repeat("[x]", size / 3),
        repeat("`", size),
        repeat("```", size / 3) + "\n",
        repeat('href="', size / 6),
      ];
      expectLinearTime(12_000, inputs, (list) => {
        for (const input of list) {
          scanAnchorHrefValues(input);
          scanHrefValues(input);
          hasFormActionPath(input, "cart");
          scanMarkdownLinkTexts(input);
          scanMarkdownCode(input);
        }
      });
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
    ]) {
      expect(scanAnchorHrefValues(input), input).toEqual(scanCaptures(anchorHref, input));
      expect(scanHrefValues(input), input).toEqual(scanCaptures(href, input));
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
      expect(scanHrefValues(input), input).toEqual(scanCaptures(href, input));
      expect(scanMarkdownLinkTexts(input), input).toEqual(scanCaptures(markdownLink, input));
      expect(hasFormActionPath(input, "cart"), input).toBe(formCart.test(input));
    }
  });
});
