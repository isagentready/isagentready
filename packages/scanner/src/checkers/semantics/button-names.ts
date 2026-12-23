/**
 * The buttons of 3.13 on the parsed page (`semanticsReading: "document"`).
 *
 * The name follows the accessible name computation (W3C accname 1.2) and the
 * HTML accessibility mapping (W3C html-aam 1.0, sections 4.1.2 to 4.1.4):
 *
 * - Each button: `aria-labelledby`, `aria-label`, a `label` element, `title`.
 * - `input` of type `submit` or `reset`: the `value`. Without a `value`
 *   attribute, the browser shows its own text, for example "Submit".
 * - `input` of type `button`: the `value`.
 * - `input` of type `image`: the `alt` text. Its `value` is not a name.
 * - Another element: its content, with the names of the elements inside it.
 *
 * A hidden button is not in the accessibility tree, so it does not count.
 * The buttons in a declared shadow root and in a part that React streams
 * count (`shadow-trees.ts`).
 *
 * Known limit: the fallback content of a `slot` counts as content, also when
 * the host gives the slot other content.
 */
import * as Arr from "effect/Array";
import { downcase } from "../../elixir.ts";
import { getAttribute } from "../../html/query.ts";
import { explicitRole } from "./accessible.ts";
import { attributeText, type ElementInfo } from "./document.ts";
import { elementsInWrappingLabel } from "./forms.ts";
import type { SemanticsPage } from "./page.ts";
import type { CoverageInputs } from "./rules.ts";
import { hiddenElements, readShadowTrees, type ShadowTrees, slotNameOf } from "./shadow-trees.ts";
import { hasVisibleCharacter, normalizeText } from "./text.ts";

type InputButtonType = "submit" | "reset" | "button" | "image";

const inputButtonTypes: ReadonlyMap<string, InputButtonType> = new Map([
  ["submit", "submit"],
  ["reset", "reset"],
  ["button", "button"],
  ["image", "image"],
]);

type Button =
  | { readonly kind: "input"; readonly info: ElementInfo; readonly type: InputButtonType }
  | { readonly kind: "element"; readonly info: ElementInfo };

/** The button of an element, or `undefined`. */
const buttonOf = (info: ElementInfo): Button | undefined => {
  const type =
    info.tag === "input"
      ? inputButtonTypes.get(downcase(attributeText(info.element, "type")))
      : undefined;
  if (type !== undefined) {
    return { kind: "input", info, type };
  }
  return info.tag === "button" || explicitRole(info) === "button"
    ? { kind: "element", info }
    : undefined;
};

const hasText = (info: ElementInfo, attribute: string): boolean =>
  normalizeText(getAttribute(info.element, attribute)) !== "";

const hasOwnText = (info: ElementInfo): boolean =>
  Arr.some(
    info.element.children,
    (child) => typeof child === "string" && hasVisibleCharacter(child),
  );

const altTags = new Set(["img", "area"]);

/** An attribute of the element that names it, also inside a button. */
const hasNameAttribute = (info: ElementInfo): boolean =>
  hasText(info, "aria-label") ||
  hasText(info, "title") ||
  (altTags.has(info.tag) && hasText(info, "alt"));

/** Adds an element and the elements around it, up to its shadow root. Linear: each element is added one time. */
const addWithAncestors = (
  found: Set<ElementInfo>,
  info: ElementInfo,
  roots: ReadonlySet<ElementInfo>,
): void => {
  let current: ElementInfo | undefined = info;
  while (current !== undefined && !found.has(current) && !roots.has(current)) {
    found.add(current);
    current = current.parent;
  }
};

/** Whether an attribute, the content or the slotted content of an element gives a name. */
const contentNames = (
  page: SemanticsPage,
  trees: ShadowTrees,
  hidden: ReadonlySet<ElementInfo>,
): ((info: ElementInfo) => boolean) => {
  const named = new Set<ElementInfo>();
  for (const info of page.tree.elements) {
    if (!hidden.has(info) && hasNameAttribute(info)) {
      addWithAncestors(named, info, trees.roots);
    }
  }
  const givesName = (info: ElementInfo): boolean =>
    named.has(info) || page.text.hasDescendantContent(info);
  // An outer host comes first, so the slots between two hosts are ready.
  for (const [host, root] of trees.rootOfHost) {
    const slotNames = Arr.flatMap(host.children, (child) =>
      child !== root && !hidden.has(child) && givesName(child) ? [slotNameOf(child)] : [],
    );
    for (const name of new Set(hasOwnText(host) ? ["", ...slotNames] : slotNames)) {
      const slot = trees.slotOf(root, name);
      if (slot !== undefined) {
        addWithAncestors(named, slot, trees.roots);
      }
    }
  }
  return givesName;
};

/**
 * Whether `aria-labelledby` gives a name. A reference to a hidden element
 * also reads the hidden elements inside it (accname 1.2, step 2A).
 */
const referenceNames = (
  page: SemanticsPage,
  roots: ReadonlySet<ElementInfo>,
): ((info: ElementInfo) => boolean) => {
  const withText = new Set<ElementInfo>();
  for (const info of page.tree.elements) {
    if (!info.nonRendered && hasOwnText(info)) {
      addWithAncestors(withText, info, roots);
    }
  }
  return (info) =>
    page.text.labelledbyText(info) !== "" ||
    Arr.some(info.labelledbyTokens, (id) => {
      const target = page.tree.byId(id);
      return target !== undefined && target.hidden && withText.has(target);
    });
};

/** The elements that a `label` names: around the element, or with `for` in the same tree. */
const labelledElements = (
  page: SemanticsPage,
  trees: ShadowTrees,
  hidden: ReadonlySet<ElementInfo>,
): ReadonlySet<ElementInfo> => {
  const labelled = new Set(elementsInWrappingLabel(page, (info) => hidden.has(info)));
  const firstById = new Map<ElementInfo | undefined, Map<string, ElementInfo>>();
  for (const info of page.tree.elements) {
    const tree = trees.treeOf.get(info);
    const ids = firstById.get(tree) ?? new Map<string, ElementInfo>();
    if (info.id !== "" && !ids.has(info.id)) {
      firstById.set(tree, ids.set(info.id, info));
    }
  }
  for (const info of page.tree.elements) {
    if (info.tag === "label" && !hidden.has(info) && page.text.hasDescendantContent(info)) {
      const target = firstById.get(trees.treeOf.get(info))?.get(attributeText(info.element, "for"));
      if (target !== undefined) {
        labelled.add(target);
      }
    }
  }
  return labelled;
};

const hasInputName = ({ info, type }: Extract<Button, { readonly kind: "input" }>): boolean => {
  switch (type) {
    case "submit":
    case "reset":
      return getAttribute(info.element, "value") === undefined || hasText(info, "value");
    case "button":
      return hasText(info, "value");
    case "image":
      return hasText(info, "alt");
    default: {
      const exhaustive: never = type;
      return exhaustive;
    }
  }
};

/** The exposed buttons of the page, and those with an accessible name. */
export const measureDocumentButtonNames = (page: SemanticsPage): CoverageInputs => {
  const trees = readShadowTrees(page);
  const hidden = hiddenElements(page, trees);
  const givesName = contentNames(page, trees, hidden);
  const hasReference = referenceNames(page, trees.roots);
  const labelled = labelledElements(page, trees, hidden);
  const buttons = Arr.flatMap(page.tree.elements, (info) => {
    const button = hidden.has(info) ? undefined : buttonOf(info);
    return button === undefined ? [] : [button];
  });
  const covered = Arr.filter(
    buttons,
    (button) =>
      givesName(button.info) ||
      hasReference(button.info) ||
      ((button.info.tag === "button" || button.info.tag === "input") &&
        labelled.has(button.info)) ||
      (button.kind === "input" && hasInputName(button)),
  ).length;
  return { total: buttons.length, covered };
};
