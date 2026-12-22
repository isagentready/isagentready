# Product domains in TypeScript

Status: phase 8 of the migration plan. Date: 2026-12-02.

This document describes the domain logic of six product areas. Each area is one package. The Worker endpoints, the workflows and the pages call these packages. They do not repeat a rule of a package.

| Area | Package | Elixir source |
| --- | --- | --- |
| Free tools | `packages/tools` | `Isagentready.Tools` |
| Site audits | `packages/site-audits` | `Isagentready.SiteAudits` |
| Outcomes | `packages/outcomes` | `Isagentready.Outcomes` |
| Discoverability | `packages/discoverability` | `Isagentready.Discoverability` |
| Benchmarks | `packages/benchmarks` | `Isagentready.Benchmarks` |
| Leads | `packages/leads` | `Isagentready.Leads` |

Rules that apply to every package:

- Pure decisions are functions that take data and return data or a typed error.
- Time, random values, the data layer, e-mail, HTTP, DNS and Stripe are Effect services. The caller supplies them. Each service has a test layer.
- A package imports no Alchemy, no Workers runtime API and no Node built-in. The app entry modules supply the real layers.
- Every error is a `Schema.TaggedError` with the tag prefix `@isagentready/<package>/`.

## Free tools (`packages/tools`)

The free tools take a domain, a URL or pasted text from an anonymous visitor. Three tools exist: the robots.txt tester, the llms.txt generator and the structured data validator. Each tool reuses the scanner functions, so a tool and its checkpoint always agree.

### Functions for the pages

The package exports six modules: `@isagentready/tools/target`, `/robots-tester`, `/llms-txt-generator`, `/structured-data-validator`, `/quota` and `/errors`. The fetch and the evaluation functions are internal, so a caller cannot skip the input check or the quota.

| Function | Module | Use |
| --- | --- | --- |
| `parseTarget(input)` | `target` | Checks the domain or URL field for a form error. Fails with `InvalidTarget`. |
| `testFetchedRobots({ caller, url, path })` | `robots-tester` | Fetch mode of the robots.txt tester |
| `testPastedRobots({ caller, body, path })` | `robots-tester` | Paste mode of the robots.txt tester |
| `normalizePath(path)` | `robots-tester` | The match target of the path field |
| `render(fields)` | `llms-txt-generator` | Manual mode of the llms.txt generator. Pure, no quota. |
| `draftSections(urls, pagesLabel)` | `llms-txt-generator` | The sections of a list of page URLs. Pure. |
| `draftLlmsTxt({ caller, url, pagesLabel })` | `llms-txt-generator` | Prefill mode of the llms.txt generator |
| `validateFetchedPage({ caller, url })` | `structured-data-validator` | Fetch mode of the structured data validator |
| `validatePastedInput({ caller, body })` | `structured-data-validator` | Paste mode of the structured data validator |
| `blockIssueCount(block)` | `structured-data-validator` | The issue count of one block. Pure. |

Each fetch entry point parses the `url` field first (`InvalidTarget`), then spends one fetch unit, then fetches. Each paste entry point checks the size and the empty text first (`InputTooLarge`, `EmptyInput`), then spends one paste unit, then evaluates. This is the order of the Elixir LiveViews: an invalid field spends no quota.

### Services that the caller supplies

| Service | Real layer | Test layer |
| --- | --- | --- |
| `Fetcher` (`@isagentready/scanner/fetcher`) | `fetcherLayer` on the pinned outbound transport | A stub fetcher (`packages/tools/test/support`) |
| `ToolQuota` (`Quota.ts`) | `toolQuotaOnCounters` in `apps/api/src/tools/quota.ts`: the `ScanQuotaCounter` Durable Object per bucket, one `consume` at a time. In the tool runner container: `prepaidToolQuota`. See [tools runtime](tools-runtime.md). | `memoryToolQuota`: fixed windows on the Effect `Clock` |

### Rate limit contract

`toolBuckets(action, caller)` returns the buckets of one tool action. `ToolQuota.consume` spends one unit from each bucket in order and stops at the first full bucket with `ToolRateLimited { retryAfterSeconds }`. The page shows the shared limit message of the free tools.

| Action | Session bucket | IP bucket | Window |
| --- | --- | --- | --- |
| `fetch` | `tools_session:<session>`, 30 | `tools:<ip>`, 120 | 1 hour |
| `paste` | `tool_pastes_session:<session>`, 120 | `tool_pastes:<ip>`, 600 | 1 hour |

Without a session id, only the IP bucket counts.

### Bounds of one run

| Tool | Requests | Deadline | Body limit per response | Input limit |
| --- | --- | --- | --- | --- |
| robots.txt fetch | 1 | 25 s | 2 MB (the parser reads 500 KiB) | Path: 2 048 bytes |
| robots.txt paste | 0 | 5 s evaluation | | 64 KiB |
| llms.txt draft | 12 | 20 s | 2 MB | |
| Structured data fetch | 1 | 25 s, then 5 s evaluation | 2 MB | |
| Structured data paste | 0 | 5 s evaluation | | 256 KiB |

`withToolBudget` (`Budget.ts`) counts the requests and refuses one over the budget with `RequestBudgetExceeded`. It sets the body limit through `FetcherConfigOverride`, and it ends the run at the deadline with `ToolTimeout`. Redirects inside one request do not count as requests: the transport limits them to 5.

A pure evaluation runs in steps and checks one deadline on the Effect `Clock` before each step. A robots.txt step matches at most 32 rules. A structured data step reads one JSON-LD block.

### Deliberate differences from Elixir

- **Private IP literals.** Elixir checked a private IP literal only for a host of digits, dots and colons, and only when the strict URL parser, the credential check and the port check passed first. So `[fe80::1]`, `user@127.0.0.1` and `127.0.0.1/a b` passed the format check. `parseTarget` refuses every private literal. A test compares `parseTarget` with the Elixir code on 3 774 generated inputs: the only differences are these 387 private literals.
- **Field size.** A URL or domain field over 64 KiB is refused, and a path field over 64 KiB is cut, before any trim. Elixir trimmed the whole field first. A paste checks its size before it checks for blank text, so a paste of only white space over the limit gives `InputTooLarge`, not `EmptyInput`.
- **Evaluation deadline.** Elixir ran the evaluation in a task and killed it after 5 seconds. A Worker cannot stop synchronous code, so the evaluation checks one deadline before the parse and before each bounded step. The result is equal to the unbounded evaluation (a test compares them).
- **Request budget.** Elixir bounded only the time of a draft. The port also counts the requests of a run against the design (1, 1 and 12).
- **Parse error text.** Elixir showed the message of the JSON parser, which quotes a byte of the input. The port returns the line and the column, as Elixir does, and a reason code (`unexpected_character` or `unexpected_end`) in place of the message. The page builds the message from the code.
- **Paste limits.** The LiveView checked the size and the empty text of a paste. The paste functions now do it, so every caller has the same limits.

### Scanner changes in this unit

- `robotPathMatch` is a dynamic program over two rows. The memo map of the earlier port used about 230 MB of heap for one hostile pattern of 2 000 tokens against a path of 2 040 bytes (measured, 1 run). The new matcher takes 12 ms to 26 ms for the same input with no measurable heap growth (measured, 3 runs, machine load about 8). A test compares it with a backtracking matcher on 4 000 generated cases.
- `parseRobotsBlocks` appends to the group list of an agent. It copied the list for each group, which took up to 0.9 s for 500 KiB of groups of one agent.
- `slice` reads only the start of a text for a slice from its start. It built the list of every grapheme cluster first, which needed more than 128 MB of heap for a field of 16 million characters.
- `decodeJson` reports a parse error where Jason reports it. Only the free tools read the position. A test compares 36 positions with the Elixir answers.
- `uriDecode` moved to `percent-decode.ts`, and checkpoint 2.6 exports `missingRequiredProperties` and `emptyRequiredProperties`.

### Open questions

1. Answered: the page shows the reason codes with two messages of the `web` domain of `packages/i18n` ("unexpected character", "unexpected end of input"). The Elixir page showed the English parser text in both locales.
2. The scan URL format rule (`validate_scan_url_format/1`) has two copies: `isScanUrlFormat` here and `scanTarget` in `apps/api`. One package should own it. See `SHARED-NEEDS.md`.

## Site audits (`packages/site-audits`)

A site audit is a paid, private crawl of up to 500 pages of one site. The package holds the order flows, the Stripe boundary, the bounded crawl and the report. The data layer (`packages/db/src/SiteAudits.ts`) holds every write and its compare-and-set.

### Functions for the Worker and the pages

| Function | Module | Use |
| --- | --- | --- |
| `createCheckout({ url, plan, ownerToken, locale })` | `orders` | Stores a pending order and returns the hosted Stripe URL |
| `getOrder(id, token)` | `orders` | The order and its runs, for its owner or its access link |
| `accessToken(id, token)`, `redeemAccessToken(token)` | `orders` | The private access link of an order |
| `requestRecheck(id, token)`, `retryRun(id, token)` | `orders` | Return the run to start. The caller starts its workflow. |
| `resumeCheckout(id, token)` | `orders` | The trusted hosted payment URL of a pending order |
| `handleWebhook(rawBody, signatureHeader)` | `orders` | The Stripe webhook route. `startRun` is the run to start. |
| `workflowStart(run)` | `runs` | The instance id and the attempt of the next workflow instance of a run |
| `claimAuditRun`, `auditStep`, `failAuditRun`, `endAuditRun`, `rescueAuditRuns` | `runs` | The audit workflow and its Cron Trigger |
| `toJson`, `toMarkdown`, `toHtml` | `report` | The exports of a stored report |

Every owner action proves the owner: the token gives an owner hash, and the data layer statement reads or writes only the order with that hash. An access link is a grant for one order only.

### Services that the caller supplies

| Service | Real layer | Test layer |
| --- | --- | --- |
| `SiteAudits` (`@isagentready/db`) | D1 | SQLite (`packages/db/test/support`) |
| `SiteAuditSettings` (`settings`) | The environment: `SITE_AUDITS_ENABLED`, `SITE_AUDIT_STRIPE_SECRET_KEY`, `SITE_AUDIT_STRIPE_WEBHOOK_SECRET`, `SITE_AUDIT_ACCESS_KEYS`, the plans | A fixed value |
| `StripeCheckout` (`stripe`) | `stripeCheckoutLayer` on an Effect `HttpClient` | A stub. No test calls the Stripe API. |
| `DestinationCheck` (`orders`) | The DNS check of the pinned outbound transport | A stub |
| `Fetcher`, `OutboundTransport` (`@isagentready/scanner/fetcher`) | The pinned transport in the scan runner container | A fake network (`test/support/network.ts`) |
| `ReportStore` (`runs`) | R2, key `site-audits/<run id>/<generation>.json`, with the attempt in its metadata. A write replaces only the report of an earlier attempt. It keeps a report without an attempt number, which comes from an earlier version of the Worker. | `memoryReportStore` |

### Trigger and retry contract

| Function | Trigger | On a retry |
| --- | --- | --- |
| `claimAuditRun(runId, attempt, generation)` | The first step of the audit workflow. The Worker starts one instance per attempt with `workflowStart(run)`, id `<run id>-<generation>-<attempt>`: after a paid webhook event, a recheck, a retry or a rescue. | The claim is a compare-and-set on the status, the generation, the attempt number and the attempt limit. A repeated claim of the same attempt returns the running run again and counts nothing. When two instances of one attempt claim at the same time, one can stop. |
| `failUnclaimedRun({ runId, generation, attempt }, reason)` | An instance that got no slot in the audit queue | One conditional update counts the attempt and fails the run. It changes nothing when an instance already claimed the attempt, so a repeat is safe. |
| `auditStep({ runId, generation, attempt })` | Each later workflow step, until `finished` or `stop` | The step reads the stored crawl and writes at its stored position. A step that lost a race writes nothing and the next step continues. A step that runs again after a lost answer of D1 reads the new position and does the next page. A step of a late attempt, after the next attempt claimed the run, changes no row in D1 and stops. The last step stores the report when the generation has no report, or has the report of an earlier attempt. So two racing last steps store one report and one digest, and the report of a later attempt replaces a late report. The status of the run comes from the report that the store has. Before D1 commits the result, a last step that runs again thus gives the status of the first report. After the commit, it stops. |
| `failAuditRun({ runId, generation, attempt }, reason)` | A step that finds a fatal error, for example a stored crawl that it cannot read | Only a running run of that generation and that attempt changes. A database error goes to the retry of the workflow step. |
| `endAuditRun({ runId, generation, attempt }, reason)` | The workflow when it must stop a claimed run: the time limit, no runner, no slot or the step limit | When the attempt stored a readable report with a scanned page, the run finishes with it. Else the run fails with the reason. This write changes only a running run of that generation and that attempt. When R2 does not answer, the workflow stops and the rescue handles the run. After a failure, it looks in the store again. When another instance of the attempt stored its report in the meantime, `completeFailedRun` completes the failed run. That write needs the same generation and attempt, a paid order and a run without a digest. |
| `rescueAuditRuns` | A Cron Trigger, every few minutes | A running run without a stored step for 65 minutes finishes with the report that its attempt stored, when that report is readable and has a scanned page. Without such a report, it fails when its 3 attempts are spent or the order got a refund, else it starts again. When R2 does not answer, a run of a paid order with an attempt left starts again. Another run waits, and fails in the first pass after 24 hours without a step. After two minutes, a pass reads no more reports and handles its other runs as if R2 does not answer. A run whose crawl moved during the pass stays as it is. The pass also completes a run that failed in the last hour, when its attempt stored a readable report with a scanned page after the failure. It looks at 20 failed runs at most, and the next pass takes the next 20. When the write of the end did not commit, the next pass tries again if the run is still without progress. A queued run without a claim for 5 minutes starts again. |

### Bounds of the crawl

- Pages: the plan limit (100 or 500). Discovered URLs: five times the limit, each at most 2 048 bytes. Sitemaps: 8 documents. A body: 2 MB.
- Time: 60 minutes per audit. A page step gets at most the scanner budget or the rest of the hour.
- Origin: every request of a page scan stays on the audited origin. The only exception is a DNS-AID query of the audited domain to `https://dns.google/resolve`.
- robots.txt: the `IsAgentReady` group decides each page and each redirect. The first page reads robots.txt of every origin on its way before the page body of that origin.
- Rate: the steps run one after another, so an audit sends the requests of one page scan at a time.

### Deliberate differences from Elixir

- **Durable crawl.** Elixir ran an audit in one job and kept the crawl in memory. The port runs one page per workflow step and stores the step in D1 (`0008_site_audit_crawl.sql`). A restart continues at the last stored step.
- **Response cache.** Elixir cached responses for the whole audit. The port caches them for one page step, because a step cannot share memory with the next step. The robots rules come from the crawl state, so a page does not read robots.txt again.
- **Compact pages.** Elixir stored the raw scan of each page in the report. A report of 500 raw scans is about 190 MB, more than a Worker can hold. A page of the report keeps its scores, its categories and its checkpoints; only a failed or partial checkpoint keeps its repair text.
- **Webhook secrets.** The check accepts a list of endpoint secrets, so a secret can rotate.
- **Access links.** Elixir signed a link with the Phoenix secret of the whole application. The port signs it with its own key ring (`SITE_AUDIT_ACCESS_KEYS`), with key identifiers for rotation.
- **URL length.** Elixir had no bound on a discovered URL. The port excludes a URL over 2 048 bytes and counts it as excluded, because the data layer stores each URL in one row.
- **Stored robots rules.** The crawl state stores the robots rules as one base64url text, so the rules of a 500 KiB robots.txt stay under the 2 MB value limit of D1.
- **Attempts.** Oban gave a rescued job the next attempt number. The Worker starts the next attempt with `workflowStart`, so a rescued run runs again, and fails after three attempts.
- **Short owner token.** Elixir answered a checkout with an owner token under 32 bytes with `:unavailable`. The port answers `InvalidOwnerToken`.
- **Page error text.** Elixir showed `inspect(reason)` of a failed page, for example `:connection_refused`. The port shows the reason word, for example `robots_excluded`.
- **Unknown checkpoint.** Elixir raised on a checkpoint that the methodology does not know. The port leaves it out of the repair tasks.

### Open questions

1. Access links and owner sessions of Elixir stop to work at the cutover, because the new stack does not use the Phoenix secret. Owners can open their orders again only with a new link. A read-only check of the old Phoenix tokens during one year is possible, but it needs the Phoenix secret in the new stack.
2. The order page shows the English failure message of a run (`failureMessage`), as Elixir did. The page can map the reason to a message of `packages/i18n` in place of the stored text.

## Benchmarks (`packages/benchmarks`)

A benchmark is a fixed cohort of public websites and waves of exact rescans of that cohort. A wave ends in one immutable research snapshot. The package ports `Isagentready.Benchmarks`, its analyzer, its two Oban workers and the argument parsing of the Mix tasks `isagentready.benchmark.create` and `isagentready.benchmark.publish`.

### Functions

| Function | Module | Use |
| --- | --- | --- |
| `createCohort(input)` | `waves` | Selects, writes and locks a stratified cohort. Fails with `InvalidExclusion` for an exclusion that is not `legal_privacy_exclusion`. |
| `selectStrata(websites, requested, seed)` | `waves` | The pure selection: per stratum in name order, the lowest SHA-256 of domain and seed. A score never takes part. |
| `createWave(input)` | `waves` | One collecting wave and one pending observation per cohort entry. Fails with `WaveRefused`. |
| `dueWaveWork(now, limit)` | `waves` | The due rescans (observation ids) and the due finalizations (wave versions). A Cron Trigger calls it. |
| `rescanObservation(observationId)` | `waves` | Starts the exact scan of one observation through the `ScanStarter` service. |
| `finalizeWave(version)` | `waves` | Turns the terminal scan evidence into one draft snapshot. Fails with `FinalizeRefused`. |
| `publishWave(version, confirmed)` | `waves` | Publishes one ready snapshot. Fails with `PublishRefused`. |
| `analyze(input)`, `comparable(left, right)` | `analyzer` | The pure aggregate analysis and the comparison of two snapshots. |
| `parseCreateArguments(args)`, `parsePublishArguments(args)` | `cli` | The argument parsing of the two Mix tasks. Fails with `InvalidArguments`. |

The command line tool is `tools/benchmarks` (`isagentready-benchmark create|publish`), for an operator with D1 access. It reaches D1 through the Cloudflare HTTP query API with `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID` and `CLOUDFLARE_API_TOKEN` from the environment. No public endpoint creates or publishes a wave.

### Triggers and retries

The Oban jobs become functions that are safe to run again. A Cron Trigger starts the work: it calls `dueWaveWork`, sends one Queue message per due observation, and calls `finalizeWave` for each due wave.

| Elixir | Port | Trigger | Retry |
| --- | --- | --- | --- |
| `create_report/1` with the `RescanJob` and `FinalizeJob` inserts | `createWave` | The command line tool | No message: the Cron Trigger finds the due work in the data layer. |
| `RescanJob` (at `intended_rescan_at`) | `rescanObservation` | One Queue message from the Cron Trigger | The result is `done` or `retry` with seconds: 60 for a busy target, the rate limit wait (at least 1) for the benchmark quota. A done observation does nothing on a second run. |
| `FinalizeJob` (2 hours after `intended_rescan_at`) | `finalizeWave` | The Cron Trigger | `observations_incomplete` clears with time. The next trigger tries again, as the Oban snooze of 60 seconds did. The data layer writes only a collecting report, so a second finalize changes nothing. |

Elixir inserted the jobs in the transaction of the wave. A delayed message per observation cannot replace that: a lost message would stop the wave, and the rescan time can be weeks ahead. The data layer is the record of the due work, so a lost trigger only delays it.

The API Worker wires this runtime in `apps/api/src/BenchmarksOutcomesRuntime.ts` and `apps/api/src/benchmarksRuntime/`:

- The Cron Trigger `*/5 * * * *` (shared with audit rescue and monitoring sweeps) calls `sweepBenchmarks`, which reads `dueWaveWork(now, 25)`, enqueues one `Rescan` message per due observation on `BenchmarkJobs`, and runs `finalizeWave` for each due wave.
- The `BenchmarkJobs` consumer (`maxConcurrency: 1`, `maxRetries: 5`, dead-letter queue `BenchmarkJobsDeadLetters` with 14-day retention) runs `rescanObservation` with `ScanStarter` bridged to `initiateScans([url], { kind: "benchmark", reportId }, initiation)`. Planned `busy` and `rate_limited` deferrals ack cleanly and wait for the next 5-minute sweep so delayed messages do not stack across ticks. Storage errors (`QueryError`) propagate to fail the message for queue retry and dead-lettering.
- Normal finalization waits (`observations_incomplete`, `report_not_collecting`, and missing scan documents inside the 24-hour grace period) are not errors. The next sweep tries again.

### Reference comparisons

- `test/reference/analyzer.exs` writes the answers of the Elixir analyzer for 300 generated waves and 600 snapshot pairs. `analyze` and `comparable` give the same answers (measured), except the browser probe difference below.
- `test/reference/cli.exs` writes the answers of the argument parsing of the two Mix tasks for 99 create and 28 publish argument lists. The parsing gives the same answers (measured). The lists include each month length, leap years, offsets, values that start with `-`, and `--`.
- Both scripts run in the Elixir container, as their headers show. They use no production data.

### Deliberate differences from Elixir

- **Finalize of a ready report.** Elixir finalized a report in any status, so a second run replaced the snapshot of a ready report. `finalizeWave` refuses a report that is not collecting (`report_not_collecting`). The data layer has the same rule.
- **Finalize key.** `finalizeWave` takes the wave version. The `FinalizeJob` took the report id. A version is unique.
- **Dispatch.** A Cron Trigger and the data layer replace the Oban jobs that `create_report/1` inserted (see the triggers above).
- **Profile score.** D1 has no `profile_results` column. The finalize reads the score from the R2 scan document of each completed observation (see [the D1 data model](d1-data-model.md)). The analyzer uses no score of another observation, so the finalize does not read its document. Elixir read a column and gave `null` for a missing value.
- **Missing scan document.** The first read that finds no scan document records its time on the observation (`document_missing_since`). One finalize run records this for every missing document of the wave, so the wave waits 24 hours once. A read that finds the document again clears the time. For 24 hours the finalize fails with `ScanDocumentError`, and the next trigger tries again. After 24 hours the finalize marks the observation `unavailable` with the reason code `scan_document_missing`, and the wave finalizes without it. The data layer accepts that state only 24 hours after the recorded time, and the publication accepts it as attrition. A damaged document (`checksum_mismatch`, `invalid`) or a storage error never leaves an observation out: it fails the finalize each time.
- **Snapshot times.** The snapshot writes `selection_cutoff`, `intended_rescan_at` and the time window as ISO 8601 text with 3 fraction digits, as `published_at` in the data layer. D1 keeps milliseconds. Elixir wrote 6 digits.
- **Aggregate cache.** Elixir reset the checkpoint aggregate cache after a publish. The data layer writes the checkpoint rate projection in the publish batch, so no cache exists.
- **Argument errors.** The parsers return a problem code (`invalid_options`, `missing_<switch>`, `invalid_rescan_at`) in place of a `Mix.raise` message. The tool that calls them prints the message.
- **Rescan read.** `rescanObservation` reads one observation by id, as the `RescanJob` did. It gets the wave id from the row.
- **Comparison input.** `comparable` reads string keys only, because a stored snapshot is JSON. Elixir also read atom keys.
- **No browser probe.** The owner dropped the browser probe on 2026-12-03. A snapshot has no `browser_tasks` counts, `comparable` does not compare probe versions, and `finalizeWave` and `publishWave` do not wait for browser evidence (`browser_evidence_incomplete` is gone). Production has no benchmark report (measured on 2026-12-02), so no published snapshot changes.

### Data layer changes in this unit

- `Benchmarks.getCohort(id)` reads a cohort by id. The finalize and the publication need the cohort of a report.
- `Benchmarks.getObservation(id)`, `dueRescans(now, limit)` and `dueFinalizations(now)` read the work of the Cron Trigger.
- The finalize guard compares the methodology versions with `IS NOT`. With `<>`, a completed scan without a methodology version never became `methodology_mismatch`, and the finalize failed on each retry.
- The observation row schema accepts every reason code that the database allows. A read of a wave with `scan_initiation_failed`, `frozen_target_mismatch` or `methodology_mismatch` failed before.
- `packages/db/test/benchmarks.test.ts` ports the Elixir schema tests that it did not cover.
- Migration `0010` rebuilds `benchmark_observations` with `document_missing_since` and the state `unavailable` / `scan_document_missing`. `markDocumentMissing` records the first failed read once. The ETL converts the new column to NULL.

### Elixir tests

| Elixir test file | Port |
| --- | --- |
| `analyzer_test.exs` (2) | `test/analyzer.test.ts` |
| `cohort_test.exs` (3) | `test/cohort.test.ts` |
| `publication_test.exs` (8) | `test/publication.test.ts` |
| `schema_test.exs` (8) | `packages/db/test/benchmarks.test.ts`. The profile and analyzer pins are a check of `createWave` in `test/waves.test.ts`, because D1 has no check on these columns. |
| `quota_test.exs` (1) | Not ported here. The benchmark scan quota is part of the scan quota of `apps/api`. `ScanStarter` returns its `rate_limited` answer. |

### Review outcomes

An independent review read the diff and the Elixir sources. Each finding was reproduced with a failing test before the fix. The tests stay in the package.

| Finding | Outcome |
| --- | --- |
| The finalize read the scan document of a `methodology_mismatch` observation, so a missing document blocked the wave. | Fixed: only completed observations read their scan. `test/regression-finalize.test.ts`. |
| A completed scan without a methodology version blocked the finalize (`<>` with NULL). | Fixed in the data layer (`IS NOT`). Tests in both packages. |
| Each rescan message read the whole wave, so a wave read N x N rows. | Fixed: `getObservation` reads one row. `test/regression-rescan-reads.test.ts`. |
| A stratum named `constructor` read an inherited object key in two counters. | Fixed: the counters use a `Map`, and the requested count is an own key. `test/regression-prototype-keys.test.ts`. |
| The caller had to send delayed messages after `createWave`, with no recovery from a lost message. | Fixed: `dueWaveWork` and the Cron Trigger contract above. |

### Open questions

1. The tool sends a batch to the D1 HTTP query API as `{ batch: [...] }`. Cloudflare documents a batch as one transaction only for the Worker binding (`batch()`), not for this API. The publish and the wave creation rely on it. One run of `isagentready-benchmark` against a preview D1 database, with a batch whose last statement fails, settles it. That run needs a preview database and a token.
2. The cohort selection reads every eligible website in one query. This is correct for the current table size. A much larger frame needs a paged read.

## Outcomes: imports (`packages/outcomes`)

The owner of a verified site imports two kinds of outcome data: the daily Search Console exports and a canonical crawler log. The package keeps only daily aggregates and their provenance. The uploaded files never reach the data layer. The private timeline joins these aggregates to interventions and measured evidence.

### Functions

| Function | Module | Use |
| --- | --- | --- |
| `importSearchConsole({ siteId, requestId, property, envelope })` | `imports` | One envelope with `Dates.csv` and `Filters.csv` of the verified property |
| `importCrawlerLog({ siteId, requestId, log })` | `imports` | One crawler log as a byte stream with its declared size |
| `listImports`, `deleteImport` | `imports` | The newest 100 imports, and the hard delete of one batch with its aggregates |
| `createIntervention`, `deleteIntervention` | `imports` | Owner annotations on the timeline |
| `packEnvelope`, `unpackEnvelope` | `envelope` | The `IARSC1` envelope of the two Search Console exports |
| `refreshCrawlerSources` | `sources` | Fetches, checks and stores one complete set of official crawler ranges |
| `CrawlerSourceFetcher.layer` | `sources` | The fetch of the registry URLs on the outbound transport |

### Triggers and retries

| Elixir | Port | Trigger | Retry |
| --- | --- | --- | --- |
| `RefreshCrawlerSourcesJob` | `refreshCrawlerSources` | Daily Cron Trigger `17 2 * * *` | A failure stores nothing, so the last good set stays active. The next trigger tries again. |
| `RetentionJob` | `Outcomes.applyRetention` of the data layer | Daily Cron Trigger `17 2 * * *` | `runOutcomesRetention` loops up to 10 passes of 500 expired imports and 100 unused old snapshots. A remainder waits for the next daily run. |

Both daily outcomes jobs share the single `17 2 * * *` Cron Trigger in `apps/api/src/BenchmarksOutcomesRuntime.ts` with independent error boundaries so a failure in one never skips the other. Sharing `*/5 * * * *` for benchmarks and combining the daily outcomes jobs keeps the API Worker at 5 distinct Cron Triggers (the Cloudflare Workers limit per Worker): `* * * * *`, `*/5 * * * *`, `*/10 * * * *`, `17 * * * *`, and `17 2 * * *`.

Crawler source fetches use the dedicated `"crawler_sources"` outbound purpose on `OutboundRunnerHost`. The outbound policy restricts this purpose to HTTPS `GET` requests against the 5 allowlisted official registry URLs with no custom headers, 5-second connect and receive timeouts, a 10-second total timeout, and a 2 MB response body limit.

### Bounds and authorization

- The importers read the files as streams, as `parse_paths/3` and `parse_path/2` do. A file is refused on its declared size before the first line. The declared size must be a whole number, and the body must have exactly that many bytes (`invalid_file`), because the content hash takes the declared size, as Elixir took the size of the file. Each line must fit the line limit and be valid UTF-8 without a NUL byte. A row callback stops the read at the first error, so the rest of a file is never read.
- The reader copies each line once, whatever the chunk size of the body. Once the dates of a crawler log span 90 days or more, the import fails at the end, so the counters stop growing and the rows are still checked.
- The limits are the Elixir limits: 2 MB, 2 000 rows, 550 days and 16 KiB lines for a Search Console export; 25 MB, 250 000 rows, 90 days and 32 KiB lines for a crawler log.
- Each action reads the verified site first. The data layer checks the verified, unexpired site again in the statement of each write, so an ownership that ends between the read and the write cannot pass.
- The content hash follows `combined_hash/1`: SHA-256 over the 8-byte size and the bytes of each file. An incremental SHA-256 hashes the stream as it passes. A repeated request or the same content returns the first batch.

### Reference comparisons

The scripts in `packages/outcomes/test/reference/` run the Elixir code in its container on generated, synthetic input. They use no production data.

| Script | Compares | Cases | Result |
| --- | --- | --- | --- |
| `csv.exs` | `makeCsvParser` with `NimbleCSV.RFC4180.parse_string/2`, also at each split of each text | 4 015 | No difference (measured) |
| `iso8601.exs` | `parseIsoDateTime`, `parseIsoNaiveDateTime`, `parseIsoDate` with the Elixir parsers | 337 | No difference (measured) |
| `search-console.exs` | `parseSearchConsole` with `parse_paths/3`, read in chunks of many sizes | 710 | No difference (measured) |
| `crawler-log.exs` | `parseCrawlerLog` with `parse_path/2`, with source snapshots, read in chunks | 904 | No difference (measured) |

### Deliberate differences from Elixir

- **Values that D1 cannot store.** A NaN (`Decimal.Error` in Elixir), an infinite value, a value beyond the range of a double (for example `1e400`) and a count above 2^53 give `invalid_value`. Elixir accepted all but the NaN. D1 stores the decimals as REAL, so a tiny value such as `1e-400` is stored as 0.
- **Request id.** An import with a request id that is not a UUID gives `invalid_request_id`. Elixir raised in `existing_import/4`. Ids are compared in lower case, as `Ecto.UUID.cast/1` gives them.
- **Body size.** A body whose size differs from its declared size gives `invalid_file` (see the bounds above).
- **Source times.** D1 keeps milliseconds, so a provider creation time keeps 3 fraction digits. Elixir kept microseconds. A request within the same millisecond as a creation or fetch time can be bracketed differently.
- **Invalid JSON of a source.** `parseSource` refuses it with `invalid_json`. Elixir returned the `Jason.DecodeError` struct. A prefix that is not an object, or a creation time that is not text, gives `invalid_cidr` or `invalid_creation_time`; Elixir raised.
- **Intervention input.** The port returns `InvalidIntervention` with the field name in place of an Ecto changeset. A repeated request id gives `InvalidIntervention` for `request_id`, as the unique constraint did.
- **Search Console upload.** The Worker reads the envelope from memory. Elixir wrote both exports to private temporary files.

### Data layer changes in this unit

- `persistImport`, `deleteImport`, `createIntervention` and `deleteIntervention` require the verified, unexpired site in the statement of the write. `persistImport` returns `None` for any other site.
- `createIntervention` returns whether it created the row.
- `insertCrawlerSourceSet` takes the start of the refresh as `fetched_at` and `active_at`, as the Elixir job did. It used the time of the insert.
- `packages/db/test/outcomes.test.ts` ports the three Elixir schema tests.
- `lib/outbound-transport` exports its UTF-8 check (`String.valid?/1`).
- The scanner has value parsers for ISO 8601 with the Elixir error atoms.

### Elixir tests

| Elixir test file | Port |
| --- | --- |
| `importers_test.exs` (11) | `test/search-console.test.ts`, `test/crawler-log.test.ts`, `test/envelope.test.ts` |
| `crawler_sources_test.exs` (7) | `test/sources.test.ts` |
| `crawler_source_fetcher_test.exs` (4) | `test/sources.test.ts` |
| `outcomes_test.exs` (4) | `test/imports.test.ts` |
| `schema_test.exs` (3) | `packages/db/test/outcomes.test.ts` |
| `association_test.exs` (7), `timeline_test.exs` (7) | Timeline, association and probe comparison tests. |

### Review outcomes

An independent review read the diff and the Elixir sources. It ran its own Elixir comparison (69 Search Console values, 122 crawler rows, 15 envelopes): all matched, apart from the differences above. Each finding below was reproduced with a failing test, then fixed; the tests stay in the package (`test/regression-*.test.ts`).

| Finding | Outcome |
| --- | --- |
| The hash took the declared size, so one log could be stored twice | Fixed: the body must have its declared size |
| A declared size of 1.5 crashed the import | Fixed: `invalid_file` |
| A position of `1e400` gave a database error | Fixed: `invalid_value` |
| A repeated intervention request returned the first row | Fixed: `InvalidIntervention` for `request_id` |
| Upper-case ids were not found, and a request id that is not a UUID was stored | Fixed: lower case; `invalid_request_id` |
| The order of the intervention checks and of the envelope check differed from Elixir | Fixed: the Elixir order |
| The refresh stored the insert time as `fetched_at` | Fixed: the start of the refresh |
| A source body with a byte order mark or invalid UTF-8 was accepted | Fixed: `invalid_json`, as Jason refuses it |
| 16-byte chunks cost quadratic work | Fixed: each line is copied once |
| A log of 250 000 days grew the heap by about 110 MB | Fixed: the counters stop at the span limit |
| A test checked only the key names of the metrics | Fixed: it checks the values too |

The 25 MB hash takes 0.5 s to 1.4 s in Node (measured in review). The two race tests run on an in-process SQLite client; the unique indexes and the single batch make a replay safe, which the D1 stack lane does not test here.

### Crawler identity and purpose

New imports count requests separately for each crawler identity and purpose. The daily metric stores the identity in `crawler_identity` and the purpose in `product`.
Elixir combined some identities from one provider and kept the purpose of the first row.
Migration `0014` preserves each converted total and leaves its identity null. The raw requests are unavailable for a retrospective split.
A replay returns the original import and preserves its totals.

### Private timeline

Call `forSite(actor, options)` from `@isagentready/outcomes/timeline`.
Supply the D1 services for outcomes, monitoring access, monitoring and discoverability.
Supply `ScanDocumentStore` for the original scan profiles.
The management token or browser session must authorize the verified site when the read starts.

The default range ends today and covers 90 days. The maximum range covers 550 days, including both endpoints.
Pass `dateFrom`, `dateTo`, `batchIds` or `fallbackToLatestBatch` as needed.
An explicit batch belongs to the site. Select at most one batch per source.
Without explicit IDs, the timeline selects the newest completed batch per source that covers the entire range.
The fallback uses the newest overlapping batch only when no batch covers the range.

The response includes the newest 100 discoverability observations in chronological order.
Read `discoverability_observations_meta.truncated` to detect older observations.
A metric can cite a retired address-range snapshot.
The D1 reads load the checkpoints of the selected scans in batches.
R2 supplies one immutable document per completed scan. The reader fetches at most two documents concurrently.

An intervention uses the source calendar for the before and after windows.
Each metric needs 21 distinct days on each side within 28 days. The intervention day does not count.
The comparison reports daily averages for counts and lower medians for rates and positions.
It reports source or methodology mismatches. It makes no causal claim.

### Timeline differences from Elixir

- The timeline compares probe timestamps chronologically across month boundaries.
- The Pacific calendar uses IANA time-zone rules, including the rules before the 2007 daylight saving change.
- The browser probe is dropped. Each scan has an empty `browser_tasks` list, and each association has `browser_evidence` with empty lists and the status `compatible`. The published contract keeps both fields, marked as deprecated.
- A scan with no stored methodology uses the existing public label `legacy`. The association retains the stored methodology for its comparison.
- D1 stores milliseconds. A timestamp tie uses the observation ID.

## Discoverability (`packages/discoverability`)

The owner of a verified site imports observations of external AI search tools: did a tool find the site for a probe, at which position, and with which citation. The owner runs the probes with an own provider key, for example with the probe runner `priv/static/tools/discoverability-probe.mjs`. The evidence is experimental. It never changes a score and never supports a causal claim.

### Functions

| Function | Module | Use |
| --- | --- | --- |
| `importObservations(siteId, body)` | `Imports` | Checks the raw request body and stores one batch atomically |
| `deleteObservationBatch(siteId, batchId)` | `Imports` | Deletes one batch of the site and its observations |
| `parseBody(body)`, `checkParams(payload, ownedHost, nowMicros)` | `Payload` | The pure checks of an import, with the Elixir reason of each refusal |
| `canonicalJson(tree)` | `Canonical` | The canonical JSON of the content hash |
| `probeSetManifest()` | `Manifest` | The public description of the probe set (from the API unit). The endpoint adds `import_path`. |
| `PROBES`, `probeOf`, `PROBE_SET_HASH`, `canonicalSerialization()` | `ProbeSets` | The registry of version `2026-08-24` (from the API unit) |

The package exports each module as `@isagentready/discoverability/<Module>`.

The errors are `ImportRefused` (with the reason), `ImportConflict` and `DiscoverabilityNotFound`. The endpoint sends them as the problems 422, 409 and 404, as the Elixir controller did. A new batch and a replayed batch both get status 201.

### Triggers and retries

| Elixir | Port | Trigger | Retry |
| --- | --- | --- | --- |
| `import/2` | `importObservations` | `POST /api/v1/monitoring/sites/:site_id/discoverability-observations` | Safe. The same request id with the same content, or the same content, returns the first batch. |
| `delete_batch/2` | `deleteObservationBatch` | `DELETE .../discoverability-observations/:batch_id` | A second delete gives `DiscoverabilityNotFound`. |

The area has no Oban job.

### Bounds and authorization

- The body has at most 1 000 000 bytes, as the `Plug.Parsers` limit. It must be valid UTF-8 and valid JSON. An empty body is an empty object. A JSON value that is not an object goes under the key `_json`, as Plug does, so it fails with `unknown_key`. The import parses the body before the site check, as the endpoint parser ran first.
- The preflight runs before any other payload check: at most 1 024 nodes (each value and each key), 65 536 bytes of keys and texts, depth 8 and 64 entries in each collection. It walks with its own stack, in the order of Elixir, so the first refusal is the same.
- The secret screen refuses secret key names (also in camel case or with other separators), bearer tokens, API key forms, private key headers and `key=value` assignments with a secret key.
- An import has 1 to 20 observations, each with a known probe and a unique probe key. A citation URL has at most 2 048 bytes, no control character or space, no user info and no credential parameter. It must be on the site when the probe requires that; one probe also accepts a subdomain.
- An observation time may be at most 300 seconds in the future.
- The import reads the verified site with a current ownership before the checks. The data layer checks the site again in the statement of the write. An ownership that ends between the read and the write gives `DiscoverabilityNotFound`.
- The content hash is SHA-256 of the canonical JSON of the payload without `request_id`: keys in UTF-8 byte order, the string escapes of Jason and the short float form of Erlang.

### Reference comparisons

The scripts in `packages/discoverability/test/reference/` run the Elixir code in its container on generated, synthetic input. They use no production data. `payload.exs` loads the module source with the private functions made public, so it runs the real checks without a database.

| Script | Compares | Cases | Result |
| --- | --- | --- | --- |
| `canonical.exs` | `formatFloat` with `Jason.encode/1` of a float, and `canonicalJson` with `canonical_json/1`, with the SHA-256 | 4 152 floats, 605 texts | No difference (measured) |
| `payload.exs` | `checkPayload` with the import checks: the reason, or each normalized value and the content hash | 5 026 payloads (772 accepted, 27 reasons) | No difference (measured) |

The review ran 386 more edge payloads and 10 984 more floats through both sides. Apart from the findings below, all matched (measured).

### Deliberate differences from Elixir

- **Body errors.** A body that is not valid UTF-8 or JSON gives `invalid_json` (422). `Plug.Parsers` answered 400. A body over 1 000 000 bytes gives `payload_too_large` (422). Plug answered 413.
- **Form bodies.** The endpoint reads JSON only. Elixir also accepted a URL-encoded or multipart form body and checked the map that Plug made of it.
- **Observation time.** D1 keeps milliseconds, so the stored time loses its microseconds (rounded down). The future check compares microseconds with a clock of millisecond precision.
- **Provenance text.** The batch and each observation store the canonical JSON text of the provenance. PostgreSQL stored `jsonb`. The values are equal; the key order and the form of a float can differ.
- **Large objects.** An Elixir map of more than 32 keys iterates in hash order. The port sorts the keys. Only the choice between two preflight refusals of one payload can differ.

### Data layer changes in this unit

- `Discoverability.verifiedDomain` returns the website domain of a verified site with a current ownership.
- `persist` and `deleteBatch` require the verified, unexpired site in the statement of the write. `persist` returns `NotFound` for any other site.
- `persist` takes the provenance as JSON text, so each number keeps its literal.
- The scanner JSON reader keeps each number literal (`decodeJsonLiterals`), and drops the sign of `-0e0`, as Jason does.

### Elixir tests

| Elixir test file | Port |
| --- | --- |
| `import_test.exs` (8) | `test/imports.test.ts` |
| `probe_runner_payload_test.exs` (1) | `test/imports.test.ts`, with the fixture of the runner test |
| `probe_sets_test.exs` (2) | `test/probe-sets.test.ts` (from the API unit). `test/imports.test.ts` also checks the manifest against `assets/scripts/fixtures/discoverability_probe_set.json`. |
| `schema_test.exs` (2) | The tenant check is in `test/imports.test.ts`. The immutability check is in `test/regression-review.test.ts`: the triggers of `0002_triggers.sql` refuse an update, as the PostgreSQL triggers did. |

### Mutation sample

`fallow mutation packages/discoverability/src --mutants-per-line 1 --concurrency 2` (config `packages/discoverability/mutation/vite.config.ts`). The first run: 329 killed, 46 survived, 8 timeouts, 11 without coverage; score 0.88 (measured). `test/decisions.test.ts` adds a test for each surviving decision. The second run, after the review fixes: 371 killed, 19 survived, 8 timeouts; score 0.952 (measured). Four more tests cover the survivors of that run that can change a result. The remaining survivors cannot change a result: a fallback after `??` that the types make unreachable, a loop bound that cannot overshoot, the tag text of a step of an internal stack, and the `normalized` comparison of `secret_key?/1`, which the comparison without underscores already implies.

### Review outcomes

An independent review read the diff and the Elixir sources. Each finding was reproduced with a failing test, then fixed. The tests are in `test/regression-review.test.ts`.

| Finding | Outcome |
| --- | --- |
| The preflight sorted all keys of an object before the check of 64 entries | Fixed: the size check comes first. A test counts the reads of the values. |
| A citation port above 2^53 was stored rounded | Fixed: the exact digits |
| An empty body gave `invalid_json`, Elixir gives `invalid_payload` | Fixed: an empty body is an empty object. The reference script now models Plug. |
| A bad body on a site that is not verified gave 404, Elixir gives the body error | Fixed: the body is parsed first |
| The doc said that D1 has no immutability trigger | Fixed: `0002_triggers.sql` has them. The Elixir test is ported. |
| A data layer test returned early without an assertion | Fixed: it asserts the created batch first |

### Open questions

1. **Probe runner.** The web app must serve `tools/discoverability-probe.mjs` after the cutover. The pages unit owns that route.

## Leads

The page adapter calls `@isagentready/leads/Actions` on POST. A GET displays the confirmation form.
`verifyReportRequest(token)` returns the pending request for the signed lead. Start the report workflow with that request ID.
A replay can return the same pending request. Use the request ID as the workflow ID.
`verifyLegacyEmail(token)` accepts a Phoenix lead-only verification link. It verifies the address without starting a report.
`unsubscribe(token)` accepts the new format and previously issued Phoenix unsubscribe links.

Supply `LeadLinks.layer` with a dedicated `LEAD_LINK_KEYS` ring and the redacted `SECRET_KEY_BASE` binding.
Use the first ring key for new links. Retain the previous keys until their last links expire.
Verification links last one day. Unsubscribe links last 3650 days.
The Phoenix verifier derives non-exportable verification keys for the original salts at startup.
It reads only the UUID and request-map encodings that the Phoenix application issued.

### Report mail

The producer copies `locale` from the durable report request.
Send `{ kind, requestId, leadId, locale, issuedAt }` with a fixed issuance time in milliseconds.
Use `verification` for pending requests, `ready` for the first report, and `access` for a resend.
Import both delivery functions and `LeadMailContent` from `@isagentready/leads/Jobs`.
Deduplicate verification requests by request and locale for five minutes. Deduplicate initial report mail by request.
Deduplicate access requests by request for one minute. Use the same message for each retry.

1. Call `prepareLeadMail(message)` in a private workflow step. Store its result before delivery.
2. Call `deliverLeadMail(prepared)` with that result. The function checks the request and consent again.
3. On a transient provider failure, retry the same delivery step within one day of preparation.

After that period, the step returns `MailWindowExpired`. A queue delay before preparation does not consume the delivery window.

The saved message contains the recipient and signed links. Keep it private and exclude it from logs.
Import `Mailer` from `@isagentready/mail/Mailer`. The provider must honor the idempotency key for one day and transmit both unsubscribe headers.
`LeadMailContent` supplies the public HTTPS origin and report content for the stored report.
Use the canonical public score and grade. Create the signed download path for that report and locale.
Each report delivery reserves the request with its fixed issuance time. A retry can reuse that reservation after a provider failure.

### Deliberate differences from Elixir

- The Worker uses the request locale in verification and results links.
- A queue message cannot select the recipient address or supply a report URL.
- The provider receives identical bytes and the same key after a retry, including after signing key rotation.
- The conversion excludes Oban jobs. Elixir handles its old lead-only jobs before cutover. New jobs always name the durable request.
