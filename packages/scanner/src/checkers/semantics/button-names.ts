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
 * A hidden button is not in the accessibility tree, so it does not count. The
 * browser renders a `template` with `shadowrootmode` as a shadow root, so its
 * buttons count. A `slot` in such a button shows the content of the host.
 * The buttons in a part that React streams count too.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { downcase } from "../../elixir.ts";
import { getAttribute } from "../../html/query.ts";
import { explicitRole } from "./accessible.ts";
import { attributeText, type ElementInfo, isAriaHidden } from "./document.ts";
import { explicitLabelTargets, wrappingLabelStates } from "./forms.ts";
import type { SemanticsPage } from "./page.ts";
import type { CoverageInputs } from "./rules.ts";
import { normalizeText } from "./text.ts";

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

const shadowRootModes = new Set(["open", "closed"]);

/** A `template` that the browser renders as the shadow root of its parent. */
const isShadowRoot = (info: ElementInfo): boolean =>
  info.tag === "template" &&
  shadowRootModes.has(downcase(attributeText(info.element, "shadowrootmode")));

/**
 * A part of the page that React streams: `<div hidden id="S:0">`. An inline
 * script moves its content into the page, so a visitor sees its buttons.
 */
const isStreamedPart = (info: ElementInfo): boolean =>
  info.tag === "div" && Str.startsWith("S:")(info.id) && !isAriaHidden(info);

/** The elements that the accessibility tree does not hold, also through an ancestor. */
const hiddenElements = (page: SemanticsPage): ReadonlySet<ElementInfo> => {
  const hidden = new Set<ElementInfo>();
  // A parent comes before its children in document order.
  for (const info of page.tree.elements) {
    if (
      (info.parent !== undefined && hidden.has(info.parent)) ||
      (info.nodeHidden && !isStreamedPart(info)) ||
      (info.nonRendered && !isShadowRoot(info))
    ) {
      hidden.add(info);
    }
  }
  return hidden;
};

/**
 * The elements around the elements that match, up to the shadow root. Each
 * element is added one time, so the time is linear.
 */
const elementsAround = (
  page: SemanticsPage,
  matches: (info: ElementInfo) => boolean,
): ReadonlySet<ElementInfo> => {
  const found = new Set<ElementInfo>();
  for (const info of Arr.filter(page.tree.elements, matches)) {
    let outer = info.parent;
    while (outer !== undefined && !found.has(outer) && !isShadowRoot(outer)) {
      found.add(outer);
      outer = outer.parent;
    }
  }
  return found;
};

interface ButtonContext {
  readonly hidden: ReadonlySet<ElementInfo>;
  /** Whether the content of the element gives a name. */
  readonly hasContent: (info: ElementInfo) => boolean;
}

const buttonContext = (page: SemanticsPage): ButtonContext => {
  const hidden = hiddenElements(page);
  // A browser reads the `aria-label` and the `title` of an element inside the button.
  const namedInside = elementsAround(
    page,
    (info) => !hidden.has(info) && (hasText(info, "aria-label") || hasText(info, "title")),
  );
  const slotInside = elementsAround(page, (info) => info.tag === "slot" && !hidden.has(info));
  /** The elements in a shadow root whose host gives named content to a `slot`. */
  const slotted = new Set<ElementInfo>();
  const hasContent = (info: ElementInfo): boolean =>
    page.text.hasDescendantContent(info) ||
    namedInside.has(info) ||
    (slotInside.has(info) && slotted.has(info));
  // Past the depth limit of the parser, one parent can hold many shadow roots: read it one time.
  const hosts = new Map<ElementInfo, boolean>();
  const isNamedHost = (host: ElementInfo): boolean => {
    const kept = hosts.get(host) ?? hasContent(host);
    hosts.set(host, kept);
    return kept;
  };
  for (const info of page.tree.elements) {
    const { parent } = info;
    if (parent !== undefined && (isShadowRoot(info) ? isNamedHost(parent) : slotted.has(parent))) {
      slotted.add(info);
    }
  }
  return { hidden, hasContent };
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
  const { hidden, hasContent } = buttonContext(page);
  const buttons = Arr.flatMap(page.tree.elements, (info) => {
    const button = hidden.has(info) ? undefined : buttonOf(info);
    return button === undefined ? [] : [button];
  });
  const targets = explicitLabelTargets(page);
  const wrapping = wrappingLabelStates(page);
  const hasLabel = (info: ElementInfo): boolean =>
    (info.tag === "button" || info.tag === "input") &&
    (targets.has(info.id) || wrapping.get(info) === true);
  const covered = Arr.filter(
    buttons,
    (button) =>
      hasText(button.info, "aria-label") ||
      hasText(button.info, "title") ||
      page.text.labelledbyText(button.info) !== "" ||
      hasLabel(button.info) ||
      (button.kind === "input" ? hasInputName(button) : hasContent(button.info)),
  ).length;
  return { total: buttons.length, covered };
};
