/**
 * The HTML parser of the scanner: the HTML5 tree builder of `parse5`, with a
 * small read-only tree on top.
 *
 * `parse5` builds the tree that a browser builds. The adapter in this module
 * copies that tree into `HtmlNode` values:
 *
 * - The parser runs with scripting off, as a crawler without JavaScript. A
 *   `noscript` element holds elements, not one text node.
 * - The children of a `template` element are the nodes of its content.
 * - Tag and attribute names are ASCII lowercase, also in SVG and MathML. A
 *   namespaced attribute keeps its prefix (`xlink:href`).
 * - The doctype is not in the tree. Comments stay.
 * - A text node is a string. The parser decodes character references,
 *   changes CR LF and CR to LF, and joins adjacent text.
 *
 * Where this tree differs from the Mochiweb tree of Floki, the browser tree is
 * correct. The port guide lists the known cases.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import {
  type DefaultTreeAdapterMap,
  type DefaultTreeAdapterTypes,
  defaultTreeAdapter,
  parse,
  Parser,
  type ParserOptions,
  type TreeAdapter,
} from "parse5";
import { downcaseAscii } from "../elixir.ts";

/** An element. `attributes` keeps the source order. The parser drops a duplicate name. */
export interface HtmlElement {
  readonly kind: "element";
  readonly tag: string;
  readonly attributes: ReadonlyArray<readonly [string, string]>;
  readonly children: ReadonlyArray<HtmlNode>;
}

/** A comment. */
export interface HtmlComment {
  readonly kind: "comment";
  readonly text: string;
}

/** A text node is a plain string. */
export type HtmlNode = HtmlElement | HtmlComment | string;

const isNodeList = (nodes: HtmlNode | ReadonlyArray<HtmlNode>): nodes is ReadonlyArray<HtmlNode> =>
  Arr.isArray(nodes);

/** One node or a list of nodes, as a list. The query functions accept both, as Floki does. */
export const asNodes = (nodes: HtmlNode | ReadonlyArray<HtmlNode>): ReadonlyArray<HtmlNode> =>
  isNodeList(nodes) ? nodes : [nodes];

type Parse5Node = DefaultTreeAdapterTypes.ChildNode;

const childrenOf = (
  element: DefaultTreeAdapterTypes.Element | DefaultTreeAdapterTypes.Template,
): ReadonlyArray<Parse5Node> => ("content" in element ? element.content : element).childNodes;

const attributeName = (attribute: {
  readonly name: string;
  readonly prefix?: string | undefined;
}): string =>
  downcaseAscii(
    attribute.prefix === undefined || attribute.prefix === ""
      ? attribute.name
      : `${attribute.prefix}:${attribute.name}`,
  );

/** A text node or a comment. `undefined` for the doctype and for a node that is neither. */
const convertLeaf = (node: Parse5Node): HtmlNode | undefined => {
  switch (node.nodeName) {
    case "#text":
      return "value" in node ? node.value : undefined;
    case "#comment":
      return "data" in node ? { kind: "comment", text: node.data } : undefined;
    default:
      return undefined;
  }
};

const isParse5Element = (
  node: Parse5Node,
): node is DefaultTreeAdapterTypes.Element | DefaultTreeAdapterTypes.Template =>
  node.nodeName !== "#text" &&
  node.nodeName !== "#comment" &&
  node.nodeName !== "#documentType" &&
  "tagName" in node;

/**
 * The deepest element of a tree. The HTML parser of Chromium and WebKit has
 * the same limit (`kMaximumHTMLParserDOMTreeDepth`): a node that would be a
 * child of an element at this depth becomes the next sibling of that element.
 * The limit bounds every walk from an element to its ancestors.
 */
export const maxTreeDepth = 512;

/**
 * The most nodes (elements, text nodes and comments) of a tree. The tree
 * holds the first nodes in document order and drops the rest. The body limit
 * of the fetcher (2,000,000 bytes) gives fewer nodes, so the limit applies
 * only to other input.
 */
export const maxTreeNodes = 1_000_000;

/**
 * The most elements that the parser creates for one input. Crafted input can
 * make the parser create far more elements than the input has tags: each
 * reconstruction of the open formatting elements copies them again. At a
 * budget the parser stops, and the tree holds the nodes that it has, as at
 * `maxTreeNodes`. The largest recorded page (2,000,000 bytes) creates about
 * 21,600 elements.
 */
export const maxParsedElements = 250_000;

/**
 * The most elements plus attributes that the parser creates for one input.
 * A copy of an element shares the attributes of the element, but a query
 * reads them again for each copy. The largest recorded page creates about
 * 101,500 elements plus attributes.
 */
export const maxParsedUnits = 1_000_000;

/** The parser that a budget adapter stops. It is set after the parser is made. */
interface BudgetTarget {
  parser: Parser<DefaultTreeAdapterMap> | undefined;
}

/**
 * The tree adapter of parse5 with the two budgets. At a budget, it stops the
 * tokenizer of the parser after the current token.
 */
const budgetAdapter = (target: BudgetTarget): TreeAdapter<DefaultTreeAdapterMap> => {
  let elements = 0;
  let units = 0;
  return {
    ...defaultTreeAdapter,
    createElement: (tagName, namespaceURI, attrs) => {
      elements += 1;
      units += 1 + attrs.length;
      if (
        (elements >= maxParsedElements || units >= maxParsedUnits) &&
        target.parser !== undefined
      ) {
        target.parser.tokenizer.active = false;
      }
      return defaultTreeAdapter.createElement(tagName, namespaceURI, attrs);
    },
  };
};

/** Runs a parser with scripting off and the element budget over the whole input. */
const runParser = (
  html: string,
  make: (options: ParserOptions<DefaultTreeAdapterMap>) => Parser<DefaultTreeAdapterMap>,
): Parser<DefaultTreeAdapterMap> => {
  const target: BudgetTarget = { parser: undefined };
  const parser = make({ scriptingEnabled: false, treeAdapter: budgetAdapter(target) });
  target.parser = parser;
  parser.tokenizer.write(html, true);
  return parser;
};

/** The nodes of one level that the conversion visits. */
interface PendingLevel {
  readonly sources: ReadonlyArray<Parse5Node>;
  /** The list that gets the converted nodes. */
  readonly target: Array<HtmlNode>;
  /** The depth of the nodes in `target`. The roots have depth 1. */
  readonly depth: number;
  index: number;
}

type Parse5Attributes = DefaultTreeAdapterTypes.Element["attrs"];

/**
 * The attributes of one conversion, by the parse5 list. The copies of a
 * formatting element share one list, so they share one converted list too.
 */
const attributeCache = (): ((attrs: Parse5Attributes) => HtmlElement["attributes"]) => {
  const converted = new WeakMap<Parse5Attributes, HtmlElement["attributes"]>();
  return (attrs) => {
    const cached = converted.get(attrs);
    if (cached !== undefined) {
      return cached;
    }
    const attributes = Arr.map(
      attrs,
      (attribute) => [attributeName(attribute), attribute.value] as const,
    );
    converted.set(attrs, attributes);
    return attributes;
  };
};

/**
 * Converts the nodes in document order with an explicit stack, not with
 * recursion, because a page can nest elements very deep. An element goes into
 * its list before its children, so a node past `maxTreeDepth` follows its
 * element as a sibling, as in Chromium.
 */
const convertAll = (nodes: ReadonlyArray<Parse5Node>): ReadonlyArray<HtmlNode> => {
  const roots: Array<HtmlNode> = [];
  const attributesOf = attributeCache();
  const stack: Array<PendingLevel> = [{ sources: nodes, target: roots, depth: 1, index: 0 }];
  let count = 0;
  for (let top = stack.at(-1); top !== undefined && count < maxTreeNodes; top = stack.at(-1)) {
    const node = top.sources[top.index];
    if (node === undefined) {
      stack.pop();
      continue;
    }
    top.index += 1;
    if (isParse5Element(node)) {
      const children: Array<HtmlNode> = [];
      top.target.push({
        kind: "element",
        tag: downcaseAscii(node.tagName),
        attributes: attributesOf(node.attrs),
        children,
      });
      stack.push(
        top.depth < maxTreeDepth
          ? { sources: childrenOf(node), target: children, depth: top.depth + 1, index: 0 }
          : { sources: childrenOf(node), target: top.target, depth: top.depth, index: 0 },
      );
      count += 1;
    } else {
      const leaf = convertLeaf(node);
      if (leaf !== undefined) {
        top.target.push(leaf);
        count += 1;
      }
    }
  }
  return roots;
};

/**
 * Recent parsed documents. Checkers parse the homepage and secondary pages
 * interleaved across concurrent checks, and a large page costs a lot to parse.
 * The trees are read-only, so callers share them within a bounded LRU cache.
 */
type CachedDocument = {
  readonly nodes: ReadonlyArray<HtmlNode>;
  readonly frozen: boolean;
};

const maxCachedDocuments = 8;
const maxCachedChars = 8_000_000;
const documentCache = new Map<string, CachedDocument>();
let cachedChars = 0;

const isTestEnv = (): boolean => {
  const proc: unknown = Reflect.get(globalThis, "process");
  if (typeof proc !== "object" || proc === null) {
    return false;
  }
  const env: unknown = Reflect.get(proc, "env");
  return typeof env === "object" && env !== null && Reflect.get(env, "NODE_ENV") === "test";
};

/**
 * Deep-freezes a parsed `HtmlNode` tree iteratively (no recursion, so
 * `maxTreeDepth`-deep trees never overflow the stack). Runs under
 * `NODE_ENV=test` so tests fail if any checker mutates a cached tree.
 */
const freezeTree = (roots: ReadonlyArray<HtmlNode>): ReadonlyArray<HtmlNode> => {
  Object.freeze(roots);
  const stack: Array<HtmlNode> = [...roots];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined || typeof node === "string") {
      continue;
    }
    Object.freeze(node);
    if (node.kind === "element") {
      Object.freeze(node.attributes);
      for (const attribute of node.attributes) {
        Object.freeze(attribute);
      }
      Object.freeze(node.children);
      for (const child of node.children) {
        stack.push(child);
      }
    }
  }
  return roots;
};

/**
 * Parses a complete document, as `Floki.parse_document/1`. The parser accepts
 * every string. The result holds the top-level comments and the `html` element.
 */
export const parseDocument = (html: string): ReadonlyArray<HtmlNode> => {
  const freeze = isTestEnv();
  const cached = documentCache.get(html);
  if (cached !== undefined) {
    if (cached.frozen === freeze) {
      documentCache.delete(html);
      documentCache.set(html, cached);
      return cached.nodes;
    }
    documentCache.delete(html);
    cachedChars -= html.length;
  }
  const parsed = convertAll(runParser(html, (options) => new Parser(options)).document.childNodes);
  const nodes = freeze ? freezeTree(parsed) : parsed;
  while (
    documentCache.size >= maxCachedDocuments ||
    (documentCache.size > 0 && cachedChars + html.length > maxCachedChars)
  ) {
    const oldest = documentCache.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    documentCache.delete(oldest);
    cachedChars -= oldest.length;
  }
  documentCache.set(html, { nodes, frozen: freeze });
  cachedChars += html.length;
  return nodes;
};

/**
 * Parses a fragment, as `Floki.parse_fragment/1`. The context is a `template`
 * element, so the parser adds no `html`, `head` or `body` element.
 */
export const parseFragment = (html: string): ReadonlyArray<HtmlNode> =>
  convertAll(
    runParser(html, (options) => Parser.getFragmentParser(null, options)).getFragment().childNodes,
  );

type TreeNode = DefaultTreeAdapterTypes.Document | DefaultTreeAdapterTypes.ChildNode;

/** The first `title` element under a parse5 node, depth first. */
const firstTitle = (node: TreeNode): DefaultTreeAdapterTypes.Element | undefined => {
  if (node.nodeName === "title" && "tagName" in node) {
    return node;
  }
  if (!("childNodes" in node)) {
    return undefined;
  }
  for (const child of node.childNodes) {
    const found = firstTitle(child);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
};

/**
 * The text of the raw content of a `title` element, as a browser shows it.
 * The parser reads the content as `title` text, so it decodes the character
 * references (`&amp;` becomes `&`) and reads no tags. Content with a closing
 * `title` tag stays as it is.
 */
export const titleText = (raw: string): string => {
  if (Str.includes("</title")(downcaseAscii(raw))) {
    return raw;
  }
  const title = firstTitle(parse(`<title>${raw}</title>`, { scriptingEnabled: false }));
  return title === undefined
    ? raw
    : Arr.join(
        Arr.map(title.childNodes, (child) =>
          "value" in child && child.nodeName === "#text" ? child.value : "",
        ),
        "",
      );
};
