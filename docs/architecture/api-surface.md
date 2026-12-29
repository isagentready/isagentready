# API surface of the Worker

Status: in production. First version: 2026-12-03. "Phoenix", "Elixir" and "Oban" name the former application and its parts. Its files (for example `lib/isagentready/...` and `*.exs`) are not in this repository.

This document lists each machine-facing endpoint of the API Worker (`apps/api`): its group, the package function that it calls, its authentication, its limit and its state. The Phoenix router (`lib/isagentready_web/router.ex`) and its controllers are the specification. [The scan pipeline](scan-pipeline.md) describes the scan endpoints in depth. [Page scans](page-scans.md) describes the page scan endpoints. They exist only with the flag `PAGE_SCANS_ENABLED`, which is off.

## Layout

| Part | Where |
| --- | --- |
| The API definition: one group per area | `apps/api/src/http/Api.ts`, `http/groups/*Api.ts` |
| The schemas of the contract | `apps/api/src/http/contract/schemas/*.ts` |
| The OpenAPI document (3.0.3) | `apps/api/src/http/contract/document.ts`, `openApi.ts` |
| The handlers of each group | `apps/api/src/http/handlers/*.ts`, joined in `apiHandlers.ts` |
| The request frame | `apps/api/src/http/frame/*.ts` |
| The contract check | `apps/api/contract/` (`pnpm api:contract`) |

A new group is one file in `http/groups/`, one `.add` line in `Api.ts`, and one handler layer in `handlers/apiHandlers.ts`.

## The contract

The Worker produces the public contract (`/openapi.json`) from its `HttpApi` definition. `apps/api/contract/openapi.json` is the baseline: the document that the Phoenix application published, with one correction. Each nullable `enum` of the baseline lists `null` (#372). The Worker document must not break the baseline. `pnpm api:contract` compares the two documents with a pinned `oasdiff` (1.41.0, SHA-256 checked):

1. `oasdiff breaking` from the contract to the produced document reports nothing, also no warning.
2. `oasdiff diff` lists each difference in both directions. Each difference must be in `apps/api/contract/accepted-differences.json` with its reason, and each listed difference must still occur.

A Worker with page scans (`PAGE_SCANS_ENABLED`) adds paths and schemas to the document. `apps/api/contract/page-scans.json` holds them in full. The document of that Worker must be equal to the produced document plus this file. A change of a page scan endpoint thus needs a change of this file. The check writes the produced additions to `node_modules/.cache/oasdiff/page-scans.json`.

`accepted-differences.json` is the complete list of the accepted differences. The main groups are:

- the new cancel endpoint and its `cancel_token`, and the new endpoint and schema of report contract 4.0;
- new error responses, for example the `503` response of the scan start and the `429` and `503` responses of a channel creation;
- new optional fields, for example `crawler_identity` of a daily outcome metric;
- a secret in a response without the `writeOnly` flag, because the response returns it;
- the fields of the dropped browser probe, marked as deprecated;
- the new value `stable_core` of the policy profile;
- changed descriptions, for example of the benchmark and of the methodology version;
- the shared parameter and response objects of the contract, which the produced document writes inline. `oasdiff` resolves the references, so it compares the operations in full.

A parameter that each operation of a path shares moves to the path item, as the contract writes `site_id`.

Rules of the definition:

- The outputs are Effect schemas. A handler encodes its response with the schema of the endpoint where the endpoint is ported.
- The inputs are documented with Effect schemas (`operation()` in `contract/operation.ts`), but a handler reads them leniently, as the Phoenix controller does: a wrong query value means the default, a missing parameter gets the problem document of the controller. A strict decoder would answer with the error body of Effect instead.
- Effect writes OpenAPI 3.1. `toOpenApi30` converts the document: a `null` branch becomes `nullable`, and the `enum` of the other branch gets `null`. `examples` becomes `example`, and the markers of `contract/jsonSchema.ts` (`open`, `rawJsonSchema`, `x-one-of`, `x-untyped`, `x-ref-type`) become the keywords that the contract states.
- A nullable schema with an `enum` lists `null` in the `enum`. OpenAPI 3.0.3 refuses a `null` value without it. A test in `apps/api/test/contract.test.ts` checks the produced document and the baseline.

## The request frame

`frame/frame.ts` wraps the HTTP app of the Worker. It ports the plugs of the Phoenix endpoint and router that act on each request.

| Plug | Port | Notes |
| --- | --- | --- |
| `Plug.RequestId` | `frame/requestId.ts` | An incoming `x-request-id` of 20 to 200 bytes stays. |
| `RequestLogger`, `RequestPrivacy` | `frame/privacy.ts` | Logs the method, the redacted path, the status and the time. Never a client address, a header value, a body or a sensitive query value. A limited request logs its bucket and path, without the client label of Elixir. |
| `RateLimiter` | `frame/rateLimit.ts` | Hourly request buckets on the quota Durable Objects of the scan pipeline (one object per bucket and address). Same limits, same headers, same 429 bodies (problem, A2A error, SVG badge, HTML). |
| `accepts(["json"])` | `frame/negotiation.ts` (`ApiNegotiation`, an `HttpApiMiddleware`) | Per endpoint, as Phoenix runs it only in the matched pipeline. `406` with `Not Acceptable`. A `+json` media type such as `application/a2a+json` counts as JSON, as the MIME library of Phoenix reads it, except the four types its table maps to another format. |
| `LinkHeaders` | `frame/frame.ts`, `discovery/agentResources.ts` | The `Link` header of the `:api`, `:api_fallback`, `:well_known` and `:agent_markdown` pipelines. Not on a `406` or a `429`, as in Phoenix. |
| `ProblemController.not_found` | `frame/problem.ts` | Each unknown path under `/api`, also a wrong method on a known path. |
| `Plug.Parsers` | `frame/body.ts` | Runs before the quota, as in the endpoint: JSON, URL-encoded and multipart bodies of each path. A body over 1 000 000 bytes gets `413`; the Worker reads the body as a stream and stops at the limit. A body that does not parse gets `400`. Outcome imports skip the parsers on `POST` (`OutcomeParserBypass`). Discoverability observation imports also skip `parseBody` on `POST` (an intentional Worker difference from Phoenix): bearer authorization runs before body buffering, raw JSON number literals stay intact, non-JSON bodies get `422 invalid_payload`, and authenticated `400` or `413` answers carry `api` quota and `Link` headers. Handlers read `conn.params` through `readParams`. |
| `MonitoringAuth` | `frame/monitoringAuth.ts`, `authorizeManagementToken` | The `verified` pipeline of the outcome routes stays in the frame. The monitoring routes use `authorizeManagementToken` of `packages/monitoring` (`any`, `current`). The SHA-256 digest of the token is compared in constant time, also for an unknown site. Each failure is the same `404` problem. |
| `Plug.Conn` default | `frame/frame.ts` | `cache-control: max-age=0, private, must-revalidate` when the handler sets none. |
| `render_errors` | `frame/frame.ts` | A defect gets `500` (`Internal Server Error` as HTML, or `{"errors":{"detail":...}}` for a JSON client) with the headers of the frame. The log names only the kind of the defect. |
| `SiteResolver` | `discovery/sites.ts` | The `Link` header names the site of the request host (`isagentready.com` or `webmcpaudit.com`). |

The quota and the pipeline rules read the path that the router matches (escapes decoded, repeated slashes collapsed), so `//api/...` cannot skip the quota. A `429` of a handler (the scan burst limit) gets no hourly quota headers.

CORS: the Phoenix API sends no CORS headers. Only the well-known documents send `access-control-allow-origin: *` (stage 2).

The client address is `cf-connecting-ip` (Phoenix read `fly-client-ip`). An IPv6 address counts by its /64 prefix (`apps/api/src/http/frame/clientKey.ts`).

The outcome routes read the site through `Monitoring.getSite` of `packages/db` (`frame/monitoringAuth.ts`). The monitoring routes call `authorizeManagementToken` of `packages/monitoring`.

## Endpoints

Auth: `none`, `bearer (current)`, `bearer (token)`, `bearer (verified)` (the three `MonitoringAuth` pipelines), `cancel token`.

Limit: the request bucket of the frame and each limit of the endpoint itself. `api` is 100 requests per hour per address, `mcp` 1000, `discovery` 1000, `badge` 3000.

### Scans (`groups/ScanApi.ts`)

| Endpoint | Package function | Auth | Limit | State |
| --- | --- | --- | --- | --- |
| `POST /api/v1/scan` | `initiateScans` (`apps/api/src/scans`); a scan in cooldown answers `buildV1` | none | `api`; burst 20 per minute; scan quota 100 per hour per address; one active scan per website; cooldown | done |
| `GET /api/v1/scan/{domain}` | `Scanning.latestScanByDomain`, `loadStoredScan`, `buildV1` (`packages/report`) | none | `api`; one R2 read and three D1 reads (scan, row, benchmark rates) | done |
| `POST /api/v1/scans/{id}/cancel` | `cancelScan` | cancel token | `api`; burst 20 per minute | done (new) |
| `GET /api/v2/scans/{domain}/report` | `Scanning.latestSiteResult`, `loadReadableScan`, `buildV4` (`packages/report`) | none | `api` | done (new): report contract 4.0 of a scan under methodology `2027-01`; `409 report_contract_v3` for an older scan |
| `GET /api/v1/scans/{id}/progress` | `ScanProgressHub` | none (scan must exist) | `api`; burst 20 per minute | done (new, WebSocket) |

### Page scans (`groups/PageScanApi.ts`)

These endpoints exist only with the flag `PAGE_SCANS_ENABLED`. The cancel and the progress of a page scan use the endpoints of the scans.

| Endpoint | Package function | Auth | Limit | State |
| --- | --- | --- | --- | --- |
| `POST /api/v2/page-scans` | `initiatePageScan` (`apps/api/src/scans`); a page scan in cooldown answers `buildPageReport` | none | `api`; burst 20 per minute, shared with `POST /api/v1/scan`; scan quota 100 per hour per address; 20 per hour per domain, 5 per hour per domain and address, 10,000 per UTC day across all domains, one active page scan per target; cooldown | behind the flag |
| `GET /api/v2/page-scans/{id}` | `PageScanning.getScanDetail`, `buildPageReport` (`packages/report`) | none | `api` | behind the flag |
| `GET /api/v2/page-scans/latest` | `PageScanning.targetsByDomain`, `PageScanning.history`, `buildPageReport` | none | `api` | behind the flag |

### Rankings (`groups/RankingsApi.ts`)

| Endpoint | Package function | Auth | Limit | State |
| --- | --- | --- | --- | --- |
| `GET /api/v1/rankings` | `Rankings.summaries`, `loadStoredScan`, `legacyScan` (`packages/report`) | none | `api`; `per_page` at most 100, so at most 100 R2 reads, 10 at a time, and no D1 read per entry | done |
| `GET /api/v2/rankings` | `Rankings.summaries` (`packages/db`) | none | `api`; `per_page` at most 100, page at most 10 000 | done |

### Methodology and benchmarks

| Endpoint | Package function | Auth | Limit | State |
| --- | --- | --- | --- | --- |
| `GET /api/v2/checkpoints` | `makeCheckpointCatalog().list`, `Benchmarks.latestPublishedReport` | none | `api`; filters from closed lists | done |
| `GET /api/v2/checkpoints/{id}` | `makeCheckpointCatalog().lookup` | none | `api` | done |
| `GET /api/v2/methodology` | `makeCheckpointCatalog().methodology` | none | `api` | done |
| `GET /api/v2/methodology/changelog` | `changelog` (`packages/scanner`) | none | `api` | done |
| `GET /api/v2/methodology/{version}` | `makeCheckpointCatalog().methodology` | none | `api` | done |
| `GET /api/v2/methodology/{version}/scoring` | `makeCheckpointCatalog().scoring` | none | `api` | done |
| `GET /api/v2/benchmarks/state-of-agent-ready-web/{version}` | `Benchmarks.getReportByVersion` | none | `api` | done |

### Discoverability and outcomes

| Endpoint | Package function | Auth | Limit | State |
| --- | --- | --- | --- | --- |
| `GET /api/v1/discoverability/probe-set` | `probeSetManifest` (`packages/discoverability`, a port of `Discoverability.ProbeSets` and `probe_set_manifest/0`) | none | `api` | done |
| `POST /api/v1/monitoring/sites/{site_id}/discoverability-observations` | `importObservations` (`packages/discoverability`) | bearer (verified) | `api`; body 1 000 000 bytes | done |
| `DELETE /api/v1/monitoring/sites/{site_id}/discoverability-observations/{batch_id}` | `deleteObservationBatch` (`packages/discoverability`) | bearer (verified) | `api` | done |
| `POST /api/v1/monitoring/sites/{site_id}/outcome-imports/search-console` | `importSearchConsole` (`packages/outcomes`) | bearer (verified) | `api`; raw IARSC1 envelope capped at `envelopeMaxBytes` | done |
| `POST /api/v1/monitoring/sites/{site_id}/outcome-imports/crawler-log` | `importCrawlerLog` (`packages/outcomes`) | bearer (verified) | `api`; raw CSV body capped at 25 MiB | done |
| `DELETE /api/v1/monitoring/sites/{site_id}/outcome-imports/{batch_id}` | `deleteImport` (`packages/outcomes`) | bearer (verified) | `api` | done |
| `GET /api/v1/monitoring/sites/{site_id}/outcomes` | `forSite` (`packages/outcomes`) | bearer (verified) | `api` | done |
| `POST /api/v1/monitoring/sites/{site_id}/interventions` | `createIntervention` (`packages/outcomes`) | bearer (verified) | `api` | done |
| `DELETE /api/v1/monitoring/sites/{site_id}/interventions/{intervention_id}` | `deleteIntervention` (`packages/outcomes`) | bearer (verified) | `api` | done |

### Monitoring (`groups/MonitoringApi.ts`)

The handlers are in `http/handlers/monitoringHandlers.ts`. Each handler calls `packages/monitoring` and holds no rule of its own.

| Endpoint | Package function | Auth | Limit | State |
| --- | --- | --- | --- | --- |
| `POST /api/v1/monitoring/sites` | `createClaim` | none | `api` | done |
| `POST /api/v1/monitoring/sites/{site_id}/recovery` | `requestRecovery`, then a `ChannelEmail` message | none | `api`; 3 per site per hour | done |
| `POST /api/v1/monitoring/sites/{site_id}/verify` | a `Recheck` message on `MonitoringJobs` | bearer (`any`) | `api` | done |
| `GET`, `PATCH`, `DELETE /api/v1/monitoring/sites/{site_id}` | `serializeSite`, `updateSite`, `deleteSite` | bearer (`current`) | `api` | done |
| `GET /api/v1/monitoring/sites/{site_id}/status` | `Monitoring.latestRun`, `statusPayload`, `runStatusCode` | bearer (`current`) | `api` | done |
| `GET /api/v1/monitoring/sites/{site_id}/policy` | `Monitoring.currentPolicy`, `serializePolicy` | bearer (`current`) | `api` | done |
| `POST /api/v1/monitoring/sites/{site_id}/policies` | `createPolicy` | bearer (`current`) | `api` | done |
| `GET /api/v1/monitoring/sites/{site_id}/history` | `listRuns`, `serializeRun` | bearer (`current`) | `api` | done |
| `GET /api/v1/monitoring/sites/{site_id}/runs/{run_id}/diff` | `getRun` | bearer (`current`) | `api` | done |
| `POST /api/v1/monitoring/sites/{site_id}/channels` | `createChannel`, then a `ChannelEmail` message | bearer (`current`) | `api`; 10 channels per site | done |
| `POST .../channels/{channel_id}/rotate-secret` | `rotateWebhookSecret` | bearer (`current`) | `api` | done |
| `DELETE .../channels/{channel_id}` | `deleteChannel` | bearer (`current`) | `api` | done |

Rules of the handlers:

- The token check is `authorizeManagementToken` of `packages/monitoring` (`any` for `verify`, `current` for the other private routes). Each failure is the same `404` problem. `frame/monitoringAuth.ts` now serves only the outcome routes (`verified`).
- Each id passes `Ecto.UUID.cast/1` first (`castUuid`), also the ids in a body (`request_id`, `baseline_scan_id`). An id in upper case finds its row.
- `verify` sends `Recheck { siteId, attempt: 1 }`. A failed send answers `503 queue_unavailable`, as the failed Oban insert of Phoenix.
- `recovery` always answers `202`, also for an unknown site. The limit counts in the hourly request buckets of the frame. The bucket key is the SHA-256 of the cast site id; Phoenix hashes the raw path segment, so another spelling of one id got another bucket. A `429` has the `retry-after` and `ratelimit-*` headers of `RateLimiter.put_rate_limit_headers/3`. The handler sends the message of `requestRecovery` as `ChannelEmail` with `attempt: 1`.
- A new e-mail channel sends its `ChannelEmail` message with `attempt: 1`. A lost message is not lost: the outbox row of the channel stays, and the outbox sweep sends it again.
- The status of a run with the conclusion `error` stays `503` (see "Decision: the status 503").

### The monitoring services (`MonitoringServices.ts`)

`bindMonitoring` resolves the bindings one time, when the Worker starts. `MonitoringJobsQueue` and `MonitoringJobsDeadLetters` are the queue resources for the consumer of the pages unit. Outside a test stage, a nonempty `MONITORING_TEST_HTTP_BASE` or `MONITORING_ALLOW_HTTP_WEBHOOKS=1` stops startup. In a test stage, `MONITORING_TEST_HTTP_BASE` sends the HTTP calls of the mailer and of the resolvers to the fake server of the lane (`monitoring/testHttp.ts`). `monitoringLayers(bindings)` gives two layers:

- `services`: every service that `packages/monitoring` asks the caller for, except the data layer and the outbound transport. It fails with `InvalidSecrets` when a secret or `RESEND_API_KEY` is missing or bad. The monitoring pages and the queue consumer use it.
- `runtime`: `MonitoringRuntime` for one API request. It holds the services and the parsed secrets as a `Result`.

| Service | Layer |
| --- | --- |
| `MonitoringSecrets` | `ACCESS_DIGEST_KEYS`, `MONITORING_LINK_KEYS`, `OWNERSHIP_CHALLENGE_KEY`, `WEBHOOK_SECRET_KEY`, `EVENT_SECRET_KEYS`, read as redacted config and parsed with `parseMonitoringSecrets` (`monitoring/settings.ts`) |
| `MonitoringConfig` | `PUBLIC_BASE_URL` (default `https://isagentready.com`); `allowHttpWebhooks` only with `MONITORING_ALLOW_HTTP_WEBHOOKS=1` in a test stage |
| `MonitoringAccess` | D1 |
| `MonitoringJobs` | the queue `MonitoringJobs` (`monitoring/jobs.ts`) |
| `DnsResolver` | DNS over HTTPS to two providers (`monitoring/dns.ts`) |
| `Mailer` | Resend over `fetch`, 15 seconds, with the redacted `RESEND_API_KEY` (`monitoring/mailer.ts`); see "The e-mail provider" |
| `Throttle`, `AccessRateLimiter`, `ConfirmationLimiter` | window counters on the quota Durable Objects (`monitoring/counters.ts`, `monitoring/limits.ts`) |
| `WebsiteDirectory` | `scanTarget` and `Scanning.findOrCreateWebsite`; a refused URL is `InvalidInput` (`url`, `invalid_url`) |
| `SecurityReporter` | a log line with ids only |

The outbound transport is not part of the runtime. `MonitoringOutbound` gives the transport of one purpose (`channel_check`, `callback_check`, and the others of the outbound runner). The Worker binds it to `outboundTransportFor` of the outbound runner. Without it, the channel routes answer `503` and `events/subscribe` answers `-32603`.

#### The e-mail provider

- The mailer refuses CR, LF, or another control character in the recipient, sender, subject, or unsubscribe headers. It also refuses fields over their byte limit (address 320, subject 998, unsubscribe header 998, text and HTML 256 KiB). Both cases fail with `rejected` before any request.
- When `headers` is set, the mailer checks that `List-Unsubscribe` is one HTTPS URL in angle brackets and `List-Unsubscribe-Post` is `List-Unsubscribe=One-Click`. It then forwards those two headers to Resend.
- The mailer uses the caller's `Idempotency-Key` for retries. Without one, it hashes the complete JSON request body with SHA-256 and prefixes `message-`.
- A 2xx answer must hold the e-mail `id`. A 2xx answer without it fails with `unavailable` because delivery is uncertain. The idempotency key makes a retry safe.
- Status 429 fails with `rate_limited`. Status 5xx, a transport failure, and a 409 `concurrent_idempotent_requests` fail with `unavailable`. A timeout fails with `timeout`. Any other status fails with `rejected` and stops retries.
- A missing API key fails with `unavailable` and logs `RESEND_API_KEY` without its value. The parser checks `RESEND_API_KEY` with the five secrets (`re_` plus up to 252 visible characters). When it is missing or malformed, secret-gated monitoring routes answer `503` and `monitoringLayers(...).services` fails.

The DNS resolvers apply the same checks. A query name outside the DNS limits fails before any request. The Worker decodes each answer with a schema. Each failure counts as neither pass nor loss. The resolvers need no configuration.

#### Missing or bad secrets

A missing or bad secret does not stop the Worker. The log names the secret, never its value. Each monitoring route that needs a secret or the runtime answers `503 monitoring_unavailable` after the token check. The reads (`GET` site, status, policy, history, diff) need no secret and keep working. Reason: a typing error in one secret then breaks the monitoring writes only, not the public scan API or the CI status of the owners.

#### The queue

`MonitoringJobs` is one Cloudflare Queue with the dead-letter queue `MonitoringJobsDeadLetters` (retention 14 days). The message schema is `apps/api/src/monitoring/messages.ts` of the monitoring pages unit: a union of tagged structs with ids and counters only. The producer:

- sends the output of `encodeMessage`, so the consumer can always decode it;
- sends one `sendBatch` per call with the delay of each message, at most 100 messages per batch;
- refuses a delay that is not an integer from 0 to 43 200 seconds with `JobSendFailed`, before any message goes out.

`bindMonitoring` gives the consumer settings: `maxRetries` 5, then the dead-letter queue. A planned retry of the domain is a new delayed message, so a queue retry counts only a failure of the consumer code. The consumer, its batch size and its concurrency belong to the monitoring pages unit.

#### DNS over HTTPS

The Worker asks Cloudflare (`https://cloudflare-dns.com/dns-query`) and Google (`https://dns.google/resolve`) at the same time, with `application/dns-json`. Google sends TXT data as plain text without quotes; the Worker quotes it again before `parseDnsJson`.

- The Worker gives an answer only when both answers agree: the same rcode and the same set of records (owner name in lower case without the final dot, type, data bytes). The order does not matter.
- A disagreement gives `resolver_disagreement`. The proof fails with `resolvers_disagree`, and the owner sees a text that differs from the text of a missing record (`web_the_two_dns_resolvers_gave_different_f425ea9d` in the `web` catalog).
- A failed provider, a body over 64 KiB or a body that does not decode gives `resolver_failure`. No answer within 3 seconds (`DNS_TIMEOUT_MS`) gives `timeout`.
- Each of these failures counts as no pass and no loss, so a stale or false answer of one provider cannot pass or fail a proof.
- A provider can keep a negative answer for its cache time. A new record can therefore pass up to one negative-cache TTL late.

#### The rate limits of monitoring

The limits use the quota Durable Objects of the scan pipeline (`ScanQuotaCounter`), one object per bucket key. No new object class is needed: the object gets window counters of any length and an admission gate.

- Recovery: 3 per site per hour, in the hourly request buckets (`check_monitoring_recovery/1`).
- Access requests: per e-mail digest and per address, 1 per minute, 5 per hour and 10 per day (`check_monitoring_access/3`). A denied request gives back the units that it took. Elixir ignores the scope argument; so does the port.
- Channel confirmations: 5 per mailbox per hour for all sites, and 20 per site per day. The mailbox drops a `+` tag and the dots of a Gmail address (`mailboxOf`), and its bucket key is a SHA-256. A new e-mail channel takes the units before the write, so a denied request stores no channel and answers 429 with `Retry-After`. A request that stores no new channel gives its units back. When a counter fails, the request gives its units back, stores no channel and answers 503.
- `Throttle`: one admission per key per window, from the first admission (the Oban `unique` period).

#### Decision: the status 503

`GET .../status` answers `503` for a latest run with conclusion `error`, as Phoenix does. The status stays because the contract (`apps/api/contract/openapi.json`) declares `503: Latest scan failed` with the status body. A CI gate that treats `503` as a failure keeps working. The body separates a failed scan from a service outage: a failed scan holds `run_id` and `conclusion: error`, while an outage returns a problem document. The Worker adds no new field.

#### Differences in the 422 details

The `details` of a `422` are the text of Phoenix (`monitoring/details.ts`). These cases differ:

- A channel request: the package stops at the first problem. Phoenix lists every error of the changeset, for example a target error and `ownership is not verified` together. The Worker lists only the first.
- A channel or policy request with a non-UUID `request_id`: Phoenix fails with `Ecto.Query.CastError` (`400`). The Worker answers `422` with `[request_id: {"is invalid", [type: Ecto.UUID, validation: :cast]}]` for both a channel and a policy.
- A channel request without a `request_id`, or a policy request without a `baseline_scan_id`: Phoenix fails with `ArgumentError` (`500`). The Worker answers `422`.
- A body that fails the size limits of the package (`invalid_params`, for example a target over 2 048 characters or more than 200 checks): Phoenix has no such limit. The Worker answers `422`: a channel with `[params: {"is invalid", []}]`, a policy without details.
- A claim of a host that resolves to a private address: Phoenix refuses it (`422`), because `validate_scan_url/1` resolves the host. The Worker cannot resolve a host, so it accepts the claim; the ownership proof and the scan runner refuse the address later.
- An intervention request (`POST .../interventions`): Phoenix returns every changeset error at once and attaches a duplicate `request_id` to `monitored_site_id` (`has already been taken`). The Worker stops at the first invalid field and reports `is invalid` under that field name (`request_id`, `kind`, or `title`), or `can't be blank` for `occurred_at`.

### Internal lead and report-mail endpoints (`groups/ScanPageApi.ts`)

These endpoints sit under `/internal/web/*` and require `INTERNAL_API_SECRET`. They stay out of `openapi.json`.

| Endpoint | Package function | Auth | Limit | State |
| --- | --- | --- | --- | --- |
| `POST /internal/web/scans` | `initiateScans`, as `POST /api/v1/scan`; the answer adds `initiation` (`created` or `active`) for the web analytics (#409) | internal secret | the limits of `POST /api/v1/scan` | done |
| `POST /internal/web/report-requests` | `requestReport` (`scanPage/reportRequest.ts`), `LeadMailOutbox` | internal secret | `lead` (20 per hour per address) | done |
| `POST /internal/web/leads/verify` | `verifyReportRequest`, `verifyLegacyEmail` (`packages/leads`), `ReportWorkflow.start` | internal secret; signed token in request body | `email_link` (100 per hour per address); `cache-control: no-store` | done |
| `POST /internal/web/leads/unsubscribe` | `unsubscribe` (`packages/leads`) | internal secret; signed token in request body | exempt (RFC 8058 one-click); `cache-control: no-store` | done |

`LeadMailOutbox` reserves one event per delivery window and starts `LeadMailWorkflow`. `LeadMailWorkflow` prepares the e-mail in one durable step (`prepareLeadMail`) and sends it through `Mailer` in a second step (`deliverLeadMail`).

### MCP, A2A and discovery

| Endpoint | Package function | Auth | Limit | State |
| --- | --- | --- | --- | --- |
| `POST /mcp` | `mcp/server.ts`: tool definitions of `mcp/agentContract.ts`, reports of `packages/report`, owner reads and events of `packages/monitoring` | none; bearer management token for owner tools and events | `mcp`; `scan_website`, `scan_page` and `compare_websites` take the burst limit and the scan quota of `POST /api/v1/scan` (a comparison takes two burst tokens) | done |
| other methods on `/mcp` | `405` with `Allow: POST` (`http/unrouted.ts`, for every method that the router does not route) | none | `mcp` | done |
| `/a2a/v1/*` | `a2a/a2aRoutes.ts` | none | `api`; `scan_website` takes the burst limit and the scan quota | done |
| `/.well-known/agent.json`, `/.well-known/agent-card.json` | `agentCard` (`discovery/documents.ts`) | none | `discovery` | done |
| `/.well-known/mcp/server-card.json`, `/mcp/server-card` | `serverCard` | none | `discovery` (well-known path only) | done |
| `/.well-known/agents.json`, `/.well-known/api-catalog`, `/.well-known/ai-catalog.json` | `agentsDirectory`, `apiCatalog`, `aiCatalog` | none | `discovery` | done |
| `/auth.md` | `authMarkdown` | none | none (as Phoenix) | done |
| `/openapi.json` | `contractDocument` | none | none (as `Plug.Static`) | done |
| `/.well-known/mcp.json`, `/.well-known/agent-skills/index.json`, `/.well-known/skills/index.json`, `/.well-known/agent-skills/{name}/SKILL.md`, `/AGENTS.md` | `mcpDocument`, `skillsIndex`, `skillMarkdown`, `agentsMarkdown` | none | `discovery` (well-known paths only) | done |
| `GET /badge/{domain}.svg` | `Rankings.badge` | none | `badge` (3000 per hour per address) | done |
| `GET /favicon/{domain}` | `getFavicon` (`favicon/faviconCache.ts`) | none | known websites only; a miss is kept 30 minutes; 60 outbound lookups per hour per address; per lookup at most 3 sources, 3 redirects each, 5 s and 100 000 bytes each | done |

## Scan reports

`packages/report` builds every report shape. `apps/api/src/reports/builder.ts` gives it the message catalogs of `packages/i18n` and the checkpoint catalog with the rates of the latest published benchmark.

- `GET /api/v1/scan/{domain}` is `serialize_scan_report/3`: the legacy shape of `serialize_scan/2`, merged with the canonical v3 report (`buildV1`). The v3 fields win, the categories and checkpoints merge by id, and `profiles` stays the v1 shape. A scan under `2027-01` stores a `state` for each profile. `v1Profiles` maps it to `applicable` and `completeness`, and takes the grade from the bands of `2027-01`. `checkpoints=failing` filters after the merge. `include=contract` adds the definition to each checkpoint. Another value means the default, as in Phoenix.
- `browser_tasks` is always an empty list, and `browser_journeys.evidence` too. The A2A scan artifact has no `browserTaskEvidence` key. Phoenix sent that key only for a scan with browser runs, so a client already handles its absence. The owner dropped the browser probe on 2026-12-03. The published contract requires both fields, so they stay, marked as deprecated in the produced document (`accepted-differences.json`).
- `GET /api/v1/rankings` lists `serialize_scan/2` for each scan of the page, with the ranking headline and the v1 profiles of the ranking projection. The page query gives the checksum of each document, so the Worker reads no D1 row per entry, and `serialize_scan/2` reads no benchmark rates. A scan whose document is missing or unreadable is left out of the page and logged; `total` still counts it.
- The report package reads a document with its own lenient schema. A converted document keeps the nulls of PostgreSQL (for example `details` or `completed_at`); `completed_at` falls back to `inserted_at`, as `ranking_completed_at/1`.
- Each time of a document has 6 fraction digits, as Phoenix writes a `utc_datetime_usec` column.
- At completion, the workflow stores the snapshot of each locale in the document (`snapshot_bundle/2`), and D1 gets the canonical ranking projection (`ranking_projection/1`): the headline of the canonical v3 report and the v1 profiles of the retained v2 snapshot. A scan whose canonical report has no headline does not rank its website, as in Phoenix. The snapshot and the projection read no benchmark rates, so a replayed step writes the same rows. When the report builder cannot read a new document (a failure that is the same on each try), the document keeps no snapshot, the completion takes the stored headline, and the error goes to the log. Phoenix fails the job instead; the Worker does not scan the site again for it.

## MCP and A2A

`POST /mcp` serves the legacy session protocol (`2025-03-26`, with `Mcp-Session-Id`) and the modern stateless protocol (`2026-07-28`, with the `MCP-Protocol-Version`, `MCP-Method` and `MCP-Name` headers that must agree with the body metadata), as `McpController`. The rules are in `mcp/protocol.ts`.

- The tool list, the skills and the Agent Skills index come from `mcp/agentContract.ts`, a port of `AgentContract`. The output schemas of the report and checkpoint tools are the JSON Schemas of `packages/report`.
- `scan_website` and `get_scan_results` return contract 3.2 by default. Callers can opt into report contract 4.0 (`contract_version: "4.0"`) and a report locale (`"en"` or `"nl"`) for scans under methodology `2027-01`. Older scans answer with a tool error that names contract 3.2. The tool errors for a rate limit, a refused URL and an older contract have a `code` in `_meta["io.isagentready/error"]`.
- With `PAGE_SCANS_ENABLED` on, `tools/list` also names `scan_page` and `get_page_results`, and the Agent Skills index has the skill `scan-page`. The default is off. See "MCP" in [page-scans.md](page-scans.md).
- Tool arguments pass `mcp/inputValidator.ts` (`McpInputValidator`) before a tool runs. One difference: JSON has one number type, so the Worker reads `1.0` as an integer.
- The text of a tool result is the JSON of its structured content, with the keys of each object in sorted order. Phoenix writes the keys of a map with more than 32 keys in hash order; the replay lane compares such text as JSON.
- Text of a scanned site reaches a tool result only inside the structured report of `packages/report`, which bounds it.
- `resources/list` names two MCP App scorecards (`mcp/scorecard.ts`). `scan_website` and `get_scan_results` link version 2, `ui://isagentready/score-report-v2.html` (`packages/mcp-app`, see [MCP App views](mcp-app-views.md)), with the key `_meta.ui.resourceUri` and the deprecated flat key `_meta["ui/resourceUri"]`. These two tools, `compare_websites`, and `get_comparison_results` also carry the ChatGPT status texts `openai/toolInvocation/invoking` and `openai/toolInvocation/invoked`. `get_comparison_results` reads the comparison from the latest stored scans without starting a scan or using scan quota. With `MCP_APP_ENABLED` on, `tools/list` also names `open_scanner` and `open_scanner_in_chat`, and `resources/list` names `ui://isagentready/app-v1.html`. The default is off.
- Version 2 sends `ui/initialize` and `ui/notifications/initialized`, then renders the result of `ui/notifications/tool-result`. It also renders a result that a host posts without this handshake, as version 1 did. It renders contract 3.2 and 4.0, follows the theme of the host, and takes its language from the `locale` of the tool call. It shows each value of the report as it is, sets each text with `textContent`, and loads nothing from the network. The resource metadata has `ui.prefersBorder` and `openai/widgetDescription`. It has no `ui.domain` and no `ui.csp`.
- Version 1, `ui://isagentready/score-report.html`, stays readable and unchanged for a host that cached it. It renders only contract 3.2 and older, and only without the handshake.
- The owner tools (`get_monitoring_*`) and `events/list` and `events/unsubscribe` take the management token of the `Authorization` header and the token check of `packages/monitoring`. Each id passes `Ecto.UUID.cast/1` first, so an id in upper case finds its row. `events/subscribe` runs the parameter and token checks of Phoenix (`checkSubscribe`), then `subscribe`: it verifies the callback URL through the transport of the purpose `callback_check` and stores the subscription. A failed check answers `-32015` with the reason of `callback_reason/1`. A deployment without the monitoring secrets or the transport answers a request that passes the checks with the generic event error (`-32603`).
- A completed scan whose document is missing or unreadable answers as a scan without a result (`not_found` in MCP, `404` in A2A and REST), and the case goes to the log.
- `/a2a/v1` is a port of `A2aController`: a task is a scan, and `message:send` takes the skills `scan_website`, `get_scan_results` and `explain_checkpoint`. `scan_website`, `get_scan_results`, and `GET /a2a/v1/tasks/:id` accept optional `contract_version` (`"3.2"` or `"4.0"`) and `locale` (`"en"` or `"nl"`). Contract 4.0 returns strict `ReportV4` for scans under `2027-01` and `409 REPORT_CONTRACT_V3` for older scans. Streaming, task lists, cancellation, push notifications and an extended agent card answer the errors of Phoenix.
- The official TypeScript SDK (`@modelcontextprotocol/sdk`) is the client of `apps/api/test/mcp-sdk.test.ts`. It also validates each tool result against the output schema of its tool.

## The favicon proxy

A visitor names the host of this outbound request, so the proxy has its own limits:

- Only a domain with a website row is looked up. Another domain gets `204` without a fetch. The website check comes first, as in Phoenix, so an unknown domain costs one D1 query and no R2 read.
- Each client address may start 60 outbound lookups per hour (the `favicon-lookup` counter of the quota Durable Objects). After that, a domain without a stored result gets `204` with `no-store`, and no request leaves the Worker. Phoenix had no such limit, but its ETS layer made a repeated request free.
- The request runs in the Worker, not in the scan runner container. A container start per icon would take one of the four scan instances, and one rankings page loads 25 icons. A Worker `fetch` leaves Cloudflare to the public internet and cannot reach a private address of this service.
- The destination policy (`favicon/faviconFetch.ts`): the three URL templates of Phoenix (Google S2, DuckDuckGo, the site's `/favicon.ico`), HTTPS on port 443 only, a host name and never an IP literal or `localhost` (also with a trailing dot), at most 3 redirects with the same rules, 5 seconds and 100 000 bytes per request.
- A body must be a raster image whose declared media type matches its magic bytes. SVG and HTML are never served from this origin.
- Icons and misses stay in the R2 bucket of the scan documents under `favicons/`. Phoenix kept a 24-hour ETS layer in front of its storage; the Worker reads R2 each time.

## Path segments that are not UTF-8

The router of Effect routes no path with a percent escape that is not UTF-8, such as `/api/v2/checkpoints/%FF`. Phoenix decodes such a segment to a binary and routes it. `http/unrouted.ts` gives the read routes of Phoenix the same answer:

- `GET /api/v2/checkpoints/{id}`: `404 checkpoint_not_found`. The detail quotes the id as Elixir `inspect/1` does (`http/frame/inspect.ts`), for example `<<255>>`.
- `GET /api/v2/methodology/{version}` and `/scoring`: `404 unknown_methodology_version`.
- `GET /favicon/{domain}`: `400`.

Other paths get the `404` of the API. Phoenix fails there with `500`, because PostgreSQL refuses the bytes.

## Host-dependent documents

The discovery documents and the `Link` header follow the `Host` header, as in Phoenix, and send no `Vary: Host`. The cache key of Cloudflare contains the host, so two sites never share one cache entry. A cache in front of the Worker must keep the host in its key.

## Checks

| Check | Command | What it proves |
| --- | --- | --- |
| Contract | `pnpm api:contract` | The produced document equals the contract, except the listed differences. |
| Frame | `apps/api/test/frame.test.ts`, `frame-parts.test.ts` | The plugs above, through the API in memory. The badge renderer gives the same bytes as Phoenix. |
