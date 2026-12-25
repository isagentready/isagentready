/**
 * The consumer of the benchmark queue, the `ScanStarter` bridge to the scan
 * initiation pipeline, and the Cron Trigger sweep.
 *
 * Retry rules:
 * - `sweepBenchmarks` runs every 5 minutes, calls `dueWaveWork`, enqueues one
 *   `Rescan` message per due observation, and calls `finalizeWave` for each
 *   due wave.
 * - `handleBenchmarkBody` decodes one queue message and runs `rescanObservation`.
 *   Planned deferrals (`busy` or `rate_limited`) ack cleanly without stacking
 *   delayed messages; the next 5-minute `sweepBenchmarks` tick retries them.
 * - A database or storage failure fails the message so Cloudflare Queues
 *   retries it up to 5 times before moving it to `BenchmarkJobsDeadLetters`.
 * - Normal wait states during finalization (`observations_incomplete`,
 *   `report_not_collecting`, missing scan documents within the 24-hour grace
 *   window) are not errors; the next sweep tries again.
 */
import {
  dueWaveWork,
  finalizeWave,
  rescanObservation,
  type ScanStart,
  ScanStarter,
} from "@isagentready/benchmarks/waves";
import type { Benchmarks } from "@isagentready/db/Benchmarks";
import type { QueryError } from "@isagentready/db/Errors";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { Scanning } from "@isagentready/db/Scanning";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import { causeLogFields } from "../http/frame/defect.ts";
import {
  type InitiationError,
  type InitiationSettings,
  initiateScans,
  type ScanWorkflows,
} from "../scans/initiation.ts";
import type { ProgressSink } from "../scans/pipeline.ts";
import type { ScanQuota } from "../scans/quota.ts";
import {
  BenchmarkDeadLetters,
  BenchmarkJobs,
  type BenchmarkJobSendFailed,
  type BenchmarkMessage,
  benchmarkTagOf,
  decodeBenchmarkMessage,
  sendBenchmarkNow,
} from "./messages.ts";

/**
 * Maximum due rescans enqueued per 5-minute sweep. Matches the hourly global
 * benchmark quota (`benchmarkScansGlobalPerHour: 25`) so a large wave does not
 * flood the queue with excess rate-limited retries on every tick.
 */
const BENCHMARK_RESCAN_SWEEP_LIMIT = 25;

type InitiationServices =
  | Scanning
  | ScanQuota
  | ScanWorkflows
  | ProgressSink
  | SecureRandom.SecureRandom;

/** Maps an initiation failure to the benchmark `ScanStart` union or propagates `QueryError`. */
const startErrorOutcome = (error: InitiationError): Effect.Effect<ScanStart, QueryError> => {
  switch (error._tag) {
    case "@isagentready/api/ScanRateLimited":
      return Effect.succeed({ kind: "rate_limited", retryAfterSeconds: error.retryAfterSeconds });
    case "@isagentready/api/ScanValidationFailed":
      return Effect.succeed({ kind: "failed" });
    case "@isagentready/api/ScanCreationFailed":
      return error.reason === "active_scan_changed"
        ? Effect.succeed({ kind: "busy" })
        : Effect.succeed({ kind: "failed" });
    case "@isagentready/api/PaidScanEnded":
      // The failure of its own scan counts for the wave, as after an ordinary answer.
      return Effect.succeed({
        kind: "created",
        scanId: error.scanId,
        websiteId: error.websiteId,
      });
    case "@isagentready/api/ScanServiceUnavailable":
      return Effect.succeed({ kind: "busy" });
    case "@isagentready/db/DatabaseError":
    case "@isagentready/db/LimitExceeded":
      return Effect.fail(error);
    default: {
      const exhaustive: never = error;
      return exhaustive;
    }
  }
};

/**
 * Wires `@isagentready/benchmarks/waves` `ScanStarter` to `initiateScans` with
 * the `{ kind: "benchmark", reportId }` quota actor.
 */
export const benchmarkScanStarterLayer = (
  initiation: InitiationSettings,
): Layer.Layer<ScanStarter, never, InitiationServices> =>
  Layer.effect(
    ScanStarter,
    Effect.map(Effect.context<InitiationServices>(), (context) =>
      ScanStarter.of({
        start: (url, reportId) =>
          initiateScans([url], { kind: "benchmark", reportId }, initiation).pipe(
            Effect.map((result): ScanStart => {
              const [initiated] = result.scans;
              if (initiated === undefined) {
                return { kind: "failed" };
              }
              // Its own scan can have completed before the answer of D1 came.
              return Arr.contains(result.createdIds, initiated.scan.id)
                ? {
                    kind: "created",
                    scanId: initiated.scan.id,
                    websiteId: initiated.website.id,
                  }
                : { kind: "busy" };
            }),
            Effect.catch(startErrorOutcome),
            Effect.provideContext(context),
          ),
      }),
    ),
  );

/** Runs one decoded benchmark message. */
const handleBenchmarkMessage = (
  message: BenchmarkMessage,
): Effect.Effect<void, QueryError, Benchmarks | ScanStarter> =>
  Effect.gen(function* () {
    const outcome = yield* rescanObservation(message.observationId);
    if (outcome.kind === "retry") {
      // Let the 5-minute sweep retry instead of stacking delayed messages across ticks.
      yield* Effect.logInfo("Benchmark observation deferred until next sweep").pipe(
        Effect.annotateLogs({
          observationId: message.observationId,
          afterSeconds: outcome.afterSeconds,
        }),
      );
    }
  });

/**
 * Runs one raw queue body. A body that does not decode goes to the dead-letter
 * queue with a log line that holds its tag only.
 */
export const handleBenchmarkBody = (
  body: unknown,
): Effect.Effect<
  void,
  QueryError | BenchmarkJobSendFailed,
  Benchmarks | ScanStarter | BenchmarkDeadLetters
> =>
  Effect.gen(function* () {
    const message = yield* decodeBenchmarkMessage(body);
    if (message === undefined) {
      yield* Effect.logError("Benchmark message does not decode").pipe(
        Effect.annotateLogs({ tag: benchmarkTagOf(body) }),
      );
      return yield* (yield* BenchmarkDeadLetters).send(body);
    }
    return yield* handleBenchmarkMessage(message);
  });

/** One message of a queue batch with per-message ack and retry controls. */
interface QueueItem {
  readonly body: unknown;
  readonly ack: () => void;
  readonly retry: () => void;
}

/**
 * Processes a queue batch one message at a time. Each successful message is
 * acked immediately and each failed message is retried without aborting
 * trailing messages or retrying earlier siblings.
 */
export const consumeBenchmarkBatch = <E, R>(
  stream: Stream.Stream<QueueItem>,
  run: (body: unknown) => Effect.Effect<void, E, R>,
): Effect.Effect<void, never, R> =>
  Stream.runForEach(stream, (message) =>
    run(message.body).pipe(
      Effect.tap(() => Effect.sync(() => message.ack())),
      Effect.catchCause(() =>
        Effect.logError("Benchmark message failed").pipe(
          Effect.annotateLogs({ tag: benchmarkTagOf(message.body) }),
          Effect.andThen(Effect.sync(() => message.retry())),
        ),
      ),
    ),
  );

/** Logs one dead-lettered benchmark message with its tag and observation id only. */
export const readBenchmarkDeadLetter = (body: unknown): Effect.Effect<void> =>
  Effect.gen(function* () {
    const message = yield* decodeBenchmarkMessage(body);
    yield* Effect.logError("Benchmark message dead-lettered").pipe(
      Effect.annotateLogs(
        message === undefined
          ? { tag: benchmarkTagOf(body) }
          : { tag: message._tag, observationId: message.observationId },
      ),
    );
  });

type FinalizeStep = "finalized" | "waiting" | "failed";

/** Normal wait states that clear on a later sweep without operator intervention. */
const isNormalFinalizeWait = (reason: string): boolean =>
  reason === "observations_incomplete" || reason === "report_not_collecting";

/** Finalizes one due wave and isolates failures so sibling waves still run. */
const finalizeOneWave = (
  version: string,
): Effect.Effect<FinalizeStep, never, Benchmarks | Scanning | ScanDocumentStore> =>
  finalizeWave(version).pipe(
    Effect.tap(() =>
      Effect.logInfo("Benchmark wave finalized").pipe(Effect.annotateLogs({ version })),
    ),
    Effect.as<FinalizeStep>("finalized"),
    Effect.catchTags({
      "@isagentready/benchmarks/FinalizeRefused": (error) =>
        isNormalFinalizeWait(error.reason)
          ? Effect.succeed<FinalizeStep>("waiting")
          : Effect.as(
              Effect.logWarning("Benchmark wave finalize refused").pipe(
                Effect.annotateLogs({ version, reason: error.reason }),
              ),
              "failed" as const,
            ),
      "@isagentready/db/BatchConflict": () => Effect.succeed<FinalizeStep>("waiting"),
      "@isagentready/db/ScanDocumentError": (error) =>
        error.reason === "missing"
          ? Effect.as(
              Effect.logWarning("Benchmark wave waiting for scan document").pipe(
                Effect.annotateLogs({ version, scanId: error.scanId }),
              ),
              "waiting" as const,
            )
          : Effect.as(
              Effect.logError("Benchmark wave finalize failed").pipe(
                Effect.annotateLogs({ version, reason: error.reason }),
              ),
              "failed" as const,
            ),
    }),
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logError("Benchmark wave finalize failed").pipe(
          Effect.annotateLogs({ version, ...causeLogFields(cause) }),
        ),
        "failed" as const,
      ),
    ),
  );

interface BenchmarkSweepSummary {
  readonly rescansEnqueued: number;
  readonly finalized: number;
  readonly waiting: number;
  readonly failed: number;
}

/**
 * The 5-minute benchmark sweep: reads due rescans and due finalizations,
 * enqueues one `Rescan` message per due observation, and attempts `finalizeWave`
 * for each due wave. Finalizations still run if enqueuing rescans fails.
 */
export const sweepBenchmarks = (
  rescanLimit = BENCHMARK_RESCAN_SWEEP_LIMIT,
): Effect.Effect<
  BenchmarkSweepSummary,
  QueryError | BenchmarkJobSendFailed,
  Benchmarks | BenchmarkJobs | Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const work = yield* dueWaveWork(now, rescanLimit);
    const sends = Arr.map(work.rescans, (observationId) =>
      sendBenchmarkNow({ _tag: "Rescan", observationId }),
    );
    const sendResult =
      sends.length === 0
        ? Result.succeed(undefined)
        : yield* Effect.result((yield* BenchmarkJobs).send(sends));
    const steps = yield* Effect.forEach(work.finalizations, finalizeOneWave);
    if (Result.isFailure(sendResult)) {
      return yield* sendResult.failure;
    }
    return {
      rescansEnqueued: work.rescans.length,
      finalized: Arr.filter(steps, (step) => step === "finalized").length,
      waiting: Arr.filter(steps, (step) => step === "waiting").length,
      failed: Arr.filter(steps, (step) => step === "failed").length,
    };
  });
