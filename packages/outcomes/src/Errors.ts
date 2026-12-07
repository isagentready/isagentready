/** The typed errors of the outcome imports. The reasons are the Elixir error atoms. */
import * as Schema from "effect/Schema";

/** An owner import that the importer refuses. */
export class ImportRefused extends Schema.TaggedError<ImportRefused>()(
  "@isagentready/outcomes/ImportRefused",
  {
    reason: Schema.Literals([
      "property_mismatch",
      "invalid_file",
      "invalid_request_id",
      "file_too_large",
      "line_too_long",
      "invalid_encoding",
      "invalid_header",
      "malformed_csv",
      "empty_file",
      "too_many_rows",
      "invalid_value",
      "invalid_column_count",
      "duplicate_date",
      "date_span_too_large",
      "query_filter_not_allowed",
      "invalid_filter_row",
      "missing_search_type",
      "invalid_search_console_envelope",
      "unsupported_method",
      "host_mismatch",
      "invalid_path",
      "user_agent_too_long",
      "referer_too_long",
      "invalid_format",
      "invalid_date",
      "invalid_time",
      "missing_offset",
      "einval",
      "non_global_ip",
      "invalid_row",
    ]),
  },
) {}
