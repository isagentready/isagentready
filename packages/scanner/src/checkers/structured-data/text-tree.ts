/**
 * The text of each element of a tree, computed once, bottom-up.
 *
 * The Elixir checker calls `Floki.text/1` on each FAQ region, on each FAQ
 * question candidate and on each heading. On nested markup this reads the
 * same text again for each ancestor, which takes quadratic time on a
 * hostile page. JavaScript cannot stop a synchronous loop, so the port
 * computes one summary per element in one pass. Each value in a summary
 * gives the same answer as the Elixir expression that it replaces.
 *
 * The walk uses its own stack, so a deep tree cannot overflow the call stack.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { byteSize, downcase, isElixirWhitespace } from "../../elixir.ts";
import type { HtmlElement, HtmlNode } from "../../html/parser.ts";
import { unicodeSpace } from "../../regex.ts";

/**
 * The phrases of `faq_heading_text?/1`. The longest phrase must be shorter
 * than `edge`, so a phrase that crosses the border of two parts is in the
 * joined edges.
 */
const phrases: ReadonlyArray<string> = ["frequently asked question", "veelgestelde vragen"];
const edge = 32;

/**
 * A summary of the folded text: the text with each run of Unicode
 * whitespace replaced by one space (`String.replace(~r/\s+/u, " ")`), then
 * downcased. The summary keeps the length, the first and the last `edge`
 * code units, the complete text when it is short, and the phrases that the
 * text contains.
 */
interface Folded {
  readonly length: number;
  readonly head: string;
  readonly tail: string;
  readonly full: string | undefined;
  readonly hits: number;
}

const emptyFolded: Folded = { length: 0, head: "", tail: "", full: "", hits: 0 };

const phraseHits = (value: string): number => {
  let hits = 0;
  Arr.forEach(phrases, (phrase, index) => {
    if (Str.includes(value, phrase)) {
      hits |= 1 << index;
    }
  });
  return hits;
};

/** The last `count` code units of a string. */
const lastUnits = (value: string, count: number): string =>
  value.length <= count ? value : Str.slice(value, value.length - count);

const foldedOf = (folded: string): Folded => ({
  length: folded.length,
  head: Str.slice(folded, 0, edge),
  tail: lastUnits(folded, edge),
  full: folded.length <= edge ? folded : undefined,
  hits: phraseHits(folded),
});

/**
 * The summary without its first code unit. The join uses it to drop a
 * space that continues the whitespace run at the end of the left part.
 */
const withoutFirstUnit = (folded: Folded): Folded => {
  const full = folded.full === undefined ? undefined : Str.slice(folded.full, 1);
  return {
    length: folded.length - 1,
    head: Str.slice(folded.head, 1),
    tail: full === undefined ? folded.tail : lastUnits(full, edge),
    full,
    hits: folded.hits,
  };
};

/** The join of two non-empty parts whose border is not inside a whitespace run. */
const concatFolded = (left: Folded, right: Folded): Folded => {
  const length = left.length + right.length;
  return {
    length,
    head: left.length >= edge ? left.head : Str.slice((left.full ?? "") + right.head, 0, edge),
    tail: right.length >= edge ? right.tail : lastUnits(left.tail + (right.full ?? ""), edge),
    full:
      length <= edge && left.full !== undefined && right.full !== undefined
        ? left.full + right.full
        : undefined,
    hits: left.hits | right.hits | phraseHits(left.tail + right.head),
  };
};

/** The folded text of `left <> right`, from the summaries of both parts. */
const joinFolded = (left: Folded, right: Folded): Folded => {
  if (left.length === 0 || right.length === 0) {
    return left.length === 0 ? right : left;
  }
  // A space at the end of `left` and a space at the start of `right` are one run in the joined text.
  const merged = Str.endsWith(left.tail, " ") && Str.startsWith(right.head, " ");
  return concatFolded(left, merged ? withoutFirstUnit(right) : right);
};

const whitespaceRun = new RegExp(`${unicodeSpace}+`, "gu");

/** The summary of the text of an element, as `Floki.text/1` gives it. */
export interface TextSummary {
  /** `Floki.text/1`. A rope of the text of the children, built without a copy. */
  readonly text: string;
  /** `byte_size(Floki.text(node))`. */
  readonly bytes: number;
  /** The last code unit that `String.trim/1` keeps, or `undefined` for a blank text. */
  readonly last: string | undefined;
  readonly folded: Folded;
}

const emptySummary: TextSummary = { text: "", bytes: 0, last: undefined, folded: emptyFolded };

const lastSignificant = (value: string): string | undefined => {
  let index = value.length - 1;
  while (index >= 0 && isElixirWhitespace(value[index] ?? "")) {
    index -= 1;
  }
  return index >= 0 ? value[index] : undefined;
};

const textSummary = (value: string): TextSummary =>
  value === ""
    ? emptySummary
    : {
        text: value,
        bytes: byteSize(value),
        last: lastSignificant(value),
        folded: foldedOf(downcase(Str.replace(value, whitespaceRun, " "))),
      };

const joinSummary = (left: TextSummary, right: TextSummary): TextSummary => ({
  text: left.text + right.text,
  bytes: left.bytes + right.bytes,
  last: right.last ?? left.last,
  folded: joinFolded(left.folded, right.folded),
});

/** `String.trim(text) |> String.ends_with?("?")`. */
export const endsWithQuestionMark = (summary: TextSummary): boolean => summary.last === "?";

/** `String.trim(text) != ""`. */
export const hasText = (summary: TextSummary): boolean => summary.last !== undefined;

/**
 * `faq_heading_text?/1`: the normalized text contains one of the phrases or
 * is `faq`. The phrases have no space at their ends, so the trim of the
 * normalized text does not change a match.
 */
export const isFaqHeadingText = (summary: TextSummary): boolean => {
  const folded = summary.folded;
  return (
    folded.hits !== 0 ||
    folded.full === "faq" ||
    folded.full === " faq" ||
    folded.full === "faq " ||
    folded.full === " faq "
  );
};

/** A tree with the summary of each element that it keeps. */
export interface TextTree {
  readonly nodes: ReadonlyArray<HtmlNode>;
  /**
   * The elements of the tree in document order, the roots included. A
   * filter over this list replaces `Floki.find/2` with a selector of tags
   * and attributes, without a new index of the tree for each query.
   */
  readonly elements: ReadonlyArray<HtmlElement>;
  readonly summaryOf: (element: HtmlElement) => TextSummary;
  /** `Floki.text/1` of all nodes. */
  readonly text: string;
}

/** Decides after the children of `element` are done. `true` removes the element and its subtree. */
export type DropElement = (element: HtmlElement, summary: TextSummary) => boolean;

interface Frame {
  readonly element: HtmlElement;
  index: number;
  readonly kept: Array<HtmlNode>;
}

const summaryOfChildren = (
  element: HtmlElement,
  kept: ReadonlyArray<HtmlNode>,
  summaries: ReadonlyMap<HtmlElement, TextSummary>,
): TextSummary => {
  // `Floki.text/1` gives a newline for `br` and skips `script` content.
  if (element.tag === "br") {
    return textSummary("\n");
  }
  if (element.tag === "script") {
    return emptySummary;
  }
  let summary = emptySummary;
  for (const child of kept) {
    if (typeof child === "string") {
      summary = joinSummary(summary, textSummary(child));
    } else if (child.kind === "element") {
      summary = joinSummary(summary, summaries.get(child) ?? emptySummary);
    }
  }
  return summary;
};

/**
 * `Floki.traverse_and_update/2` with a function that removes elements,
 * followed by `Floki.text/1` on each kept element. `drop` sees each element
 * after its children, with its kept children, as in Floki.
 */
export const buildTextTree = (
  roots: ReadonlyArray<HtmlNode>,
  drop: DropElement = () => false,
): TextTree => {
  const summaries = new Map<HtmlElement, TextSummary>();
  const top: Array<HtmlNode> = [];
  const stack: Array<Frame> = [];
  const emit = (node: HtmlNode): void => {
    const parent = stack[stack.length - 1];
    (parent === undefined ? top : parent.kept).push(node);
  };
  const visit = (node: HtmlNode): void => {
    if (typeof node === "string" || node.kind === "comment") {
      emit(node);
    } else {
      stack.push({ element: node, index: 0, kept: [] });
    }
  };
  for (const root of roots) {
    visit(root);
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame === undefined) {
        break;
      }
      const child = frame.element.children[frame.index];
      if (child !== undefined) {
        frame.index += 1;
        visit(child);
        continue;
      }
      stack.pop();
      const rebuilt: HtmlElement = { ...frame.element, children: frame.kept };
      const summary = summaryOfChildren(rebuilt, frame.kept, summaries);
      if (!drop(rebuilt, summary)) {
        summaries.set(rebuilt, summary);
        emit(rebuilt);
      }
    }
  }
  const all = summaryOfChildren(
    { kind: "element", tag: "", attributes: [], children: top },
    top,
    summaries,
  );
  return {
    nodes: top,
    elements: preOrder(top),
    summaryOf: (element) => summaries.get(element) ?? emptySummary,
    text: all.text,
  };
};

/** Gives the elements of `nodes` in reverse order, so a stack gives them back in order. */
const eachElementReversed = (
  nodes: ReadonlyArray<HtmlNode>,
  push: (element: HtmlElement) => void,
): void => {
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index];
    if (node !== undefined && typeof node !== "string" && node.kind === "element") {
      push(node);
    }
  }
};

/** The elements of a tree in document order, with an explicit stack. */
export const preOrder = (roots: ReadonlyArray<HtmlNode>): ReadonlyArray<HtmlElement> => {
  const order: Array<HtmlElement> = [];
  const stack: Array<HtmlElement> = [];
  const push = (element: HtmlElement): void => {
    stack.push(element);
  };
  eachElementReversed(roots, push);
  while (stack.length > 0) {
    const element = stack.pop();
    if (element !== undefined) {
      order.push(element);
      eachElementReversed(element.children, push);
    }
  }
  return order;
};

/**
 * The elements of a tree, each after its children. The walk uses its own
 * stack, so a deep tree cannot overflow the call stack.
 */
export const postOrder = (roots: ReadonlyArray<HtmlNode>): ReadonlyArray<HtmlElement> => {
  const order: Array<HtmlElement> = [];
  const stack: Array<{ readonly element: HtmlElement; expanded: boolean }> = [];
  const push = (element: HtmlElement): void => {
    stack.push({ element, expanded: false });
  };
  eachElementReversed(roots, push);
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame === undefined || frame.expanded) {
      stack.pop();
      if (frame !== undefined) {
        order.push(frame.element);
      }
    } else {
      frame.expanded = true;
      eachElementReversed(frame.element.children, push);
    }
  }
  return order;
};
