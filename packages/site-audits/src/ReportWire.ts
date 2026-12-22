/**
 * The stored form of a site audit report: the schema of the R2 object that
 * the Worker writes and reads, and that the conversion of the Elixir reports
 * (`tools/etl`) writes. It imports only Effect, so a plain Node run can load it.
 */
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Bindings = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Null]),
);

const Reference = Schema.Struct({ title: Schema.String, url: Schema.String });

/** One checkpoint of a page. Repair fields stay only on a failed or partial checkpoint. */
const CheckpointRecord = Schema.Struct({
  id: Schema.String,
  name: Schema.NullOr(Schema.String),
  status: Schema.String,
  score: Schema.NullOr(Schema.Finite),
  max_score: Schema.NullOr(Schema.Finite),
  score_role: Schema.NullOr(Schema.String),
  details: Schema.NullOr(Schema.String),
  details_bindings: Schema.NullOr(Bindings),
  recommendation: Schema.NullOr(Schema.String),
  recommendation_bindings: Schema.NullOr(Bindings),
  why: Schema.NullOr(Schema.String),
  code_example: Schema.NullOr(Schema.String),
  references: Schema.Array(Reference),
});
export type CheckpointRecord = typeof CheckpointRecord.Type;

const CategoryRecord = Schema.Struct({
  category: Schema.String,
  score: Schema.NullOr(Schema.Finite),
  checkpoints: Schema.Array(CheckpointRecord),
});
export type CategoryRecord = typeof CategoryRecord.Type;

/** One audited page of the report. */
export const AuditPage = Schema.Struct({
  url: Schema.String,
  status: Schema.Literals(["completed", "blocked", "failed"]),
  overall_score: Schema.NullOr(Schema.Finite),
  letter_grade: Schema.NullOr(Schema.String),
  surfaces: Schema.Array(Schema.String),
  categories: Schema.Array(CategoryRecord),
  error: Schema.NullOr(Schema.String),
});
export type AuditPage = typeof AuditPage.Type;

const CoverageWire = Schema.Struct({
  scanned: Schema.Int,
  failed: Schema.Int,
  blocked: Schema.Int,
  discovered: Schema.Int,
  limit: Schema.Int,
  truncated: Schema.Boolean,
  reasons: Schema.Array(Schema.String),
  excluded_candidates: Schema.optionalKey(Schema.Int),
  robots: Schema.optionalKey(Schema.Literals(["missing", "available", "unavailable"])),
  sitemap_documents: Schema.optionalKey(Schema.Int),
  scope: Schema.String,
});

const FindingWire = Schema.Struct({
  id: Schema.String,
  category: Schema.String,
  title: Schema.NullOr(Schema.String),
  status: Schema.String,
  role: Schema.Literals(["core", "emerging", "informational"]),
  recommendation: Schema.NullOr(Schema.String),
  why: Schema.NullOr(Schema.String),
  code_example: Schema.NullOr(Schema.String),
  references: Schema.Array(Schema.Struct({ title: Schema.String, url: Schema.String })),
  affected_urls: Schema.Array(Schema.String),
  details: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
});

/** `AuditReport` on the wire and in storage. */
export const AuditReportWire = Schema.Struct({
  schema_version: Schema.Literal(1),
  methodology_version: Schema.String,
  target_url: Schema.String,
  requested_url: Schema.String,
  audited_at: Schema.String,
  coverage: CoverageWire,
  overall_score: Schema.NullOr(Schema.Finite),
  score_basis: Schema.String,
  pages: Schema.Array(AuditPage),
  findings: Schema.Array(FindingWire),
  opportunities: Schema.Array(FindingWire),
  disclaimer: Schema.String,
  infrastructure_probes: Schema.Array(Schema.String),
});

/** Reads the JSON text of a stored report. `None`: the owner cannot read it. */
export const decodeReportText: (text: string) => Option.Option<typeof AuditReportWire.Type> =
  Schema.decodeUnknownOption(Schema.fromJsonString(AuditReportWire));
