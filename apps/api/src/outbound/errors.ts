import * as Schema from "effect/Schema";

/** A call to the outbound runner failed before an outcome came back. */
export class OutboundRunnerFailed extends Schema.TaggedError<OutboundRunnerFailed>()(
  "@isagentready/api/OutboundRunnerFailed",
  { reason: Schema.String },
) {}
