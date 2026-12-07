/**
 * The comparable facts of an HTML page: the head after normalization, the visible text, the
 * heading outline, the links and the JSON-LD. `compare-phoenix.ts` compares the facts of the
 * Phoenix page with the facts of the Worker page.
 */
import { parse, type DefaultTreeAdapterMap } from "parse5";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

export type PageFacts = {
  readonly lang: string | null;
  readonly title: string;
  /** `name|property=content` lines of the meta tags, sorted. */
  readonly meta: ReadonlyArray<string>;
  /** `rel|hreflang|type|title=href` lines of the link tags, sorted. */
  readonly links: ReadonlyArray<string>;
  readonly jsonLd: ReadonlyArray<unknown>;
  readonly text: string;
  readonly headings: ReadonlyArray<string>;
  readonly anchors: ReadonlyArray<string>;
};

const isElement = (node: Node): node is Element => "tagName" in node;

const attribute = (element: Element, name: string): string | null =>
  element.attrs.find((attr) => attr.name === name)?.value ?? null;

const children = (node: Node): ReadonlyArray<Node> => ("childNodes" in node ? node.childNodes : []);

const descendants = (node: Node): ReadonlyArray<Element> =>
  children(node).flatMap((child) =>
    isElement(child) ? [child, ...descendants(child)] : descendants(child),
  );

const invisibleTags = new Set(["script", "style", "template", "noscript", "head"]);

/** An element that a visitor never sees: a script, a template, the head or a hidden element. */
const isInvisible = (node: Node): boolean =>
  isElement(node) && (invisibleTags.has(node.tagName) || attribute(node, "hidden") !== null);

const textOf = (node: Node): string => {
  if (node.nodeName === "#text" && "value" in node) {
    return node.value;
  }
  return isInvisible(node) ? "" : children(node).map(textOf).join(" ");
};

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Meta tags that differ by design: the CSRF token of LiveView and the nonce of TanStack. */
const ignoredMeta = new Set(["", "csrf-token", "csp-nonce"]);

/** Link tags of the build: stylesheets, module preloads and the dev client. */
const isBuildLink = (rel: string): boolean =>
  ["stylesheet", "modulepreload", "preload"].includes(rel);

const metaKey = (element: Element): string | null =>
  attribute(element, "name") ??
  attribute(element, "property") ??
  (attribute(element, "charset") === null ? null : "charset");

const metaContent = (element: Element): string => attribute(element, "content") ?? "";

const metaLine = (element: Element): string | null => {
  const key = metaKey(element) ?? "";
  const line = key === "charset" ? key : `${key}=${metaContent(element)}`;
  return ignoredMeta.has(key) ? null : line;
};

const linkLine = (element: Element, origin: string): string | null => {
  const rel = attribute(element, "rel") ?? "";
  if (isBuildLink(rel)) {
    return null;
  }
  const parts = [
    rel,
    attribute(element, "hreflang"),
    attribute(element, "type"),
    attribute(element, "title"),
  ];
  return `${parts.map((part) => part ?? "").join("|")}=${relative(attribute(element, "href") ?? "", origin)}`;
};

/** A link of the page origin becomes a path, so both servers give the same value. */
export const relative = (href: string, origin: string): string =>
  href.startsWith(origin) ? href.slice(origin.length) || "/" : href;

const parseJson = (text: string): Promise<unknown> =>
  Promise.resolve(text).then((value): unknown => JSON.parse(value));

const byTag = (elements: ReadonlyArray<Element>, tag: string): ReadonlyArray<Element> =>
  elements.filter((element) => element.tagName === tag);

const within = (elements: ReadonlyArray<Element>, tag: string): ReadonlyArray<Element> =>
  byTag(elements, tag).flatMap(descendants);

const jsonLdOf = (elements: ReadonlyArray<Element>): Promise<ReadonlyArray<unknown>> =>
  Promise.all(
    byTag(elements, "script")
      .filter((element) => attribute(element, "type") === "application/ld+json")
      .map((element) => children(element).map(textOf).join(""))
      .map((text) => parseJson(text).catch((): unknown => ({ invalid: text }))),
  );

/** Extracts the facts of an HTML document. `origin` is the origin of the server. */
export const pageFacts = async (html: string, origin: string): Promise<PageFacts> => {
  const elements = descendants(parse(html));
  const headElements = within(elements, "head");
  const bodyElements = within(elements, "body");
  return {
    lang: byTag(elements, "html").map((element) => attribute(element, "lang"))[0] ?? null,
    title: collapse(byTag(headElements, "title").map(textOf).join("")),
    meta: byTag(headElements, "meta")
      .flatMap((element) => metaLine(element) ?? [])
      .toSorted(),
    links: byTag(headElements, "link")
      .flatMap((element) => linkLine(element, origin) ?? [])
      .toSorted(),
    jsonLd: await jsonLdOf(elements),
    text: collapse(byTag(elements, "body").map(textOf).join(" ")),
    headings: bodyElements
      .filter((element) => /^h[1-6]$/.test(element.tagName))
      .map((element) => `${element.tagName} ${collapse(textOf(element))}`),
    anchors: byTag(bodyElements, "a").flatMap((element) => {
      const href = attribute(element, "href");
      return href === null ? [] : [relative(href, origin)];
    }),
  };
};
