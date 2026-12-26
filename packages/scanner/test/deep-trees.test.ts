/**
 * The limits of a scanned page: deep and wide trees, deep JSON and long
 * selectors. A page sets all of these, so each walk must work without
 * recursion and in linear time. Each test has a time bound that holds on a
 * loaded machine. On the code before the iterative walks, each test fails
 * with a stack overflow or runs out of its time bound.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import { robotPathMatch } from "../src/helpers.ts";
import {
  detectActionButtons,
  detectFilterControls,
  detectSearchInputs,
  extractFormFields,
  extractForms,
  isRiskyForm,
} from "../src/html-analyzer.ts";
import { flattenEntities, flattenSchemaEntities, parseJsonLd } from "../src/html-metadata.ts";
import {
  type HtmlElement,
  type HtmlNode,
  maxTreeDepth,
  parseDocument,
} from "../src/html/parser.ts";
import {
  attribute,
  attributeOf,
  compileSelector,
  filterOut,
  find,
  text,
  traverseAndUpdate,
} from "../src/html/query.ts";
import { maxSelectorNesting, maxSelectorTokens } from "../src/html/selector.ts";
import { rawHtml } from "../src/html/serialize.ts";
import { decodeJson } from "../src/json.ts";
import { repeat } from "./support/text.ts";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";

/** The time bound of one test, for a machine under heavy load. */
const bound = 60_000;

const element = (
  tag: string,
  children: ReadonlyArray<HtmlNode>,
  attributes: ReadonlyArray<readonly [string, string]> = [],
): HtmlElement => ({ kind: "element", tag, attributes, children });

/**
 * A tree of `depth` nested `div` elements built by hand, without the depth
 * limit of the parser, with a form, a link and text at the bottom.
 */
const handBuiltTree = (depth: number): ReadonlyArray<HtmlNode> => {
  let node: HtmlElement = element("div", [
    element("a", ["Sign in"], [["href", "/login"]]),
    element(
      "form",
      [
        element("input", [], [["name", "q"]]),
        element("button", ["Delete account"]),
        element("select", [element("option", ["a"])], [["name", "sort"]]),
      ],
      [["toolname", "search"]],
    ),
    "bottom text",
  ]);
  for (let level = 1; level < depth; level += 1) {
    node = element("div", [node], [["role", level % 2 === 0 ? "search" : "none"]]);
  }
  return [node];
};

const nestedPage = (depth: number): string =>
  `${repeat("<div role=search>", depth)}<a href='/login'>Sign in</a><form toolname=search><input name=q><button>Delete account</button><select name=sort><option>a</select></form>bottom text`;

describe.each([10_000, 100_000])("a hand-built tree with %i nested elements", (depth) => {
  it(
    "finds elements with each combinator and pseudo-class",
    () => {
      const doc = handBuiltTree(depth);
      expect(find(doc, "input, button, a[href], form[action]")).toHaveLength(3);
      expect(find(doc, "div a")).toHaveLength(1);
      expect(find(doc, "div > form > input")).toHaveLength(1);
      expect(find(doc, "a + form")).toHaveLength(1);
      expect(find(doc, "a ~ form")).toHaveLength(1);
      expect(find(doc, "div:has(form)")).toHaveLength(depth);
      expect(find(doc, "input:not([type])")).toHaveLength(1);
      expect(find(doc, "option:first-child")).toHaveLength(1);
      expect(find(doc, "[role='search'] input")).toHaveLength(1);
    },
    bound,
  );

  it(
    "reads text and attributes",
    () => {
      const doc = handBuiltTree(depth);
      expect(text(doc)).toBe("Sign inDelete accountabottom text");
      expect(attributeOf(doc, "a", "href")).toEqual(["/login"]);
      expect(attribute(find(doc, "input"), "name")).toEqual(["q"]);
    },
    bound,
  );

  it(
    "rebuilds and serializes the tree",
    () => {
      const doc = handBuiltTree(depth);
      expect(find(filterOut(doc, "form"), "input")).toHaveLength(0);
      expect(find(filterOut(doc, "a"), "input")).toHaveLength(1);
      const renamed = traverseAndUpdate(doc, (node) =>
        node.tag === "a" ? { ...node, tag: "span" } : node,
      );
      expect(find(renamed, "span")).toHaveLength(1);
      expect(rawHtml(doc)).toContain('<a href="/login">Sign in</a>');
    },
    bound,
  );

  it(
    "analyzes the forms, inputs, buttons and filter controls",
    () => {
      const doc = handBuiltTree(depth);
      const forms = extractForms(doc);
      expect(Arr.map(forms[0]?.fields ?? [], (field) => field.name)).toEqual(["q", "sort"]);
      const form = find(doc, "form")[0];
      expect(form === undefined ? [] : extractFormFields(form, doc)).toHaveLength(2);
      expect(detectSearchInputs(doc)).toEqual([{ name: "q", has_tool_name: false }]);
      expect(Arr.map(detectActionButtons(doc), (button) => button.category)).toEqual(["delete"]);
      expect(detectFilterControls(doc)).toEqual([{ name: "sort", has_tool_name: false }]);
      expect(isRiskyForm({ fields: forms[0]?.fields, node: form })).toBe(true);
    },
    bound,
  );
});

describe.each([10_000, 100_000])("a page with %i nested elements", (depth) => {
  // Past the depth limit the parser makes the children of an element its next siblings,
  // so the form has no children here. The test checks the results that hold after that.
  it(
    "parses, queries, analyzes and serializes the page",
    () => {
      const doc = parseDocument(nestedPage(depth));
      expect(find(doc, "div")).toHaveLength(depth);
      expect(find(doc, "input, button, a[href], form[action]")).toHaveLength(3);
      expect(find(doc, "[role='search'] input")).toHaveLength(1);
      expect(find(doc, "div:has(input)").length).toBeGreaterThan(0);
      expect(text(doc)).toBe("Sign inDelete accountabottom text");
      expect(rawHtml(filterOut(doc, "a"))).not.toContain('href="/login"');
      expect(traverseAndUpdate(doc, (node) => node)).toEqual(doc);
      expect(extractForms(doc)).toHaveLength(1);
      expect(detectSearchInputs(doc)).toEqual([{ name: "q", has_tool_name: false }]);
      // The button text is a sibling of the empty button after the depth limit.
      expect(detectActionButtons(doc)).toEqual([]);
      expect(detectFilterControls(doc)).toEqual([{ name: "sort", has_tool_name: false }]);
    },
    bound,
  );
});

describe("the depth limit of the parser", () => {
  it(
    "keeps every element and puts the deeper ones next to the element at the limit",
    () => {
      const doc = parseDocument(nestedPage(100_000));
      expect(find(doc, "div")).toHaveLength(100_000);
      let deepest = 0;
      const stack: Array<readonly [HtmlNode, number]> = Arr.map(doc, (node) => [node, 1] as const);
      for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
        const [node, level] = entry;
        if (typeof node !== "string" && node.kind === "element") {
          deepest = Math.max(deepest, level);
          for (const child of node.children) {
            stack.push([child, level + 1]);
          }
        }
      }
      expect(deepest).toBe(maxTreeDepth);
    },
    bound,
  );
});

describe("a tree with 1,000,000 siblings", () => {
  const siblings = (count: number): ReadonlyArray<HtmlNode> => [
    element(
      "ul",
      Arr.makeBy(count, (index) => element("li", [`item ${index}`])),
    ),
  ];
  const smallDoc = siblings(200);
  let largeDoc: ReadonlyArray<HtmlNode> | undefined;
  const fullDoc = (): ReadonlyArray<HtmlNode> => {
    largeDoc ??= siblings(1_000_000);
    return largeDoc;
  };
  // Each case would take hours with a walk over the siblings for each element.
  // The full tree checks the result and the stack. The time ratio on 2,000
  // and 32,000 siblings checks the growth. A count of reads does not see the
  // work on the private lists of `find` and `text`, so the check uses time.
  // The time ratio catches a quadratic term that dominates at 32,000 siblings.
  // It can miss a mild term with a large constant divisor, such as a chunked
  // copy over 512 parts.
  it.each([
    ["li:first-child", 1],
    ["li:last-of-type", 1],
    ["li:nth-child(2n)", 100],
    ["li + li", 199],
    ["li ~ li", 199],
    ["ul:has(li)", 1],
  ] as const)("matches %s across siblings", (selector, count) => {
    expect(find(smallDoc, selector)).toHaveLength(count);
  });

  it("reads the text across siblings", () => {
    expect(text(smallDoc)).toContain("item 199");
  });

  it.each([
    ["li:first-child", 1],
    ["li:last-of-type", 1],
    ["li:nth-child(2n)", 500_000],
    ["li + li", 999_999],
    ["li ~ li", 999_999],
    ["ul:has(li)", 1],
  ] as const)(
    "matches %s in linear time",
    { ...scalingTestOptions, timeout: bound },
    (selector, count) => {
      expect(find(fullDoc(), selector)).toHaveLength(count);
      expectLinearTime(2_000, siblings, (tree) => find(tree, selector));
    },
  );

  it("reads the text in linear time", { ...scalingTestOptions, timeout: bound }, () => {
    expect(text(fullDoc()).length).toBeGreaterThan(1_000_000);
    expectLinearTime(2_000, siblings, text);
  });
});

describe("deep JSON from a page", () => {
  const depth = 100_000;

  it(
    "decodes deeply nested JSON",
    () => {
      const decoded = decodeJson(`${repeat("[", depth)}1${repeat("]", depth)}`);
      expect(Result.isSuccess(decoded)).toBe(true);
    },
    bound,
  );

  it(
    "flattens deeply nested JSON-LD lists and graphs",
    () => {
      const nested = `${repeat('{"@context":"https://schema.org","@graph":[', depth)}{"@type":"Thing"}${repeat("]}", depth)}`;
      const blocks = parseJsonLd(`<script type="application/ld+json">${nested}</script>`);
      expect(blocks).toHaveLength(1);
      expect(flattenEntities(blocks)).toEqual([{ "@type": "Thing" }]);
      expect(flattenSchemaEntities(blocks)).toEqual([{ "@type": "Thing" }]);
      const lists = decodeJson(`${repeat("[", depth)}{"@type":"Thing"}${repeat("]", depth)}`);
      expect(Result.isSuccess(lists) ? flattenEntities([lists.success]) : []).toHaveLength(1);
      const contexts = decodeJson(
        `{"@context":${repeat("[", depth)}"https://schema.org"${repeat("]", depth)},"@type":"Thing"}`,
      );
      expect(
        Result.isSuccess(contexts) ? flattenSchemaEntities([contexts.success]) : [],
      ).toHaveLength(1);
    },
    bound,
  );
});

describe("selectors that a checker builds from page data", () => {
  it(
    "rejects a selector with too many tokens and finds nothing",
    () => {
      const selector = `label[for='x'] ${repeat("div ", maxSelectorTokens)}`;
      expect(compileSelector(selector).ok).toBe(false);
      expect(find(parseDocument("<div><label for=x>a</label></div>"), selector)).toEqual([]);
      const deep = repeat("a ", 100_000);
      expect(find(parseDocument("<a>x</a>"), deep)).toEqual([]);
    },
    bound,
  );

  it(
    "rejects too many nested pseudo-classes",
    () => {
      const nested = `div${repeat(":not(", maxSelectorNesting + 1)}a${repeat(")", maxSelectorNesting + 1)}`;
      expect(compileSelector(nested).ok).toBe(false);
      const allowed = `div${repeat(":not(", maxSelectorNesting)}a${repeat(")", maxSelectorNesting)}`;
      expect(compileSelector(allowed).ok).toBe(true);
    },
    bound,
  );
});

describe("robots.txt patterns", () => {
  it(
    "matches the longest allowed pattern and path without recursion",
    () => {
      const pattern = `/${repeat("*a", 1_000)}`;
      const path = `/${repeat("a", 2_000)}`;
      expect(robotPathMatch(pattern, path)).toBe(1_001);
    },
    bound,
  );
});
