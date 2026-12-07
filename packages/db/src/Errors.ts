import * as Schema from "effect/Schema";

/** A query on the database failed, or a row did not match its schema. */
export class DatabaseError extends Schema.TaggedError<DatabaseError>()(
  "@isagentready/db/DatabaseError",
  {
    operation: Schema.String,
    message: Schema.String,
  },
) {}

/**
 * A batch assertion failed: a row that the caller read changed before the
 * batch ran. The batch rolled back as a whole. Read again and decide again.
 */
export class BatchConflict extends Schema.TaggedError<BatchConflict>()(
  "@isagentready/db/BatchConflict",
  { operation: Schema.String },
) {}

/**
 * A statement exceeds a D1 limit: SQL text over 100 KB, more than 100 bound
 * parameters, or a bound value over 2 MB. An outcome import with more than
 * `MAX_IMPORT_METRICS` metrics also fails with this error. The statement did
 * not run.
 */
export class LimitExceeded extends Schema.TaggedError<LimitExceeded>()(
  "@isagentready/db/LimitExceeded",
  {
    operation: Schema.String,
    limit: Schema.Literals([
      "statement_bytes",
      "bound_parameters",
      "value_bytes",
      "import_metrics",
    ]),
    actual: Schema.Int,
  },
) {}

/** The scan document in R2 is missing, or its bytes do not match the stored SHA-256. */
export class ScanDocumentError extends Schema.TaggedError<ScanDocumentError>()(
  "@isagentready/db/ScanDocumentError",
  {
    scanId: Schema.String,
    reason: Schema.Literals(["missing", "checksum_mismatch", "invalid", "storage"]),
    message: Schema.String,
  },
) {}

/** The errors of a read or a single write. */
export type QueryError = DatabaseError | LimitExceeded;

/** The errors of a batch with a batch assertion. */
export type BatchError = DatabaseError | LimitExceeded | BatchConflict;
