/**
 * The scan program of the container: one scan request in, a stream of
 * runner events out. The container runs one scan at a time. A second
 * request while a scan runs gets `Busy` at once.
 *
 * A defect in the scan (an unsupported methodology, an unknown checkpoint)
 * ends the stream without a result.
 *
 * The container cannot stop a scan from inside: JavaScript cannot interrupt
 * synchronous code, and a scanned page is hostile input. The hosting Durable
 * Object enforces the deadline and replaces the container when a scan runs
 * too long. See docs/architecture/scan-pipeline.md.
 */
import { OutboundTransport as PinnedTransport } from "@isagentready/outbound-transport";
import type { IpAddress } from "@isagentready/outbound-transport/ip-address";
import type { Checker, TrainingExposureChecker } from "@isagentready/scanner/checker";
import { Fetcher } from "@isagentready/scanner/fetcher";
import {
  methodologyRegistry,
  validatePageVersion,
} from "@isagentready/scanner/methodology-registry";
import { ruleRevisionOf } from "@isagentready/scanner/rule-revisions";
import { runScan, ScanProgress, type ScanRun } from "@isagentready/scanner/scanner";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type {
  FailureReason,
  PageScanResult,
  RunnerEvent,
  ScanRequest,
  ScanResult,
} from "../rpc/protocol.ts";
import { ScanScoring } from "./scoring.ts";

interface ScanRunnerOptions {
  /** Addresses that pass the address policy. Empty in production. */
  readonly trustedAddresses?: ReadonlyArray<IpAddress>;
  /** The scored checkers. The default is the registry of the scanner. */
  readonly checkers?: ReadonlyArray<Checker>;
  readonly trainingExposure?: TrainingExposureChecker;
  /** Runs inside the single-scan permit before a scan starts. */
  readonly onWorkStart?: Effect.Effect<void>;
  /** Runs before `onWorkFinish` when a scan dies with a defect. */
  readonly onWorkError?: (defect: unknown) => Effect.Effect<void>;
  /** Runs one time inside the single-scan permit, after the terminal event or after an abnormal exit. */
  readonly onWorkFinish?: Effect.Effect<void>;
}

interface ScanRunnerShape {
  readonly scan: (request: ScanRequest) => Stream.Stream<RunnerEvent>;
}

const toResult = (
  run: ScanRun,
  url: string,
  scoring: ScanScoring["Service"],
): Effect.Effect<ScanResult> =>
  Effect.map(scoring.score(run, url), (scores) => ({
    categories: run.categories,
    surfaces: run.surfaces,
    training_exposure: run.training_exposure,
    waf_info: run.waf_info,
    methodology_version: run.methodology_version,
    rule_revision: ruleRevisionOf(run.methodology_version),
    page_status: run.page.status,
    final_url: run.page.final_url,
    scores,
  }));

const toPageResult = (
  run: ScanRun,
  scoring: ScanScoring["Service"],
): Effect.Effect<PageScanResult> =>
  Effect.map(scoring.scorePage(run), (scores) => ({
    categories: run.categories,
    training_exposure: run.training_exposure,
    waf_info: run.waf_info,
    methodology_version: run.methodology_version,
    final_url: run.page.final_url,
    scores,
  }));

/**
 * The URL check before the scan. `validate_scan_url/1` lets a DNS failure
 * through: the page fetch then fails with `nxdomain`.
 */
const urlRefusal = (
  transport: PinnedTransport["Service"],
  url: string,
  trustedAddresses: ReadonlyArray<IpAddress>,
): Effect.Effect<Option.Option<FailureReason>> =>
  transport.validateUrl(url, { trustedAddresses }).pipe(
    Effect.as(Option.none<FailureReason>()),
    Effect.catch((error) => {
      switch (error._tag) {
        case "@isagentready/outbound-transport/DnsResolutionFailed":
          return Effect.succeedNone;
        case "@isagentready/outbound-transport/PrivateAddress":
          return Effect.succeedSome<FailureReason>("private_ip");
        default:
          return Effect.succeedSome<FailureReason>("invalid_url");
      }
    }),
  );

/** Builds the scan program on the pinned transport, the fetcher and the scoring. */
/**
 * The tag or the class of a defect for a log line. Its message can hold the
 * scanned URL with a token, and the container logs go to Workers Logs.
 */
const defectKind = (defect: unknown): string => {
  if (typeof defect === "object" && defect !== null) {
    return "_tag" in defect && typeof defect._tag === "string"
      ? defect._tag
      : defect.constructor.name;
  }
  return typeof defect;
};

export const makeScanRunner = (
  options: ScanRunnerOptions = {},
): Effect.Effect<ScanRunnerShape, never, PinnedTransport | Fetcher | ScanScoring> =>
  Effect.gen(function* () {
    const transport = yield* PinnedTransport;
    const fetcher = yield* Fetcher;
    const scoring = yield* ScanScoring;
    const permit = yield* Semaphore.make(1);
    const trusted = options.trustedAddresses ?? [];

    const execute = (
      request: ScanRequest,
      emit: (event: RunnerEvent) => Effect.Effect<unknown>,
    ): Effect.Effect<RunnerEvent> =>
      Effect.gen(function* () {
        const startedAt = yield* Clock.currentTimeMillis;
        // `Scanner.scan/2` rejects an unsupported methodology before the fetch.
        // The Worker and the container deploy together, so this is a defect.
        const isPage = request.pageUrl !== undefined;
        const url = request.pageUrl ?? request.url;
        const failed = (reason: FailureReason): RunnerEvent => ({
          _tag: "Failed",
          reason,
          ...(isPage ? { target: "page" } : {}),
        });
        yield* isPage
          ? Effect.orDie(Effect.fromResult(validatePageVersion(request.methodologyVersion)))
          : Effect.orDie(
              Effect.fromResult(methodologyRegistry.validate(request.methodologyVersion)),
            );
        const refusal = yield* urlRefusal(transport, url, trusted);
        if (Option.isSome(refusal)) {
          return failed(refusal.value);
        }
        const run = yield* runScan(url, {
          scanId: request.scanId,
          methodologyVersion: request.methodologyVersion,
          target: isPage ? "page" : "site",
          ...(options.checkers === undefined ? {} : { checkers: options.checkers }),
          ...(options.trainingExposure === undefined
            ? {}
            : { trainingExposure: options.trainingExposure }),
        }).pipe(
          Effect.provideService(Fetcher, fetcher),
          Effect.provideService(ScanProgress, {
            publish: (event) =>
              Effect.asVoid(
                emit({
                  _tag: "Progress",
                  checker: event.checker,
                  message: event.message,
                  percent: event.percent,
                }),
              ),
          }),
          Effect.result,
        );
        if (run._tag === "Failure") {
          return failed(run.failure.reason);
        }
        const stats = Effect.map(Clock.currentTimeMillis, (now) => {
          const memory = process.memoryUsage();
          return {
            rss_bytes: memory.rss,
            heap_used_bytes: memory.heapUsed,
            scan_ms: now - startedAt,
          };
        });
        if (isPage) {
          const result = yield* toPageResult(run.success, scoring);
          return { _tag: "PageCompleted", result, stats: yield* stats };
        }
        const result = yield* toResult(run.success, url, scoring);
        return { _tag: "Completed", result, stats: yield* stats };
      });

    const scan = (request: ScanRequest): Stream.Stream<RunnerEvent> =>
      Stream.callback<RunnerEvent>((queue) =>
        permit
          .withPermitsIfAvailable(1)(
            (options.onWorkStart ?? Effect.void).pipe(
              Effect.andThen(execute(request, (event) => Queue.offer(queue, event))),
              Effect.flatMap((last) => Queue.offer(queue, last)),
              // Record defects before the uninterruptible flush so error groups ship in the same send.
              Effect.tapDefect((defect) =>
                options.onWorkError === undefined ? Effect.void : options.onWorkError(defect),
              ),
              // Flush uninterruptibly after the terminal event, and on defect or interruption, so no
              // exit drops counts or CPU profiles. The host answers at the terminal event and
              // destroys the container when the stream ends.
              Effect.ensuring(options.onWorkFinish ?? Effect.void),
              // A defect ends the stream without a result. The host then
              // reports a crash, and the workflow tries again.
              Effect.catchDefect((defect) =>
                Effect.logError("Scan failed in the runner").pipe(
                  Effect.annotateLogs({ scanId: request.scanId, defect: defectKind(defect) }),
                ),
              ),
            ),
          )
          .pipe(
            Effect.flatMap(
              Option.match({
                onNone: () => Queue.offer(queue, { _tag: "Busy" }),
                onSome: () => Effect.void,
              }),
            ),
            Effect.andThen(Queue.end(queue)),
          ),
      );

    return { scan };
  });
