# Site audit pages, workflow and webhook

Status: in production. First version: 2026-12-02. "Phoenix", "Elixir" and "Oban" name the former application and its parts. Its files (for example `lib/isagentready/...` and `*.exs`) are not in this repository.

This document describes the part of the site audits above the domain package (`packages/site-audits`, see [product domains](product-domains.md#site-audits-packagessite-audits)): the pages, the endpoints, the audit workflow, the audit runner and the Stripe webhook. The Elixir sources stay the specification of the behaviour: `SiteAuditLive`, `SiteAuditController`, `SiteAuditWebhookController`, `SiteAuditBodyReader`, `SiteAuditSession` and the `audits` queue.

Labels: "measured" is a number from a run that this document names. "Inferred" follows from the code or from measured numbers. "Guess" has no measurement.

## Parts

| Part | Where | Replaces |
| --- | --- | --- |
| Pages and server routes under `/:locale/audits` | `apps/web/src/routes/$locale/audits`, `apps/web/src/pages/site-audit.tsx` | `SiteAuditLive`, `SiteAuditController` |
| Private headers, owner cookie, brand redirect | `apps/web/src/shell/site-audit-session.ts`, called by `shell/pipeline.ts` | `SiteAuditSession`, the `:webmcpaudit` clauses |
| Cookies and the client of the audit endpoints | `apps/web/src/server/site-audits.ts`, `server/site-audit-routes.ts` | the session keys `site_audit_owner` and `site_audit_access` |
| Internal endpoints `/internal/web/site-audits/*` | `apps/api/src/siteAudits/routes.ts`, `view.ts` | the calls of the LiveView and the controller into `SiteAudits` |
| Stripe webhook | `apps/api/src/siteAudits/webhook.ts`, answered in `apps/api/src/ApiRuntime.ts` before the request frame | `SiteAuditWebhookController`, `SiteAuditBodyReader` |
| Audit workflow | `apps/api/src/siteAudits/workflow.ts`, `AuditWorkflowLive.ts` | `Jobs.AuditJob` on the `audits` queue |
| Audit queue | the object `audits` of `ScanAdmissionQueue` | the Oban `audits` queue with one worker |
| Runner host | `apps/api/src/AuditRunnerHost.ts`, `apps/api/src/siteAudits/host.ts` | the job timeout of `AuditJob` |
| Audit runner container | `apps/scan-runner/src/AuditRunner.ts`, `auditRuntime.ts`, `audit/runner.ts` | the audit engine in the BEAM |
| Remote engine and answer checks | `apps/api/src/siteAudits/engine.ts`, `packages/site-audits/src/AuditEngine.ts` | none: the engine ran in the same process |
| Stale-audit Cron Trigger | `apps/api/src/siteAudits/cron.ts` | `Lifeline` for the `audits` queue |
| Report store | `packages/site-audits/src/ReportStorage.ts` (R2, `site-audits/<run id>/<generation>.json`, gzip) | the `report` column |
| Destination check | `apps/api/src/siteAudits/destination.ts` | `OutboundTransport.validate_url/1` at checkout |

## States of the pages

Every state that Phoenix shows has the same text, from the same Gettext messages in `packages/i18n`.

| Page | State | What the visitor sees |
| --- | --- | --- |
| `/:locale/audits` | checkout on | Plans, the form (`audit[url]`, `audit[plan]`), the note on the browser session |
| `/:locale/audits` | checkout off | The disabled form and "Checkout is currently unavailable" as a gold alert card with a warning icon (Phoenix showed a plain card) |
| `/:locale/audits?notice=checkout_failed` | refused checkout | The error of `put_flash` ("Checkout could not start...") |
| `/:locale/audits?notice=checkout_limited` | checkout over the limit | "Checkout limit reached", and the text that no payment was started |
| `/:locale/audits?notice=access_limited` | access link over the limit | "Private link not opened", and the text to open the link again later |
| `/:locale/audits/:id` | `pending` | "Awaiting payment confirmation", the note that a return from Stripe confirms nothing, "Resume payment", "Start a new checkout" |
| `/:locale/audits/:id` | `expired` | "Checkout expired", "Start a new checkout" |
| `/:locale/audits/:id` | paid, no run yet | "Payment verified. Preparing your audit." |
| `/:locale/audits/:id` | `queued` | "Your audit is queued" |
| `/:locale/audits/:id` | `running` | "Checking your website" and "N pages checked, N unavailable, limit N." |
| `/:locale/audits/:id` | `completed` | The report: score, coverage, exports, priority fixes, optional opportunities, page results, and the recheck card in its window |
| `/:locale/audits/:id` | recheck done | The report of the recheck with the recheck comparison |
| `/:locale/audits/:id` | `failed`, attempts left | The partial evidence ("Incomplete audit evidence"), the retry form |
| `/:locale/audits/:id` | `failed`, attempts spent | The partial evidence, the retry limit text and the contact link |
| `/:locale/audits/:id` | `refunded` | "Payment refunded. Completed evidence remains available." and the stored report |
| `/:locale/audits/:id` | no access, or no order | The 404 page. A stranger, a malformed id and an unknown id get the same answer. |

The order page renders on the server. While the order is live (`pending`, paid without a run, `queued`, `running`), a small script asks the state endpoint each 5 seconds and reloads the data of the page when the state or the page count changes. The status line is a live region (`role="status"`, `aria-live="polite"`) and gets the focus when the audit leaves a live state. Without JavaScript, a reload of the page shows the same state.

Why polling and not the WebSocket hub of the scan page: the state of an audit changes at most once per page step (seconds), an audit takes up to an hour, and the order is private. A progress hub per run would need a token check on each socket and a publish on each step. A poll of 5 seconds reads one D1 row pair and no report. Inferred cost: 720 small reads per open tab per hour.

The private headers apply to every response below `/:locale/audits`, and to the server function that the poll and a client-side load call (the pipeline reads a mark of the function and removes it): `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`, and the pages have `<meta name="robots" content="noindex, nofollow">`.

## Access

| Token | Where | Proves |
| --- | --- | --- |
| Owner token | cookie `__Host-iar_audit_owner`: 32 random bytes, `HttpOnly`, `Secure`, `SameSite=Lax`, a session cookie | the orders that this browser bought (`owner_hash` is its SHA-256) |
| Access grant (`sa1`) | cookie `__Host-iar_audit_access`: at most 4 pairs of an order id and its grant | one order, for one year (`SITE_AUDIT_ACCESS_KEYS`) |
| Access link (`sal1`) | the query of `/:locale/audits/access` | nothing by itself: one exchange for an access grant, within 24 hours |

The private access link is safe by design. The link token is valid for 24 hours and for one exchange: the table `site_audit_access_links` (migration 0012) keeps the SHA-256 of each exchanged token. The first request exchanges the token for an access grant in the cookie and answers with a redirect to the order URL without the token. A link token is not a grant, so a copied URL opens no order after its exchange. No log line of our code holds a link, a grant or an owner token (a test reads the log lines of the API for an exchange and an order read).

The web app sends the access grant of an order, else the owner token, in the header `x-site-audit-token` to the API Worker. The domain function proves the owner in the same D1 statement that reads the order. Each order endpoint answers `404 {"error":"not_found"}` without access, with the same body for a missing order, so an answer never shows that an order exists. A token never reaches the HTML, a URL of a page or a log line.

A redirect goes only to `https://checkout.stripe.com/`; the web app checks the URL again after the API Worker. A form body is read up to 8 192 bytes. A form post must come from the site: a post with another `Origin`, or with `Sec-Fetch-Site` other than `same-origin` or `none`, gets `403`.

The web app answers a limit of the API Worker (`429`) with a `303` redirect to `/:locale/audits` and a notice. After a form post, Back then does not ask to send the form again. After an access link, the URL of the page does not hold the token. The API Worker refuses a limited link before the exchange, so the link stays unspent.

A recheck, a retry or a resume without access to the order (`404`) gets a `303` redirect to the order page, and that page answers `404`. Each notice belongs to one page. An unknown notice, or a notice of the other page, shows nothing.

## Endpoints

The API Worker serves these routes. They are not in `openapi.json`; the web app calls them through its service binding.

| Method | Path | Answer | Limit per client address and hour |
| --- | --- | --- | --- |
| GET | `/internal/web/site-audits/offer` | `{available, plans}` | |
| POST | `/internal/web/site-audits/checkout` | `{checkoutUrl}`, `422`, `503` | 20 (`audit-checkout`) |
| POST | `/internal/web/site-audits/access` | `{orderId}` or `404` | 100 (`audit-access`) |
| GET | `/internal/web/site-audits/orders/:id` | the order view with the reports | |
| GET | `/internal/web/site-audits/orders/:id/state` | the order view without the reports | |
| POST | `/internal/web/site-audits/orders/:id/recheck` | `{started}` or `409 {error}` | |
| POST | `/internal/web/site-audits/orders/:id/retry` | `{started}` or `409 {error}` | |
| POST | `/internal/web/site-audits/orders/:id/resume` | `{checkoutUrl}` or `409` | |
| POST | `/internal/web/site-audits/orders/:id/access-link` | `{token}` | |
| GET | `/internal/web/site-audits/orders/:id/export/:format` | JSON, Markdown, HTML or PDF; the PDF prints one time for each run generation (`printPdfOnce`), and a full render gate gives `503` with `Retry-After` | |
| POST | `/billing/site-audits/webhook` | `{received: true}`, `400`, `413`, `500`, `503` | |

The order view bounds each value from the audited site to 2 048 characters, each repair text to 8 000 characters, and the evidence list of a repair task to 50 URLs. The exports hold the complete report.

## The audit workflow

`AuditWorkflow` (`SiteAudit`) has the payload `{runId, generation, attempt, instanceId}` and the idempotency key `instanceId` (`<run id>-<generation>-<attempt>`, `workflowStart` of the domain package). One instance runs one attempt.

| Step | Work | Why a second run of the step is safe |
| --- | --- | --- |
| `admit/<tick>` | A slot in the audit queue, or a sleep of `AUDIT_QUEUE_POLL_MS`. The run stays `queued`. | The queue gives a slot to a run that has one again. |
| `queue-timeout` | `failUnclaimedRun`: the run fails when its longest wait ends or the queue is full | One conditional update counts the attempt and fails the run. When an instance already claimed the attempt and still runs it, nothing changes: the run, its slot and its container stay. |
| `claim` | `claimAuditRun` | A compare-and-set on the status, the generation and the attempt. A repeated claim of the same attempt counts nothing. |
| `step/<n>/<try>` | Renew the slot; check the audit deadline; `auditStep` with the remote engine | The step writes at its stored crawl position. A step that lost the race writes nothing. |
| `not-ready/<n>/<try>` | A sleep when no runner is ready | |
| `skip/<n>` | `skipAuditPage`: the page that stopped the runner two times is recorded as failed | The write has the check of a step. The skip also has the crawl position of the failed page, so a repeat after a lost answer of D1 changes nothing. |
| `fail/<reason>` | `endAuditRun`: the run finishes with the report that the attempt stored, when it is readable and has a scanned page. Else it fails. | Only a running run of the generation and the attempt changes. When R2 does not answer, the workflow stops and the rescue handles the run. |
| `end` | Free the slot, stop the container. The stop waits for the function counts of the last step, for at most 15 seconds. It also runs when a step fails after its retries, but not on the interrupt of a durable sleep. | A release of a free slot changes nothing. A late `end` leaves the slot and the container to a later attempt. |

The audit queue is the object `audits` of the admission Durable Object class of the scan pipeline. It has its own slots (one), so an audit never takes a slot of the free scans, and the audit runner has its own container instances (one), so an audit never takes an instance of the free scans.

### Limits of one run

| Limit | Value | Where |
| --- | --- | --- |
| Pages | the plan limit: 100 or 500 | the domain crawl |
| Discovered URLs | five times the plan limit, each at most 2 048 bytes | the domain crawl |
| Sitemaps | 8 documents | the domain crawl |
| Response body | 2 MB | the pinned transport |
| Crawl time | 60 minutes from the first step. An attempt that starts after a lost workflow gets 60 minutes from its claim | the domain engine (`auditTimeoutMillis`) |
| Audit deadline | 62.5 minutes from the claim (crawl time and one page deadline); the run then finishes with the report that the attempt stored, when it is readable and has a scanned page. Else it fails with `timeout` | `auditDeadlineMs` |
| Page step | 150 seconds, then the host destroys the container | `pageDeadlineMs` |
| First step | 180 seconds | `prepareDeadlineMs` |
| Steps | 520 per attempt; the run then fails | `maxSteps` |
| Runner not ready | 40 tries, 15 seconds apart; the run then fails | `maxNotReadyTries` |
| Queue wait | 24 hours; the run then fails, so the owner can retry it later | `maxQueueWaitMs` |
| Attempts | 3 per run (initial, retries, rescues) | `MAX_ATTEMPTS` |
| Runs per order | the initial run and one recheck | the domain package |
| Origin | each request of a page stays on the audited origin; one DNS-AID query goes to `dns.google` | the domain fetcher |
| Robots | the `IsAgentReady` group of robots.txt decides each page and each redirect | the domain fetcher |
| Concurrency per site | one audit at a time in the service, and one page scan at a time per audit | the audit queue, the workflow |
| Pause per site | 1 second between the starts of two page scans of one run | `AuditRunnerHost` |

The answer of a step does not wait for the function counts and the CPU profile that the runner sends to Fallow Cloud. The next step waits for that send, for at most 2 seconds.

A page that stopped the runner (a crash, the step deadline or a refused answer) runs one more time; a not-ready wait does not count as a try. The workflow counts the stops for each page. Then the page is recorded as failed and the crawl continues.

### Lost workflows

The instance id of an attempt (`<run id>-<generation>-<attempt>`) does not change while a run waits, and the workflow engine does not start a second instance with a known id. The Cron Trigger (`*/5 * * * *`) therefore starts an instance with a new id (`<instance id>-r<time>`) for a run that `rescueAuditRuns` returns, but only when no live workflow holds a slot or a fresh entry in the audit queue for the run. One run so has one live instance, unless the first instance only starts late. A run that the trigger ends frees its slot and its container at once. A queued run of an order that is not paid (a refund before the claim) is not restarted. A refund does not stop a running run. When such a run is abandoned, the trigger ends it: with the report that its attempt stored, else as failed.

The attempts of a run share one place in the audit queue and one runner host. The next attempt can start before the workflow of the failed attempt ends. So each call for a slot or a container names its attempt. The queue and the host keep the number of the latest attempt, and a release or a stop of an earlier attempt changes nothing. A later attempt keeps the position of the earlier one in the queue, but its longest wait starts again. The queue answers a late question of an earlier attempt with `Inactive`. The host refuses its late step and its late answer (`AttemptReplaced`). The workflow of that attempt then ends and does not fail the run. Each write to the database also checks the attempt, so an earlier attempt that continues late cannot fail the run, store a page or finish the run. A call without a number comes from an earlier version of the Worker during a deploy. It works as in that version, so its late stop can still end the container of the next attempt. The host keeps the number in memory: after a restart of its object, a late stop can still end the container. The next attempt then runs its step one more time. A restarted instance has the attempt number of the instance that it replaces. When both run, the end of one frees the slot and the container of the other.

Every fetch of an audited page runs in the audit runner container on the pinned outbound transport. The Worker never fetches the audited site. The answer of the container is untrusted: the Worker decodes it with the wire schemas and refuses an answer that changes the page limit, the discovered limit, the robots rules or the target, changes a robots rule, drops a known URL, adds a URL of another origin or of more than 2 048 bytes, or counts more than one page. A refused answer counts as a page that stopped the runner.

### Requests per audit

The response cache lasts the whole run. The engine of the audit runner container keeps it between the steps of a run, and the first step shares it with the page steps. So a site-level resource (robots.txt, a sitemap, llms.txt, a well-known file, the home page) is fetched once per run. A crawl page is fetched once for its own step; its scan then reads the cached answer. A new container (after a step deadline or a crash) starts with an empty cache, so the resources of the run are fetched again once. The cache keeps at most 4 096 answers and 48 MB. It counts the UTF-8 bytes of a body text and of a JSON value. An answer over that bound is fetched again when a later page needs it.

Measured on 2026-12-02 with the real checkers on a site of five pages (`packages/site-audits/test/request-count.test.ts`, one run, deterministic):

| | Requests | Distinct URLs | Most requests of one URL |
| --- | --- | --- | --- |
| Before the run cache | 187 | 49 | 7 |
| With the run cache | 56 | 49 | 3 (a crawl page: the first step, its page step) |

A test fails when a site-level URL is fetched twice in one run.

Worst case (inferred from the measurement): about 45 site-level requests once per run, then per page the page itself and the resources that only that page names, 1 to 3 in the measurement. For 500 pages that is about 545 to 1 545 requests, against about 18 000 before. A page that names many own resources (for example an OpenAPI document and an MCP card in its links) can add more; the scanner bounds the requests of one page scan with its time budget.

### Worst-case cost of one audit

Prices: [Containers pricing](https://developers.cloudflare.com/containers/pricing/), read on 2026-12-02. Instance `basic`: 1 GiB, at most 1/4 vCPU, 4 GB disk.

| Item | One attempt (inferred) | One order, worst case: 3 attempts of the initial run and 3 of the recheck (inferred) |
| --- | --- | --- |
| Container time | 62.5 minutes | 6.25 hours |
| Memory | 1.04 GiB-hours, about $0.01 above the included amount | 6.25 GiB-hours, about $0.06 |
| CPU | at most 938 vCPU-seconds, about $0.02 | at most 5 625 vCPU-seconds, about $0.11 |
| Disk | 4.2 GB-hours, under $0.01 | 25 GB-hours, under $0.01 |
| Workflow steps | at most about 5 500 of the 10 000 of an instance: 1 440 queue questions of 24 hours, each with a sleep and an interrupt wait (about 4 300), 520 steps with a retry each (about 1 040), and 80 for not-ready waits | |
| D1 row writes | about 3 600 (one run update and one page per step, at most 2 500 URLs) | about 21 600 |
| R2 | one write of the report; two reads for each view of the order page | |
| Requests to the audited site | the site-level resources once per run, then the page and the resources that only that page names (see "Requests per audit") | |

The worst case of one order costs about $0.18 above the included amounts of the Workers Paid plan (inferred). A normal audit uses a fraction: the measured scan time of a public page is a median of 7.7 seconds in the runner ([scan pipeline](scan-pipeline.md#measurements)), so 500 pages need about an hour only on slow sites (inferred).

## The Stripe webhook

The Worker answers `POST /billing/site-audits/webhook` before the request frame, so no parser, quota or middleware reads the body. The web Worker forwards the path to the API Worker with the body unchanged.

1. A `content-length` over 262 144 bytes gets `413` before the body is read. The stream read stops at the same limit.
2. `handleWebhook` checks the `Stripe-Signature` header (at most 4 096 bytes, one `t`, one or more `v1`), the HMAC-SHA256 over `<t>.<raw body>` with each configured secret through the Web Crypto API, compared in constant time, and the timestamp within 300 seconds of the clock.
3. The event id insert and the state change are one D1 batch. A repeated event id changes nothing. Two deliveries at the same time make one run.
4. A refund that arrives before the payment leaves a marker, so the late payment event makes the order `refunded`. An expiry changes only a `pending` order.
5. A paid event must match the stored order: the session id, the client reference, the metadata, the amount, the currency and the status. A mismatch gets `400`, and Stripe delivers it again.
6. A new paid run starts its workflow; the answer does not wait for the crawl. When the start fails, the stale-audit Cron Trigger starts the run after 5 minutes.

| Answer | When |
| --- | --- |
| `200 {"received":true}` | applied, a duplicate, or an event that the audits ignore |
| `400 {"error":"invalid_event"}` | a signature, timestamp or shape that is not valid, or a payment that does not match |
| `413 {"error":"invalid_event"}` | a body over the limit |
| `500 {"error":"unavailable"}` | a D1 failure: Stripe delivers again |
| `503 {"error":"unavailable"}` | no webhook secret |

Secret rotation: `SITE_AUDIT_STRIPE_WEBHOOK_SECRET` takes a comma-separated list. During a rotation, put the new endpoint secret first and keep the old one until Stripe signs with the new one only.

Checkout: `stripeCheckoutLayer` of the domain package calls `POST https://api.stripe.com/v1/checkout/sessions` with `fetch` (`FetchHttpClient`), the idempotency key `site-audit-<order id>`, the price from the plan configuration, and decodes the answer with `Schema`. The project uses no Stripe SDK.

## Configuration

Names only. Alchemy binds each value that the Worker reads in its init phase; a secret becomes a secret binding.

| Name | Kind |
| --- | --- |
| `SITE_AUDITS_ENABLED` | variable |
| `SITE_AUDIT_STRIPE_SECRET_KEY` | secret |
| `SITE_AUDIT_STRIPE_WEBHOOK_SECRET` | secret (comma-separated for a rotation) |
| `SITE_AUDIT_ACCESS_KEYS` | secret (`id:base64url` entries) |
| `SITE_AUDIT_AUTOMATIC_TAX` | variable |
| `SITE_AUDIT_BASE_URL` | variable |
| `SITE_AUDIT_PLANS` | variable (JSON) |
| `AUDIT_CAPACITY` | variable: the slots of the audit queue, default 1, at most the audit runner instances (1) |
| `INTERNAL_API_SECRET` | secret, bound to both Workers: the web Worker sends it on each `/internal/*` call |

Stack resources that this change adds: the container `AuditRunner` (one instance), the Durable Object class `AuditRunnerHost`, the workflow `SiteAudit`, the Cron Trigger `*/5 * * * *`, and the object `audits` of the existing admission class. The reports use the existing R2 bucket of the scan documents under the prefix `site-audits/`.

### Internal endpoints of the API Worker

The web Worker reaches the API Worker through the service binding, and only `/api/*`, `/a2a/*`, `/mcp` and the agent files need a public route. The internal endpoints are also safe on a public route: the Worker answers `/internal/*` (the site audits and the free tools) only with the header `x-internal-secret` that holds `INTERNAL_API_SECRET`, compared in constant time on the decoded path. Any other request gets the 404 of an unknown path. Without a configured secret, no internal request passes. The guard sits in the dispatch of `apps/api/src/ApiRuntime.ts` in front of the frame (`http/frame/internal.ts`).

The Website Worker keeps no invocation log and no trace, so a link token of `/:locale/audits/access` does not stay in a platform log ([observability](../operations/observability.md)). The token is single-use and lives 24 hours, so this is a second line of defense.

The test lanes also read `SITE_AUDIT_STRIPE_API_BASE` (a fake Stripe API) and let the fixture hosts pass the destination check. Both need `ALCHEMY_TEST_STAGE`; a deploy without it refuses `SITE_AUDIT_STRIPE_API_BASE`. The lane also shortens `AUDIT_STEP_DEADLINE_MS`, `AUDIT_QUEUE_POLL_MS`, `AUDIT_NOT_READY_DELAY_MS` and `AUDIT_MIN_INTERVAL_MS`.

## Deliberate differences from Elixir

| Area | Elixir | Here | Reason |
| --- | --- | --- | --- |
| Session | One signed and encrypted Phoenix session holds the owner token and the access grants | Two `__Host-` cookies, `HttpOnly`, `Secure`, `SameSite=Lax` | No session store. The values are bearer tokens in both designs. |
| CSRF | A CSRF token in each form | The `Origin` and `Sec-Fetch-Site` check, and `SameSite=Lax` cookies | The pages render without a session. |
| Flash messages | `put_flash` in the session | A `notice` code in the query of the redirect; the page shows the same message | No session store. |
| Progress | LiveView pushes each change | Server rendering, then a poll of the state each 5 seconds while live | See "States of the pages". |
| Focus | No focus change | The status line gets the focus when the audit ends | Accessibility of the state change |
| Evidence list | Every affected URL on the page | At most 50 per repair task on the page; the exports keep all | A hostile report cannot make a page of many megabytes. |
| Exports | Raw site values in the Markdown export | In Markdown, a site value is an inline code span and the text of a finding is escaped (also `:` and `.`, against autolinks); in HTML, a value that a spreadsheet reads as a formula gets a leading `'` | Markdown and formula injection |
| Export headers | `Content-Disposition` only | Also a `Content-Security-Policy` without scripts and requests | An HTML export opened in place runs nothing |
| Download group | `aria-label` on a `div` | `role="group"` with the label | A label needs a role |
| Webhook body | `Plug.Parsers` limit of the endpoint | 262 144 bytes, refused before the read | Bound before the signature check |
| Runner | The audit ran in the BEAM next to every other job | Its own container class and instances | The egress measurement; isolation of hostile pages |
| Hostile page | A page that hangs the BEAM process ends at the job timeout, and the whole audit fails | The host destroys the container at the step deadline; the page is retried one time, then recorded as failed, and the crawl continues | One page cannot end a paid audit |
| Queue | One Oban worker without a wait limit | One slot, a wait of at most 24 hours, then a failed run that the owner can retry | The step limit of a workflow instance |
| PDF export | ChromicPDF printed the HTML export at each request, with the Chrome margin of 0.4 in | Browser Rendering prints it one time for each run generation and keeps it in R2, with a page rule for the same margin; a full render gate gives `503` with the Phoenix text and `Retry-After` | The render gate of the reports limits the cost |
| Access link URL | Always `https://isagentready.com` | The same | The same |
| Access link | One signed link, valid for one year, reusable | A link valid for 24 hours and one exchange; the browser keeps a grant of one year | A URL can reach a log; the token in it must be worth little. This changes the documented one-year link of `docs/features/site-audits.md`: the coordinator ruled it. |
| Requests per audit | The response cache lasted the whole audit job | The cache lasts the whole run, in the runner container | Same rule; a container replacement starts an empty cache |

## Proof of equal pages

`apps/web/scripts/compare-phoenix.ts` compares a route with Phoenix when both run with the same data. Each audit page needs a private order, and the order lives in PostgreSQL for Phoenix and in D1 for the Worker, so the comparison needs the same order in both stores. See the open questions.

## Independent review

One independent review read the diff and the Elixir sources. Each finding was reproduced and fixed with a test that fails on the earlier code, except where the table says otherwise.

| Severity | Finding | Outcome |
| --- | --- | --- |
| High | A queued run whose workflow ended before the claim never started again (same instance id) | Fixed: restart with a new id when no live workflow holds a place |
| Medium | A not-ready wait used up the second try of a step | Fixed: separate counter of runner stops |
| Medium | The `end` step did not run when a step failed after its retries | Fixed: `end` also on a failure; the trigger frees the slot and the container of a run that it fails |
| Low | The order server function had no private headers | Fixed: the pipeline gives a marked answer the private headers |
| Low | Bare URLs and the text of a finding stayed active in the Markdown export | Fixed: code spans and wider escaping |
| Low | A queued run of a refunded order was started every 5 minutes | Fixed: `rescueRuns` returns a queued run only for a paid order |
| Low | The web redirected to a URL from the API without a check | Fixed: only `checkout.stripe.com` |
| Low | A form body without a length was read in full | Fixed: the read stops at the limit. The test also passes on the earlier code, which refused the body after the full read. |
| Gap | The bound check compared only the number of robots rules | Fixed: each rule is compared |

Not changed, with the reason:

- The internal endpoints were reachable on the URL of the API Worker. Fixed after the review: they need the shared secret of the web Worker (see "Internal endpoints of the API Worker").
- The order endpoints have no hourly limit per address. A read costs one D1 batch and needs a valid token to return data. A limit would also limit the poll of a visitor with more than one tab.

## Open questions

1. The access link now lives 24 hours (ruling of the coordinator). An agency that hands the link to a client must send it within that day. A longer life with the same single exchange is a product choice.
2. The old access links and owner sessions of Phoenix do not work after the cutover (see [product domains](product-domains.md)).
3. One audit slot (as the Elixir `audits` queue) makes a second buyer wait for up to an hour. The page shows the place in the queue. `AUDIT_CAPACITY` can raise the slots up to the audit runner instances.
