/**
 * The runtime of benchmarks and outcomes background jobs in the API Worker:
 *
 * | Trigger | Work |
 * | --- | --- |
 * | a message of `BenchmarkJobs` | `handleBenchmarkBody` (`rescanObservation`) |
 * | a message of `BenchmarkJobsDeadLetters` | one error log line (`readBenchmarkDeadLetter`) |
 * | Cron Trigger `*\/5 * * * *` (shared) | due benchmark rescans and wave finalizations (`sweepBenchmarks`) |
 * | Cron Trigger `17 2 * * *` | daily crawler-source refresh and outcomes retention (`runDailyOutcomesSweep`) |
 *
 * Sharing `*\/5 * * * *` keeps the API Worker at 5 distinct Cron Trigger
 * schedules, which is the Cloudflare Workers limit per Worker.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import type { Benchmarks } from "@isagentready/db/Benchmarks";
import { Outcomes } from "@isagentready/db/Outcomes";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { Scanning } from "@isagentready/db/Scanning";
import type { OutboundTransport } from "@isagentready/outbound-transport";
import { CrawlerSourceFetcher } from "@isagentready/outcomes/sources";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Arr from "effect/Array";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import type * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { BenchmarkJobsQueue } from "./BenchmarkJobsQueue.ts";
import { benchmarksOutcomesTestRoutes } from "./benchmarksOutcomes/testHooks.ts";
import {
  benchmarkScanStarterLayer,
  consumeBenchmarkBatch,
  handleBenchmarkBody,
  readBenchmarkDeadLetter,
  sweepBenchmarks,
} from "./benchmarksRuntime/consumer.ts";
import {
  BenchmarkDeadLetters,
  BenchmarkJobs,
  BenchmarkJobSendFailed,
  sendBenchmarkJobs,
} from "./benchmarksRuntime/messages.ts";
import type { ParsedBody } from "./http/frame/body.ts";
import { causeLogFields } from "./http/frame/defect.ts";
import { runDailyOutcomesSweep } from "./outcomesRuntime/cron.ts";
import type { InitiationSettings, ScanWorkflows } from "./scans/initiation.ts";
import type { ProgressSink } from "./scans/pipeline.ts";
import type { ScanQuota } from "./scans/quota.ts";
import { databaseLayer, type ScanBindings } from "./ScanServices.ts";

/** Benchmark messages that failed `maxRetries` times. Kept 14 days. */
const BenchmarkJobsDeadLetters = Cloudflare.Queues.Queue("BenchmarkJobsDeadLetters", {
  messageRetentionPeriod: 1_209_600,
});

interface BenchmarksOutcomesInput {
  readonly storage: ScanBindings;
  readonly scanServices: Layer.Layer<
    | Benchmarks
    | Scanning
    | ScanDocumentStore
    | ScanQuota
    | ScanWorkflows
    | ProgressSink
    | SecureRandom.SecureRandom,
    never,
    RuntimeContext
  >;
  readonly initiation: InitiationSettings;
  /** Pinned outbound transport restricted to the `crawler_sources` purpose. */
  readonly crawlerSourcesTransport: Layer.Layer<OutboundTransport, never, RuntimeContext>;
  readonly testRoutesEnabled: boolean;
}

/**
 * Binds `BenchmarkJobs` and its dead-letter queue, registers the queue
 * consumers and Cron Triggers for benchmarks and outcomes, and returns the
 * optional test-lane-only routes.
 */
export const benchmarksOutcomesRuntime = (
  input: BenchmarksOutcomesInput,
): Effect.Effect<
  {
    readonly testRoutes: Layer.Layer<
      never,
      never,
      | HttpRouter.HttpRouter
      | HttpRouter.Request.From<"Requires", RuntimeContext>
      | HttpRouter.Request.From<"Requires", ParsedBody>
    >;
  },
  never,
  | Cloudflare.Workers.CronEventSource
  | Cloudflare.Queues.EventSource
  | Cloudflare.Queues.WriteQueue
  | Cloudflare.Workers.Worker
  | Effect.Services<typeof BenchmarkJobsQueue>
> =>
  Effect.gen(function* () {
    const jobsQueue = yield* BenchmarkJobsQueue;
    const writeQueue = yield* Cloudflare.Queues.WriteQueue(jobsQueue);
    const deadLettersQueue = yield* BenchmarkJobsDeadLetters;
    const deadWriteQueue = yield* Cloudflare.Queues.WriteQueue(deadLettersQueue);

    const database = databaseLayer(input.storage);

    const benchmarkJobs = Layer.effect(
      BenchmarkJobs,
      Effect.map(Effect.context<RuntimeContext>(), (context) =>
        BenchmarkJobs.of({
          send: sendBenchmarkJobs((messages) =>
            Effect.flatMap(writeQueue.raw, (queue) =>
              Effect.tryPromise(() =>
                queue.sendBatch(
                  Arr.map(messages, (message) => ({
                    body: message.body,
                    contentType: "json" as const,
                    delaySeconds: message.delaySeconds,
                  })),
                ),
              ),
            ).pipe(
              Effect.mapError(() => new BenchmarkJobSendFailed()),
              Effect.provideContext(context),
            ),
          ),
        }),
      ),
    );

    const benchmarkDeadLetters = Layer.effect(
      BenchmarkDeadLetters,
      Effect.map(Effect.context<RuntimeContext>(), (context) =>
        BenchmarkDeadLetters.of({
          send: (body) =>
            deadWriteQueue.send(body, { contentType: "json" }).pipe(
              Effect.mapError(() => new BenchmarkJobSendFailed()),
              Effect.provideContext(context),
            ),
        }),
      ),
    );

    const benchmarkServices = Layer.mergeAll(
      benchmarkJobs,
      benchmarkDeadLetters,
      benchmarkScanStarterLayer(input.initiation),
    ).pipe(Layer.provideMerge(input.scanServices));

    const outcomesServices = Layer.mergeAll(
      Outcomes.layer.pipe(Layer.provide(database)),
      CrawlerSourceFetcher.layer.pipe(Layer.provide(input.crawlerSourcesTransport)),
    );

    const hookServices = Layer.mergeAll(benchmarkServices, outcomesServices, database);

    yield* Cloudflare.Queues.consumeQueueMessages(
      jobsQueue,
      { maxConcurrency: 1, maxRetries: 5, deadLetterQueue: deadLettersQueue, batchSize: 10 },
      (stream) =>
        consumeBenchmarkBatch(stream, (body) =>
          handleBenchmarkBody(body).pipe(Effect.provide(benchmarkServices)),
        ),
    );

    yield* Cloudflare.Queues.consumeQueueMessages(deadLettersQueue, (stream) =>
      Stream.runForEach(stream, (message) => readBenchmarkDeadLetter(message.body)),
    );

    // Shares the existing 5-minute trigger with audit rescue and monitoring sweeps.
    yield* Cloudflare.Workers.cron("*/5 * * * *", () =>
      sweepBenchmarks().pipe(
        Effect.asVoid,
        Effect.provide(benchmarkServices),
        Effect.catchCause((cause) =>
          Effect.logError("Benchmark sweep failed").pipe(
            Effect.annotateLogs({ ...causeLogFields(cause) }),
          ),
        ),
      ),
    );

    // Daily outcomes sweep (5th distinct Cron Trigger on Api).
    yield* Cloudflare.Workers.cron("17 2 * * *", () =>
      runDailyOutcomesSweep.pipe(
        Effect.asVoid,
        Effect.provide(outcomesServices),
        Effect.catchCause((cause) =>
          Effect.logError("Outcomes daily sweep failed").pipe(
            Effect.annotateLogs({ ...causeLogFields(cause) }),
          ),
        ),
      ),
    );

    return {
      testRoutes: benchmarksOutcomesTestRoutes(hookServices, input.testRoutesEnabled),
    };
  });
