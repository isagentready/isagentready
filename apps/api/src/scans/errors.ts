/**
 * The failures of the scan runner as the workflow sees them. They cross the
 * Durable Object RPC boundary as plain objects; the host lists them in
 * `errors`, so the caller gets the classes back.
 */
import * as Schema from "effect/Schema";

/**
 * No container instance could start: the platform still provisions the
 * application after a deploy, or all instances are busy. The workflow waits
 * and tries again. This does not count as a failed attempt.
 *
 * `slotLost`: the scan has no slot in the scanner queue any more, so no
 * container was asked. This does not count as a try to get a container either.
 */
export class RunnerNotReady extends Schema.TaggedError<RunnerNotReady>()(
  "@isagentready/api/RunnerNotReady",
  { reason: Schema.String, slotLost: Schema.optionalKey(Schema.Literal(true)) },
) {}

/** The container stopped or failed after the scan started. */
export class RunnerCrashed extends Schema.TaggedError<RunnerCrashed>()(
  "@isagentready/api/RunnerCrashed",
  { reason: Schema.String },
) {}

/**
 * The container ran out of memory after the scan started: a V8 heap abort at
 * the heap limit of the runner (exit 134), or a kill of the platform at the
 * memory of the instance (exit 137). One reason for both, with one message.
 */
export class RunnerOutOfMemory extends Schema.TaggedError<RunnerOutOfMemory>()(
  "@isagentready/api/RunnerOutOfMemory",
  { exitCode: Schema.Int },
) {}

/** The scan ran longer than the deadline. The host replaced the container. */
export class DeadlineExceeded extends Schema.TaggedError<DeadlineExceeded>()(
  "@isagentready/api/DeadlineExceeded",
  { deadlineMs: Schema.Int },
) {}

export type RunnerError = RunnerNotReady | RunnerCrashed | RunnerOutOfMemory | DeadlineExceeded;
