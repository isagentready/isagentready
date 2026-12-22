import * as Cloudflare from "@alchemy.run/cloudflare";
import { ScanRunner } from "@isagentready/scan-runner";
import type { RunnerEvent } from "@isagentready/scan-runner/protocol";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import {
  DeadlineExceeded,
  RunnerCrashed,
  RunnerNotReady,
  RunnerOutOfMemory,
  type RunnerError,
} from "./scans/errors.ts";
import { runnerStopError, stoppedRunner } from "./scans/runnerExit.ts";
import type { RunnerOutcome } from "./scans/pipeline.ts";
import { startRunner } from "./scans/runnerStart.ts";
import { makeRunEnding, readAhead } from "./scans/runnerStream.ts";
import { ScanProgressHub } from "./ScanProgressHub.ts";

interface RunScanRequest {
  readonly scanId: string;
  readonly url: string;
  readonly methodologyVersion: string;
  readonly deadlineMs: number;
}

/**
 * The Durable Object in front of the scan runner container. The object name
 * is the scan id, so each scan has its own container instance, and a stop
 * of one container never touches another scan.
 *
 * The object enforces the deadline from outside the container: JavaScript
 * in the container cannot stop a synchronous loop on hostile input. When the
 * deadline passes, the object destroys the container, which ends the
 * process. After a result, the object answers at once. It destroys the
 * container when the runner ends its stream, and `settle` waits for that. A
 * failure crosses the RPC boundary as a plain object; `errors`
 * lets the caller rebuild the error classes from their `_tag`.
 */
export class ScanRunnerHost extends Cloudflare.DurableObject<
  ScanRunnerHost,
  {
    runScan: (request: RunScanRequest) => Effect.Effect<RunnerOutcome, RunnerError, RuntimeContext>;
    /** Waits until the container of the last run is gone. `false`: it still runs. */
    settle: () => Effect.Effect<boolean, never, RuntimeContext>;
    stop: () => Effect.Effect<void, never, RuntimeContext>;
  }
>()("ScanRunnerHost", {
  errors: [RunnerNotReady, RunnerCrashed, RunnerOutOfMemory, DeadlineExceeded],
}) {}

const EXIT_WAIT = "5 seconds";

type Terminal = Exclude<RunnerEvent, { readonly _tag: "Progress" }>;

const firstLine = (text: string): string => Str.split(text, "\n")[0];

const hostParts = Effect.all([ScanRunner, ScanProgressHub, Cloudflare.DurableObjectState]);

export const ScanRunnerHostLive = ScanRunnerHost.make(
  Effect.map(hostParts, ([container, hubs, state]) => {
    const destroy = container.destroy().pipe(Effect.ignore);
    // An unknown state counts as running: a destroy of a container that is gone does no harm.
    const running = container.running.pipe(Effect.orElseSucceed(() => true));
    const ending = makeRunEnding({ running, destroy });
    // The text of the container exit after a broken stream, read before the
    // host destroys the container. A container that still runs gives none.
    const exitText = container.monitor().pipe(
      Effect.as(undefined),
      Effect.catch((error) => Effect.succeed(error.message)),
      Effect.timeoutOrElse({ duration: EXIT_WAIT, orElse: () => Effect.undefined }),
    );
    /** A runner that stopped after the scan started: out of memory, or a crash. */
    const stopped = (reason: string) =>
      Effect.flatMap(exitText, (exit) => Effect.fail(stoppedRunner(reason, exit)));
    /**
     * Fails when the container exits during the scan. A process that dies
     * (for example a V8 heap abort) does not end the stream of the runner,
     * so without this wait the host would wait until the deadline.
     */
    const exited = (
      progressSeen: () => boolean,
    ): Effect.Effect<never, RunnerError, RuntimeContext> =>
      container.monitor().pipe(
        Effect.as(undefined),
        Effect.catch((error) => Effect.succeed(error.message)),
        Effect.flatMap((exit) => stopError("the runner stopped", exit, progressSeen())),
      );

    /**
     * Logs how a runner stopped: the first line of the stream failure, the text of the container
     * exit and whether progress came. The texts come from the platform, never from the page.
     */
    const stopError = (
      reason: string,
      exit: string | undefined,
      progressSeen: boolean,
    ): Effect.Effect<never, RunnerError> => {
      const error = runnerStopError(reason, exit, progressSeen);
      return Effect.andThen(
        Effect.logWarning("Runner stopped").pipe(
          Effect.annotateLogs({
            error: error._tag,
            reason: Str.slice(0, 200)(reason),
            exit: exit === undefined ? "none" : Str.slice(0, 200)(firstLine(exit)),
            progressSeen,
          }),
        ),
        Effect.fail(error),
      );
    };

    /** A cancel can come while the run waits for a container. A canceled scan must not run. */
    const failWhenStopped = (before: number): Effect.Effect<void, RunnerError, RuntimeContext> =>
      Effect.flatMap(ending.stops, (now) =>
        now === before
          ? Effect.void
          : Effect.andThen(destroy, new RunnerCrashed({ reason: "the scan was stopped" })),
      );

    const runScan = (request: RunScanRequest) =>
      Effect.gen(function* () {
        const startedAt = yield* Clock.currentTimeMillis;
        const stops = yield* ending.stops;
        // A step that runs again finds the container of the earlier attempt.
        if (!(yield* ending.settle)) {
          return yield* new RunnerNotReady({ reason: "the previous container still runs" });
        }
        yield* failWhenStopped(stops);
        // The port wait of a new instance is not part of the scan deadline.
        yield* startRunner(container, destroy);
        yield* failWhenStopped(stops);

        const readyAt = yield* Clock.currentTimeMillis;
        const hub = hubs.getByName(request.scanId);
        let progressSeen = false;
        const answer = yield* container
          .scan({
            scanId: request.scanId,
            url: request.url,
            methodologyVersion: request.methodologyVersion,
          })
          .pipe(
            Stream.tap((event) => {
              if (event._tag !== "Progress") {
                return Effect.void;
              }
              progressSeen = true;
              return hub
                .publish(request.scanId, {
                  _tag: "Progress",
                  checker: event.checker,
                  message: event.message,
                  percent: event.percent,
                })
                .pipe(Effect.ignore);
            }),
            Stream.filter((event): event is Terminal => event._tag !== "Progress"),
            readAhead,
          );
        const terminal = yield* answer.first.pipe(
          // The stream of a container that died fails with a defect, or it
          // ends without a terminal event (below).
          Effect.catchCause((cause): Effect.Effect<never, RunnerError, RuntimeContext> => {
            const reason = firstLine(Cause.pretty(cause));
            return Effect.flatMap(exitText, (exit) => stopError(reason, exit, progressSeen));
          }),
          Effect.raceFirst(exited(() => progressSeen)),
          Effect.timeoutOrElse({
            duration: request.deadlineMs,
            orElse: () =>
              Effect.andThen(
                destroy,
                Effect.fail(new DeadlineExceeded({ deadlineMs: request.deadlineMs })),
              ),
          }),
          // Only a result leaves the container running: the runner still sends its counts.
          Effect.onExit((exit) =>
            Exit.isSuccess(exit) && Option.isSome(exit.value)
              ? Effect.andThen(ending.begin(answer), state.waitUntil(ending.done))
              : Effect.andThen(destroy, answer.stop),
          ),
        );

        const event = Option.getOrUndefined(terminal);
        switch (event?._tag) {
          case "Completed":
            // The numbers of docs/architecture/scan-pipeline.md, section "Measurements".
            yield* Effect.logInfo("Scan run").pipe(
              Effect.annotateLogs({
                scanId: request.scanId,
                startMs: readyAt - startedAt,
                runMs: (yield* Clock.currentTimeMillis) - readyAt,
                scanMs: event.stats.scan_ms,
                rssBytes: event.stats.rss_bytes,
                heapUsedBytes: event.stats.heap_used_bytes,
              }),
            );
            return { _tag: "Completed", result: event.result } satisfies RunnerOutcome;
          case "Failed":
            return { _tag: "Failed", reason: event.reason } satisfies RunnerOutcome;
          case "Busy":
            return yield* new RunnerCrashed({ reason: "the runner was busy" });
          case undefined:
            return yield* stopped("the runner sent no result");
          default: {
            const exhaustive: never = event;
            return exhaustive;
          }
        }
      });

    return Effect.succeed({ runScan, settle: () => ending.settle, stop: () => ending.stop });
  }),
);
