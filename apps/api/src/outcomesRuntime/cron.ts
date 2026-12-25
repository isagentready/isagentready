/**
 * The daily Cron Trigger sweeps for `packages/outcomes`:
 * - `runCrawlerSourceRefresh`: fetches, validates and activates one complete
 *   set of official crawler IP ranges through `OutboundRunnerHost`.
 * - `runOutcomesRetention`: deletes expired `outcome_import_batches` and stale
 *   unreferenced `crawler_source_snapshots` in bounded batches, matching
 *   `lib/isagentready/outcomes/jobs/retention_job.ex`.
 * - `runDailyOutcomesSweep`: runs both daily jobs with independent error
 *   boundaries so a failure in one never skips the other.
 */
import type { QueryError } from "@isagentready/db/Errors";
import { Outcomes } from "@isagentready/db/Outcomes";
import {
  type CrawlerSourceFetcher,
  refreshCrawlerSources,
  type SourceRefused,
} from "@isagentready/outcomes/sources";
import * as Effect from "effect/Effect";
import { causeLogFields } from "../http/frame/defect.ts";

/** Batch sizes inside `Outcomes.applyRetention`. */
export const RETENTION_IMPORT_BATCH_LIMIT = 500;
export const RETENTION_SNAPSHOT_BATCH_LIMIT = 100;

/**
 * Maximum retention passes per daily Cron run. Caps D1 work per invocation
 * while still draining bursts; any remainder is cleared on the next daily run.
 */
const DEFAULT_RETENTION_MAX_PASSES = 10;

interface RetentionSummary {
  readonly imports: number;
  readonly snapshots: number;
  readonly passes: number;
}

interface DailyOutcomesSummary {
  readonly refreshOk: boolean;
  readonly retentionOk: boolean;
}

/**
 * Fetches and activates the official crawler IP registry set. A refusal or
 * storage error leaves the previous active set intact.
 */
export const runCrawlerSourceRefresh: Effect.Effect<
  string,
  SourceRefused | QueryError,
  CrawlerSourceFetcher | Outcomes
> = refreshCrawlerSources.pipe(
  Effect.tap((activationSetId) =>
    Effect.logInfo("Crawler source refresh activated").pipe(
      Effect.annotateLogs({ activationSetId }),
    ),
  ),
);

/**
 * Runs `Outcomes.applyRetention` in a bounded loop until a pass deletes fewer
 * than both batch limits or `maxPasses` is reached.
 */
export const runOutcomesRetention = (
  maxPasses = DEFAULT_RETENTION_MAX_PASSES,
): Effect.Effect<RetentionSummary, QueryError, Outcomes> =>
  Effect.gen(function* () {
    const outcomes = yield* Outcomes;
    const limit = Math.max(1, Math.floor(maxPasses));
    let imports = 0;
    let snapshots = 0;
    let passes = 0;
    while (passes < limit) {
      const deleted = yield* outcomes.applyRetention;
      imports += deleted.imports;
      snapshots += deleted.snapshots;
      passes += 1;
      if (
        deleted.imports < RETENTION_IMPORT_BATCH_LIMIT &&
        deleted.snapshots < RETENTION_SNAPSHOT_BATCH_LIMIT
      ) {
        break;
      }
    }
    if (imports > 0 || snapshots > 0) {
      yield* Effect.logInfo("Outcomes retention completed").pipe(
        Effect.annotateLogs({ imports, snapshots, passes }),
      );
    }
    return { imports, snapshots, passes };
  });

/**
 * Runs the daily crawler-source refresh and retention sweep independently.
 * A failure in one logs a structured error and never skips the other.
 */
export const runDailyOutcomesSweep: Effect.Effect<
  DailyOutcomesSummary,
  never,
  CrawlerSourceFetcher | Outcomes
> = Effect.gen(function* () {
  const refreshOk = yield* runCrawlerSourceRefresh.pipe(
    Effect.as(true),
    Effect.catchTag("@isagentready/outcomes/SourceRefused", (error) =>
      Effect.as(
        Effect.logWarning("Crawler source refresh refused").pipe(
          Effect.annotateLogs({ reason: error.reason }),
        ),
        false,
      ),
    ),
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logError("Crawler source refresh failed").pipe(
          Effect.annotateLogs({ ...causeLogFields(cause) }),
        ),
        false,
      ),
    ),
  );
  const retentionOk = yield* runOutcomesRetention().pipe(
    Effect.as(true),
    Effect.catchCause((cause) =>
      Effect.as(
        Effect.logError("Outcomes retention failed").pipe(
          Effect.annotateLogs({ ...causeLogFields(cause) }),
        ),
        false,
      ),
    ),
  );
  return { refreshOk, retentionOk };
});
