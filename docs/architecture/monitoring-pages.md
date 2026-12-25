# Monitoring pages and runtime

Status: in production. "Phoenix", "Elixir" and "Oban" name the former application and its parts. Its files (for example `lib/isagentready/...` and `*.exs`) are not in this repository.

This document describes the monitoring pages of the web Worker, the internal endpoints that serve them, and the runtime of monitoring in the API Worker: the alarm of each site, the queue and its consumer, and the Cron Trigger jobs. The rules of monitoring live in `packages/monitoring` ([monitoring domain](monitoring-domain.md)). The service layers of the domain (secrets, mailer, resolvers, rate limits, transport) belong to the API unit (`apps/api/src/MonitoringServices.ts`, `apps/api/src/monitoring/`).

Labels: "measured" is a number from a run that this document names. "Inferred" follows from the code or from measured numbers. "Guess" has no measurement.

## Parts

| Part | Where |
| --- | --- |
| Pages and their form posts | `apps/web/src/routes/$locale/monitoring/`, `apps/web/src/pages/monitoring/` |
| Server side of a post, cookies, calls of the API | `apps/web/src/server/monitoring.ts`, `monitoring-routes.ts`, `monitoring-page.ts` |
| Outcome import posts and the panel | `apps/web/src/server/monitoring-outcomes.ts`, `apps/web/src/pages/monitoring/outcome-imports.tsx`, `apps/api/src/monitoringWeb/outcomeImports.ts` |
| Private headers | `apps/web/src/shell/monitoring-private.ts` (the headers of the site audit pages) |
| View model and form contract | `packages/monitoring-page/src/model.ts` |
| Internal endpoints | `apps/api/src/monitoringWeb/` (`view.ts`, `actions.ts`, `links.ts`, `routes.ts`) |
| Queue messages | `apps/api/src/monitoring/messages.ts` (one schema for both units) |
| Consumer and jobs | `apps/api/src/monitoringRuntime/consumer.ts`, `scanQuota.ts` |
| Alarm object, consumers, Cron Triggers, wiring | `apps/api/src/MonitoringPagesRuntime.ts`, `apps/api/src/ApiRuntime.ts` |
| Copy | `packages/i18n`: the `monitoring` catalog (`catalog/monitoring.json`), `monitoring-text.ts` (the keys of `MonitoringCopy.text/3`), `monitoring-copy.ts` (the fields of its copy functions) |
| Stack lane | `test/stack/monitoring.test.ts`, `test/stack/support/fakeMonitoring.ts` |

## Flow of a request

```text
browser ── GET or POST /:locale/monitoring[/...] ──> web Worker
   1. a post from another site: 403 (Origin, Sec-Fetch-Site)
   2. form body up to 16 KiB
   3. the session cookie goes to the API Worker in x-monitoring-session-token
      ── POST /internal/web/monitoring/{view,action,link,legacy} ──> API Worker
           (service binding, x-internal-secret)
           4. limits per client address (RequestQuota)
           5. the session, then the domain function of packages/monitoring
           6. an answer with copy keys, never text of the request
   7. a change: 303 to the page, with the session cookie and a notice cookie
      a form with errors: the page renders again with its values
   8. every answer: cache-control private, no-store; x-robots-tag noindex,
      nofollow; referrer-policy no-referrer
```

## Cookies

All cookies are `__Host-`, `Path=/`, `Secure`, `HttpOnly`, `SameSite=Lax`.

| Cookie | Value | Lifetime |
| --- | --- | --- |
| `__Host-iar_monitoring_session` | the raw browser session token (`iar_session_...`) | 30 days; the API Worker ends a session after 7 idle days, on log out, recovery, change of e-mail and workspace save |
| `__Host-iar_monitoring_link` | `<kind>.<token>` of an e-mail link between its first request and its confirmation | 30 minutes |
| `__Host-iar_monitoring_notice` | `<status or alert>.<copy key>` of the message after a post | 60 seconds; the next page reads and clears it |

Only a post changes the session cookie. For example, a sign-in or a save sets it, and a log out or a cancelled setup clears it. A GET with the cookie of an ended session keeps the cookie. An answer that sets a newer cookie can arrive before the answer of that GET, and the web Worker cannot see the newer cookie. The API Worker checks the session in D1 before it gives access that needs a session, so the old cookie gives no access. When that check succeeds, the page shows the same view and status as for a browser without a cookie. When D1 does not answer, the API Worker cannot know if the session has ended. The page then answers `503`, as it does for a valid session.

The redirect target and confirmation form omit the query token. The recovery result displays the new management token once.

## E-mail links

The access, recovery and channel links have the token in the query (`?token=`). Phoenix had it in the URL fragment, which needs JavaScript.

1. The first request (`GET /:locale/monitoring/access?token=...`) moves the token to the link cookie and answers `303` to the same path without the token. The response has `referrer-policy: no-referrer` and `cache-control: private, no-store`.
2. The page asks for a confirmation. It holds no token.
3. Only the post of that page uses the link. A link scanner that opens the URL does not use it.
4. A used, expired or unknown link gives the same invalid page.
5. A link of a Phoenix e-mail (`#token=`) still works: the script of the page copies the fragment to the form and removes it from the address bar.
6. The post uses the token of the path first, then the token of the form (the fragment), then the link cookie. So a fresh fragment token wins over the cookie of an older link. When the rate limit stops the post, the fresh token replaces the link cookie; every other answer clears the cookie.

The paths with the token in the path (`/email/verify/:token`, `/recovery/:token`) exchange the token in the same way. A post to such a path uses the token of the path and renders the confirmation result on the same response, as Phoenix did. Invalid links answer `404`; rate-limited confirmations answer `429`. Legacy migration posts answer `202` when accepted and `422` on field errors.

Limit: the request URL of the first request holds the token. Cloudflare can record request URLs. For this reason, the Website Worker keeps no invocation log and no trace ([observability](../operations/observability.md)). A token in another log still works only until it is used or for 30 minutes (access, recovery) or 24 hours (channel).

## States of the pages

| Path | Session | View | Phoenix |
| --- | --- | --- | --- |
| `/:locale/monitoring` | none, ended or unknown | the acquisition: setup form, recovery form (`?recovery=1`), e-mail confirmation with resend, workspace sign-in | `monitoring_acquisition/1`, `workspace_sign_in/1` |
| `/:locale/monitoring` | setup | the proof: method choice, DNS or file instructions with copy buttons and hand-off note, check, cancel; the proof failure texts | `site_verification_setup/1` |
| `/:locale/monitoring` | workspace | the site cards, "add a site"; a site with a lost or expired ownership shows "Needs confirmation" and no next check | `workspace_overview/1` |
| `/:locale/monitoring?new=1` | workspace | the acquisition with the back link | the same |
| `/:locale/monitoring` | one site | `302` to the site page | (Phoenix showed the acquisition) |
| `/:locale/monitoring/:site_id` | none, another site, or an unknown site | the same locked page with the legacy link | the locked state |
| `/:locale/monitoring/:site_id` | manage, no policy | the starting point: scans with their checks, baseline scan start, queued, running and failed scan | `starting_point_setup/1` |
| `/:locale/monitoring/:site_id` | manage, policy, no schedule | the check frequency and the activation | `alert_schedule_setup/1` |
| `/:locale/monitoring/:site_id` | manage | the dashboard: overview, history (`?tab=history`), settings (`?tab=settings`): schedule, pause, resume, recheck, change of e-mail, fresh sign-in, the outcome imports (a verified site only), removal | `monitoring_dashboard/1`, `OutcomeComponents.panel/1` |
| `POST /:locale/monitoring/:site_id/outcome-imports/{search-console,crawler-log}` | manage, verified | one import, `303` to `?tab=settings#outcome-imports` | `import_search_console`, `import_crawler_log` |
| `/:locale/monitoring/:site_id` | reverify (lost ownership) | the dashboard with the recovery; no manage form | `ownership_recovery/1` |
| `/:locale/monitoring/access` | | the confirmation, the invalid page | `MonitoringAccessController.show/2`, `invalid` |
| `/:locale/monitoring/email/verify[/:token]` | | the confirmation, "Email verified", the invalid page | `MonitoringEmailController` |
| `/:locale/monitoring/recovery[/:token]` | | the confirmation, the new management token (shown once), the invalid page | `MonitoringEmailController` |
| `/:locale/monitoring/:site_id/legacy-access` | | the form, the answer "check your email" (the same for each valid form), the field errors | `legacy.html.heex`, `legacy_accepted.html.heex` |
| `POST /:locale/monitoring/ownership/check` | setup | the proof check, `303` | `MonitoringOwnershipController.create/2` |
| `POST /:locale/monitoring/workspace` | manage | save to the workspace, `303`; without a sign-in in the last 15 minutes, a `reauth` link and a `303` to the site page | `MonitoringWorkspaceController.create/2` |
| `POST /:locale/monitoring/logout` | any | end the session, `303` | `MonitoringAccessController.delete/2` |

Each form posts without JavaScript. With JavaScript, the proof check shows a running check in a live region (`role="status"`); the content of the page does not depend on JavaScript.

## Outcome imports

The advanced settings card has the panel of `OutcomeComponents.panel/1`: the Search Console form (Dates.csv and Filters.csv), the crawler log form, the list of imports with a delete, and the supplemental evidence section. Only a session that manages a verified site with a current ownership sees it, as `Outcomes.authorize_verified_site/1`; a paused site has no panel. The API Worker checks the same rule again on each import and each delete.

| State | What the page shows |
| --- | --- |
| No import | "No imports yet." |
| An import runs | The button of the form shows a spinner and the form has `aria-busy`; a second submit is not possible (JavaScript). |
| A finished import | The status message in the panel, and the import in the list with its source days, accepted and rejected rows and retention date |
| An error | The alert message of `outcome_error_key/1` in the panel |
| The size limit | The helper text under each field (2 MB, 25 MB). With JavaScript, a larger or non-CSV file shows the field error before the upload. The server checks the same limits. |
| A delete | The confirmation of Phoenix (JavaScript), then "The import is deleted." |

The flow of one import:

1. The form posts `multipart/form-data` to `/:locale/monitoring/:site_id/outcome-imports/<kind>`. The router bounds each body at 1 MiB, so the pipeline sends this path to `monitoring-outcomes.ts` before the router.
2. The web Worker refuses a post from another site (`403`). Before it parses the upload, it refuses a post without a session cookie, and asks the API Worker for the access check (`check=1`); a session without access gets the locked answer. It refuses a declared body above the bound of the kind (two files of 2 MiB, or one of 25 MiB, plus 64 KiB of framing) without a read, and stops the read of an undeclared body at the bound.
   Before such an early answer, the web Worker reads the rest of the upload and drops it. It stops at the bound of the kind or after 10 seconds. workerd closes the connection when the answer leaves before the body is read, and a client that still sends the body then loses the answer.
3. It checks one `.csv` file per field that is not empty and not above its limit, then sends one raw body with its `content-length` to the API Worker: the IARSC1 envelope of the two exports, or the bytes of the log.
4. The API Worker authorizes the session before it reads the body, applies the limits of Phoenix, reads at most the limit of the import and streams a crawler log to the importer with its declared size.
5. The answer is a `303` to `?tab=settings#outcome-imports` with the message in the notice cookie. The panel shows a message whose key starts with `outcome_`, and the advanced card opens for it.

The web Worker holds the form in memory up to the bound before it sends the files (inferred peak: twice the bound of a crawler log, about 50 MiB per post; only a session with access to a verified site gets this far, and the limits of the posts apply). Phoenix received the files in chunks over its socket.

## Internal endpoints

| Endpoint | Body | Answer | Limit per client address and hour |
| --- | --- | --- | --- |
| `POST /internal/web/monitoring/view` | `{ siteId, newSite }` | `ViewAnswer` | none |
| `POST /internal/web/monitoring/action` | `ActionRequest` | `ActionAnswer` | 300 (`monitoring-action`); 60 for the proof check (`monitoring-proof`) |
| `POST /internal/web/monitoring/link` | `{ kind, token, locale }` | `LinkAnswer` | 60 (`monitoring-link`) |
| `POST /internal/web/monitoring/legacy` | `{ siteId, managementToken, email, locale }` | `LegacyAnswer` | 20 (`monitoring-legacy`) |
| `POST /internal/web/monitoring/outcome-import?siteId=&kind=&locale=[&check=1]` | the raw import, or nothing for the access check | `ActionAnswer` | 300 (`monitoring-action`); 30 imports per address and 10 per site (`RateLimit.check_outcome_import/2`) |
| `POST /internal/test/monitoring/sites/:id/due` | none | `202` | test lane only |
| `POST /internal/test/monitoring/sites/:id/end-pause` | none | `202`, or `409` when no counted proof failure is in its pause | test lane only |

The guard of `/internal/*` (`apps/api/src/http/frame/internal.ts`) requires the shared secret `INTERNAL_API_SECRET`. The Worker registers the test hooks when `MONITORING_TEST_HOOKS=1` in a test lane. The Worker refuses to start with this setting outside a test lane. The endpoints exist only when the five monitoring secrets parse.

## Runtime

### Triggers

| Trigger | Work | Retry |
| --- | --- | --- |
| alarm of `MonitoringSiteClock(<site id>)` | sends `SiteAlarm` to the queue | a failed send fails the alarm; the platform retries it; after that, the late alarm job |
| `SiteAlarm` | `runSiteAlarm`; starts a new scan once (outbox); sends `Evaluate` after 60 s and `Recheck` when due; arms the next alarm | a repeated alarm loses the compare-and-set of its slot |
| `Evaluate` | `evaluateRun`; a waiting run is sent again after 15 s; an evaluated run sends one message per delivery | a repeated message gives the deliveries that no worker claimed |
| `Recheck` | `recheckOwnership`; deliveries of an ownership alert; arms the next alarm | an operational outcome is sent again after 60 s, at most 3 attempts |
| `EmailDelivery`, `WebhookDelivery`, `McpDelivery` | `deliverEmail`, `deliverWebhook`, `deliverMcpEvent` | a retry step is a later message for the same delivery (`retry-after` up to 1 hour); 5 e-mail and 8 webhook or MCP attempts |
| `ChannelEmail` | `deliverChannelEmail` | a retryable mail failure is sent again after 60 s, at most 3 attempts; then the outbox job |
| `ScanStart` | `startScan` | the outbox row stays unsent after a failure |
| a message that does not decode | the dead-letter queue, a log line with its tag | none |
| Cron Trigger `*/5 * * * *` | unsent outbox rows (`ChannelEmail`, `ScanStart`), stranded alert deliveries (`EmailDelivery`, `WebhookDelivery`, `McpDelivery`), waiting runs (`Evaluate`), late alarms (`SiteAlarm`) | each message claims its work |
| Cron Trigger `17 * * * *` | access retention: at most 500 expired requests and setups | the next hour deletes the rest |
| an activation, a resume, a schedule change | the action sends `SiteAlarm` at once | the late alarm job |

The queue `MonitoringJobs` has `maxRetries` 5, then the dead-letter queue `MonitoringJobsDeadLetters` (14 days). A planned retry of the domain is a new delayed message, so the queue retries count only failures of the consumer code. The consumer of the dead-letter queue writes one error log line per message (tag and ids). Operators must configure an alert for this log in the target environment.

The domain claims alarm slots, outbox work, deliveries and access links in D1. For alert e-mails, the consumer uses the delivery ID as the provider key. The footer uses the year of the alert.

### Channel confirmation retries

Before the first send, the consumer saves the key ID, issue time, expiry, public origin, locale and a SHA-256 digest in the outbox. The digest covers the exact UTF-8 request body, including the sender, recipient, subject, text and HTML. The outbox contains no usable link.

After a lost response, the consumer checks ownership, channel status and expiry again. It rebuilds the e-mail with the original signing key and uses the outbox ID as the provider key. It sends the e-mail again only when the digest matches.

If the signing key is unavailable or the template has changed, the consumer closes the row without contacting the provider. It does the same for an expired link or an attempted row from before this change. The consumer sets `sent_at` on these rows to end retries. This timestamp can therefore also mean that the consumer retired a confirmation. The five-minute job ignores closed rows.

The evaluation after a scan waits for the `Evaluate` message (60 s, then every 15 s) or the five-minute job; the scan workflow sends no message itself (inferred: queue delays and a backlog can increase the time to evaluation).

### Outbound requests

File proof (`ownership_file`), webhook deliveries (`webhook_delivery`), and MCP callbacks (`mcp_event_delivery`) run through the pinned transport in `OutboundRunnerHost` (`outboundTransportFor` over `outboundGatewayLayer`), never through Worker `fetch`. The container resolves, validates, and pins each public destination, enforces host rate limits and response bounds, and rejects private addresses. DNS proof asks two DNS over HTTPS providers and accepts a value only when both agree and the wildcard probe is absent.

### Limits

| Limit | Value | Where |
| --- | --- | --- |
| Access link requests per e-mail address and per client address | 1 a minute, 5 an hour, 10 a day | `AccessRateLimiter` (API unit) |
| Recovery e-mails per site | 3 an hour | API unit |
| Link uses per client address | 60 an hour | `monitoring-link` |
| Proof checks per client address | 60 an hour | `monitoring-proof` |
| Form posts per client address | 300 an hour | `monitoring-action` |
| Legacy migrations per client address | 20 an hour | `monitoring-legacy` |
| Scheduled scans per site and globally | 2 and 100 an hour | `monitoringScanQuotaLayer` on the scan quota counters |
| Channels per site | 10 | `MAX_CHANNELS` |
| Channel confirmation e-mails per mailbox, for all sites | 5 an hour | `ConfirmationLimiter` (API unit) |
| Channel confirmation e-mails per site | 20 a day | `ConfirmationLimiter` (API unit) |
| Deliveries per site and day | no daily delivery quota; one delivery per alert and eligible channel, with separate retry limits | the domain |
| Webhook requests per destination host, all accounts | the host object of the outbound runner (API unit) | |
| Sites per account | none, as in Phoenix | open question |

### Monthly usage per site

The scan quota allows at most 1,440 scheduled scan admissions per site in a 30-day month, before the global limit. A daily schedule normally needs 30. A single alert can cause five provider calls per e-mail delivery or eight per webhook delivery.

The two Cron Triggers run 8,640 and 720 times across the deployment in a 30-day month. Their cost is shared across sites. The scan quota does not bound manual traffic, delivery fan-out, or the duration of a container run. A worst-case monthly charge needs a delivery quota, runtime limits, and the prices of the target plan.

## Secrets and configuration

Names only: `ACCESS_DIGEST_KEYS`, `MONITORING_LINK_KEYS`, `OWNERSHIP_CHALLENGE_KEY`, `WEBHOOK_SECRET_KEY`, `EVENT_SECRET_KEYS`, `RESEND_API_KEY`, `INTERNAL_API_SECRET` (web and API Worker), `PUBLIC_BASE_URL`. Resources: the queues `MonitoringJobs` and `MonitoringJobsDeadLetters`, the Durable Object classes `MonitoringSiteClock` and `OutboundRunnerHost`, the Cron Triggers `*/5 * * * *` and `17 * * * *`. Set the three test switches (`MONITORING_TEST_HOOKS=1`, `MONITORING_TEST_HTTP_BASE`, and `MONITORING_ALLOW_HTTP_WEBHOOKS=1`) only in a test lane; Worker startup refuses any of them outside a test lane.

## Conversion and cutover of the 4 monitored production sites

The cutover is complete. This list is its record.

1. The conversion stores the Elixir challenge of each site without a stored challenge ([monitoring domain](monitoring-domain.md), "Conversion requirements"), so the published file or record stays valid.
2. Browser sessions are not converted: the owners sign in again. An owner with a workspace uses "Open my workspace"; an owner without one uses the legacy link on the locked page (management token) or the recovery form (new e-mail address, new proof).
3. After the data import, send `SiteAlarm` for each of the 4 sites (or wait for the late alarm job), so each site gets its alarm. Without it, a site with a slot in the future has no alarm until the late alarm job finds it, about 20 minutes after the slot at most. The bound has three parts: the alarm jitter of the site (up to 5 minutes, `ALARM_JITTER_MS`), the late threshold (10 minutes, `OUTBOX_RESEND_AFTER_MS`) and the wait for the next fire of `*/5 * * * *` (up to 5 minutes, plus the start delay of the platform). A run of the five-minute job that sends all its messages writes one log line with the counts, for example `Monitoring sweep sent work: outbox=0 deliveries=0 waiting=0 late=1`. When a queue send fails, the run writes `Monitoring five-minute job failed` instead. The messages of the batches before the failure were sent.
4. The Website Worker keeps no invocation log and no trace, so no platform log holds the query string of a link path (see "E-mail links").
5. Links of e-mails that Phoenix sent before the cutover use `#token=`; the pages accept them for their remaining lifetime.

## Deliberate differences from Elixir

1. **Server rendering first.** The first HTML has the state of the session. Phoenix rendered the locked state and loaded the data after the socket connected.
2. **Link tokens in the query, exchanged for a cookie.** The first request moves the token to a private cookie and redirects without it; only a post uses the link. Phoenix needed JavaScript to read the fragment.
3. **Form posts.** Actions use form posts. The server redirects after a change or renders the submitted form with its result. Phoenix used LiveView events.
4. **A site session on `/:locale/monitoring`** opens its site page. Phoenix showed the acquisition form.
5. **Notices** come from a one-time cookie after the redirect, not from the LiveView state.
6. **Resend** posts the form again; the rate limit (1 a minute) applies. Phoenix disabled the button for 60 seconds in the browser.
7. **Proof failure texts.** A wildcard record and a disagreement of the two resolvers have their own texts. Phoenix had neither case.
8. **Private headers** on every monitoring response, not only on the controller pages.
9. **Times.** The first HTML shows each time in UTC. After hydration, the page adds the local time and the name of the time zone of the browser (`LocalTime` of `packages/ui`, a port of the Phoenix `LocalTime` hook), with the UTC time next to it. Phoenix did the same after the socket connected. Without JavaScript, the UTC time stays.
10. The activation form shows the estimated first check beside each frequency. Phoenix changed the estimate when the owner selected a frequency.
11. **The settings card is open on load.** Phoenix kept both settings cards closed until a dashboard link opened the first one. The web Worker has no client event for that link, so the first card is open and `?tab=settings#monitoring-recipient-recovery` lands on a visible form. The advanced card stays closed.
12. **The link confirmation reads the link cookie.** Phoenix disabled the button until its script found a token in the URL fragment. The web Worker also enables it when the link cookie holds a token, so the button works without JavaScript.

## Limits of this branch

- "Run a fresh scan" of an unusable starting point starts the normal scan; inside the scan cooldown it reuses the recent scan. Phoenix forced a new scan.
- The baseline scan shows its queued or running state after a reload; there is no live progress.

## Open questions

1. Phoenix has no browser pages for channels (webhook, extra e-mail, secret rotation, removal). The API serves them. Should the pages get them? This is a product decision.
2. Closed on 2026-12-04: the monitoring pages own the outcome import panel (see "Outcome imports"). The outcomes package keeps the import rules.
3. Sites per account: Phoenix has no limit. Is one needed?
4. Where does an operator see the count of deliveries that stay pending (a status endpoint, a metric)?

## Accessibility

- Each control is a native link, button, input or select, so it works with the keyboard.
- `FormInput` ties each error to its field (`aria-describedby`, `aria-invalid`).
- The notice of a post has `role="status"` or `role="alert"` and focus after the page load.
- The proof check has a live region for the running check.
- The tabs are links with `aria-current="page"`.

## Bundle sizes

Client chunks of the monitoring routes (measured with `node apps/web/scripts/build-check.ts` on 2026-12-03): the page component 67 016 bytes, each route chunk below 400 bytes. No chunk holds Effect code.

## Tests

| Test | Covers |
| --- | --- |
| `apps/api/test/monitoring-web.test.ts` | the view, the actions and the links on the domain harness: the outcome import, list and delete of a verified site, the refusals, the limits, the locked import of a paused site, the same locked view, the setup from the link to the site, a link that works once, two uses at the same time, one site per session, the lost ownership, equal answers for a known and an unknown address, log out, the legacy form |
| `apps/api/test/monitoring-runtime.test.ts` | the consumer and the jobs: one run per alarm slot, the outbox start exactly once, waiting evaluations, delivery messages, a failed alert e-mail sent again, the bound of channel e-mails, the dead-letter path |
| `apps/api/test/monitoring-scan-quota.test.ts` | the scan quota of scheduled runs |
| `apps/api/test/monitoring-messages.test.ts` | the message schema |
| `apps/api/test/monitoring-test-switches.test.ts` | startup refusal for the due hook outside a test lane and request URLs at the fixture server |
| `apps/web/test/monitoring.test.tsx` | cookies, posts, links, private headers, hostile values, no copy key as text, no manage form after a lost ownership |
| `apps/web/test/monitoring-outcomes.test.tsx` | the import post: the envelope, the bounds, the file checks, the limit and failure messages, the path through the pipeline; the states of the panel in both locales |
| `packages/i18n/test/monitoring-catalog.test.ts` | the catalog and the key maps equal the Elixir source |
| `test/stack/monitoring.test.ts` | the complete flow in local workerd and Docker: link exchange and replay, DNS and file proof through `OutboundRunnerHost`, scheduled scan through the site alarm, recovery link and management token, private-IP webhook rejection, verified webhook channel, retried e-mail and signed webhook alert on lost ownership, workspace recovery and logout, a Search Console import, list and delete on the settings page, a fresh fragment token over a stale link cookie |

The empty workspace and a workspace with active, paused and unverified sites matched the Phoenix component in both locales. The comparison checked visible text and link destinations.

The proof method selection, DNS instructions and file instructions matched the Phoenix component in both locales. The comparison covered the visible text and each copied value, including the note for the provider.

The activation form matched Phoenix for the site domain, frequency labels, descriptions and estimated first check. The comparison used the same reference time for daily and weekly checks in both locales.

The Phoenix template comparison covered both locales for each access purpose, channel confirmation, recovery, address change and each alert kind. It included the methodology alert with a practice that needs action. Subjects, plain text, HTML text, elements, attributes and links matched after normalization of the token URL.
