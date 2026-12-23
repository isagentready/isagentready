/**
 * The linear-time helpers must give the same answers as the direct Elixir
 * expressions that they replace. Each test compares both on seeded random input.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { expectLinearTime, heavyTestTimeout } from "@isagentready/test-support/scaling";
import {
  buildAutomaton,
  foundSubstrings,
  substringOccurrences,
} from "../../../src/checkers/structured-data/substrings.ts";
import {
  buildTextTree,
  endsWithQuestionMark,
  hasText,
  isFaqHeadingText,
} from "../../../src/checkers/structured-data/text-tree.ts";
import { byteSize, downcase, trim } from "../../../src/elixir.ts";
import type { HtmlElement, HtmlNode } from "../../../src/html/parser.ts";
import { parseDocument } from "../../../src/html/parser.ts";
import { find, text } from "../../../src/html/query.ts";
import { unicodeSpace } from "../../../src/regex.ts";

/** A small linear congruential generator, so each run reads the same input. */
const random = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
};

const pick = <A>(next: () => number, values: ReadonlyArray<A>, fallback: A): A =>
  values[Math.floor(next() * values.length)] ?? fallback;

describe("foundSubstrings", () => {
  it("gives the same set as one search per needle", () => {
    const next = random(7);
    const alphabet = ["a", "b", "q", "?", " ", "é", "😀"];
    const word = (size: number): string =>
      Arr.join(
        Arr.makeBy(size, () => pick(next, alphabet, "a")),
        "",
      );
    for (let round = 0; round < 200; round += 1) {
      const haystack = word(Math.floor(next() * 3_000));
      const needles = Arr.makeBy(Math.floor(next() * 600), () => word(1 + Math.floor(next() * 12)));
      const expected = new Set(
        Arr.filter(needles, (needle) => needle !== "" && Str.includes(haystack, needle)),
      );
      expect(foundSubstrings(haystack, [...needles, ""])).toEqual(expected);
    }
  });

  it("finds needles that share prefixes and suffixes", () => {
    const haystack = `${Str.repeat("ab", 600_000)}abc`;
    expect(foundSubstrings(haystack, ["abc", "bc", "c", "abd", "ba", "bab", "cab"])).toEqual(
      new Set(["abc", "bc", "c", "ba", "bab"]),
    );
  });

  it("finds needles that differ in one place", () => {
    const text = `${Str.repeat("ab", 4_000)}c${Str.repeat("ab", 4_000)}`;
    const needles = Arr.flatMap([0, 1, 3_999, 7_999, 8_000, 8_001, 12_000], (start) => {
      const part = Str.slice(start, start + 4_000)(text);
      return [part, `${part}c`, `c${part}`, `${part}\uffff`, Str.slice(1)(part)];
    });
    expect(foundSubstrings(text, [...needles, `${text}a`])).toEqual(
      new Set(Arr.filter(needles, (needle) => Str.includes(text, needle))),
    );
  });

  it("uses at most 16 bytes for each code unit of the needles", () => {
    const needles = Arr.makeBy(500, (index) => `Answer ${index}: read page ${index % 7}.`).sort();
    const codeUnits = Arr.reduce(needles, 0, (total, needle) => total + needle.length);
    const { size, ...arrays } = buildAutomaton(needles);
    const parts = Rec.values(arrays);
    expect(size).toBeLessThanOrEqual(codeUnits + 1);
    expect(Arr.every(parts, (part) => ArrayBuffer.isView(part))).toBe(true);
    expect(
      Arr.reduce(parts, 0, (total, part) => total + part.buffer.byteLength),
    ).toBeLessThanOrEqual(16 * codeUnits);
  });

  it(
    "takes linear time for needles of mixed length",
    () => {
      expectLinearTime(
        200,
        (size) => [
          ...Arr.makeBy(size, (index) => `Answer ${index}.`),
          Arr.join(
            Arr.makeBy(size, (index) => `Page ${index}.`),
            " ",
          ),
        ],
        (needles) => foundSubstrings(Arr.join(needles, " "), needles),
      );
    },
    heavyTestTimeout,
  );

  it(
    "takes linear time for one long needle in a repetitive text",
    () => {
      expectLinearTime(
        1_000,
        (size) => {
          const half = Str.repeat("a", size);
          return { text: Str.repeat("a", size * 4), needle: `${half}b${half}` };
        },
        ({ text: haystack, needle }) => foundSubstrings(haystack, [needle]),
      );
    },
    heavyTestTimeout,
  );
});

describe("substringOccurrences", () => {
  it("gives the same places as a search at each position", () => {
    const next = random(11);
    const word = (size: number): string =>
      Arr.join(
        Arr.makeBy(size, () => pick(next, ["a", "b", "é", "😀"], "a")),
        "",
      );
    for (let round = 0; round < 200; round += 1) {
      const haystack = word(Math.floor(next() * 60));
      const needles = Arr.makeBy(Math.floor(next() * 12), () => word(Math.floor(next() * 5)));
      const longestFirst = Arr.filter([...new Set(needles)], (needle) => needle !== "").sort(
        (left, right) => right.length - left.length,
      );
      const expected = Arr.flatMap(
        Arr.makeBy(haystack.length + 1, (end) => end),
        (end) =>
          Arr.flatMap(longestFirst, (needle) => {
            const start = end - needle.length;
            return start >= 0 && Str.slice(start, end)(haystack) === needle
              ? [{ needle, start, end }]
              : [];
          }),
      );
      expect(substringOccurrences(haystack, needles, expected.length)).toEqual(expected);
      if (expected.length > 0) {
        expect(substringOccurrences(haystack, needles, expected.length - 1)).toBeUndefined();
      }
    }
  });
});

const tags = ["div", "section", "h2", "h3", "p", "span", "br", "script", "summary", "button"];
const texts = [
  "",
  " ",
  "\n\t",
  "FAQ",
  " faq ",
  "Frequently ",
  "asked question",
  "s?",
  "Veelgestelde vragen",
  "What is this?",
  "?\u0085",
  "ΣΑΣ",
  "x",
  "long text long text long text long text long text ",
  "Frequently asked questions and more text after the phrase",
  " FAQ ",
];

const randomMarkup = (next: () => number, depth: number): string =>
  Arr.join(
    Arr.makeBy(1 + Math.floor(next() * 3), () => {
      if (depth === 0 || next() < 0.35) {
        return pick(next, texts, "");
      }
      const tag = pick(next, tags, "div");
      return tag === "br" ? "<br>" : `<${tag}>${randomMarkup(next, depth - 1)}</${tag}>`;
    }),
    "",
  );

const whitespace = new RegExp(`${unicodeSpace}+`, "gu");

/** `faq_heading_text?/1` on the text, without the summary. */
const directFaqHeading = (value: string): boolean => {
  const normalized = downcase(trim(Str.replace(value, whitespace, " ")));
  return (
    Str.includes(normalized, "frequently asked question") ||
    Str.includes(normalized, "veelgestelde vragen") ||
    normalized === "faq"
  );
};

describe("buildTextTree", () => {
  it("gives the same text facts as Floki.text/1 on each element", () => {
    const next = random(11);
    for (let round = 0; round < 300; round += 1) {
      const document = parseDocument(`<body>${randomMarkup(next, 5)}</body>`);
      const tree = buildTextTree(document);
      expect(tree.text).toBe(text(tree.nodes));
      for (const element of find(tree.nodes, "*")) {
        const summary = tree.summaryOf(element);
        const value = text(element);
        expect(summary.text).toBe(value);
        expect(summary.bytes).toBe(byteSize(value));
        expect(hasText(summary)).toBe(trim(value) !== "");
        expect(endsWithQuestionMark(summary)).toBe(Str.endsWith(trim(value), "?"));
        expect([value, isFaqHeadingText(summary)]).toEqual([value, directFaqHeading(value)]);
      }
    }
  });

  it("removes dropped elements with their subtree and keeps the rest", () => {
    const document = parseDocument("<div><p hidden>A<b>B</b></p><p>C</p></div>");
    const tree = buildTextTree(document, (element: HtmlElement) =>
      Arr.some(element.attributes, ([name]) => name === "hidden"),
    );
    const kept: ReadonlyArray<HtmlNode> = tree.nodes;
    expect(text(kept)).toBe("C");
    expect(find(kept, "b")).toHaveLength(0);
  });
});
