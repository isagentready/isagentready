import * as Schema from "effect/Schema";

/** The scan runner container did not start, or did not answer the RPC call. */
export class ScanRunnerUnavailable extends Schema.TaggedError<ScanRunnerUnavailable>()(
  "@isagentready/scan-runner/ScanRunnerUnavailable",
  { reason: Schema.String },
) {}
