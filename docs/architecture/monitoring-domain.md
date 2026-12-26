# Monitoring domain

Status: in production. First version: 2026-12-02. "Phoenix", "Elixir" and "Oban" name the former application and its parts. Its files (for example `lib/isagentready/...` and `*.exs`) are not in this repository. Data layer: [d1-data-model.md](d1-data-model.md).

The package `packages/monitoring` holds the rules of monitoring between the data layer (`packages/db`) and the Worker. The Worker endpoints, the pages, the queue consumers, the Cron Triggers and the site Durable Object call its functions. They do not decide a rule themselves.

## Package rules

- The package imports `effect`, `@isagentready/db`, `@isagentready/email-address`, `@isagentready/i18n`, `@isagentready/outbound-transport` and the pure methodology functions of `@isagentready/scanner`. The fallow zone `monitoring` allows these imports. The Alchemy ban, the runtime API ban and the ban on Node built-ins also cover the zone.
- Every effect is a service that the caller supplies (table below). Time comes from `Clock`, random values from `SecureRandom`. Tests use `TestClock` and fakes.
- Every write goes through a data-layer function. The authorization of an action is a list of statements in the batch of the write (`Actors.ts`).
- Values from outside pass a `Schema` with size limits at the function boundary.
- Errors are `Schema.TaggedError` values with fixed reason codes (`Errors.ts`). No error holds a token, an address or text from a site.

## Services that the caller supplies

| Service | Module | Worker layer | Container layer |
| --- | --- | --- | --- |
| `Monitoring`, `MonitoringAccess`, `MonitoringAccessFlows`, `McpEvents`, `Scanning` | `@isagentready/db` | D1 | not used |
| `ScanDocumentStore` | `@isagentready/db` | R2 | not used |
| `OutboundTransport` | `@isagentready/outbound-transport` | the pinned transport | `NodeOutboundTransport` |
| `DnsResolver` | `DnsOwnership.ts` | DNS over HTTPS to Cloudflare and Google, decoded with `parseDnsJson`; an answer only when both agree (`api-surface.md`) | the Node system resolver |
| `MonitoringSecrets` | `Secrets.ts` | five redacted secrets, parsed with `parseMonitoringSecrets` | same |
| `MonitoringConfig` | `Services.ts` | the public origin; `allowHttpWebhooks` is false in production | same |
| `Mailer` | `Services.ts` | the e-mail provider, with a 15-second timeout | not used |
| `AccessRateLimiter` | `Services.ts` | the access rate limit Durable Object (e-mail digest, scope, address) | not used |
| `ConfirmationLimiter` | `Services.ts` | window counters on the quota Durable Objects: by mailbox and by site | not used |
| `Throttle` | `Services.ts` | a Durable Object that admits one key per window | not used |
| `ScanQuota` | `Services.ts` | the site Durable Object and the global scan quota | not used |
| `WebsiteDirectory` | `Services.ts` | the URL rules and the website row of the scan pipeline | not used |
| `SecurityReporter` | `Services.ts` | a log line with ids only | not used |

### Secrets

| Secret | Use | Rotation |
| --- | --- | --- |
| `ACCESS_DIGEST_KEYS` | keyed digests of e-mail keys (`@isagentready/db/AccessDigests`) | ring: the first key signs, every key verifies |
| `MONITORING_LINK_KEYS` | signed links: e-mail channel confirmation, management-token recovery | ring |
| `OWNERSHIP_CHALLENGE_KEY` | derived ownership challenges | one key; a new key changes every derived challenge |
| `WEBHOOK_SECRET_KEY` | derived signing secrets of webhook channels | one key; a new key changes every channel secret |
| `EVENT_SECRET_KEYS` | AES-256-GCM of the signing keys of MCP callers | ring: the ciphertext names its key |

Each entry is `id:base64url` with at least 32 bytes.

### Tokens

| Token | Form | Entropy | Stored | Expiry | Single use |
| --- | --- | --- | --- | --- | --- |
| Management token | `iar_mon_` and 43 base64url characters | 256 bits | SHA-256 | none: it lives until a recovery or a change of the access e-mail replaces it | the recovery or the change replaces it |
| Access link | `iar_access_` and 43 characters | 256 bits | SHA-256 | 30 minutes, never after the setup. A link to change the access e-mail also ends when the session that manages the site ends, and at a recovery | `consumed_at` in the consume batch |
| Browser session | `iar_session_` and 43 characters | 256 bits | SHA-256 | 7 days idle, 30 days absolute | revoked on log out, recovery, change of e-mail, workspace save |
| Channel confirmation link | `v1.<key id>.<payload>.<tag>` | HMAC-SHA-256 tag, 256 bits | not stored | 24 hours | the channel leaves `pending` |
| Recovery link | as above | 256 bits | not stored | 30 minutes | the token version moves on |
| Webhook channel secret | base64url of HMAC-SHA-256 | 256 bits | not stored (derived) | until a rotation | not applicable |
| MCP verification challenge | 32 random bytes, base64url | 256 bits | not stored | one request | one request |

A request with the present access e-mail is not a change. The settings page refuses it, the legacy migration sends a sign-in link instead, and an earlier change link to that address no longer works. A change of the access e-mail (`changeEmailClause`) does these steps in one batch:

1. It raises `ownership_token_version`, so each earlier recovery link and queued recovery e-mail ends.
2. It stores the present proof, because a site without a stored proof derives its challenge from the version.
3. It replaces the digest of the management token. Nobody gets the new token. The new address gets one through a recovery link.
4. It moves the queued confirmations of the channels to the new version (`carryChannelEmails`).

The MCP event subscriptions of the previous token get no more events, because each subscription stores the digest of its token. A site that gets its first access e-mail keeps its token.

A presented token with the wrong form gives `None` without a database read (`presentedTokenDigest`). A comparison in code uses `constantTimeEqual`. No function logs a token.

## Functions for the Worker and the pages

### API with the management token (`Sites.ts`, `Channels.ts`)

| Endpoint (Elixir) | Function |
| --- | --- |
| `POST /api/v1/monitoring/sites` | `createClaim` |
| bearer check of every site route | `authorizeManagementToken` (`any` for `verify`, `current` for the others); it returns the `SiteActor` |
| `PATCH /sites/:id` | `updateSite` |
| `DELETE /sites/:id` | `deleteSite` |
| `GET /sites/:id/status` | `Monitoring.latestRun`, then `statusPayload` and `runStatusCode` |
| `GET /sites/:id`, `/policy` | the data layer, then `serializeSite`, `serializePolicy` |
| `POST /sites/:id/policies` | `createPolicy` (`replay` selects 200 or 201) |
| `GET /sites/:id/history`, `/runs/:run/diff` | `listRuns`, `getRun`, `serializeRun` |
| `POST /sites/:id/channels` | `createChannel`; send the returned `email` message to the queue |
| `POST /sites/:id/channels/:c/rotate-secret` | `rotateWebhookSecret` |
| `DELETE /sites/:id/channels/:c` | `deleteChannel` |
| `POST /sites/:id/verify` | send `{ siteId }` to the recheck queue |
| `POST /sites/:id/recovery` | rate limit by site id, then `requestRecovery`; send the returned message |
| `POST /monitoring/email/verify` | `verifyEmailChannel` |
| `POST /monitoring/recovery` | `confirmRecovery` |

### Browser access (`Access.ts`, `OwnershipChecks.ts`)

| Page action | Function |
| --- | --- |
| setup form | `requestSetup`; then `deliverAccessEmail` in `waitUntil` |
| recovery form | `requestRecoveryLink`; then `deliverAccessEmail` |
| workspace sign-in | `requestWorkspaceAccess`; then `processWorkspaceAccess` and `deliverAccessEmail` in `waitUntil` |
| link in the e-mail (`POST /monitoring/access`) | `consumeRequest`; send `securityNotice` with `deliverSecurityNotice` |
| every page load | `authorizeSession` (cookie) or `authorizeSessionId` |
| log out | `revokeSession` |
| proof method | `selectProofMethod` (setup), `selectSiteProofMethod` (site without a current ownership) |
| check the proof | `verifyPendingSetup` |
| cancel the setup | `cancelPendingSetup` |
| owner actions on a site | `sessionActor`, then the site action of the API with that actor |
| reauthentication, change of e-mail | `requestSensitiveLink` |
| save to the workspace | `saveSiteToWorkspace` |
| legacy token holder | `authorizeManagementToken`, then `requestLegacyMigration` |
| ownership recheck button | `requestOwnedRecheck`, then send `{ siteId }` |
| dashboard | `loadDashboard`, then `projectDashboard` |
| baseline choice | `eligibleBaselines` |

### MCP events (`McpSubscriptions.ts`)

`listEvents`, `subscribe` and `unsubscribe`. Each takes the raw management token and the request parameters as they arrive.

## Background work

| Elixir job | Trigger in the new stack | Function | Retry |
| --- | --- | --- | --- |
| `ScheduleJob` (each minute) | one alarm per site Durable Object at `nextAlarmAt` | `runSiteAlarm` | an alarm retry runs the same steps; the compare-and-set on `next_run_at` stops a second run of one slot |
| ownership rechecks of `ScheduleJob` | the same alarm (`recheck: true`), then a queue message `{ siteId, ifDue: true }` | `recheckOwnership` | With `ifDue`, a recheck in the 5 minutes after another one does nothing, so repeated alarms count one failure. A redelivery by the queue ignores `ifDue`, because it follows a failure. `operational` may retry 3 times; every outcome is safe to repeat. A repeated message after a loss gives the unclaimed deliveries of the alert, with `changed` or `checked`; send them again |
| `OwnershipVerificationJob` | queue message `{ siteId }` | `recheckOwnership` | The check always runs. Quick repeated failures count one time, see "Ownership proof" |
| `EvaluateJob` | queue message `{ siteId, runId }` from the scan workflow and from `runSiteAlarm`; a Cron Trigger every 5 minutes with `waitingRunMessages` | `evaluateRun` | idempotent; `waiting` asks for a retry after `EVALUATION_RETRY_SECONDS`; `already_evaluated` gives the deliveries that no worker claimed, so a delivery message that was lost after the batch goes out again |
| `EmailDeliveryJob` | queue message `{ deliveryId }` | `deliverEmail` | `DeliveryStep`; 5 attempts. See "Stranded deliveries" |
| `WebhookDeliveryJob` | queue message `{ deliveryId }` | `deliverWebhook` | `DeliveryStep`; 8 attempts, `retry-after` up to 1 hour. See "Stranded deliveries" |
| `EventsDeliveryJob` | queue message `{ deliveryId }` with the attempt number | `deliverMcpEvent` | `DeliveryStep`; 8 attempts. See "Stranded deliveries" |
| `ChannelEmailJob` | queue message `ChannelEmailMessage`; a Cron Trigger every 5 minutes with `outboxMessages` | `deliverChannelEmail` | a failure fails the message and frees the outbox row; 3 attempts, then the outbox sends again (at most 5 attempts in total) |
| scan start (part of `ScheduleJob`) | after `runSiteAlarm`; a Cron Trigger every 5 minutes with `outboxMessages` | `startScan` | a failure frees the outbox row; the workflow instance id is the scan id |
| (none) | a Cron Trigger every 5 minutes | `lateSiteAlarms` | lists the sites whose alarm is 10 minutes late, also a site whose ownership expired before; the caller calls each Durable Object |
| `AccessRetentionJob` | a Cron Trigger, hourly | `applyAccessRetention` | deletes at most 500 rows of each table; the next run deletes the rest |

### The alarm handler (`runSiteAlarm`)

1. A site that is not due gets no run.
2. When the latest run waits for the active scan, the slot waits (`failureRetryAt`). Two runs never share one scan and policy.
3. A scan of the website that completed inside the cooldown is reused. An active scan is reused, and that batch never creates a scan. Only a new scan reserves a quota unit.
4. A quota denial defers the slot by the answer of the quota (1 second to 1 hour). The logical slot (`deferred_scheduled_for`) stays.
5. A failed batch defers the slot by `failureRetryAt`: as long as the slot is already late, at least 5 minutes and at most 1 hour. A conflict of a site that is still due (for example without a current policy) also defers the slot.
6. After `scheduled`, the caller sends `{ siteId, runId }` and starts the scan workflow when `scanCreated` is true.
7. The caller sets the next alarm to `nextAlarmAt`: the slot plus a fixed jitter of the site (under 5 minutes), the next ownership recheck, or the end of the ownership, whichever comes first. After `recheck: true`, the next recheck is at least 5 minutes later. A late slot of a site with an expired ownership gives no alarm, because it cannot run.
8. An ownership that expired 5 minutes ago ends (`endExpiredOwnership`), also for a paused site. The caller sends one message for each item of `deliveries`. See "Ownership proof".

The jitter never changes `scheduled_for`. The Durable Object belongs to the app.

## Ownership proof

- File: `GET https://<domain>/.well-known/isagentready-verification.txt` through the pinned transport, no redirect, no retry, 16 KiB, 10 seconds. The response must be 200, on the exact URL of the claimed host, `text/plain` or `application/octet-stream`, and its trimmed UTF-8 body must equal the challenge. A redirect to another host fails (`cross_host_redirect`).
- DNS: only the TXT record of class IN at `_isagentready.<host>`, with the exact owner name, counts. A CNAME and a record of its target never prove the name. After a match, a random sibling name `_isagentready-<16 hex>.<host>` must not give the challenge, so a wildcard record does not pass.
- The challenge binds the subject id and its version. The record or file of an earlier owner or version never matches. The domain never caches an answer.
- A browser setup can replace an API claim only if nobody has proved control of the site. This includes a claim that reached `ownership_lost` through failed checks with `ownership_verified_at` still null. The owner must pass the file or DNS challenge of the setup. The service keeps the site ID, replaces the management token, increments its version and uses the locale of the setup.
- An API client can claim the site during the proof request. In that case, the service retries the write once with the same proof. The batch checks the setup, session, website and claim again. Only a recovery can replace an owner who already proved control.
- A recheck counts only an exact failure (a missing file, a missing record, a wrong value). A status, a timeout, a content type or a redirect only moves the check time.
- The owner can ask for a recheck at each moment, and the check always runs. After a counted failure, a new exact failure counts only when `ownership_failed_at`, the time of the last counted failure, is 5 minutes old or more. A failure before that time writes nothing, so quick rechecks cannot end the ownership. An outcome that does not count, for example a timeout, does not move `ownership_failed_at`. A passed proof always counts at once and clears it.
- Two checks of one site can write at the same moment. When a valid proof loses its write, the check reads the site again and stores the proof, at most 3 more times. It stores the proof only when the token version, the method and the challenge are the ones that it checked, the challenge has not expired, three counted failures have not ended the ownership, and no other proof passed in the meantime. Otherwise the answer is `changed`, and the proof does not count.
- An ownership that expires without a new proof ends 5 minutes after its expiry. The alarm moves the site to `ownership_lost`, stops the schedule, and records one event and one alert. The payload of the alert has `reason: "expired"`. This also covers a failure that never counts, for example a DNS name that does not exist.
- A renewed proof wins over the end of an expired ownership. A check that started before the expiry ends inside the 5 minutes. The batch checks each field of the row, so a proof that another check stored stops it. A valid proof that comes just after the end restores the ownership. The alert of the expiry then stays, but an e-mail that was not sent yet is not sent (`ownership_renewed`).
- The alarm asks for no recheck of a paused site. Its ownership ends 30 days after its last proof, unless a check renews it: a check that the owner asks for, or a check that was already in the queue.
- Limit: an alert belongs to a run. A site that never had a run gets the event and the status, and no e-mail. That site had no checks that can stop.

## Webhooks and MCP callbacks

- Channel webhook: the body and the `x-isagentready-*` headers of Elixir, signed with the derived channel secret. Pinned transport, no redirect, 64 KiB each way, 10 seconds. A 2xx answer delivers, 410 disables the channel, another 4xx fails, and 408, 425, 429, 5xx and transport failures retry.
- MCP callback: Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature` with one `v1,` signature per key). HTTPS only, pinned transport, no redirect, 256 KiB out, 4 KiB in, 10 seconds. A subscription first proves control of the URL: the receiver must echo a fresh 256-bit challenge.
- Neither path delivers to a private address. The transport refuses it, and the channel creation checks the URL with `validateUrl` first.

## Deliberate differences from Elixir

1. **Secrets.** Each monitoring secret has one purpose and is not the cookie secret of the web framework (see the table). Elixir derives the challenges, the channel secrets, the access digests, the token digests, the signed links and the MCP key encryption from `SECRET_KEY_BASE`.
2. **Token digests.** Access-link and session tokens store SHA-256, not an HMAC. Nobody can find a 256-bit token from its digest, and a key rotation does not end every session.
3. **Signed links.** The channel confirmation and the recovery link are HMAC tags under `MONITORING_LINK_KEYS` with an expiry and a version, in place of `Phoenix.Token`.
4. **Authorization in the batch.** Every action of the management token checks the token digest and the ownership in the batch of the write. Elixir checks the token in a plug before the transaction. Each action also refuses a site that is not the site of the actor.
5. **Channel ownership.** `createChannel` of the data layer refuses a site without a current verified ownership, as `validate_channel_owner/3` does.
6. **Stored policy shape.** A policy request passes a schema with limits (200 checks, 200 exceptions, short ids, a reason of at most 1 000 characters). The stored checks and exceptions keep only their known fields.
7. **Wildcard DNS records.** A DNS proof that a wildcard record gives fails with `wildcard_record`. Elixir cannot tell.
8. **Retry cap of webhooks.** A webhook delivery becomes `failed` at its eighth attempt. Elixir leaves it `pending` after the last Oban attempt.
9. **Backoff after a failed scheduling attempt.** The delay grows with the lateness of the slot (5 minutes to 1 hour). Elixir always waits 5 minutes.
10. **The schedule.** One Durable Object alarm per site with a fixed jitter replaces the job that runs each minute.
11. **A failed access e-mail.** The link stays inactive, and retention deletes it. Elixir also revokes it; an inactive link is already unusable. All attempts together get 15 seconds, as in Elixir.
12. **No network request in a database transaction.** The callback check, the proof request and the webhook verification run before the batch. The batch checks the rows again. Elixir runs the callback check inside the transaction with row locks.
13. **MCP key encryption.** Version 2 binds the key id of the ring in the additional data, and the decryption tries each key of the ring. The value keeps the size of Elixir version 1 (53 to 93 bytes). Elixir version 1 values do not decrypt; production has no subscription.
14. **Alerts on the dashboard.** The snapshot reads the alerts through the listed runs. An ownership-loss alert on a run outside the page of runs does not show. Elixir reads it by its event key.
15. **Event key of a channel event.** `alerts_updated` uses the request id of the channel, because the channel id exists only after the insert. The key stays unique and idempotent.
16. **Owner checks of an owner session.** An owner action of a browser session also checks the session authority (the digest of the access e-mail). Elixir checks the route and the membership for a proof rotation, not the authority.
17. **JSON key order.** The top level of a webhook body is sorted, as Jason writes a small map. Nested objects keep the stored order. The signature covers the bytes that go out.
18. **A recovery and the old owner.** A recovery removes the membership of the old account for that site and revokes its open requests. Elixir keeps the membership. `d1-data-model.md` records this decision of the data layer. When a browser recovery gives the site another access e-mail, it also deletes each channel that the access e-mail does not manage. The new owner can add them again. A recovery with the same access e-mail keeps the channels. It also moves their unsent confirmation e-mails to the new token version in the same batch (`carryChannelEmails`), so that a pending channel gets its e-mail. A message of an older version stays stale. The token recovery (`requestRecovery`) sends its link only to the access e-mail when the site has one.
19. **A concurrent subscription.** Two requests for one subscription at the same moment do not wait for each other. The second request fails with `changed` and can repeat. Elixir locks the row, so the second request becomes a key rotation.
20. **The recheck button.** `requestOwnedRecheck` checks the session with a read, not in a batch, because it writes nothing. A session that ends between the read and the queue message still causes one recheck.
21. **Time precision.** D1 stores milliseconds. Times in event data and payloads have six fraction digits, of which the last three are zero.

## Corrected rules inside one methodology version

The Elixir evaluator compares two scans when their methodology versions are equal. The port also compares their rule revisions (`packages/scanner/src/rule-revisions.ts`). When the revisions differ, the evaluator treats a required check with a corrected rule as follows:

| Result of the current scan | Conclusion |
|---|---|
| Only corrected checks lost their minimum status | `neutral` with `methodology_changed`, and a `standards_update` with the corrected checks that need work. `changes` holds each check with another status |
| Another check also lost its minimum status | `failure`. `violations` holds the other checks only, and `standards_update` holds the corrected checks |
| No check lost its minimum status | `success` |

- A scan without `rule_revision` has the first rules. The comparison works in both directions: a baseline with a revision and a scan without one also have other rules, for example after a rollback.
- `from_version` and `to_version` of this `standards_update` are equal.
- A corrected check does not raise the severity. The score does not raise it either when a corrected check has another status, because the correction can be the cause.
- A corrected check that was below its minimum status in the baseline stays a violation.
- The neutral result ends when the check has its minimum status again, or when the owner selects a baseline with the new rules. Until then, a real loss of a corrected check also gives the neutral result.
- A scan without a score gives `error` with `score_unavailable`, as before, also when a corrected access gate (1.8) is the cause. It gives no alert.

## Data layer additions

All in `packages/db`, each with a test:

- `Monitoring.scheduleSite` takes `reuseScanId` (a scan from the cooldown).
- `Monitoring.activateSite`: the first schedule in one batch with its checks.
- `Monitoring.bumpSecretVersion` moves the channel back to `pending`. `settleWebhookChannel` records the answer of a verification request.
- `Monitoring.getPolicy`, `getDelivery`, `Scanning.getWebsite` and `McpEvents.getDelivery`: reads by id.
- `Monitoring.statements.authorizeManagementToken`, and the `authorization` argument of `createChannel`, `deleteChannel` and `bumpSecretVersion`.
- `Monitoring.createChannel` refuses a site without a current verified ownership and returns `created`.
- `Monitoring.awaitingRuns` returns the site id of each run.
- `MonitoringAccessFlows.cancelPendingSetup`.
- `MonitoringAccess.issueSubjectRequest` takes `authorization` statements, and its session check accepts an account session of the owner of the site.
- `MonitoringAccess.issueSetupRequest` takes `readDigests` and caps a link at the expiry of its setup.
- `Monitoring.createPolicy` accepts a replay of the same request after a concurrent first write.
- `Monitoring.scheduleSite` takes `attachActiveScan`. `Monitoring.unsentDeliveriesOfRun` lists the deliveries that no worker claimed.
- `McpEvents.persistSubscription` counts the limit per token and takes `expectedUpdatedAt`.
- The table `monitoring_outbox` (migration `0009_monitoring_outbox.sql`). `createChannel` and `scheduleSite` write its rows; `claimOutbox`, `finishOutbox` and `unsentOutbox` send them. `lateSites` lists the sites with a late alarm.
- A schema failure of a row gives the fixed message `SCHEMA_MISMATCH_MESSAGE` (`Sql.ts`), so no decoded value reaches an error message.

## Comparison with Elixir

A script of the former application ran the Elixir evaluator on 400 generated policies and scan pairs, and the e-mail mask, the opaque event keys and the webhook response classes on fixed inputs. `test/elixir-reference.test.ts` runs the same inputs through the port. The reference file holds synthetic data only.

## Sends after a committed batch

Elixir inserts an Oban job in the transaction that needs it. A Worker can send a queue message, start a workflow or call a Durable Object only after its batch. Each place where such a send follows a batch is below, with the way that a lost send recovers.

| Place | After | Recovery |
| --- | --- | --- |
| The confirmation e-mail of a new e-mail channel | `createChannel` | Outbox row `channel_email`. `deliverChannelEmail` claims the row and passes its id as the idempotency key of the e-mail. |
| The scan start of a new scan | `scheduleSite` in `runSiteAlarm` | Outbox row `scan_start`. `startScan` claims the row; the workflow uses the scan id as its instance id. |
| The alarm of a site after an activation, a resume or a schedule change | `activateSite`, `updateSite` | No row: the site row holds the slot. `lateSiteAlarms` (a Cron Trigger every 5 minutes) lists each site whose alarm is 10 minutes late, and the caller calls its Durable Object. |
| The evaluation message of a new run | `runSiteAlarm` | No row: `waitingRunMessages` (a Cron Trigger every 5 minutes) sends it again for each waiting run whose scan ended. |
| The delivery messages of an alert | `evaluateRun`, `recheckOwnership` | No row: the queue repeats the message of the evaluation or the recheck until its handler ends, and a repeated message gives the deliveries that no worker claimed. After 10 minutes, `unsentDeliveryMessages` gives them too. |
| The message of the next attempt of a delivery | `deliverEmail`, `deliverWebhook`, `deliverMcpEvent` | No row: `unsentDeliveryMessages` gives the delivery again. See "Stranded deliveries". |
| The ownership recheck message | `runSiteAlarm` (`recheck: true`) | No row: the next alarm, 5 minutes later, asks again. |
| An access link e-mail | `requestSetup`, `requestSensitiveLink` and the other link requests | No row: the link stays inactive and retention deletes it. The person asks again; Elixir also sends it once, after the commit. |
| The security notice to a former access address | `consumeRequest` | No row: Elixir sends it once after the commit, and a lost notice blocks no state. |
| The verification request of a webhook channel | `createChannel`, `rotateWebhookSecret` | No row: the request runs before the answer, and the owner can rotate the secret to send it again. |

The outbox contract (`Outbox.ts`):

1. The batch that commits the state writes the outbox row.
2. The sender claims the row. A sent row, or a row that another sender holds (2 minutes), gives `skipped`.
3. A successful send marks the row sent. A failed send frees it. A stale confirmation ends only at the token version that the sender read (`retireOutbox`). When a recovery moved the row, the sender decides again. A confirmation without a saved body goes out only when each earlier attempt came from a sender that saves the body first (`snapshot_attempts` in the payload is equal to `attempts`).
4. `outboxMessages` (a Cron Trigger every 5 minutes) gives each row again that is unsent 10 minutes after its batch, at most 5 attempts. A row with 5 attempts stays for an operator. The claim of a confirmation has the same limit, so a late retry of the queue sends nothing.

### Stranded deliveries

A worker can claim a delivery and stop before the end. The queue can also lose the message of the next attempt. The queue repeats a failed message 5 times and then moves it to the dead-letter queue. The consumer of that queue only writes a log line. `unsentDeliveryMessages` (a Cron Trigger every 5 minutes) therefore gives these pending deliveries again:

| Delivery | Given again | Attempts |
| --- | --- | --- |
| no worker claimed it | 10 minutes after the alert | from the first attempt |
| an e-mail or a webhook with a claim that did not end | 20 minutes after the claim (the lease is 2 minutes) | below 5 for an e-mail, below 8 for a webhook |
| an e-mail or a webhook whose last attempt failed | 70 minutes after that attempt (the longest `retry-after` is 1 hour) | below 5 for an e-mail, below 8 for a webhook |
| an MCP event with a claim that did not end | 20 minutes after the claim | one time with attempt 8, the last one |
| an MCP event whose last attempt failed | 70 minutes after that attempt | one time with attempt 8, the last one |

- **State of the row.** Each message of this job has the state that the job saw (`seenAttempts` or `updatedAt`). The claim needs the same state. So two messages take one attempt, and a late message does not disturb a planned attempt.
- **No second e-mail.** A stopped worker can have sent the e-mail. Each attempt uses the delivery id as the idempotency key, and the mail provider honors a key for one day. The job gives a claimed e-mail or webhook again only in the 23 hours after the alert. The claim checks this again, also for the retries of that attempt.
- **Second event.** A receiver of a webhook or an MCP event can get the same event two times. The event id is the same.
- **Attempt limits.** The job gives no attempt above the limit. A message that the queue still holds can add an attempt after the last one, as before this job. The row then ends as `failed` or `delivered`. An MCP event has the number of the message as its attempt number. When the queue repeats a message after a worker stopped, the receiver can get more than 8 requests.
- **Last attempt of an MCP event.** The row has no attempt count. The claim of attempt 8 stores `failed` before the send, and a good answer changes it to `delivered`. A worker that stops in this attempt leaves the event `failed`.
- **State of an MCP event.** `updated_at` holds the state of a pending row: equal to `inserted_at` without a claim, later during a claim, and earlier when the next attempt is planned (see `McpEvents.finishDelivery`).
- **What stays pending.** A claimed e-mail or webhook stays pending when its 23 hours end or its attempts are used up. The dead-letter queue names it in a log line only when its message used up the retries of the queue. In the other cases, only the row in D1 shows it.

The e-mail of an expired ownership is not sent after a new proof. `deliverEmail` reads the site again as the last step before the send. Known limit: a proof that is stored during the request to the mail provider comes too late, and the owner gets the e-mail.

## Conversion requirements

The conversion of the production data is complete. This section is its record. Its tool is not in this repository. It applied these rules to `monitored_sites`:

1. **Stored challenge of an API claim.** Select each row where `ownership_challenge` is `NULL` or the empty string. Elixir derives the challenge of such a site from `SECRET_KEY_BASE`, and the port derives it from `OWNERSHIP_CHALLENGE_KEY`, so the value changes at the cutover. For each selected row, write:
   - `ownership_challenge` = `isagentready-domain-verification=` followed by the base64url text without padding of HMAC-SHA256 with the key `SECRET_KEY_BASE` of the Elixir endpoint over the UTF-8 text `<id>:<ownership_token_version>`. `<id>` is the UUID of the row in lowercase text, and `<ownership_token_version>` is the decimal integer of the row. This is `Ownership.challenge/2` of Elixir.
   - `ownership_method` = `file`, because the schema pairs the two columns, and a site without a method proves by file in Elixir.
2. The tool reads `SECRET_KEY_BASE` once from the environment of the run and writes it nowhere. It stops when the variable is not set.
3. After the conversion, `siteChallenge` returns the stored value, so the file or the record that the owner published stays valid. The test of the conversion checks one row against a challenge that Elixir computed.

Open pending setups keep no challenge. Their challenge changes at the cutover, and the person selects the proof method again; a setup lives at most 24 hours.

## Decisions on the open questions

1. **Derived challenges of API claims.** The conversion stores the Elixir challenge of each such site (see "Conversion requirements").
2. **Cached DNS answers.** The present rule stays. A recursive resolver can give an answer up to its TTL after the record changed, so a loss can come at most one TTL late. This is a documented limit. The Worker asks two providers and trusts only an answer on which both agree; a disagreement (`resolvers_disagree`) counts as no pass and no loss.
3. **A security notice after a recovery to the same address.** It stays. A recovery is a security event, also when the address does not change.
4. **The status 503 of a run with the conclusion `error`.** It stays, because it is part of the public contract. The API unit kept it; `api-surface.md` gives the reason.
5. **A lost queue message after a channel creation.** The outbox above closes it.
