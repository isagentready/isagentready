# Monitoring

Status: shipped. This document describes the code as it is.

## Purpose

Monitoring lets a domain owner watch the agent readiness of one site over
time. The owner proves control of the domain. The app then scans the site on a
schedule, compares each scan with a baseline policy and sends alerts when the
site regresses. A verified owner can also import private outcome data and
external discoverability evidence for the same site.

## Main modules

[Monitoring domain](../architecture/monitoring-domain.md) describes the modules of the domain. [Monitoring pages](../architecture/monitoring-pages.md) describes the dashboard.

| Path | Role |
|---|---|
| `packages/monitoring/src/Sites.ts`, `PolicyInput.ts`, `Channels.ts` | Claims, schedules, policies and channels. |
| `packages/monitoring/src/Ownership.ts`, `DnsOwnership.ts` | The proof challenges, the file proof and the DNS TXT proof. |
| `packages/monitoring/src/Access.ts` | Browser access: access requests, sessions and workspace accounts. |
| `packages/monitoring/src/Evaluator.ts` | The comparison of the current scan with the policy baseline. |
| `packages/monitoring/src/Alerts.ts`, `Webhook.ts` | The alerts, the webhook payloads and the signatures. |
| `packages/discoverability` | Owner imports of external discoverability observations. |
| `apps/api/src/http/groups/MonitoringApi.ts` | The API routes. |

## Data model

- `monitored_sites`: one claim per website. Status is `pending`, `verified`,
  `paused` or `ownership_lost`. Schedule is `daily` or `weekly`.
- `monitoring_policies`: immutable, versioned policies with a baseline scan,
  required checks and exceptions.
- `monitoring_runs`, `monitoring_events`, `monitoring_alerts`: history of
  scheduled evaluations and the alerts they caused.
- `monitoring_channels`: email or webhook targets. A channel is `pending`,
  `verified` or `disabled`.
- `monitoring_accounts`: verified passwordless workspace accounts.
- `monitoring_memberships`: links one account to a site. The only role is
  `owner`. A site has at most one membership.
- `monitoring_pending_setups`: a time-bound setup before a site exists.
- `monitoring_access_requests`: single-use email links. Purposes are `setup`,
  `access`, `recovery`, `reauth`, `change_email` and `workspace`.
- `monitoring_browser_sessions`: revocable browser sessions.

All tables use UUID keys and `utc_datetime_usec` timestamps. Emails are also
stored as keyed digests for private matching.

## Access model

The browser flow and the API use different credentials. `Capabilities` keeps
the two contracts apart.

### Browser: one-time email sessions

1. The owner enters a site and an email address. The app creates a pending
   setup and sends a single-use access link.
2. The link holds an `iar_access_` token. It is valid for 30 minutes. The app
   stores only its keyed digest.
3. When the owner confirms the link, the app creates a browser session. The
   session token has the prefix `iar_session_`. The Phoenix session cookie holds
   it as `monitoring_session_token`.
4. A session expires after 7 idle days or 30 days in total. Logout revokes it.
5. Sensitive actions, such as site deletion, need an authentication in the last
   15 minutes. The owner then gets a `reauth` link.

Channel confirmation and management recovery emails use the email queue and retry
provider failures. Jobs store channel and ownership snapshots, generate signed
links when delivery runs, and skip recipients or ownership versions that changed.
Channel creation and its confirmation job commit together. Disabled channels
cannot be re-enabled through an old confirmation link.

Ownership proof in the browser can use a file or a DNS TXT record:

- File: `https://<domain>/.well-known/isagentready-verification.txt` must
  contain the exact challenge.
- DNS: one TXT record on the exact host must contain the exact challenge.

On Cloudflare, the DNS check asks two DNS providers at the same time:
Cloudflare (`cloudflare-dns.com`) and Google (`dns.google`).

- The check uses the answer only when both providers give the same answer.
- When the two answers are different, the check stops. The owner sees
  "The two DNS resolvers gave different answers. Try again in a few minutes."
- A missing record gives a different message. The owner can then fix the record.
- A different answer or a failed provider never fails a verified site. Only a
  missing or wrong record counts as a failure.
- A provider can keep an old answer for a short time. A new record can
  therefore pass a few minutes late.

A verified site can be saved into the owner's workspace account. One account
can then see all of its sites.

### API: bearer management tokens

- `POST /api/v1/monitoring/sites` creates a claim. The response returns a
  management token with the prefix `iar_mon_`, the proof URL and the challenge.
  The app shows the token once and stores only its digest.
- The API supports only the file proof.
- Clients send the token as `Authorization: Bearer iar_mon_...`.
- Most routes accept the token only while the ownership proof is current.
  `POST /sites/:site_id/verify` also accepts it before the first proof.
- Outcome and discoverability routes need a verified site with a current proof.
- An unknown site and a wrong token give the same `404` response.

## Routes

Browser routes, under `/:locale` (`en` or `nl`):

- `live /monitoring` and `live /monitoring/:site_id`: the dashboard.
- `/monitoring/access`: confirm an access link.
- `/monitoring/email/verify` and `/monitoring/recovery`: email and recovery
  forms, also with a `/:token` suffix.
- `POST /monitoring/ownership/check`: queue an ownership check.
- `POST /monitoring/workspace`: save a site into the workspace.
- `/monitoring/:site_id/legacy-access`: move a management-token holder to email
  access.
- `POST /monitoring/logout`: revoke the browser session.

API routes, under `/api/v1/monitoring`:

| Route | Auth |
|---|---|
| `POST /sites`, `POST /sites/:site_id/recovery` | None (rate limited) |
| `POST /sites/:site_id/verify` | Management token |
| `GET/PATCH/DELETE /sites/:site_id`, `GET /sites/:site_id/status` | Token with current proof |
| `GET /sites/:site_id/policy`, `POST /sites/:site_id/policies` | Token with current proof |
| `GET /sites/:site_id/history`, `GET /sites/:site_id/runs/:run_id/diff` | Token with current proof |
| `POST /sites/:site_id/channels`, `.../rotate-secret`, `DELETE .../channels/:channel_id` | Token with current proof |
| `POST /sites/:site_id/outcome-imports/search-console` and `.../crawler-log` | Verified site |
| `DELETE /sites/:site_id/outcome-imports/:batch_id`, `GET /sites/:site_id/outcomes` | Verified site |
| `POST /sites/:site_id/interventions` | Verified site |
| `DELETE /sites/:site_id/interventions/:intervention_id` | Verified site |
| `POST /sites/:site_id/discoverability-observations` | Verified site |
| `DELETE /sites/:site_id/discoverability-observations/:batch_id` | Verified site |

The Worker serves the API contract at `/openapi.json`. `pnpm api:contract` checks it against the Phoenix baseline `apps/api/contract/openapi.json`.

## Webhook channels

[Readiness badge and CI check](readiness-badge.md#set-up-monitoring) gives the commands that create a site and a policy.

### Create a webhook

```bash
jq -n --arg request "$(uuidgen)" '{
  request_id: $request,
  kind: "webhook",
  target: "https://hooks.example.com/isagentready"
}' | curl --fail-with-body --data @- \
  --header "Content-Type: application/json" \
  --header "Authorization: Bearer $ISAGENTREADY_TOKEN" \
  "https://isagentready.com/api/v1/monitoring/sites/$ISAGENTREADY_SITE_ID/channels"
```

1. The API sends a `verification` event to the target.
2. The target answers with a 2xx status. The channel is then `verified`.
3. The API answers with the channel and `webhook_secret`. It shows the secret one time only.

The `verification` event arrives before the caller has the secret. The receiver cannot check that signature. It must answer this event with a 2xx status and do nothing else.

After a 410, the channel is `disabled`. After another answer or no answer, the channel stays `pending`. The API does not send the `verification` event again by itself. A `pending` or `disabled` channel gets no alerts. `POST .../channels/{channel_id}/rotate-secret` gives a new secret and sends a new `verification` event.

### Events

The body is JSON. `event` holds the kind and `event_id` holds the ID of the event.

| `event` | Cause |
|---|---|
| `verification` | A new channel or a new secret. |
| `regression` | The first run fails the policy, a run fails after a run that did not fail, or the severity of a failure increases. |
| `recovery` | A run passes the policy after a run that failed. |
| `methodology_changed` | The methodology of the current scan is not the methodology of the baseline. The next run gives no event when it has the same cause. After a run with another result, the event can come again. |
| `ownership_lost` | The ownership proof failed in three checks. The schedule stops. |

The events of a run also hold the result of the run, with the fields of `GET /sites/{site_id}/status`: `run_id`, `conclusion`, `severity`, `baseline`, `current`, `changes` and `violations`.

### Signature

| Header | Content |
|---|---|
| `x-isagentready-event-id` | The value of `event_id`. |
| `x-isagentready-timestamp` | The time of the request in Unix seconds. |
| `x-isagentready-signature` | `v1=` and the HMAC-SHA-256 in lowercase hex. |

The signed text is the timestamp, a dot and the raw body. The key is `webhook_secret`, decoded from base64url to bytes. The text of the secret is not the key.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

export const isValid = (rawBody, headers, webhookSecret) => {
  const key = Buffer.from(webhookSecret, "base64url");
  const signed = `${headers["x-isagentready-timestamp"]}.${rawBody}`;
  const expected = Buffer.from(`v1=${createHmac("sha256", key).update(signed).digest("hex")}`);
  const received = Buffer.from(headers["x-isagentready-signature"] ?? "");
  return received.length === expected.length && timingSafeEqual(received, expected);
};
```

Use the raw bytes of the body. A body that the receiver parsed and wrote again can have other bytes.

### Answers of the receiver

This table applies to alerts. A `verification` event is sent one time.

| Status | Result |
|---|---|
| 2xx | Delivered. |
| 410 | The channel is disabled. |
| 408, 425, 429 or 5xx | The delivery runs again later. `retry-after` in seconds sets the delay, up to 3600. |
| A redirect or no answer | The delivery runs again later. |
| Another 4xx | The delivery failed. It does not run again. |

A delivery stops after 8 attempts.

A delivery can arrive more than one time. Use `event_id` to find a duplicate.

## Outcome and discoverability imports

- Search Console import: the owner uploads the daily dates export and the
  filters export. The property must equal the monitored domain.
- Crawler-log import: the owner uploads one canonical CSV. The importer maps
  requests to known crawlers with the official crawler source set. A daily
  job refreshes that set.
- Both importers parse temporary files and store only daily aggregates. Raw
  rows are not kept.
- Interventions are owner-written notes on the outcome timeline.
- Import batches expire after 730 days. The owner can delete a batch at any
  time.
- Discoverability import: the owner posts up to 20 observations for fixed
  probe sets. The app rejects values that look like secrets.

## Outcome data upload in the dashboard

The owner can also run the outcome imports from the private dashboard at
`/:locale/monitoring/:site_id`, without a bearer token.

### Purpose

A verified site owner can add outcome data to compare it with readiness changes.
Two sources are supported:

- A Search Console export: the `Dates.csv` and `Filters.csv` files from one export.
- A canonical crawler log: one CSV file with the columns `occurred_at`, `client_ip`,
  `method`, `host`, `path`, `status`, `user_agent` and `referer`.

Before this feature, data arrived only through the bearer-token API
(`/api/v1/monitoring/sites/:id/outcome-imports/*`). The dashboard now gives the owner
the same imports without a token.

### User flow

1. The owner opens the dashboard and opens "Advanced settings".
2. The "Upload outcome data" section shows two forms and the list of imports.
3. For Search Console, the owner selects `Dates.csv` and `Filters.csv` and clicks "Import".
4. For a crawler log, the owner selects one CSV file and clicks "Import".
5. A status message confirms the import. The new batch appears in "Your imports".
6. The dashboard refreshes the outcome timeline after each import or delete.
7. To delete a batch, the owner clicks "Delete import" and confirms the browser dialog.
   The batch and all of its daily totals are physically deleted.

### Access rules

- Only a viewer with the `:manage` capability for the site sees the section.
- The site must be verified and the ownership must not be expired
  (`Outcomes.authorize_verified_site/1`).
- Uploads are configured with `allow_upload/3` only for an owner. A visitor
  without access has no upload config, so the browser cannot send file chunks.
- Every import and delete event checks the browser session, the route capability
  and the ownership again. A failed check locks the dashboard. A visitor without
  access gets no response and no change.

### Limits

- Accepted file type: `.csv` (`CsvLimits.upload_extensions/0`).
- One file per upload field.
- Search Console files: up to 2 MB each (`CsvLimits.search_console_max_bytes/0`).
- Crawler log: up to 25 MB (`CsvLimits.crawler_log_max_bytes/0`).
- The importers use the same limits, so the browser and the API agree.
- Rate limit: 10 imports per site per hour and 30 imports per IP address per hour
  (`RateLimit.check_outcome_import/2`). A client with an unknown address uses only
  the site bucket. Deletes are not rate limited.

### Technical decisions

- The LiveView consumes the uploaded temporary files and passes their paths to
  `Outcomes.import_search_console/2` and `Outcomes.import_crawler_log/3`. The
  context stores only daily totals. The uploaded files are not kept.
- The Search Console property is the domain of the monitored site. The form does
  not ask for it, because the importer accepts only the owned domain.
- Each import gets a new request id. The context finds a second upload of the
  same file content by its content hash. It returns the existing batch, so the
  dashboard shows the normal "imported" message and no new batch appears.
  "This file is already imported." shows only when two imports of the same
  content race and the second insert fails (`import_conflict`).
- The import runs inside the LiveView event. A large crawler log blocks the
  dashboard process until the parse ends, so other events and live updates wait.
  The bearer-token API is also synchronous. The size and row limits in `CsvLimits`
  and the rate limit bound this wait.
- When the owner loses access with a file selected, the dashboard cancels the
  upload entries. It keeps the upload config while a cancelled entry still has an
  open channel, because `disallow_upload/2` raises for such an entry. The panel is
  hidden and every outcome event is blocked.
- The dashboard task that `start_async/3` runs also loads the import list, so
  the first render does not wait for it. An import or a delete reloads the
  timeline and the list in the LiveView process.
- The panel is `IsagentreadyWeb.OutcomeComponents.panel/1`. The file inputs use the
  design-system component `DesignSystem.Forms.file_upload/1`, which links the label,
  the helper text and the first error to the input.
- The "Advanced settings" details element keeps its open state across LiveView
  patches (`JS.ignore_attributes("open")`), so the section stays open after an upload.

### Error messages

Importer errors map to plain messages in English and Dutch:

| Reason | Message |
| --- | --- |
| Missing file | Choose both Search Console files (or a crawler log file) before you import. |
| `file_too_large` | The file is too large. Upload a shorter date range. |
| `date_span_too_large`, `too_many_rows` | The file covers too many days or rows. |
| `invalid_header` | The columns do not match the expected export. |
| `property_mismatch`, `host_mismatch` | The file contains data for a different website. |
| `missing_search_type`, `query_filter_not_allowed` | The export must use a search type filter and no query filter. |
| `import_conflict` (two imports of the same content at the same time) | This file is already imported. |
| `crawler_sources_unavailable` | Crawler identity data is not available yet. |
| Rate limit | Too many imports. Try again later. |
| Parse and row errors | The file could not be read. Upload the original CSV export without changes. |
| Other | The import failed. Check the file and try again. |

The browser also shows upload errors before the import starts: a file that is too
large, a file that is not CSV, or more than one file.

### Edge cases

- When the ownership expires while the page is open, the next event locks the dashboard.
- An owner in the re-verification state does not see the section.
- A delete of a batch that does not exist shows "The import failed" and changes nothing.
- When no crawler source snapshot is active, crawler log imports fail with a clear
  message. Search Console imports still work.

## Background jobs

- `ScheduleJob` runs every minute and queues due sites.
- `EvaluateJob` compares a new scan with the policy and writes the run.
- `OwnershipVerificationJob` checks the proof again.
- `EmailDeliveryJob` and `WebhookDeliveryJob` deliver alerts to channels.
- `EventsDeliveryJob` delivers durable MCP events.
- `AccessRetentionJob` (hourly) deletes expired setups and access requests.
- `Outcomes.Jobs.RefreshCrawlerSourcesJob` and `Outcomes.Jobs.RetentionJob`
  run daily.

## Edge cases

- Outbound proof checks and webhooks use `Isagentready.OutboundTransport`. It
  pins the resolved address and blocks private networks.
- After 3 counted proof failures in a row, the site moves to `ownership_lost`
  and its schedule stops. A second or third failure counts only when the last
  counted failure is 5 minutes old or more.
- When the proof is expired or lost, token routes that need a current proof
  return `404` until the owner proves ownership again.
- Concurrent requests on one site take row locks. Tests in
  `test/isagentready/monitoring/` cover these races.
