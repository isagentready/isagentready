/**
 * The cron sweep of the scan pipeline. Port of `StaleScanCleanupJob` and
 * `Scanning.cleanup_stale_scans/1`, plus the repair that the Oban outbox
 * made unnecessary: a pending scan whose workflow did not start.
 *
 * - A pending scan without a live workflow gets its workflow after
 *   `repairAfterMs`. After `staleAfterMs` it fails, as in Elixir.
 * - A pending scan with a live workflow waits in the queue. It is not stale.
 * - A running scan without a live workflow fails after `staleAfterMs`.
 * - A running scan with a live workflow can wait for a container. It fails
 *   only after `liveRunningLimitMs`, the longest time that a workflow can
 *   keep a scan running.
 * - A scan whose workflow status lookup fails stays as it is. The sweep
 *   checks the next scans, and the next run checks this scan again.
 *
 * Each failure is a conditional write: a scan that moved on after the read
 * stays as it is. The sweep then stops the container and the workflow.
 *
 * A repair claims the scan row before it starts the workflow. A request or
 * another run that read the scan before the repair then cannot replace it or
 * fail it. For `repairAfterMs` after the claim, a run does not fail the scan.
 *
 * The page scans have their own rows and the same rules (`cleanupPageScans`).
 */
import type { ScanRow } from "@isagentready/db/Rows";
import { STALE_SCAN_TIMEOUT_MS, Scanning } from "@isagentready/db/Scanning";
import type { QueryError } from "@isagentready/db/Errors";
import { PageScanning } from "@isagentready/db/PageScanning";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ScanControl, stopQuietly } from "./cancel.ts";
import { ScanWorkflows, type WorkflowControl } from "./initiation.ts";
import { PageScanWorkflows } from "./pageInitiation.ts";
import { ProgressSink } from "./pipeline.ts";

/** The `error_message` of `cleanup_stale_scan/2`. */
export const STALE_MESSAGE =
  "Scan was stuck, timed out, and its background job was cancelled. Try again.";

interface CleanupSettings {
  readonly repairAfterMs: number;
  readonly staleAfterMs: number;
  readonly liveRunningLimitMs: number;
  readonly batchSize: number;
  /** The most pages of `batchSize` candidates that one run reads. */
  readonly maxPages: number;
}

/**
 * The live limit covers 40 waits of 15 seconds for a container and three
 * attempts of 150 seconds, with a margin. A queued scan waits as pending, so
 * the queue wait does not count. A running scan that lost its lease waits
 * at the front of the queue, for one scan at most (inferred).
 */
export const defaultCleanupSettings: CleanupSettings = {
  repairAfterMs: 60_000,
  staleAfterMs: STALE_SCAN_TIMEOUT_MS,
  liveRunningLimitMs: 30 * 60_000,
  batchSize: 100,
  maxPages: 20,
};

interface CleanupResult {
  readonly failed: number;
  readonly repaired: number;
}

/** The fields of a scan row that decide the action. */
type SweepRow = Pick<ScanRow, "id" | "status" | "inserted_at" | "started_at" | "updated_at">;

/** The rows and the workflows of one kind of scan. */
interface SweepSource {
  readonly rows: {
    readonly staleScans: (options: {
      readonly timeoutMs: number;
      readonly limit: number;
      readonly after?: { readonly updatedAt: number; readonly id: string } | undefined;
    }) => Effect.Effect<ReadonlyArray<SweepRow>, QueryError>;
    readonly failStaleScan: (
      scan: SweepRow,
      timeoutMs: number,
    ) => Effect.Effect<Option.Option<SweepRow>, QueryError>;
    readonly claimRepair: (scan: SweepRow) => Effect.Effect<Option.Option<SweepRow>, QueryError>;
  };
  readonly workflows: WorkflowControl;
}

const failStale = ({ rows }: SweepSource, scan: SweepRow, timeoutMs: number) =>
  Effect.gen(function* () {
    const failed = yield* rows.failStaleScan(scan, timeoutMs);
    if (Option.isNone(failed)) {
      return false;
    }
    const progress = yield* ProgressSink;
    const control = yield* ScanControl;
    yield* progress.publish(scan.id, { _tag: "Failed", error: STALE_MESSAGE });
    yield* stopQuietly(control, scan.id);
    return true;
  });

/** Starts the lost workflow of a pending scan that did not change after the read. */
const repair = ({ rows, workflows }: SweepSource, scan: SweepRow) =>
  Effect.gen(function* () {
    if (Option.isNone(yield* rows.claimRepair(scan))) {
      return false;
    }
    return yield* Effect.isSuccess(workflows.start(scan.id));
  });

type SweepAction =
  | { readonly _tag: "Keep" }
  | { readonly _tag: "Repair" }
  | { readonly _tag: "Fail"; readonly timeoutMs: number };

const ageOf = (scan: SweepRow, now: number): number =>
  now - (scan.status === "pending" ? scan.inserted_at : (scan.started_at ?? scan.updated_at));

/** The action for a scan with a live workflow. */
const liveAction = (scan: SweepRow, now: number, settings: CleanupSettings): SweepAction =>
  scan.status === "running" && ageOf(scan, now) > settings.liveRunningLimitMs
    ? { _tag: "Fail", timeoutMs: settings.liveRunningLimitMs }
    : { _tag: "Keep" };

/** The action for a scan without a live workflow. */
const lostAction = (scan: SweepRow, now: number, settings: CleanupSettings): SweepAction => {
  const stale = ageOf(scan, now) > settings.staleAfterMs;
  if (scan.status !== "pending") {
    return stale ? { _tag: "Fail", timeoutMs: settings.staleAfterMs } : { _tag: "Keep" };
  }
  if (!stale) {
    return { _tag: "Repair" };
  }
  // The workflow of a recent repair may not show in the status lookup yet.
  return now - scan.updated_at < settings.repairAfterMs
    ? { _tag: "Keep" }
    : { _tag: "Fail", timeoutMs: settings.staleAfterMs };
};

/** The action for one candidate. The table in the module comment gives the rules. */
const sweepAction = (
  scan: SweepRow,
  live: boolean,
  now: number,
  settings: CleanupSettings,
): SweepAction => (live ? liveAction : lostAction)(scan, now, settings);

/** Runs the action of one candidate. The result counts a failure and a repair. */
const handleCandidate = (
  source: SweepSource,
  scan: SweepRow,
  now: number,
  settings: CleanupSettings,
) =>
  Effect.gen(function* () {
    // A failed status lookup skips this scan only. The next run checks it again.
    const live = yield* source.workflows.isLive(scan.id).pipe(
      Effect.asSome,
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        // The log holds a fixed reason, not the dependency error: that text can hold a URL query.
        () =>
          Effect.as(
            Effect.logWarning("Scan cleanup skipped a scan: workflow status failed").pipe(
              Effect.annotateLogs({ scanId: scan.id, reason: "workflow_status" }),
            ),
            Option.none<boolean>(),
          ),
      ),
    );
    if (Option.isNone(live)) {
      return { failed: 0, repaired: 0 };
    }
    const action = sweepAction(scan, live.value, now, settings);
    switch (action._tag) {
      case "Fail":
        return { failed: (yield* failStale(source, scan, action.timeoutMs)) ? 1 : 0, repaired: 0 };
      case "Repair":
        return { failed: 0, repaired: (yield* repair(source, scan)) ? 1 : 0 };
      case "Keep":
        return { failed: 0, repaired: 0 };
      default: {
        const exhaustive: never = action;
        return exhaustive;
      }
    }
  });

/** One run over the candidates of one kind of scan. */
const sweep = (
  source: SweepSource,
  settings: CleanupSettings,
): Effect.Effect<CleanupResult, QueryError, ScanControl | ProgressSink> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const totals = { failed: 0, repaired: 0 };
    let after: { readonly updatedAt: number; readonly id: string } | undefined;
    // Kept rows (a live workflow that waits for a container) must not hide
    // the rows behind them, so the job reads page after page.
    for (let page = 0; page < settings.maxPages; page += 1) {
      const rows = yield* source.rows.staleScans({
        timeoutMs: settings.repairAfterMs,
        limit: settings.batchSize,
        after,
      });
      // A row that changed after the start of this run is at the end of the
      // order, for example a repaired scan. The next run checks it.
      const candidates = Arr.filter(rows, (scan) => scan.updated_at < now);
      for (const scan of candidates) {
        const counts = yield* handleCandidate(source, scan, now, settings);
        totals.failed += counts.failed;
        totals.repaired += counts.repaired;
      }
      const last = Arr.last(candidates);
      if (last._tag === "None" || candidates.length < settings.batchSize) {
        break;
      }
      after = { updatedAt: last.value.updated_at, id: last.value.id };
    }
    if (totals.failed > 0 || totals.repaired > 0) {
      yield* Effect.logInfo("Scan cleanup").pipe(Effect.annotateLogs(totals));
    }
    return totals;
  });

/** One run of the cron job over the site scans. */
export const cleanupScans = (
  settings: CleanupSettings,
): Effect.Effect<
  CleanupResult,
  QueryError,
  Scanning | ScanWorkflows | ScanControl | ProgressSink
> =>
  Effect.gen(function* () {
    return yield* sweep({ rows: yield* Scanning, workflows: yield* ScanWorkflows }, settings);
  });

/** One run of the cron job over the page scans. */
export const cleanupPageScans = (
  settings: CleanupSettings,
): Effect.Effect<
  CleanupResult,
  QueryError,
  PageScanning | PageScanWorkflows | ScanControl | ProgressSink
> =>
  Effect.gen(function* () {
    return yield* sweep(
      { rows: yield* PageScanning, workflows: yield* PageScanWorkflows },
      settings,
    );
  });
