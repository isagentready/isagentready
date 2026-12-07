import * as Schema from "effect/Schema";
import { scanResultOpenApi, reportV4OpenApi } from "@isagentready/report/openapi";
import { open, OpenObject, rawJsonSchema } from "../jsonSchema.ts";

/** A shape that several schemas of the contract share. */
export const ActShape = Schema.Struct({
  fail: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  partial: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  pass: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  skip: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

/** A shape that several schemas of the contract share. */
export const RatesShape = Schema.Struct({
  fail: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  partial: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  pass: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  skip: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
});

/** A shape that several schemas of the contract share. */
export const AggregateShape = Schema.NullOr(
  Schema.Struct({
    benchmark_version: Schema.String,
    denominator: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    rates: RatesShape,
    source_url: Schema.String,
  }),
).annotate({
  description:
    "Rates from the latest published benchmark snapshot. Null when the snapshot has no row.",
});

/** A shape that several schemas of the contract share. */
export const ModeShape = Schema.Literals(["always", "detected_surface", "conditional"]);

/** A shape that several schemas of the contract share. */
export const ApplicabilityShape = Schema.Struct({
  condition: Schema.NullOr(Schema.String),
  mode: ModeShape,
  surfaces: Schema.Array(Schema.String),
});

/** A shape that several schemas of the contract share. */
export const ArPracticeIdsShape = Schema.Array(
  Schema.String.check(Schema.isPattern(new RegExp("^AR-(FIND|READ|ACT)-[0-9]{2}$", "u"))),
);

/** A shape that several schemas of the contract share. */
export const ArStrengthsShape = Schema.Record(
  Schema.String,
  Schema.Literals(["MUST", "SHOULD", "MAY"]),
);

/** A shape that several schemas of the contract share. */
export const CategoryShape = Schema.Literals([
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
  "training_exposure",
]);

/** A shape that several schemas of the contract share. */
export const CompletenessShape = Schema.Literals([
  "complete",
  "incomplete",
  "not_applicable",
  "legacy_unknown",
]);

/** A shape that several schemas of the contract share. */
export const MeasuredCoverageShape = Schema.Struct({
  applicable_points: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  earned_points: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

/** A shape that several schemas of the contract share. */
export const EmergingShape = Schema.Struct({
  applicable: Schema.Boolean,
  applicable_max_score: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  applicable_score: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  complete: Schema.optionalKey(Schema.Boolean),
  duplicate_categories: Schema.optionalKey(Schema.Array(Schema.String)),
  expected_categories: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  failed_categories: Schema.optionalKey(Schema.Array(Schema.String)),
  invalid_checkpoints: Schema.optionalKey(Schema.Array(OpenObject)),
  letter_grade: Schema.NullOr(Schema.String),
  max_score: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  measured_categories: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  measured_coverage: Schema.optionalKey(MeasuredCoverageShape),
  missing_categories: Schema.optionalKey(Schema.Array(Schema.String)),
  score: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  unexpected_categories: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** A shape that several schemas of the contract share. */
export const EvidenceSourceShape = Schema.NullOr(
  Schema.Struct({
    title: Schema.String,
    url: Schema.String,
  }),
);

/** A shape that several schemas of the contract share. */
export const EvidenceTierShape = Schema.NullOr(
  Schema.Literals(["standard", "supported", "emerging", "experimental"]),
);

/** A shape that several schemas of the contract share. */
export const EvidenceTypeShape = Schema.Literals([
  "measured_study",
  "scanner_data",
  "recommendation",
]);

/** A shape that several schemas of the contract share. */
export const ReasonCodeShape = Schema.String.annotate({
  description: "Snake case reason. The value is unspecified until the checker sets one.",
});

/** A shape that several schemas of the contract share. */
export const FailureShape = Schema.NullOr(
  Schema.Struct({
    expected: Schema.NullOr(Schema.String),
    message: Schema.NullOr(Schema.String),
    observed: open(Schema.Record(Schema.String, Schema.Unknown), true),
    reason_code: ReasonCodeShape,
  }),
).annotate({ description: "Null when the status is pass or skip." });

/** A shape that several schemas of the contract share. */
export const SkillShape = Schema.Struct({
  anchor: Schema.String,
  name: Schema.String,
});

/** A shape that several schemas of the contract share. */
export const LanguageShape = Schema.NullOr(
  Schema.Literals(["json", "html", "nginx", "text", "markdown", "xml", "javascript"]),
);

/** A shape that several schemas of the contract share. */
export const StepsShape2 = Schema.Struct({
  action: Schema.String,
  code_example: Schema.NullOr(Schema.String),
  language: LanguageShape,
  order: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
});

/** A shape that several schemas of the contract share. */
export const StepsShape = Schema.Array(StepsShape2);

/** A shape that several schemas of the contract share. */
export const FixShape = Schema.Struct({
  skill: SkillShape,
  steps: StepsShape,
  summary: Schema.String,
});

/** A shape that several schemas of the contract share. */
export const GradeShape = Schema.NullOr(Schema.Literals(["F", "D", "C", "B", "A", "A+"]));

/** A shape that several schemas of the contract share. */
export const LifecycleShape = Schema.Struct({
  introduced: Schema.String,
  replaced_by: Schema.NullOr(Schema.String),
  retired: Schema.NullOr(Schema.String),
  revised: Schema.Array(Schema.String),
});

/** A shape that several schemas of the contract share. */
export const MaturityShape = Schema.NullOr(
  Schema.Literals(["essential", "recommended", "emerging"]),
);

/** A shape that several schemas of the contract share. */
export const ProfileApplicabilityShape2 = Schema.Literals([
  "ai_search_visibility",
  "browser_agent_usability",
  "api_tool_readiness",
  "agentic_commerce",
]);

/** A shape that several schemas of the contract share. */
export const ProfileApplicabilityShape = Schema.Array(ProfileApplicabilityShape2);

/** A shape that several schemas of the contract share. */
export const ReferencesShape2 = Schema.Struct({
  kind: Schema.Literals(["spec", "study", "guide"]),
  title: Schema.String,
  url: Schema.String,
});

/** A shape that several schemas of the contract share. */
export const ReferencesShape = Schema.Array(ReferencesShape2);

/** A shape that several schemas of the contract share. */
export const ReferencesShape4 = Schema.Struct({
  title: Schema.String.check(Schema.isMaxCodePoints(240)),
  url: Schema.String.check(Schema.isMaxCodePoints(2048)),
});

/** A shape that several schemas of the contract share. */
export const ReferencesShape3 = Schema.Array(ReferencesShape4);

/** A shape that several schemas of the contract share. */
export const StatusShape = Schema.Literals([
  "pending",
  "running",
  "completed",
  "failed",
  "canceled",
]);

/** A shape that several schemas of the contract share. */
export const StrengthShape = Schema.NullOr(Schema.Literals(["MUST", "SHOULD", "MAY"]));

/** A shape that several schemas of the contract share. */
export const StrengthSourceShape = Schema.NullOr(
  Schema.Literals(["agentready", "isagentready_policy"]),
);

/** A shape that several schemas of the contract share. */
export const CommandShape = Schema.NullOr(Schema.String).annotate({
  description:
    "Read-only shell check with curl and jq. Null when no shell check is possible. No client runs it automatically.",
});

/** A shape that several schemas of the contract share. */
export const VerifyShape = Schema.Struct({
  command: CommandShape,
  expect: Schema.NullOr(Schema.String),
  rescan: Schema.String,
});

/**
 * `GET /api/v1/scan/{domain}`: the v3 report with the fields of API v1. The
 * schema comes from `packages/report` (`scanResultOpenApi`), which also
 * builds the report.
 */
export const ScanResult = rawJsonSchema(scanResultOpenApi()).annotate({ identifier: "ScanResult" });

/** `200` of `GET /api/v2/scans/{domain}/report`: report contract 4.0. */
export const ScanReportV4 = rawJsonSchema(reportV4OpenApi()).annotate({
  identifier: "ScanReportV4",
});

export const BrowserTaskEvidence = open(
  Schema.Struct({
    task_key: Schema.String,
    objective: Schema.String,
    status: Schema.Literals(["pending", "running", "completed", "failed", "skipped"]),
    outcome: Schema.optionalKey(
      Schema.NullOr(Schema.Literals(["success", "partial", "failure", "not_applicable"])),
    ),
    protocol_path: Schema.optionalKey(Schema.NullOr(Schema.String)),
    evidence: Schema.optionalKey(OpenObject),
    failure_code: Schema.optionalKey(Schema.NullOr(Schema.String)),
    probe_version: Schema.String,
    experimental: Schema.Literal(true),
    included_in_score: Schema.Literal(false),
  }),
).annotate({ identifier: "BrowserTaskEvidence" });

export const Checkpoint = open(
  Schema.Struct({
    id: Schema.optionalKey(
      Schema.String.annotate({ description: "Checkpoint ID (e.g., '1.1', '4.3')" }),
    ),
    name: Schema.optionalKey(Schema.String.annotate({ description: "Checkpoint name" })),
    status: Schema.optionalKey(Schema.Literals(["pass", "partial", "fail", "skip"])),
    score: Schema.optionalKey(Schema.Int.annotate({ description: "Points scored" })),
    max_score: Schema.optionalKey(Schema.Int.annotate({ description: "Maximum possible points" })),
    evidence_tier: Schema.optionalKey(
      Schema.NullOr(
        Schema.Literals(["standard", "supported", "emerging", "experimental"]),
      ).annotate({ description: "Evidence maturity for this methodology version" }),
    ),
    profile_applicability: Schema.optionalKey(ProfileApplicabilityShape),
    details: Schema.optionalKey(
      Schema.String.annotate({ description: "What was found or not found" }),
    ),
    recommendation: Schema.optionalKey(
      Schema.String.annotate({ description: "Actionable recommendation for improvement" }),
    ),
    why: Schema.optionalKey(Schema.String.annotate({ description: "Why this checkpoint matters" })),
    code_example: Schema.optionalKey(
      Schema.String.annotate({ description: "Example code to implement the recommendation" }),
    ),
    references: Schema.optionalKey(
      Schema.Array(ReferencesShape4).annotate({
        description: "Public references supporting the checkpoint",
      }),
    ),
    score_role: Schema.optionalKey(
      Schema.NullOr(Schema.String).annotate({
        description: "Role of this checkpoint in the stored methodology",
      }),
    ),
    surface_applicability: Schema.optionalKey(
      Schema.Array(Schema.String).annotate({
        description: "Detected surfaces to which this checkpoint applies",
      }),
    ),
    applicable: Schema.optionalKey(Schema.Boolean),
  }),
).annotate({ identifier: "Checkpoint" });

export const Category = open(
  Schema.Struct({
    id: Schema.optionalKey(
      Schema.String.annotate({ description: "Canonical category identifier" }),
    ),
    category: Schema.optionalKey(
      Schema.Literals([
        "discovery",
        "structured_data",
        "semantics",
        "agent_protocols",
        "security",
      ]).annotate({ description: "Category identifier" }),
    ),
    label: Schema.optionalKey(
      Schema.String.annotate({ description: "Human-readable category name" }),
    ),
    score: Schema.optionalKey(Schema.Int.annotate({ description: "Points scored" })),
    max_score: Schema.optionalKey(Schema.Int.annotate({ description: "Maximum possible points" })),
    percentage: Schema.optionalKey(
      Schema.Int.annotate({ description: "Canonical percentage score for this category" }).check(
        Schema.isBetween({ minimum: 0, maximum: 100 }),
      ),
    ),
    weight: Schema.optionalKey(
      Schema.Int.annotate({ description: "Category weight as percentage (e.g., 30 for 30%)" }),
    ),
    checkpoints: Schema.optionalKey(Schema.Array(Checkpoint)),
  }),
).annotate({ identifier: "Category" });

export const ProfileResult = Schema.Struct({
  score: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  grade: GradeShape,
  applicable: Schema.Boolean,
  completeness: CompletenessShape,
}).annotate({ identifier: "ProfileResult" });

export const ProfileResults = Schema.Struct({
  ai_search_visibility: ProfileResult,
  browser_agent_usability: ProfileResult,
  api_tool_readiness: ProfileResult,
  agentic_commerce: ProfileResult,
}).annotate({ identifier: "ProfileResults" });

export const ScanPending = open(
  Schema.Struct({
    id: Schema.optionalKey(Schema.String.annotate({ format: "uuid" })),
    domain: Schema.optionalKey(Schema.String),
    status: Schema.optionalKey(Schema.Literals(["pending", "running"])),
    methodology_version: Schema.optionalKey(Schema.String),
    profiles: Schema.optionalKey(
      Schema.NullOr(ProfileResults).annotate({
        description: "Profile snapshot is populated only when the scan completes",
        "x-ref-type": "object",
      }),
    ),
    retry_after: Schema.optionalKey(
      Schema.Int.annotate({
        description: "Seconds to wait before the next poll. Equal to the Retry-After header.",
      }).check(Schema.isGreaterThanOrEqualTo(1)),
    ),
    message: Schema.optionalKey(Schema.String),
  }),
).annotate({ identifier: "ScanPending" });

export const CrawlerSnapshotProvenance = open(
  Schema.Struct({
    id: Schema.String.annotate({ format: "uuid" }),
    source_url: Schema.String.annotate({ format: "uri" }),
    provider_creation_time: Schema.String.annotate({ format: "date-time" }),
    fetched_at: Schema.String.annotate({ format: "date-time" }),
    content_sha256: Schema.String.check(Schema.isPattern(new RegExp("^[0-9a-f]{64}$", "u"))),
    verification_basis: Schema.Literal("matched_provider_published_range_snapshot"),
  }),
).annotate({ identifier: "CrawlerSnapshotProvenance" });
