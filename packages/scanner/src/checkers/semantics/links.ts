/** 3.7 Descriptive link texts: the accessible text of the first 50 visible links. */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { downcase, round, trim } from "../../elixir.ts";
import { type Checkpoint, reasonCode } from "../../checkpoint.ts";
import { getAttribute } from "../../html/query.ts";
import { computedRole } from "./accessible.ts";
import type { SemanticsPage } from "./page.ts";
import { type Award, rules, skipped } from "./rules.ts";
import { isNonblank } from "./text.ts";

const englishVagueTexts = new Set([
  "click here",
  "read more",
  "learn more",
  "more",
  "here",
  "link",
  "more details",
  "info",
  "details",
]);
const dutchVagueTexts = new Set([
  "klik hier",
  "lees meer",
  "meer",
  "hier",
  "link",
  "meer informatie",
  "info",
  "details",
]);
const fallbackVagueTexts = new Set(["click here", "read more", "klik hier", "lees meer"]);

const linkWhy =
  "AI agents use link text to understand navigation and discover related content. Generic text like 'click here' provides no context about where the link leads.";
const linkReferences = [
  {
    title: "WCAG Link Purpose (In Context)",
    url: "https://www.w3.org/WAI/WCAG22/Understanding/link-purpose-in-context.html",
  },
  {
    title: "MDN Anchor element",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTML/Element/a",
  },
];

/**
 * `vague_link_texts/1`: the list for the primary language of the first
 * `html[lang]` element. The browser tree has one `html` element; the
 * attributes of a later `<html>` tag go to it.
 */
const vagueTexts = (page: SemanticsPage): ReadonlySet<string> => {
  const root = Option.getOrUndefined(
    Arr.findFirst(
      page.tree.elements,
      (info) => info.tag === "html" && getAttribute(info.element, "lang") !== undefined,
    ),
  );
  if (root === undefined) {
    return fallbackVagueTexts;
  }
  const [language] = Str.split(downcase(trim(getAttribute(root.element, "lang") ?? "")), "-");
  return language === "en"
    ? englishVagueTexts
    : language === "nl"
      ? dutchVagueTexts
      : fallbackVagueTexts;
};

/**
 * `parse_links/1` with `Enum.take(links, 50)`: the first 50 non-empty texts
 * of visible anchors with link semantics. The scan stops after 50 texts,
 * which gives the same sample.
 */
const sampledLinkTexts = (page: SemanticsPage): ReadonlyArray<string> => {
  const texts: Array<string> = [];
  for (const info of page.tree.elements) {
    if (texts.length >= rules.linkTexts.sampleLimit) {
      break;
    }
    if (
      info.tag === "a" &&
      !info.hidden &&
      isNonblank(getAttribute(info.element, "href")) &&
      computedRole(info) === "link"
    ) {
      const text = page.text.content(info);
      if (text !== "") {
        texts.push(text);
      }
    }
  }
  return texts;
};

export interface LinkTextInputs {
  /** The texts of the first 50 visible links with a non-empty accessible text. */
  readonly sampled: ReadonlyArray<string>;
  /** The sampled texts that are vague phrases of the page language, in order. */
  readonly generic: ReadonlyArray<string>;
}

export const measureLinkTexts = (page: SemanticsPage): LinkTextInputs => {
  const sampled = sampledLinkTexts(page);
  const vague = vagueTexts(page);
  return {
    sampled,
    generic: Arr.filter(sampled, (text) => {
      const normalized = downcase(trim(text));
      return normalized !== "" && vague.has(normalized);
    }),
  };
};

export const decideLinkTexts = (inputs: LinkTextInputs): Award => {
  const rule = rules.linkTexts;
  const total = inputs.sampled.length;
  if (total === 0) {
    return skipped;
  }
  const ratio = (total - inputs.generic.length) / total;
  const score = round(ratio * rule.maxScore);
  if (inputs.generic.length === 0) {
    return { status: "pass", score };
  }
  // A partial result never gets the full score.
  return ratio >= rule.partialRatio
    ? { status: "partial", score: Math.min(score, rule.partialCap) }
    : { status: "fail", score };
};

/** 3.7 Descriptive link texts. */
export const checkLinkTexts = (page: SemanticsPage): Checkpoint => {
  const inputs = measureLinkTexts(page);
  const { status, score } = decideLinkTexts(inputs);
  const { generic } = inputs;
  const total = inputs.sampled.length;
  if (status === "skip") {
    return {
      id: "3.7",
      name: "Descriptive link texts",
      status,
      score,
      max_score: 0,
      details: "No links found - checkpoint skipped.",
      recommendation: null,
      why: linkWhy,
      code_example: null,
      references: linkReferences,
    };
  }
  const passed = status === "pass";
  return {
    id: "3.7",
    name: "Descriptive link texts",
    status,
    score,
    max_score: rules.linkTexts.maxScore,
    reason_code: reasonCode(status, "link_text_generic"),
    observed: { links: total, generic: generic.length },
    ...(generic.length === 0
      ? {
          details: "All %{total} sampled links have descriptive text.",
          details_bindings: { total: String(total) },
        }
      : {
          details: '%{generic_count}/%{total} sampled links use generic text (e.g. "%{examples}").',
          details_bindings: {
            generic_count: String(generic.length),
            total: String(total),
            examples: Arr.join(Arr.take(Arr.dedupe(generic), 3), '", "'),
          },
        }),
    recommendation: passed
      ? null
      : 'Replace generic link text like "click here" or "read more" with descriptive text that explains the link destination. AI agents rely on link text to understand navigation context. See https://www.w3.org/WAI/WCAG22/Understanding/link-purpose-in-context.html for WCAG guidelines.',
    why: linkWhy,
    code_example: passed
      ? null
      : `<!-- Bad: generic link text -->
<a href="/pricing">Click here</a>
<a href="/blog/ai-trends">Read more</a>

<!-- Good: descriptive link text -->
<a href="/pricing">View pricing plans</a>
<a href="/blog/ai-trends">Read our AI trends analysis</a>`,
    references: linkReferences,
  };
};
