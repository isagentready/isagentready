/**
 * The element index of `SemanticsChecker`: one pass over the parsed page.
 *
 * The Elixir checker builds `element_contexts/1` (every element with its
 * ancestors and its hidden state) again for each check, and again for each
 * visited element in `aria_labelledby_text/3`. On a page with many links,
 * that is quadratic time. This module builds the contexts one time, in
 * document order, with an explicit stack, so a deep page cannot overflow the
 * call stack. The values that depend on the subtree of an element are
 * computed in reverse document order: a child comes after its parent in
 * document order, so it is ready first.
 */
import * as Arr from "effect/Array";
import { downcase, trim } from "../../elixir.ts";
import type { HtmlElement, HtmlNode } from "../../html/parser.ts";
import { getAttribute, isElement } from "../../html/query.ts";
import { asciiSpace, endAnchor } from "../../regex.ts";
import { hasVisibleCharacter, splitWords } from "./text.ts";

type Container = "template" | "svg";

/** One element with the values of its context. */
export interface ElementInfo {
  readonly element: HtmlElement;
  readonly tag: string;
  readonly parent: ElementInfo | undefined;
  readonly children: ReadonlyArray<ElementInfo>;
  /** `context.hidden?`: hidden itself, not rendered, or inside a hidden or non-rendered element. */
  readonly hidden: boolean;
  /** `non_rendered_element?/1`: `script`, `style`, `template` or `noscript`. */
  readonly nonRendered: boolean;
  /** `node_hidden?/1`: the `hidden` attribute, `aria-hidden="true"` or a hiding style. */
  readonly nodeHidden: boolean;
  /** The page does not show the element: `nonRendered`, `hidden` or a hiding style, also of an ancestor. */
  readonly notShown: boolean;
  /**
   * The outermost `template` or `svg` around the element. The content of a
   * `template` is no part of the document. A `title` in an `svg` names a drawing.
   */
  readonly container: Container | undefined;
  /** An ancestor is `article`, `aside`, `main`, `nav` or `section`. */
  readonly inSectioningElement: boolean;
  /** The words of `aria-labelledby` (`attribute_tokens/2`). */
  readonly labelledbyTokens: ReadonlyArray<string>;
  /** The first `id` attribute, or `""`. */
  readonly id: string;
  /** `exposed_text(node) != ""`. */
  readonly hasExposedText: boolean;
  /** A visible descendant heading has exposed text (`usable_main` of 3.3). */
  readonly hasExposedHeadingBelow: boolean;
  /** The number of labelable elements in the subtree, with the element itself, up to 2. */
  readonly labelableCount: number;
}

type MutableInfo = {
  -readonly [Key in Exclude<keyof ElementInfo, "children">]: ElementInfo[Key];
} & { readonly children: Array<ElementInfo> };

/** The index of one page. */
export interface PageTree {
  /** All elements in document order. */
  readonly elements: ReadonlyArray<ElementInfo>;
  /** The index entry of an element of the page. */
  readonly infoOf: (element: HtmlElement) => ElementInfo | undefined;
  /** The first element with the `id`, in document order. */
  readonly byId: (id: string) => ElementInfo | undefined;
}

const nonRenderedTags = new Set(["script", "style", "template", "noscript"]);
const containers: ReadonlyMap<string, Container> = new Map([
  ["template", "template"],
  ["svg", "svg"],
]);
const sectioningTags = new Set(["article", "aside", "main", "nav", "section"]);
const headingTags = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const labelableTags = new Set(["button", "meter", "output", "progress", "select", "textarea"]);

// `(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)(?:\s*!important)?\s*(?:;|$)` with the `i` flag.
// Each start is `^` or `;`, and each whitespace run is read a constant number of times: linear time.
const hidingStyle = new RegExp(
  `(?:^|;)${asciiSpace}*(?:display${asciiSpace}*:${asciiSpace}*none|visibility${asciiSpace}*:${asciiSpace}*hidden)(?:${asciiSpace}*!important)?${asciiSpace}*(?:;|${endAnchor})`,
  "i",
);

/** `attribute(node, name) |> to_string()`. */
export const attributeText = (element: HtmlElement, name: string): string =>
  getAttribute(element, name) ?? "";

const hasAttribute = (element: HtmlElement, name: string): boolean =>
  Arr.some(element.attributes, ([attributeName]) => attributeName === name);

/** Whether `aria-hidden="true"` removes the element from the accessibility tree. */
export const isAriaHidden = ({ element }: Pick<ElementInfo, "element">): boolean =>
  downcase(trim(attributeText(element, "aria-hidden"))) === "true";

/** Whether the `hidden` attribute or an inline style hides the element from each user. */
const isHiddenForAll = (element: HtmlElement): boolean => {
  const style = getAttribute(element, "style");
  return hasAttribute(element, "hidden") || (style !== undefined && hidingStyle.test(style));
};

/** `html_labelable_element?/1`. */
const isLabelable = (element: HtmlElement): boolean =>
  element.tag === "input"
    ? downcase(attributeText(element, "type")) !== "hidden"
    : labelableTags.has(element.tag);

interface Pending {
  readonly node: HtmlElement;
  readonly parent: MutableInfo | undefined;
}

/** The context of an element without a parent. */
const rootContext = {
  tag: "",
  hidden: false,
  notShown: false,
  container: undefined,
  inSectioningElement: false,
} satisfies Partial<ElementInfo>;

const createInfo = (node: HtmlElement, parent: MutableInfo | undefined): MutableInfo => {
  const outer = parent ?? rootContext;
  const nonRendered = nonRenderedTags.has(node.tag);
  const hiddenForAll = isHiddenForAll(node);
  const nodeHidden = hiddenForAll || isAriaHidden({ element: node });
  return {
    element: node,
    tag: node.tag,
    parent,
    children: [],
    hidden: outer.hidden || nonRendered || nodeHidden,
    nonRendered,
    nodeHidden,
    notShown: outer.notShown || nonRendered || hiddenForAll,
    container: outer.container ?? containers.get(outer.tag),
    inSectioningElement: outer.inSectioningElement || sectioningTags.has(outer.tag),
    labelledbyTokens: splitWords(attributeText(node, "aria-labelledby")),
    id: attributeText(node, "id"),
    hasExposedText: false,
    hasExposedHeadingBelow: false,
    labelableCount: 0,
  };
};

/** The subtree values of one element. Its children are complete. */
const completeSubtree = (
  info: MutableInfo,
  infoOf: (element: HtmlElement) => ElementInfo | undefined,
): void => {
  const exposedChild = (child: HtmlNode): boolean =>
    typeof child === "string"
      ? hasVisibleCharacter(child)
      : isElement(child) && (infoOf(child)?.hasExposedText ?? false);
  info.hasExposedText =
    !(info.nonRendered || info.nodeHidden) && Arr.some(info.element.children, exposedChild);
  let labelable = isLabelable(info.element) ? 1 : 0;
  let headingBelow = false;
  for (const child of info.children) {
    labelable = Math.min(labelable + child.labelableCount, 2);
    headingBelow =
      headingBelow ||
      child.hasExposedHeadingBelow ||
      (headingTags.has(child.tag) && !child.hidden && child.hasExposedText);
  }
  info.labelableCount = labelable;
  info.hasExposedHeadingBelow = headingBelow;
};

/** Builds the index of a parsed page. */
export const indexPage = (roots: ReadonlyArray<HtmlNode>): PageTree => {
  const elements: Array<MutableInfo> = [];
  const infos = new Map<HtmlElement, ElementInfo>();
  const infoOf = (element: HtmlElement): ElementInfo | undefined => infos.get(element);
  const ids = new Map<string, ElementInfo>();
  const stack: Array<Pending> = [];
  const pushChildren = (nodes: ReadonlyArray<HtmlNode>, parent: MutableInfo | undefined): void => {
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index];
      if (isElement(node)) {
        stack.push({ node, parent });
      }
    }
  };
  pushChildren(roots, undefined);
  for (let pending = stack.pop(); pending !== undefined; pending = stack.pop()) {
    const info = createInfo(pending.node, pending.parent);
    elements.push(info);
    infos.set(info.element, info);
    pending.parent?.children.push(info);
    const id = getAttribute(info.element, "id");
    if (id !== undefined && !ids.has(id)) {
      ids.set(id, info);
    }
    pushChildren(info.element.children, info);
  }
  for (let index = elements.length - 1; index >= 0; index -= 1) {
    const info = elements[index];
    if (info !== undefined) {
      completeSubtree(info, infoOf);
    }
  }
  return { elements, infoOf, byId: (id) => ids.get(id) };
};
