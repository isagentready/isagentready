/**
 * Design of report contract version 4.0 for the approved methodology
 * `2027-01` (docs/architecture/methodology-proposal.md). No output uses it
 * yet: the scanner implements the methodology first. Report v3 (contract
 * 3.2) stays frozen for scans under `2026-10-30` and older.
 *
 * What v4 can carry that v3 cannot:
 *
 * - A scan without a score and a grade: `outcome.status` is `scored`,
 *   `not_measurable` (the access gate 1.8 failed) or `incomplete` (a checker
 *   failed), with a reason code from a closed list.
 * - Four headline categories with one typed state each (`scored`,
 *   `not_applicable`, `unavailable`) and a `null` maximum when unavailable.
 * - Panels outside the headline: bonus, informational, web security hygiene
 *   and AI usage preferences. A panel never changes the headline.
 * - Stable checkpoint ids first, with every legacy id, and `replaced_by` for
 *   a retired or merged checkpoint.
 * - Five grade bands, published with each report.
 * - The methodology version on each ranking row.
 */
import * as Schema from "effect/Schema";
import {
  AccessBlocker,
  Fix,
  Failure,
  Reference,
  Stage,
  StageSummary,
  SpecAlignment,
  ArAssessment,
  Surfaces,
  Verify,
} from "../schema.ts";

export const percent = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
export const points = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const stableId = Schema.String.check(Schema.isPattern(/^ia\.[a-z0-9-]+$|^te\.[0-9]+$/));

export const GradeV4 = Schema.Literals(["A", "B", "C", "D", "F"]);

export const HeadlineCategoryId = Schema.Literals([
  "access_discovery",
  "readable_content",
  "interaction",
  "agent_interfaces",
]);

export const PanelId = Schema.Literals(["bonus", "informational", "hygiene", "usage_preferences"]);

/** The part of the methodology that a checkpoint belongs to. */
export const CheckpointRole = Schema.Literals([
  "gate",
  "headline",
  "bonus",
  "informational",
  "hygiene",
  "usage_preference",
]);

export const CategoryState = Schema.Literals(["scored", "not_applicable", "unavailable"]);

/** Why a scan or a category has no score. The codes come from a fixed list, never from site text. */
export const UnavailableReason = Schema.Literals([
  "access_challenge",
  "access_blocked",
  "access_error",
  "checker_failed",
  "contract_violation",
  "not_measured",
  "no_applicable_evidence",
]);

export const OutcomeV4 = Schema.Struct({
  status: Schema.Literals(["scored", "not_measurable", "incomplete"]),
  reason: Schema.NullOr(UnavailableReason),
});

export const LifecycleV4 = Schema.Struct({
  introduced: Schema.String,
  revised: Schema.Array(Schema.String),
  retired: Schema.NullOr(Schema.String),
  /** The stable id that replaces a retired or merged checkpoint. */
  replaced_by: Schema.NullOr(stableId),
});

export const CheckpointV4 = Schema.Struct({
  checkpoint_id: stableId,
  /** The legacy ids of the checkpoint. A merged checkpoint has more than one. */
  legacy_ids: Schema.Array(Schema.String),
  name: Schema.String,
  role: CheckpointRole,
  status: Schema.Literals(["pass", "partial", "fail", "skip", "not_measured"]),
  /** The share of the points that the checker gave, from 0 to 1. The version holds the points. */
  share: Schema.NullOr(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  score: Schema.NullOr(points),
  max_score: Schema.NullOr(points),
  applicable: Schema.Boolean,
  reason_code: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[a-z0-9_]{1,64}$/))),
  details: Schema.NullOr(Schema.String),
  recommendation: Schema.NullOr(Schema.String),
  why: Schema.NullOr(Schema.String),
  references: Schema.Array(Reference),
  stage: Stage,
  strength: Schema.NullOr(Schema.Literals(["MUST", "SHOULD", "MAY"])),
  fix: Fix,
  verify: Verify,
  failure: Failure,
  lifecycle: LifecycleV4,
  detail_url: Schema.String,
});

export const HeadlineCategoryV4 = Schema.Struct({
  id: HeadlineCategoryId,
  label: Schema.String,
  /** An integer weight of the version, for example 35. */
  weight: points,
  state: CategoryState,
  score: Schema.NullOr(points),
  max_score: Schema.NullOr(points),
  percentage: Schema.NullOr(percent),
  grade: Schema.NullOr(GradeV4),
  unavailable_reason: Schema.NullOr(UnavailableReason),
  checkpoints: Schema.Array(CheckpointV4),
});

export const PanelV4 = Schema.Struct({
  id: PanelId,
  label: Schema.String,
  /** For example "browser security, not used by agents" for the hygiene panel. */
  note: Schema.String,
  /** The adoption percentage of the bonus panel; `null` for the other panels. */
  adoption_percentage: Schema.NullOr(percent),
  affects_headline: Schema.Literal(false),
  checkpoints: Schema.Array(CheckpointV4),
});

const checkpointStatus = CheckpointV4.fields.status;

/**
 * A text of the report as a message of the `scanner` catalog: its
 * identifier, its bindings and the text in the locale of the report.
 */
export const MessageV4 = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^scanner_[a-z0-9_]{1,120}$/)),
  bindings: Schema.Record(Schema.String, Schema.String),
  text: Schema.String,
});

/** What stopped the scanner at the gate. */
export const AccessBlockerV4 = Schema.Struct({
  reason: Schema.Literals(["access_challenge", "access_blocked", "access_error"]),
  /** The reason code of the gate checkpoint, for example `bot_access_challenge`. */
  reason_code: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[a-z0-9_]{1,64}$/))),
  /** The HTTP status of the homepage; 0 when the scanner received no page. */
  http_status: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999 }))),
  message: MessageV4,
});

/** The one remedy of a failed gate. Each remedy ends with a new scan. */
export const AccessRemedyV4 = Schema.Struct({
  id: Schema.Literals(["allow_verified_agents", "allow_ai_user_agents", "serve_homepage"]),
  message: MessageV4,
});

/** One robots.txt group that AI crawlers follow. */
export const RobotsGroupV4 = Schema.Struct({
  /** The user agent of the group; `null` for the crawlers that no group applies to. */
  user_agent: Schema.NullOr(Schema.String.check(Schema.isMaxLength(128))),
  /** The evaluated AI crawlers that follow the group. */
  agents: Schema.Array(Schema.String.check(Schema.isMaxLength(128))),
  directives: Schema.Array(
    Schema.Struct({
      directive: Schema.Literals(["allow", "disallow"]),
      path: Schema.String.check(Schema.isMaxLength(256)),
    }),
  ),
  /** True when the group has more rules than `directives` lists. */
  truncated: Schema.Boolean,
});

/** The robots.txt policy that the report shows next to a failed gate. */
export const RobotsPolicyV4 = Schema.Struct({
  /** The status of 1.1 (robots.txt), or `null` without a result. */
  robots_txt: Schema.NullOr(checkpointStatus),
  /** The status of 1.2 (AI crawler directives), or `null` without a result. */
  ai_crawler_directives: Schema.NullOr(checkpointStatus),
  groups: Schema.Array(RobotsGroupV4),
  /** True when a stored group was not readable and the list leaves it out. */
  truncated: Schema.Boolean,
});

/**
 * The access gate. When the gate checkpoint fails, the report has no
 * checkpoint, issue or panel entry behind the gate: the scanner read the page
 * that blocked it, not the site. This holds also for an `incomplete` outcome.
 */
export const AccessGateV4 = Schema.Struct({
  passed: Schema.NullOr(Schema.Boolean),
  checkpoint: Schema.NullOr(CheckpointV4),
  /** What stopped the scanner; `null` unless the gate failed. */
  blocker: Schema.NullOr(AccessBlockerV4),
  /** The one remedy; `null` unless the gate failed. */
  remedy: Schema.NullOr(AccessRemedyV4),
  /** `null` unless the gate failed. */
  robots_policy: Schema.NullOr(RobotsPolicyV4),
});

export const ScoreImpactV4 = Schema.NullOr(
  Schema.Struct({
    score_before: percent,
    score_after: percent,
    score_delta: percent,
    exact_score_delta: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  }),
).annotate({ description: "Null when the headline is unavailable." });

export const IssueV4 = Schema.Struct({
  checkpoint_id: stableId,
  legacy_ids: Schema.Array(Schema.String),
  category: HeadlineCategoryId,
  name: Schema.String,
  status: Schema.Literals(["fail", "partial"]),
  priority: Schema.Literals(["high", "medium"]),
  potential_gain: points,
  score_impact: ScoreImpactV4,
  recommendation: Schema.NullOr(Schema.String),
  evidence: Schema.NullOr(Schema.String),
  references: Schema.Array(Reference),
  stage: Stage,
  strength: Schema.NullOr(Schema.Literals(["MUST", "SHOULD", "MAY"])),
  fix: Fix,
  verify: Verify,
});

export const ProfileV4 = Schema.Struct({
  score: Schema.NullOr(percent),
  grade: Schema.NullOr(GradeV4),
  state: CategoryState,
});

export const GradeBand = Schema.Struct({ grade: GradeV4, min_score: percent });

/** Report contract 4.0. */
export const ReportV4 = Schema.Struct({
  schema_version: Schema.Literal("4"),
  contract_version: Schema.Literal("4.0"),
  id: Schema.String.annotate({ format: "uuid" }),
  domain: Schema.String.check(Schema.isMinLength(1)),
  status: Schema.Literals(["pending", "running", "completed", "failed", "canceled"]),
  methodology_version: Schema.String.check(Schema.isMinLength(1)),
  outcome: OutcomeV4,
  overall_score: Schema.NullOr(percent),
  letter_grade: Schema.NullOr(GradeV4),
  grade_bands: Schema.Array(GradeBand),
  access_gate: AccessGateV4,
  categories: Schema.Array(HeadlineCategoryV4),
  panels: Schema.Array(PanelV4),
  issues: Schema.Array(IssueV4),
  profiles: Schema.Struct({
    ai_search_visibility: ProfileV4,
    browser_agent_usability: ProfileV4,
    api_tool_readiness: ProfileV4,
  }),
  surfaces: Surfaces,
  access_blockers: Schema.Array(AccessBlocker),
  stage_summary: Schema.optionalKey(StageSummary),
  spec_alignment: Schema.optionalKey(SpecAlignment),
  ar_assessment: Schema.optionalKey(ArAssessment),
  scanned_at: Schema.NullOr(Schema.String).annotate({ format: "date-time" }),
  report_url: Schema.String.check(Schema.isPattern(/^\//)),
  snapshot_url: Schema.String.check(Schema.isPattern(/^\//)),
});
export type ReportV4 = typeof ReportV4.Type;

/** One row of the rankings and the compare page, with the methodology version of its scan. */
export const RankingRowV4 = Schema.Struct({
  domain: Schema.String,
  methodology_version: Schema.String,
  outcome_status: Schema.Literals(["scored", "not_measurable", "incomplete"]),
  overall_score: Schema.NullOr(percent),
  letter_grade: Schema.NullOr(GradeV4),
  /** `null` for a scan that is not scored, or that is under another version than the ranking. */
  rank: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  scanned_at: Schema.String.annotate({ format: "date-time" }),
});
