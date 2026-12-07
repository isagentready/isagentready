/**
 * The query layer on the parsed tree: `find`, `text`, `attribute`,
 * `children`, `filterOut` and `traverseAndUpdate`, with the names and
 * options of the Floki 0.38.5 functions that the Elixir checkers call.
 *
 * `find` uses CSS semantics on the browser tree. The selector grammar and
 * the pseudo-classes are those of Floki (`selector.ts`), including the Floki
 * extensions `fl-contains` and `fl-icontains`.
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import { downcase } from "../elixir.ts";
import { pushReversed } from "../stack.ts";
import { type HtmlElement, type HtmlNode, asNodes } from "./parser.ts";
import {
  type AttributeMatchType,
  type AttributeSelector,
  type PseudoClass,
  type Selector,
  type SelectorError,
  parseSelector,
} from "./selector.ts";

/** A compiled selector list. Compile a constant selector once with `compileSelector`. */
export interface CompiledSelector {
  readonly source: string;
  readonly selectors: ReadonlyArray<Selector>;
}

export const isElement = (node: HtmlNode | undefined): node is HtmlElement =>
  node !== undefined && typeof node !== "string" && node.kind === "element";

/** Compiles a selector. Floki raises on the inputs that give an error. */
export const compileSelector = (
  source: string,
):
  | { readonly ok: true; readonly selector: CompiledSelector }
  | { readonly ok: false; readonly error: SelectorError } => {
  const parsed = parseSelector(source);
  return parsed.ok ? { ok: true, selector: { source, selectors: parsed.selectors } } : parsed;
};

// Checkers build some selectors from page data (`label[for='id']`), so the cache has a bound.
const maxCachedSelectors = 512;
const compiledCache = new Map<string, CompiledSelector | undefined>();

const compiledOf = (selector: string | CompiledSelector): CompiledSelector | undefined => {
  if (typeof selector !== "string") {
    return selector;
  }
  if (!compiledCache.has(selector)) {
    if (compiledCache.size >= maxCachedSelectors) {
      compiledCache.clear();
    }
    const compiled = compileSelector(selector);
    compiledCache.set(selector, compiled.ok ? compiled.selector : undefined);
  }
  return compiledCache.get(selector);
};

const firstAttribute = (element: HtmlElement, name: string): string | undefined =>
  Option.getOrUndefined(Arr.findFirst(element.attributes, ([key]) => key === name))?.[1];

const classTokens = (value: string): ReadonlyArray<string> =>
  Arr.filter(Str.split(value, /[ \t\n]/), (token) => token !== "");

/** The value tests of `AttributeSelector.match?/2`, after the flag `i` lowercases both sides. */
const valueMatchers: Readonly<
  Record<AttributeMatchType, (actual: string, expected: string) => boolean>
> = {
  equal: (actual, expected) => actual === expected,
  includes: (actual, expected) =>
    Str.includes(actual, expected) && classTokens(actual).includes(expected),
  dash_match: (actual, expected) => actual === expected || Str.startsWith(actual, `${expected}-`),
  prefix_match: (actual, expected) => Str.startsWith(actual, expected),
  suffix_match: (actual, expected) => Str.endsWith(actual, expected),
  substring_match: (actual, expected) => Str.includes(actual, expected),
};

/** `AttributeSelector.match?/2`. A missing attribute compares as `""`. */
const attributeMatches = (element: HtmlElement, selector: AttributeSelector): boolean => {
  const name = selector.attribute;
  if (selector.matchType === undefined) {
    return (
      selector.value === undefined &&
      name !== undefined &&
      firstAttribute(element, name) !== undefined
    );
  }
  if (selector.value === undefined || name === undefined) {
    return false;
  }
  const normalize = (value: string): string => (selector.flag === "i" ? downcase(value) : value);
  return valueMatchers[selector.matchType](
    normalize(firstAttribute(element, name) ?? ""),
    normalize(selector.value),
  );
};

const typeMatches = (tag: string, type: string | undefined): boolean => {
  if (type === undefined || type === "*") {
    return true;
  }
  return tag === type || (tag.length > type.length && Str.endsWith(tag, `:${type}`));
};

const namespaceMatches = (tag: string, namespace: string | undefined): boolean =>
  namespace === undefined || namespace === "*" || Str.startsWith(tag, `${namespace}:`);

const isEmptySelector = (selector: Selector): boolean =>
  selector.id === undefined &&
  selector.type === undefined &&
  selector.classes.length === 0 &&
  selector.attributes.length === 0 &&
  selector.namespace === undefined &&
  selector.pseudoClasses.length === 0 &&
  selector.combinator === undefined;

/** The position of an element among the element children of its parent. */
interface SiblingPosition {
  readonly siblings: ReadonlyArray<HtmlElement>;
  /** 1-based position among the element siblings. */
  readonly index: number;
  /** 1-based position among the element siblings with the same tag. */
  readonly typeIndex: number;
  readonly typeCount: number;
}

/** The positions of one list of element siblings. */
interface SiblingTable {
  readonly siblings: ReadonlyArray<HtmlElement>;
  readonly index: ReadonlyMap<HtmlElement, number>;
  readonly typeIndex: ReadonlyMap<HtmlElement, number>;
  readonly typeCount: ReadonlyMap<string, number>;
}

/**
 * The tree of one query: each element in document order with its parent.
 * One pass with an explicit stack builds it, so a deep tree cannot overflow
 * the call stack. The subtree ends and the sibling positions are built on
 * first use, each in one more pass.
 */
interface TreeIndex {
  readonly rootSet: ReadonlySet<HtmlElement>;
  readonly elements: ReadonlyArray<HtmlElement>;
  readonly order: ReadonlyMap<HtmlElement, number>;
  /** The order index of the parent element, or -1 for a root. */
  readonly parentOrder: Int32Array;
  /** The order index after the last descendant of each element. */
  readonly subtreeEnd: () => Int32Array;
  readonly position: (element: HtmlElement) => SiblingPosition | undefined;
  /** The elements that have a descendant that matches the inner selectors of a `:has`, per pseudo-class. */
  readonly hasCache: Map<PseudoClass, ReadonlySet<HtmlElement>>;
}

const disableable = new Set(["button", "input", "select", "option", "textarea"]);

const siblingTable = (siblings: ReadonlyArray<HtmlElement>): SiblingTable => {
  const index = new Map<HtmlElement, number>();
  const typeIndex = new Map<HtmlElement, number>();
  const typeCount = new Map<string, number>();
  Arr.forEach(siblings, (sibling, position) => {
    const count = (typeCount.get(sibling.tag) ?? 0) + 1;
    typeCount.set(sibling.tag, count);
    index.set(sibling, position + 1);
    typeIndex.set(sibling, count);
  });
  return { siblings, index, typeIndex, typeCount };
};

const indexTree = (roots: ReadonlyArray<HtmlNode>): TreeIndex => {
  const rootElements = Arr.filter(roots, isElement);
  const order = new Map<HtmlElement, number>();
  const elements: Array<HtmlElement> = [];
  const parents: Array<number> = [];
  const stack: Array<readonly [HtmlElement, number]> = [];
  for (let index = rootElements.length - 1; index >= 0; index -= 1) {
    const root = rootElements[index];
    if (root !== undefined) {
      stack.push([root, -1]);
    }
  }
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    const [element, parent] = entry;
    const position = elements.length;
    order.set(element, position);
    elements.push(element);
    parents.push(parent);
    for (let index = element.children.length - 1; index >= 0; index -= 1) {
      const child = element.children[index];
      if (isElement(child)) {
        stack.push([child, position]);
      }
    }
  }
  const parentOrder = Int32Array.from(parents);
  let ends: Int32Array | undefined;
  const subtreeEnd = (): Int32Array => {
    if (ends === undefined) {
      // A child comes after its parent, so the reverse order sees each child first.
      const computed = Int32Array.from(elements, (_element, index) => index + 1);
      for (let index = elements.length - 1; index > 0; index -= 1) {
        const parent = parentOrder[index] ?? -1;
        if (parent >= 0) {
          computed[parent] = Math.max(computed[parent] ?? 0, computed[index] ?? 0);
        }
      }
      ends = computed;
    }
    return ends;
  };
  const tables = new Map<number, SiblingTable>();
  const position = (element: HtmlElement): SiblingPosition | undefined => {
    const own = order.get(element);
    if (own === undefined) {
      return undefined;
    }
    const parent = parentOrder[own] ?? -1;
    let table = tables.get(parent);
    if (table === undefined) {
      const parentElement = elements[parent];
      table = siblingTable(
        parentElement === undefined ? rootElements : Arr.filter(parentElement.children, isElement),
      );
      tables.set(parent, table);
    }
    return {
      siblings: table.siblings,
      index: table.index.get(element) ?? 0,
      typeIndex: table.typeIndex.get(element) ?? 0,
      typeCount: table.typeCount.get(element.tag) ?? 0,
    };
  };
  return {
    rootSet: new Set(rootElements),
    elements,
    order,
    parentOrder,
    subtreeEnd,
    position,
    hasCache: new Map(),
  };
};

const positionMatches = (position: number, pseudo: PseudoClass): boolean => {
  const value = pseudo.value;
  switch (value.kind) {
    case "integer":
      return position === value.value;
    case "even":
      return position % 2 === 0;
    case "odd":
      return position % 2 === 1;
    case "pattern": {
      const { a, b } = value.value;
      if (a === 0) {
        return position === b;
      }
      return a > 0
        ? position >= b && (position - b) % a === 0
        : position <= b && (position - b) % a === 0;
    }
    default:
      return false;
  }
};

const nthPosition = (
  element: HtmlElement,
  index: TreeIndex,
  options: { readonly ofType: boolean; readonly fromEnd: boolean },
): number => {
  const place = index.position(element);
  if (place === undefined) {
    return 0;
  }
  const position = options.ofType ? place.typeIndex : place.index;
  const count = options.ofType ? place.typeCount : place.siblings.length;
  return options.fromEnd ? count - position + 1 : position;
};

const directTextContains = (element: HtmlElement, value: string, insensitive: boolean): boolean =>
  Arr.some(
    element.children,
    (child) =>
      typeof child === "string" &&
      (insensitive ? Str.includes(downcase(child), downcase(value)) : Str.includes(child, value)),
  );

/**
 * `:has(...)`: a descendant matches one of the inner selectors. One pass in
 * reverse document order marks each element with such a descendant: a child
 * comes after its parent, so it is ready first.
 */
const hasMatch = (element: HtmlElement, pseudo: PseudoClass, index: TreeIndex): boolean => {
  let marked = index.hasCache.get(pseudo);
  if (marked === undefined) {
    const inner = innerSelectors(pseudo);
    const found = new Set<HtmlElement>();
    for (let position = index.elements.length - 1; position >= 0; position -= 1) {
      const candidate = index.elements[position];
      if (
        candidate !== undefined &&
        Arr.some(
          candidate.children,
          (child) =>
            isElement(child) &&
            (found.has(child) || Arr.some(inner, (selector) => matches(child, selector, index))),
        )
      ) {
        found.add(candidate);
      }
    }
    marked = found;
    index.hasCache.set(pseudo, found);
  }
  return marked.has(element);
};

type PseudoTest = (element: HtmlElement, pseudo: PseudoClass, index: TreeIndex) => boolean;

const innerSelectors = (pseudo: PseudoClass): ReadonlyArray<Selector> =>
  pseudo.value.kind === "selectors" ? pseudo.value.value : [];

const first: PseudoClass = { name: "first", value: { kind: "integer", value: 1 } };

const nth =
  (ofType: boolean, fromEnd: boolean, fixed?: PseudoClass): PseudoTest =>
  (element, pseudo, index) =>
    positionMatches(nthPosition(element, index, { ofType, fromEnd }), fixed ?? pseudo);

const containsText =
  (insensitive: boolean): PseudoTest =>
  (element, pseudo) =>
    pseudo.value.kind === "text" && directTextContains(element, pseudo.value.value, insensitive);

/** The structural and text pseudo-classes (`Floki.Selector.pseudo_class_match?/3`). */
const treePseudoClasses: Readonly<Record<string, PseudoTest>> = {
  "nth-child": nth(false, false),
  "first-child": nth(false, false, first),
  "last-child": nth(false, true, first),
  "nth-last-child": nth(false, true),
  "nth-of-type": nth(true, false),
  "first-of-type": nth(true, false, first),
  "last-of-type": nth(true, true, first),
  "nth-last-of-type": nth(true, true),
  "fl-contains": containsText(false),
  "fl-icontains": containsText(true),
  root: (element, _pseudo, index) => index.rootSet.has(element),
  has: hasMatch,
};

const isChecked = (element: HtmlElement): boolean =>
  element.tag === "input"
    ? firstAttribute(element, "checked") !== undefined
    : element.tag === "option" && firstAttribute(element, "selected") !== undefined;

/** A pseudo-class test. Floki logs an unknown pseudo-class and does not match it. */
const pseudoMatches = (element: HtmlElement, pseudo: PseudoClass, index: TreeIndex): boolean => {
  switch (pseudo.name) {
    case "not":
      return Arr.every(innerSelectors(pseudo), (selector) => !matches(element, selector, index));
    case "checked":
      return isChecked(element);
    case "disabled":
      return disableable.has(element.tag) && firstAttribute(element, "disabled") !== undefined;
    default: {
      const test = treePseudoClasses[pseudo.name];
      return test !== undefined && test(element, pseudo, index);
    }
  }
};

const classesMatch = (element: HtmlElement, classes: ReadonlyArray<string>): boolean => {
  if (classes.length === 0) {
    return true;
  }
  const classValue = firstAttribute(element, "class");
  const tokens = classValue === undefined ? [] : classTokens(classValue);
  return classValue !== undefined && Arr.every(classes, (name) => tokens.includes(name));
};

const attributesMatch = (
  element: HtmlElement,
  attributes: ReadonlyArray<AttributeSelector>,
): boolean =>
  attributes.length === 0 ||
  (element.attributes.length > 0 &&
    Arr.every(attributes, (attribute) => attributeMatches(element, attribute)));

const nameMatches = (element: HtmlElement, selector: Selector): boolean =>
  (selector.id === undefined || firstAttribute(element, "id") === selector.id) &&
  namespaceMatches(element.tag, selector.namespace) &&
  typeMatches(element.tag, selector.type);

/** `Floki.Selector.match?/3` for an element. An empty selector matches nothing. */
const matches = (element: HtmlElement, selector: Selector, index: TreeIndex): boolean =>
  !isEmptySelector(selector) &&
  nameMatches(element, selector) &&
  classesMatch(element, selector.classes) &&
  attributesMatch(element, selector.attributes) &&
  Arr.every(selector.pseudoClasses, (pseudo) => pseudoMatches(element, pseudo, index));

/** The element children of the candidates. Each element has one parent, so the lists do not overlap. */
const childStep = (candidates: ReadonlyArray<HtmlElement>): ReadonlyArray<HtmlElement> =>
  Arr.flatMap(candidates, (candidate) => Arr.filter(candidate.children, isElement));

/**
 * The descendants of the candidates, each one time, in document order. The
 * candidates are in document order, so a candidate inside the subtree of an
 * earlier one adds nothing.
 */
const descendantStep = (
  candidates: ReadonlyArray<HtmlElement>,
  tree: TreeIndex,
): ReadonlyArray<HtmlElement> => {
  const ends = tree.subtreeEnd();
  const result: Array<HtmlElement> = [];
  let covered = 0;
  for (const candidate of candidates) {
    const own = tree.order.get(candidate) ?? 0;
    const start = Math.max(own + 1, covered);
    const stop = ends[own] ?? start;
    for (let position = start; position < stop; position += 1) {
      const element = tree.elements[position];
      if (element !== undefined) {
        result.push(element);
      }
    }
    covered = Math.max(covered, stop);
  }
  return result;
};

/** The next element sibling of each candidate. Two candidates have different next siblings. */
const adjacentStep = (
  candidates: ReadonlyArray<HtmlElement>,
  tree: TreeIndex,
): ReadonlyArray<HtmlElement> =>
  Arr.flatMap(candidates, (candidate) => {
    const place = tree.position(candidate);
    const next = place === undefined ? undefined : place.siblings[place.index];
    return next === undefined ? [] : [next];
  });

/**
 * The later element siblings of the candidates, each one time. For each list
 * of siblings, the first candidate gives all the later siblings.
 */
const generalSiblingStep = (
  candidates: ReadonlyArray<HtmlElement>,
  tree: TreeIndex,
): ReadonlyArray<HtmlElement> => {
  const first = new Map<ReadonlyArray<HtmlElement>, number>();
  for (const candidate of candidates) {
    const place = tree.position(candidate);
    if (place !== undefined) {
      first.set(place.siblings, Math.min(first.get(place.siblings) ?? place.index, place.index));
    }
  }
  return Arr.flatMap([...first], ([siblings, index]) => siblings.slice(index));
};

/** The elements in document order, each one time, with one pass over the tree. */
const sortByOrder = (
  elements: ReadonlyArray<HtmlElement>,
  tree: TreeIndex,
): ReadonlyArray<HtmlElement> => {
  const wanted = new Set(elements);
  return Arr.filter(tree.elements, (element) => wanted.has(element));
};

/**
 * Applies one selector with its chain of combinators. Each step keeps the
 * candidates that match the compound selector and moves to the elements of
 * the combinator. A step reads each element at most one time, so a deep or
 * wide tree costs linear time per step.
 */
const traverseTree = (
  roots: ReadonlyArray<HtmlElement>,
  first: Selector,
  tree: TreeIndex,
  out: Set<HtmlElement>,
): void => {
  let candidates = roots;
  for (let selector: Selector | undefined = first; selector !== undefined;) {
    const current: Selector = selector;
    const matched = Arr.filter(candidates, (candidate) => matches(candidate, current, tree));
    const combinator = current.combinator;
    if (combinator === undefined) {
      for (const element of matched) {
        out.add(element);
      }
      return;
    }
    switch (combinator.matchType) {
      case "child":
        candidates = sortByOrder(childStep(matched), tree);
        break;
      case "descendant":
        candidates = descendantStep(matched, tree);
        break;
      case "adjacent_sibling":
        candidates = sortByOrder(adjacentStep(matched, tree), tree);
        break;
      case "general_sibling":
        candidates = sortByOrder(generalSiblingStep(matched, tree), tree);
        break;
      default: {
        const exhaustive: never = combinator.matchType;
        return exhaustive;
      }
    }
    selector = combinator.selector;
  }
};

/**
 * The index of each tree that `find` read, by its argument. A checker runs
 * many selectors on one document. The tree is read-only, so the index of a
 * document holds for each selector.
 */
const indexes = new WeakMap<Exclude<HtmlNode, string> | ReadonlyArray<HtmlNode>, TreeIndex>();

const indexOf = (nodes: HtmlNode | ReadonlyArray<HtmlNode>): TreeIndex => {
  // A text node holds no element: its index is empty, and a text is no WeakMap key.
  if (typeof nodes === "string") {
    return indexTree(asNodes(nodes));
  }
  const known = indexes.get(nodes);
  if (known !== undefined) {
    return known;
  }
  const tree = indexTree(asNodes(nodes));
  indexes.set(nodes, tree);
  return tree;
};

/** The matched elements in document order, as references into the original tree. */
const matchedInTree = (
  tree: TreeIndex,
  selectors: ReadonlyArray<Selector>,
): ReadonlyArray<HtmlElement> => {
  const found = new Set<HtmlElement>();
  for (const selector of selectors) {
    traverseTree(tree.elements, selector, tree, found);
  }
  return Arr.filter(tree.elements, (element) => found.has(element));
};

/**
 * `Floki.find/2` with CSS semantics. The roots themselves are candidates:
 * `find(form, "form")` returns the form. The result is in document order and
 * has each element one time. An invalid selector returns an empty list.
 * Floki raises for some invalid selectors, so compile a constant selector
 * with `compileSelector` in a test.
 */
export const find = (
  nodes: HtmlNode | ReadonlyArray<HtmlNode>,
  selector: string | CompiledSelector,
): ReadonlyArray<HtmlElement> => {
  const compiled = compiledOf(selector);
  return compiled === undefined ? [] : matchedInTree(indexOf(nodes), compiled.selectors);
};

export interface TextOptions {
  /** Text between two text nodes. Default `""`. */
  readonly sep?: string;
  /** Include the text of `script` elements. Default `false`. */
  readonly js?: boolean;
  /** Include the text of `style` elements. Default `true`. */
  readonly style?: boolean;
  /** Include the values of text inputs and textareas. Default `false`. */
  readonly includeInputs?: boolean;
}

const textInputTypes = new Set([
  "color",
  "date",
  "datetime-local",
  "email",
  "month",
  "number",
  "search",
  "tel",
  "text",
  "time",
  "url",
  "week",
]);

const inputValue = (element: HtmlElement): string =>
  textInputTypes.has(firstAttribute(element, "type") ?? "text")
    ? (firstAttribute(element, "value") ?? "")
    : "";

type ElementText =
  | { readonly kind: "skip" }
  | { readonly kind: "children" }
  | { readonly kind: "text"; readonly text: string };

/** What `Floki.DeepText` does with an element: skip it, add a text, or walk its children. */
const elementText = (node: HtmlElement, options: Required<TextOptions>): ElementText => {
  if (node.tag === "br") {
    return { kind: "text", text: "\n" };
  }
  if ((node.tag === "script" && !options.js) || (node.tag === "style" && !options.style)) {
    return { kind: "skip" };
  }
  return options.includeInputs && (node.tag === "input" || node.tag === "textarea")
    ? { kind: "text", text: inputValue(node) }
    : { kind: "children" };
};

/** `Floki.text/2` (`Floki.DeepText`). A `br` element gives a newline. */
export const text = (
  nodes: HtmlNode | ReadonlyArray<HtmlNode>,
  options: TextOptions = {},
): string => {
  const settings: Required<TextOptions> = {
    sep: options.sep ?? "",
    js: options.js ?? false,
    style: options.style ?? true,
    includeInputs: options.includeInputs ?? false,
  };
  const parts: Array<string> = [];
  // The separator goes only between text nodes; a `br` or an input value also counts as text before it.
  let empty = true;
  const addTextNode = (value: string): void => {
    if (!empty && settings.sep !== "") {
      parts.push(settings.sep);
    }
    parts.push(value);
    empty = false;
  };
  // Document order with an explicit stack: the next node is on top.
  const stack: Array<HtmlNode> = [];
  pushReversed(stack, asNodes(nodes));
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (typeof node === "string") {
      addTextNode(node);
    } else if (node.kind === "element") {
      const action = elementText(node, settings);
      if (action.kind === "children") {
        pushReversed(stack, node.children);
      } else if (action.kind === "text") {
        parts.push(action.text);
        empty = false;
      }
    }
  }
  return Arr.join(parts, "");
};

/** The elements of the nodes and their descendants, in document order, with an explicit stack. */
export const elementsInOrder = (
  nodes: HtmlNode | ReadonlyArray<HtmlNode>,
): ReadonlyArray<HtmlElement> => {
  const result: Array<HtmlElement> = [];
  const stack: Array<HtmlNode> = [];
  pushReversed(stack, asNodes(nodes));
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (isElement(node)) {
      result.push(node);
      pushReversed(stack, node.children);
    }
  }
  return result;
};

/** `Floki.attribute/2`: the first value of `name` on each element that has it. */
export const attribute = (
  nodes: HtmlNode | ReadonlyArray<HtmlNode>,
  name: string,
): ReadonlyArray<string> =>
  Arr.flatMap(asNodes(nodes), (node) => {
    if (!isElement(node)) {
      return [];
    }
    const value = firstAttribute(node, name);
    return value === undefined ? [] : [value];
  });

/** `Floki.attribute/3`: `attribute(find(nodes, selector), name)`. */
export const attributeOf = (
  nodes: HtmlNode | ReadonlyArray<HtmlNode>,
  selector: string | CompiledSelector,
  name: string,
): ReadonlyArray<string> => attribute(find(nodes, selector), name);

/** Returns the first value of an attribute on one element (`get_attr` helpers of the checkers). */
export const getAttribute = (element: HtmlElement, name: string): string | undefined =>
  firstAttribute(element, name);

/** `Floki.children/1`: the child nodes of an element, with text and comments. */
export const children = (element: HtmlElement): ReadonlyArray<HtmlNode> => element.children;

/** One element whose children a rebuild visits. */
interface RebuildLevel {
  readonly element: HtmlElement | undefined;
  readonly sources: ReadonlyArray<HtmlNode>;
  readonly out: Array<HtmlNode>;
  index: number;
}

/**
 * Rebuilds a tree with an explicit stack. `descend` decides whether an
 * element stays; `finish` gets each kept element after its children, with
 * the rebuilt children, and returns the new node or `undefined`.
 */
const rebuildTree = (
  roots: ReadonlyArray<HtmlNode>,
  descend: (element: HtmlElement) => boolean,
  finish: (element: HtmlElement, children: ReadonlyArray<HtmlNode>) => HtmlNode | undefined,
): ReadonlyArray<HtmlNode> => {
  const result: Array<HtmlNode> = [];
  const stack: Array<RebuildLevel> = [
    { element: undefined, sources: roots, out: result, index: 0 },
  ];
  for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
    const node = top.sources[top.index];
    if (node === undefined) {
      stack.pop();
      const parent = stack.at(-1);
      const kept =
        parent === undefined || top.element === undefined
          ? undefined
          : finish(top.element, top.out);
      if (kept !== undefined) {
        parent?.out.push(kept);
      }
      continue;
    }
    top.index += 1;
    if (!isElement(node)) {
      top.out.push(node);
    } else if (descend(node)) {
      stack.push({ element: node, sources: node.children, out: [], index: 0 });
    }
  }
  return result;
};

/**
 * `Floki.traverse_and_update/2` for elements. The function gets each element
 * after its children, as in Floki. It returns the new node, or `undefined` to
 * remove the element with its subtree. Text and comments stay as they are.
 */
export const traverseAndUpdate = (
  nodes: HtmlNode | ReadonlyArray<HtmlNode>,
  update: (element: HtmlElement) => HtmlNode | undefined,
): ReadonlyArray<HtmlNode> =>
  rebuildTree(
    asNodes(nodes),
    () => true,
    (element, children) => update({ ...element, children }),
  );

/**
 * `Floki.filter_out/2` with a CSS selector: removes each matching element
 * with its subtree. For one element that itself matches, the result is `[]`.
 */
export const filterOut = (
  nodes: HtmlNode | ReadonlyArray<HtmlNode>,
  selector: string | CompiledSelector,
): ReadonlyArray<HtmlNode> => {
  const roots = asNodes(nodes);
  const compiled = compiledOf(selector);
  const removed: ReadonlySet<HtmlElement> = new Set(
    compiled === undefined ? [] : matchedInTree(indexOf(nodes), compiled.selectors),
  );
  return rebuildTree(
    roots,
    (element) => !removed.has(element),
    (element, children) => ({ ...element, children }),
  );
};
