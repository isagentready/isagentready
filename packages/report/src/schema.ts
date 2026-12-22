/**
 * The public report contract as `Schema` definitions: report v2 (the
 * interactive views and the v1 ranking profiles) and report v3 with
 * contract version 3.2 (API, MCP, A2A, scan page, Markdown, PDF, compare).
 *
 * Port of the hand-written JSON Schemas of `PublicReport.output_schema_v2/0`,
 * `output_schema_v3/0` and `PublicReport.ContractSchema`. `json-schema.ts`
 * publishes these definitions in the same JSON Schema form, so the type, the
 * decoder and the published contract come from one definition.
 *
 * Field order follows the `required` lists of Elixir. Optional fields (the
 * contract fields of 3.2) come after them.
 */
import * as Schema from "effect/Schema";

/** `contract_version` of the v3 report. */
export const contractVersion = "3.2";

const maxReferenceTitleBytes = 240;
const maxReferenceUrlBytes = 2048;

const string = Schema.String;
const nullableString = Schema.NullOr(Schema.String);
const stringList = Schema.Array(Schema.String);
const nonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const percent = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
const openObject = Schema.Record(Schema.String, Schema.Unknown);
const constant = <const L extends string | number | boolean>(value: L) => Schema.Literal(value);
const dateTime = Schema.NullOr(Schema.String).annotate({ format: "date-time" });

// ── Shared enumerations ─────────────────────────────────────────────────

export const Stage = Schema.Literals(["find", "read", "act"]);
export type Stage = typeof Stage.Type;
export const CheckpointStatus = Schema.Literals(["pass", "partial", "fail", "skip"]);
export type CheckpointStatus = typeof CheckpointStatus.Type;
export const Grade = Schema.Literals(["F", "D", "C", "B", "A", "A+"]);
export type Grade = typeof Grade.Type;
const strength = Schema.NullOr(Schema.Literals(["MUST", "SHOULD", "MAY"]));
export const EvidenceType = Schema.Literals(["measured_study", "scanner_data", "recommendation"]);
const evidenceTypes = EvidenceType;
export const ArMapping = Schema.Literals(["full", "partial", "none"]);
const arMapping = ArMapping;
const catalogCategories = Schema.Literals([
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
  "training_exposure",
]);
/** `@languages` of `ContractSchema`: `[nil | languages]`, so `null` comes first. */
const languages = Schema.Union([
  Schema.Null,
  Schema.Literals(["json", "html", "nginx", "text", "markdown", "xml", "javascript"]),
]);
const stableId = Schema.String.check(Schema.isPattern(/^ia\.[a-z0-9-]+$/));
const arIds = Schema.Array(Schema.String.check(Schema.isPattern(/^AR-(FIND|READ|ACT)-[0-9]{2}$/)));
const strengthSource = Schema.NullOr(Schema.Literals(["agentready", "isagentready_policy"]));
const arStrengths = Schema.Record(Schema.String, Schema.Literals(["MUST", "SHOULD", "MAY"]));
const evidenceTier = Schema.NullOr(
  Schema.Literals(["standard", "supported", "emerging", "experimental"]),
);

// ── Contract fields (ContractSchema) ────────────────────────────────────

export const FixStep = Schema.Struct({
  order: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  action: string,
  code_example: nullableString,
  language: languages,
});
export type FixStep = typeof FixStep.Type;

export const Fix = Schema.Struct({
  summary: string,
  steps: Schema.Array(FixStep),
  skill: Schema.Struct({ name: string, anchor: string }),
});
export type Fix = typeof Fix.Type;

export const Verify = Schema.Struct({
  command: Schema.NullOr(Schema.String).annotate({
    description:
      "Read-only shell check with curl and jq. Null when no shell check is possible. No client runs it automatically.",
  }),
  expect: nullableString,
  rescan: string,
});
export type Verify = typeof Verify.Type;

export const Failure = Schema.NullOr(
  Schema.Struct({
    reason_code: Schema.String.annotate({
      description: "Snake case reason. The value is unspecified until the checker sets one.",
    }),
    message: nullableString,
    observed: openObject,
    expected: nullableString,
  }),
).annotate({ description: "Null when the status is pass or skip." });
export type Failure = typeof Failure.Type;

const rate = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

export const Aggregate = Schema.NullOr(
  Schema.Struct({
    benchmark_version: string,
    denominator: nonNegativeInt,
    rates: Schema.Struct({ pass: rate, partial: rate, fail: rate, skip: rate }),
    source_url: string,
  }),
).annotate({
  description:
    "Rates from the latest published benchmark snapshot. Null when the snapshot has no row.",
});
export type Aggregate = typeof Aggregate.Type;

export const Lifecycle = Schema.Struct({
  introduced: string,
  revised: stringList,
  retired: nullableString,
  replaced_by: nullableString,
});
export type Lifecycle = typeof Lifecycle.Type;

const definitionReference = Schema.Struct({
  title: string,
  url: string,
  kind: Schema.Literals(["spec", "study", "guide"]),
});

const applicability = Schema.Struct({
  mode: Schema.Literals(["always", "detected_surface", "conditional"]),
  surfaces: stringList,
  condition: nullableString,
});

const evidenceSource = Schema.NullOr(Schema.Struct({ title: string, url: string }));

const definitionI18n = Schema.Struct({
  nl: Schema.Struct({
    name: string,
    why: string,
    fix_summary: string,
    steps: stringList,
    verify_expect: nullableString,
  }),
});

/** `ContractSchema.definition/0`: one checkpoint definition with the optional aggregate. */
export const CheckpointDefinition = Schema.Struct({
  id: stableId,
  legacy_id: string,
  ar_practice_ids: arIds,
  ar_mapping: arMapping,
  name: string,
  category: catalogCategories,
  stage: Stage,
  strength,
  evidence_type: evidenceTypes,
  evidence_source: evidenceSource,
  evidence_tier: evidenceTier,
  score_role: Schema.Literals(["core", "bonus", "informational"]),
  scope: Schema.optionalKey(
    Schema.Literals(["page", "origin", "site"]).annotate({
      description:
        "What the checkpoint judges: the scanned page, a fixed location of the origin or a DNS record, or a fact about the site. Absent before methodology 2027-01 and for a retired checkpoint.",
    }),
  ),
  maturity: Schema.NullOr(Schema.Literals(["essential", "recommended", "emerging"])),
  profiles: stringList,
  applicability,
  why: string,
  references: Schema.Array(definitionReference),
  fix: Fix,
  verify: Verify,
  lifecycle: Lifecycle,
  i18n: definitionI18n,
  methodology_version: string,
  detail_url: string,
  strength_source: Schema.optionalKey(strengthSource),
  ar_strengths: Schema.optionalKey(arStrengths),
  expected: Schema.optionalKey(nullableString),
  aggregate: Schema.optionalKey(Aggregate),
});

/** `ContractSchema.result_schema/0`: a definition plus the scan outcome, without `i18n`. */
export const CheckpointResult = Schema.Struct({
  id: stableId,
  legacy_id: string,
  stage: Stage,
  strength,
  fix: Fix,
  verify: Verify,
  status: CheckpointStatus,
  score: nonNegativeInt,
  max_score: nonNegativeInt,
  applicable: Schema.Boolean,
  failure: Failure,
  aggregate: Aggregate,
  ar_practice_ids: Schema.optionalKey(arIds),
  ar_mapping: Schema.optionalKey(arMapping),
  name: Schema.optionalKey(string),
  category: Schema.optionalKey(catalogCategories),
  strength_source: Schema.optionalKey(strengthSource),
  ar_strengths: Schema.optionalKey(arStrengths),
  evidence_type: Schema.optionalKey(evidenceTypes),
  evidence_source: Schema.optionalKey(evidenceSource),
  evidence_tier: Schema.optionalKey(evidenceTier),
  score_role: Schema.optionalKey(Schema.Literals(["core", "bonus", "informational"])),
  maturity: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(["essential", "recommended", "emerging"])),
  ),
  profiles: Schema.optionalKey(stringList),
  applicability: Schema.optionalKey(applicability),
  why: Schema.optionalKey(string),
  references: Schema.optionalKey(Schema.Array(definitionReference)),
  lifecycle: Schema.optionalKey(Lifecycle),
  expected: Schema.optionalKey(nullableString),
  methodology_version: Schema.optionalKey(string),
  detail_url: Schema.optionalKey(string),
  score_impact: Schema.optionalKey(Schema.NullOr(openObject)),
  priority: Schema.optionalKey(nullableString),
});
export type CheckpointResult = typeof CheckpointResult.Type;

const contractFieldsOfCheckpoint = {
  checkpoint_id: Schema.optionalKey(stableId),
  legacy_id: Schema.optionalKey(string),
  ar_practice_ids: Schema.optionalKey(arIds),
  ar_mapping: Schema.optionalKey(arMapping),
  stage: Schema.optionalKey(Stage),
  strength: Schema.optionalKey(strength),
  strength_source: Schema.optionalKey(strengthSource),
  ar_strengths: Schema.optionalKey(arStrengths),
  evidence_type: Schema.optionalKey(evidenceTypes),
  fix: Schema.optionalKey(Fix),
  verify: Schema.optionalKey(Verify),
  failure: Schema.optionalKey(Failure),
  aggregate: Schema.optionalKey(Aggregate),
  lifecycle: Schema.optionalKey(Lifecycle),
  detail_url: Schema.optionalKey(string),
  methodology_version: Schema.optionalKey(string),
  contract: Schema.optionalKey(
    CheckpointResult.annotate({
      description: "The full definition plus the outcome. Present with include=contract only.",
    }),
  ),
};

const contractFieldsOfIssue = {
  checkpoint_id: Schema.optionalKey(stableId),
  ar_practice_ids: Schema.optionalKey(arIds),
  stage: Schema.optionalKey(Stage),
  strength: Schema.optionalKey(strength),
  strength_source: Schema.optionalKey(strengthSource),
  ar_strengths: Schema.optionalKey(arStrengths),
  fix: Schema.optionalKey(Fix),
  verify: Schema.optionalKey(Verify),
};

const statusCounts = Schema.Struct({
  pass: nonNegativeInt,
  partial: nonNegativeInt,
  fail: nonNegativeInt,
  skip: nonNegativeInt,
});

export const StageSummary = Schema.Struct({
  find: statusCounts,
  read: statusCounts,
  act: statusCounts,
}).annotate({
  description:
    "Checkpoint status counts per stage. A checkpoint that does not apply counts as skip.",
});
export type StageSummary = typeof StageSummary.Type;

export const SpecAlignment = Schema.Struct({
  agentready_spec: string,
  url: string,
  license: string,
  methodology_version: string,
  methodology_url: string,
  scoring_url: string,
  checkpoints_url: string,
  changelog_url: string,
});
export type SpecAlignment = typeof SpecAlignment.Type;

export const PracticeCheck = Schema.Struct({
  checkpoint_id: stableId,
  status: Schema.Literals(["pass", "partial", "fail", "skip", "unverified"]),
  evidence_basis: Schema.optionalKey(Schema.Literals(["checkpoint_outcome", "discovery_links"])),
  observed: Schema.optionalKey(openObject),
});
export type PracticeCheck = typeof PracticeCheck.Type;

export const PracticeAssessment = Schema.Struct({
  id: string,
  stage: Stage,
  strength,
  verification_status: Schema.Literals(["not_verified"]),
  prerequisite_status: Schema.Literals(["not_applicable", "not_verified"]),
  coverage: Schema.Literals(["partial"]),
  scope: string,
  limitations: string,
  checks: Schema.Array(PracticeCheck),
  failed_checkpoint_ids: stringList,
  partial_checkpoint_ids: stringList,
  unverified_checkpoint_ids: stringList,
});
export type PracticeAssessment = typeof PracticeAssessment.Type;

export const ArAssessment = Schema.Struct({
  conformance: Schema.Literals(["not_verified"]),
  methodology_version: nullableString,
  evidence_scope: Schema.Literals(["bounded_scan", "historical_scan"]),
  stage_order: Schema.Array(Stage),
  act_applicability: Schema.Literals(["unknown"]),
  interpretation: string,
  practices: Schema.Array(PracticeAssessment),
});
export type ArAssessment = typeof ArAssessment.Type;

// ── Report parts ────────────────────────────────────────────────────────

export const Reference = Schema.Struct({
  title: Schema.String.check(Schema.isMaxLength(maxReferenceTitleBytes)),
  url: Schema.String.check(Schema.isMaxLength(maxReferenceUrlBytes)),
});
export type Reference = typeof Reference.Type;

export const ScoreImpact = Schema.Struct({
  score_before: percent,
  score_after: percent,
  score_delta: percent,
  exact_score_delta: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
});
export type ScoreImpact = typeof ScoreImpact.Type;

export const AccessBlocker = Schema.Struct({ kind: string, provider: string, title: string });
export type AccessBlocker = typeof AccessBlocker.Type;

const scoreRole = Schema.Literals(["core", "bonus", "informational"]);

const issueFields = {
  id: string,
  category: string,
  name: string,
  status: Schema.Literals(["fail", "partial"]),
  priority: Schema.Literals(["high", "medium"]),
  score_role: scoreRole,
  maturity: Schema.Literals(["essential", "recommended", "emerging"]),
  access_blocker: constant(false),
  potential_gain: nonNegativeInt,
  score_impact: ScoreImpact,
  recommendation: nullableString,
  evidence: nullableString,
  references: Schema.Array(Reference),
};

export const IssueV2 = Schema.Struct(issueFields);
export type IssueV2 = typeof IssueV2.Type;
export const IssueV3 = Schema.Struct({ ...issueFields, ...contractFieldsOfIssue });
export type IssueV3 = typeof IssueV3.Type;

const checkpointFields = {
  id: string,
  name: string,
  status: CheckpointStatus,
  score: nonNegativeInt,
  max_score: nonNegativeInt,
  details: nullableString,
  recommendation: nullableString,
  why: nullableString,
  references: Schema.Array(Reference),
  evidence_tier: evidenceTier,
  score_role: Schema.NullOr(scoreRole),
  applicable: Schema.Boolean,
  surface_applicability: stringList,
};

export const CheckpointV2 = Schema.Struct(checkpointFields);
export type CheckpointV2 = typeof CheckpointV2.Type;
export const CheckpointV3 = Schema.Struct({ ...checkpointFields, ...contractFieldsOfCheckpoint });
export type CheckpointV3 = typeof CheckpointV3.Type;

const categoryFieldsV2 = {
  id: string,
  label: nullableString,
  score: nonNegativeInt,
  max_score: nonNegativeInt,
  percentage: percent,
  weight: percent,
  applicable_score: nonNegativeInt,
  applicable_max_score: nonNegativeInt,
  applicable: Schema.Boolean,
  checkpoints: Schema.Array(CheckpointV2),
};

export const CategoryV2 = Schema.Struct(categoryFieldsV2);
export type CategoryV2 = typeof CategoryV2.Type;

export const CategoryV3 = Schema.Struct({
  ...categoryFieldsV2,
  score: Schema.NullOr(nonNegativeInt),
  percentage: Schema.NullOr(percent),
  applicable_score: Schema.NullOr(nonNegativeInt),
  checkpoints: Schema.Array(CheckpointV3),
  grade: Schema.NullOr(Grade),
  available: Schema.Boolean,
  completeness: Schema.Literals(["complete", "incomplete"]),
});
export type CategoryV3 = typeof CategoryV3.Type;

const componentFields = {
  score: Schema.NullOr(percent),
  max_score: percent,
  letter_grade: nullableString,
  applicable_score: nonNegativeInt,
  applicable_max_score: nonNegativeInt,
  applicable: Schema.Boolean,
};

export const ScoreComponentV2 = Schema.Struct(componentFields);
export type ScoreComponentV2 = typeof ScoreComponentV2.Type;

/** One entry of `invalid_checkpoints`. Elixir publishes it as `{"type": "object"}`. */
export const CheckpointDiagnostic = Schema.Record(Schema.String, Schema.Unknown).annotate({
  jsonBareObject: true,
});

export const ScoreComponentV3 = Schema.Struct({
  ...componentFields,
  applicable_score: Schema.NullOr(nonNegativeInt),
  complete: Schema.optionalKey(Schema.Boolean),
  measured_categories: Schema.optionalKey(nonNegativeInt),
  expected_categories: Schema.optionalKey(nonNegativeInt),
  failed_categories: Schema.optionalKey(stringList),
  missing_categories: Schema.optionalKey(stringList),
  duplicate_categories: Schema.optionalKey(stringList),
  unexpected_categories: Schema.optionalKey(stringList),
  invalid_checkpoints: Schema.optionalKey(Schema.Array(CheckpointDiagnostic)),
  measured_coverage: Schema.optionalKey(
    Schema.Struct({ earned_points: nonNegativeInt, applicable_points: nonNegativeInt }),
  ),
});
export type ScoreComponentV3 = typeof ScoreComponentV3.Type;

const breakdown = <S extends Schema.Top>(component: S) =>
  Schema.Struct({ stable_core: component, emerging: component, informational: component });

export const Surface = Schema.Literals(["website", "api", "auth", "mcp", "commerce"]);

export const Surfaces = Schema.Struct({
  detected: Schema.NullOr(Schema.Array(Surface).check(Schema.isUnique())),
  classification: openObject,
});
export type Surfaces = typeof Surfaces.Type;

const browserEvidenceFields = {
  task_key: string,
  objective: string,
  status: string,
  outcome: nullableString,
  protocol_path: nullableString,
  evidence: openObject,
  failure_code: nullableString,
  probe_version: string,
  started_at: dateTime,
  completed_at: dateTime,
  observed_at: dateTime,
  included_in_score: constant(false),
};

export const BrowserEvidenceV2 = Schema.Struct(browserEvidenceFields);
export type BrowserEvidenceV2 = typeof BrowserEvidenceV2.Type;
export const BrowserEvidenceV3 = Schema.Struct({
  ...browserEvidenceFields,
  experimental: constant(true),
});
export type BrowserEvidenceV3 = typeof BrowserEvidenceV3.Type;

export const BrowserJourneysV2 = Schema.Struct({
  included_in_score: constant(false),
  evidence: Schema.Array(BrowserEvidenceV2),
});
export type BrowserJourneysV2 = typeof BrowserJourneysV2.Type;
export const BrowserJourneysV3 = Schema.Struct({
  experimental: constant(true),
  included_in_score: constant(false),
  evidence: Schema.Array(BrowserEvidenceV3),
});
export type BrowserJourneysV3 = typeof BrowserJourneysV3.Type;

export const ScoreContext = Schema.Struct({
  scope: Schema.Literals(["applicable_stable_web_signals", "legacy_methodology_score"]),
  outcome_validation: constant("not_a_prediction_of_agent_task_success"),
  methodology_version: Schema.String.check(Schema.isMinLength(1)),
  detected_surfaces: Schema.NullOr(Schema.Array(Schema.String).check(Schema.isUnique())),
  completeness: Schema.Literals(["complete", "incomplete", "legacy_unknown"]),
  measured_coverage: Schema.NullOr(
    Schema.Struct({
      earned_points: Schema.NullOr(nonNegativeInt),
      applicable_points: Schema.NullOr(nonNegativeInt),
    }),
  ),
});
export type ScoreContext = typeof ScoreContext.Type;

export const ProfileResult = Schema.Struct({
  score: Schema.NullOr(percent),
  grade: nullableString,
  applicable: Schema.NullOr(Schema.Boolean),
  completeness: Schema.Literals(["complete", "incomplete", "not_applicable", "legacy_unknown"]),
});
export type ProfileResult = typeof ProfileResult.Type;

const trainingExposure = Schema.NullOr(openObject).annotate({
  description:
    "Informational AI training exposure evidence. This does not affect the readiness score.",
});

const reportFields = {
  id: Schema.String.annotate({ format: "uuid" }),
  domain: Schema.String.check(Schema.isMinLength(1)),
  status: Schema.Literals(["pending", "running", "completed", "failed", "canceled"]),
};

const urlPath = Schema.String.check(Schema.isPattern(/^\//));

/** `PublicReport.output_schema_v2/0`. */
export const ReportV2 = Schema.Struct({
  schema_version: constant("2"),
  ...reportFields,
  overall_score: percent,
  letter_grade: Grade,
  methodology_version: Schema.String.check(Schema.isMinLength(1)),
  score_breakdown: breakdown(ScoreComponentV2),
  surfaces: Surfaces,
  issues: Schema.Array(IssueV2),
  access_blockers: Schema.Array(AccessBlocker),
  categories: Schema.Array(CategoryV2),
  browser_journeys: BrowserJourneysV2,
  scanned_at: dateTime,
  report_url: urlPath,
  snapshot_url: urlPath,
  profiles: openObject,
  training_exposure: trainingExposure,
});
export type ReportV2 = typeof ReportV2.Type;

/** `PublicReport.output_schema_v3/0` with the contract fields of version 3.2. */
export const ReportV3 = Schema.Struct({
  schema_version: constant("3"),
  ...reportFields,
  overall_score: Schema.NullOr(percent),
  letter_grade: Schema.NullOr(Grade),
  methodology_version: Schema.String.check(Schema.isMinLength(1)),
  score_breakdown: breakdown(ScoreComponentV3),
  surfaces: Surfaces,
  issues: Schema.Array(IssueV3),
  access_blockers: Schema.Array(AccessBlocker),
  categories: Schema.Array(CategoryV3),
  browser_journeys: BrowserJourneysV3,
  scanned_at: dateTime,
  report_url: urlPath,
  snapshot_url: urlPath,
  score_context: ScoreContext,
  profiles: Schema.Record(Schema.String, ProfileResult),
  training_exposure: trainingExposure,
  contract_version: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Minor version of the v3 schema. schema_version stays 3. Version 3.2 adds conservative AR evidence and strength provenance.",
    }),
  ),
  stage_summary: Schema.optionalKey(StageSummary),
  spec_alignment: Schema.optionalKey(SpecAlignment),
  ar_assessment: Schema.optionalKey(ArAssessment),
});
export type ReportV3 = typeof ReportV3.Type;

// ── Catalog documents (ContractSchema) ──────────────────────────────────

/** `ContractSchema.checkpoint_list/0`: `GET /api/v2/checkpoints`. */
export const CheckpointList = Schema.Struct({
  methodology_version: string,
  count: nonNegativeInt,
  checkpoints: Schema.Array(CheckpointDefinition),
});

const changelogEntry = Schema.Struct({
  version: string,
  date: string,
  summary: string,
  introduced: Schema.Array(stableId),
  revised: Schema.Array(stableId),
  retired: Schema.Array(stableId),
  i18n: Schema.Struct({ nl: Schema.Struct({ summary: string }) }),
});

const arPractice = Schema.Struct({
  id: string,
  name: string,
  stage: Stage,
  strength: Schema.Literals(["MUST", "SHOULD", "MAY"]),
  evidence: Schema.Literals(["study", "scanner", "rec"]),
  stat: nullableString,
  url: string,
  checkpoint_ids: Schema.Array(stableId),
  i18n: Schema.Struct({ nl: Schema.Struct({ name: string, scope: string, limitations: string }) }),
  verification: Schema.optionalKey(
    Schema.Struct({
      coverage: Schema.Literal("partial").annotate({ jsonConstType: true }),
      scope: string,
      limitations: string,
    }),
  ),
});

/** `ContractSchema.methodology/0`: `GET /api/v2/methodology/:version`. */
export const MethodologyDocument = Schema.Struct({
  version: string,
  supported_versions: stringList,
  spec_alignment: Schema.Struct({ agentready_spec: string, url: string, license: string }),
  stages: Schema.Array(Schema.Struct({ id: Stage, name: string, summary: string })),
  strength_rule: string,
  evidence_types: Schema.Array(evidenceTypes),
  ar_practices: Schema.Array(arPractice),
  changelog: Schema.Array(changelogEntry),
  scoring: Schema.Struct({ href: string }),
  checkpoints: Schema.Array(CheckpointDefinition),
});

/** `ContractSchema.scoring/0`: `GET /api/v2/methodology/:version/scoring`. */
export const ScoringDocument = Schema.Struct({
  version: string,
  spec: Schema.Struct({ href: string }),
  category_weights: Schema.Record(
    Schema.String,
    Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  ).annotate({ description: "Weight per category as a fraction of 1." }),
  grade_bands: Schema.Array(Schema.Struct({ min_score: nonNegativeInt, grade: string })),
  score_roles: Schema.Record(Schema.String, string),
  checkpoints: Schema.Array(
    Schema.Struct({
      id: stableId,
      legacy_id: string,
      category: catalogCategories,
      max_score: Schema.NullOr(nonNegativeInt),
      score_role: string,
      evidence_tier: nullableString,
      maturity: nullableString,
    }),
  ),
});

/** `ContractSchema.changelog/0`: `GET /api/v2/methodology/changelog`. */
export const ChangelogDocument = Schema.Struct({
  current_version: string,
  versions: Schema.Array(changelogEntry),
});

/** `ContractSchema.checkpoint_stats/0`: the aggregate rates per checkpoint. */
export const CheckpointStats = Schema.Struct({
  methodology_version: string,
  benchmark_version: nullableString,
  source_url: nullableString,
  checkpoints: Schema.Array(
    Schema.Struct({
      checkpoint_id: stableId,
      legacy_id: string,
      name: string,
      stage: Stage,
      strength,
      aggregate: Aggregate,
    }),
  ),
});
