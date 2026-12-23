/**
 * The stored scan that the report builder reads: the scan fields, the
 * category and checkpoint rows and the stored public snapshot.
 *
 * The R2 scan document (docs/architecture/d1-data-model.md, "R2 scan
 * document") holds all these fields. `decodeStoredScan` validates a document
 * at the boundary. A value of a
 * stored scan is data from an earlier write or from the PostgreSQL
 * conversion, so the open JSON fields (`score_components`, `observed`, ...)
 * stay `unknown` and the builder reads them field by field.
 */
import * as Result from "effect/Result";
import { CategoryId } from "@isagentready/scanner/checkpoint";
import * as Schema from "effect/Schema";

const NullableString = Schema.NullOr(Schema.String);

/** One checkpoint row (`ScanCheckpoint`). */
export const StoredCheckpoint = Schema.Struct({
  checkpoint_id: Schema.String,
  name: Schema.String,
  status: Schema.Literals(["pass", "partial", "fail", "skip"]),
  score: Schema.Int,
  max_score: Schema.Int,
  details: Schema.optionalKey(NullableString),
  details_bindings: Schema.optionalKey(Schema.Unknown),
  recommendation: Schema.optionalKey(NullableString),
  recommendation_bindings: Schema.optionalKey(Schema.Unknown),
  why: Schema.optionalKey(NullableString),
  code_example: Schema.optionalKey(NullableString),
  references: Schema.optionalKey(Schema.Unknown),
  evidence_tier: Schema.optionalKey(NullableString),
  score_role: Schema.optionalKey(NullableString),
  surface_applicability: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  profile_applicability: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  reason_code: Schema.optionalKey(NullableString),
  observed: Schema.optionalKey(Schema.Unknown),
});
export type StoredCheckpoint = typeof StoredCheckpoint.Type;

/** One category row (`ScanCategory`) with its checkpoints. */
export const StoredCategory = Schema.Struct({
  category: CategoryId,
  score: Schema.Int,
  max_score: Schema.Int,
  weight: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  checkpoints: Schema.Array(StoredCheckpoint),
});
export type StoredCategory = typeof StoredCategory.Type;

const ScanStatus = Schema.Literals(["pending", "running", "completed", "failed", "canceled"]);

/** The scan fields of the R2 document that the builder reads. */
const scanFields = {
  id: Schema.String,
  status: ScanStatus,
  overall_score: Schema.NullOr(Schema.Finite),
  letter_grade: NullableString,
  methodology_version: NullableString,
  /** The revision of the rules of the version. A scan without one has the first rules. */
  rule_revision: Schema.optionalKey(Schema.Int),
  /** ISO 8601 with the stored precision, or `null`. */
  completed_at: NullableString,
  score_components: Schema.optionalKey(Schema.Unknown),
  surface_classification: Schema.optionalKey(Schema.Unknown),
  profile_results: Schema.optionalKey(Schema.Unknown),
  training_exposure: Schema.optionalKey(Schema.Unknown),
  waf_info: Schema.optionalKey(Schema.Unknown),
};

/** A completed scan as the builder reads it. */
export const StoredScan = Schema.Struct({
  ...scanFields,
  categories: Schema.Array(StoredCategory),
  public_snapshot: Schema.optionalKey(Schema.Unknown),
});
export type StoredScan = typeof StoredScan.Type;

/** The fields of the R2 document that the builder reads. */
const DocumentInput = Schema.Struct({
  scan: Schema.Struct(scanFields),
  categories: Schema.Array(StoredCategory),
  public_snapshot: Schema.optionalKey(Schema.Unknown),
});

/** The stored scan could not be read: the document does not have the expected shape. */
export class StoredScanInvalid extends Schema.TaggedError<StoredScanInvalid>()(
  "@isagentready/report/StoredScanInvalid",
  { message: Schema.String },
) {}

/** Reads a scan document (the decoded JSON of `scans/<id>.json`). */
export const decodeStoredScan = (document: unknown): Result.Result<StoredScan, StoredScanInvalid> =>
  Result.mapBoth(Schema.decodeUnknownResult(DocumentInput)(document), {
    onFailure: (issue) => new StoredScanInvalid({ message: String(issue) }),
    onSuccess: (decoded): StoredScan => ({
      ...decoded.scan,
      categories: decoded.categories,
      ...(decoded.public_snapshot === undefined
        ? {}
        : { public_snapshot: decoded.public_snapshot }),
    }),
  });
