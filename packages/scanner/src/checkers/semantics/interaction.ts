/**
 * The interaction checks on the raw page: 3.11 (keyboard navigability), 3.13
 * (button accessible names), 3.14 (aria-hidden misuse) and 3.15 (dynamic
 * widget state).
 *
 * Each pattern below that runs on page text is linear: it starts with a
 * literal, its whitespace runs follow one literal each, and a value run
 * (`[^"']+`, `\d+`, `[^>]*`) ends at the first quote, non-digit or `>`
 * without more backtracking than its own length. The patterns with an open
 * region before an inner part are in `markup.ts`.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { CheckerRules } from "../../checker-rules.ts";
import { downcase, trim } from "../../elixir.ts";
import { type Checkpoint, reasonCode } from "../../checkpoint.ts";
import { getAttribute } from "../../html/query.ts";
import { asciiSpace } from "../../regex.ts";
import { replaceTags, elementBlocks } from "../../text-scan.ts";
import {
  ariaExpandedTags,
  ariaHiddenContents,
  countAnchorTags,
  countMatches,
  type ElementMatch,
  inputButtonTags,
  openTagContains,
  openTags,
  roleButtonElements,
} from "./markup.ts";
import { measureDocumentButtonNames } from "./button-names.ts";
import { attributeText, type ElementInfo, isAriaHidden } from "./document.ts";
import { withoutInertSubtrees } from "./inert.ts";
import type { SemanticsPage } from "./page.ts";
import { type Award, type CoverageInputs, coverageAward, rules, skipped } from "./rules.ts";

const ws = asciiSpace;
const pattern = (source: string, flags = "gi"): RegExp => new RegExp(source, flags);

const interactiveRoles = "button|link|tab|menuitem|switch|slider|combobox|listbox";
const interactiveRole = pattern(`\\brole${ws}*=${ws}*["'](?:${interactiveRoles})["']`, "i");
const onclick = pattern(`\\bonclick${ws}*=`, "i");
const keyHandler = pattern(`\\b(?:onclick|onkeydown|onkeyup)${ws}*=`, "i");
const tabindexAttribute = pattern(`\\btabindex${ws}*=`, "i");
const tabindexValue = pattern(`\\btabindex${ws}*=${ws}*["'](\\d+)["']`);

/** `parse_interactive_elements/1`: the number of matches of the five tag patterns. */
const interactiveCount = (html: string): number =>
  countMatches(pattern(`<button[\\t\\n\\v\\f\\r >][^>]*`), html) +
  countAnchorTags(html, pattern(`href${ws}*=`)) +
  countMatches(pattern(`<input${ws}[^>]*`), html) +
  countMatches(pattern(`<select[\\t\\n\\v\\f\\r >][^>]*`), html) +
  countMatches(pattern(`<textarea[\\t\\n\\v\\f\\r >][^>]*`), html);

/** `count_positive_tabindex/1`: `tabindex` values above zero. */
const positiveTabindexCount = (html: string): number => {
  let count = 0;
  tabindexValue.lastIndex = 0;
  for (let match = tabindexValue.exec(html); match !== null; match = tabindexValue.exec(html)) {
    if (/[1-9]/.test(match[1] ?? "")) {
      count += 1;
    }
  }
  return count;
};

const keyboardWhy =
  "AI agents navigate pages using keyboard-style interactions via the accessibility tree. Positive tabindex values break natural focus order, and missing focusable elements on interactive widgets prevent AI agents from discovering and operating controls.";
const keyboardReferences = [
  {
    title: "MDN tabindex",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTML/Global_attributes/tabindex",
  },
  { title: "W3C Focus Order", url: "https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html" },
];

export interface KeyboardInputs {
  /** The matches of the interactive tag patterns in the raw page. */
  readonly interactiveElements: number;
  readonly positiveTabindex: number;
  /** `div` tags with `onclick`, without `tabindex` and without an interactive role. */
  readonly clickableDivs: number;
  /** `div` and `span` tags with a click or key handler and without an interactive role. */
  readonly missingRoles: number;
}

export const measureKeyboard = (page: SemanticsPage): KeyboardInputs => {
  const { html } = page;
  const tagText = (tag: { readonly index: number; readonly end: number }): string =>
    Str.slice(html, tag.index, tag.end);
  return {
    interactiveElements: interactiveCount(html),
    positiveTabindex: positiveTabindexCount(html),
    clickableDivs: Arr.filter(openTags(page.markup, "div"), (tag) => {
      const text = tagText(tag);
      return onclick.test(text) && !tabindexAttribute.test(text) && !interactiveRole.test(text);
    }).length,
    missingRoles: Arr.filter(openTags(page.markup, "div|span"), (tag) => {
      const text = tagText(tag);
      return keyHandler.test(text) && !interactiveRole.test(text);
    }).length,
  };
};

const issueCount = (inputs: KeyboardInputs): number =>
  inputs.positiveTabindex + inputs.clickableDivs + inputs.missingRoles;

export const decideKeyboard = (inputs: KeyboardInputs): Award => {
  const { outcomes, maxPartialIssues } = rules.keyboard;
  if (inputs.interactiveElements === 0) {
    return skipped;
  }
  const issues = issueCount(inputs);
  if (issues === 0) {
    return outcomes.noIssues;
  }
  return issues <= maxPartialIssues ? outcomes.fewIssues : outcomes.manyIssues;
};

/** 3.11 Keyboard navigability. */
export const checkKeyboardNavigability = (page: SemanticsPage): Checkpoint => {
  const inputs = measureKeyboard(page);
  const { status, score } = decideKeyboard(inputs);
  const { positiveTabindex, clickableDivs, missingRoles } = inputs;
  const total = inputs.interactiveElements;
  const issues = issueCount(inputs);
  if (status === "skip") {
    return {
      id: "3.11",
      name: "Keyboard navigability",
      status,
      score,
      max_score: 0,
      details: "No interactive elements found - checkpoint skipped.",
      recommendation: null,
      why: keyboardWhy,
      code_example: null,
      references: keyboardReferences,
    };
  }
  const issueList = Arr.join(
    Arr.flatMap(
      [
        [positiveTabindex, "positive tabindex value(s)"],
        [clickableDivs, "clickable div(s) without tabindex"],
        [missingRoles, "interactive element(s) missing ARIA role"],
      ] as const,
      ([count, label]) => (count === 0 ? [] : [`${count} ${label}`]),
    ),
    ", ",
  );
  const passed = status === "pass";
  return {
    id: "3.11",
    name: "Keyboard navigability",
    status,
    score,
    max_score: rules.keyboard.maxScore,
    reason_code: reasonCode(status, "keyboard_navigation_issues"),
    observed: {
      interactive_elements: total,
      positive_tabindex: positiveTabindex,
      clickable_non_focusable: clickableDivs,
      missing_roles: missingRoles,
    },
    ...(issues === 0
      ? {
          details: "%{total} interactive elements with proper keyboard accessibility.",
          details_bindings: { total: String(total) },
        }
      : {
          details: "%{issue_count} keyboard accessibility issues found: %{issues}.",
          details_bindings: { issue_count: String(issues), issues: issueList },
        }),
    recommendation: passed
      ? null
      : 'Avoid positive tabindex values (use tabindex="0" or "-1" instead), use native interactive elements (<button>, <a>) instead of divs with onclick handlers, and add proper ARIA roles to custom interactive widgets. See https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html for WCAG focus order guidelines.',
    why: keyboardWhy,
    code_example: passed
      ? null
      : `<!-- Bad: positive tabindex breaks natural order -->
<div tabindex="5" onclick="doSomething()">Click me</div>

<!-- Good: native elements with natural focus -->
<button onclick="doSomething()">Click me</button>

<!-- Good: custom widget with role and tabindex="0" -->
<div role="button" tabindex="0" onclick="doSomething()">Click me</div>`,
    references: keyboardReferences,
  };
};

const valueName = pattern(`\\bvalue${ws}*=${ws}*["'][^"']+["']`, "i");
const ariaLabelName = pattern(`\\baria-label${ws}*=${ws}*["'][^"']+["']`, "i");
const ariaLabelledbyName = pattern(`\\baria-labelledby${ws}*=${ws}*["'][^"']+["']`, "i");
const titleName = pattern(`\\btitle${ws}*=${ws}*["'][^"']+["']`, "i");

type Button =
  | { readonly kind: "input"; readonly tag: string }
  | { readonly kind: "element"; readonly match: ElementMatch };

/** `parse_buttons/1`: `button` elements, input buttons, then `role="button"` elements. */
const parseButtons = (page: SemanticsPage): ReadonlyArray<Button> => {
  const { html } = page;
  const buttons: ReadonlyArray<Button> = Arr.map(elementBlocks(html, "button"), (block) => ({
    kind: "element",
    match: {
      full: Str.slice(html, block.start, block.end),
      content: Str.slice(html, block.contentStart, block.contentEnd),
    },
  }));
  return [
    ...buttons,
    ...Arr.map(inputButtonTags(page.markup), (tag): Button => ({ kind: "input", tag })),
    ...Arr.map(roleButtonElements(page.markup), (match): Button => ({ kind: "element", match })),
  ];
};

/**
 * `button_has_accessible_name?/1`. For an element, the attribute patterns
 * read the whole match with its content, as in Elixir.
 */
const hasButtonName = (button: Button): boolean => {
  switch (button.kind) {
    case "input":
      return (
        valueName.test(button.tag) ||
        ariaLabelName.test(button.tag) ||
        ariaLabelledbyName.test(button.tag)
      );
    case "element": {
      const { full, content } = button.match;
      return (
        trim(replaceTags(content, "")) !== "" ||
        ariaLabelName.test(full) ||
        ariaLabelledbyName.test(full) ||
        titleName.test(full)
      );
    }
    default: {
      const exhaustive: never = button;
      return exhaustive;
    }
  }
};

const buttonWhy =
  "AI agents invoke buttons by their accessible name in the accessibility tree. Without a discernible name, an AI agent cannot identify what a button does, making form submission and page interaction impossible.";
const buttonReferences = [
  {
    title: "WCAG Name, Role, Value",
    url: "https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html",
  },
  {
    title: "MDN button element",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTML/Element/button",
  },
];

export const measureButtonNames = (page: SemanticsPage): CoverageInputs => {
  switch (page.reading) {
    case "patterns": {
      const buttons = parseButtons(page);
      return { total: buttons.length, covered: Arr.filter(buttons, hasButtonName).length };
    }
    case "document":
      return measureDocumentButtonNames(page);
    default: {
      const exhaustive: never = page.reading;
      return exhaustive;
    }
  }
};

export const decideButtonNames = (inputs: CoverageInputs): Award =>
  coverageAward(inputs, rules.buttonNames);

/** 3.13 Button accessible names. */
export const checkButtonNames = (page: SemanticsPage): Checkpoint => {
  const inputs = measureButtonNames(page);
  const { status, score } = decideButtonNames(inputs);
  const { total, covered: named } = inputs;
  if (status === "skip") {
    return {
      id: "3.13",
      name: "Button accessible names",
      status,
      score,
      max_score: 0,
      details: "No buttons found - checkpoint skipped.",
      recommendation: null,
      why: buttonWhy,
      code_example: null,
      references: buttonReferences,
    };
  }
  const missing = total - named;
  const passed = status === "pass";
  return {
    id: "3.13",
    name: "Button accessible names",
    status,
    score,
    max_score: rules.buttonNames.maxScore,
    reason_code: reasonCode(status, "button_names_missing"),
    observed: { buttons: total, named, missing },
    ...(missing === 0
      ? {
          details: "All %{total} buttons have accessible names.",
          details_bindings: { total: String(total) },
        }
      : {
          details: "%{named}/%{total} buttons have accessible names (%{missing} missing).",
          details_bindings: {
            named: String(named),
            total: String(total),
            missing: String(missing),
          },
        }),
    recommendation: passed
      ? null
      : "Ensure all buttons have accessible names via text content, aria-label, aria-labelledby, or value attribute. AI agents cannot invoke unnamed buttons. See https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html for WCAG guidelines.",
    why: buttonWhy,
    code_example: passed
      ? null
      : `<!-- Good: text content as name -->
<button>Submit form</button>

<!-- Good: aria-label for icon buttons -->
<button aria-label="Close dialog">
  <svg>...</svg>
</button>

<!-- Bad: empty button with no name -->
<button><img src="icon.svg"></button>`,
    references: buttonReferences,
  };
};

const ariaHiddenUsed = pattern(`aria-hidden${ws}*=${ws}*["']true["']`, "i");
const bodyOpen = /<body/gi;
const ariaHiddenOnBody = pattern(`\\baria-hidden${ws}*=${ws}*["']true["']`);

/** `count_focusable_elements/1` on the content of one `aria-hidden` match. */
const focusableCount = (fragment: string): number =>
  countAnchorTags(fragment, /href/gi) +
  countMatches(pattern(`<button[\\t\\n\\v\\f\\r >]`), fragment) +
  countMatches(pattern(`<input${ws}`), fragment) +
  countMatches(pattern(`<select[\\t\\n\\v\\f\\r >]`), fragment) +
  countMatches(pattern(`<textarea[\\t\\n\\v\\f\\r >]`), fragment) +
  countMatches(pattern(`\\btabindex${ws}*=${ws}*["']\\d+["']`), fragment);

const disableableTags = new Set(["button", "input", "select", "textarea"]);

const hasAttribute = (info: ElementInfo, name: string): boolean =>
  getAttribute(info.element, name) !== undefined;

const editableValues = new Set(["", "true", "plaintext-only"]);

/** An element that takes focus without a `tabindex`: a control, a link or an editable element. */
const isNativeTabStop = (info: ElementInfo): boolean =>
  disableableTags.has(info.tag) ||
  ((info.tag === "a" || info.tag === "area") && hasAttribute(info, "href")) ||
  editableValues.has(downcase(getAttribute(info.element, "contenteditable") ?? "false"));

/** Whether the keyboard reaches an enabled element, from its type and `tabindex`. */
const isTabStop = (info: ElementInfo): boolean => {
  if (info.tag === "input" && downcase(attributeText(info.element, "type")) === "hidden") {
    return false;
  }
  const tabindex = Number.parseInt(attributeText(info.element, "tabindex"), 10);
  if (!Number.isNaN(tabindex)) {
    return tabindex >= 0;
  }
  return isNativeTabStop(info);
};

/** The state of an element for 3.14, from its ancestors and itself. */
interface HiddenState {
  /** An ancestor has `aria-hidden="true"`. */
  readonly below: boolean;
  /** The element or an ancestor has `aria-hidden="true"`. */
  readonly ariaHidden: boolean;
  /** The element or an ancestor is `inert`: no key reaches it. */
  readonly inert: boolean;
  /** An ancestor is a disabled `fieldset`, which disables its controls. */
  readonly inDisabledFieldset: boolean;
  /** The value of `inDisabledFieldset` for the children. */
  readonly disablesChildren: boolean;
}

const rootState: HiddenState = {
  below: false,
  ariaHidden: false,
  inert: false,
  inDisabledFieldset: false,
  disablesChildren: false,
};

const hiddenState = (
  info: ElementInfo,
  states: ReadonlyMap<ElementInfo, HiddenState>,
): HiddenState => {
  const { parent } = info;
  const outer = parent === undefined ? rootState : (states.get(parent) ?? rootState);
  // The controls in the legend at the start of a disabled fieldset stay enabled.
  const inLegend = info.tag === "legend" && parent?.children[0] === info;
  const inDisabledFieldset = inLegend ? outer.inDisabledFieldset : outer.disablesChildren;
  return {
    below: outer.ariaHidden,
    ariaHidden: outer.ariaHidden || isAriaHidden(info),
    inert: outer.inert || hasAttribute(info, "inert"),
    inDisabledFieldset,
    disablesChildren:
      inDisabledFieldset || (info.tag === "fieldset" && hasAttribute(info, "disabled")),
  };
};

/** Whether the element or a fieldset around it disables the control. */
const isDisabled = (info: ElementInfo, state: HiddenState): boolean =>
  disableableTags.has(info.tag) && (state.inDisabledFieldset || hasAttribute(info, "disabled"));

/**
 * The tab stops inside `aria-hidden="true"` elements (3.14 under the
 * `document` rule). It confirms what the source pattern found, and adds no
 * new page. The pattern stops at the first end tag, so it misses larger
 * containers. Those are mostly closed menus and dialogs that a style sheet
 * hides, and the scanner reads no style sheet.
 */
const hiddenFocusableCount = (page: SemanticsPage): number => {
  const states = new Map<ElementInfo, HiddenState>();
  // A parent comes before its children in document order, so its state is ready.
  for (const info of page.tree.elements) {
    states.set(info, hiddenState(info, states));
  }
  return Arr.filter(page.tree.elements, (info) => {
    const state = states.get(info) ?? rootState;
    return (
      state.below && !state.inert && !info.notShown && !isDisabled(info, state) && isTabStop(info)
    );
  }).length;
};

const ariaHiddenWhy =
  'aria-hidden="true" removes elements from the accessibility tree. When applied to the <body> or to focusable elements, it corrupts the tree that AI agents navigate, causing them to miss content or encounter invisible controls.';
const ariaHiddenReferences = [
  {
    title: "MDN aria-hidden",
    url: "https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Attributes/aria-hidden",
  },
  {
    title: "WCAG Name, Role, Value",
    url: "https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html",
  },
];

export interface AriaHiddenInputs {
  /** `aria-hidden="true"` occurs in the raw page. */
  readonly used: boolean;
  readonly bodyHidden: boolean;
  /** Focusable tags in the content of the `aria-hidden="true"` matches. */
  readonly focusableHidden: number;
}

export const measureAriaHidden = (page: SemanticsPage): AriaHiddenInputs => {
  if (!ariaHiddenUsed.test(page.html)) {
    return { used: false, bodyHidden: false, focusableHidden: 0 };
  }
  const found = Arr.reduce(
    ariaHiddenContents(withoutInertSubtrees(page.markup)),
    0,
    (sum, content) => sum + focusableCount(content),
  );
  return {
    used: true,
    bodyHidden: openTagContains(page.markup, bodyOpen, ariaHiddenOnBody),
    focusableHidden: page.reading === "document" && found > 0 ? hiddenFocusableCount(page) : found,
  };
};

export type AriaHiddenOutcome = keyof typeof rules.ariaHidden.outcomes;

export const decideAriaHidden = (inputs: AriaHiddenInputs): AriaHiddenOutcome => {
  if (!inputs.used) {
    return "unused";
  }
  if (inputs.bodyHidden) {
    return "onBody";
  }
  return inputs.focusableHidden > 0 ? "focusableHidden" : "correct";
};

const ariaHiddenDetails = (
  outcome: Exclude<AriaHiddenOutcome, "unused">,
  focusableHidden: number,
): Pick<Checkpoint, "details" | "details_bindings"> => {
  switch (outcome) {
    case "onBody":
      return {
        details:
          'aria-hidden="true" found on <body> element. This hides the entire page from AI agents and assistive technology.',
        details_bindings: null,
      };
    case "focusableHidden":
      return {
        details:
          '%{count} focusable element(s) found inside aria-hidden="true" containers. These elements are invisible in the accessibility tree but can still receive focus.',
        details_bindings: { count: String(focusableHidden) },
      };
    case "correct":
      return {
        details:
          'aria-hidden="true" used correctly - no focusable elements hidden and not on <body>.',
        details_bindings: null,
      };
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

/** 3.14 aria-hidden misuse. */
export const checkAriaHiddenMisuse = (page: SemanticsPage): Checkpoint => {
  const inputs = measureAriaHidden(page);
  const { bodyHidden, focusableHidden } = inputs;
  const decision = decideAriaHidden(inputs);
  const { status, score } = rules.ariaHidden.outcomes[decision];
  if (decision === "unused") {
    return {
      id: "3.14",
      name: "aria-hidden misuse",
      status,
      score,
      max_score: rules.ariaHidden.maxScore,
      details: 'No aria-hidden="true" usage found - no risk of accessibility tree corruption.',
      recommendation: null,
      why: ariaHiddenWhy,
      code_example: null,
      references: ariaHiddenReferences,
    };
  }
  const outcome = { status, score, ...ariaHiddenDetails(decision, focusableHidden) };
  const passed = outcome.status === "pass";
  return {
    id: "3.14",
    name: "aria-hidden misuse",
    ...outcome,
    max_score: rules.ariaHidden.maxScore,
    reason_code: reasonCode(
      outcome.status,
      bodyHidden ? "aria_hidden_on_body" : "aria_hidden_focusable_content",
    ),
    observed: { body_hidden: bodyHidden, focusable_hidden: focusableHidden },
    recommendation: passed
      ? null
      : bodyHidden
        ? 'Remove aria-hidden="true" from the <body> element immediately. This makes your entire page invisible to AI agents and assistive technology. See https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Attributes/aria-hidden for documentation.'
        : 'Ensure no focusable elements (links, buttons, inputs) are inside aria-hidden="true" containers. AI agents encounter these as invisible-yet-focusable controls, causing navigation confusion. Remove the focusable elements, remove the aria-hidden attribute, or add the inert attribute to the container. See https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Attributes/aria-hidden for documentation.',
    why: ariaHiddenWhy,
    code_example: passed
      ? null
      : `<!-- Bad: focusable element inside aria-hidden -->
<div aria-hidden="true">
  <button>Hidden but focusable</button>
</div>

<!-- Good: only decorative content inside aria-hidden -->
<div aria-hidden="true">
  <span class="icon">★</span>
</div>

<!-- Good: use inert instead for temporarily hidden sections -->
<div inert>
  <button>Properly hidden and non-focusable</button>
</div>`,
    references: ariaHiddenReferences,
  };
};

const widgetRoles =
  "tab|tabpanel|menu|menuitem|switch|checkbox|combobox|listbox|option|dialog|alertdialog|tree|treeitem";
const widgetRole = (flags: string): RegExp =>
  pattern(`\\brole${ws}*=${ws}*["'](?:${widgetRoles})["']`, flags);
const stateAttributes =
  "aria-expanded|aria-selected|aria-checked|aria-current|aria-pressed|aria-controls|aria-activedescendant|aria-modal";

/** A native dialog with its own role as attribute: the pattern counts it as a custom widget. */
const isDialogWithRole = (info: ElementInfo): boolean =>
  info.tag === "dialog" && dialogRoles.has(downcase(trim(attributeText(info.element, "role"))));
const dialogRoles = new Set(["dialog", "alertdialog"]);

/**
 * An `output` element has the role `status` without an attribute. The patterns
 * already count an `output` with a `role` or `aria-live` attribute.
 */
const isOutputRegion = (info: ElementInfo): boolean =>
  info.tag === "output" &&
  !info.hidden &&
  !hasAttribute(info, "role") &&
  !hasAttribute(info, "aria-live");

/** `count_dynamic_widgets/1`: widget roles, native disclosure elements and disclosure triggers. */
const widgetCount = (page: SemanticsPage): number => {
  const inTag = widgetRole("i");
  // A browser exposes the state of `details`, `summary` and `dialog` itself.
  const native =
    page.reading === "document"
      ? -Arr.filter(page.tree.elements, isDialogWithRole).length
      : countMatches(/<(?:details|dialog|summary)\b/gi, page.html);
  return (
    Math.max(countMatches(widgetRole("gi"), page.html) + native, 0) +
    Arr.filter(ariaExpandedTags(page.markup), (tag) => !inTag.test(tag)).length
  );
};

const dynamicStateWhy =
  "Agents operate interactive widgets through the accessibility tree. Expandable panels, tabs, menus, switches, dialogs, and async status areas need explicit state so agents can tell what is open, selected, checked, current, or updating.";
const dynamicStateReferences = [
  { title: "WAI-ARIA Authoring Practices", url: "https://www.w3.org/WAI/ARIA/apg/" },
  {
    title: "MDN ARIA states and properties",
    url: "https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Attributes",
  },
  {
    title: "WCAG Name, Role, Value",
    url: "https://www.w3.org/WAI/WCAG22/Understanding/name-role-value.html",
  },
];

export interface WidgetStateInputs {
  readonly widgets: number;
  readonly stateAttributes: number;
  readonly liveRegions: number;
}

export const measureWidgetState = (page: SemanticsPage): WidgetStateInputs => {
  const { html } = page;
  return {
    widgets: widgetCount(page),
    stateAttributes: countMatches(
      pattern(`\\b(?:${stateAttributes})${ws}*=${ws}*["'][^"']+["']`),
      html,
    ),
    liveRegions:
      countMatches(pattern(`\\baria-live${ws}*=${ws}*["'](?:polite|assertive)["']`), html) +
      countMatches(pattern(`\\brole${ws}*=${ws}*["'](?:status|alert|log|progressbar)["']`), html) +
      (page.reading === "document" ? Arr.filter(page.tree.elements, isOutputRegion).length : 0),
  };
};

export const decideWidgetState = (inputs: WidgetStateInputs): Award => {
  const rule = rules.widgetState;
  if (inputs.widgets === 0 && inputs.liveRegions === 0) {
    return skipped;
  }
  // Without widgets, no widget state can be missing.
  const widgetPoints =
    inputs.widgets === 0 || inputs.stateAttributes >= inputs.widgets
      ? rule.widgetPoints.complete
      : inputs.stateAttributes > 0
        ? rule.widgetPoints.partial
        : rule.widgetPoints.missing;
  const score = Math.min(
    widgetPoints + (inputs.liveRegions > 0 ? rule.liveRegionPoints : 0),
    rule.maxScore,
  );
  return {
    status: score >= rule.minPassScore ? "pass" : score > 0 ? "partial" : "fail",
    score,
  };
};

interface WidgetTexts {
  readonly details: string;
  readonly recommendation: string;
}

const elixirWidgetAdvice =
  'Expose dynamic widget state with aria-expanded, aria-selected, aria-checked, aria-current, aria-pressed, aria-controls, and aria-live or role="status" for async updates.';

const elixirWidgetTexts: WidgetTexts = {
  details:
    "Detected %{widgets} dynamic widget(s), %{states} ARIA state attribute(s), and %{live_regions} live region(s).",
  recommendation: elixirWidgetAdvice,
};

const customWidgetAdvice =
  "Give each custom widget, such as a tab, a menu or a switch, the state attribute that fits it: aria-expanded, aria-selected, aria-checked, aria-current or aria-pressed. Native details, summary and dialog elements expose their own state.";
const liveRegionAdvice =
  'Add an element with role="status" or aria-live="polite" to the server HTML. Put messages in it that appear without a page load, such as search results, cart updates and form results.';

/** The texts of 3.15 under `evidenceTexts: "plain"`: each text names what is missing. */
const plainWidgetTexts = (inputs: WidgetStateInputs): WidgetTexts => {
  const statesMissing = inputs.stateAttributes < inputs.widgets;
  if (inputs.liveRegions > 0) {
    return statesMissing
      ? {
          details:
            "The scanner found fewer ARIA state attributes (%{states}) than dynamic widgets (%{widgets}) in the server HTML.",
          recommendation: customWidgetAdvice,
        }
      : elixirWidgetTexts;
  }
  return statesMissing
    ? {
        details:
          "The scanner found fewer ARIA state attributes (%{states}) than dynamic widgets (%{widgets}) in the server HTML, and no live region (aria-live, or a role such as status or alert).",
        recommendation: `${customWidgetAdvice} ${liveRegionAdvice}`,
      }
    : {
        details:
          "The scanner found enough ARIA state attributes (%{states}) for the dynamic widgets (%{widgets}) in the server HTML, but no live region (aria-live, or a role such as status or alert). A live region tells agents and assistive technology that content changed.",
        recommendation: liveRegionAdvice,
      };
};

/** 3.15 Dynamic widget state (conditional). */
export const checkDynamicWidgetState = (
  page: SemanticsPage,
  evidenceTexts: CheckerRules["evidenceTexts"],
): Checkpoint => {
  const inputs = measureWidgetState(page);
  const { widgets, stateAttributes: states, liveRegions } = inputs;
  const { status, score } = decideWidgetState(inputs);
  if (status === "skip") {
    return {
      id: "3.15",
      name: "Dynamic widget state",
      status,
      score,
      max_score: 0,
      details: "No dynamic widgets or live update regions detected in server HTML.",
      recommendation: null,
      why: null,
      code_example: null,
      references: null,
    };
  }
  const texts = evidenceTexts === "plain" ? plainWidgetTexts(inputs) : elixirWidgetTexts;
  return {
    id: "3.15",
    name: "Dynamic widget state",
    status,
    score,
    max_score: rules.widgetState.maxScore,
    reason_code: reasonCode(status, "widget_state_missing"),
    observed: { widgets, state_attributes: states, live_regions: liveRegions },
    details: texts.details,
    details_bindings: {
      widgets: String(widgets),
      states: String(states),
      live_regions: String(liveRegions),
    },
    recommendation: status === "pass" ? null : texts.recommendation,
    why: dynamicStateWhy,
    code_example:
      '<button aria-expanded="false" aria-controls="filters">Filters</button>\n<section id="filters" hidden>...</section>\n<div role="status" aria-live="polite"></div>',
    references: dynamicStateReferences,
  };
};
