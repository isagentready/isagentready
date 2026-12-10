/**
 * The live progress of one scan.
 *
 * The scan pipeline sends `ProgressUpdate` values to the progress Durable
 * Object of the scan. The Durable Object folds each update into one
 * `ScanProgressState` with `applyUpdate` and sends the complete state to each
 * subscriber as a `ServerMessage`. A subscriber thus never needs an earlier
 * message: each message replaces the state that it has.
 *
 * The Elixir application sent these PubSub messages on the topic
 * `scan:<id>`: `{:scan_started, id}`, `{:progress_update, map}`,
 * `{:scan_completed, scan}`, `{:scan_failed, map}` and `{:scan_canceled, map}`.
 * The phases below cover the same events, plus `starting` for a container
 * that is not ready yet. A `queued` scan waits for a free scanner and has a
 * position in the queue.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

/** The phase of a scan. The last three are terminal. */
export const ScanPhase = Schema.Literals([
  "queued",
  "starting",
  "running",
  "completed",
  "failed",
  "canceled",
]);
export type ScanPhase = typeof ScanPhase.Type;

export const terminalPhases: ReadonlyArray<ScanPhase> = ["completed", "failed", "canceled"];

export const isTerminalPhase = (phase: ScanPhase): boolean => terminalPhases.includes(phase);

/** The status of one checker step in a scan. */
export const StepStatus = Schema.Literals(["active", "done", "error"]);
export type StepStatus = typeof StepStatus.Type;

/** The latest known state of one scan. */
export const ScanProgressState = Schema.Struct({
  scan_id: Schema.String,
  phase: ScanPhase,
  /** The category that the scanner checks now, or `null`. */
  checker: Schema.NullOr(Schema.String),
  /** The last progress text of the scanner, in English. */
  message: Schema.NullOr(Schema.String),
  /** 0 to 100. It never goes down. `null` before the first percentage. */
  percent: Schema.NullOr(Schema.Int),
  /** The failure text of a failed scan. */
  error: Schema.NullOr(Schema.String),
  /** The place of a queued scan in the scanner queue. 1 is next. `null` when the scan does not wait. */
  queue_position: Schema.NullOr(Schema.Int),
  /** The latest known status of each checker, keyed by checker id. */
  steps: Schema.Record(Schema.String, StepStatus).pipe(
    Schema.withDecodingDefaultKey(Effect.sync(() => ({}))),
  ),
  /** Goes up by one with each change. A client ignores a lower number. */
  sequence: Schema.Int,
  /** Milliseconds since 1970-01-01 UTC. */
  updated_at: Schema.Int,
});
export type ScanProgressState = typeof ScanProgressState.Type;

/** The one message that the server sends: the complete current state. */
export const ServerMessage = Schema.Struct({
  type: Schema.Literal("state"),
  state: ScanProgressState,
});
export type ServerMessage = typeof ServerMessage.Type;

/** One change that the pipeline reports. */
export const ProgressUpdate = Schema.Union([
  Schema.TaggedStruct("Queued", { position: Schema.Int }),
  Schema.TaggedStruct("Starting", { message: Schema.String }),
  Schema.TaggedStruct("Running", {}),
  Schema.TaggedStruct("Progress", {
    checker: Schema.NullOr(Schema.String),
    message: Schema.String,
    percent: Schema.NullOr(Schema.Finite),
  }),
  Schema.TaggedStruct("Completed", {}),
  Schema.TaggedStruct("Failed", { error: Schema.String }),
  Schema.TaggedStruct("Canceled", {}),
]);
export type ProgressUpdate = typeof ProgressUpdate.Type;

/** The state of a scan before any update. */
export const initialState = (scanId: string, now: number): ScanProgressState => ({
  scan_id: scanId,
  phase: "queued",
  checker: null,
  message: null,
  percent: null,
  error: null,
  queue_position: null,
  steps: {},
  sequence: 0,
  updated_at: now,
});

/** Derives the step status from the English scanner message. */
const stepStatus = (message: string): StepStatus => {
  if (Str.includes("Checking")(message)) {
    return "active";
  }
  if (Str.includes("complete")(message)) {
    return "done";
  }
  return Str.includes("failed")(message) || Str.includes("timed out")(message) ? "error" : "active";
};

const clampPercent = (value: number): number => Math.min(100, Math.max(0, Math.round(value)));

const maxPercent = (current: number | null, next: number | null): number | null => {
  if (next === null) {
    return current;
  }
  const clamped = clampPercent(next);
  return current === null ? clamped : Math.max(current, clamped);
};

/** A later `Queued` never moves a scan back. The same position is no change. */
const queuedFields = (
  state: ScanProgressState,
  position: number,
): Partial<ScanProgressState> | undefined =>
  state.phase !== "queued" || state.queue_position === position
    ? undefined
    : { queue_position: position, message: `Queued, position ${position}` };

const nextFields = (
  state: ScanProgressState,
  update: ProgressUpdate,
): Partial<ScanProgressState> | undefined => {
  switch (update._tag) {
    case "Queued":
      return queuedFields(state, update.position);
    case "Starting":
      return {
        phase: "starting",
        checker: null,
        message: update.message,
        queue_position: null,
        steps: {},
      };
    case "Running":
      return { phase: "running", queue_position: null };
    case "Progress":
      return {
        phase: "running",
        queue_position: null,
        checker: update.checker,
        message: update.message,
        percent: maxPercent(state.percent, update.percent),
        ...(update.checker === null
          ? {}
          : { steps: { ...state.steps, [update.checker]: stepStatus(update.message) } }),
      };
    case "Completed":
      return { phase: "completed", percent: 100, checker: null, queue_position: null };
    case "Failed":
      return { phase: "failed", error: update.error, checker: null, queue_position: null };
    case "Canceled":
      return { phase: "canceled", checker: null, queue_position: null };
    default: {
      const exhaustive: never = update;
      return exhaustive;
    }
  }
};

/**
 * Folds one update into the state. A terminal state does not change again,
 * so a late progress event of a finished scan cannot hide its result.
 * A `Queued` update never moves a scan back. The result is `undefined` when
 * the update changes nothing.
 */
export const applyUpdate = (
  state: ScanProgressState,
  update: ProgressUpdate,
  now: number,
): ScanProgressState | undefined => {
  if (isTerminalPhase(state.phase)) {
    return undefined;
  }
  const fields = nextFields(state, update);
  if (fields === undefined) {
    return undefined;
  }
  return {
    ...state,
    ...fields,
    sequence: state.sequence + 1,
    updated_at: Math.max(now, state.updated_at),
  };
};
