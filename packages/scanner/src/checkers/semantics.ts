/**
 * The `semantics` checker (Content & Semantics, `SemanticsChecker`): 14
 * checkpoints on the page HTML. It makes no requests and ignores the URL and
 * the headers.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { Checker } from "../checker.ts";
import { type CheckerRules, elixirCheckerRules } from "../checker-rules.ts";
import type { CategoryResult, Checkpoint } from "../checkpoint.ts";
import {
  checkButtonNames,
  checkAriaHiddenMisuse,
  checkDynamicWidgetState,
  checkKeyboardNavigability,
} from "./semantics/interaction.ts";
import { checkFormAutocomplete, checkFormLabels } from "./semantics/forms.ts";
import { checkLinkTexts } from "./semantics/links.ts";
import { readPage } from "./semantics/page.ts";
import {
  checkDocumentTitle,
  checkImageAltText,
  checkLanguageAttribute,
  checkSsrContent,
} from "./semantics/page-text.ts";
import {
  checkAriaLandmarks,
  checkHeadingHierarchy,
  checkSemanticElements,
  checkSemanticStructure,
} from "./semantics/structure.ts";

/** 3.3 and 3.4, or the merged semantic structure checkpoint of `2027-01`. */
const structureCheckpoints = (
  page: ReturnType<typeof readPage>,
  rule: CheckerRules["semanticStructure"],
): ReadonlyArray<Checkpoint> => {
  switch (rule) {
    case "split":
      return [checkSemanticElements(page), checkAriaLandmarks(page)];
    case "merged":
      return [checkSemanticStructure(page)];
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};

/** `SemanticsChecker.check/3` on the page HTML. */
export const checkSemantics = (
  html: string,
  rules: CheckerRules = elixirCheckerRules("2026-10-30"),
): CategoryResult => {
  const page = readPage(html, rules.semanticsReading);
  const checkpoints: ReadonlyArray<Checkpoint> = [
    checkSsrContent(page),
    checkHeadingHierarchy(page),
    ...structureCheckpoints(page, rules.semanticStructure),
    checkImageAltText(page),
    checkLanguageAttribute(page),
    checkLinkTexts(page),
    checkFormLabels(page),
    checkFormAutocomplete(page),
    checkKeyboardNavigability(page),
    checkDocumentTitle(page),
    checkButtonNames(page),
    checkAriaHiddenMisuse(page),
    checkDynamicWidgetState(page, rules.evidenceTexts),
  ];
  return {
    category: "semantics",
    score: Arr.reduce(checkpoints, 0, (sum, checkpoint) => sum + checkpoint.score),
    max_score: Arr.reduce(checkpoints, 0, (sum, checkpoint) => sum + checkpoint.max_score),
    checkpoints,
  };
};

export const semanticsChecker: Checker = {
  category: "semantics",
  check: (input) => Effect.sync(() => checkSemantics(input.html, input.rules)),
};
