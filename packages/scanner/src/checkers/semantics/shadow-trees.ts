/**
 * The shadow trees that the HTML of a page declares, and the elements that
 * the page shows to nobody.
 *
 * A browser renders the first `template` with `shadowrootmode` in an element
 * as its shadow root. The page then shows the other children of the element
 * only through a `slot` of that shadow root. The content of another
 * `template` is no part of the page.
 */
import * as Str from "effect/String";
import { downcase } from "../../elixir.ts";
import { getAttribute } from "../../html/query.ts";
import { attributeText, type ElementInfo, isAriaHidden } from "./document.ts";
import type { SemanticsPage } from "./page.ts";

export interface ShadowTrees {
  /** The shadow root of each host, in document order. */
  readonly rootOfHost: ReadonlyMap<ElementInfo, ElementInfo>;
  readonly roots: ReadonlySet<ElementInfo>;
  /** The shadow root around an element. No entry stands for the document. */
  readonly treeOf: ReadonlyMap<ElementInfo, ElementInfo>;
  /** The elements in a `template` that is no shadow root. They are in no tree of the page. */
  readonly detached: ReadonlySet<ElementInfo>;
  /** The slot of a shadow root that shows the children with the slot name. */
  readonly slotOf: (root: ElementInfo, name: string) => ElementInfo | undefined;
}

const shadowRootModes = new Set(["open", "closed"]);

const declaresShadowRoot = (info: ElementInfo): boolean =>
  info.tag === "template" &&
  shadowRootModes.has(downcase(attributeText(info.element, "shadowrootmode")));

/** The first slot of each name in each shadow root. `treeOf` is in document order. */
const slotsOf = (
  treeOf: ReadonlyMap<ElementInfo, ElementInfo>,
): ReadonlyMap<ElementInfo, ReadonlyMap<string, ElementInfo>> => {
  const slots = new Map<ElementInfo, Map<string, ElementInfo>>();
  for (const [info, tree] of treeOf) {
    const name = attributeText(info.element, "name");
    const named = slots.get(tree) ?? new Map<string, ElementInfo>();
    if (info.tag === "slot" && !named.has(name)) {
      slots.set(tree, named.set(name, info));
    }
  }
  return slots;
};

/** One pass: a parent comes before its children in document order. */
export const readShadowTrees = (page: SemanticsPage): ShadowTrees => {
  const rootOfHost = new Map<ElementInfo, ElementInfo>();
  const roots = new Set<ElementInfo>();
  const treeOf = new Map<ElementInfo, ElementInfo>();
  const detached = new Set<ElementInfo>();
  for (const info of page.tree.elements) {
    const { parent } = info;
    if (parent === undefined) {
      continue;
    }
    if (detached.has(parent) || (parent.tag === "template" && !roots.has(parent))) {
      detached.add(info);
      continue;
    }
    const tree = roots.has(parent) ? parent : treeOf.get(parent);
    if (tree !== undefined) {
      treeOf.set(info, tree);
    }
    if (!rootOfHost.has(parent) && declaresShadowRoot(info)) {
      rootOfHost.set(parent, info);
      roots.add(info);
    }
  }
  const slots = slotsOf(treeOf);
  return {
    rootOfHost,
    roots,
    treeOf,
    detached,
    slotOf: (root, name) => slots.get(root)?.get(name),
  };
};

/** The slot name that a child of a host asks for. */
export const slotNameOf = (info: ElementInfo): string => attributeText(info.element, "slot");

const streamedId = /^S:[0-9a-f]+$/;

/**
 * A part of the page that React streams: `<div hidden id="S:0">`. The inline
 * script `$RC` moves its content into the page, so a visitor sees it.
 */
const isStreamedPart = (info: ElementInfo): boolean =>
  info.tag === "div" &&
  streamedId.test(info.id) &&
  getAttribute(info.element, "style") === undefined &&
  !isAriaHidden(info);

/** The elements that the accessibility tree does not hold, also through an ancestor. */
export const hiddenElements = (
  page: SemanticsPage,
  trees: ShadowTrees,
): ReadonlySet<ElementInfo> => {
  const streams = Str.includes(page.html, "$RC(");
  const hidden = new Set<ElementInfo>();
  /** A child of a host that no slot shows. */
  const isUnslotted = (info: ElementInfo): boolean => {
    const root = info.parent === undefined ? undefined : trees.rootOfHost.get(info.parent);
    return (
      root !== undefined && root !== info && trees.slotOf(root, slotNameOf(info)) === undefined
    );
  };
  const hidesItself = (info: ElementInfo): boolean =>
    (info.nodeHidden && !(streams && isStreamedPart(info))) ||
    (info.nonRendered && !trees.roots.has(info)) ||
    getAttribute(info.element, "inert") !== undefined ||
    isUnslotted(info);
  for (const info of page.tree.elements) {
    if ((info.parent !== undefined && hidden.has(info.parent)) || hidesItself(info)) {
      hidden.add(info);
    }
  }
  return hidden;
};
