/**
 * The view model of the compare page (`/:locale/compare[/:a[/:b]]`). The API
 * Worker builds it (`compare-build.ts`); the web app decodes it on the
 * server and renders it. Port of the assigns of `CompareLive`.
 *
 * The labels, the checkpoint names and the checkpoint details are already in
 * the locale of the request. Text from scanned sites (domains, details,
 * provider names) is data: the page renders it as text.
 *
 * The browser imports the types of this module only (`import type`).
 */
import * as Schema from "effect/Schema";
import { GradeOption } from "./model.ts";

const Int = Schema.Int;
const NullableString = Schema.NullOr(Schema.String);

/** The form state: the two inputs and the error of each field. */
export const CompareSelect = Schema.Struct({
  state: Schema.Literal("select"),
  domainA: Schema.String,
  domainB: Schema.String,
  errorA: NullableString,
  errorB: NullableString,
});
export type CompareSelect = typeof CompareSelect.Type;

export const SideStatus = Schema.Literals([
  "none",
  "pending",
  "running",
  "completed",
  "failed",
  "canceled",
]);
export type SideStatus = typeof SideStatus.Type;

/** Two valid domains, at least one without a completed latest scan. */
export const ComparePending = Schema.Struct({
  state: Schema.Literal("pending"),
  a: Schema.Struct({ domain: Schema.String, status: SideStatus }),
  b: Schema.Struct({ domain: Schema.String, status: SideStatus }),
});
export type ComparePending = typeof ComparePending.Type;

export const CheckpointSide = Schema.Struct({
  status: Schema.Literals(["pass", "partial", "fail", "skip", "not_measured"]),
  score: Schema.NullOr(Schema.Finite),
  maxScore: Schema.NullOr(Schema.Finite),
  details: NullableString,
  /** The bot protection caveat of a failed or partial checkpoint. */
  caveat: NullableString,
});
export type CheckpointSide = typeof CheckpointSide.Type;

export const CheckpointChip = Schema.Struct({
  stage: NullableString,
  strength: NullableString,
  strengthSource: NullableString,
  evidenceType: NullableString,
  arPracticeIds: Schema.Array(Schema.String),
  detailPath: Schema.String,
  failRate: Schema.NullOr(Schema.Finite),
});
export type CheckpointChip = typeof CheckpointChip.Type;

export const CheckpointPair = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  chip: Schema.NullOr(CheckpointChip),
  a: Schema.NullOr(CheckpointSide),
  b: Schema.NullOr(CheckpointSide),
});
export type CheckpointPair = typeof CheckpointPair.Type;

export const CategoryPair = Schema.Struct({
  id: Schema.String,
  slug: Schema.String,
  label: Schema.String,
  weight: Int,
  a: Schema.NullOr(Int),
  b: Schema.NullOr(Int),
  checkpoints: Schema.Array(CheckpointPair),
});
export type CategoryPair = typeof CategoryPair.Type;

/** A segment of the gauge and an axis of the radar chart. */
export const Segment = Schema.Struct({
  label: Schema.String,
  value: Int,
  weight: Int,
  color: Schema.String,
  target: Schema.String,
});
export type Segment = typeof Segment.Type;

/*
 * The values of report contract 4.0 (`@isagentready/report/next/report-v4`). A package does not
 * import the report package, so the model repeats them. The API Worker builds each value from
 * a report, so its type check fails when the contract adds a value.
 */
const HeadlineCategoryId = Schema.Literals([
  "access_discovery",
  "readable_content",
  "interaction",
  "agent_interfaces",
]);
const CategoryState = Schema.Literals(["scored", "not_applicable", "unavailable"]);
const UnavailableReason = Schema.Literals([
  "access_challenge",
  "access_blocked",
  "access_error",
  "checker_failed",
  "contract_violation",
  "not_measured",
  "no_applicable_evidence",
]);
const GradeV4 = Schema.Literals(["A", "B", "C", "D", "F"]);

/**
 * A headline category of a report of contract 4.0 and its part of the score. The fields have
 * the names of the scan report view, so the compare page and the scan page render them with
 * the same code.
 */
export const CompositionCategory = Schema.Struct({
  id: HeadlineCategoryId,
  /** The step of the agent journey that the category belongs to. */
  step: Schema.Literals(["find", "read", "act"]),
  label: Schema.String,
  weight: Int,
  state: CategoryState,
  unavailable_reason: Schema.NullOr(UnavailableReason),
  percentage: Schema.NullOr(Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  grade: Schema.NullOr(GradeV4),
  /** The part of the headline score that the category holds, from 0 to 100. */
  share: Schema.NullOr(Schema.Finite),
  /** The points of the headline score that the category loses, to one decimal. */
  points_lost: Schema.NullOr(Schema.Finite),
});
export type CompositionCategory = typeof CompositionCategory.Type;

export const SideResult = Schema.Struct({
  outcome: Schema.optionalKey(Schema.Literals(["scored", "incomplete", "not_measurable"])),
  outcomeReason: Schema.optionalKey(NullableString),
  domain: Schema.String,
  score: Schema.NullOr(Int),
  grade: NullableString,
  methodologyVersion: NullableString,
  /** The provider of the detected bot protection, or `null`. */
  waf: NullableString,
  /** The scored categories that the gauge can show. */
  segments: Schema.Array(Segment),
  stages: Schema.Array(Schema.Struct({ stage: Schema.String, status: Schema.String })),
  /**
   * How the headline score of a side of contract 4.0 is built, in journey order. Absent for an
   * earlier contract and for a comparison across methodology versions.
   */
  composition: Schema.optionalKey(Schema.Array(CompositionCategory)),
  /** The completion time of the compared scan, in milliseconds since the epoch (UTC). */
  completedAt: Schema.optionalKey(Schema.NullOr(Int)),
  /** The place in the rankings. Absent when the compared scan is not the ranked one. */
  position: Schema.optionalKey(Schema.Struct({ rank: Int, total: Int })),
  /**
   * The id of the compared scan. The page links to its snapshot report, which a later scan does
   * not change. Absent for an earlier contract.
   */
  scanId: Schema.optionalKey(
    Schema.String.check(
      Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
    ),
  ),
});
export type SideResult = typeof SideResult.Type;

export const ProfileState = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("score"), score: Int }),
  Schema.Struct({ kind: Schema.Literal("not_applicable") }),
  Schema.Struct({ kind: Schema.Literal("not_available") }),
]);
export type ProfileState = typeof ProfileState.Type;

export const ProfilePair = Schema.Struct({
  label: Schema.String,
  a: ProfileState,
  b: ProfileState,
});
export type ProfilePair = typeof ProfilePair.Type;

export const CompareResult = Schema.Struct({
  state: Schema.Literal("compare"),
  a: SideResult,
  b: SideResult,
  comparable: Schema.Boolean,
  reason: Schema.NullOr(
    Schema.Literals([
      "methodology_unavailable",
      "methodology_changed",
      "score_unavailable",
      "evidence_unavailable",
    ]),
  ),
  /** The score bands of a contract 4.0 comparison. Earlier scans use their historical bands. */
  bands: Schema.optionalKey(Schema.Array(GradeOption)),
  /** The shared methodology version of a comparable pair, else `null`. */
  methodologyVersion: NullableString,
  wins: Schema.Struct({ a: Int, b: Int, tied: Int }),
  categories: Schema.Array(CategoryPair),
  profiles: Schema.Array(ProfilePair),
});
export type CompareResult = typeof CompareResult.Type;

export const CompareView = Schema.Union([CompareSelect, ComparePending, CompareResult]);
export type CompareView = typeof CompareView.Type;
