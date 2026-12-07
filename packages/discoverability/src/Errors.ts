import * as Schema from "effect/Schema";

/**
 * The reasons of a refused import: the Elixir atoms of `import/2`, which the
 * controller sends as the problem code with status 422. `invalid_json` is new:
 * `Plug.Parsers` refused such a body with status 400 before the import ran.
 */
export const ImportReason = Schema.Literals([
  "invalid_json",
  "payload_too_large",
  "payload_too_deep",
  "secret_material_rejected",
  "unknown_key",
  "invalid_payload",
  "invalid_request_id",
  "unsupported_schema_version",
  "invalid_provider",
  "invalid_model",
  "invalid_locale",
  "invalid_provenance",
  "invalid_observations",
  "observations_required",
  "too_many_observations",
  "invalid_observation",
  "invalid_probe_key",
  "unknown_probe_key",
  "invalid_status",
  "invalid_position",
  "invalid_citation_url",
  "answer_summary_too_large",
  "invalid_evidence_source",
  "evidence_too_large",
  "invalid_observed_at",
  "observed_at_too_far_in_future",
  "duplicate_probe_key",
]);

export type ImportReason = typeof ImportReason.Type;

/** The import refused the payload. */
export class ImportRefused extends Schema.TaggedError<ImportRefused>()(
  "@isagentready/discoverability/ImportRefused",
  { reason: ImportReason },
) {}

/** The site is not a verified site with a current ownership, or the batch is not of the site. */
export class DiscoverabilityNotFound extends Schema.TaggedError<DiscoverabilityNotFound>()(
  "@isagentready/discoverability/DiscoverabilityNotFound",
  {},
) {}

/** The request id was used before for other content (`:import_conflict`). */
export class ImportConflict extends Schema.TaggedError<ImportConflict>()(
  "@isagentready/discoverability/ImportConflict",
  {},
) {}
