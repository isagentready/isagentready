/**
 * Checkpoint 2.7: FAQPage schema. Port of `check_faq_page_schema/2` and the
 * visible FAQ detection of `StructuredDataChecker`.
 */
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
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
import { sameDocumentUrl } from "./page-surface.ts";
import {
  type FaqPlacement,
  faqPlacement,
  invisible,
  type PairTexts,
  passageOf,
} from "./faq-position.ts";
import { foundSubstrings } from "./substrings.ts";
import { type TextOrder, textNodes } from "./text-nodes.ts";
import {
  buildTextTree,
  postOrder,
  preOrder,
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
  /** A heading in this subtree has an FAQ heading text. */
  readonly faqHeading: boolean;
}

/** The facts of the subtrees below an element, joined. */
const factsBelow = (
  element: HtmlElement,
  facts: ReadonlyMap<HtmlElement, RegionFacts>,
): RegionFacts => {
  let questionTagInside = false;
  let questions = 0;
  let faqHeading = false;
  for (const child of element.children) {
    const childFacts = isElement(child) ? facts.get(child) : undefined;
    if (isElement(child) && childFacts !== undefined) {
      questionTagInside ||= questionTags.has(child.tag) || childFacts.questionTagInside;
      questions += childFacts.questions;
      faqHeading ||= childFacts.faqHeading;
    }
  }
  return { questionTagInside, questions, faqHeading };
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

/** How checkpoint 2.7 reads the page. `pageUrl` tells a link to this page from a link to another page. */
interface FaqReading {
  readonly rule: CheckerRules["faqMatch"];
  readonly answers: CheckerRules["faqAnswers"];
  readonly pageUrl: string;
}

const exactReading: FaqReading = { rule: "exact", answers: "anywhere", pageUrl: "" };

/** The element that holds all content of `element`. */
const onlyChild = (element: HtmlElement): HtmlElement | undefined => {
  const [only, ...rest] = Arr.filter(element.children, (child) =>
    typeof child === "string" ? trim(child) !== "" : isElement(child),
  );
  return only !== undefined && rest.length === 0 && isElement(only) ? only : undefined;
};

// The heading, some wrappers and the link. The limit keeps nested headings linear.
const maxLinkDepth = 8;

/** The link that holds all content of a heading. */
const headingLink = (heading: HtmlElement): HtmlElement | undefined => {
  let current = onlyChild(heading);
  for (let depth = 1; depth < maxLinkDepth && current !== undefined; depth += 1) {
    if (current.tag === "a") {
      return current;
    }
    current = onlyChild(current);
  }
  return current?.tag === "a" ? current : undefined;
};

/** A heading that only links to another page, for example a teaser of the FAQ page. */
const isPageLink = (heading: HtmlElement, pageUrl: string): boolean => {
  const link = headingLink(heading);
  const href = link === undefined ? "" : trim(attribute(link, "href")[0] ?? "");
  return (
    href !== "" &&
    !Str.startsWith(href, "#") &&
    !Str.startsWith(href, "javascript:") &&
    !sameDocumentUrl(href, pageUrl)
  );
};

const isFaqHeading = (element: HtmlElement, summary: TextSummary, reading: FaqReading): boolean =>
  headingTags.has(element.tag) &&
  isFaqHeadingText(summary) &&
  !(reading.rule === "items" && isPageLink(element, reading.pageUrl));

/** The facts of one element, from the facts of its children. */
const factsOf = (
  element: HtmlElement,
  tree: TextTree,
  facts: ReadonlyMap<HtmlElement, RegionFacts>,
  reading: FaqReading,
): RegionFacts => {
  const below = factsBelow(element, facts);
  const summary = tree.summaryOf(element);
  return {
    questionTagInside: below.questionTagInside,
    questions: below.questions + (isVisibleQuestion(element, summary, below) ? 1 : 0),
    faqHeading: below.faqHeading || isFaqHeading(element, summary, reading),
  };
};

/** The facts of each element, computed bottom-up. */
const regionFacts = (
  tree: TextTree,
  reading: FaqReading,
): ReadonlyMap<HtmlElement, RegionFacts> => {
  const facts = new Map<HtmlElement, RegionFacts>();
  for (const element of postOrder(tree.nodes)) {
    facts.set(element, factsOf(element, tree, facts, reading));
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

interface VisibleQuestion {
  readonly tag: string;
  /** The match text of the question. */
  readonly text: string;
}

export interface VisibleFaq {
  readonly present: boolean;
  readonly questionCount: number;
  /** The questions of the region. The rule `exact` does not read them. */
  readonly questions: ReadonlyArray<VisibleQuestion>;
  readonly text: string;
  /** The text nodes of `text`. */
  readonly nodes: (order: TextOrder) => ReadonlyArray<string>;
}

const whitespace = new RegExp(`${unicodeSpace}+`, "gu");

/**
 * `faq_match_text/1`: the normalized text without spaces. The text is
 * valid UTF-16, so `String.replace_invalid/2` changes nothing.
 */
const faqMatchText = (value: string): string => downcase(Str.replace(value, whitespace, ""));

const singleQuotes = /[\u2018-\u201B\u2032\u2039\u203A\u0060\u00B4]/g;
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

/** The questions of a region, in document order. A question holds no other question. */
const questionsOf = (
  region: HtmlElement,
  tree: TextTree,
  facts: ReadonlyMap<HtmlElement, RegionFacts>,
): ReadonlyArray<VisibleQuestion> =>
  Arr.flatMap(preOrder([region]), (element) => {
    const elementFacts = facts.get(element);
    const summary = tree.summaryOf(element);
    return elementFacts !== undefined && isVisibleQuestion(element, summary, elementFacts)
      ? [{ tag: element.tag, text: foldedMatchText(summary.text) }]
      : [];
  });

/** `visible_faq/1`. */
export const visibleFaq = (
  document: ReadonlyArray<HtmlNode>,
  reading: FaqReading = exactReading,
): VisibleFaq => {
  const matchText = matchTextOf(reading.rule);
  const visible = visibleTree(document);
  const facts = regionFacts(visible, reading);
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
    // The drop rule `:none` of `drop_hidden_faq_node/2` does not read the children, so one walk
    // gives the text of `Floki.text/1` without the summaries.
    const nodes = (order: TextOrder): ReadonlyArray<string> =>
      textNodes(document, (element) => hiddenElement(element, true), order);
    return {
      present: false,
      questionCount: 0,
      questions: [],
      text: matchText(Arr.join(nodes("document"), "")),
      nodes,
    };
  }
  const shown = [region];
  return {
    present: true,
    questionCount: facts.get(region)?.questions ?? 0,
    questions: reading.rule === "items" ? questionsOf(region, visible, facts) : [],
    text: matchText(visible.summaryOf(region).text),
    nodes: (order) => textNodes(shown, () => false, order),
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

// The number of an item in front of its question, for example `1.` or `02)`.
const itemNumber = /^\d+[.:)]?/;

/**
 * The headings that the schema leaves out, or `undefined` when it leaves out
 * a question of the page. It has as many different questions as the page, or
 * each question that it leaves out is a heading around the FAQ items, on a
 * level that no item has: the title above the first item, or a few headings
 * such as "Still have questions?".
 */
const omittedHeadings = (
  pairs: ReadonlyArray<FaqPair>,
  questions: ReadonlyArray<VisibleQuestion>,
): ReadonlySet<string> | undefined => {
  const declared = new Set(Arr.flatMap(pairs, (pair) => matchTexts(pair.question, "items")));
  const different = new Set(
    Arr.map(pairs, (pair) => foldedMatchText(schemaTextContent(pair.question))),
  );
  if (different.size >= new Set(Arr.map(questions, (question) => question.text)).size) {
    return new Set();
  }
  const [covered, missing] = Arr.partition(questions, (question) =>
    declared.has(question.text) || declared.has(Str.replace(question.text, itemNumber, ""))
      ? Result.succeed(question)
      : Result.fail(question),
  );
  const itemTags = new Set(Arr.map(covered, (question) => question.tag));
  const few = missing.length < covered.length;
  const onlyTitle = covered.length > 0 && missing.length === 1 && missing[0] === questions[0];
  return (few || onlyTitle) &&
    Arr.every(missing, (question) => headingTags.has(question.tag) && !itemTags.has(question.tag))
    ? new Set(Arr.map(missing, (question) => question.text))
    : undefined;
};

/** The placement in the order of the document, or in the order of the panels when that one fits. */
const placementOf = (
  texts: ReadonlyArray<PairTexts>,
  visible: VisibleFaq,
  rule: CheckerRules["faqMatch"],
  headings: ReadonlySet<string>,
): FaqPlacement => {
  const inOrder = (order: TextOrder): FaqPlacement =>
    faqPlacement(texts, passageOf(visible.nodes(order), matchTextOf(rule)), headings);
  const placement = inOrder("document");
  return placement === "in_place" || inOrder("panels") === "in_place" ? "in_place" : placement;
};

/**
 * `faq_pairs_match_visible?/2`. `visible_faq_text?/2` holds for a schema
 * text when one of its non-empty match texts occurs in the visible text.
 * All match texts are searched in one pass (see `substrings.ts`). The rule
 * `own_question` then checks the place of each text (see `faq-position.ts`).
 */
const pairsMatch = (
  pairs: ReadonlyArray<FaqPair>,
  visible: VisibleFaq,
  { rule, answers }: FaqReading,
): FaqMatch => {
  const sameCount = pairs.length === visible.questionCount ? new Set<string>() : undefined;
  const headings = rule === "items" ? omittedHeadings(pairs, visible.questions) : sameCount;
  if (visible.present && headings === undefined) {
    return "mismatch";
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
  if (!Arr.every(texts, (pair) => visibleText(pair.question) && visibleText(pair.answer))) {
    return "mismatch";
  }
  switch (answers) {
    case "anywhere":
      return "in_place";
    case "own_question":
      return placementOf(texts, visible, rule, headings ?? new Set());
    default: {
      const exhaustive: never = answers;
      return exhaustive;
    }
  }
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

/** A schema that differs from the page: `mismatch`, or a placement that is not `in_place`. */
type FaqMatch = FaqPlacement | "mismatch";

const mismatchTexts: Readonly<
  Record<Exclude<FaqMatch, "in_place">, Pick<Checkpoint, "details" | "recommendation">>
> = {
  mismatch: {
    details: "FAQPage schema does not match the questions and answers visible on the page.",
    recommendation:
      "Keep FAQPage Question and Answer text synchronized with the complete visible FAQ content, or remove the schema when the page has no FAQ.",
  },
  cut: {
    details:
      "A question or an answer in the FAQPage schema starts or ends in the middle of a word or a number on the page.",
    recommendation:
      "Copy the complete text of each visible question and answer into the FAQPage schema.",
  },
  misplaced: {
    details:
      "At least one answer in the FAQPage schema does not stand below its question on the page.",
    recommendation:
      "Give each Question in the FAQPage schema the answer that the page shows for that question.",
  },
};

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
  reading: FaqReading = exactReading,
): Checkpoint => {
  const faq = Arr.findFirst(entities, (entity) => Arr.contains(getTypes(entity), "FAQPage"));
  const visible = visibleFaq(document, reading);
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
  const match = pairsMatch(pairs, visible, reading);
  if (match !== "in_place") {
    return {
      ...base,
      status: "fail",
      score: 0,
      max_score: faqSchema.points.max,
      reason_code: "faq_schema_mismatch",
      observed: { valid_pairs: pairs.length },
      ...mismatchTexts[match],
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
