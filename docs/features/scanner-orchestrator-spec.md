# Scanner Orchestrator Contract

> **Historical note:** This document describes the superseded Elixir scanner orchestrator. For the current `2027-01` TypeScript scanner and pipeline, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md) and [docs/architecture/scan-pipeline.md](../architecture/scan-pipeline.md).

The scan lifecycle is divided between `Scanning`, `ScanJob`, and `Scanner`. Each layer has one authority and terminal transitions are atomic.

## Initiation

Public callers use `Scanning.initiate_scan/3` or `Scanning.initiate_scans/3`. Initiation validates and normalizes the target, locks PostgreSQL quota state, preflights Oban queue capacity, and atomically inserts the scan, quota consumption, and Oban job. It also deduplicates active work and replaces orphaned active scans whose exact job is absent. `Scanning.start_scan/1` remains a trusted internal compatibility API.

The database active-scan invariant and atomic Oban insertion are the concurrency authority. The scanning queue limit is 4.

## Worker lifecycle

`ScanJob` owns lifecycle transitions and has three attempts. It starts the exact pending scan, calls `Scanner.scan/2`, clears retry remnants, persists category results and informational fields, then asks `Scanning` to complete or fail the scan atomically. On successful completion, `Scanning` stores the immutable, locale-complete public report snapshot in the same transaction as the terminal state. Rows created before that field existed use the isolated legacy projection fallback. `Scanning` owns PubSub broadcasts.

Terminal scans are never revived. Cancellation wins start and completion races. Stale cleanup selects candidates by cutoff and repeats the same cutoff predicate while holding the row lock, so a worker that started fresh cannot be failed by stale cleanup.

## Calculation pipeline

`Scanner.scan/2` performs the following calculation only:

1. Fetch one page and retain its final URL, body, headers, and status.
2. Create one scan-scoped `CachedFetcher`, keyed by `{function, url}`.
3. Run the five scored categories sequentially, each in its own isolated task with a 15 second timeout.
4. Broadcast ordered category progress when a scan ID is present.
5. Run informational training-exposure analysis after scored categories.
6. Calculate the overall score and return the result.

Sequential category orchestration is intentional and keeps progress observable. `AgentProtocolChecker` alone uses nested parallel endpoint probes, with a 14 second inner budget, so its requests fit within the outer category timeout. Identical endpoint calls across categories or protocol checks resolve through the scan-scoped cache.

`Scanner` does not persist results and does not own lifecycle state. Persistence, completion, failure, cancellation, and broadcasting remain in `Scanning` and `ScanJob`.

## Failure guarantees

- A fatal initial network error aborts calculation and is persisted by the job as a failure.
- A non-fatal page access failure can continue with empty page data so endpoint checks remain useful.
- A checker timeout becomes a stable category or checkpoint failure without losing its identity.
- A failed job may retry, but terminal rows are not restarted.
- Replacement of an orphaned active scan fails and broadcasts the old scan exactly once after commit before the replacement proceeds.

The implementation sources are `lib/isagentready/scanning.ex`, `lib/isagentready/scanning/jobs/scan_job.ex`, `lib/isagentready/scanning/scanner.ex`, and `lib/isagentready/scanning/cached_fetcher.ex`.
