/**
 * The visible text nodes of a page, in the order of the document or in the
 * order of the controls that open them.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { HtmlElement, HtmlNode } from "../../html/parser.ts";
import { attribute, isElement } from "../../html/query.ts";
import { asciiSpace } from "../../regex.ts";

/**
 * - `document`: the order of the HTML.
 * - `panels`: each panel stands directly after the control that names it in
 *   `aria-controls`. A list of tabs can have its panels in another order, or
 *   the panels can stand above the tabs.
 */
export type TextOrder = "document" | "panels";

/** Puts nodes on a stack, so that the first node leaves it first. */
const pushAll = (stack: Array<HtmlNode>, nodes: ReadonlyArray<HtmlNode>): void => {
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index];
    if (node !== undefined) {
      stack.push(node);
    }
  }
};

interface VisibleElement {
  readonly element: HtmlElement;
  /** The number of elements above it. */
  readonly depth: number;
}

/** The elements that `hidden` keeps, in the order of the document, without the ones in a hidden parent. */
const visibleElements = (
  document: ReadonlyArray<HtmlNode>,
  hidden: (element: HtmlElement) => boolean,
): ReadonlyArray<VisibleElement> => {
  const elements: Array<VisibleElement> = [];
  const stack: Array<VisibleElement> = [];
  const pushElements = (nodes: ReadonlyArray<HtmlNode>, depth: number): void => {
    for (const element of Arr.reverse(Arr.filter(nodes, isElement))) {
      stack.push({ element, depth });
    }
  };
  pushElements(document, 0);
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (!hidden(next.element)) {
      elements.push(next);
      pushElements(next.element.children, next.depth + 1);
    }
  }
  return elements;
};

/** For each element, the index of the first later element that is not inside it. */
const subtreeEnds = (elements: ReadonlyArray<VisibleElement>): ReadonlyArray<number> => {
  const ends = Arr.makeBy(elements.length, () => elements.length);
  const open: Array<number> = [];
  Arr.forEach(elements, ({ depth }, index) => {
    for (const closed of open.splice(depth)) {
      ends[closed] = index;
    }
    open.push(index);
  });
  return ends;
};

const idSeparator = new RegExp(`${asciiSpace}+`, "u");

/**
 * The visible panel of each visible control: the first element that
 * `aria-controls` names. A control inside its own panel, for example a close
 * button, does not open it.
 */
const panelsOf = (
  elements: ReadonlyArray<VisibleElement>,
): ReadonlyMap<HtmlElement, HtmlElement> => {
  const byId = new Map<string, number>();
  Arr.forEach(elements, ({ element }, index) => {
    const [id] = attribute(element, "id");
    if (id !== undefined && !byId.has(id)) {
      byId.set(id, index);
    }
  });
  const ends = subtreeEnds(elements);
  const panels = new Map<HtmlElement, HtmlElement>();
  Arr.forEach(elements, ({ element }, index) => {
    const [ids = ""] = attribute(element, "aria-controls");
    const panel = byId.get(Str.split(Str.trim(ids), idSeparator)[0] ?? "") ?? index;
    const target = elements[panel];
    if (target !== undefined && (index < panel || index >= (ends[panel] ?? 0))) {
      panels.set(element, target.element);
    }
  });
  return panels;
};

/**
 * The text nodes that `Floki.text/1` joins, without the elements that
 * `hidden` drops. A `br` gives a newline. The walk uses its own stack and
 * reads each element one time. A panel waits for its control. A panel that
 * the walk does not reach, for example two panels that open each other, comes last.
 */
export const textNodes = (
  document: ReadonlyArray<HtmlNode>,
  hidden: (element: HtmlElement) => boolean,
  order: TextOrder,
): ReadonlyArray<string> => {
  const elements = visibleElements(document, hidden);
  const visible = new Set(Arr.map(elements, ({ element }) => element));
  const panels = order === "panels" ? panelsOf(elements) : new Map<HtmlElement, HtmlElement>();
  const waiting = new Set(panels.values());
  const parts: Array<string> = [];
  const stack: Array<HtmlNode> = [];
  const visit = (element: HtmlElement): void => {
    // An element that is not in the set is hidden, or the walk read it before.
    visible.delete(element);
    if (element.tag === "br") {
      parts.push("\n");
      return;
    }
    const panel = panels.get(element);
    if (panel !== undefined) {
      waiting.delete(panel);
      stack.push(panel);
    }
    pushAll(stack, element.children);
  };
  const read = (nodes: ReadonlyArray<HtmlNode>): void => {
    pushAll(stack, nodes);
    while (stack.length > 0) {
      const node = stack.pop();
      if (typeof node === "string") {
        parts.push(node);
      } else if (node !== undefined && isElement(node) && visible.has(node) && !waiting.has(node)) {
        visit(node);
      }
    }
  };
  read(document);
  const unopened = [...waiting];
  waiting.clear();
  read(unopened);
  return parts;
};
