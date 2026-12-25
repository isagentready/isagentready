/** The form checks on the parsed page: 3.9 (form label coverage) and 3.10 (form field autocomplete). */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { downcase, trim } from "../../elixir.ts";
import { type Checkpoint, reasonCode } from "../../checkpoint.ts";
import { getAttribute } from "../../html/query.ts";
import { attributeText, type ElementInfo } from "./document.ts";
import type { SemanticsPage } from "./page.ts";
import { type Award, type CoverageInputs, coverageAward, rules } from "./rules.ts";
import { isNonblank, splitWords } from "./text.ts";

const formControlTags = new Set(["input", "select", "textarea"]);
const unlabelableTypes = new Set(["hidden", "submit", "button", "reset", "image"]);

interface FormInput {
  readonly info: ElementInfo;
  readonly wrappingLabel: boolean;
}

/**
 * `collect_form_inputs/4`: the visible labelable controls in document order,
 * each with the state of its nearest `label` ancestor. A `label` is a valid
 * wrapping label when it is visible, has no `for` attribute, holds exactly one
 * labelable element and has accessible content.
 */
/** `labelable_form_control?/1` for a visible control: the type is not a button or hidden. */
const isLabelableControl = (info: ElementInfo): boolean =>
  !info.hidden &&
  formControlTags.has(info.tag) &&
  !unlabelableTypes.has(downcase(attributeText(info.element, "type")));

/** `valid_wrapping_label?/2`. */
const isWrappingLabel = (page: SemanticsPage, info: ElementInfo): boolean =>
  getAttribute(info.element, "for") === undefined &&
  info.labelableCount === 1 &&
  page.text.hasDescendantContent(info);

/**
 * The elements whose nearest `label` ancestor, or the element itself, is a
 * valid wrapping label that is not hidden.
 */
export const elementsInWrappingLabel = (
  page: SemanticsPage,
  isHidden: (info: ElementInfo) => boolean = (info) => info.hidden,
): ReadonlySet<ElementInfo> => {
  const wrapped = new Set<ElementInfo>();
  for (const info of page.tree.elements) {
    if (
      info.tag === "label"
        ? !isHidden(info) && isWrappingLabel(page, info)
        : info.parent !== undefined && wrapped.has(info.parent)
    ) {
      wrapped.add(info);
    }
  }
  return wrapped;
};

const formInputs = (page: SemanticsPage): ReadonlyArray<FormInput> => {
  const wrapped = elementsInWrappingLabel(page);
  return Arr.map(Arr.filter(page.tree.elements, isLabelableControl), (info) => ({
    info,
    wrappingLabel: wrapped.has(info),
  }));
};

/** The `for` values of the visible labels with accessible content (`explicit_label?/2`). */
const explicitLabelTargets = (page: SemanticsPage): ReadonlySet<string> =>
  new Set(
    Arr.flatMap(page.tree.elements, (info) => {
      const target =
        info.tag === "label" && !info.hidden ? getAttribute(info.element, "for") : undefined;
      return target !== undefined && page.text.hasDescendantContent(info) ? [target] : [];
    }),
  );

const formLabelWhy =
  "AI agents interact with forms via the accessibility tree, which maps labels to inputs. Without proper label associations, AI agents cannot determine what data a form field expects, making form interaction unreliable or impossible.";
const formLabelReferences = [
  {
    title: "WCAG Labels or Instructions",
    url: "https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html",
  },
  {
    title: "MDN label element",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTML/Element/label",
  },
];

/** The visible labelable controls, and those with a label association. */
export const measureFormLabels = (page: SemanticsPage): CoverageInputs => {
  const inputs = formInputs(page);
  const targets = explicitLabelTargets(page);
  const covered = Arr.filter(inputs, ({ info, wrappingLabel }) => {
    const id = getAttribute(info.element, "id");
    return (
      isNonblank(getAttribute(info.element, "aria-label")) ||
      isNonblank(page.text.labelledbyText(info)) ||
      (id !== undefined && id !== "" && targets.has(id)) ||
      wrappingLabel
    );
  }).length;
  return { total: inputs.length, covered };
};

export const decideFormLabels = (inputs: CoverageInputs): Award =>
  coverageAward(inputs, rules.formLabels);

/** 3.9 Form label coverage. */
export const checkFormLabels = (page: SemanticsPage): Checkpoint => {
  const inputs = measureFormLabels(page);
  const { status, score } = decideFormLabels(inputs);
  const { total, covered: labeled } = inputs;
  if (status === "skip") {
    return {
      id: "3.9",
      name: "Form label coverage",
      status,
      score,
      max_score: 0,
      details: "No form inputs found - checkpoint skipped.",
      recommendation: null,
      why: formLabelWhy,
      code_example: null,
      references: formLabelReferences,
    };
  }
  const missing = total - labeled;
  const passed = status === "pass";
  return {
    id: "3.9",
    name: "Form label coverage",
    status,
    score,
    max_score: rules.formLabels.maxScore,
    reason_code: reasonCode(status, "form_labels_missing"),
    observed: { inputs: total, labeled, missing },
    ...(missing === 0
      ? {
          details: "All %{total} form inputs have associated labels.",
          details_bindings: { total: String(total) },
        }
      : {
          details: "%{labeled}/%{total} form inputs have associated labels (%{missing} missing).",
          details_bindings: {
            labeled: String(labeled),
            total: String(total),
            missing: String(missing),
          },
        }),
    recommendation: passed
      ? null
      : 'Associate labels with all form inputs using <label for="id">, wrapping <label> elements, or aria-label/aria-labelledby attributes. AI agents rely on label associations to understand form field purposes. See https://www.w3.org/WAI/WCAG22/Understanding/labels-or-instructions.html for WCAG guidelines.',
    why: formLabelWhy,
    code_example: passed
      ? null
      : `<!-- Explicit label association -->
<label for="email">Email address</label>
<input type="email" id="email" name="email">

<!-- Wrapping label -->
<label>
  Search
  <input type="search" name="q">
</label>

<!-- ARIA label for icon-only inputs -->
<input type="search" aria-label="Search the site">`,
    references: formLabelReferences,
  };
};

const purposeTokens = new Set([
  "name",
  "honorific-prefix",
  "given-name",
  "additional-name",
  "family-name",
  "honorific-suffix",
  "nickname",
  "username",
  "new-password",
  "current-password",
  "one-time-code",
  "organization",
  "organization-title",
  "street-address",
  "address-line1",
  "address-line2",
  "address-line3",
  "address-level1",
  "address-level2",
  "address-level3",
  "address-level4",
  "country",
  "country-name",
  "postal-code",
  "cc-name",
  "cc-given-name",
  "cc-additional-name",
  "cc-family-name",
  "cc-number",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
  "cc-csc",
  "cc-type",
  "transaction-currency",
  "transaction-amount",
  "language",
  "bday",
  "bday-day",
  "bday-month",
  "bday-year",
  "sex",
  "url",
  "photo",
  "tel",
  "tel-country-code",
  "tel-national",
  "tel-area-code",
  "tel-local",
  "tel-local-prefix",
  "tel-local-suffix",
  "tel-extension",
  "email",
  "impp",
]);
const fieldTokens = new Set([
  "firstname",
  "givenname",
  "lastname",
  "familyname",
  "middlename",
  "additionalname",
  "fullname",
  "nickname",
  "username",
  "password",
  "account",
  "email",
  "mail",
  "phone",
  "telephone",
  "tel",
  "mobile",
  "address",
  "street",
  "city",
  "town",
  "state",
  "province",
  "region",
  "zip",
  "postal",
  "postcode",
  "country",
  "card",
  "cc",
  "cvc",
  "cvv",
  "payment",
  "birthday",
  "birth",
  "bday",
]);
const personalNameFirstWords = new Set([
  "first",
  "given",
  "last",
  "family",
  "middle",
  "additional",
  "full",
]);
const excludedTokens = new Set([
  "search",
  "query",
  "q",
  "coupon",
  "promo",
  "promotion",
  "voucher",
  "discount",
  "feedback",
  "comment",
  "comments",
  "message",
  "review",
  "reviews",
]);
const groupTokens = new Set(["shipping", "billing"]);
const recipientTokens = new Set(["home", "work", "mobile", "fax", "pager"]);
const digitalContactTokens = new Set([
  "tel",
  "tel-country-code",
  "tel-national",
  "tel-area-code",
  "tel-local",
  "tel-local-prefix",
  "tel-local-suffix",
  "tel-extension",
  "email",
  "impp",
]);
const nonFieldTypes = new Set([
  "hidden",
  "submit",
  "button",
  "reset",
  "image",
  "checkbox",
  "radio",
  "file",
  "range",
  "color",
]);
const nativePurposeTypes = new Set(["email", "tel", "password", "url"]);

/** The tokens without an optional `section-*` token and an optional group token. */
const purposeShape = (value: string): ReadonlyArray<string> => {
  const tokens = splitWords(downcase(trim(value)));
  const [first] = tokens;
  const sectionless =
    first !== undefined && Str.startsWith("section-")(first) && first !== "section-"
      ? Arr.drop(tokens, 1)
      : tokens;
  return sectionless[0] !== undefined && groupTokens.has(sectionless[0])
    ? Arr.drop(sectionless, 1)
    : sectionless;
};

/** `[recipient, purpose]`: a recipient token and a digital contact purpose. */
const isContactPurpose = (recipient: string, purpose: string): boolean =>
  recipientTokens.has(recipient) && digitalContactTokens.has(purpose);

/** `valid_autocomplete_purpose?/1`: an optional section, an optional group, then a purpose. */
export const isValidAutocompletePurpose = (value: string | undefined): boolean => {
  const tokens = value === undefined ? [] : purposeShape(value);
  const [one = "", two = "", three = ""] = tokens;
  // The clauses of the Elixir `case`, in order: `[purpose, "webauthn"]` comes before `[recipient, purpose]`.
  switch (tokens.length) {
    case 1:
      return purposeTokens.has(one);
    case 2:
      return two === "webauthn" ? purposeTokens.has(one) : isContactPurpose(one, two);
    case 3:
      return three === "webauthn" && isContactPurpose(one, two);
    default:
      return false;
  }
};

const camelBoundary = /([a-z0-9])([A-Z])/g;
const nonWordRun = /[^a-z0-9]+/;

/** `field_descriptor_groups/1`: the words of `name` and `id`. */
const descriptorGroups = (info: ElementInfo): ReadonlyArray<ReadonlyArray<string>> =>
  Arr.flatMap(["name", "id"], (attribute) => {
    const value = getAttribute(info.element, attribute);
    return value === undefined
      ? []
      : [
          Arr.filter(
            Str.split(downcase(Str.replace(value, camelBoundary, "$1 $2")), nonWordRun),
            (word) => word !== "",
          ),
        ];
  });

const isFieldDescriptor = (groups: ReadonlyArray<ReadonlyArray<string>>): boolean =>
  Arr.some(
    groups,
    (words) =>
      Arr.some(words, (word) => fieldTokens.has(word)) ||
      Arr.some(
        words,
        (word, index) => personalNameFirstWords.has(word) && words[index + 1] === "name",
      ),
  );

/** `autocomplete_applicable?/1`. */
const isAutocompleteApplicable = (info: ElementInfo): boolean => {
  const autocomplete = downcase(trim(attributeText(info.element, "autocomplete")));
  const type = downcase(trim(attributeText(info.element, "type")));
  const groups = descriptorGroups(info);
  if (autocomplete === "off" || nonFieldTypes.has(type) || type === "search") {
    return false;
  }
  if (isValidAutocompletePurpose(autocomplete) || nativePurposeTypes.has(type)) {
    return true;
  }
  if (Arr.some(groups, (words) => Arr.some(words, (word) => excludedTokens.has(word)))) {
    return false;
  }
  return isFieldDescriptor(groups);
};

const autocompleteWhy =
  "The autocomplete attribute tells AI agents and browsers what type of data a field expects (email, name, address). This semantic hint helps AI agents fill forms accurately without guessing field purposes from visual context.";
const autocompleteReferences = [
  {
    title: "WHATWG Autofill",
    url: "https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#autofill",
  },
  {
    title: "WCAG Identify Input Purpose",
    url: "https://www.w3.org/WAI/WCAG22/Understanding/identify-input-purpose.html",
  },
];

const hasPurpose = (info: ElementInfo): boolean =>
  isValidAutocompletePurpose(getAttribute(info.element, "autocomplete"));

/** The applicable `input` elements of the page (as `Floki.find/2`), and those with a valid purpose. */
export const measureAutocomplete = (page: SemanticsPage): CoverageInputs => {
  const inputs = Arr.filter(
    page.tree.elements,
    (info) =>
      info.tag === "input" &&
      isAutocompleteApplicable(info) &&
      // A hidden field without a purpose can be a trap for bots, so it does not count as missing.
      !(page.reading === "document" && info.hidden && !hasPurpose(info)),
  );
  return {
    total: inputs.length,
    covered: Arr.filter(inputs, hasPurpose).length,
  };
};

export const decideAutocomplete = (inputs: CoverageInputs): Award =>
  coverageAward(inputs, rules.autocomplete);

/** 3.10 Form field autocomplete. */
export const checkFormAutocomplete = (page: SemanticsPage): Checkpoint => {
  const inputs = measureAutocomplete(page);
  const { status, score } = decideAutocomplete(inputs);
  const { total, covered: withAutocomplete } = inputs;
  if (status === "skip") {
    return {
      id: "3.10",
      name: "Form field autocomplete",
      status,
      score,
      max_score: 0,
      details: "No applicable form inputs found - checkpoint skipped.",
      recommendation: null,
      why: autocompleteWhy,
      code_example: null,
      references: autocompleteReferences,
    };
  }
  const missing = total - withAutocomplete;
  const passed = status === "pass";
  return {
    id: "3.10",
    name: "Form field autocomplete",
    status,
    score,
    max_score: rules.autocomplete.maxScore,
    reason_code: reasonCode(status, "form_autocomplete_missing"),
    observed: { inputs: total, with_autocomplete: withAutocomplete, missing },
    ...(missing === 0
      ? {
          details: "All %{total} applicable form inputs have autocomplete attributes.",
          details_bindings: { total: String(total) },
        }
      : {
          details:
            "%{with_autocomplete}/%{total} applicable form inputs have autocomplete attributes (%{missing} missing).",
          details_bindings: {
            with_autocomplete: String(withAutocomplete),
            total: String(total),
            missing: String(missing),
          },
        }),
    recommendation: passed
      ? null
      : 'Add autocomplete attributes to form inputs so AI agents and browsers understand the expected data type. Use standard values like "email", "name", "tel", "street-address". See https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#autofill for the full list.',
    why: autocompleteWhy,
    code_example: passed
      ? null
      : `<input type="email" name="email" autocomplete="email">
<input type="text" name="name" autocomplete="name">
<input type="tel" name="phone" autocomplete="tel">
<input type="text" name="address" autocomplete="street-address">`,
    references: autocompleteReferences,
  };
};
