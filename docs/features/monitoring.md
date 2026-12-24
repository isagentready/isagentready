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

All tables are in D1. They use UUID keys and timestamps in milliseconds. Emails
are also stored as keyed digests for private matching.

## Access model

The browser flow and the API use different credentials.

### Browser: one-time email sessions

1. The owner enters a site and an email address. The app creates a pending
   setup and sends a single-use access link.
2. The link holds an `iar_access_` token. It is valid for 30 minutes. The app
   stores only its SHA-256 digest.
3. When the owner confirms the link, the app creates a browser session. The
   session token has the prefix `iar_session_`. The cookie
   `__Host-iar_monitoring_session` holds it.
4. A session expires after 7 idle days or 30 days in total. Logout revokes it.
5. Sensitive actions need an authentication in the last 15 minutes: a site
   deletion, a change of the access email and a save into the workspace. After
   that time, the owner first gets a `reauth` link. The session stays open.

Channel confirmation and management recovery emails use the monitoring queue and
retry provider failures. A message holds the versions of the channel and of the
ownership. The consumer makes the signed link when it sends the email. It skips a
recipient or an ownership version that changed. One batch writes a channel and its
confirmation email to the outbox. An old confirmation link cannot enable a disabled
channel again.

Ownership proof in the browser can use a file or a DNS TXT record:

- File: `https://<domain>/.well-known/isagentready-verification.txt` must
  contain the exact challenge.
- DNS: a TXT record at `_isagentready.<domain>` must contain the exact challenge.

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
- A recovery replaces the token. A change of an existing access email also
  replaces it. The owner then asks for a recovery link to get a new token, and
  makes the MCP event subscriptions again. A paused site gets no recovery link,
  so the owner resumes the site first.

## Routes

Browser routes, under `/:locale` (`en` or `nl`):

- `/monitoring`: the setup form, the sites of a workspace, or a redirect to the
  site of the session.
- `/monitoring/:site_id`: the dashboard.
- `POST /monitoring/:site_id/outcome-imports/search-console` and
  `.../crawler-log`: import outcome data.
- `/monitoring/access`: confirm an access link.
- `/monitoring/email/verify` and `/monitoring/recovery`: email and recovery
  forms, also with a `/:token` suffix.
- `POST /monitoring/ownership/check`: check the proof of a pending setup and answer
  with the result. The queue does the later ownership checks.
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

The Worker serves the API contract at `/openapi.json`. `pnpm api:contract` checks it against `apps/api/contract/openapi.json`.

## Email channels

A new email channel sends a confirmation email. One mailbox gets at most 5 of
these emails an hour, for all sites. One site sends at most 20 a day. Above a
limit, `POST /sites/:site_id/channels` answers `429` with `Retry-After` and
stores no channel. A replay of a known `request_id` does not count. When the
limit cannot be checked, the route answers `503` and stores no channel.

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
| `methodology_changed` | The methodology of the current scan is not the methodology of the baseline. Or only checks with a corrected rule lost their minimum status. The next run gives no event when it has the same cause. After a run with another result, the event can come again. |
| `ownership_lost` | The ownership proof failed in three counted checks in a row, or the proof expired without a new one (see [Edge cases](#edge-cases-1)). After an expiry, the body has `"reason": "expired"`. The schedule stops. |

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
- Both importers read the upload in memory or as a stream. They store only
  daily aggregates, not the raw rows.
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

The API routes `/api/v1/monitoring/sites/:site_id/outcome-imports/*` run the same
importers with a management token.

### User flow

1. The owner opens the dashboard and opens the "Settings" tab.
2. The "Upload outcome data" section shows the list of imports and two forms.
3. For Search Console, the owner selects `Dates.csv` and `Filters.csv` and clicks "Import".
4. For a crawler log, the owner selects one CSV file and clicks "Import".
5. The page loads again. A status message confirms the import, and the batch appears
   in "Your imports".
6. To delete a batch, the owner clicks "Delete import" and confirms the dialog. Without
   JavaScript, the button deletes the batch without a dialog. The delete removes the
   batch and all of its daily totals.

The dashboard lists the imports. `GET /sites/:site_id/outcomes` gives the timeline
with the daily totals.

### Access rules

- Only a session that manages the site sees the section.
- The status of the site must be `verified`, and the ownership must be current. A
  paused site has no section.
- Every import and delete checks the session and the ownership again. A failed check
  shows the locked page and changes nothing.
- The web Worker asks the API Worker for this check before it parses the upload.

### Limits

- Accepted file type: `.csv`.
- One file for each upload field.
- Search Console files: up to 2 MB each. `Dates.csv` has at most 2,000 rows and 550 days.
- Crawler log: up to 25 MB, 250,000 rows and 90 days.
- Rate limit of the dashboard: 10 imports per site per hour and 30 imports per IP
  address per hour. Deletes do not count.

### Technical decisions

- Each form sends `multipart/form-data` and works without JavaScript. With
  JavaScript, the page refuses a wrong file before the upload.
- `apps/web/src/server/monitoring-outcomes.ts` checks the files and sends one raw body
  to the API Worker. `apps/api/src/monitoringWeb/outcomeImports.ts` runs the import.
- The API Worker reads a crawler log as a stream. It does not keep the uploaded files.
- The Search Console property is the domain of the monitored site. The form does not
  ask for it, because the importer accepts only the owned domain.
- Each import gets a new request ID. The database finds a second upload of the same
  content by its hash. It returns the existing batch, so the page shows the normal
  message and no new batch appears.
- The panel is `apps/web/src/pages/monitoring/outcome-imports.tsx`.

### Error messages

Importer errors map to plain messages in English and Dutch:

| Reason | Message |
| --- | --- |
| Missing file | Choose both Search Console files before you import. Or: Choose a crawler log file before you import. |
| One file is too large | The file is too large. |
| `file_too_large` (the complete upload) | The file is too large. Upload a shorter date range. |
| Not a CSV file | Choose a CSV file. |
| More than one file in a field | Choose one file only. |
| `date_span_too_large`, `too_many_rows` | The file covers too many days or rows. Upload a shorter date range. |
| `invalid_header` | The columns do not match the expected export. Upload the file without changes. |
| `property_mismatch`, `host_mismatch` | The file contains data for a different website. |
| `missing_search_type`, `query_filter_not_allowed` | The Search Console export must use a search type filter and no query filter. |
| `crawler_sources_unavailable` | Crawler identity data is not available yet. Try again later. |
| Rate limit | Too many imports. Try again later. |
| Parse and row errors | The file could not be read. Upload the original CSV export without changes. |
| Other | The import failed. Check the file and try again. |

### Edge cases

- When the ownership expires while the page is open, the next import or delete shows the
  locked page.
- An owner who must verify the site again does not see the section.
- A delete of a batch that does not exist shows "The import failed.
  Check the file and try again." and changes nothing.
- When no crawler source snapshot is active, crawler log imports fail with a clear
  message. Search Console imports still work.

## Background work

[Monitoring domain](../architecture/monitoring-domain.md#background-work) gives the
functions and the retry rules.

| Trigger | Work |
|---|---|
| The alarm of a site | Starts the scan of a due site, asks for an ownership check in the last 7 days of a proof, and ends an expired ownership. |
| The queue `monitoring-jobs` | Evaluates runs, checks the ownership, and sends alerts, webhooks, MCP events and channel emails. |
| Every 5 minutes | Sends work again that did not start: unsent emails and scans, alert deliveries, waiting runs and late alarms. |
| Every hour | Deletes expired setups and access requests. |
| Every day at 02:17 UTC | Refreshes the crawler source set and deletes expired outcome imports. |

## Edge cases

- Outbound proof checks and webhooks use `lib/outbound-transport`. It pins the
  resolved address and blocks private networks.
- After 3 counted proof failures in a row, the site moves to `ownership_lost`
  and its schedule stops. A second or third failure counts only when the last
  counted failure is 5 minutes old or more.
- A proof is valid for 30 days. When no check renews it, the site moves to
  `ownership_lost` 5 minutes after the expiry, and the owner gets one alert.
  This also applies to a paused site, for which the alarm starts no check of its proof.
  After a new proof, the owner sets the schedule again.
- When the proof is expired or lost, token routes that need a current proof
  return `404` until the owner proves ownership again.
- A write checks the values that it depends on again. For example, a new policy needs
  the policy version that the request read and a current ownership. A change of
  another setting does not stop that write. Tests in `packages/monitoring/test/` cover
  concurrent requests.
