/**
 * `withoutInertSubtrees` against a literal port of the Elixir regexes of
 * PR 220 on seeded random pages, and its cost on hostile pages.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { withoutInertSubtrees } from "../../../src/checkers/semantics/inert.ts";
import { makeMarkup } from "../../../src/checkers/semantics/markup.ts";

const ws = "[\\t\\n\\v\\f\\r ]";
const voidTags = ["area", "base", "br", "col", "embed", "hr", "img", "input"];
const moreVoidTags = ["link", "meta", "source", "track", "wbr"];

/** `mask_raw_text/1`, regex for regex. */
const maskReference = (html: string): string => {
  const rawText = new RegExp(
    `<!--[\\s\\S]*?-->|<(script|style|template|textarea)\\b[^>]*>[\\s\\S]*?<\\/\\1${ws}*>`,
    "gi",
  );
  let masked = "";
  let copied = 0;
  for (const match of Str.matchAll(html, rawText)) {
    const index = match.index ?? copied;
    masked += Str.slice(html, copied, index) + Str.repeat(" ", match[0].length);
    copied = index + match[0].length;
  }
  return masked + Str.slice(html, copied);
};

/** `inert_region_end/3`, regex for regex. */
const regionEndReference = (masked: string, tag: string, openEnd: number): number => {
  if (Arr.contains([...voidTags, ...moreVoidTags], tag)) {
    return openEnd;
  }
  const tags = new RegExp(`<(\\/?)${tag}(?=${ws}|\\/|>)[^>]*>`, "gi");
  tags.lastIndex = openEnd;
  let depth = 1;
  for (let match = tags.exec(masked); match !== null; match = tags.exec(masked)) {
    if (match[1] === "/" && depth === 1) {
      return match.index + match[0].length;
    }
    depth += match[1] === "/" ? -1 : 1;
  }
  return -1;
};

const openTag = new RegExp(`<([a-zA-Z][a-zA-Z0-9-]*)(${ws}[^>]*)?>`, "g");
const inertAttribute = new RegExp(`(?:^|${ws})inert(?=${ws}|=|\\/|$)`, "i");

/** `inert_attribute?/2`, regex for regex. */
const inertReference = (attributes: string): boolean =>
  attributes !== "" && inertAttribute.test(Str.replace(attributes, /"[^"]*"|'[^']*'/g, '""'));

/** `inert_regions/1`, regex for regex: the start and end of each outermost inert element. */
const regionsReference = (masked: string): ReadonlyArray<readonly [number, number]> => {
  const regions: Array<readonly [number, number]> = [];
  let covered = 0;
  for (const match of Str.matchAll(masked, openTag)) {
    const index = match.index ?? 0;
    const tag = Str.toLowerCase(match[1] ?? "");
    const end =
      index < covered || !inertReference(match[2] ?? "")
        ? -1
        : regionEndReference(masked, tag, index + match[0].length);
    if (end !== -1) {
      regions.push([index, end]);
      covered = end;
    }
  }
  return regions;
};

/** `without_inert_subtrees/1`, regex for regex. */
const reference = (html: string): string => {
  if (!/inert/i.test(html)) {
    return html;
  }
  let kept = "";
  let copied = 0;
  for (const [index, end] of regionsReference(maskReference(html))) {
    kept += Str.slice(html, copied, index);
    copied = end;
  }
  return kept + Str.slice(html, copied);
};

/** A seeded generator, so a failure repeats. */
const random = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
};

const fragments = [
  "<div>",
  "</div>",
  "<div inert>",
  "<div inert=''>",
  "<DIV INERT>",
  "</DIV >",
  "<div\ninert\n>",
  "<section inert>",
  "</section>",
  "<span>",
  "</span>",
  "<input inert>",
  "<br inert/>",
  '<a href="/x">',
  "</a>",
  "<button>",
  "</button>",
  '<div aria-hidden="true">',
  "<!--",
  "-->",
  "<!-- <div inert> -->",
  "<script>",
  "</script>",
  "</SCRIPT >",
  "<script type='x'>",
  "<template>",
  "</template>",
  "<textarea>",
  "</textarea>",
  "<style>",
  "</style>",
  '<div title="a>b" inert>',
  '<div data-state="inert">',
  '<div title="<span inert>">',
  "<",
  ">",
  "/",
  "x",
  " ",
  "\n",
  "<div inert",
  "</div",
  "<div/>",
  "<div inert/>",
  "<my-el inert>",
  "</my-el>",
  "<my-el-x>",
  "<p inert>",
  "</p>",
  "inert",
  "<1x inert>",
  "<scriptx>",
];

const randomPage = (next: () => number): string =>
  Arr.join(
    Arr.makeBy(
      Math.floor(next() * 40),
      () => fragments[Math.floor(next() * fragments.length)] ?? "",
    ),
    "",
  );

describe("withoutInertSubtrees", () => {
  it("cuts the same text as the Elixir regexes on seeded random pages", () => {
    for (let seed = 1; seed <= 20_000; seed += 1) {
      const html = randomPage(random(seed));
      expect([seed, withoutInertSubtrees(makeMarkup(html)).html]).toEqual([seed, reference(html)]);
    }
  });

  it("keeps the markup object of a page without the word inert", () => {
    const markup = makeMarkup('<div aria-hidden="true"><a href="/x">x</a></div>');
    expect(withoutInertSubtrees(markup)).toBe(markup);
  });

  const hostile: ReadonlyArray<readonly [string, string]> = [
    ["open script elements without an end tag", Str.repeat("<script>", 250_000)],
    ["comments without an end", Str.repeat("<!--", 500_000)],
    ["inert elements without an end tag", Str.repeat("<div inert>", 180_000)],
    ["inert open tags without a >", Str.repeat("<div inert ", 180_000)],
    [
      "inert elements of many names without an end tag",
      Arr.join(
        Arr.makeBy(100_000, (index) => `<x${index} inert>`),
        "",
      ),
    ],
    [
      "nested inert elements that all close",
      Str.repeat("<div inert>", 90_000) + Str.repeat("</div>", 90_000),
    ],
  ];

  for (const [name, html] of hostile) {
    it.live(`stays linear on ${name}`, () =>
      Effect.gen(function* () {
        const started = yield* Clock.currentTimeMillis;
        withoutInertSubtrees(makeMarkup(html));
        const elapsed = (yield* Clock.currentTimeMillis) - started;
        // About 0.1 s on an idle machine. A quadratic scan takes minutes.
        expect(elapsed).toBeLessThan(5_000);
      }),
    );
  }
});
