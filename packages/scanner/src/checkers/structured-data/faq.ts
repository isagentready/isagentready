/**
 * Checkpoint 2.7: FAQPage schema. Port of `check_faq_page_schema/2` and the
 * visible FAQ detection of `StructuredDataChecker`.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { Checkpoint, CheckpointReference } from "../../checkpoint.ts";
import type { CheckerRules } from "../../checker-rules.ts";
import { downcase, trim } from "../../elixir.ts";
import type { HtmlElement, HtmlNode } from "../../html/parser.ts";
import { parseFragment } from "../../html/parser.ts";
import { attribute, isElement } from "../../html/query.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { asciiSpace, unicodeSpace } from "../../regex.ts";
import { getTypes, type JsonObject, prop } from "./json-ld.ts";
import { faqSchema } from "./definitions.ts";
import { foundSubstrings } from "./substrings.ts";
import {
  buildTextTree,
  postOrder,
  type DropElement,
  endsWithQuestionMark,
  isFaqHeadingText,
  type TextSummary,
  type TextTree,
} from "./text-tree.ts";

const hiddenTags: ReadonlySet<string> = new Set(["template", "script", "style"]);
const questionTags: ReadonlySet<string> = new Set([
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "summary",
  "button",
  "dt",
]);
const headingTags: ReadonlySet<string> = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
/** The tags of `Floki.find(doc, "section, article, aside, main, body")`. */
const regionTags: ReadonlySet<string> = new Set(["section", "article", "aside", "main", "body"]);

/**
 * `drop_hidden_faq_node/2` for one element. `inertHidden` says whether an
 * `inert` attribute hides the element: always outside a FAQ region (`:none`),
 * and inside a region (`:panels`) only when the element holds a question.
 */
const hiddenElement = (element: HtmlElement, inertHidden: boolean): boolean =>
  hiddenTags.has(element.tag) ||
  Arr.some(element.attributes, ([name, value]) => {
    switch (name) {
      case "hidden":
        return downcase(value) !== "until-found";
      case "aria-hidden":
        return downcase(value) === "true";
      case "inert":
        return inertHidden;
      default:
        return false;
    }
  });

/**
 * `drop_hidden_faq_node/2` with `:panels`. `candidates` records, for each
 * element, whether it or an element below it is a question candidate
 * (`question_candidate?/1`). An inert collapsed answer panel stays, an inert
 * question does not (`inert_answer_panel?/2`).
 */
const hiddenFaqNode =
  (candidates: Map<HtmlElement, boolean>): DropElement =>
  (element, summary) => {
    const candidate = questionTags.has(element.tag) && endsWithQuestionMark(summary);
    const candidateBelow = Arr.some(
      element.children,
      (child) => isElement(child) && candidates.get(child) === true,
    );
    candidates.set(element, candidate || candidateBelow);
    return hiddenElement(element, candidate || candidateBelow);
  };

const visibleTree = (document: ReadonlyArray<HtmlNode>): TextTree =>
  buildTextTree(document, hiddenFaqNode(new Map()));

interface RegionFacts {
  /** An element below this one has a question tag (`Floki.find(children, selector) != []`). */
  readonly questionTagInside: boolean;
  /** `count_visible_faq_questions/1`. */
  readonly questions: number;
  /** The questions per tag. */
  readonly questionsByTag: ReadonlyMap<string, number>;
  /** A heading in this subtree has an FAQ heading text. */
  readonly faqHeading: boolean;
}

const addCounts = (total: Map<string, number>, counts: ReadonlyMap<string, number>): void => {
  for (const [tag, count] of counts) {
    total.set(tag, (total.get(tag) ?? 0) + count);
  }
};

/** The facts of the subtrees below an element, joined. */
const factsBelow = (
  element: HtmlElement,
  facts: ReadonlyMap<HtmlElement, RegionFacts>,
): RegionFacts => {
  let questionTagInside = false;
  let questions = 0;
  const questionsByTag = new Map<string, number>();
  let faqHeading = false;
  for (const child of element.children) {
    const childFacts = isElement(child) ? facts.get(child) : undefined;
    if (isElement(child) && childFacts !== undefined) {
      questionTagInside ||= questionTags.has(child.tag) || childFacts.questionTagInside;
      questions += childFacts.questions;
      addCounts(questionsByTag, childFacts.questionsByTag);
      faqHeading ||= childFacts.faqHeading;
    }
  }
  return { questionTagInside, questions, questionsByTag, faqHeading };
};

/** A question of `count_visible_faq_questions/1`: no question tag below it, not an FAQ title. */
const isVisibleQuestion = (
  element: HtmlElement,
  summary: TextSummary,
  below: RegionFacts,
): boolean =>
  questionTags.has(element.tag) &&
  endsWithQuestionMark(summary) &&
  !isFaqHeadingText(summary) &&
  !below.questionTagInside;

/** A heading that only links to another page, for example a teaser of the FAQ page. */
const isPageLink = (heading: HtmlElement): boolean => {
  const [only, ...rest] = Arr.filter(
    heading.children,
    (child) => typeof child !== "string" || trim(child) !== "",
  );
  if (only === undefined || rest.length > 0 || !isElement(only) || only.tag !== "a") {
    return false;
  }
  const href = trim(attribute(only, "href")[0] ?? "");
  return href !== "" && !Str.startsWith(href, "#") && !Str.startsWith(href, "javascript:");
};

const isFaqHeading = (
  element: HtmlElement,
  summary: TextSummary,
  rule: CheckerRules["faqMatch"],
): boolean =>
  headingTags.has(element.tag) &&
  isFaqHeadingText(summary) &&
  !(rule === "items" && isPageLink(element));

/** The question counts with one more question of a tag. */
const withQuestion = (below: RegionFacts, tag: string): RegionFacts => ({
  ...below,
  questions: below.questions + 1,
  questionsByTag: new Map([
    ...below.questionsByTag,
    [tag, (below.questionsByTag.get(tag) ?? 0) + 1],
  ]),
});

/** The facts of one element, from the facts of its children. */
const factsOf = (
  element: HtmlElement,
  tree: TextTree,
  facts: ReadonlyMap<HtmlElement, RegionFacts>,
  rule: CheckerRules["faqMatch"],
): RegionFacts => {
  const below = factsBelow(element, facts);
  const summary = tree.summaryOf(element);
  const counted = isVisibleQuestion(element, summary, below)
    ? withQuestion(below, element.tag)
    : below;
  return { ...counted, faqHeading: below.faqHeading || isFaqHeading(element, summary, rule) };
};

/** The facts of each element, computed bottom-up. */
const regionFacts = (
  tree: TextTree,
  rule: CheckerRules["faqMatch"],
): ReadonlyMap<HtmlElement, RegionFacts> => {
  const facts = new Map<HtmlElement, RegionFacts>();
  for (const element of postOrder(tree.nodes)) {
    facts.set(element, factsOf(element, tree, facts, rule));
  }
  return facts;
};

// `~r/(^|[-_\s])faq($|[-_\s])/i` without the `u` flag. The pattern looks at
// most five characters ahead of each position, so a scan is linear.
const faqMarkerPattern = new RegExp(`(^|[-_]|${asciiSpace})faq($|[-_]|${asciiSpace})`, "i");

const isFaqMarker = (element: HtmlElement): boolean =>
  faqMarkerPattern.test(
    Arr.join([...attribute(element, "id"), ...attribute(element, "class")], " "),
  ) || attribute(element, "data-faq").length > 0;

export interface VisibleFaq {
  readonly present: boolean;
  readonly questionCount: number;
  /** The questions with the most frequent question tag of the region. */
  readonly itemCount: number;
  readonly text: string;
}

const whitespace = new RegExp(`${unicodeSpace}+`, "gu");

/**
 * `faq_match_text/1`: the normalized text without spaces. The text is
 * valid UTF-16, so `String.replace_invalid/2` changes nothing.
 */
const faqMatchText = (value: string): string => downcase(Str.replace(value, whitespace, ""));

const invisible = /[\u{AD}\u{200B}-\u{200F}\u{2060}\u{FEFF}]/gu;
const singleQuotes = /[\u2018-\u201B\u2032\u0060\u00B4]/g;
const doubleQuotes = /[\u201C-\u201F\u2033\u00AB\u00BB]/g;

/** The match text with one form for each kind of quote and without invisible characters. */
const foldedMatchText = (value: string): string =>
  Str.replace(
    Str.replace(Str.replace(faqMatchText(value), invisible, ""), singleQuotes, "'"),
    doubleQuotes,
    '"',
  );

const matchTextOf = (rule: CheckerRules["faqMatch"]): ((value: string) => string) =>
  rule === "items" ? foldedMatchText : faqMatchText;

/**
 * `Floki.text/1` of the document after `drop_hidden_faq_node/2` with
 * `:none`. The drop rule does not read the children, so one walk that skips
 * each hidden element gives the same text, without the summaries.
 */
const strictText = (document: ReadonlyArray<HtmlNode>): string => {
  const parts: Array<string> = [];
  const stack: Array<HtmlNode> = [];
  const pushAll = (nodes: ReadonlyArray<HtmlNode>): void => {
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index];
      if (node !== undefined) {
        stack.push(node);
      }
    }
  };
  pushAll(document);
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node === "string") {
      parts.push(node);
    } else if (node !== undefined && node.kind === "element" && !hiddenElement(node, true)) {
      if (node.tag === "br") {
        parts.push("\n");
      } else {
        pushAll(node.children);
      }
    }
  }
  return Arr.join(parts, "");
};

/** `visible_faq/1`. */
export const visibleFaq = (
  document: ReadonlyArray<HtmlNode>,
  rule: CheckerRules["faqMatch"] = "exact",
): VisibleFaq => {
  const matchText = matchTextOf(rule);
  const visible = visibleTree(document);
  const facts = regionFacts(visible, rule);
  const regions = Arr.filter(visible.elements, (element) => {
    const elementFacts = facts.get(element);
    return (
      regionTags.has(element.tag) &&
      elementFacts !== undefined &&
      (elementFacts.faqHeading || isFaqMarker(element)) &&
      elementFacts.questions > 0
    );
  });
  // `Enum.min_by/2` keeps the first of equal values.
  let region: HtmlElement | undefined;
  for (const candidate of regions) {
    if (
      region === undefined ||
      visible.summaryOf(candidate).bytes < visible.summaryOf(region).bytes
    ) {
      region = candidate;
    }
  }
  if (region === undefined) {
    return {
      present: false,
      questionCount: 0,
      itemCount: 0,
      text: matchText(strictText(document)),
    };
  }
  return {
    present: true,
    questionCount: facts.get(region)?.questions ?? 0,
    itemCount: Math.max(0, ...(facts.get(region)?.questionsByTag.values() ?? [])),
    text: matchText(visible.summaryOf(region).text),
  };
};

// `~r/<\/?[a-z][a-z0-9-]*(\s[^<>]*)?\/?>/i`. From each `<`, the pattern reads
// at most to the next `<` or `>`, so a replace over the text is linear.
const htmlTag = new RegExp(`</?[a-z][a-z0-9-]*(${asciiSpace}[^<>]*)?/?>`, "gi");

/**
 * `schema_text_content/1`: the text of FAQ schema text that holds HTML.
 * Only complete tags are removed, so a plain `<` cannot cut off the rest.
 */
const schemaTextContent = (value: string): string =>
  buildTextTree(parseFragment(Str.replaceAll(Str.replace(value, htmlTag, ""), "<", "&lt;"))).text;

/** The two match texts of `visible_faq_text?/2`: the schema text and its text content. */
const matchTexts = (schemaText: string, rule: CheckerRules["faqMatch"]): ReadonlyArray<string> =>
  Arr.map([schemaText, schemaTextContent(schemaText)], matchTextOf(rule));

interface FaqPair {
  readonly question: string;
  readonly answer: string;
}

/** `valid_faq_pairs/1`. */
const validFaqPairs = (questions: ReadonlyArray<JsonValue>): ReadonlyArray<FaqPair> =>
  Arr.flatMap(questions, (question) => {
    if (!isJsonObject(question) || !Arr.contains(getTypes(question), "Question")) {
      return [];
    }
    const name = prop(question, "name");
    const answer = prop(question, "acceptedAnswer");
    if (typeof name !== "string" || name === "" || !isJsonObject(answer)) {
      return [];
    }
    const answerText = prop(answer, "text");
    return Arr.contains(getTypes(answer), "Answer") &&
      typeof answerText === "string" &&
      answerText !== ""
      ? [{ question: name, answer: answerText }]
      : [];
  });

const differentQuestions = (pairs: ReadonlyArray<FaqPair>): number =>
  new Set(Arr.map(pairs, (pair) => foldedMatchText(pair.question))).size;

/**
 * `faq_pairs_match_visible?/2`. `visible_faq_text?/2` holds for a schema
 * text when one of its non-empty match texts occurs in the visible text.
 * All match texts are searched in one pass (see `substrings.ts`).
 */
const pairsMatchVisible = (
  pairs: ReadonlyArray<FaqPair>,
  visible: VisibleFaq,
  rule: CheckerRules["faqMatch"],
): boolean => {
  const complete =
    pairs.length === visible.questionCount ||
    (rule === "items" && differentQuestions(pairs) >= visible.itemCount);
  if (visible.present && !complete) {
    return false;
  }
  const texts = Arr.map(pairs, (pair) => ({
    question: matchTexts(pair.question, rule),
    answer: matchTexts(pair.answer, rule),
  }));
  const found = foundSubstrings(
    visible.text,
    Arr.flatMap(texts, (pair) => [...pair.question, ...pair.answer]),
  );
  const visibleText = (candidates: ReadonlyArray<string>): boolean =>
    Arr.some(candidates, (candidate) => candidate !== "" && found.has(candidate));
  return Arr.every(texts, (pair) => visibleText(pair.question) && visibleText(pair.answer));
};

const why =
  "FAQPage schema exposes visible questions and answers as discrete, machine-readable Q&A pairs, so agents can read direct answers without inferring them from prose. Search presentation depends on each platform's eligibility rules and is not guaranteed.";

const references: ReadonlyArray<CheckpointReference> = [
  { title: "Schema.org FAQPage", url: "https://schema.org/FAQPage" },
  {
    title: "Google structured data guidelines",
    url: "https://developers.google.com/search/docs/appearance/structured-data/sd-policies",
  },
];

const codeExample = `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {
      "@type": "Question",
      "name": "What is AI agent readiness?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "AI agent readiness measures how well a website can be discovered, understood, and interacted with by AI systems."
      }
    },
    {
      "@type": "Question",
      "name": "How do I improve my AI readiness score?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Add structured data, ensure clean semantic HTML, allow AI crawlers in robots.txt, and implement agent protocols."
      }
    }
  ]
}
</script>`;

const base = { id: faqSchema.id, name: faqSchema.name, why, references };

/** `mainEntity` as a list: an absent key is `[]`, any other value that is not a list is one item. */
const mainEntities = (faq: JsonObject): ReadonlyArray<JsonValue> => {
  const mainEntity = prop(faq, "mainEntity");
  if (mainEntity === undefined) {
    return [];
  }
  return isJsonArray(mainEntity) ? mainEntity : [mainEntity];
};

/** Checkpoint 2.7 (`check_faq_page_schema/2`). */
export const faqCheckpoint = (
  entities: ReadonlyArray<JsonObject>,
  document: ReadonlyArray<HtmlNode>,
  rule: CheckerRules["faqMatch"] = "exact",
): Checkpoint => {
  const faq = Arr.findFirst(entities, (entity) => Arr.contains(getTypes(entity), "FAQPage"));
  const visible = visibleFaq(document, rule);
  if (faq._tag === "None") {
    return visible.present
      ? {
          ...base,
          status: "fail",
          score: 0,
          max_score: faqSchema.points.max,
          reason_code: "faq_schema_missing",
          observed: { visible_faq: true },
          details:
            "No FAQPage schema found. Without it, agents have to infer question/answer pairs from your prose instead of reading them directly.",
          recommendation:
            "Add FAQPage structured data for the questions and answers already visible on this page, so agents can extract the same direct answers reliably.",
          code_example: codeExample,
        }
      : {
          ...base,
          status: "skip",
          score: 0,
          max_score: 0,
          details: "FAQPage schema is not applicable because no visible FAQ content was found.",
          recommendation: null,
          code_example: null,
        };
  }
  const questions = mainEntities(faq.value);
  const pairs = validFaqPairs(questions);
  if (pairs.length === 0) {
    return {
      ...base,
      status: "partial",
      score: faqSchema.points.noValidPairs,
      max_score: faqSchema.points.max,
      reason_code: "faq_schema_no_valid_pairs",
      observed: { questions: questions.length },
      details: "FAQPage schema found but missing valid Question/Answer pairs in mainEntity.",
      recommendation:
        'Add Question items with acceptedAnswer to your FAQPage\'s mainEntity array. Each Question needs a "name" (the question text) and an "acceptedAnswer" with "text" (the answer).',
      code_example: codeExample,
    };
  }
  if (!pairsMatchVisible(pairs, visible, rule)) {
    return {
      ...base,
      status: "fail",
      score: 0,
      max_score: faqSchema.points.max,
      reason_code: "faq_schema_mismatch",
      observed: { valid_pairs: pairs.length },
      details: "FAQPage schema does not match the questions and answers visible on the page.",
      recommendation:
        "Keep FAQPage Question and Answer text synchronized with the complete visible FAQ content, or remove the schema when the page has no FAQ.",
      code_example: codeExample,
    };
  }
  return {
    ...base,
    status: "pass",
    score: faqSchema.points.max,
    max_score: faqSchema.points.max,
    details: "FAQPage schema found with %{valid_questions} valid Question/Answer pair(s).",
    details_bindings: { valid_questions: String(pairs.length) },
    recommendation: null,
    code_example: null,
  };
};
