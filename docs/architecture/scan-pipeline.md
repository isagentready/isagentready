# Scan pipeline on Cloudflare

Status: in production. First version: 2026-12-02. "Phoenix", "Elixir" and "Oban" name the former application and its parts. Its files (for example `lib/isagentready/...` and `*.exs`) are not in this repository.

This document describes how a scan runs on Cloudflare: from the API call to the stored document and the live progress. It replaces the Oban `ScanJob`, `StaleScanCleanupJob`, the scan part of `RateLimit` and the PubSub progress of the LiveView. The Elixir sources were the specification of the behavior.

Page scans are a second scan stream with their own tables. They exist only with the flag `PAGE_SCANS_ENABLED`, which is off by default. They are not available to the public. [Page scans](page-scans.md) describes the design.

Labels: "measured" is a number from a run that this document describes. "Inferred" follows from measured numbers or from the code. "Guess" has no measurement.

## Parts

| Part | Where | Replaces |
| --- | --- | --- |
| Scan API (`POST /api/v1/scan`, `GET /api/v1/scan/{domain}`, `POST /api/v1/scans/{id}/cancel`) | `apps/api/src/http/groups/ScanApi.ts`, `apps/api/src/http/handlers/scanHandlers.ts` | `Api.V1.ScanController` |
| Initiation: plan, quota, one D1 batch, workflow start | `apps/api/src/scans/initiation.ts` | `Scanning.initiate_scans/3` |
| Scan quota: one Durable Object per bucket | `apps/api/src/ScanQuotaCounter.ts`, `scans/quotaCounter.ts`, `scans/quota.ts` | `RateLimit` scan buckets, `scan_rate_limits` |
| Initiation of a page scan. With the flag, `POST /api/v2/page-scans`, the web form and the MCP tool `scan_page` call it. | `apps/api/src/scans/pageInitiation.ts` | (new) |
| The reads and the writes of a site scan and of a page scan | `apps/api/src/scans/lifecycle.ts`, `pageLifecycle.ts` | (new) |
| Burst limit per client address | Rate Limiting binding in `apps/api/src/ApiRuntime.ts` | `RateLimiter` plug (approximate) |
| Scan workflow (`effect/workflow` on `NativeEngine`) | `apps/api/src/scans/pipeline.ts`, `ScanWorkflowLive.ts` | `ScanJob` |
| Scanner queue: one Durable Object for the service | `apps/api/src/ScanAdmissionQueue.ts`, `scans/admission.ts` | the Oban `scanning` queue with 4 workers |
| Runner host: one Durable Object per scan, the hard stop | `apps/api/src/ScanRunnerHost.ts` | the Oban job timeout |
| Scan runner container | `apps/scan-runner` | `Scanner.scan/2` in the BEAM |
| Progress: one Durable Object per scan, hibernating WebSockets | `apps/api/src/ScanProgressHub.ts`, `packages/scan-progress` | PubSub topic `scan:<id>` |
| Cron sweep, each minute | `apps/api/src/scans/cleanup.ts` | `StaleScanCleanupJob` |

The code in `apps/api/src/scans` and `apps/api/src/http` does not import Alchemy. The top-level modules of `apps/api/src` bind the Cloudflare resources and give the app code its services.

## Runner containers

Each host calls `startRunner` in `apps/api/src/scans/runnerStart.ts` before it sends work to its container.
The host destroys the container if startup or the readiness check fails.

| Container | Host | Work per call | Instance type | Maximum instances | Maximum container cost for 730 hours |
| --- | --- | --- | --- | --- | ---: |
| `ScanRunner` | `ScanRunnerHost` | Scan one URL and stream progress | `basic` | 6 | 6 × 730 × $0.028008 = $122.68 |
| `ToolRunner` | `ToolRunnerHost` | Run one free tool that needs a fetch | `basic` | 3 | 3 × 730 × $0.028008 = $61.34 |
| `AuditRunner` | `AuditRunnerHost` | Prepare a site audit or scan its next page | `basic` | 1 | 1 × 730 × $0.028008 = $20.45 |
| `OutboundRunner` | `OutboundRunnerHost` | Send one monitoring request or check its destination | `lite` | 1 | 1 × 730 × $0.007254 = $5.30 |

These estimates assume continuous operation at full CPU utilization. They exclude allowances, egress and charges for other services.
Cloudflare bills provisioned memory and disk while an instance runs. It bills active CPU time in 10 ms increments.
The rates per second are $0.0000025 per GiB, $0.00000007 per GB of disk and $0.000020 per vCPU. [Cloudflare Containers pricing](https://developers.cloudflare.com/containers/pricing/)

A `basic` instance has 1 GiB of memory, 4 GB of disk and 0.25 vCPU.
A `lite` instance has 0.25 GiB of memory, 2 GB of disk and 0.0625 vCPU.

## Flow of one scan

```text
client ── POST /api/v1/scan ──> Worker
                                 1. check the URL (target.ts)
                                 2. plan: reuse, replace or new (D1 reads, workflow status)
                                 3. take quota units (ScanQuotaCounter, one per bucket)
                                 4. create the scans (one D1 batch with batch assertions)
                                 5. start the workflow (execution id = scan id)
                                 6. 202 with id, poll_url and cancel_token
Workflow "Scan"
  admit/0/<t> ── ScanAdmissionQueue: a slot, or progress "queued, position n" and a sleep of 10 s
  start ──────── mark running (D1), progress "running"
  starting/<n> ─ progress "starting"
  run/<n> ────── ScanRunnerHost(scan id).runScan ──> container: ready, then scan (stream)
                 │   progress events ──> ScanProgressHub(scan id) ──> WebSocket subscribers
                 └── result ──> scan document ──> R2 (create only) ──> checksum
  complete ───── read the document from R2, one D1 batch: rows, scores, projection
  fail ───────── D1 conditional update, progress "failed"
  release ────── wait until the container is gone, then free the slot in the scanner queue
```

## State machine of a scan

The D1 row holds the authoritative state. Each change is a conditional write that requires `pending` or `running`, so a terminal state never changes again.

| From | Event | To | Writer |
| --- | --- | --- | --- |
| (none) | initiation batch | `pending` | Worker |
| `pending`, `running` | workflow `start` | `running` | workflow |
| `pending`, `running` | completion batch | `completed` | workflow |
| `pending`, `running` | fatal fetch error, attempts used up | `failed` | workflow |
| `pending`, `running` | owner cancel | `canceled` | Worker |
| `pending`, `running` | replacement of an orphan | `failed` ("Scan had no executable background job and was replaced.") | Worker |
| `pending`, `running` | cron sweep | `failed` ("Scan was stuck, timed out, and its background job was cancelled. Try again.") | cron |

The progress Durable Object has its own phases: `queued`, `starting`, `running`, `completed`, `failed`, `canceled`. A terminal phase does not change again. `starting` is new: the scan waits for a container. A `queued` scan waits in the scanner queue, and `queue_position` gives its place (1 is next).

## The scan workflow

`ScanWorkflow` has the payload `{ scanId, kind? }` and the idempotency key `scanId`. The kind `page` is a page scan; [page-scans.md](page-scans.md), section "Pipeline", gives its differences. A second start of one scan returns the same run. Effect derives the execution id from the idempotency key (`ScanWorkflow.executionId`); the status lookup and the interrupt use that id, not the scan id. Each step is an activity, so a replay skips a finished step.

| Step | Work | Why a second run of the step is safe |
| --- | --- | --- |
| `admit/<n>/<tick>` | Ask the scanner queue for a slot. Without a slot: progress `queued` with the position, then a durable sleep. A scan that is no longer active stops here. | The queue gives a slot to a scan that has one again and renews it. |
| `start` | Read the scan. Skip a missing or terminal scan. `markRunning`. | `markRunning` requires `pending` or `running`. A terminal scan stays terminal. |
| `starting/<n>` | Progress `starting` | The progress fold ignores a repeated update after a terminal state. |
| `run/<n>` | Check that the scan still runs. Run the scan. Build the document. `ScanDocumentStore.put`. Return the SHA-256. | `put` writes only when the key is free. A second run keeps the first document and returns its checksum. The step returns the checksum, not the result, so the D1 rows of the next step always come from the stored document. |
| `complete` | Read the document by its checksum. `completeScan`. | The batch changes a scan only while it is active. A second run finds the scan `completed`, changes nothing, and only publishes `completed` again. |
| `fail` | `failScan` with the message | A conditional update |
| `release` | `ScanRunnerHost.settle` waits until the container is gone. Then free the slot of the scan. | A container that is gone gives no wait. A release of a free slot changes nothing. |

The quota is never touched in a step. Initiation takes the units before the scan exists, so a retried step cannot count a scan two times.

The step result of a Cloudflare workflow has a size limit of 1 MiB. A scan document is 388 KB on average (measured on 60 production scans, see [the data model](d1-data-model.md)). The `run` step therefore stores the document in R2 itself and returns only the checksum.

### Retry rules

| Failure | Source | What the workflow does | Elixir |
| --- | --- | --- | --- |
| Fatal fetch error (`timeout`, `nxdomain`, `econnrefused`, `invalid_url`, `blocked_access`) | runner result | `fail` with the `format_error/1` text. No retry. | Same: `handle_failure/2` returns `:ok`. |
| Private address | runner URL check | `fail` with "Cannot scan local or private addresses". | `validate_scan_url/1` refused it before the scan. |
| No slot in the scanner queue | scanner queue | Progress `queued` with the position, a durable sleep of 10 s, ask again. After 30 minutes in the queue: `fail` ("The scanner is busy. Try again later."). | The Oban job waited without a limit. |
| No answer of the scanner queue at a question for a slot | scanner queue object | Two more tries 1 s apart on a new stub, at most 1 minute. This limit is longer than the 35 s for which the stub of Alchemy tries again during a deployment. Then: `fail` ("The scanner is busy. Try again later."). The scan does not start an attempt without a slot. | No equivalent. |
| No container ready (`RunnerNotReady`) | start or port wait | Progress `starting`, a durable sleep of 15 s, try again. Not an attempt. After 40 tries: `fail`. | No equivalent. |
| Container crash (`RunnerCrashed`) | stream error after progress | One attempt. After 3 attempts: `fail` ("Scan failed: ..."). | `max_attempts: 3` |
| Out of memory (`RunnerOutOfMemory`): exit 134 or 139 (V8 heap abort at the heap limit of 256 MB), exit 137 (kill at the memory of the instance), or the platform error "ran out of memory" without an exit code | stream error, then the exit of the container | One attempt. After 3 attempts: `fail` ("The page needs more memory than a scan may use, so it cannot be scanned."). | `max_attempts: 3` |
| Deadline (`DeadlineExceeded`) | runner host | One attempt. After 3 attempts: `fail` ("The scan took too long and was stopped. Try again later."). | Job timeout of 150 s, then a retry |
| D1 or R2 error | data layer | The step runs again after 2, 4, 8 and 16 s. Then the workflow fails, and the cron sweep fails the scan. | Oban retry |
| Cancel | Worker | The next step finds the scan not running and stops. The runner host destroys the container. | `Oban.cancel_all_jobs/1` |

## The runner and the hard stop

A scanned page is hostile input. JavaScript cannot interrupt synchronous code: a slow regex or a long loop on a page blocks the event loop of the container, and `Effect.timeout` in the container cannot stop it (see "Traps" in the port guide). The stop therefore comes from outside the container.

1. The workflow calls `ScanRunnerHost(scan id).runScan`. The Durable Object name is the scan id, so each scan has its own Durable Object and its own container instance.
2. The host destroys a container that an earlier attempt left, then starts the container.
3. The host calls `ready()` on the container, with a limit of 30 s. This waits for the port and the program. A failure here is `RunnerNotReady`: the platform has no instance yet, as after a deploy.
4. The host calls `scan()` and reads the stream. It forwards each progress event to the progress Durable Object. The deadline starts here.
5. When the deadline passes, the host destroys the container. Destroy ends the process, also when its event loop is blocked. The result is `DeadlineExceeded`.
6. The host answers the workflow at the terminal event of the stream (the result or the failure of the scan).
7. The runner then sends its function counts and its CPU profile to Fallow Cloud, and ends the stream. This send takes at most 10 s.
8. The host destroys the container at the end of the stream, or 15 s after the terminal event. The `release` step waits for this destroy before it frees the slot. When that wait breaks or the container still runs after three tries, the step logs it and frees the slot.

When a run ends without a terminal event, the host destroys the container at once.

The runner loads its source maps after it stops the profile of a scan. No scan waits for the maps, and the profile does not contain that load.

The deadline is 150 s. The scanner needs at most `maxDurationMillis`: 20 s for the page, 15 s for each of the five checkers and the training exposure checker, and 3 s more for the agent protocols checker of `2027-01` (18 s), 113 s in total. `ScanJob` also stopped a scan at 150 s.

### Scans per container and scaling

| Decision | Choice | Reason |
| --- | --- | --- |
| Scans per container instance | One | A destroy stops everything in the instance. With one scan per instance, the hard stop of one scan never stops another scan. A hostile page also cannot leave state (memory, sockets, timers) for the next scan. The runner answers `Busy` to a second request as a guard. |
| Instance per scan | The Durable Object name is the scan id | Cloudflare gives each Durable Object one container instance. A new scan gets a fresh instance. |
| Scans at the same time | 4 (`SCAN_RUNNER_SLOTS`) | The Elixir scanning queue ran 4 scans at the same time. The scanner queue gives at most 4 slots, so a fifth scan waits in the queue and not at the container start. |
| Most instances | 6 (`SCAN_RUNNER_MAX_INSTANCES`, the slots plus 2) | The instance of a finished scan can still stop when the queue gives its slot to the next scan. The 2 extra instances give room for that instance. Without that room, the next scan gets `NoContainerInstanceError` and its workflow step runs again. |
| Instance type | `basic` (1/4 vCPU, 1 GiB) | The plan of record. See the measurements. |
| Cost of a cold start per scan | Accepted | One fresh instance per scan costs a cold start each time, but an idle instance between scans costs running time too. See the measurements. |

## Scanner queue

The container platform has no queue for a free instance. A container start that finds all instances busy fails with `NoContainerInstanceError`. Before this queue, a waiting scan tried again every 15 s, the first retry that found a free instance won, and a scan failed after 10 minutes. Now a first-in, first-out queue holds the waiting scans.

- One `ScanAdmissionQueue` Durable Object (name `scanner`) holds the slots of the running scans and the queue. It runs one call at a time. `apps/api/src/scans/admission.ts` holds the rules; its unit tests cover the order, the lease and the stale entries.
- The number of slots is `SCAN_RUNNER_CAPACITY`. The default and the maximum is `SCAN_RUNNER_SLOTS` (4). The container limit `maxInstances` is `SCAN_RUNNER_MAX_INSTANCES` (6), so the slots stay below it. The cost stays bound by the instance limit.
- The workflow asks for a slot before the `start` step, so a queued scan stays `pending` in D1. Without a slot, the progress shows `queued` with `queue_position`, and the workflow sleeps 10 s and asks again. Only the first scans of the queue can take free slots.
- The slot has a lease of two deadlines (a run step and one run again after a D1 or R2 error), the not-ready wait and 90 s (405 s). Each later attempt renews it. The run step also renews it before each run, because five runs after D1 or R2 errors can take longer than one lease. A scan without a slot does not run: it asks the queue again, and this uses no attempt and no try to get a container. When the queue does not answer the renewal within 10 s, the scan runs on the lease that it has. A running scan that lost its lease goes to the front of the queue, not to the end. The `release` step of a scan that ran is the last step: it frees the slot after `complete` or `fail`. A scan that never got a slot leaves the queue before `fail`. A release that fails, or that gets no answer in 1 minute, only logs. The result of a scan that ran does not wait for this release. When the queue answers no call, a scan without a slot fails after about 2 minutes: 1 minute for the question and 1 minute for the release. A cancel and a stop of the cron job also free the slot or the queue place.
- A queued scan that did not ask for 90 s (3 questions and 60 s) leaves the queue, so a stopped workflow does not block the scans behind it.
- The longest wait in the queue is 30 minutes. Then the scan fails with "The scanner is busy. Try again later.".
- Page scans use at most half of the slots and half of the queue. A waiting page scan over the limit of slots keeps its place, and the scans behind it can start first. A new page scan over the limit of the queue fails at once.
- The queue holds at most 500 scans. A new scan over that limit fails at once with the same text. The limit also bounds the one stored value of the object (about 50 KB, inferred).

Why 30 minutes (proposal): a visitor who waits longer has left the page, and a monitor or benchmark scan can start again in the next window. With 4 slots and the measured instance time of a public scan (median 9.6 s, longest 28.6 s; see the measurements), 30 minutes is 250 to 750 scans in front of a scan (inferred). The wait costs at most 540 workflow steps: 180 questions, and each question can cost three steps (the question, the sleep and the wait for an interrupt). Containers need the Workers Paid plan, where a workflow instance has up to 10 000 steps. The Elixir queue had no limit, but the Oban job of a scan that waited for hours also had no visitor any more.

## Live progress

One `ScanProgressHub` Durable Object exists for each scan. Its name is the scan id.

- The pipeline sends `ProgressUpdate` values: `Queued` (with the queue position), `Starting`, `Running`, `Progress`, `Completed`, `Failed`, `Canceled`. A `Queued` update changes only a `queued` scan, and only when the position changes. Each later phase clears the position.
- The object folds each update into one `ScanProgressState` (`applyUpdate` in `packages/scan-progress/src/messages.ts`) and keeps it in its storage. A terminal state does not change again. The percentage never goes down. `ScanProgressState` also keeps `steps`, a map from checker id to `active`, `done` or `error`, so a reconnecting subscriber receives the outcomes of earlier checkers. A `Starting` update clears `steps` for a retry.
- Each change goes to each open WebSocket as `{ "type": "state", "state": ... }`. A new subscriber gets the current state at once. A subscriber never needs an earlier message.
- The sockets hibernate. An object without a change costs nothing.
- A message from a subscriber changes nothing. Only the pipeline publishes, over internal RPC.
- After a terminal state, the object closes each socket and deletes its storage after one day. For a finished scan, the Worker publishes the terminal state from D1 again before a subscriber connects, so a socket never shows a finished scan as queued.
- The Worker opens a socket only for a scan that exists in D1, so a random id cannot create an object. The object name and the path id are the same scan id, so a socket cannot receive the state of another scan.

The browser client is `subscribeToScanProgress` in `packages/scan-progress/src/client.ts`. It imports no Effect. It reconnects after a delay that doubles from 1 s up to 30 s, ignores a state with a lower `sequence`, and stops after a terminal state. A lint rule refuses an Effect import in that file.

```ts
import { scanProgressUrl, subscribeToScanProgress } from "@isagentready/scan-progress/client";

const subscription = subscribeToScanProgress({
  url: scanProgressUrl(window.location.origin, scanId),
  onState: (state) => render(state),
});
```

## Quota and limits

| Limit | Window | Store | Source |
| --- | --- | --- | --- |
| Scans per IP address: 100 | fixed hour | `ScanQuotaCounter` per bucket `scan:<ip>` | `scans_per_ip_per_hour` |
| Scans per browser session: 20 | fixed hour | bucket `scan_session:<id>` | `scans_per_session_per_hour` |
| New page scans across all domains, default 10,000 | UTC day | bucket `page_scan_global:<day>` | `PAGE_SCANS_PER_DAY` |
| New page scans per domain: 20 | fixed hour | bucket `page_scan_site:<domain>` | new |
| New page scans per domain and IP address: 5 | fixed hour | bucket `page_scan_site_ip:<domain>:<ip>` | new |
| Monitor and benchmark buckets | fixed hour | same counters | `scan_buckets/1` |
| Starts and cancels per IP address: 20 | 60 s | Rate Limiting binding | new; the binding accepts only 10 s or 60 s periods |

- Only a new or a replaced scan takes a unit. A reused active scan and a cooldown result take none.
- The Worker takes the units of all buckets in key order. When a bucket denies, the buckets before it get their units back. The Worker returns at least one second in `Retry-After`. The value covers the time until the end of the hour or UTC day.
- The Worker gives the units back when the D1 batch rolls back or does not run. D1 can commit a batch and still report an error. The Worker then reads the scans by id. When it finds them, the units stay taken, and it starts the scans that are pending or running. For a scan that ended, it gives the current scan of the website and creates no second scan. When the read finds no scan, the units go back. A batch that commits only after that read is then free (not verified on live D1). When the read also fails, the units stay taken. A crash between the units and the batch keeps the units: the error costs the client one unit, never a free scan.
- A new page scan also takes a unit from the client buckets of a site scan. The two kinds of scan share these buckets. A denial says which limit is used up: `scan_quota` for a client bucket, `page_scan_budget` for a domain or the UTC day. When several buckets have no unit left, the first bucket in key order gives the reason.
- A denied page scan and a failed batch create no row in `page_targets`. One batch creates the page scan and its missing target, after the Worker has the units.
- A refund that fails does not stop the refunds of the other buckets.
- A request id makes a second `consume` of one request a no-op.
- One Durable Object runs the calls of one bucket one at a time. Its storage calls do not open the input gate, so no other call runs between the read and the write of a count. The concurrency tests in `apps/api/test` use a store whose calls yield, and they fail when the counter has no lock.
- Each daily counter uses a separate object. Its alarm deletes the entire object after midnight UTC. A late refund still names the original object.
- An alarm after each hour deletes the old windows (`cleanup_expired_scan_buckets/1`). When a window of the current hour stays, the alarm sets the next alarm. When no value stays, the alarm calls `deleteAll`. A deleted key alone leaves metadata, and the platform then keeps the object.

## Access

No endpoint starts work without a limit, and no endpoint reaches the runner directly.

| Endpoint | Starts work | Guard |
| --- | --- | --- |
| `POST /api/v1/scan` | A scan (workflow, container) | URL check, burst limit, hourly quota, dedupe per website, cooldown |
| `POST /internal/web/scans`, MCP `scan_website` and `compare_websites`, A2A | The same scans | The same initiation, burst limit and quota. The internal endpoint also needs `INTERNAL_API_SECRET`. |
| `POST /api/v2/page-scans`, `POST /internal/web/page-scans`, MCP `scan_page` (only with `PAGE_SCANS_ENABLED`) | A page scan | See [page scans](page-scans.md#abuse-limits) |
| `GET /api/v1/scan/{domain}` | No | Read only |
| `POST /api/v1/scans/{id}/cancel` | Stops a container | The cancel token of the scan (`Authorization: Bearer`), burst limit |
| `GET /api/v1/scans/{id}/progress` | No (a hibernating socket) | The scan must exist in D1. Burst limit. |
| `GET /health` | No | |

The phase 0 endpoints `/probes`, `/probes/{id}`, `/egress` and `/probe-runs` are gone (issue 132). The migration `0007_drop_probe_runs.sql` drops their table.

The cancel token is 32 random bytes. Only the request that created the scan receives it. The progress Durable Object of the scan keeps its SHA-256, never the token. When that object fails or does not answer in 30 seconds, the 202 has no `cancel_token`. The scan exists at that time and its quota unit is taken. Its workflow runs, or the cron repair starts it. A 500 would make the client start the scan again (issue 337). The Elixir application had no cancel endpoint: only the LiveView that started a scan could cancel it.

## The cron sweep

The Worker runs `cleanupScans` each minute. When page scans are on, it then runs `cleanupPageScans` with the same rules for the page scans. `StaleScanCleanupJob` ran each 5 minutes; the sweep now also repairs lost workflow starts, so it runs more often.

| Scan | Live workflow | Age | Action |
| --- | --- | --- | --- |
| `pending` | yes | any | none: it waits in the scanner queue (at most 30 minutes) |
| `pending` | no | over 1 minute | start the workflow (repair) |
| `pending` | no | over 5 minutes, and no change in the last minute | fail, stop |
| `running` | no | over 5 minutes | fail, stop |
| `running` | yes | over 30 minutes | fail, stop |

A live workflow can keep a scan running while it waits for a container: 40 tries of 15 s, then three attempts of 150 s. The 30-minute limit covers that with a margin. Each failure is a conditional write with the same cutoff. It also checks the `status` and `updated_at` that the run read, so a scan that changed after the read stays as it is.

A repair first sets a new `updated_at` on the pending scan, on the condition that the row did not change after the read. Then it starts the workflow. A request or another run that read the scan before the repair thus cannot replace it or fail it. The new `updated_at` also starts a new grace time of 1 minute, in which a request does not replace the scan and a run does not fail it. One run handles each scan at most one time.

The job reads the candidates in pages of 100, oldest change first, up to 20 pages. Scans that it keeps (a live workflow that waits for a container) therefore cannot hide a dead scan behind them. A stop that fails (for example a workflow instance that is gone) only logs: the D1 state already decides the scan.

## Differences to the Elixir application

| Area | Elixir | Cloudflare | Effect |
| --- | --- | --- | --- |
| Liveness of an active scan | Oban job in `available`, `scheduled`, `executing` or `retryable` | Workflow status `Running`, or an active scan that changed in the last 60 s | A new scan is not replaced before its workflow starts or before its status shows the run. |
| Completion time in D1 | Time of the completion transaction | `completed_at` of the stored document | D1 and R2 show the same `completed_at` and `scan_duration_ms`, also when the step runs again. |
| Job and scan in one transaction | Yes (Oban insert in the Multi) | No: D1 batch, then the workflow start | The cron repair starts a lost workflow. |
| `delete_scan_results/1` before a retry | Yes | Not needed: rows exist only after the completion batch | None |
| Training exposure and WAF info | Saved before completion | In the R2 document | None |
| Scoring | `Scanner.scan/2` scores with the methodology registry | The runner scores with `scoreRun` of `packages/scanner` | Same score, grade, profiles, score components and checkpoint metadata for an Elixir version. A checker that fails makes its category unavailable: the scan then has no overall score and no grade, as in Elixir. New scans use methodology `2027-01` (`current-version.ts`): its headline, outcome and profiles come from `headline-scoring.ts`. |
| Ranking projection | `PublicReport.canonical_scan_projection` | `rankingProjection` from the document, as `ranking_projection/1` gives it for a scan of the current methodology without a public snapshot | A scan without an overall score does not reach the ranking (the D1 triggers skip it). The public report unit adds the snapshot case. From methodology `2027-01` (docs/architecture/methodology-2027-01.md) the projection ranks only a scored scan of the current version, and migration 0013 excludes a website if its latest completed scan has another version or has no ranking score (decision D5). |
| Industry category | `WebsiteClassifier` in the scan | The same classifier in the runner; the `complete` step sets the category of a website without one | Same |
| Report of a completed scan in API v1 | legacy fields merged with `PublicReport.build_v3/3` | legacy fields merged with the v3 report (`buildV1` of `packages/report`) | Same |
| Browser task scheduling | after completion | none | The owner dropped the browser probe on 2026-12-03 |
| Cancel | internal only | owner endpoint with a token | New |

## Known limits

| Limit | Effect | Why it stays | Next step |
| --- | --- | --- | --- |
| A cancel during a question to the queue | When a cancel frees the place of a scan between the D1 read and the question of its admit step, the question puts the scan back. The entry leaves the queue after 90 s without a question, and it holds back the scans behind it until then. | The case is rare and ends by itself. | None |
| One queue for all scan sources | A burst of monitor or benchmark scans can fill the queue in front of a visitor. | The Elixir queue had the same order. | Give visitor scans priority when the monitor unit moves. |

## Measurements

### Real checkers (current)

One run on 2026-12-02, 17:44 to 17:54 CET, on the temporary stage `core-proof` on Cloudflare, with the instance type `basic` (1/4 vCPU, 1 GiB), `maxInstances` 4 and 4 queue slots. The scanner ran with every checker that had merged then; the semantics checker was not ported yet and stopped at once. It merged later, so a scan now takes a little longer (not measured). The client ran on a laptop in the Netherlands with a load average of 6 to 23; the numbers inside the platform (start, run, scan, memory) do not depend on that load. Each scan ran alone (one at a time). The stage, its R2 objects and its container image were deleted after the run, and a query of the account found no resource of the stage.

- Fixture sites: 25 scans of `site-<n>.fixture.test` with `SCAN_RUNNER_FIXTURES=1` (the in-memory sites).
- Public sites: 10 scans, one at a time, of `example.com`, `wikipedia.org`, `github.com`, `cloudflare.com`, `mozilla.org`, `python.org`, `w3.org`, `gov.uk`, `bbc.co.uk` and `nos.nl`, after a deploy without fixture mode. All 10 completed.

| Measurement | Sites | Runs | Median | Min | Max | Source |
| --- | --- | --- | --- | --- | --- | --- |
| Deploy of the stack | | 2 | 53 s and 74 s | | | deploy output |
| Container start: `start()` and `ready()` of a new instance | fixture | 25 | 1.87 s | 0.85 s | 3.40 s | host log `startMs` |
| Container start | public | 10 | 1.89 s | 0.86 s | 2.71 s | host log `startMs` |
| Scan call from the host: stream open to result | fixture | 25 | 0.99 s | 0.73 s | 1.64 s | host log `runMs` |
| Scan call from the host | public | 10 | 7.67 s | 1.25 s | 25.9 s | host log `runMs` |
| Scan in the runner process | public | 10 | 7.00 s | 0.88 s | 24.9 s | runner `scan_ms` |
| Memory of the runner process after the scan (RSS) | fixture | 25 | 109 MB | 109 MB | 113 MB | `process.memoryUsage()` |
| Memory after the scan (RSS) | public | 10 | 131 MB | 117 MB | 206 MB | `process.memoryUsage()` |
| JavaScript heap after the scan | public | 10 | 33 MB | 28 MB | 59 MB | `process.memoryUsage()` |
| API call to the result | fixture | 24 | 6.41 s | 5.14 s | 9.54 s | client clock |
| API call to the result | public | 10 | 12.3 s | 7.3 s | 32.0 s | client clock |
| First scan after the deploy, API call to the result | fixture | 1 | 9.9 s | | | client clock |

The longest public scans were `github.com` (24.9 s in the runner) and `bbc.co.uk` (20.3 s). The scan time of a public site depends on the site: the checkers wait for its pages, robots.txt, sitemap and well-known files.

The memory is the RSS after the scan, not a sampled peak. Node rarely gives memory back to the system during a scan, so the value is close to the peak (inferred). A page that is much larger than the ten sites can use more.

#### Does `basic` hold

Yes (inferred from the numbers above).

- Memory: the largest RSS was 206 MB, 20 % of the 1 GiB of `basic`. The `lite` instance (256 MiB) would leave 50 MB for a larger page, too little for hostile input. `standard-1` (4 GiB) gives nothing that the scans need.
- CPU: the scan time follows the response time of the scanned site, not the CPU. The fixture scans, which wait for no network, took 0.19 s to 0.69 s in the runner on 1/4 vCPU.
- Start: a new instance starts in about 1.9 s, also on the first scan after a deploy.

#### Cost per 1 500 scans a month

The plan assumed 2 minutes per scan. The instance runs from the start to the destroy after the result: the start plus the run. Measured on the public sites: median 9.6 s, longest 28.6 s. Prices: [Containers pricing](https://developers.cloudflare.com/containers/pricing/), read on 2026-12-02. Memory and disk are billed on the provisioned size of the instance, CPU on active use, in 10 ms steps.

| Case | Instance time a month | Memory (1 GiB) | Disk (4 GB) | CPU (at most 1/4 vCPU) | Cost above the Workers Paid plan |
| --- | --- | --- | --- | --- | --- |
| Median (9.6 s a scan) | 4.0 h | 4.0 GiB-h of 25 included | 16 GB-h of 200 | at most 60 vCPU-min of 375 | $0 |
| Each scan as long as the longest (28.6 s) | 11.9 h | 11.9 GiB-h of 25 | 48 GB-h of 200 | at most 179 vCPU-min of 375 | $0 |
| The plan (120 s a scan) | 50 h | 50 GiB-h: 25 over, $0.23 | 200 GB-h of 200 | at most 750 vCPU-min: at most 375 over, at most $0.45 | $0.23 to $0.68 |

With the measured times, 1 500 scans a month fit in the amounts that the Workers Paid plan includes. Memory is the first limit: at the median, about 9 400 scans a month fit before the first cost above the plan (inferred). The Workers, Durable Object, workflow, D1 and R2 costs of a scan are separate and are in the cost section of the migration plan.

### Stub checkers (phase 6, before the checkers merged)

One run on 2026-12-02, 16:33 to 16:37 CET, on the same temporary stage with the stub checkers of the registry, which stop at once. These numbers measure the pipeline and the container, not the checkers.

| Measurement | Runs | Median | Min | Max | Source |
| --- | --- | --- | --- | --- | --- |
| Deploy of the stack (`alchemy deploy`) | 1 | 49.9 s | | | deploy output |
| Container start: `start()` and `ready()` of a new instance, in the runner host | 27 | 1.33 s | 0.71 s | 11.8 s | host log `startMs` |
| Scan call from the host: stream open to result | 27 | 0.67 s | 0.42 s | 1.14 s | host log `runMs` |
| Scan in the runner process | 27 | 29 ms | 16 ms | 87 ms | runner `scan_ms` |
| Memory of the runner process after the scan (RSS) | 27 | 81.5 MB | 81.4 MB | 81.8 MB | `process.memoryUsage()` |
| API call to the result, one scan at a time | 20 | 4.60 s | 3.44 s | 8.64 s | client clock |

Six scans at the same time on 4 instances: four started at once, two waited about 10 s for a free instance (measured). The scanner queue now holds such a scan in order, with its position.

## Stack lane

`pnpm test:stack` deploys `alchemy.run.ts` in local `workerd` and Docker and runs `test/stack/scan.test.ts` and `test/stack/scan-resilience.test.ts`. The second file has the tests of the start gate, `broken.fixture.test`, `heap.fixture.test` and `block.fixture.test`:

| Test | Proves |
| --- | --- |
| A scan of `ready.fixture.test` | API call, workflow, container, R2 document, D1 rows, the report of `GET /api/v1/scan/{domain}` with a score and a grade, the progress messages over the browser client, the cooldown result |
| `missing.fixture.test` | A fatal fetch error fails the scan with the Elixir message |
| `slow.fixture.test` | The host stops a scan at the deadline (8 s in the lane) and the scan fails |
| The start gate | A container that is not ready: progress `starting`, the step runs again, the scan completes without a failure |
| Two requests for `twin.fixture.test` at the same time | One scan, one cancel token |
| Cancel | Only the token of the scan cancels it; a second cancel gives `409` |
| Proof endpoints | `/probes`, `/egress` and `/probe-runs` give `404` |
| Three `paced-<n>.fixture.test` scans with one slot | The scanner queue: the progress shows positions 1 and 2, and each scan completes |
| `broken.fixture.test` | A checker that fails makes its category unavailable: the scan completes without an overall score and a grade, so the ranking skips it |
| `heap.fixture.test` | The container starts with the heap limit of the runner |
| `block.fixture.test` | A checker that blocks the thread past the deadline: the host destroys the container (Docker shows none of its containers after the failure), the scan fails as a timeout, and a next scan completes |

The lane sets `SCAN_RUNNER_CAPACITY=1`, so the scanner queue has one slot. With `SCAN_RUNNER_FIXTURES=1` the container also installs five test hooks (`apps/scan-runner/src/fixtures/testHooks.ts`):

- `block.fixture.test`: the scan blocks the thread for 10 minutes in synchronous code before the first checker.
- `broken.fixture.test`: the security checker fails.
- `heap.fixture.test`: the security checker reports the heap limit of the process.
- `oom-heap.fixture.test` and `oom-instance.fixture.test`: the first checker uses all memory of the V8 heap or of the instance. The local lane does not run these two. They are for a test stage on Cloudflare.

The container answers the `*.fixture.test` sites in memory (`apps/scan-runner/src/fixtures`). The resolver gives 127.0.0.1 for a fixture host and NXDOMAIN for any other host, the policy trusts only 127.0.0.1, and an in-memory HTTP client replaces the socket. The address policy, the redirects and the limits of the transport still run. A loopback server in the container does not work: in local `workerd` an egress proxy (`proxy-everything`) takes each outbound connection of the container. The runner unit tests serve the same sites over real TCP on the test machine. No test scans a third-party site.

`test/stack/page-scan.test.ts` runs a page scan to each end (completed, not measurable, failed, deadline, canceled), and a page scan next to a site scan of the same host.

The start gate (`SCAN_RUNNER_STARTUP_GATE`) is a URL on the test machine. The container program waits at its first `ready` call until the gate answers `open`. Alchemy also evaluates the container program on the deploy machine while it resolves the stack, so no test setup may run when the program starts.

## Outbound runner

The API Worker uses `outboundTransportFor(purpose)` for requests to user destinations.
Every call goes to the named Durable Object `outbound`. Its container runs the Node transport, which validates and pins the destination address.
The Worker sends request and response bytes as base64. It restores transport errors from their tags and fields.

| Purpose | Allowed operation | Connect / receive / total | Maximum request / response | Read response body | Headers |
| --- | --- | --- | --- | --- | --- |
| `webhook_delivery` | HTTP or HTTPS POST | 5 / 10 / 10 s | 64 / 64 KiB | No | Channel |
| `channel_check` | HTTP or HTTPS URL check or POST | 5 / 10 / 10 s for POST | 64 / 64 KiB | No | Channel for POST |
| `ownership_file` | HTTPS GET for `/.well-known/isagentready-verification.txt` | 3 / 5 / 10 s | 0 / 16 KiB | Yes | `user-agent` |
| `callback_check` | HTTPS POST for the subscription challenge | 10 / 10 / 10 s | 256 / 4 KiB | Only for 2xx | MCP |
| `mcp_event_delivery` | HTTPS POST for Standard Webhooks event delivery | 10 / 10 / 10 s | 256 / 4 KiB | No | MCP |
| `crawler_sources` | HTTPS GET for the 5 allowlisted official crawler IP registry URLs | 5 / 5 / 10 s | 0 / 2 MiB | Yes | None |

Channel headers are `content-type`, `x-isagentready-event-id`, `x-isagentready-timestamp` and `x-isagentready-signature`.
MCP headers are `content-type`, `webhook-id`, `webhook-timestamp`, `webhook-signature` and `x-mcp-subscription-id`.

The host refuses unknown purposes, extra headers, oversized request bodies and options that exceed a purpose limit.
Each purpose permits zero redirects and zero transport retries. The host sets `sameOrigin` to the request URL.
The host refuses separate DNS resolution and TCP probes for all six purposes.

The host stores one counter per destination hostname per fixed minute. All accounts share the allowance of 120 HTTP requests.
The limit permits a burst of channel deliveries and bounds their combined load on a shared receiver. A URL check does not consume an HTTP request.
The alarm removes expired counters.

The host starts one instance for concurrent calls and for successive messages in a batch.
Its alarm destroys the instance after 30 seconds without a call. It defers shutdown while a call runs.
This window lets adjacent batches reuse the instance. At the listed rates, 30 seconds of idle memory and disk cost $0.00002295.

The host waits 20 seconds for a ready instance after a cold start (`OUTBOUND_READY_WAIT_MS`, a value above zero).
The wait for the program of the container follows the same value, so a longer wait does not destroy a slow program after 30 seconds.
While the port of a running instance does not answer (port not open, connection refused or reset), the host asks again each second until the wait ends. It does not destroy and start the instance again.
Another error, for example broken JSON after an HTTP 200, means that the instance is broken. The host destroys it and starts a new one.
When no instance is ready, the call gets the retryable `unavailable` failure.
The host also records the wait in `failedStarts` and logs `Outbound runner did not start`, so a slow start is visible as its own failure.
The stack lane sets 90 seconds, because Docker on a loaded machine can start a container slower than 20 seconds.

### Local timings and delivery cost

The stack lane ran on 3 December 2026 with local workerd, Docker and an HTTP fixture.
Each round started after Docker reported that the previous outbound instance had stopped.
The lane used a four-second idle window to exercise shutdown.

| Measurement | Samples | Median | Minimum to maximum |
| --- | ---: | ---: | ---: |
| Container start through ready | 5 | 753 ms | 752 to 1,135 ms |
| Host request through fixture response, after ready | 20 | 13 ms | 8 to 55 ms |
| Requests that reused the warm instance | 15 of 20 | 12 ms | 8 to 27 ms |

The host measured these intervals with its own clock. Each round sent four sequential requests.
Docker scheduling, the local HTTP fixture and machine load affect the times. Cloudflare startup and receiver latency can differ.

In one paired scan, the fixture took 8.169 seconds alone and 8.118 seconds during 30 concurrent webhook deliveries.
The host started one outbound container for the burst. Docker reported 77.11 MiB in one sample after delivery.
The local Docker memory limit was 15.66 GiB. Cloudflare assigns 256 MiB to `lite`.

The estimates below use one cold start, 13 ms per sequential request, and the production idle window of 30 seconds.
They assume full CPU use during startup and requests, and zero active CPU during the idle window.
The active rate is $0.000002015 per second. The idle rate is $0.000000765 per second.

| Work | Active time rounded up to 10 ms | Estimated container cost | Estimated cost per delivery |
| --- | ---: | ---: | ---: |
| One delivery | 0.77 s | 0.77 × $0.000002015 + 30 × $0.000000765 = $0.00002450 | $0.00002450 |
| One batch of 30 deliveries | 1.15 s | 1.15 × $0.000002015 + 30 × $0.000000765 = $0.00002527 | $0.00000084 |

These figures exclude allowances, egress and other services. A slower receiver increases the billed time.
