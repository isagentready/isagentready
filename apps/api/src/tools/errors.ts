/**
 * The failures of the tool runner host. They cross the Durable Object RPC
 * boundary as plain objects; the host lists them in `errors`, so the caller
 * gets the classes back.
 */
import * as Schema from "effect/Schema";

/**
 * No tool runner instance was ready within the wait: the platform still
 * provisions the application after a deploy, or all instances are busy. The
 * run did not start, so the caller gives the quota unit back.
 */
export class ToolRunnerUnavailable extends Schema.TaggedError<ToolRunnerUnavailable>()(
  "@isagentready/api/ToolRunnerUnavailable",
  { reason: Schema.String },
) {}

/** The run took longer than the deadline. The host destroyed the container. */
export class ToolRunDeadlineExceeded extends Schema.TaggedError<ToolRunDeadlineExceeded>()(
  "@isagentready/api/ToolRunDeadlineExceeded",
  { deadlineMs: Schema.Int },
) {}

/** The container failed after the run started. */
export class ToolRunnerCrashed extends Schema.TaggedError<ToolRunnerCrashed>()(
  "@isagentready/api/ToolRunnerCrashed",
  { reason: Schema.String },
) {}

export type ToolRunnerError = ToolRunnerUnavailable | ToolRunDeadlineExceeded | ToolRunnerCrashed;
