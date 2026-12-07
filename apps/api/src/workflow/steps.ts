/**
 * Parts that the scan, report and audit workflows share: the retry of
 * a step after a D1 or R2 failure, and the wait in an admission queue.
 */
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { Activity, DurableClock, type WorkflowEngine } from "effect/workflow";

const isTransient = (error: { readonly _tag: string }): boolean =>
  error._tag === "@isagentready/db/DatabaseError" ||
  error._tag === "@isagentready/db/ScanDocumentError";

/** The retry of a D1 or R2 failure: four more tries with a growing wait. */
const infraRetry = (
  name: string,
): {
  readonly name: string;
  readonly schedule: Schedule.Schedule<Duration.Duration>;
  readonly times: number;
  readonly while: (error: { readonly _tag: string }) => boolean;
} => ({ name, schedule: Schedule.exponential("2 seconds"), times: 4, while: isTransient });

/** D1 and R2 failures get four more tries with a growing wait, then the workflow fails. */
export const withInfraRetry = <A, E extends { readonly _tag: string }, R>(
  self: Effect.Effect<A, E, R>,
  name: string,
): Effect.Effect<A, E, R | WorkflowEngine.WorkflowEngine | WorkflowEngine.WorkflowInstance> =>
  Activity.retry(self, infraRetry(name));

/** The answer of one question to an admission queue. */
export const AdmitOutcome = Schema.Union([
  Schema.TaggedStruct("Granted", {}),
  Schema.TaggedStruct("Queued", { position: Schema.Int, waitedMs: Schema.Finite }),
  /** The queue is full. */
  Schema.TaggedStruct("Full", {}),
  /** The work is no longer active. */
  Schema.TaggedStruct("Inactive", {}),
]);
type AdmitOutcome = typeof AdmitOutcome.Type;

type SlotResult = "Granted" | "Inactive" | "Busy";

/**
 * Asks the queue until it gives a slot. `Busy`: the longest wait ended, or
 * the queue was full. `ask` runs one question as a step of its own.
 */
export const waitInQueue = <E, R>(options: {
  readonly ask: (tick: number) => Effect.Effect<AdmitOutcome, E, R>;
  readonly label: string;
  readonly pollMs: number;
  readonly maxWaitMs: number;
}): Effect.Effect<
  SlotResult,
  E,
  R | WorkflowEngine.WorkflowEngine | WorkflowEngine.WorkflowInstance
> =>
  Effect.gen(function* () {
    for (let tick = 0; ; tick += 1) {
      const outcome = yield* options.ask(tick);
      if (outcome._tag === "Full") {
        return "Busy" satisfies SlotResult;
      }
      if (outcome._tag !== "Queued") {
        return outcome._tag satisfies SlotResult;
      }
      if (outcome.waitedMs >= options.maxWaitMs) {
        return "Busy" satisfies SlotResult;
      }
      yield* DurableClock.sleep({
        name: `queue/${options.label}${tick}`,
        duration: options.pollMs,
        inMemoryThreshold: 0,
      });
    }
  });
