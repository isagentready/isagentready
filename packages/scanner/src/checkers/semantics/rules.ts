/**
 * The scoring rules of the semantics checkpoints: the maximum score, the
 * status and points of each outcome, and the thresholds. The decision
 * function of a checkpoint reads its rules from this table, so a rule
 * change edits this file and not the decision code.
 *
 * The values are those of `SemanticsChecker` (methodology 2026-10-30).
 */
import { round } from "../../elixir.ts";
import type { CheckpointStatus } from "../../checkpoint.ts";

/** The status and the points of one outcome. */
export interface Award {
  readonly status: CheckpointStatus;
  readonly score: number;
}

const award = (status: CheckpointStatus, score: number): Award => ({ status, score });

export const rules = {
  /** 3.1 Server-side rendered content. */
  ssr: {
    maxScore: 20,
    minTextLength: 200,
    outcomes: {
      rendered: award("pass", 20),
      limitedWithNoscript: award("partial", 10),
      limited: award("partial", 5),
      spaShell: award("fail", 0),
      noText: award("fail", 0),
    },
  },
  /** 3.2 Heading hierarchy. */
  headings: {
    maxScore: 20,
    outcomes: {
      missing: award("fail", 0),
      noH1: award("fail", 0),
      levelSkipped: award("partial", 10),
      emptyText: award("partial", 15),
      meaningful: award("pass", 20),
    },
  },
  /** 3.3 Semantic HTML elements. */
  semanticElements: {
    maxScore: 20,
    outcomes: {
      usableMain: award("pass", 20),
      severalRegions: award("partial", 10),
      oneRegion: award("partial", 5),
      none: award("fail", 0),
    },
  },
  /** 3.4 Accessible landmarks & ARIA. */
  landmarks: {
    maxScore: 10,
    minPassTypes: 3,
    outcomes: {
      distinct: award("pass", 10),
      partial: award("partial", 5),
      none: award("fail", 0),
    },
  },
  /** 3.5 Image alt text: the score is the share of images with `alt`. */
  imageAlt: { maxScore: 15, passRatio: 1, partialRatio: 0.5 },
  /** 3.6 Language attribute. */
  language: {
    maxScore: 5,
    outcomes: {
      valid: award("pass", 5),
      invalid: award("partial", 2),
      missing: award("fail", 0),
    },
  },
  /** 3.7 Descriptive link texts. A partial result gets at most `partialCap` points. */
  linkTexts: { maxScore: 10, sampleLimit: 50, partialRatio: 0.8, partialCap: 9 },
  /** 3.9 Form label coverage. */
  formLabels: { maxScore: 10, passRatio: 1, partialRatio: 0.5 },
  /** 3.10 Form field autocomplete. */
  autocomplete: { maxScore: 10, passRatio: 0.8, partialRatio: 0.4 },
  /** 3.11 Keyboard navigability: the outcome depends on the number of issues. */
  keyboard: {
    maxScore: 5,
    maxPartialIssues: 2,
    outcomes: {
      noIssues: award("pass", 5),
      fewIssues: award("partial", 3),
      manyIssues: award("fail", 1),
    },
  },
  /** 3.12 Document title. */
  title: {
    maxScore: 10,
    minLength: 10,
    maxLength: 70,
    genericTitles: ["untitled", "home", "welcome", "test", "page", "document"],
    outcomes: {
      missing: award("fail", 0),
      empty: award("fail", 0),
      generic: award("partial", 3),
      tooShort: award("partial", 5),
      tooLong: award("partial", 7),
      descriptive: award("pass", 10),
    },
  },
  /** 3.13 Button accessible names. */
  buttonNames: { maxScore: 5, passRatio: 1, partialRatio: 0.5 },
  /** 3.14 aria-hidden misuse. */
  ariaHidden: {
    maxScore: 10,
    outcomes: {
      unused: award("pass", 10),
      onBody: award("fail", 0),
      focusableHidden: award("partial", 3),
      correct: award("pass", 10),
    },
  },
  /** 3.15 Dynamic widget state: widget points plus live region points, at most `maxScore`. */
  widgetState: {
    maxScore: 10,
    minPassScore: 9,
    widgetPoints: { complete: 7, partial: 4, missing: 0 },
    liveRegionPoints: 3,
  },
} as const;

/** The status of a skipped checkpoint, with no points and no maximum. */
export const skipped = award("skip", 0);

/**
 * The status and score of a ratio checkpoint: `pass` from `passRatio`,
 * `partial` from `partialRatio`, else `fail`. The score is the ratio of the
 * maximum score, rounded half away from zero.
 */
export const ratioAward = (
  ratio: number,
  rule: { readonly maxScore: number; readonly passRatio: number; readonly partialRatio: number },
): Award =>
  award(
    ratio >= rule.passRatio ? "pass" : ratio >= rule.partialRatio ? "partial" : "fail",
    round(ratio * rule.maxScore),
  );

/** The inputs of a coverage checkpoint: the applicable items and the items that meet the rule. */
export interface CoverageInputs {
  readonly total: number;
  readonly covered: number;
}

/** The decision of a coverage checkpoint: skip without items, else the ratio rule. */
export const coverageAward = (
  inputs: CoverageInputs,
  rule: { readonly maxScore: number; readonly passRatio: number; readonly partialRatio: number },
): Award => (inputs.total === 0 ? skipped : ratioAward(inputs.covered / inputs.total, rule));
