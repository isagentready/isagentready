import * as Schema from "effect/Schema";
import { open, OpenObject } from "../jsonSchema.ts";
import {
  DiscoverabilityAssociation,
  DiscoverabilityObservation,
  DiscoverabilityObservationTimelineMeta,
} from "./Discoverability.ts";
import { CrawlerSnapshotProvenance } from "./Scans.ts";

/** A shape that several schemas of the contract share. */
export const ProvenanceShape = Schema.Literals([
  "owner_uploaded_search_console_csv",
  "owner_uploaded_canonical_crawler_log",
]);

export const OutcomeImport = open(
  Schema.Struct({
    id: Schema.String.annotate({ format: "uuid" }),
    source_type: Schema.Literals(["search_console", "crawler_log"]),
    status: Schema.Literal("completed"),
    schema_version: Schema.Literal("1"),
    source_date_from: Schema.String.annotate({ format: "date" }),
    source_date_to: Schema.String.annotate({ format: "date" }),
    source_timezone: Schema.Literals(["America/Los_Angeles", "UTC"]),
    source_scope: OpenObject,
    accepted_rows: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    rejected_rows: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    unverified_rows: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    provenance: ProvenanceShape,
    retention_expires_at: Schema.String.annotate({ format: "date-time" }),
  }),
).annotate({ identifier: "OutcomeImport" });

export const OutcomeBatchSummary = open(
  Schema.Struct({
    id: Schema.String.annotate({ format: "uuid" }),
    source_type: Schema.Literals(["search_console", "crawler_log"]),
    date_from: Schema.String.annotate({ format: "date" }),
    date_to: Schema.String.annotate({ format: "date" }),
    source_timezone: Schema.Literals(["America/Los_Angeles", "UTC"]),
    source_scope: OpenObject,
    provenance: ProvenanceShape,
    retention_expires_at: Schema.String.annotate({ format: "date-time" }),
  }),
).annotate({ identifier: "OutcomeBatchSummary" });

/** A shape that several schemas of the contract share. */
export const SelectedBatchesShape = Schema.Array(OutcomeBatchSummary);

export const OutcomeBrowserEvidence = open(
  Schema.Struct({
    outcome: Schema.String,
    protocol_path: Schema.String,
    probe_version: Schema.String,
    experimental: Schema.Literal(true),
    included_in_score: Schema.Literal(false),
  }),
).annotate({ identifier: "OutcomeBrowserEvidence" });

/** A shape that several schemas of the contract share. */
export const EvidenceShape = Schema.Array(OutcomeBrowserEvidence);

export const OutcomeAssociationResult = open(
  Schema.Struct({
    analysis_version: Schema.Literal("1"),
    interpretation: Schema.Literal("observed_association_only"),
    causal_claim: Schema.Literal(false),
    window_days: Schema.Literal(28),
    coverage: Schema.Record(
      Schema.String,
      open(
        Schema.Struct({
          before: Schema.Int,
          after: Schema.Int,
        }),
      ),
    ),
    methodology_version: Schema.NullOr(Schema.String),
    source_versions: Schema.Record(
      Schema.String,
      Schema.Union([
        Schema.String,
        open(
          Schema.Struct({
            registry_version: Schema.optionalKey(Schema.NullOr(Schema.String)),
            classifier_version: Schema.optionalKey(Schema.NullOr(Schema.String)),
          }),
        ),
      ]).annotate({ "x-one-of": true }),
    ),
    source_batch_ids: Schema.Record(
      Schema.String,
      Schema.Array(Schema.String.annotate({ format: "uuid" })),
    ),
    metrics: Schema.Array(OpenObject),
    readiness: Schema.NullOr(OpenObject).annotate({
      description:
        "Exact before and after scan IDs, one methodology version, profile changes and checkpoint changes.",
    }),
    browser_evidence: open(
      Schema.Struct({
        status: Schema.Literals(["compatible", "versioned_adjacent_only"]),
        probe_versions: Schema.Array(Schema.String),
        evidence: EvidenceShape,
      }),
    ).annotate({
      description:
        "Deprecated. The browser probe is removed, so the lists are always empty and the status is always compatible.",
      deprecated: true,
    }),
    limitations: Schema.Array(Schema.String),
  }),
).annotate({ identifier: "OutcomeAssociationResult" });

export const OutcomeAssociation = open(
  Schema.Struct({
    intervention_id: Schema.String.annotate({ format: "uuid" }),
    source: Schema.Literals(["search_console", "crawler_log"]),
    status: Schema.Literals([
      "available",
      "insufficient_coverage",
      "source_version_mismatch",
      "methodology_version_mismatch",
    ]),
    result: Schema.NullOr(OutcomeAssociationResult),
  }),
).annotate({ identifier: "OutcomeAssociation" });

export const OutcomeDailyMetric = open(
  Schema.Struct({
    date: Schema.String.annotate({ format: "date" }),
    metric_key: Schema.String,
    provider: Schema.optionalKey(Schema.NullOr(Schema.String)),
    crawler_identity: Schema.optionalKey(Schema.NullOr(Schema.String)),
    product: Schema.optionalKey(Schema.NullOr(Schema.String)),
    classifier_version: Schema.optionalKey(Schema.NullOr(Schema.String)),
    evidence_kind: Schema.Literals([
      "owner_uploaded",
      "verified_official_range",
      "claimed_historical",
      "unclassified",
      "classified_referral",
      "self_declared_utm",
    ]),
    status_class: Schema.optionalKey(
      Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))),
    ),
    crawler_source_snapshot: Schema.optionalKey(Schema.NullOr(CrawlerSnapshotProvenance)),
    value: Schema.Union([Schema.Int, Schema.String]).annotate({ "x-one-of": true }),
  }),
).annotate({ identifier: "OutcomeDailyMetric" });

/** A shape that several schemas of the contract share. */
export const KindShape = Schema.Literals([
  "readiness_change",
  "content_change",
  "infrastructure_change",
  "measurement_change",
  "other",
]);

/** The fields that an intervention and its input share. */
const interventionFields = {
  occurred_at: Schema.String.annotate({ format: "date-time" }),
  kind: KindShape,
  title: Schema.String.check(Schema.isMaxCodePoints(120)),
  related_scan_id: Schema.optionalKey(Schema.NullOr(Schema.String).annotate({ format: "uuid" })),
};

export const OutcomeIntervention = open(
  Schema.Struct({
    id: Schema.String.annotate({ format: "uuid" }),
    ...interventionFields,
    label: Schema.Literal("intervention"),
  }),
)
  .annotate({
    description:
      "Immutable owner-recorded change used to interpret later readiness and outcome observations without implying causation.",
  })
  .annotate({ identifier: "OutcomeIntervention" });

export const OutcomeMonitoringObservation = open(
  Schema.Struct({
    id: Schema.String.annotate({ format: "uuid" }),
    scheduled_for: Schema.String.annotate({ format: "date-time" }),
    status: Schema.String,
    conclusion: Schema.optionalKey(Schema.NullOr(Schema.String)),
    methodology_changed: Schema.Boolean,
    policy_id: Schema.String.annotate({ format: "uuid" }),
    label: Schema.Literal("observation"),
  }),
).annotate({ identifier: "OutcomeMonitoringObservation" });

export const OutcomeScanEvidence = open(
  Schema.Struct({
    id: Schema.String.annotate({ format: "uuid" }),
    completed_at: Schema.String.annotate({ format: "date-time" }),
    methodology_version: Schema.String,
    profile_results: OpenObject,
    overall_score: Schema.optionalKey(Schema.NullOr(Schema.Int)),
    letter_grade: Schema.optionalKey(Schema.NullOr(Schema.String)),
    label: Schema.Literal("observation"),
    browser_tasks: EvidenceShape.annotate({
      description:
        "Deprecated. The browser probe is removed, so this field is always empty. It stays for compatibility.",
      deprecated: true,
    }),
  }),
).annotate({ identifier: "OutcomeScanEvidence" });

export const OutcomeTimeline = open(
  Schema.Struct({
    date_from: Schema.String.annotate({ format: "date" }),
    date_to: Schema.String.annotate({ format: "date" }),
    selected_batches: SelectedBatchesShape,
    available_batches: SelectedBatchesShape,
    overlapping_batches: Schema.Record(Schema.String, Schema.Boolean),
    daily_metrics: Schema.Array(OutcomeDailyMetric),
    interventions: Schema.Array(OutcomeIntervention),
    associations: Schema.Array(OutcomeAssociation),
    discoverability_associations: Schema.Array(DiscoverabilityAssociation),
    discoverability_observations: Schema.Array(DiscoverabilityObservation).check(
      Schema.isMaxLength(100),
    ),
    discoverability_observations_meta: DiscoverabilityObservationTimelineMeta,
    scans: Schema.Array(OutcomeScanEvidence),
    monitoring_runs: Schema.Array(OutcomeMonitoringObservation),
    interpretation: Schema.Literal("observed_association_only"),
    causal_claim: Schema.Literal(false),
    caveats: Schema.Array(Schema.String),
  }),
).annotate({ identifier: "OutcomeTimeline" });

export const OutcomeInterventionInput = open(
  Schema.Struct({
    request_id: Schema.String.annotate({ format: "uuid" }),
    ...interventionFields,
  }),
).annotate({ identifier: "OutcomeInterventionInput" });
