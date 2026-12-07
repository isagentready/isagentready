/**
 * Port of `Isagentready.Scanning.Checkers.HtmlAnalyzer`: HTML analysis for
 * the WebMCP quality checks. Pure functions, no HTTP, no state.
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import { downcase, slice, trim } from "./elixir.ts";
import { type HtmlElement, type HtmlNode, parseDocument } from "./html/parser.ts";
import { elementsInOrder, find, getAttribute, text } from "./html/query.ts";
import { asciiNonSpace, asciiSpace } from "./regex.ts";

/** A parsed document. */
export type HtmlDocument = ReadonlyArray<HtmlNode>;

/**
 * `HtmlAnalyzer.parse/1`. The parser accepts every string, so a string always
 * parses. Any other value gives `undefined` (`{:error, :invalid_input}`).
 */
export const parseHtml = (html: unknown): HtmlDocument | undefined =>
  typeof html === "string" ? parseDocument(html) : undefined;

/** `get_attr/2`: the first attribute whose lowercased name equals `name`. */
const getAttr = (element: HtmlElement, name: string): string | undefined =>
  Option.getOrUndefined(Arr.findFirst(element.attributes, ([key]) => downcase(key) === name))?.[1];

const hasAttr = (element: HtmlElement, name: string): boolean =>
  Arr.some(element.attributes, ([key]) => downcase(key) === name);

export interface FormField {
  readonly name: string | undefined;
  readonly type: string;
  readonly has_label: boolean;
  readonly tool_param_description: string | undefined;
}

export interface Form {
  readonly tool_name: string | undefined;
  readonly tool_description: string | undefined;
  readonly tool_auto_submit: boolean;
  readonly fields: ReadonlyArray<FormField>;
  /** The form element. `risky_form?/1` reads its text. */
  readonly node: HtmlElement | undefined;
}

/** `label` as a selector type: the tag, or a tag with a `:label` suffix. */
const isLabelTag = (tag: string): boolean => tag === "label" || Str.endsWith(tag, ":label");

/** The `for` values of the label elements under each root, built one time per root. */
const labelTargets = new WeakMap<object, ReadonlySet<string>>();

const labelTargetsOf = (root: HtmlElement | HtmlDocument): ReadonlySet<string> => {
  const kept = labelTargets.get(root);
  if (kept !== undefined) {
    return kept;
  }
  const targets = new Set(
    Arr.flatMap(find(root, "label"), (label) => {
      const target = getAttribute(label, "for");
      return target === undefined || !isLabelTag(label.tag) ? [] : [target];
    }),
  );
  labelTargets.set(root, targets);
  return targets;
};

const hasAssociatedLabel = (
  id: string | undefined,
  form: HtmlElement,
  doc: HtmlDocument,
): boolean => {
  if (id === undefined) {
    return false;
  }
  if (!Str.includes(id, "'")) {
    // The selector below is then `label` with the attribute test `for` equal to the id.
    return labelTargetsOf(form).has(id) || labelTargetsOf(doc).has(id);
  }
  // Elixir builds the selector by interpolation, so a quote in the id changes the selector.
  const selector = `label[for='${id}']`;
  return find(form, selector).length > 0 || find(doc, selector).length > 0;
};

const skippedInputTypes = new Set(["hidden", "submit", "button", "image", "reset"]);

/** `HtmlAnalyzer.extract_form_fields/2`: the input, select and textarea fields of a form. */
export const extractFormFields = (form: HtmlElement, doc: HtmlDocument): ReadonlyArray<FormField> =>
  Arr.map(
    Arr.filter(find(form, "input, select, textarea"), (node) => {
      const type = getAttr(node, "type");
      return type === undefined || !skippedInputTypes.has(type);
    }),
    (node) => ({
      name: getAttr(node, "name"),
      type: getAttr(node, "type") ?? "text",
      has_label: hasAssociatedLabel(getAttr(node, "id"), form, doc),
      tool_param_description:
        getAttr(node, "tool-param-description") ?? getAttr(node, "toolparamdescription"),
    }),
  );

/** `HtmlAnalyzer.extract_forms/1`: the forms with their WebMCP tool annotations and fields. */
export const extractForms = (doc: HtmlDocument): ReadonlyArray<Form> =>
  Arr.map(find(doc, "form"), (form) => ({
    tool_name: getAttr(form, "tool-name") ?? getAttr(form, "toolname"),
    tool_description: getAttr(form, "tool-description") ?? getAttr(form, "tooldescription"),
    tool_auto_submit: hasAttr(form, "tool-auto-submit") || hasAttr(form, "toolautosubmit"),
    fields: extractFormFields(form, doc),
    node: form,
  }));

/**
 * A number for each element of the document: two elements have the same
 * number when they are equal by value (`==` on Floki tuples): the same tag,
 * attributes and children. One pass in reverse document order computes the
 * numbers, so a child has its number before its parent.
 */
/** A length-prefixed part of a shape, so that two different shapes never give the same text. */
const part = (value: string): string => `${value.length}:${value}`;

const structureNumbers = (doc: HtmlDocument): ReadonlyMap<HtmlElement, number> => {
  const elements = elementsInOrder(doc);
  const numbers = new Map<HtmlElement, number>();
  const shapes = new Map<string, number>();
  for (let index = elements.length - 1; index >= 0; index -= 1) {
    const element = elements[index];
    if (element !== undefined) {
      const childShapes = Arr.map(element.children, (child) => {
        if (typeof child === "string") {
          return `t${part(child)}`;
        }
        return child.kind === "comment" ? `c${part(child.text)}` : `e${numbers.get(child) ?? -1};`;
      });
      const attributes = Arr.map(element.attributes, ([name, value]) => part(name) + part(value));
      const shape = `${part(element.tag)}${element.attributes.length};${Arr.join(attributes, "")}${Arr.join(childShapes, "")}`;
      const number = shapes.get(shape) ?? shapes.size;
      shapes.set(shape, number);
      numbers.set(element, number);
    }
  }
  return numbers;
};

/**
 * `find_parent_form/2` for each node of one document: the first form in
 * document order that holds an element equal to the node. Elixir compares by
 * value, so an identical field in an earlier form matches that form. The
 * lookup is built one time per document.
 */
const parentForms = new WeakMap<HtmlDocument, (node: HtmlElement) => HtmlElement | undefined>();

const parentFormOf = (doc: HtmlDocument): ((node: HtmlElement) => HtmlElement | undefined) => {
  const kept = parentForms.get(doc);
  if (kept !== undefined) {
    return kept;
  }
  const numbers = structureNumbers(doc);
  const firstForm = new Map<number, HtmlElement>();
  for (const form of find(doc, "form")) {
    for (const descendant of elementsInOrder(form.children)) {
      const number = numbers.get(descendant);
      if (number !== undefined && !firstForm.has(number)) {
        firstForm.set(number, form);
      }
    }
  }
  const lookup = (node: HtmlElement): HtmlElement | undefined => {
    const number = numbers.get(node);
    return number === undefined ? undefined : firstForm.get(number);
  };
  parentForms.set(doc, lookup);
  return lookup;
};

/**
 * `find_parent_form/2`: the first form in document order that contains a node
 * equal to `node`. Elixir compares by value, so an identical field in an
 * earlier form matches that form.
 */
const findParentForm = (node: HtmlElement, doc: HtmlDocument): HtmlElement | undefined =>
  parentFormOf(doc)(node);

const nonEmptyAttr = (element: HtmlElement, name: string): boolean => {
  const value = getAttr(element, name);
  if (value === undefined) {
    return false;
  }
  const trimmed = trim(value);
  return trimmed !== "" && trimmed !== name;
};

const hasToolNameInAncestry = (node: HtmlElement, doc: HtmlDocument): boolean => {
  const form = findParentForm(node, doc);
  return (
    form !== undefined && nonEmptyAttr(form, "toolname") && nonEmptyAttr(form, "tooldescription")
  );
};

const searchIndicators = new Set(["search", "q", "query", "s", "keyword"]);

export interface SearchInput {
  readonly name: string | undefined;
  readonly has_tool_name: boolean;
}

/** `HtmlAnalyzer.detect_search_inputs/1`: `type=search`, `name=q`, or an input inside `role=search`. */
export const detectSearchInputs = (doc: HtmlDocument): ReadonlyArray<SearchInput> => {
  const byType = find(doc, "input[type='search']");
  const byRole = find(doc, "[role='search'] input");
  const byName = Arr.filter(find(doc, "input"), (node) =>
    searchIndicators.has(downcase(getAttr(node, "name") ?? "")),
  );
  const seen = new Set<string>();
  return Arr.map(
    Arr.filter([...byType, ...byRole, ...byName], (node) => {
      const key = Arr.join(
        [getAttr(node, "name") ?? "\u0001", getAttr(node, "id") ?? "\u0001"],
        "\u0000",
      );
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    }),
    (node) => ({
      name: getAttr(node, "name"),
      has_tool_name: hasToolNameInAncestry(node, doc),
    }),
  );
};

export type ActionCategory = "commerce" | "create" | "delete" | "update";

// Elixir iterates the `@action_keywords` map in key order. Since OTP 26 a small
// map orders atom keys by atom index, not by name. Measured on OTP 28, both
// with and without the started application: delete, update, create, commerce.
const actionKeywords: ReadonlyArray<readonly [ActionCategory, ReadonlyArray<string>]> = [
  ["delete", ["delete", "remove", "destroy", "cancel"]],
  ["update", ["update", "edit", "modify", "save", "change"]],
  ["create", ["create", "add", "new", "post", "publish", "submit"]],
  ["commerce", ["buy", "purchase", "checkout", "pay", "order", "subscribe"]],
];

const classifyAction = (value: string): ActionCategory | undefined =>
  Option.getOrUndefined(
    Arr.findFirst(actionKeywords, ([, keywords]) =>
      Arr.some(keywords, (keyword) => Str.includes(value, keyword)),
    ),
  )?.[0];

export interface ActionButton {
  readonly text: string;
  readonly category: ActionCategory;
  readonly has_tool_name: boolean;
}

/** `HtmlAnalyzer.detect_action_buttons/1`: create, delete, update and commerce buttons. */
export const detectActionButtons = (doc: HtmlDocument): ReadonlyArray<ActionButton> =>
  Arr.flatMap(find(doc, "button, input[type='submit'], a[role='button']"), (node) => {
    const label = downcase(trim(text(node)));
    const value = getAttr(node, "value") ?? "";
    const ariaLabel = getAttr(node, "aria-label") ?? "";
    const category = classifyAction(downcase(`${label} ${value} ${ariaLabel}`));
    return category === undefined
      ? []
      : [{ text: label, category, has_tool_name: hasToolNameInAncestry(node, doc) }];
  });

const filterIndicators = ["filter", "sort", "order", "category", "type", "status"];

export interface FilterControl {
  readonly name: string | undefined;
  readonly has_tool_name: boolean;
}

/** `HtmlAnalyzer.detect_filter_controls/1`: filter and sort selects and fieldsets. */
export const detectFilterControls = (doc: HtmlDocument): ReadonlyArray<FilterControl> => {
  const selects = Arr.filter(find(doc, "select"), (node) => {
    const combined = downcase(
      `${getAttr(node, "name") ?? ""} ${getAttr(node, "aria-label") ?? ""}`,
    );
    return Arr.some(filterIndicators, (indicator) => Str.includes(combined, indicator));
  });
  const fieldsets = Arr.filter(find(doc, "fieldset"), (node) => {
    const legend = downcase(text(find(node, "legend")));
    return Arr.some(filterIndicators, (indicator) => Str.includes(legend, indicator));
  });
  return Arr.map([...selects, ...fieldsets], (node) => ({
    name: getAttr(node, "name"),
    has_tool_name: hasToolNameInAncestry(node, doc),
  }));
};

/** `HtmlAnalyzer.valid_tool_name?/1`: the WebMCP tool name grammar. PCRE `$` also accepts a final newline. */
export const isValidToolName = (name: string | null | undefined): boolean =>
  typeof name === "string" && /^[A-Za-z0-9_.-]{1,128}\n?$/.test(name);

const sensitivePatterns: ReadonlyArray<readonly [RegExp, string]> = [
  [/eyJ[A-Za-z0-9_-]{10,}/, "JWT token"],
  [/sk_(live|test)_[A-Za-z0-9]{24,}/, "Stripe secret key"],
  [/ghp_[A-Za-z0-9]{36,}/, "GitHub PAT"],
  [new RegExp(`Bearer${asciiSpace}+[A-Za-z0-9._-]{20,}`), "Bearer token"],
  [
    new RegExp(
      `[0-9]{4}[\\t\\n\\v\\f\\r -]?[0-9]{4}[\\t\\n\\v\\f\\r -]?[0-9]{4}[\\t\\n\\v\\f\\r -]?[0-9]{4}`,
    ),
    "Credit card number",
  ],
  [
    new RegExp(`password${asciiSpace}*[:=]${asciiSpace}*${asciiNonSpace}+`, "i"),
    "Plaintext password",
  ],
];

export interface SensitiveMatch {
  readonly pattern: string;
  readonly match: string;
}

/** `HtmlAnalyzer.scan_sensitive_data/1`: the first match of each sensitive pattern. */
export const scanSensitiveData = (value: unknown): ReadonlyArray<SensitiveMatch> => {
  if (typeof value !== "string") {
    return [];
  }
  return Arr.flatMap(sensitivePatterns, ([pattern, label]) => {
    const match = pattern.exec(value);
    return match === null ? [] : [{ pattern: label, match: `${slice(match[0], 0, 20)}...` }];
  });
};

const riskyActionWords = ["payment", "delete", "account", "credit", "card", "checkout", "purchase"];

/** The part of a form that `risky_form?/1` reads. */
export interface RiskyFormInput {
  readonly fields:
    | ReadonlyArray<{ readonly type?: string | undefined; readonly name?: string | undefined }>
    | undefined;
  readonly node: HtmlElement | undefined;
}

/** `HtmlAnalyzer.risky_form?/1`: payment, delete, password or card inputs or actions. */
export const isRiskyForm = (form: RiskyFormInput): boolean => {
  const fields = form.fields ?? [];
  const formText = form.node === undefined ? "" : downcase(text(form.node));
  const riskyInputs = Arr.some(fields, (field) => {
    const name = downcase(field.name ?? "");
    return (
      (field.type ?? "") === "password" ||
      Str.includes(name, "password") ||
      Str.includes(name, "card")
    );
  });
  return riskyInputs || Arr.some(riskyActionWords, (word) => Str.includes(formText, word));
};
