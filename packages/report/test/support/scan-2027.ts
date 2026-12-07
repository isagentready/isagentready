/**
 * Stored scans under methodology 2027-01 for the tests of contract 4.0 and
 * of the outputs that read it.
 */
import * as Arr from "effect/Array";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import type { StoredCategory, StoredCheckpoint, StoredScan } from "../../src/stored-scan.ts";

const evidenceCategories = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
] as const;

/** The result of one stored checkpoint that a test changes. */
interface CheckpointOverride {
  readonly status: "fail" | "partial" | "skip";
  readonly reason?: string;
  readonly observed?: unknown;
  readonly details?: string;
  readonly bindings?: Readonly<Record<string, string>>;
}

type Rule = (typeof version202701.checkpoints)[number];

/** The stored row of one checkpoint: a pass, or the override. */
const storedRow = (rule: Rule, override: CheckpointOverride | undefined): StoredCheckpoint => {
  const base: StoredCheckpoint = {
    checkpoint_id: rule.id,
    name: rule.id,
    status: "pass",
    score: 10,
    max_score: 10,
    reason_code: null,
    details: "Details.",
  };
  if (override === undefined) {
    return base;
  }
  return {
    ...base,
    status: override.status,
    score: 0,
    max_score: override.status === "skip" ? 0 : 10,
    reason_code: override.reason ?? null,
    details: override.details ?? "Details.",
    ...(override.bindings === undefined ? {} : { details_bindings: override.bindings }),
    ...(override.observed === undefined ? {} : { observed: override.observed }),
  };
};

/** A stored scan of 2027-01: each checkpoint passes, except the overrides. */
export const scan2027 = (
  overrides: Readonly<Record<string, CheckpointOverride>> = {},
): StoredScan => ({
  id: "22222222-2222-4222-8222-222222222222",
  status: "completed",
  overall_score: null,
  letter_grade: null,
  methodology_version: "2027-01",
  completed_at: "2027-01-10T10:00:00.000000Z",
  surface_classification: { surfaces: ["website"] },
  categories: Arr.map(evidenceCategories, (name): StoredCategory => ({
    category: name,
    score: 0,
    max_score: 0,
    weight: 0,
    checkpoints: Arr.flatMap(version202701.checkpoints, (rule) =>
      rule.evidence === name ? [storedRow(rule, overrides[rule.id])] : [],
    ),
  })),
});

/** The robots.txt groups that 1.2 records for the not-measurable scan. */
export const policyGroups = [
  {
    user_agent: "OAI-SearchBot",
    agents: ["OAI-SearchBot"],
    rules: ["disallow /"],
    rule_count: 1,
  },
  {
    user_agent: "*",
    agents: ["ChatGPT-User", "Claude-User"],
    rules: ["disallow /checkout/", "allow /"],
    rule_count: 2,
  },
];

/**
 * A scan behind a bot challenge. The scanner read the challenge page, so the
 * checkpoints behind the gate fail on that page and not on the site.
 */
export const notMeasurableScan = (reason = "bot_access_challenge", status = 403): StoredScan =>
  scan2027({
    "1.8": {
      status: "fail",
      reason,
      observed: { http_status: status },
      details:
        "The response contains a bot challenge that prevents fetch-only agents from reading the page.",
    },
    "1.2": {
      status: "fail",
      reason: "ai_crawlers_some_disallowed",
      observed: { disallowed: ["OAI-SearchBot"], policy_groups: policyGroups },
    },
    "1.4": { status: "fail", reason: "llms_txt_missing" },
    "2.3": { status: "fail" },
    "3.1": { status: "partial" },
    "5.1": { status: "fail" },
  });

/** The checkpoint ids that a 3.2 output keeps for a failed gate: the gate and robots.txt. */
export const gateIds: ReadonlyArray<string> = ["1.1", "1.2", "1.8"];
