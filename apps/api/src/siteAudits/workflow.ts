/**
 * The audit workflow: the replacement of the Oban `AuditJob` on the
 * dedicated `audits` queue.
 *
 * 1. `admit/<tick>`: wait in the audit queue for a free slot. The run stays
 *    queued meanwhile. The audit queue is its own object with its own
 *    slots, so audits never take a slot of the free scans.
 *    `queue-timeout`: the run fails when its longest wait ends or the queue
 *    is full. A run that another instance claimed stays as it is.
 * 2. `claim`: `claimAuditRun` starts the attempt of this instance.
 * 3. `step/<n>/<try>`: one `auditStep` per activity: the first page and the
 *    discovery, then one page per step, then the report. Each step renews
 *    the slot. The network part runs in the audit runner container.
 * 4. `skip/<n>`: a page that stopped the runner two times is recorded as
 *    failed, and the crawl continues.
 * 5. `end`: free the slot and stop the container.
 *
 * Every step is safe to repeat: the domain functions compare and set on
 * the run status, the generation, the attempt and the stored crawl
 * position. Two instances of one run cannot both write a step.
 */
import { DatabaseError, LimitExceeded } from "@isagentready/db/Errors";
import type { SiteAuditRunRow } from "@isagentready/db/Rows";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import { auditTimeoutMillis } from "@isagentready/site-audits/engine";
import {
  auditStep,
  type ClaimedRun,
  claimAuditRun,
  endAuditRun,
  failUnclaimedRun,
  ReportStore,
  skipAuditPage,
} from "@isagentready/site-audits/runs";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Activity, DurableClock, Workflow, type WorkflowEngine } from "effect/workflow";
import { causeLogFields } from "../http/frame/defect.ts";
import type { AdmissionPolicy, Admission } from "../scans/admission.ts";
import { AdmitOutcome, waitInQueue, withInfraRetry } from "../workflow/steps.ts";
import {
  type AuditAttempt,
  AuditRunnerGateway,
  defaultStepLimits,
  remoteAuditEngine,
  type StepLimits,
} from "./engine.ts";

/** The audit queue: the slots of the running audits and the audits that wait. */
export class AuditAdmission extends Context.Service<
  AuditAdmission,
  {
    readonly acquire: (
      run: AuditAttempt,
      policy: AdmissionPolicy,
      resume: boolean,
    ) => Effect.Effect<Admission>;
    /** Frees the place of a run, unless a later attempt asked for it. */
    readonly release: (run: AuditAttempt) => Effect.Effect<void>;
    /** `true` while a live workflow of the run holds a slot or a fresh queue entry. */
    readonly holds: (runId: string, staleMs: number) => Effect.Effect<boolean>;
    /** The place of a queued run in the audit queue (1 is next), or `null`. */
    readonly place: (runId: string, staleMs: number) => Effect.Effect<number | null>;
  }
>()("@isagentready/api/AuditAdmission") {}

export interface AuditPipelineSettings {
  readonly limits: StepLimits;
  /** The audits that run at the same time: the slots of the audit queue. */
  readonly capacity: number;
  /** The wait between two questions of a queued audit for a free slot. */
  readonly queuePollMs: number;
  /**
   * The longest wait in the audit queue. Then the workflow claims the run
   * and fails it, so the owner can retry it later.
   */
  readonly maxQueueWaitMs: number;
  /** The wait before the next try when no runner is ready. */
  readonly notReadyDelayMs: number;
  /** The tries without a ready runner before the run fails. */
  readonly maxNotReadyTries: number;
  /**
   * The most steps of one run: the first step, at most 500 pages, the
   * report and a margin. A run that needs more fails.
   */
  readonly maxSteps: number;
  /**
   * The hard stop of one audit after its claim: the time budget of the
   * crawl (60 minutes, `auditTimeoutMillis`) and one page deadline.
   */
  readonly auditDeadlineMs: number;
}

export const defaultAuditPipelineSettings: AuditPipelineSettings = {
  limits: defaultStepLimits,
  capacity: 1,
  queuePollMs: 60_000,
  maxQueueWaitMs: 24 * 3_600_000,
  notReadyDelayMs: 15_000,
  maxNotReadyTries: 40,
  maxSteps: 520,
  auditDeadlineMs: auditTimeoutMillis + defaultStepLimits.pageDeadlineMs,
};

export const AuditPipelineConfig = Context.Reference<AuditPipelineSettings>(
  "@isagentready/api/AuditPipelineConfig",
  { defaultValue: () => defaultAuditPipelineSettings },
);

/**
 * The rules of the audit queue. A lease covers one step with a retry after
 * a D1 or R2 error, the container start and a margin. Each step renews it.
 * A queued audit that missed three questions leaves the queue.
 */
export const auditAdmissionPolicy = (settings: AuditPipelineSettings): AdmissionPolicy => ({
  capacity: settings.capacity,
  leaseMs: 2 * settings.limits.prepareDeadlineMs + settings.notReadyDelayMs + 90_000,
  staleMs: 3 * settings.queuePollMs + 60_000,
  maxQueued: 200,
});

const InfraError = Schema.Union([DatabaseError, LimitExceeded]);

/** The audit workflow. One instance runs one attempt of one run. */
export const AuditWorkflow = Workflow.make("SiteAudit", {
  payload: {
    runId: Schema.String,
    generation: Schema.Int,
    attempt: Schema.Int,
    /** `<run id>-<generation>-<attempt>` (`workflowStart`). */
    instanceId: Schema.String,
  },
  success: Schema.Void,
  error: InfraError,
  idempotencyKey: ({ instanceId }) => instanceId,
});

type AuditWorkflowPayload = typeof AuditWorkflow.payloadSchema.Type;

/** The attempt that the instance runs, without the other fields of its payload. */
const attemptOf = ({ runId, attempt }: AuditWorkflowPayload): AuditAttempt => ({ runId, attempt });

/** The run and the attempt that claimed it, for each write to the database. */
const claimedOf = ({ runId, generation, attempt }: AuditWorkflowPayload): ClaimedRun => ({
  runId,
  generation,
  attempt,
});

const isActive = (runId: string) =>
  Effect.map(
    Effect.flatMap(Effect.service(SiteAudits), (audits) => audits.getRunWithOrder(runId)),
    (found) =>
      Option.isSome(found) &&
      (found.value.run.status === "queued" || found.value.run.status === "running"),
  );

const admitStep = (run: AuditAttempt, name: string) =>
  Activity.make({
    name,
    success: AdmitOutcome,
    error: InfraError,
    execute: Effect.gen(function* () {
      const admission = yield* AuditAdmission;
      if (!(yield* isActive(run.runId))) {
        yield* admission.release(run);
        return { _tag: "Inactive" as const };
      }
      return yield* admission.acquire(run, auditAdmissionPolicy(yield* AuditPipelineConfig), false);
    }),
  });

/** Waits in the audit queue until the run has a slot. `Busy`: the longest wait ended or the queue is full. */
const waitForSlot = (run: AuditAttempt, label: string) =>
  Effect.gen(function* () {
    const settings = yield* AuditPipelineConfig;
    return yield* waitInQueue({
      ask: (tick) =>
        withInfraRetry(admitStep(run, `admit/${label}${tick}`), `admit/${label}${tick}/retry`),
      label,
      pollMs: settings.queuePollMs,
      maxWaitMs: settings.maxQueueWaitMs,
    });
  });

const ClaimOutcome = Schema.Union([
  Schema.TaggedStruct("Claimed", {}),
  Schema.TaggedStruct("Stop", { reason: Schema.String }),
]);

const claimStep = (payload: AuditWorkflowPayload) =>
  Activity.make({
    name: "claim",
    success: ClaimOutcome,
    error: InfraError,
    execute: Effect.map(
      claimAuditRun(payload.runId, payload.attempt, payload.generation),
      (outcome) =>
        outcome.kind === "claimed"
          ? { _tag: "Claimed" as const }
          : { _tag: "Stop" as const, reason: outcome.reason },
    ),
  });

const StepResult = Schema.Union([
  Schema.TaggedStruct("Continue", {}),
  Schema.TaggedStruct("Finished", { status: Schema.Literals(["completed", "failed"]) }),
  Schema.TaggedStruct("Stop", { reason: Schema.String }),
  /**
   * The runner gave no result. `notReady`: no runner started. `position`: the
   * crawl position of the step. A result of an earlier Worker has none.
   */
  Schema.TaggedStruct("RunnerLost", {
    notReady: Schema.Boolean,
    position: Schema.optionalKey(Schema.Int),
  }),
  /** The run lost its slot in the audit queue. */
  Schema.TaggedStruct("Requeue", {}),
]);
type StepResult = typeof StepResult.Type;

const attemptReplaced = { _tag: "Stop", reason: "attempt_replaced" } as const;

/** The hard stop of the audit: the run ends when its time since the claim passed the deadline. */
const pastDeadline = ({ started_at: startedAt }: SiteAuditRunRow, deadlineMs: number) =>
  Effect.map(Clock.currentTimeMillis, (now) => startedAt !== null && now - startedAt > deadlineMs);

const outcomeOf = (outcome: Effect.Success<ReturnType<typeof auditStep>>): StepResult => {
  switch (outcome.kind) {
    case "continue":
      return { _tag: "Continue" };
    case "finished":
      return { _tag: "Finished", status: outcome.status };
    case "stop":
      return { _tag: "Stop", reason: outcome.reason };
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

/**
 * Ends the claimed run: with the report that this attempt stored, else as
 * failed. When R2 does not answer, the workflow stops, and the rescue pass
 * ends the run or starts it again.
 */
const endClaimed = (claimed: ClaimedRun, reason: string) =>
  endAuditRun(claimed, reason).pipe(
    Effect.catchTag("@isagentready/db/ScanDocumentError", Effect.die),
  );

/** One audit step. It renews the slot of the run first. */
const runStep = (payload: AuditWorkflowPayload, name: string) =>
  Activity.make({
    name,
    success: StepResult,
    error: InfraError,
    execute: Effect.gen(function* () {
      const claimed = claimedOf(payload);
      const run = attemptOf(payload);
      const settings = yield* AuditPipelineConfig;
      const slot = yield* (yield* AuditAdmission).acquire(
        run,
        auditAdmissionPolicy(settings),
        true,
      );
      if (slot._tag === "Inactive") {
        return attemptReplaced;
      }
      if (slot._tag !== "Granted") {
        return { _tag: "Requeue" as const };
      }
      const found = yield* (yield* SiteAudits).getRunWithOrder(claimed.runId);
      if (Option.isNone(found)) {
        return { _tag: "Stop" as const, reason: "not_running" };
      }
      const before = found.value.run;
      if (yield* pastDeadline(before, settings.auditDeadlineMs)) {
        return Option.match(yield* endClaimed(claimed, "timeout"), {
          onNone: () => attemptReplaced,
          onSome: (status) => ({ _tag: "Finished" as const, status }),
        });
      }
      return yield* auditStep(claimed).pipe(
        Effect.map(outcomeOf),
        Effect.catchTags({
          "@isagentready/site-audits/AuditEngineUnavailable": (error) =>
            Effect.succeed<StepResult>(
              // The run belongs to a later attempt: this one ends and does not fail the run.
              error.reason === "replaced"
                ? attemptReplaced
                : {
                    _tag: "RunnerLost",
                    notReady: error.reason === "not_ready",
                    position: before.crawl_position,
                  },
            ),
          // Another instance wrote this step first: the next step reads the crawl again.
          "@isagentready/db/BatchConflict": () => Effect.succeed<StepResult>({ _tag: "Continue" }),
        }),
        Effect.provide(remoteAuditEngine(run, settings.limits)),
      );
    }),
  });

const skipStep = (claimed: ClaimedRun, index: number, position: number | undefined) =>
  Activity.make({
    name: `skip/${index}`,
    success: StepResult,
    error: InfraError,
    execute: skipAuditPage(claimed, "runner_stopped", position).pipe(
      Effect.map(outcomeOf),
      Effect.catchTag("@isagentready/db/BatchConflict", () =>
        Effect.succeed({ _tag: "Continue" as const }),
      ),
    ),
  });

const failStep = (claimed: ClaimedRun, reason: string) =>
  Activity.make({
    name: `fail/${reason}`,
    error: InfraError,
    execute: Effect.asVoid(endClaimed(claimed, reason)),
  });

/** Fails the run of an instance that got no slot. `false`: the place belongs to another instance. */
const queueTimeoutStep = (claimed: ClaimedRun) =>
  Activity.make({
    name: "queue-timeout",
    success: Schema.Boolean,
    error: InfraError,
    execute: failUnclaimedRun(claimed, "queue_timeout"),
  });

/**
 * Frees the slot and stops the container. A later attempt can already use them: it keeps them.
 * A failure only logs, and does not keep the other call back: the lease frees the slot later.
 */
export const endAttempt = (
  run: AuditAttempt,
): Effect.Effect<void, never, AuditAdmission | AuditRunnerGateway> =>
  Effect.gen(function* () {
    const admission = yield* AuditAdmission;
    const gateway = yield* AuditRunnerGateway;
    yield* Effect.forEach(
      // A lookup of an object can fail before it gives an effect.
      [Effect.suspend(() => admission.release(run)), Effect.suspend(() => gateway.stop(run))],
      Effect.catchCause((cause) =>
        Effect.logWarning("Audit end failed").pipe(
          Effect.annotateLogs({ runId: run.runId, ...causeLogFields(cause) }),
        ),
      ),
      { discard: true },
    );
  });

const endStep = (run: AuditAttempt) => Activity.make({ name: "end", execute: endAttempt(run) });

type StepServices = SiteAudits | ReportStore | AuditRunnerGateway | AuditAdmission;

/**
 * Runs the steps of a claimed run until it finishes. A step whose runner
 * was not ready waits and runs again; a page that stopped the runner runs
 * one more time and is then skipped.
 */
/** What the workflow does after one try of a step. */
type Move = "next" | "end" | "again" | "wait" | "skip" | "give_up" | "requeue";

/** The move after a try: a lost runner waits (not ready), runs again once, or is skipped. */
const nextMove = (
  result: StepResult,
  stops: number,
  notReady: number,
  maxNotReadyTries: number,
): Move => {
  switch (result._tag) {
    case "RunnerLost":
      if (result.notReady) {
        return notReady + 1 >= maxNotReadyTries ? "give_up" : "wait";
      }
      // A page that stopped the runner runs one more time; a not-ready wait does not count.
      return stops === 0 ? "again" : "skip";
    case "Requeue":
      return "requeue";
    case "Continue":
      return "next";
    case "Finished":
    case "Stop":
      return "end";
    default: {
      const exhaustive: never = result;
      return exhaustive;
    }
  }
};

/** The end of a step: the next step, or the end of the run with the reason of a failure. */
type StepEnd =
  | { readonly _tag: "Next" }
  | { readonly _tag: "End"; readonly failure: string | null };

const next: StepEnd = { _tag: "Next" };
const end = (failure: string | null): StepEnd => ({ _tag: "End", failure });

/** One try of a step, and where it stands. */
interface Try {
  readonly payload: AuditWorkflowPayload;
  readonly index: number;
  readonly attempt: number;
  /** The crawl position of a step that lost its runner. */
  readonly position: number | undefined;
  readonly budget: { notReady: number };
  readonly settings: AuditPipelineSettings;
}

/** `retry`: the step runs again. Any other value ends the step. */
type TryEnd = StepEnd | "retry";

const retry = Effect.succeed<TryEnd>("retry");

/** The work of each move. */
const moves: Readonly<
  Record<
    Move,
    (
      context: Try,
    ) => Effect.Effect<
      TryEnd,
      DatabaseError | LimitExceeded,
      StepServices | WorkflowEngine.WorkflowEngine | WorkflowEngine.WorkflowInstance
    >
  >
> = {
  next: () => Effect.succeed(next),
  end: () => Effect.succeed(end(null)),
  again: () => retry,
  give_up: () => Effect.succeed(end("runner_unavailable")),
  wait: (context) =>
    Effect.andThen(
      Effect.sync(() => {
        context.budget.notReady += 1;
      }),
      Effect.as(
        DurableClock.sleep({
          name: `not-ready/${context.index}/${context.attempt}`,
          duration: context.settings.notReadyDelayMs,
          inMemoryThreshold: 0,
        }),
        "retry" as const,
      ),
    ),
  requeue: (context) =>
    Effect.map(
      waitForSlot(attemptOf(context.payload), `requeue/${context.index}/${context.attempt}/`),
      (slot): TryEnd => {
        if (slot === "Granted") {
          return "retry";
        }
        return end(slot === "Inactive" ? null : "queue_timeout");
      },
    ),
  skip: (context) =>
    Effect.map(
      withInfraRetry(
        skipStep(claimedOf(context.payload), context.index, context.position),
        `skip/${context.index}/retry`,
      ),
      (skipped): TryEnd => (skipped._tag === "Continue" ? next : end(null)),
    ),
};

/** The tries of one step, until it continues the crawl or ends the run. */
const tryStep = (payload: AuditWorkflowPayload, index: number, budget: { notReady: number }) =>
  Effect.gen(function* () {
    const settings = yield* AuditPipelineConfig;
    let stops = 0;
    let stoppedAt: number | undefined;
    for (let attempt = 0; ; attempt += 1) {
      const name = `step/${index}/${attempt}`;
      const result = yield* withInfraRetry(runStep(payload, name), `${name}/retry`);
      if (result._tag === "RunnerLost" && result.position !== stoppedAt) {
        // An activity that runs again can reach the next page. Each page has its own stops.
        stops = 0;
        stoppedAt = result.position;
      }
      const move = nextMove(result, stops, budget.notReady, settings.maxNotReadyTries);
      stops += move === "again" ? 1 : 0;
      const outcome = yield* moves[move]({
        payload,
        index,
        attempt,
        position: stoppedAt,
        budget,
        settings,
      });
      if (outcome !== "retry") {
        return outcome;
      }
    }
  });

/**
 * Runs the steps of a claimed run until it finishes. The result is the
 * reason of a failure, or `null`.
 */
const runSteps = (payload: AuditWorkflowPayload) =>
  Effect.gen(function* () {
    const settings = yield* AuditPipelineConfig;
    const budget = { notReady: 0 };
    for (let index = 0; index < settings.maxSteps; index += 1) {
      const stepEnd = yield* tryStep(payload, index, budget);
      if (stepEnd._tag === "End") {
        return stepEnd.failure;
      }
    }
    return "step_limit";
  });

/** The body of the audit workflow. */
export const auditPipeline = (
  payload: AuditWorkflowPayload,
): Effect.Effect<
  void,
  DatabaseError | LimitExceeded,
  StepServices | WorkflowEngine.WorkflowEngine | WorkflowEngine.WorkflowInstance
> =>
  Effect.gen(function* () {
    const slot = yield* waitForSlot(attemptOf(payload), "");
    if (slot === "Inactive") {
      return;
    }
    if (slot === "Busy") {
      return yield* endWithoutSlot(payload);
    }
    // The slot and the container end also when a step fails after its retries. A durable sleep
    // suspends the workflow with an interrupt: that is no end, so `end` does not run then.
    yield* claimAndRun(payload).pipe(
      Effect.onError((cause) =>
        Cause.hasInterruptsOnly(cause) ? Effect.void : endStep(attemptOf(payload)),
      ),
    );
    yield* endStep(attemptOf(payload));
  });

/**
 * A run that waited the longest wait fails visibly, so its owner can retry it.
 * When another instance runs the run, that instance also has the slot and the
 * container: this one leaves them alone.
 */
const endWithoutSlot = (payload: AuditWorkflowPayload) =>
  Effect.gen(function* () {
    const claimed = claimedOf(payload);
    if (yield* withInfraRetry(queueTimeoutStep(claimed), "queue-timeout/retry")) {
      yield* endStep(attemptOf(payload));
      return;
    }
    yield* Effect.logInfo("Audit run skipped").pipe(
      Effect.annotateLogs({ runId: payload.runId, reason: "queue_timeout" }),
    );
  });

const claimAndRun = (payload: AuditWorkflowPayload) =>
  Effect.gen(function* () {
    const claim = yield* withInfraRetry(claimStep(payload), "claim/retry");
    if (claim._tag === "Stop") {
      yield* Effect.logInfo("Audit run skipped").pipe(
        Effect.annotateLogs({ runId: payload.runId, reason: claim.reason }),
      );
      return;
    }
    const failure = yield* runSteps(payload);
    if (failure !== null) {
      yield* withInfraRetry(failStep(claimedOf(payload), failure), `fail/${failure}/retry`);
    }
  });
