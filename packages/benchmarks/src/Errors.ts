/** The typed errors of the benchmarks. The reasons are the Elixir error atoms. */
import * as Schema from "effect/Schema";

const tag = <const Name extends string>(name: Name): `@isagentready/benchmarks/${Name}` =>
  `@isagentready/benchmarks/${name}`;

/** An exclusion that is not a legal or privacy exclusion of a website id. */
export class InvalidExclusion extends Schema.TaggedError<InvalidExclusion>()(
  tag("InvalidExclusion"),
  {},
) {}

/** A wave cannot start: `unsupported_profile`, `unsupported_analysis_version`, an unknown methodology, or the cohort. */
export class WaveRefused extends Schema.TaggedError<WaveRefused>()(tag("WaveRefused"), {
  reason: Schema.Literals([
    "unsupported_profile",
    "unsupported_analysis_version",
    "unsupported_methodology_version",
    "cohort_not_found",
    "cohort_not_locked",
  ]),
}) {}

/** A wave cannot finalize now. `observations_incomplete` clears with time. */
export class FinalizeRefused extends Schema.TaggedError<FinalizeRefused>()(tag("FinalizeRefused"), {
  reason: Schema.Literals([
    "report_not_found",
    "report_not_collecting",
    "observations_incomplete",
    "observation_cohort_mismatch",
    "scan_website_mismatch",
    "scan_status_mismatch",
    "methodology_version_mismatch",
  ]),
}) {}

/** A wave cannot publish. */
export class PublishRefused extends Schema.TaggedError<PublishRefused>()(tag("PublishRefused"), {
  reason: Schema.Literals([
    "confirmation_required",
    "report_not_ready",
    "observation_cohort_mismatch",
    "scan_website_mismatch",
    "scan_status_mismatch",
    "methodology_version_mismatch",
    "analysis_version_mismatch",
    "missing_required_limitation",
    "incomplete_observations",
  ]),
}) {}

/** A command line argument is missing or not valid. The problems follow the Mix tasks. */
export class InvalidArguments extends Schema.TaggedError<InvalidArguments>()(
  tag("InvalidArguments"),
  {
    problem: Schema.Literals([
      "invalid_options",
      "missing_version",
      "missing_cohort",
      "missing_methodology",
      "missing_rescan_at",
      "invalid_rescan_at",
    ]),
  },
) {}
