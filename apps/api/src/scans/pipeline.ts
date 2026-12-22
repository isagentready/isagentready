/**
 * The scan workflow: the replacement of the Oban `ScanJob`.
 *
 * 1. `admit/<n>/<tick>`: wait in the scanner queue for a free slot. The scan
 *    stays pending meanwhile, and the progress shows its queue position.
 * 2. `start`: read the scan. Skip a missing or terminal scan. Mark it running.
 * 3. `run/<n>`: run the scan in a container, store the document in R2, and
 *    return its checksum. The quota is not touched: initiation counted it.
 * 4. `complete`: read the stored document and complete the scan in one D1
 *    batch. The triggers update the ranking projection of the website.
 * 5. `fail`: on a fatal fetch error, when no attempt is left, or after the
 *    longest queue wait.
 * 6. `release`: wait until the container is gone, then free the slot in the
 *    scanner queue. It comes last, so no result waits for the container.
 *
 * Each step is an activity. A replay of the workflow skips a finished step.
 * A step that runs again does no harm: R2 keeps the first document, and D1
 * changes a scan only while it is pending or running.
 *
 * docs/architecture/scan-pipeline.md describes the state machine.
 */
import { DatabaseError, LimitExceeded, ScanDocumentError } from "@isagentready/db/Errors";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import type { ProgressUpdate } from "@isagentready/scan-progress/messages";
import { FailureReason, ScanResult } from "@isagentready/scan-runner/protocol";
import { currentMethodologyVersion as methodologyVersion } from "@isagentready/scanner/current-version";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { Activity, DurableClock, Workflow, WorkflowEngine } from "effect/workflow";
import { AdmitOutcome, waitInQueue, withInfraRetry } from "../workflow/steps.ts";
import { projectionBuilder } from "../reports/builder.ts";
import { type AdmissionPolicy, ScanAdmission } from "./admission.ts";
import {
  buildScanDocument,
  completionOf,
  ScanDocument,
  storedCompletionOf,
  withPublicSnapshot,
} from "./document.ts";
import {
  DeadlineExceeded,
  RunnerCrashed,
  RunnerNotReady,
  RunnerOutOfMemory,
  type RunnerError,
} from "./errors.ts";
import {
  busyMessage,
  crashedMessage,
  failureMessage,
  outOfMemoryMessage,
  timedOutMessage,
} from "./failureMessages.ts";

/** One scan run, as the scan runner host returns it. */
const RunnerOutcome = Schema.Union([
  Schema.TaggedStruct("Completed", { result: ScanResult }),
  Schema.TaggedStruct("Failed", { reason: FailureReason }),
]);
export type RunnerOutcome = typeof RunnerOutcome.Type;

/** Runs one scan in the scan runner container. */
export class RunnerGateway extends Context.Service<
  RunnerGateway,
  {
    readonly run: (request: {
      readonly scanId: string;
      readonly url: string;
      readonly methodologyVersion: string;
      readonly deadlineMs: number;
    }) => Effect.Effect<RunnerOutcome, RunnerError>;
    /** Waits until the container of the scan is gone. `run` answers before that. `false`: it still runs. */
    readonly settle: (scanId: string) => Effect.Effect<boolean>;
  }
>()("@isagentready/api/RunnerGateway") {}

/** Receives the progress of each scan. A failed publish never fails a scan. */
export class ProgressSink extends Context.Service<
  ProgressSink,
  { readonly publish: (scanId: string, update: ProgressUpdate) => Effect.Effect<void> }
>()("@isagentready/api/ProgressSink") {}

export interface PipelineSettings {
  /** The hard stop of one scan attempt. */
  readonly deadlineMs: number;
  /** Attempts for a crash or a deadline. `ScanJob` had `max_attempts: 3`. */
  readonly maxAttempts: number;
  /** The wait before the next try when no container is ready. */
  readonly notReadyDelayMs: number;
  /** The tries when no container is ready, before the scan fails. */
  readonly maxNotReadyTries: number;
  /** The scans that run at the same time. At most the container limit. */
  readonly capacity: number;
  /** The wait between two questions of a queued scan for a free slot. */
  readonly queuePollMs: number;
  /** The longest wait in the scanner queue. Then the scan fails. */
  readonly maxQueueWaitMs: number;
}

/**
 * `ScanJob` stopped a scan after 150 seconds. The deadline is the same. The
 * scanner needs at most `maxDurationMillis` (113 seconds) after the start.
 * Phase 0 measured about 3.5 minutes before a new deployment answers, so 40
 * tries 15 seconds apart wait 10 minutes for a container.
 *
 * The scanner queue holds a scan for at most 30 minutes, with a question
 * every 10 seconds: 180 questions. Each question can cost three workflow
 * steps (the question, the sleep and the wait for an interrupt), so one wait
 * costs at most 540 steps. Containers need the Workers Paid plan, where a
 * workflow instance has up to 10 000 steps.
 * docs/architecture/scan-pipeline.md, section "Scanner queue", gives the reasons.
 */
export const defaultPipelineSettings: PipelineSettings = {
  deadlineMs: 150_000,
  maxAttempts: 3,
  notReadyDelayMs: 15_000,
  maxNotReadyTries: 40,
  capacity: 4,
  queuePollMs: 10_000,
  maxQueueWaitMs: 30 * 60_000,
};

/**
 * The rules of the scanner queue. A lease covers one run step and one run
 * again after a D1 or R2 error (two deadlines), the container start with a
 * margin, and the wait before a next try. The run step renews the lease before
 * each run (`renewSlot`). A queued
 * scan that missed three questions leaves the queue. The queue holds at
 * most 500 scans: with 4 slots and the measured scan times, that is 25 to
 * 45 minutes of scans, so a scan at the end would wait about the longest
 * wait anyway.
 */
export const admissionPolicy = (settings: PipelineSettings): AdmissionPolicy => ({
  capacity: settings.capacity,
  leaseMs: 2 * settings.deadlineMs + settings.notReadyDelayMs + 90_000,
  staleMs: 3 * settings.queuePollMs + 60_000,
  maxQueued: 500,
});

export const PipelineConfig = Context.Reference<PipelineSettings>(
  "@isagentready/api/PipelineConfig",
  { defaultValue: () => defaultPipelineSettings },
);

/** The scan workflow. Its execution id is the scan id, so a second start is the same run. */
export const ScanWorkflow = Workflow.make("Scan", {
  payload: { scanId: Schema.String },
  success: Schema.Void,
  error: Schema.Union([DatabaseError, LimitExceeded, ScanDocumentError]),
  idempotencyKey: ({ scanId }) => scanId,
});

const InfraError = Schema.Union([DatabaseError, LimitExceeded, ScanDocumentError]);

const StartOutcome = Schema.Union([
  Schema.TaggedStruct("Run", { url: Schema.String, methodologyVersion: Schema.String }),
  Schema.TaggedStruct("Skip", { reason: Schema.String }),
]);

const RunStepOutcome = Schema.Union([
  Schema.TaggedStruct("Stored", {
    sha256Hex: Schema.String,
    /** The industry of the site. The complete step sets it as the website category. */
    industry: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Failed", { reason: FailureReason }),
  /** The scan left the running state, for example by a cancel. */
  Schema.TaggedStruct("NotRunning", {}),
]);
type RunStepOutcome = typeof RunStepOutcome.Type;

const publish = (
  scanId: string,
  update: ProgressUpdate,
): Effect.Effect<void, never, ProgressSink> =>
  Effect.flatMap(Effect.service(ProgressSink), (sink) => sink.publish(scanId, update));

/** The longest time of a renewal, with its tries. The lease must still cover the run. */
const RENEWAL_LIMIT = "10 seconds";

/**
 * The longest time of an admission question with its tries, and of a release.
 * During a deployment, the stub of Alchemy tries again for about 35 seconds
 * until the object runs the new code. The limit is longer than that. With the
 * wait between two questions it stays shorter than `staleMs`, after which a
 * queued scan loses its place.
 */
const QUEUE_LIMIT = "1 minute";

/** Logs a failure of the scanner queue. An interrupt passes through. */
const loggedQueueFailure =
  (scanId: string, message: string) =>
  (cause: Cause.Cause<never>): Effect.Effect<undefined> =>
    Cause.hasInterrupts(cause)
      ? Effect.failCause(cause)
      : Effect.as(
          Effect.logWarning(message).pipe(Effect.annotateLogs({ scanId, cause })),
          undefined,
        );

/** Stops a call to the scanner queue at the limit, and logs that. */
const withQueueLimit =
  (scanId: string, limit: Duration.Input, message: string) =>
  <A, E, R>(call: Effect.Effect<A, E, R>): Effect.Effect<A | undefined, E, R> =>
    Effect.timeoutOrElse(call, {
      duration: limit,
      orElse: () =>
        Effect.as(Effect.logWarning(message).pipe(Effect.annotateLogs({ scanId })), undefined),
    });

/**
 * Asks the scanner queue for the slot of the scan. A question that fails gets
 * two more tries on a new stub. `undefined`: the queue gave no answer after
 * these tries, or within the limit.
 */
const askQueue = (scanId: string, resume: boolean, limit: Duration.Input) =>
  Effect.gen(function* () {
    const admission = yield* ScanAdmission;
    const policy = admissionPolicy(yield* PipelineConfig);
    return yield* Effect.suspend(() => admission.acquire(scanId, policy, resume)).pipe(
      Effect.sandbox,
      Effect.retry({
        times: 2,
        schedule: Schedule.spaced("1 second"),
        while: (cause) => !Cause.hasInterrupts(cause),
      }),
      Effect.catch(loggedQueueFailure(scanId, "Scanner queue question failed")),
      withQueueLimit(scanId, limit, "Scanner queue question timed out"),
    );
  });

/** Frees the place of the scan. A failure, or no answer in time, only logs: the lease ends. */
const leaveQueue = (scanId: string) =>
  Effect.flatMap(Effect.service(ScanAdmission), (admission) =>
    Effect.suspend(() => admission.release(scanId)).pipe(
      Effect.catchCause(loggedQueueFailure(scanId, "Scanner queue release failed")),
      withQueueLimit(scanId, QUEUE_LIMIT, "Scanner queue release timed out"),
    ),
  );

/**
 * Asks the scanner queue for a slot. A queued scan shows its position. A queue
 * that gives no answer counts as a full queue: the scan fails with the message
 * of a busy scanner, because a scan must not run without a slot.
 */
const admitStep = (scanId: string, name: string, resume: boolean) =>
  Activity.make({
    name,
    success: AdmitOutcome,
    error: InfraError,
    execute: Effect.gen(function* () {
      const scan = yield* (yield* Scanning).getScan(scanId);
      if (
        Option.isNone(scan) ||
        (scan.value.status !== "pending" && scan.value.status !== "running")
      ) {
        yield* leaveQueue(scanId);
        return { _tag: "Inactive" as const };
      }
      const outcome = (yield* askQueue(scanId, resume, QUEUE_LIMIT)) ?? { _tag: "Full" as const };
      if (outcome._tag === "Queued") {
        yield* publish(scanId, { _tag: "Queued", position: outcome.position });
      }
      return outcome;
    }),
  });

/**
 * Frees the slot of the scan in the scanner queue, after its container is
 * gone: the next scan needs the instance. A wait that breaks (an object reset)
 * or a container that still runs gives a new try on a new stub. A wait or a
 * release that still fails, or a release without an answer, only logs.
 */
const releaseStep = (scanId: string, name: string) =>
  Activity.make({
    name,
    execute: Effect.gen(function* () {
      const gateway = yield* RunnerGateway;
      yield* Effect.suspend(() => gateway.settle(scanId)).pipe(
        Effect.filterOrFail(
          (gone) => gone,
          () => new RunnerNotReady({ reason: "the container still runs" }),
        ),
        Effect.sandbox,
        Effect.retry({ times: 2, schedule: Schedule.spaced("1 second") }),
        Effect.catchCause((cause) =>
          Effect.logWarning("Runner settle failed").pipe(Effect.annotateLogs({ scanId, cause })),
        ),
      );
      yield* leaveQueue(scanId);
    }),
  });

/**
 * Waits in the scanner queue until the scan has a slot. `Busy`: the longest
 * wait ended, or the queue was full.
 */
const waitForSlot = (scanId: string, label: string, resume: boolean) =>
  Effect.gen(function* () {
    const settings = yield* PipelineConfig;
    return yield* waitInQueue({
      ask: (tick) =>
        withInfraRetry(
          admitStep(scanId, `admit/${label}/${tick}`, resume),
          `admit/${label}/${tick}/retry`,
        ),
      label: `${label}/`,
      pollMs: settings.queuePollMs,
      maxWaitMs: settings.maxQueueWaitMs,
    });
  });

/** `perform/1` of `ScanJob`: skip a terminal scan, then mark the scan running. */
const startStep = (scanId: string) =>
  Activity.make({
    name: "start",
    success: StartOutcome,
    error: InfraError,
    execute: Effect.gen(function* () {
      const scanning = yield* Scanning;
      const detail = yield* scanning.getScanDetail(scanId);
      if (Option.isNone(detail)) {
        return { _tag: "Skip" as const, reason: "missing" };
      }
      const { scan, website } = detail.value;
      if (scan.status !== "pending" && scan.status !== "running") {
        return { _tag: "Skip" as const, reason: scan.status };
      }
      const running = yield* scanning.markRunning(scanId);
      if (Option.isNone(running)) {
        return { _tag: "Skip" as const, reason: "not_startable" };
      }
      yield* publish(scanId, { _tag: "Running" });
      return {
        _tag: "Run" as const,
        url: website.url,
        methodologyVersion: scan.methodology_version ?? methodologyVersion,
      };
    }),
  });

/**
 * Renews the slot of the scan before a run. The run step can run five times
 * after D1 or R2 errors, and one lease does not cover five slow runs. Without a
 * slot the scan does not run: it goes back to the scanner queue.
 *
 * `false`: the scan is no longer running. The check comes after the renewal,
 * because a cancel frees the slot after it changes the status. A renewal after
 * that would take the slot again, so this function then frees it.
 *
 * A queue that does not answer does not stop the scan: after two more tries on
 * a new stub, or after 10 seconds, the scan runs on the lease that it has. The
 * limit keeps the renewal short: the lease must still cover the run.
 */
const renewSlot = (scanId: string) =>
  Effect.gen(function* () {
    const answer = yield* askQueue(scanId, true, RENEWAL_LIMIT);
    if (!(yield* (yield* Scanning).isRunning(scanId))) {
      yield* leaveQueue(scanId);
      return false;
    }
    if (answer !== undefined && answer._tag !== "Granted") {
      return yield* new RunnerNotReady({ reason: "the scan has no slot", slotLost: true });
    }
    return true;
  });

/** Runs the scan and stores its document. Returns the checksum, not the document. */
const runStep = (
  scanId: string,
  target: { readonly url: string; readonly methodologyVersion: string },
  index: number,
) =>
  Activity.make({
    name: `run/${index}`,
    success: RunStepOutcome,
    error: Schema.Union([
      InfraError,
      RunnerNotReady,
      RunnerCrashed,
      RunnerOutOfMemory,
      DeadlineExceeded,
    ]),
    execute: Effect.gen(function* () {
      const scanning = yield* Scanning;
      const gateway = yield* RunnerGateway;
      const store = yield* ScanDocumentStore;
      const settings = yield* PipelineConfig;
      if (!(yield* renewSlot(scanId))) {
        return { _tag: "NotRunning" as const };
      }
      const outcome = yield* gateway.run({ scanId, ...target, deadlineMs: settings.deadlineMs });
      if (outcome._tag === "Failed") {
        return { _tag: "Failed" as const, reason: outcome.reason };
      }
      const detail = yield* scanning.getScanDetail(scanId);
      if (Option.isNone(detail) || detail.value.scan.status !== "running") {
        return { _tag: "NotRunning" as const };
      }
      const document = yield* withSnapshot(
        scanId,
        buildScanDocument({
          scan: detail.value.scan,
          website: detail.value.website,
          result: outcome.result,
          completedAt: yield* Clock.currentTimeMillis,
        }),
      );
      const stored = yield* store.put(scanId, document);
      return {
        _tag: "Stored" as const,
        sha256Hex: Hex.encode(stored.sha256),
        industry: outcome.result.scores.industry,
      };
    }),
  });

type Document = typeof ScanDocument.Type;

/**
 * The document with the public snapshot of each locale. The snapshot reads
 * no benchmark rates. A document that the report builder cannot read keeps
 * no snapshot: the failure is the same on each try, so the scan completes
 * and the error goes to the log. Phoenix fails the job instead.
 */
const withSnapshot = (scanId: string, document: Document) =>
  Result.match(withPublicSnapshot(document, projectionBuilder), {
    onFailure: (error) =>
      Effect.as(
        Effect.logError("Public snapshot failed").pipe(
          Effect.annotateLogs({ scanId, error: error._tag }),
        ),
        document,
      ),
    onSuccess: Effect.succeed,
  });

/**
 * The completion with the canonical projection. The projection reads no
 * benchmark rates, so a replayed step computes the same rows. A document
 * that the report builder cannot read completes with its stored headline.
 */
const completionFor = (scanId: string, document: Document, sha256: Uint8Array) =>
  Result.match(completionOf(document, sha256, projectionBuilder), {
    onFailure: (error) =>
      Effect.as(
        Effect.logError("Canonical projection failed").pipe(
          Effect.annotateLogs({ scanId, error: error._tag }),
        ),
        storedCompletionOf(document, sha256),
      ),
    onSuccess: Effect.succeed,
  });

const decodeDocument = (scanId: string, value: unknown) =>
  Schema.decodeUnknownEffect(ScanDocument)(value).pipe(
    Effect.mapError(
      (error) => new ScanDocumentError({ scanId, reason: "invalid", message: error.message }),
    ),
  );

/** `mark_scan_completed/2`: the completion batch from the stored document. */
const completeStep = (scanId: string, sha256Hex: string, industry: string | null) =>
  Activity.make({
    name: "complete",
    error: InfraError,
    execute: Effect.gen(function* () {
      const scanning = yield* Scanning;
      const store = yield* ScanDocumentStore;
      const sha = yield* Result.match(Hex.decode(sha256Hex), {
        onFailure: (error) =>
          Effect.fail(new ScanDocumentError({ scanId, reason: "invalid", message: error.message })),
        onSuccess: Effect.succeed,
      });
      const document = yield* decodeDocument(scanId, yield* store.get(scanId, sha));
      const completion = yield* completionFor(scanId, document, sha);
      yield* scanning.completeScan(completion);
      // A step that runs again finds the scan completed: the work after the
      // batch runs again too. Each part of it can run two times. A cancel
      // finds the scan canceled.
      const detail = yield* scanning.getScanDetail(scanId);
      if (Option.isNone(detail) || detail.value.scan.status !== "completed") {
        return;
      }
      const { website } = detail.value;
      if (industry !== null && website.category === null) {
        yield* scanning.updateWebsiteCategory(website.id, industry);
      }
      yield* scanning.touchWebsite(website.id);
      yield* publish(scanId, { _tag: "Completed" });
    }),
  });

/** `mark_scan_failed/2`. A scan that is no longer active stays as it is. */
const failStep = (scanId: string, message: string) =>
  Activity.make({
    name: "fail",
    error: InfraError,
    execute: Effect.gen(function* () {
      const scanning = yield* Scanning;
      const failed = yield* scanning.failScan(scanId, message);
      if (Option.isSome(failed)) {
        yield* publish(scanId, { _tag: "Failed", error: message });
      }
    }),
  });

/** Tells the subscribers that the scan waits for a container. */
const startingStep = (scanId: string, index: number, message: string) =>
  Activity.make({
    name: `starting/${index}`,
    execute: publish(scanId, { _tag: "Starting", message }),
  });

type AttemptResult =
  | { readonly _tag: "Done"; readonly outcome: RunStepOutcome }
  | { readonly _tag: "GiveUp"; readonly message: string };

interface AttemptCounts {
  readonly attempts: number;
  readonly notReady: number;
}

type ErrorDecision =
  | { readonly _tag: "Wait"; readonly counts: AttemptCounts }
  | { readonly _tag: "Again"; readonly counts: AttemptCounts }
  | { readonly _tag: "GiveUp"; readonly message: string };

/**
 * The decision after a runner error. A container that is not ready does not
 * use an attempt: the workflow sleeps and tries again. A crash or a deadline
 * uses an attempt.
 */
/** The failure text after the last attempt. */
const giveUpMessage = (error: Exclude<RunnerError, RunnerNotReady>): string => {
  switch (error._tag) {
    case "@isagentready/api/DeadlineExceeded":
      return timedOutMessage;
    case "@isagentready/api/RunnerOutOfMemory":
      return outOfMemoryMessage;
    case "@isagentready/api/RunnerCrashed":
      return crashedMessage(error.reason);
    default: {
      const exhaustive: never = error;
      return exhaustive;
    }
  }
};

const afterRunnerError = (
  error: RunnerError,
  counts: AttemptCounts,
  settings: PipelineSettings,
): ErrorDecision => {
  if (error._tag === "@isagentready/api/RunnerNotReady") {
    // The next attempt first waits in the scanner queue for a new slot.
    if (error.slotLost === true) {
      return { _tag: "Again", counts };
    }
    const notReady = counts.notReady + 1;
    return notReady >= settings.maxNotReadyTries
      ? { _tag: "GiveUp", message: crashedMessage("no scanner was ready") }
      : { _tag: "Wait", counts: { ...counts, notReady } };
  }
  const attempts = counts.attempts + 1;
  if (attempts < settings.maxAttempts) {
    return { _tag: "Again", counts: { ...counts, attempts } };
  }
  return { _tag: "GiveUp", message: giveUpMessage(error) };
};

const isRunnerError = (error: { readonly _tag: string }): error is RunnerError =>
  error._tag === "@isagentready/api/RunnerNotReady" ||
  error._tag === "@isagentready/api/RunnerCrashed" ||
  error._tag === "@isagentready/api/RunnerOutOfMemory" ||
  error._tag === "@isagentready/api/DeadlineExceeded";

/**
 * The slot of a later attempt: the workflow renews it, or waits again when
 * the lease ended. `undefined` when the attempt can run.
 */
const readmit = (scanId: string, index: number) =>
  Effect.map(waitForSlot(scanId, `${index}`, true), (slot): AttemptResult | undefined => {
    switch (slot) {
      case "Inactive":
        return { _tag: "Done", outcome: { _tag: "NotRunning" } };
      case "Busy":
        return { _tag: "GiveUp", message: busyMessage };
      case "Granted":
        return undefined;
      default: {
        const exhaustive: never = slot;
        return exhaustive;
      }
    }
  });

const startingMessage = (counts: AttemptCounts): string =>
  counts.notReady === 0 ? "Starting the scanner..." : "Waiting for a free scanner...";

/** Runs attempts until one gives a result, or no attempt is left. */
const runAttempts = (
  scanId: string,
  target: { readonly url: string; readonly methodologyVersion: string },
) =>
  Effect.gen(function* () {
    const settings = yield* PipelineConfig;
    let counts: AttemptCounts = { attempts: 0, notReady: 0 };
    for (let index = 0; ; index += 1) {
      // The first attempt has its slot from the queue before the start.
      const stop = index === 0 ? undefined : yield* readmit(scanId, index);
      if (stop !== undefined) {
        return stop;
      }
      yield* startingStep(scanId, index, startingMessage(counts));
      const step = yield* Effect.result(
        withInfraRetry(runStep(scanId, target, index), `run/${index}/retry`),
      );
      if (step._tag === "Success") {
        return { _tag: "Done", outcome: step.success } satisfies AttemptResult;
      }
      if (!isRunnerError(step.failure)) {
        return yield* step.failure;
      }
      const decision = afterRunnerError(step.failure, counts, settings);
      if (decision._tag === "GiveUp") {
        return { _tag: "GiveUp", message: decision.message } satisfies AttemptResult;
      }
      if (decision._tag === "Wait") {
        yield* DurableClock.sleep({
          name: `not-ready/${index}`,
          duration: settings.notReadyDelayMs,
          inMemoryThreshold: 0,
        });
      }
      counts = decision.counts;
    }
  });

/** Writes the end of the scan: the completion or the failure. */
const settleScan = (scanId: string, attempt: AttemptResult) => {
  if (attempt._tag === "GiveUp") {
    return withInfraRetry(failStep(scanId, attempt.message), "fail/retry");
  }
  const { outcome } = attempt;
  switch (outcome._tag) {
    case "Stored":
      return withInfraRetry(
        completeStep(scanId, outcome.sha256Hex, outcome.industry),
        "complete/retry",
      );
    case "Failed":
      return withInfraRetry(failStep(scanId, failureMessage(outcome.reason)), "fail/retry");
    case "NotRunning":
      return Effect.void;
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

/** Starts, runs and ends a scan that has a slot. */
const runWithSlot = (scanId: string) =>
  Effect.gen(function* () {
    const start = yield* withInfraRetry(startStep(scanId), "start/retry");
    if (start._tag === "Skip") {
      yield* Effect.logInfo("Scan skipped").pipe(
        Effect.annotateLogs({ scanId, reason: start.reason }),
      );
      return;
    }
    yield* settleScan(scanId, yield* runAttempts(scanId, start));
  });

/** The body of the scan workflow. */
export const scanPipeline = ({
  scanId,
}: {
  readonly scanId: string;
}): Effect.Effect<
  void,
  DatabaseError | LimitExceeded | ScanDocumentError,
  | Scanning
  | ScanDocumentStore
  | RunnerGateway
  | ProgressSink
  | ScanAdmission
  | WorkflowEngine.WorkflowEngine
  | WorkflowEngine.WorkflowInstance
> =>
  Effect.gen(function* () {
    const slot = yield* waitForSlot(scanId, "0", false);
    if (slot === "Inactive") {
      yield* Effect.logInfo("Scan skipped").pipe(
        Effect.annotateLogs({ scanId, reason: "inactive" }),
      );
      return;
    }
    if (slot === "Busy") {
      yield* withInfraRetry(releaseStep(scanId, "release"), "release/retry");
      yield* withInfraRetry(failStep(scanId, busyMessage), "fail/retry");
      return;
    }
    const ran = yield* Effect.exit(runWithSlot(scanId));
    // An interrupt suspends or cancels the workflow. A cancel frees the slot itself.
    if (Exit.isFailure(ran) && Cause.hasInterrupts(ran.cause)) {
      return yield* ran;
    }
    // An error or a defect that is left after the retries must still free the slot.
    yield* withInfraRetry(releaseStep(scanId, "release"), "release/retry");
    yield* ran;
  });
