/**
 * `rawHtml`: the HTML text of a tree, with the rules of the HTML fragment
 * serialization algorithm (the `outerHTML` of a browser).
 *
 * - Text is escaped (`&`, `<`, `>` and U+00A0), except in the raw text
 *   elements `script`, `style`, `xmp`, `iframe`, `noembed`, `noframes` and
 *   `plaintext`.
 * - Attribute values are escaped (`&`, `"`, `<`, `>` and U+00A0).
 * - A void element has no end tag and no children.
 *
 * `Floki.raw_html/1` escapes text in another way. No Elixir checker uses its
 * output, so the browser rules apply.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { pushReversed } from "../stack.ts";
import { type HtmlElement, type HtmlNode, asNodes } from "./parser.ts";

const voidElements: ReadonlySet<string> = new Set([
  "area",
  "base",
  "basefont",
  "bgsound",
  "br",
  "col",
  "embed",
  "frame",
  "hr",
  "img",
  "input",
  "keygen",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const rawTextElements: ReadonlySet<string> = new Set([
  "script",
  "style",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
  "plaintext",
]);

const nonBreakingSpace = String.fromCharCode(0xa0);

const textEscapes: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  [nonBreakingSpace]: "&nbsp;",
};

const attributeEscapes: Readonly<Record<string, string>> = { ...textEscapes, '"': "&quot;" };

// Each escaped character is one UTF-16 code unit, so a split by code unit is safe.
const escapeWith =
  (escapes: Readonly<Record<string, string>>) =>
  (value: string): string =>
    Arr.join(
      Arr.map(Str.split(value, ""), (character) => escapes[character] ?? character),
      "",
    );

const escapeText = escapeWith(textEscapes);
const escapeAttribute = escapeWith(attributeEscapes);

/** A node to write, or the end tag of an element whose children are written. */
type Pending =
  | { readonly kind: "node"; readonly node: HtmlNode; readonly rawText: boolean }
  | { readonly kind: "end"; readonly text: string };

const startTag = (node: HtmlElement): string =>
  `<${node.tag}${Arr.join(
    Arr.map(node.attributes, ([name, value]) => ` ${name}="${escapeAttribute(value)}"`),
    "",
  )}>`;

/** Writes the start tag of an element and puts its children and its end tag on the stack. */
const openElement = (node: HtmlElement, parts: Array<string>, stack: Array<Pending>): void => {
  parts.push(startTag(node));
  if (voidElements.has(node.tag)) {
    return;
  }
  stack.push({ kind: "end", text: `</${node.tag}>` });
  const rawText = rawTextElements.has(node.tag);
  pushReversed(
    stack,
    Arr.map(node.children, (child): Pending => ({ kind: "node", node: child, rawText })),
  );
};

/**
 * The HTML text of the nodes, in order. The walk uses an explicit stack, so a
 * deep tree cannot overflow the call stack.
 */
export const rawHtml = (nodes: HtmlNode | ReadonlyArray<HtmlNode>): string => {
  const parts: Array<string> = [];
  const stack: Array<Pending> = [];
  pushReversed(
    stack,
    Arr.map(asNodes(nodes), (node): Pending => ({ kind: "node", node, rawText: false })),
  );
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    if (entry.kind === "end") {
      parts.push(entry.text);
    } else if (typeof entry.node === "string") {
      parts.push(entry.rawText ? entry.node : escapeText(entry.node));
    } else if (entry.node.kind === "comment") {
      parts.push(`<!--${entry.node.text}-->`);
    } else {
      openElement(entry.node, parts, stack);
    }
  }
  return Arr.join(parts, "");
};
