/**
 * Each public function that reads page input runs on an input of size n and
 * on an input of size 16n. `lib/test-support/src/scaling.ts` describes the two checks:
 *
 * - A function that reads a tree, a JSON value or a list gets a counted copy
 *   of its input, and the test compares the reads (`expectLinearSteps`). The
 *   count does not depend on the load of the machine.
 * - A function that reads a string spends its time in native string and
 *   regex code. The test compares the fastest of several runs of each size,
 *   with a bound of 100 that separates linear (16) from quadratic (256)
 *   (`expectLinearTime`).
 *
 * The functions that the scanner made linear (the queries with a combinator
 * or a structural pseudo-class, the analyzer and the dictionary parser) fail
 * these tests on the code before the change. The other functions were linear
 * already; their tests keep them linear.
 */
import { describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { splitHeaderSegments } from "../src/header-segments.ts";
import {
  effectiveRobotRule,
  effectiveDisallowTest,
  isEffectiveDisallowPattern,
  parseRobotsBlocks,
  robotGroupForAgent,
  visibleText,
} from "../src/helpers.ts";
import {
  detectActionButtons,
  detectFilterControls,
  detectSearchInputs,
  extractFormFields,
  extractForms,
} from "../src/html-analyzer.ts";
import { flattenEntities, flattenSchemaEntities, parseJsonLd } from "../src/html-metadata.ts";
import { type HtmlElement, type HtmlNode, parseDocument } from "../src/html/parser.ts";
import {
  attributeOf,
  compileSelector,
  elementsInOrder,
  filterOut,
  find,
  text,
  traverseAndUpdate,
} from "../src/html/query.ts";
import { rawHtml } from "../src/html/serialize.ts";
import { decodeJson } from "../src/json.ts";
import { linksFromHeaders, parseLinkHeader } from "../src/link-header.ts";
import { parseBareItem, parseDictionary } from "../src/structured-fields.ts";
import { elementBlocks, elementStartsWith, replaceBlocks, replaceTags } from "../src/text-scan.ts";
import { detectWaf } from "../src/waf.ts";
import {
  expectLinearSteps,
  expectLinearTime,
  scalingTestOptions,
} from "@isagentready/test-support/scaling";
import { repeat } from "./support/text.ts";

const bound = 120_000;

const element = (
  tag: string,
  children: ReadonlyArray<HtmlNode>,
  attributes: ReadonlyArray<readonly [string, string]> = [],
): HtmlElement => ({ kind: "element", tag, attributes, children });

const nested = (size: number): ReadonlyArray<HtmlNode> => {
  let node = element("div", [element("a", ["x"])]);
  for (let level = 1; level < size; level += 1) {
    node = element("div", [node]);
  }
  return [node];
};

const wide = (size: number): ReadonlyArray<HtmlNode> => [
  element(
    "ul",
    Arr.makeBy(size, (index) => element("li", [`item ${index}`])),
  ),
];

const formPage = (size: number, field: (index: number) => string): ReadonlyArray<HtmlNode> =>
  parseDocument(`<form>${Arr.join(Arr.makeBy(size, field), "")}</form>`);

describe("the query layer scales linearly", () => {
  it(
    "find with a descendant combinator on a deep tree",
    () => expectLinearSteps(1_250, nested, (doc) => find(doc, "div a")),
    bound,
  );
  it(
    "find with :has on a deep tree",
    () => expectLinearSteps(1_250, nested, (doc) => find(doc, "div:has(a)")),
    bound,
  );
  it(
    "find with :nth-child on a wide tree",
    () => expectLinearSteps(5_000, wide, (doc) => find(doc, "li:nth-child(2n)")),
    bound,
  );
  it(
    "find with :last-of-type on a wide tree",
    () => expectLinearSteps(5_000, wide, (doc) => find(doc, "li:last-of-type")),
    bound,
  );
  it(
    "find with an adjacent sibling combinator",
    () => expectLinearSteps(5_000, wide, (doc) => find(doc, "li + li")),
    bound,
  );
  it(
    "find with a general sibling combinator",
    () => expectLinearSteps(5_000, wide, (doc) => find(doc, "li ~ li")),
    bound,
  );
  it("text", () => expectLinearSteps(12_500, wide, (doc) => text(doc)), bound);
  it(
    "attributeOf",
    () => expectLinearSteps(5_000, wide, (doc) => attributeOf(doc, "li", "class")),
    bound,
  );
  it(
    "elementsInOrder",
    () => expectLinearSteps(12_500, wide, (doc) => elementsInOrder(doc)),
    bound,
  );
  it(
    "filterOut",
    () => expectLinearSteps(5_000, wide, (doc) => filterOut(doc, "li:first-child")),
    bound,
  );
  it(
    "traverseAndUpdate",
    () => expectLinearSteps(5_000, wide, (doc) => traverseAndUpdate(doc, (node) => node)),
    bound,
  );
  it("rawHtml", () => expectLinearSteps(5_000, wide, (doc) => rawHtml(doc)), bound);
  it("parseDocument", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(1_500, (size) => repeat("<p>x", size), parseDocument),
  );
  it("compileSelector", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(12_500, (size) => `a[title='${repeat("x", size)}']`, compileSelector),
  );
});

describe("the analyzer scales linearly", () => {
  const withIds = (size: number): ReadonlyArray<HtmlNode> =>
    formPage(size, (index) => `<label for=f${index}>F</label><input id=f${index} name=f${index}>`);
  it(
    "extractForms with fields that have an id",
    () => expectLinearSteps(250, withIds, extractForms),
    bound,
  );
  it(
    "extractFormFields with fields that have an id",
    () =>
      expectLinearSteps(250, withIds, (doc) => {
        const [form] = find(doc, "form");
        return form === undefined ? [] : extractFormFields(form, doc);
      }),
    bound,
  );
  it(
    "detectSearchInputs",
    () =>
      expectLinearSteps(
        250,
        (size) => formPage(size, (index) => `<input name=q id=s${index}>`),
        detectSearchInputs,
      ),
    bound,
  );
  it(
    "detectActionButtons",
    () =>
      expectLinearSteps(
        250,
        (size) => formPage(size, (index) => `<button>Delete ${index}</button>`),
        detectActionButtons,
      ),
    bound,
  );
  it(
    "detectFilterControls",
    () =>
      expectLinearSteps(
        250,
        (size) => formPage(size, (index) => `<select name=sort${index}></select>`),
        detectFilterControls,
      ),
    bound,
  );
});

describe("the JSON and JSON-LD functions scale linearly", () => {
  it("parseJsonLd", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(
      1_250,
      (size) => repeat('<script type="application/ld+json">{"@type":"Thing"}</script>', size),
      parseJsonLd,
    ),
  );
  const graph = (
    size: number,
  ): ReadonlyArray<{
    readonly "@context": string;
    readonly "@graph": ReadonlyArray<{ readonly "@type": string }>;
  }> => [
    { "@context": "https://schema.org", "@graph": Arr.makeBy(size, () => ({ "@type": "Thing" })) },
  ];
  it("flattenEntities", () => expectLinearSteps(12_500, graph, flattenEntities), bound);
  it("flattenSchemaEntities", () => expectLinearSteps(12_500, graph, flattenSchemaEntities), bound);
  it("decodeJson", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(
      12_500,
      (size) =>
        `[${Arr.join(
          Arr.makeBy(size, () => '{"a":1}'),
          ",",
        )}]`,
      decodeJson,
    ),
  );
});

describe("the text scans scale linearly", () => {
  it("visibleText with open script tags", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(12_500, (size) => repeat("<script>x", size), visibleText),
  );
  it("elementBlocks with open tags", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(
      25_000,
      (size) => repeat("<title>x", size),
      (html) => elementBlocks(html, "title"),
    ),
  );
  it("replaceBlocks", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(
      1_500,
      (size) => repeat("<b>x</b>", size),
      (html) => replaceBlocks(html, elementBlocks(html, "b"), " "),
    ),
  );
  it("replaceTags with open brackets", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(
      25_000,
      (size) => repeat("<a", size),
      (html) => replaceTags(html, " "),
    ),
  );
  it("elementStartsWith", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(
      25_000,
      (size) => repeat("<title>x", size),
      (html) => elementStartsWith(html, "title", (text, offset) => text[offset] === "y"),
    ),
  );
});

describe("the robots.txt functions scale linearly", () => {
  it("parseRobotsBlocks", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(
      2_500,
      (size) =>
        Arr.join(
          Arr.makeBy(size, (index) => `User-agent: bot${index}\nDisallow: /p${index}`),
          "\n",
        ),
      parseRobotsBlocks,
    ),
  );
  const rules = (size: number): ReadonlyArray<readonly ["allow" | "disallow", string]> =>
    Arr.makeBy(size, (index) => ["allow", `/p${index}*x`] as const);
  it(
    "effectiveRobotRule",
    () => expectLinearSteps(1_250, rules, (list) => effectiveRobotRule(list, "/p1/abc/def")),
    bound,
  );
  it(
    "isEffectiveDisallowPattern",
    () => expectLinearSteps(2_500, rules, (list) => isEffectiveDisallowPattern(list, "/q")),
    bound,
  );
  it(
    "effectiveDisallowTest for each disallow rule of a group",
    () =>
      expectLinearSteps(
        1_250,
        (size) => [
          ...Arr.makeBy(size, (index) => ["disallow", `/p${index}*x`] as const),
          ...rules(size),
        ],
        (list) => {
          const isEffective = effectiveDisallowTest(list);
          return Arr.some(list, ([kind, pattern]) => kind === "disallow" && isEffective(pattern));
        },
      ),
    bound,
  );
  it("robotGroupForAgent", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(
      1_250,
      (size) =>
        parseRobotsBlocks(
          Arr.join(
            Arr.makeBy(size, (index) => `User-agent: Bot${index}\nDisallow: /`),
            "\n",
          ),
        ),
      (blocks) => robotGroupForAgent(blocks, "bot1"),
    ),
  );
});

describe("the header parsers scale linearly", () => {
  it("splitHeaderSegments", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(
      12_500,
      (size) => repeat("a;", size),
      (value) => splitHeaderSegments(value, ";"),
    ),
  );
  // The parsers accept at most 32,768 bytes, so 16n stays below that.
  const links = (size: number): string => Str.slice(repeat("<a>;rel=x,", size), 0, size * 2);
  it("parseLinkHeader", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(1_000, links, parseLinkHeader),
  );
  it("linksFromHeaders", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(1_000, (size) => ({ link: links(size) }), linksFromHeaders),
  );
  // About `size` characters: 16n stays below the limit of 32,768 bytes.
  const dictionary = (size: number): string =>
    Arr.join(
      Arr.makeBy(Math.floor(size / 10), (index) => `k${index}=?1`),
      ", ",
    );
  it("parseDictionary", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(1_750, dictionary, parseDictionary),
  );
  it("parseBareItem", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(2_000, (size) => `"${repeat("a", size)}"`, parseBareItem),
  );
});

describe("the WAF detection scales linearly", () => {
  it("detectWaf", { ...scalingTestOptions, timeout: bound }, () =>
    expectLinearTime(
      125_000,
      (size) => ({ status: 403, headers: { server: "cloudflare" }, body: repeat("x", size) }),
      detectWaf,
    ),
  );
});
