/**
 * The report that the app view shows, read from a tool result. Each number is
 * a field of the result. This module computes no score, percentage or grade.
 */
import type { Language } from "../config.ts";
import type { ToolResult } from "../bridge.ts";
import {
  type Fields,
  fieldsOf,
  integerOf,
  isFields,
  listOf,
  numberOf,
  stringOf,
} from "../values.ts";
import { isSameSite } from "./address.ts";

/** The number of issues under "Fix these first". */
const ISSUE_LIMIT = 5;

type CheckStatus = "fail" | "partial" | "not_measured" | "pass" | "skip";

interface Checkpoint {
  readonly name: string;
  readonly status: CheckStatus;
  /** The points as the report gives them, or `null` for a checkpoint without a score. */
  readonly points: { readonly score: number; readonly max: number } | null;
  readonly details: string;
}

export interface Category {
  readonly id: string;
  readonly label: string;
  readonly state: "scored" | "not_applicable" | "unavailable";
  readonly percentage: number | null;
  /** The checkpoints, with the ones to improve first. */
  readonly checkpoints: ReadonlyArray<Checkpoint>;
}

interface Issue {
  /** The id of the checkpoint. */
  readonly id: string;
  readonly name: string;
  readonly priority: "high" | "medium" | null;
  /** The label of the category, or `null` when the report has no such category. */
  readonly category: string | null;
  /** The effect on the score that the report gives, when it is more than zero. */
  readonly impact: number | null;
  readonly evidence: string;
  readonly fix: string;
  readonly steps: ReadonlyArray<{ readonly action: string; readonly code: string | null }>;
}

export interface Report {
  readonly domain: string;
  /** `false`: a report of contract 3.2. It has no categories. */
  readonly isCurrentContract: boolean;
  readonly outcome: "scored" | "incomplete" | "not_measurable";
  readonly score: { readonly value: number; readonly grade: string } | null;
  /** The lowest score of each grade, in ascending order. */
  readonly bands: ReadonlyArray<{ readonly grade: string; readonly from: number }>;
  readonly methodology: string | null;
  readonly scannedAt: string | null;
  readonly path: string | null;
  /** The language of the texts, or `null` when the report does not tell it. */
  readonly language: Language | null;
  /** The reason and the remedy of a site that cannot be measured. */
  readonly blocker: string;
  readonly remedy: string;
  readonly issues: ReadonlyArray<Issue>;
  readonly categories: ReadonlyArray<Category>;
}

const OUTCOMES = ["scored", "incomplete", "not_measurable"] as const;

const STATUS_ORDER: ReadonlyArray<CheckStatus> = [
  "fail",
  "partial",
  "not_measured",
  "pass",
  "skip",
];

const checkpointOf = (value: Fields): Checkpoint => {
  const score = numberOf(value["score"]);
  const max = numberOf(value["max_score"]);
  return {
    name: stringOf(value["name"]) ?? "",
    status: STATUS_ORDER.find((status) => status === value["status"]) ?? "not_measured",
    points: score === null || max === null ? null : { score, max },
    details: stringOf(value["details"]) ?? "",
  };
};

const categoryOf = (value: Fields): Category => {
  const percentage = integerOf(value["percentage"]);
  const scored = value["state"] === "scored" && percentage !== null;
  const checkpoints = listOf(value["checkpoints"]).filter(isFields).map(checkpointOf);
  return {
    id: stringOf(value["id"]) ?? "",
    label: stringOf(value["label"]) ?? "",
    state: scored
      ? "scored"
      : value["state"] === "not_applicable"
        ? "not_applicable"
        : "unavailable",
    percentage: scored ? percentage : null,
    checkpoints: STATUS_ORDER.flatMap((status) =>
      checkpoints.filter((checkpoint) => checkpoint.status === status),
    ),
  };
};

const stepsOf = (value: unknown): Issue["steps"] =>
  listOf(value)
    .map(fieldsOf)
    .flatMap((step) => {
      const action = stringOf(step["action"]);
      return action === null ? [] : [{ action, code: stringOf(step["code_example"]) }];
    });

const priorityOf = (value: unknown): Issue["priority"] =>
  value === "high" || value === "medium" ? value : null;

const impactOf = (value: unknown): Issue["impact"] => {
  const impact = integerOf(fieldsOf(value)["score_delta"]);
  return impact !== null && impact > 0 ? impact : null;
};

const issueOf = (value: Fields, categories: ReadonlyArray<Category>): Issue => {
  const fix = fieldsOf(value["fix"]);
  return {
    id: stringOf(value["checkpoint_id"]) ?? "",
    name: stringOf(value["name"]) ?? "",
    priority: priorityOf(value["priority"]),
    category: categories.find((category) => category.id === value["category"])?.label ?? null,
    impact: impactOf(value["score_impact"]),
    evidence: stringOf(value["evidence"]) ?? "",
    fix: stringOf(fix["summary"]) ?? stringOf(value["recommendation"]) ?? "",
    steps: stepsOf(fix["steps"]),
  };
};

const messageText = (part: unknown): string =>
  stringOf(fieldsOf(fieldsOf(part)["message"])["text"]) ?? "";

/** The outcome of a report. `null`: the answer has no usable outcome. Contract 3.2 gives none. */
const outcomeOf = (report: Fields, isCurrentContract: boolean): Report["outcome"] | null => {
  if (!isCurrentContract) {
    return "scored";
  }
  const status = fieldsOf(report["outcome"])["status"];
  return OUTCOMES.find((outcome) => outcome === status) ?? null;
};

/** The path of a report starts with its language. */
const languageIn = (path: string | null): Language | null => {
  const [, language] = path?.split("/") ?? [];
  return language === "en" || language === "nl" ? language : null;
};

const bandsOf = (value: unknown): Report["bands"] =>
  listOf(value)
    .map(fieldsOf)
    .flatMap((band) => {
      const letter = stringOf(band["grade"]);
      const from = numberOf(band["min_score"]);
      return letter === null || from === null ? [] : [{ grade: letter, from }];
    })
    .toSorted((left, right) => left.from - right.from);

const scoreOf = (report: Fields): Report["score"] => {
  const value = integerOf(report["overall_score"]);
  const grade = stringOf(report["letter_grade"]);
  return value === null || grade === null ? null : { value, grade };
};

const isListOf = (value: unknown, isItem: (item: Fields) => boolean): boolean =>
  Array.isArray(value) && value.every((item) => isFields(item) && isItem(item));

/** A category with a score has at least one check. Without it, "all checks passed" can be wrong. */
const hasChecks = ({ checkpoints, state }: Fields): boolean =>
  isListOf(checkpoints, () => true) && (state !== "scored" || listOf(checkpoints).length > 0);

/** Whether the answer has each part of a report. Without a list, "no issues" can be wrong. */
const isComplete = (report: Fields, isCurrentContract: boolean): boolean =>
  isListOf(report["issues"], () => true) &&
  (!isCurrentContract || isListOf(report["categories"], hasChecks));

/** `null`: the answer lacks a part of a report. */
const reportOf = (domain: string, report: Fields): Report | null => {
  const isCurrentContract = report["schema_version"] === "4";
  const outcome = outcomeOf(report, isCurrentContract);
  if (outcome === null || !isComplete(report, isCurrentContract)) {
    return null;
  }
  const path = stringOf(report["report_url"]);
  const gate = fieldsOf(report["access_gate"]);
  const categories = isCurrentContract
    ? listOf(report["categories"]).filter(isFields).map(categoryOf)
    : [];
  return {
    domain,
    isCurrentContract,
    outcome,
    score: outcome === "scored" ? scoreOf(report) : null,
    bands: bandsOf(report["grade_bands"]),
    methodology: stringOf(report["methodology_version"]),
    scannedAt: stringOf(report["scanned_at"]),
    path,
    language: languageIn(path),
    blocker: messageText(gate["blocker"]),
    remedy: messageText(gate["remedy"]),
    issues: listOf(report["issues"])
      .filter(isFields)
      .slice(0, ISSUE_LIMIT)
      .map((issue) => issueOf(issue, categories)),
    categories,
  };
};

/** What a scan tool says about a site. */
export type SiteResult =
  | { readonly kind: "report"; readonly report: Report }
  | { readonly kind: "not_found" }
  | { readonly kind: "running" }
  | Failure;

export interface Failure {
  readonly kind: "failed";
  /** The text of the tool, or `null` when the host gave no usable answer. */
  readonly text: string | null;
  readonly cause: FailureCause;
}

type FailureCause =
  /** The scan limit, with the time to the next scan. */
  | { readonly kind: "limit"; readonly minutes: number }
  /** The scanner refuses the address. */
  | { readonly kind: "address" }
  /** The latest scan has only a report of contract 3.2. */
  | { readonly kind: "contract" }
  | { readonly kind: "other" };

/** The reason in the metadata of a tool error. The Worker writes it. */
const causeOf = (meta: Fields): FailureCause => {
  const reason = fieldsOf(meta["io.isagentready/error"]);
  switch (reason["code"]) {
    case "rate_limited":
      return {
        kind: "limit",
        minutes: Math.max(1, Math.ceil((numberOf(reason["retry_after_seconds"]) ?? 60) / 60)),
      };
    case "invalid_url":
      return { kind: "address" };
    case "report_contract":
      return { kind: "contract" };
    default:
      return { kind: "other" };
  }
};

/** The host gave no usable answer. */
export const noAnswer: Failure = { kind: "failed", text: null, cause: { kind: "other" } };

/** Errors of the server whose text says only what the title of the screen says, in English. */
const GENERAL_ERRORS: ReadonlyArray<unknown> = ["scan_failed", "comparison_failed"];

const REPORT_VERSIONS: ReadonlyArray<unknown> = ["1", "2", "3", "4"];
const ACTIVE_STATES: ReadonlyArray<unknown> = ["started", "pending", "running"];

/** The domain of a report, also when the report is not complete. `null`: the result is no report. */
export const reportedDomain = (result: ToolResult): string | null => {
  const content = fieldsOf(result.structuredContent);
  return !result.isError && REPORT_VERSIONS.includes(content["schema_version"])
    ? stringOf(content["domain"])
    : null;
};

export const failureOf = (result: ToolResult): Failure => {
  const { code } = fieldsOf(fieldsOf(result.structuredContent)["error"]);
  const text = GENERAL_ERRORS.includes(code) ? null : result.text || null;
  return { kind: "failed", text, cause: causeOf(result.meta) };
};

/** The result of `get_scan_results` or `scan_website`. */
export const siteResultOf = (result: ToolResult): SiteResult => {
  if (result.isError) {
    return failureOf(result);
  }
  const content = fieldsOf(result.structuredContent);
  const domain = reportedDomain(result);
  if (domain !== null) {
    const report = reportOf(domain, content);
    return report === null ? noAnswer : { kind: "report", report };
  }
  if (content["state"] === "not_found") {
    return { kind: "not_found" };
  }
  return ACTIVE_STATES.includes(content["state"]) ? { kind: "running" } : noAnswer;
};

/** The result for `domain`. A report or a state of another site is no answer, so a person never sees it under this name. */
export const siteResultFor = (domain: string, result: ToolResult): SiteResult => {
  const answered = stringOf(fieldsOf(result.structuredContent)["domain"]);
  const isOther = answered !== null && !isSameSite(domain, answered);
  return isOther ? noAnswer : siteResultOf(result);
};
