/**
 * The report that the app view shows, read from a tool result. Each number is
 * a field of the result. This module computes no score, percentage or grade.
 */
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

/** The number of issues under "Fix these first". */
const ISSUE_LIMIT = 5;

type CheckStatus = "fail" | "partial" | "pass" | "skip";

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
  /** The report of contract 3.2, for a scan of an older methodology. It has no categories. */
  readonly older: boolean;
  readonly outcome: "scored" | "incomplete" | "not_measurable";
  readonly score: { readonly value: number; readonly grade: string } | null;
  /** The lowest score of each grade, in ascending order. */
  readonly bands: ReadonlyArray<{ readonly grade: string; readonly from: number }>;
  readonly methodology: string | null;
  readonly scannedAt: string | null;
  readonly path: string | null;
  /** The reason and the remedy of a site that cannot be measured. */
  readonly blocker: string;
  readonly remedy: string;
  readonly issues: ReadonlyArray<Issue>;
  readonly categories: ReadonlyArray<Category>;
}

const STATUS_ORDER: ReadonlyArray<CheckStatus> = ["fail", "partial", "pass", "skip"];

const checkpointOf = (value: Fields): Checkpoint => {
  const score = numberOf(value["score"]);
  const max = numberOf(value["max_score"]);
  return {
    name: stringOf(value["name"]) ?? "",
    status: STATUS_ORDER.find((status) => status === value["status"]) ?? "skip",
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

const issueOf = (value: Fields, categories: ReadonlyArray<Category>): Issue => {
  const impact = integerOf(fieldsOf(value["score_impact"])["score_delta"]);
  const fix = fieldsOf(value["fix"]);
  return {
    name: stringOf(value["name"]) ?? "",
    priority: priorityOf(value["priority"]),
    category: categories.find((category) => category.id === value["category"])?.label ?? null,
    impact: impact !== null && impact > 0 ? impact : null,
    evidence: stringOf(value["evidence"]) ?? "",
    fix: stringOf(fix["summary"]) ?? stringOf(value["recommendation"]) ?? "",
    steps: stepsOf(fix["steps"]),
  };
};

const messageText = (part: unknown): string =>
  stringOf(fieldsOf(fieldsOf(part)["message"])["text"]) ?? "";

const outcomeOf = (report: Fields): Report["outcome"] => {
  const status = fieldsOf(report["outcome"])["status"];
  return status === "incomplete" || status === "not_measurable" ? status : "scored";
};

const reportOf = (domain: string, report: Fields): Report => {
  const older = report["schema_version"] !== "4";
  const outcome = outcomeOf(report);
  const value = integerOf(report["overall_score"]);
  const grade = stringOf(report["letter_grade"]);
  const gate = fieldsOf(report["access_gate"]);
  const categories = older ? [] : listOf(report["categories"]).filter(isFields).map(categoryOf);
  return {
    domain,
    older,
    outcome,
    score: outcome !== "scored" || value === null || grade === null ? null : { value, grade },
    bands: listOf(report["grade_bands"])
      .map(fieldsOf)
      .flatMap((band) => {
        const letter = stringOf(band["grade"]);
        const from = numberOf(band["min_score"]);
        return letter === null || from === null ? [] : [{ grade: letter, from }];
      })
      .toSorted((left, right) => left.from - right.from),
    methodology: stringOf(report["methodology_version"]),
    scannedAt: stringOf(report["scanned_at"]),
    path: stringOf(report["report_url"]),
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
  /** `text` is the text of the tool, or `null` when the host gave no usable answer. */
  | { readonly kind: "failed"; readonly text: string | null };

const REPORT_VERSIONS: ReadonlyArray<unknown> = ["1", "2", "3", "4"];
const ACTIVE_STATES: ReadonlyArray<unknown> = ["started", "pending", "running"];

/** The result of `get_scan_results` or `scan_website`. */
export const siteResultOf = (result: ToolResult): SiteResult => {
  if (result.isError) {
    return { kind: "failed", text: result.text || null };
  }
  const content = fieldsOf(result.structuredContent);
  const domain = stringOf(content["domain"]);
  if (domain !== null && REPORT_VERSIONS.includes(content["schema_version"])) {
    return { kind: "report", report: reportOf(domain, content) };
  }
  if (content["state"] === "not_found") {
    return { kind: "not_found" };
  }
  return ACTIVE_STATES.includes(content["state"])
    ? { kind: "running" }
    : { kind: "failed", text: null };
};
