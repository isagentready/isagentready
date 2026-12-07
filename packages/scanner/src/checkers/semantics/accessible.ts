/**
 * Accessible names and content of `SemanticsChecker`: `accessible_label/3`,
 * `accessible_content/3`, `descendant_accessible_content/2` and
 * `aria_labelledby_text/3`.
 *
 * The port follows the Elixir functions with one deliberate correction. The
 * Elixir functions also follow `aria-labelledby` inside an element that
 * another `aria-labelledby` references, with a set of visited ids against
 * cycles. The accessible name computation (W3C accname 1.2, step 2B) does
 * not follow `aria-labelledby` inside such a traversal, and this module
 * does the same. The results differ only when a referenced element holds an
 * element with `aria-labelledby` whose role permits a name (not `div`,
 * `span` or `p`, for which Elixir does not follow it either). No recorded
 * scan of the golden set has this case.
 *
 * The correction bounds the work. A result depends only on the element, the
 * mode, the hidden-root option and the traversal flag, so the module keeps
 * each result and evaluates each element a fixed number of times. The
 * Elixir functions build all element contexts again for each visited
 * element. The evaluation uses an explicit stack, so a deep page cannot
 * overflow the call stack.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { downcase } from "../../elixir.ts";
import { getAttribute, isElement } from "../../html/query.ts";
import type { HtmlNode } from "../../html/parser.ts";
import { attributeText, type ElementInfo, type PageTree } from "./document.ts";
import { hasVisibleCharacter, isNonblank, normalizeText, splitWords } from "./text.ts";

/** Raw content (not normalized) and whether its normalized form is not empty. */
interface Content {
  readonly text: string;
  readonly filled: boolean;
}

const emptyContent: Content = { text: "", filled: false };

/**
 * The most characters of one accessible text or label. Repeated references
 * (`aria-labelledby="t t t ..."`, or many labelled children of one link) can
 * otherwise multiply a text far above the page size. Below the limit the
 * result is the Elixir result; above it, the text keeps its first characters.
 * Whether a text is empty does not depend on the limit.
 */
const maxAccessibleTextLength = 100_000;

/** Appends to a text up to `maxAccessibleTextLength` characters. */
const appendCapped = (current: string, addition: string): string => {
  const room = maxAccessibleTextLength - current.length;
  if (room <= 0) {
    return current;
  }
  return current + (addition.length <= room ? addition : Str.slice(addition, 0, room));
};

const ariaRoles = new Set([
  "alert",
  "alertdialog",
  "application",
  "article",
  "banner",
  "blockquote",
  "button",
  "caption",
  "cell",
  "checkbox",
  "code",
  "columnheader",
  "combobox",
  "complementary",
  "contentinfo",
  "definition",
  "deletion",
  "dialog",
  "directory",
  "document",
  "emphasis",
  "feed",
  "figure",
  "form",
  "generic",
  "grid",
  "gridcell",
  "group",
  "heading",
  "img",
  "insertion",
  "link",
  "list",
  "listbox",
  "listitem",
  "log",
  "main",
  "marquee",
  "math",
  "menu",
  "menubar",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "meter",
  "navigation",
  "none",
  "note",
  "option",
  "paragraph",
  "presentation",
  "progressbar",
  "radio",
  "radiogroup",
  "region",
  "row",
  "rowgroup",
  "rowheader",
  "scrollbar",
  "search",
  "searchbox",
  "separator",
  "slider",
  "spinbutton",
  "status",
  "strong",
  "subscript",
  "suggestion",
  "superscript",
  "switch",
  "tab",
  "table",
  "tablist",
  "tabpanel",
  "term",
  "textbox",
  "time",
  "timer",
  "toolbar",
  "tooltip",
  "tree",
  "treegrid",
  "treeitem",
]);

const namingProhibitedRoles = new Set([
  "caption",
  "code",
  "definition",
  "deletion",
  "emphasis",
  "generic",
  "insertion",
  "none",
  "paragraph",
  "presentation",
  "strong",
  "subscript",
  "suggestion",
  "superscript",
  "term",
  "time",
]);

const nativeNamingRoles: ReadonlyMap<string, string> = new Map([
  ["caption", "caption"],
  ["code", "code"],
  ["del", "deletion"],
  ["dfn", "definition"],
  ["div", "generic"],
  ["em", "emphasis"],
  ["ins", "insertion"],
  ["p", "paragraph"],
  ["span", "generic"],
  ["strong", "strong"],
  ["sub", "subscript"],
  ["sup", "superscript"],
  ["time", "time"],
]);

/** `resolved_explicit_role/1`: the first word of `role` that is an ARIA role, or `undefined` (`:absent`). */
export const explicitRole = (info: ElementInfo): string | undefined =>
  Option.getOrUndefined(
    Arr.findFirst(splitWords(downcase(attributeText(info.element, "role"))), (word) =>
      ariaRoles.has(word),
    ),
  );

const nativeNamingRole = (info: ElementInfo): string | undefined => {
  if (info.tag === "a") {
    return isNonblank(getAttribute(info.element, "href")) ? "link" : "generic";
  }
  return info.tag === "img" ? "img" : nativeNamingRoles.get(info.tag);
};

/** `computed_accessibility_role/1`. A presentational role does not remove the role of a link. */
export const computedRole = (info: ElementInfo): string | undefined => {
  const native = nativeNamingRole(info);
  const explicit = explicitRole(info);
  if (explicit === undefined) {
    return native;
  }
  return (explicit === "none" || explicit === "presentation") && native === "link"
    ? native
    : explicit;
};

const authorNamePermitted = (info: ElementInfo): boolean => {
  const role = computedRole(info);
  return role === undefined || !namingProhibitedRoles.has(role);
};

/** What one evaluation computes. */
type Mode =
  /** `collect_accessible_content/5` of one element. */
  | "content"
  /** `accessible_label/3`. */
  | "label"
  /** `aria_labelledby_text/3`. */
  | "labelledby";

/** Where the result of a frame goes. */
type Destination = "root" | "word" | "child";

interface Frame {
  readonly info: ElementInfo;
  readonly mode: Mode;
  readonly allowHiddenRoot: boolean;
  /** The frame is inside an `aria-labelledby` traversal, so it does not follow `aria-labelledby`. */
  readonly inTraversal: boolean;
  readonly memoKey: string;
  readonly destination: Destination;
  readonly parts: Array<string>;
  /** The characters of the parts with their separators, up to `maxAccessibleTextLength`. */
  partsLength: number;
  wordIndex: number;
  childIndex: number;
  text: string;
  filled: boolean;
  stage: "start" | "words" | "ariaLabel" | "children";
}

/** The accessible text functions for one page. */
export interface AccessibleText {
  /** `accessible_content(node, document)`: normalized. */
  readonly content: (info: ElementInfo) => string;
  /** `descendant_accessible_content(node, document) != ""`. */
  readonly hasDescendantContent: (info: ElementInfo) => boolean;
  /** `accessible_label(node, document)`. */
  readonly label: (info: ElementInfo) => string;
  /** `aria_labelledby_text(node, document)`. */
  readonly labelledbyText: (info: ElementInfo) => string;
}

export const makeAccessibleText = (page: PageTree): AccessibleText => {
  const memo = new Map<ElementInfo, Map<string, Content>>();
  /** The normalized text of a kept result, for the referenced elements of many labels. */
  const normalizedTexts = new WeakMap<Content, string>();
  const normalizedText = (content: Content): string => {
    const kept = normalizedTexts.get(content);
    if (kept !== undefined) {
      return kept;
    }
    const normalized = normalizeText(content.text);
    normalizedTexts.set(content, normalized);
    return normalized;
  };

  const frameOf = (
    info: ElementInfo,
    mode: Mode,
    allowHiddenRoot: boolean,
    inTraversal: boolean,
    destination: Destination,
  ): Frame => ({
    info,
    mode,
    allowHiddenRoot,
    inTraversal,
    memoKey: `${mode}|${allowHiddenRoot && info.nodeHidden ? 1 : 0}|${inTraversal ? 1 : 0}`,
    destination,
    parts: [],
    partsLength: 0,
    wordIndex: 0,
    childIndex: 0,
    text: "",
    filled: false,
    stage: "start",
  });

  /** Runs one evaluation to its end with an explicit stack. */
  const evaluate = (root: Frame): Content => {
    const stack: Array<Frame> = [root];
    let result: Content = emptyContent;
    const finish = (frame: Frame, content: Content): void => {
      let entries = memo.get(frame.info);
      if (entries === undefined) {
        entries = new Map();
        memo.set(frame.info, entries);
      }
      entries.set(frame.memoKey, content);
      stack.pop();
      const parent = stack.at(-1);
      if (parent === undefined) {
        result = content;
      } else {
        deliver(parent, frame.destination, content);
      }
    };
    const deliver = (parent: Frame, destination: Destination, content: Content): void => {
      if (destination === "word") {
        const normalized = normalizedText(content);
        if (normalized !== "") {
          const room = maxAccessibleTextLength - parent.partsLength;
          if (room > 0) {
            const part = normalized.length <= room ? normalized : Str.slice(normalized, 0, room);
            parent.parts.push(part);
            parent.partsLength += part.length + 1;
          }
        }
      } else {
        parent.text = appendCapped(parent.text, content.text);
        parent.filled = parent.filled || content.filled;
      }
    };
    /** Starts a frame, or delivers its kept result. */
    const enter = (frame: Frame): void => {
      const kept = memo.get(frame.info)?.get(frame.memoKey);
      const parent = stack.at(-1);
      if (kept !== undefined && parent !== undefined) {
        deliver(parent, frame.destination, kept);
      } else {
        stack.push(frame);
      }
    };
    for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
      step(frame, enter, finish);
    }
    return result;
  };

  /** What one stage of a frame does next. */
  type StepResult =
    | { readonly kind: "finish"; readonly content: Content }
    | { readonly kind: "enter"; readonly frame: Frame }
    | { readonly kind: "continue" };
  const proceed: StepResult = { kind: "continue" };
  const done = (content: Content): StepResult => ({ kind: "finish", content });
  const textResult = (text: string): StepResult => done({ text, filled: text !== "" });

  /** A content frame of a non-rendered element, or of a hidden element that is not a referenced root. */
  const isHiddenContent = (frame: Frame): boolean =>
    frame.mode === "content" &&
    (frame.info.nonRendered || (!frame.allowHiddenRoot && frame.info.nodeHidden));

  /** A kept result, the hidden check, and the permission of an author name. */
  const startStage = (frame: Frame): StepResult => {
    const { info } = frame;
    const kept = memo.get(info)?.get(frame.memoKey);
    if (kept !== undefined) {
      return done(kept);
    }
    if (isHiddenContent(frame)) {
      return done(emptyContent);
    }
    if (frame.mode !== "labelledby" && !authorNamePermitted(info)) {
      // An element whose role prohibits a name gives no label, so its content counts.
      if (frame.mode === "label") {
        return done(emptyContent);
      }
      frame.stage = "children";
      return proceed;
    }
    frame.stage = frame.inTraversal ? "ariaLabel" : "words";
    return proceed;
  };

  /** The `aria-labelledby` words, one referenced element at a time. */
  const wordsStage = (frame: Frame): StepResult => {
    const { info } = frame;
    const word = info.labelledbyTokens[frame.wordIndex];
    if (word !== undefined) {
      frame.wordIndex += 1;
      // `put_node_id/2`: an element does not reference itself.
      const target = word === info.id ? undefined : page.byId(word);
      return target === undefined
        ? proceed
        : { kind: "enter", frame: frameOf(target, "content", true, true, "word") };
    }
    const labelledby = Arr.join(frame.parts, " ");
    if (frame.mode === "labelledby" || labelledby !== "") {
      return textResult(labelledby);
    }
    frame.stage = "ariaLabel";
    return proceed;
  };

  const ariaLabelStage = (frame: Frame): StepResult => {
    const ariaLabel = normalizeText(getAttribute(frame.info.element, "aria-label"));
    if (frame.mode === "label" || ariaLabel !== "") {
      return textResult(ariaLabel);
    }
    frame.stage = "children";
    return proceed;
  };

  /** The alternative text of an image, or the children one at a time. */
  const childrenStage = (frame: Frame): StepResult => {
    const { info } = frame;
    if (info.tag === "img") {
      return textResult(normalizeText(getAttribute(info.element, "alt")));
    }
    const child = info.element.children[frame.childIndex];
    if (child === undefined) {
      return done({ text: frame.text, filled: frame.filled });
    }
    frame.childIndex += 1;
    if (typeof child === "string") {
      frame.text = appendCapped(frame.text, child);
      frame.filled = frame.filled || hasVisibleCharacter(child);
      return proceed;
    }
    const childInfo = isElement(child) ? page.infoOf(child) : undefined;
    return childInfo === undefined
      ? proceed
      : { kind: "enter", frame: frameOf(childInfo, "content", false, frame.inTraversal, "child") };
  };

  const stages: Readonly<Record<Frame["stage"], (frame: Frame) => StepResult>> = {
    start: startStage,
    words: wordsStage,
    ariaLabel: ariaLabelStage,
    children: childrenStage,
  };

  const step = (
    frame: Frame,
    enter: (frame: Frame) => void,
    finish: (frame: Frame, content: Content) => void,
  ): void => {
    const result = stages[frame.stage](frame);
    if (result.kind === "finish") {
      finish(frame, result.content);
    } else if (result.kind === "enter") {
      enter(result.frame);
    }
  };

  const run = (info: ElementInfo, mode: Mode): Content =>
    evaluate(frameOf(info, mode, false, false, "root"));
  const childHasContent = (child: HtmlNode): boolean => {
    if (typeof child === "string") {
      return hasVisibleCharacter(child);
    }
    const childInfo = isElement(child) ? page.infoOf(child) : undefined;
    return childInfo !== undefined && run(childInfo, "content").filled;
  };

  return {
    content: (info) => normalizeText(run(info, "content").text),
    hasDescendantContent: (info) => Arr.some(info.element.children, childHasContent),
    label: (info) => run(info, "label").text,
    labelledbyText: (info) => run(info, "labelledby").text,
  };
};
