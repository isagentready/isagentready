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
 * A page scan runs through the same steps. Its lifecycle
 * (`pageLifecycle.ts`) gives the reads and the writes of its own tables.
 *
 * docs/architecture/scan-pipeline.md describes the state machine.
 */
import { DatabaseError, LimitExceeded, ScanDocumentError } from "@isagentready/db/Errors";
import type { PageScanning } from "@isagentready/db/PageScanning";
import type { PageScanDocumentStore, ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { Scanning } from "@isagentready/db/Scanning";
import type { ProgressUpdate } from "@isagentready/scan-progress/messages";
import { FailureReason, PageScanResult, ScanResult } from "@isagentready/scan-runner/protocol";
import { currentMethodologyVersion as methodologyVersion } from "@isagentready/scanner/current-version";
import * as Cause from "effect/Cause";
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
import { causeLogFields } from "../http/frame/defect.ts";
import { AdmitOutcome, waitInQueue, withInfraRetry } from "../workflow/steps.ts";
import { type AdmissionPolicy, ScanAdmission } from "./admission.ts";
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
import type { ScanKind } from "./kind.ts";
import { olderRunner, type ScanLifecycle, siteLifecycle } from "./lifecycle.ts";
import { pageLifecycle } from "./pageLifecycle.ts";

/** One scan run, as the scan runner host returns it. */
const RunnerOutcome = Schema.Union([
  Schema.TaggedStruct("Completed", { result: ScanResult }),
  Schema.TaggedStruct("PageCompleted", { result: PageScanResult }),
  Schema.TaggedStruct("Failed", {
    reason: FailureReason,
    target: Schema.optionalKey(Schema.Literal("page")),
  }),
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
      readonly kind: ScanKind;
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
  /** The hard stop of one attempt of a site scan. */
  readonly deadlineMs: number;
  /** The hard stop of one attempt of a page scan. */
  readonly pageDeadlineMs: number;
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
 * A page scan of a normal site takes some seconds, and it needs at most 82
 * seconds. Its deadline of 60 seconds stops only a scan of a very slow site.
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
  pageDeadlineMs: 60_000,
  maxAttempts: 3,
  notReadyDelayMs: 15_000,
  maxNotReadyTries: 40,
  capacity: 4,
  queuePollMs: 10_000,
  maxQueueWaitMs: 30 * 60_000,
};

/** The hard stop of one attempt of a scan of this kind. */
const deadlineOf = (settings: PipelineSettings, kind: ScanKind): number =>
  kind === "page" ? settings.pageDeadlineMs : settings.deadlineMs;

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

/**
 * The scan workflow. Its execution id is the scan id, so a second start is the
 * same run. A payload without `kind` is a site scan, also a payload that an
 * older version stored.
 */
export const ScanWorkflow = Workflow.make("Scan", {
  payload: { scanId: Schema.String, kind: Schema.optionalKey(Schema.Literal("page")) },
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

type LifecycleServices = Scanning | ScanDocumentStore | PageScanning | PageScanDocumentStore;

/** One run of the workflow: the scan, its kind and the functions of the kind. */
interface ScanJob {
  readonly scanId: string;
  readonly kind: ScanKind;
  readonly lifecycle: ScanLifecycle<LifecycleServices>;
}

const lifecycles: Readonly<Record<ScanKind, ScanLifecycle<LifecycleServices>>> = {
  site: siteLifecycle,
  page: pageLifecycle,
};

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
          Effect.logWarning(message).pipe(
            Effect.annotateLogs({ scanId, ...causeLogFields(cause) }),
          ),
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
const askQueue = (
  { kind, scanId }: Pick<ScanJob, "kind" | "scanId">,
  resume: boolean,
  limit: Duration.Input,
) =>
  Effect.gen(function* () {
    const admission = yield* ScanAdmission;
    const policy = admissionPolicy(yield* PipelineConfig);
    return yield* Effect.suspend(() => admission.acquire(scanId, policy, resume, kind)).pipe(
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

/** Only a pending or a running scan can run. */
const isActive = (status: string): boolean => status === "pending" || status === "running";

/**
 * Asks the scanner queue for a slot. A queued scan shows its position. A queue
 * that gives no answer counts as a full queue: the scan fails with the message
 * of a busy scanner, because a scan must not run without a slot.
 */
const admitStep = ({ kind, lifecycle, scanId }: ScanJob, name: string, resume: boolean) =>
  Activity.make({
    name,
    success: AdmitOutcome,
    error: InfraError,
    execute: Effect.gen(function* () {
      const status = yield* lifecycle.status(scanId);
      if (Option.isNone(status) || !isActive(status.value)) {
        yield* leaveQueue(scanId);
        return { _tag: "Inactive" as const };
      }
      const outcome = (yield* askQueue({ kind, scanId }, resume, QUEUE_LIMIT)) ?? {
        _tag: "Full" as const,
      };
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
          Effect.logWarning("Runner settle failed").pipe(
            Effect.annotateLogs({ scanId, ...causeLogFields(cause) }),
          ),
        ),
      );
      yield* leaveQueue(scanId);
    }),
  });

/**
 * Waits in the scanner queue until the scan has a slot. `Busy`: the longest
 * wait ended, or the queue was full.
 */
const waitForSlot = (job: ScanJob, label: string, resume: boolean) =>
  Effect.gen(function* () {
    const settings = yield* PipelineConfig;
    return yield* waitInQueue({
      ask: (tick) =>
        withInfraRetry(
          admitStep(job, `admit/${label}/${tick}`, resume),
          `admit/${label}/${tick}/retry`,
        ),
      label: `${label}/`,
      pollMs: settings.queuePollMs,
      maxWaitMs: settings.maxQueueWaitMs,
    });
  });

/** `perform/1` of `ScanJob`: skip a terminal scan, then mark the scan running. */
const startStep = ({ lifecycle, scanId }: ScanJob) =>
  Activity.make({
    name: "start",
    success: StartOutcome,
    error: InfraError,
    execute: Effect.gen(function* () {
      const target = yield* lifecycle.target(scanId);
      if (Option.isNone(target)) {
        return { _tag: "Skip" as const, reason: "missing" };
      }
      if (!isActive(target.value.status)) {
        return { _tag: "Skip" as const, reason: target.value.status };
      }
      if (!(yield* lifecycle.markRunning(scanId))) {
        return { _tag: "Skip" as const, reason: "not_startable" };
      }
      yield* publish(scanId, { _tag: "Running" });
      return {
        _tag: "Run" as const,
        url: target.value.url,
        methodologyVersion: target.value.methodologyVersion ?? methodologyVersion,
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
const renewSlot = ({ kind, lifecycle, scanId }: ScanJob) =>
  Effect.gen(function* () {
    const answer = yield* askQueue({ kind, scanId }, true, RENEWAL_LIMIT);
    if (!(yield* lifecycle.isRunning(scanId))) {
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
  job: ScanJob,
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
      const { kind, lifecycle, scanId } = job;
      const gateway = yield* RunnerGateway;
      const settings = yield* PipelineConfig;
      if (!(yield* renewSlot(job))) {
        return { _tag: "NotRunning" as const };
      }
      const outcome = yield* gateway.run({
        scanId,
        ...target,
        deadlineMs: deadlineOf(settings, kind),
        kind,
      });
      if (outcome._tag === "Failed") {
        if (kind === "page" && outcome.target !== "page") {
          return yield* new RunnerNotReady({ reason: olderRunner });
        }
        return { _tag: "Failed" as const, reason: outcome.reason };
      }
      const stored = yield* lifecycle.store(scanId, outcome);
      if (Option.isNone(stored)) {
        return { _tag: "NotRunning" as const };
      }
      return {
        _tag: "Stored" as const,
        sha256Hex: Hex.encode(stored.value.document.sha256),
        industry: stored.value.industry,
      };
    }),
  });

/** `mark_scan_completed/2`: the completion batch from the stored document. */
const completeStep = ({ lifecycle, scanId }: ScanJob, sha256Hex: string, industry: string | null) =>
  Activity.make({
    name: "complete",
    error: InfraError,
    execute: Effect.gen(function* () {
      const sha = yield* Result.match(Hex.decode(sha256Hex), {
        onFailure: (error) =>
          Effect.fail(new ScanDocumentError({ scanId, reason: "invalid", message: error.message })),
        onSuccess: Effect.succeed,
      });
      if (yield* lifecycle.complete(scanId, sha, industry)) {
        yield* publish(scanId, { _tag: "Completed" });
      }
    }),
  });

/** `mark_scan_failed/2`. A scan that is no longer active stays as it is. */
const failStep = ({ lifecycle, scanId }: ScanJob, message: string) =>
  Activity.make({
    name: "fail",
    error: InfraError,
    execute: Effect.gen(function* () {
      if (yield* lifecycle.fail(scanId, message)) {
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
const readmit = (job: ScanJob, index: number) =>
  Effect.map(waitForSlot(job, `${index}`, true), (slot): AttemptResult | undefined => {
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
  job: ScanJob,
  target: { readonly url: string; readonly methodologyVersion: string },
) =>
  Effect.gen(function* () {
    const settings = yield* PipelineConfig;
    let counts: AttemptCounts = { attempts: 0, notReady: 0 };
    for (let index = 0; ; index += 1) {
      // The first attempt has its slot from the queue before the start.
      const stop = index === 0 ? undefined : yield* readmit(job, index);
      if (stop !== undefined) {
        return stop;
      }
      yield* startingStep(job.scanId, index, startingMessage(counts));
      const step = yield* Effect.result(
        withInfraRetry(runStep(job, target, index), `run/${index}/retry`),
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
const settleScan = (job: ScanJob, attempt: AttemptResult) => {
  if (attempt._tag === "GiveUp") {
    return withInfraRetry(failStep(job, attempt.message), "fail/retry");
  }
  const { outcome } = attempt;
  switch (outcome._tag) {
    case "Stored":
      return withInfraRetry(
        completeStep(job, outcome.sha256Hex, outcome.industry),
        "complete/retry",
      );
    case "Failed":
      return withInfraRetry(failStep(job, failureMessage(outcome.reason)), "fail/retry");
    case "NotRunning":
      return Effect.void;
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

/** Starts, runs and ends a scan that has a slot. */
const runWithSlot = (job: ScanJob) =>
  Effect.gen(function* () {
    const start = yield* withInfraRetry(startStep(job), "start/retry");
    if (start._tag === "Skip") {
      yield* Effect.logInfo("Scan skipped").pipe(
        Effect.annotateLogs({ scanId: job.scanId, reason: start.reason }),
      );
      return;
    }
    yield* settleScan(job, yield* runAttempts(job, start));
  });

/** The body of the scan workflow. */
export const scanPipeline = ({
  kind: pageKind,
  scanId,
}: typeof ScanWorkflow.payloadSchema.Type): Effect.Effect<
  void,
  DatabaseError | LimitExceeded | ScanDocumentError,
  | LifecycleServices
  | RunnerGateway
  | ProgressSink
  | ScanAdmission
  | WorkflowEngine.WorkflowEngine
  | WorkflowEngine.WorkflowInstance
> =>
  Effect.gen(function* () {
    const kind: ScanKind = pageKind ?? "site";
    const job: ScanJob = { scanId, kind, lifecycle: lifecycles[kind] };
    const slot = yield* waitForSlot(job, "0", false);
    if (slot === "Inactive") {
      yield* Effect.logInfo("Scan skipped").pipe(
        Effect.annotateLogs({ scanId, reason: "inactive" }),
      );
      return;
    }
    if (slot === "Busy") {
      yield* withInfraRetry(releaseStep(scanId, "release"), "release/retry");
      yield* withInfraRetry(failStep(job, busyMessage), "fail/retry");
      return;
    }
    const ran = yield* Effect.exit(runWithSlot(job));
    // An interrupt suspends or cancels the workflow. A cancel frees the slot itself.
    if (Exit.isFailure(ran) && Cause.hasInterrupts(ran.cause)) {
      return yield* ran;
    }
    // An error or a defect that is left after the retries must still free the slot.
    yield* withInfraRetry(releaseStep(scanId, "release"), "release/retry");
    yield* ran;
  });
