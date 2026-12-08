/**
 * Synthetic reports 4.0 (methodology `2027-01`) for the tests. A stored scan
 * goes through the real report builder, so the shape is the shape of
 * production. The cases: a scored scan with every category, a grade C scan
 * without agent interfaces, a not-measurable scan and an incomplete scan.
 */
import type { ReportV4 } from "@isagentready/report/next/report-v4";
import type { StoredCategory, StoredScan } from "@isagentready/report/stored-scan";
import { buildV4 } from "@isagentready/report/v4";
import { version202701 } from "../../../scanner/src/methodology-2027-01.ts";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import { builder, catalog } from "../../../report/test/support/builder.ts";
import { catalogTexts } from "../../../report/test/support/texts.ts";
import { HOSTILE_VALUES } from "./reports.ts";

const evidenceCategories = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
] as const;

type Override = {
  readonly status: "fail" | "partial" | "skip";
  readonly reason?: string;
};

const POINTS: Readonly<Record<Override["status"] | "pass", readonly [number, number]>> = {
  pass: [10, 10],
  partial: [5, 10],
  fail: [0, 10],
  skip: [0, 0],
};

const storedCheckpoint = (
  id: string,
  override: Override | undefined,
): StoredCategory["checkpoints"][number] => {
  const status = override?.status ?? "pass";
  const [score, max] = POINTS[status];
  return {
    checkpoint_id: id,
    name: id,
    status,
    score,
    max_score: max,
    reason_code: override?.reason ?? null,
    details: "Details.",
    recommendation: override === undefined ? null : "Fix this checkpoint.",
  };
};

/** A stored scan of 2027-01: each checkpoint passes, except the overrides. */
const scan2027 = (
  overrides: Readonly<Record<string, Override>> = {},
  surfaces: ReadonlyArray<string> = ["website"],
): StoredScan => ({
  id: "22222222-2222-4222-8222-222222222222",
  status: "completed",
  overall_score: null,
  letter_grade: null,
  methodology_version: "2027-01",
  completed_at: "2027-01-10T10:00:00.000000Z",
  surface_classification: { surfaces },
  categories: Arr.map(evidenceCategories, (name): StoredCategory => ({
    category: name,
    score: 0,
    max_score: 0,
    weight: 0,
    checkpoints: Arr.flatMap(version202701.checkpoints, (rule) =>
      rule.evidence === name ? [storedCheckpoint(rule.id, overrides[rule.id])] : [],
    ),
  })),
});

const reportV4Of = (scan: StoredScan, domain = "example.com"): ReportV4 =>
  Result.getOrThrow(
    buildV4(builder, { texts: catalogTexts, catalog }, scan, domain, { locale: "en" }),
  );

/** Every category scored; one agent interface checkpoint fails. */
export const scoredV4 = (): ReportV4 =>
  reportV4Of(scan2027({ "4.20": { status: "fail" } }, ["website", "api", "mcp"]));

/** Every category scored at 100, with both categories of Act. */
export const perfectV4 = (): ReportV4 => reportV4Of(scan2027({}, ["website", "api", "mcp"]));

/** A scored scan whose Agent interfaces category is unavailable: its points leave the sum. */
export const unavailableInterfacesV4 = (): ReportV4 => {
  const report = scoredV4();
  return {
    ...report,
    categories: Arr.map(report.categories, (category) =>
      category.id === "agent_interfaces"
        ? {
            ...category,
            state: "unavailable",
            percentage: null,
            score: null,
            max_score: null,
            grade: null,
            unavailable_reason: "not_measured",
          }
        : category,
    ),
  };
};

/** A scored scan where neither category of Act applies. */
export const noActV4 = (): ReportV4 => {
  const report = gradeCV4();
  return {
    ...report,
    categories: Arr.map(report.categories, (category) =>
      category.id === "interaction"
        ? {
            ...category,
            state: "not_applicable",
            percentage: null,
            score: null,
            max_score: null,
            grade: null,
          }
        : category,
    ),
  };
};

/** Agent interfaces do not apply, and several headline checkpoints fail: grade C. */
export const gradeCV4 = (): ReportV4 =>
  reportV4Of(
    scan2027({
      "1.2": { status: "fail" },
      "1.3": { status: "partial" },
      "3.1": { status: "partial" },
      "ia.semantic-structure": { status: "fail" },
      "3.12": { status: "fail" },
      "1.5": { status: "partial" },
    }),
  );

/** The access gate failed on a bot challenge. */
export const notMeasurableV4 = (): ReportV4 =>
  reportV4Of(
    scan2027({
      "1.8": { status: "fail", reason: "bot_access_challenge" },
      "3.1": { status: "fail" },
    }),
  );

/** Two not-measured checkpoints of Access and discovery: no score, no grade. */
export const incompleteV4 = (): ReportV4 =>
  reportV4Of(
    scan2027({
      "1.2": { status: "skip", reason: "not_measured_timeout" },
      "1.3": { status: "skip", reason: "not_measured_timeout" },
    }),
  );

/** An incomplete scan with a failed and a partial checkpoint: the issues have no score impact. */
export const incompleteWithIssuesV4 = (): ReportV4 =>
  reportV4Of(
    scan2027({
      "1.2": { status: "skip", reason: "not_measured_timeout" },
      "1.3": { status: "skip", reason: "not_measured_timeout" },
      "3.1": { status: "partial" },
      "3.12": { status: "fail" },
    }),
  );

/**
 * A report 4.0 with hostile text in every string field that the renderers
 * read. The renderers must hold even when the builder passes site text.
 */
export const hostileV4 = (base: ReportV4): ReportV4 => {
  let n = 0;
  const next = (): string => HOSTILE_VALUES[n++ % HOSTILE_VALUES.length] ?? "";
  const checkpoint = (
    value: ReportV4["categories"][number]["checkpoints"][number],
  ): ReportV4["categories"][number]["checkpoints"][number] => ({
    ...value,
    name: next(),
    details: next(),
    recommendation: next(),
  });
  return {
    ...base,
    domain: next(),
    methodology_version: next(),
    access_gate: {
      ...base.access_gate,
      checkpoint:
        base.access_gate.checkpoint === null ? null : checkpoint(base.access_gate.checkpoint),
      blocker:
        base.access_gate.blocker === null
          ? null
          : {
              ...base.access_gate.blocker,
              message: { ...base.access_gate.blocker.message, text: next() },
            },
      remedy:
        base.access_gate.remedy === null
          ? null
          : {
              ...base.access_gate.remedy,
              message: { ...base.access_gate.remedy.message, text: next() },
            },
      robots_policy: {
        robots_txt: "pass",
        ai_crawler_directives: "fail",
        truncated: false,
        groups: [
          {
            user_agent: next(),
            agents: [next(), next()],
            directives: [
              { directive: "disallow", path: next() },
              { directive: "allow", path: next() },
            ],
            truncated: true,
          },
        ],
      },
    },
    categories: Arr.map(base.categories, (category) => ({
      ...category,
      label: next(),
      checkpoints: Arr.map(category.checkpoints, checkpoint),
    })),
    panels: Arr.map(base.panels, (panel) => ({
      ...panel,
      label: next(),
      note: next(),
      checkpoints: Arr.map(panel.checkpoints, checkpoint),
    })),
    issues: Arr.map(base.issues, (issue) => ({
      ...issue,
      name: next(),
      recommendation: next(),
      evidence: next(),
      fix: {
        ...issue.fix,
        summary: next(),
        steps: [
          { order: 1, action: next(), code_example: null, language: null },
          { order: 2, action: next(), code_example: null, language: null },
        ],
      },
      verify: {
        ...issue.verify,
        command: next(),
      },
    })),
  };
};
