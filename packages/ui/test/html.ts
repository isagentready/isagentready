/**
 * HTML helpers of the parity test. The Phoenix output and the React output pass through the
 * same normalization before the test compares them.
 */
import { parse, parseFragment, serialize, type DefaultTreeAdapterMap } from "parse5";

type ChildNode = DefaultTreeAdapterMap["childNode"];
type ParentNode = DefaultTreeAdapterMap["parentNode"];
type Element = DefaultTreeAdapterMap["element"];

const isElement = (node: ChildNode | ParentNode): node is Element => "tagName" in node;

const hasChildren = (node: ChildNode | ParentNode): node is ParentNode => "childNodes" in node;

const findAll = (
  node: ParentNode,
  predicate: (element: Element) => boolean,
): ReadonlyArray<Element> =>
  node.childNodes.flatMap((child) => {
    const own = isElement(child) && predicate(child) ? [child] : [];
    return [...own, ...(hasChildren(child) ? findAll(child, predicate) : [])];
  });

const classList = (element: Element): ReadonlyArray<string> =>
  (element.attrs.find((attribute) => attribute.name === "class")?.value ?? "").split(/\s+/);

/** Removes the comments and the source location attributes of LiveView debug output. */
const stripDebug = (node: ParentNode): void => {
  node.childNodes = node.childNodes.filter((child) => child.nodeName !== "#comment");
  for (const child of node.childNodes) {
    if (isElement(child)) {
      child.attrs = child.attrs.filter((attribute) => attribute.name !== "data-phx-loc");
    }
    if (hasChildren(child)) {
      stripDebug(child);
    }
  }
};

const idOf = (element: Element): string =>
  element.attrs.find((attribute) => attribute.name === "id")?.value ?? "";

const innerHtml = (element: Element): string => {
  stripDebug(element);
  return serialize(element);
};

/**
 * The HTML of each variation sandbox of a Phoenix Storybook visual test page. The `body`
 * also has the sandbox class. An example story page has one `example-` container instead.
 */
export const sandboxes = (page: string): ReadonlyArray<string> => {
  const document = parse(page);
  const variations = findAll(
    document,
    (element) => element.tagName !== "body" && classList(element).includes("psb-sandbox"),
  );
  const containers =
    variations.length > 0
      ? variations
      : findAll(document, (element) => idOf(element).startsWith("example-"));
  return containers.map(innerHtml);
};

/** Identifiers that each side generates in its own way. */
const generatedIds: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\b(score|stat|cb|tabs|copy-btn|tooltip|chart|cat-[a-z]+)-(?:\d+|_[rR]_[0-9a-zA-Z]+_)/g,
    "$1-«generated»",
  ],
];

/**
 * Attributes that only one side has. `data-copy-snippet` and `data-install-row` feed the usage
 * events of the React components; Phoenix has no usage events. `usage-events.test.tsx` checks
 * their values.
 */
const usageAttributes = new Set(["data-copy-snippet", "data-install-row"]);

const ignoredAttribute = (name: string): boolean =>
  name.startsWith("phx-") || name.startsWith("data-phx-") || usageAttributes.has(name);

/** Sorts the keys of each object, so the order of the keys does not count. */
const sortedJson = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortedJson);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([left], [right]) => (left < right ? -1 : 1))
      .map(([key, item]) => [key, sortedJson(item)]),
  );
};

const normalizeValue = (name: string, value: string): string => {
  // A chart config is JSON. Jason writes the keys in the order of the atom table (OTP 26 and
  // later), so the comparison sorts the keys on both sides.
  if (name === "data-config") {
    return JSON.stringify(sortedJson(JSON.parse(value)));
  }
  if (name === "data-group-id") {
    return value.replace(/^.*-(\w+)$/, "«group»-$1");
  }
  const ids = generatedIds.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    value,
  );
  if (name === "class") {
    return ids
      .split(/\s+/)
      .filter((token) => token !== "")
      .join(" ");
  }
  if (name === "style") {
    return ids
      .split(";")
      .map((declaration) =>
        declaration
          .split(":")
          .map((part) => part.trim())
          .join(":"),
      )
      .filter((declaration) => declaration !== "")
      .join(";");
  }
  return ids;
};

const attributeText = (element: Element): string =>
  element.attrs
    .filter((attribute) => !ignoredAttribute(attribute.name))
    .map((attribute) => [attribute.name, normalizeValue(attribute.name, attribute.value)] as const)
    .filter(([name, value]) => !(name === "class" && value === ""))
    .toSorted(([left], [right]) => (left < right ? -1 : 1))
    .map(([name, value]) => (value === "" ? ` ${name}` : ` ${name}="${value}"`))
    .join("");

const escapeText = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The elements whose white space is part of the content. */
const preformatted = new Set(["pre", "textarea"]);

/** Shows the line breaks and tabs of preformatted text on one line. */
const visibleWhitespace = (text: string): string =>
  text.replaceAll("\n", "\\n").replaceAll("\t", "\\t");

/**
 * Joins adjacent text nodes and leaves out empty text. Outside preformatted content, it
 * collapses white space.
 */
const textOf = (
  nodes: ReadonlyArray<ChildNode>,
  index: number,
  preserve: boolean,
): { text: string; next: number } => {
  let text = "";
  let next = index;
  for (
    let node = nodes[next];
    node !== undefined && (node.nodeName === "#text" || node.nodeName === "#comment");
    node = nodes[next]
  ) {
    text += "value" in node && node.nodeName === "#text" ? node.value : "";
    next += 1;
  }
  return { text: preserve ? visibleWhitespace(text) : text.replaceAll(/\s+/g, " ").trim(), next };
};

const lines = (
  nodes: ReadonlyArray<ChildNode>,
  depth: number,
  preserve = false,
): ReadonlyArray<string> => {
  const indent = "  ".repeat(depth);
  const result: Array<string> = [];
  let index = 0;
  while (index < nodes.length) {
    const node = nodes[index];
    if (node !== undefined && isElement(node)) {
      result.push(`${indent}<${node.tagName}${attributeText(node)}>`);
      result.push(...lines(node.childNodes, depth + 1, preserve || preformatted.has(node.tagName)));
      index += 1;
      continue;
    }
    const { text, next } = textOf(nodes, index, preserve);
    if (text !== "") {
      result.push(`${indent}${escapeText(text)}`);
    }
    index = Math.max(next, index + 1);
  }
  return result;
};

/**
 * The canonical form of an HTML fragment. It leaves out comments, LiveView attributes and
 * white space between elements, sorts the attributes and puts each node on its own line.
 * The white space inside `<pre>` and `<textarea>` stays.
 */
export const normalizeHtml = (fragment: string): string =>
  lines(parseFragment(fragment).childNodes, 0).join("\n");
