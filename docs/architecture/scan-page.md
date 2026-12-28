# The scan page

Status: in production. First version: 2026-12-02. "Phoenix", "Elixir" and "Oban" name the former application and its parts. Its files (for example `lib/isagentready/...` and `*.exs`) are not in this repository.

The scan page is the main page of the product. A visitor enters a URL, follows the scan, and reads the result. This document describes the port of `IsagentreadyWeb.ScanLive` to the web app: the states, the data of each state, the endpoints and their limits, the work that other units must do, and what the page needs for report contract 4.0.

Labels: "measured" is a value from a run on this branch. "Inferred" follows from the code or from measured values.

## Parts

| Part | Where |
| --- | --- |
| The view model of the page | `packages/scan-page/src/model.ts` (schema), `build.ts` (builder), `text.ts` (bounds of site text) |
| The reads and the report request | `apps/api/src/scanPage/` |
| The endpoints | `apps/api/src/http/groups/ScanPageApi.ts`, `handlers/scanPageHandlers.ts` |
| The route | `apps/web/src/routes/$locale/scan/$.tsx` |
| The views, the live progress, the forms | `apps/web/src/pages/scan/` |
| The scan form of the home and about pages | `apps/web/src/slots/scan-entry.tsx` |
| The Markdown of a report | `apps/web/src/server/scan-markdown.ts`, called by `shell/pipeline.ts` |
| The PDF download | `apps/web/src/routes/$locale/reports/$token.ts` |

The API Worker builds the view model with `packages/report`: the v3 report, the presenter, the diff, the Markdown and the prompt. The page derives no score, no order and no label. It selects the message for a fact of the model.

## URL forms

| Path | State |
| --- | --- |
| `/:locale/scan/<domain>` | The latest scan of the domain. The API normalizes the domain (`PublicScanRoutes.normalize_domain/1`). |
| `/:locale/scan/<domain>/snapshots/<scan id>` | One completed scan of the domain. Another domain gives the missing state. |
| `/:locale/scan/<domain>/pages/<page scan id>` | A scan of one page. See [page scans](page-scans.md#the-page-scan-route). |
| `?compare_to=<scan id>` | The comparison with a completed scan of the same domain |
| `?export=markdown`, `?export=prompt` | The Markdown or the prompt of a completed report, as a download |
| `POST /:locale/scan`, `POST /:locale/scan/<domain>` | The scan form and the report form without JavaScript |
| `/:locale/scan` without a domain, or another path below it | "Scan Not Found" in the site layout with the "Scan a website" button, status 404 and `noindex, follow`. Phoenix renders the same page with 200. |

A client that prefers `text/markdown` gets the Markdown of a completed report, with `Link: <report URL>; rel="canonical"; type="text/markdown"` before the links of the site. Another state gives the HTML page, as `PublicReportNegotiation` does.

## States

| State | Data | Server HTML | Browser |
| --- | --- | --- | --- |
| Empty form | none | The scan form of the home page | The form checks the URL while the visitor types (300 ms after the last key) |
| Refused URL | The message of the URL check | The form with the message, status 422 | The message under the field |
| Scan limit | `retry_after` of the scan API | The form with "Please try again in N minutes", status 429 | The same message under the field |
| Cooldown | The completed scan | A redirect to the result | A navigation to the result. A rescan shows "This site was scanned recently." |
| Queued | Scan row `pending`, `queue_position` | Hero "SCANNING", the place in the queue (`Position N in queue`, "You're next in line" for 1) | The progress replaces the state |
| Starting | Progress phase `starting` | As queued | "The scanner is starting. This can take a minute." The pipeline text ("Waiting for a free scanner...") is the subtitle. |
| Running | Scan row `running`, progress | Hero, progress bar at 0, the six steps | The percentage, the current text, the step of each category |
| Completed | The result of the model | The complete result: every category with every checkpoint, the action plan, the profiles, the history, the next steps | The profile lens filters the categories |
| Failed | `error_message`, `failure_kind` | "Scan Failed", the stored text, the suggestions of the kind (`blocked`, `not_found`, `generic`), "Try Again" | The same |
| Canceled | Scan row `canceled` | As failed, with "Scan canceled" | The same |
| Stale | The cron sweep fails the scan with its text | As failed (`generic`) | The same |
| No scan yet | `{ kind: "missing", domain }` | "Scan Not Found" with the domain, 200 | The same |
| Older methodology | The scan keeps its version | The result under its own version, "Methodology 2026-08-24" | The same |
| Unavailable category | A checker error (`*.error`) | The category shows "Not assessed", the radar is empty | The same |

The head follows `put_scan_seo/4`: only a completed scan with a measured score and grade gets `index, follow`, the score title, the Open Graph image of the scan and the `WebPage` JSON-LD. Each other state gets `noindex, follow` and the breadcrumb only.

## Server rendering and the progressive part

- A completed result renders on the server with all its content. Phoenix renders a category body only after the visitor opens it (`materialize_category`). The port renders each body at once, because crawlers and agents read the server HTML. The categories stay closed `<details>` elements.
- A running scan renders its state on the server. In the browser, `useLiveProgress` (`pages/scan/live-progress.ts`) subscribes with `@isagentready/scan-progress` over the WebSocket of the web origin, which the pipeline forwards to the API Worker. The client reconnects with a delay from 1 s to 30 s.
- When the socket gives no state in 8 s, or when it reconnects, the page asks the scan state through a server function: every 5 s for two minutes, then every 15 s. A refused poll waits for `Retry-After`, and another failed poll doubles the wait up to one minute. The page then shows "Live updates are not available." When the socket gives a state again, the polling stops and the notice goes.
- At a terminal state the router loads the page data again. The browser renders the same component with the same model that the server renders, without a full reload. The focus moves to the domain heading of the result, and a live region says "The result is ready."
- Without JavaScript, a pending or running page has `<noscript><meta http-equiv="refresh" content="5"></noscript>`. The interval is the `Retry-After` of the scan API. A browser with JavaScript ignores the element, so the live page never reloads. The refresh stops at a terminal state, because those pages have no refresh element.
- The forms post to the page. A started scan answers 303 to its page. Another outcome renders the page with the outcome (`serverContext.scanPost`). A post must come from the site: the handler uses `isSameSitePost` of the site audit pages (`apps/web/src/server/site-audits.ts`), so both units have one check. An `Origin` of another origin, or a `Sec-Fetch-Site` other than `same-origin` or `none`, gives 403. This check replaces the CSRF token of the LiveView.

## Endpoints

The endpoints of the page are internal: `openapi.json` leaves them out, and the web app calls them through its service binding with the `cf-connecting-ip` of the visitor. They return no data that the public page does not show. Each has an hourly limit per client address in the quota Durable Objects (`RequestQuota`).

| Endpoint | Purpose | Bucket | Limit per hour |
| --- | --- | --- | --- |
| `GET /internal/web/scan-page` | The view model | `web_read:<ip>` | 1 200 |
| `GET /internal/web/scans/{id}/state` | The polling fallback | `web_read:<ip>` | 1 200 |
| `GET /internal/web/scan-export` | Markdown, prompt | `web_read:<ip>` | 1 200 |
| `GET /internal/web/scan-target` | The URL check while the visitor types. With page scans on, also the page of a URL with a path (see [page scans](page-scans.md#entry)) | `web_check:<ip>` | 600 |
| `GET /internal/web/sitemap-domains` | The domains of the sitemap | `web_read:<ip>` | 1 200 |
| `POST /internal/web/report-requests` | The report form | `lead:<ip>` | 20 (`leads_per_ip_per_hour`) |
| `POST /internal/web/leads/verify` | The confirmation of an e-mail address | `email_link:<ip>` | 100 |
| `POST /internal/web/leads/unsubscribe` | The end of the e-mails to an address | none | none |
| `POST /internal/web/scans` | The scan form: the answer of `POST /api/v1/scan` plus `initiation` (`created` or `active`) for the `Scan requested` event | the limits of `POST /api/v1/scan` | 100 |
| `GET /internal/web/page-scan` | The view model of a [page scan](page-scans.md) | `web_read:<ip>` | 1 200 |
| `GET /internal/web/page-scans/{id}/state` | The polling fallback of a page scan | `web_read:<ip>` | 1 200 |
| `GET /internal/web/page-scan-export` | Markdown, prompt of a page report | `web_read:<ip>` | 1 200 |
| `POST /internal/web/page-scans` | The form that scans one page | the limits of `POST /api/v2/page-scans` | See [page scans](page-scans.md#abuse-limits) |
| `POST /internal/test/scans` | Stores a scan from a document | none | Only in a test lane. See "Test-only switches". |

The page also uses the pipeline: `POST /internal/web/scans` to start a scan with the same checks and limits as `POST /api/v1/scan` (URL check, burst limit 20 a minute, hourly quota 100 per address, the `api` request bucket 100 per hour), and the progress socket `GET /api/v1/scans/{id}/progress` (the scan must exist, burst limit). A browser scan of Phoenix also counted a session bucket of 20 an hour. The port does not: a visitor can drop the cookie, so only the address bucket limits a client.

### Two versions during a deploy

A deploy updates the API Worker before the web Worker (inferred from `alchemy.run.ts`). In that time, and after a rollback of only the web Worker, the earlier web Worker reads the new API. It checks each answer against its own schema and answers 503 when a required field is missing. So an endpoint keeps each field that the web Worker of the release before requires. To remove a field, first release a web Worker that does not require it.

### Reads of one page view

The reads come from `apps/api/src/scanPage/load.ts` (inferred from the code, not measured on a deploy). The quota buckets are Durable Objects and do not count here.

| Page | D1 queries | R2 reads |
| --- | --- | --- |
| Completed scan | 5: the scan row, the history (at most 10 rows), the website row, the place in the rankings (`position`, absent when the scan is not the ranked one), the latest published benchmark | 1: the scan document, with its stored public snapshot |
| Completed scan with `compare_to` | 6: as above, plus the compared scan row | 2 |
| Pending scan | 4: the scan row, the history, the website row, the queue position | 0 |
| Running, failed or canceled scan | 3: the scan row, the history, the website row | 0 |
| Domain without a scan | 1: the scan row | 0 |

The scan row comes first, because it decides what the page reads. The other reads then run together, so a page view waits for two round trips. A comparison that reads a document waits for three (the scan row, the compared scan row, then its document). An internationalized domain needs one more round trip first, to find the stored form of the domain (`websiteDomain.ts`). A unit test in `apps/api/test/scan-page.test.ts` counts the round trips.

The page reads the stored public snapshot, which the scan workflow writes into the document at completion (`withPublicSnapshot`). The report builder takes the frozen report of the snapshot (`persistedOrBuildV3`) and does not score the scan again; a unit test proves that the page shows the scores of the snapshot, not of the rows. Each view still runs two cheap steps on that report, for the same reasons as Phoenix:

1. The checkpoint texts are translated again from the stored source strings, so a translation fix reaches older scans (`refresh_checkpoint_text/3`).
2. `present` turns the report into the view model of the locale and the site.

A document without a snapshot (a scan from before the snapshot existed) gets a full build from its rows, as `persisted_or_build/5` does.

### One prefix or two

The API Worker requires the same secret on `/internal/*` and `/pages/*`.
The web Worker uses `/pages/*` for rankings and comparisons.
The scan page uses `/internal/web/*` for requests with visitor quotas, including the form that requests a report.

### Trust of the internal endpoints

The internal endpoints read the client address from `cf-connecting-ip`. Through the service binding, the web Worker sets it to the address that Cloudflare gave the web Worker. On the public URL of the API Worker, Cloudflare sets the header itself. So no caller can choose the address of a bucket (inferred from the Cloudflare header rules, not tested on a deploy).

The API Worker still has a public URL, so a caller can reach `/internal/*` without the web Worker. Such a caller skips the checks of the web Worker (the origin check of a form post, the body bound of the shell) and gets only the buckets above. The scan page unit and the site audits unit agreed on one answer, which the site audits unit built: the shared secret `INTERNAL_API_SECRET`, bound to both Workers. The API Worker answers 404 to each `/internal/*` request without the header `x-internal-secret` (`apps/api/src/http/frame/internal.ts`). The scan page sends it through `internalApi` (`apps/web/src/server/internal-api.ts`) on each call of its API client and of the Markdown answer of the pipeline. The stack lane sends the secret of the lane on its direct call of the seed route.

## Text from the scanned site

Every title, URL, header value, JSON-LD value, tool name and error text of a scanned site is data.

- `packages/scan-page/src/text.ts` bounds each value by code points (names 300, details 2 000, recommendations 4 000, code examples 8 000, error texts 1 000, WAF providers 100) and writes each control, bidi and invisible format character as a visible `\uXXXX` escape. Line feed and tab stay.
- React writes each value as a text child, so markup stays text.
- A reference links only an `http` or `https` URL. The design system showed another scheme as a link to `#`; it now shows the title as text (`packages/ui/src/features/references.tsx`).
- A binding placeholder (`%{name}`) in a value stays text, because the scanner fills all placeholders in one pass.
- The Markdown and the prompt exports use the escapes of `packages/report` (see [the public report](public-report.md), "Untrusted text").
- One bound applies to the stored scan before the page and both exports read it (`packages/scan-page/src/stored.ts`). The site fields of each checkpoint use `limitCheckpoint` and `limitJson` of `@isagentready/scanner/site-values`, the same limits that the scanner applies to a new scan. The stored texts use the limits of the page. A document from an older scanner gets the same bounds as a new scan.

The hostile scan of `packages/scan-page/test/fixtures.ts` has markup, a `javascript:` URL, a `data:` URL, a 50 000 character value, control characters, a right-to-left override and a `%{...}` sequence. These tests prove each case:

| Output | Test |
| --- | --- |
| Page HTML | `apps/web/test/scan-page.test.tsx`: "renders markup as text", "links only http and https URLs", "shows control and bidi characters as escapes and bounds long values", "keeps a placeholder in a value as text" |
| View model | `packages/scan-page/test/build.test.ts`, "text from the scanned site": "bounds a long value", "writes control and bidi characters as visible escapes", "fills a binding one time, so a placeholder in a value stays text", "keeps a reference with a script URL as data, for the page to refuse as a link" |
| Page endpoint | `apps/api/test/scan-page.test.ts`: "keeps hostile site text as bounded data" |
| Markdown export | `apps/api/test/scan-page.test.ts`: "escapes markup, refuses script links, shows hidden characters and bounds long values in the Markdown" |
| Prompt export | `apps/api/test/scan-page.test.ts`: "keeps site text inside the data blocks of the prompt, escaped and bounded" |

Known limit: the design system turns each `http` or `https` URL inside a detail text into a link (`linkify`), as Phoenix does. A scanned site can therefore put a link to any web site into a detail. The link has `rel="noopener noreferrer"` and opens in a new tab.

## Report request and download

The report form is a port of `LeadFormComponent` and `ReportRequestFlow.request/3`:

1. The API spends one unit of `lead:<ip>`. A full bucket gives "Too many requests".
2. The API checks the form as the `Lead` changeset: e-mail required, the format `^[^\s@]+@[^\s@]+\.[^\s@]+$`, at most 254 characters; company name at most 255.
3. The scan must be a completed scan of the domain of the page.
4. `Leads.findOrCreate` and `Scanning.requestReport` store the lead and the durable request.
5. `ReportMailer.send` sends the e-mail. A failure gives "Could not send the verification email".

Before `Scanning.requestReport`, the API spends one unit of the mailbox (5 per hour, `lead-mail:<hash>`). A full bucket gives the same answer as a sent e-mail. When the call to `LeadMailOutbox` fails, the API asks the outbox to refuse the attempt. The mailbox gets its unit back only when the outbox confirms that no message of the attempt can go out. An attempt expires after 5 minutes: the outbox then fails its late calls. The counter gives a unit back in one transaction, so the API can repeat a failed refund. Without an answer, the unit stays spent.

The answer never tells whether an address or a request already exists.

`LeadMailOutbox` (`apps/api/src/LeadMailOutbox.ts`) implements the service `ReportMailer` of `apps/api/src/scanPage/services.ts`. The workflow `LeadMail` (`apps/api/src/reportMail/workflow.ts`) sends the e-mail. For a `pending` request, it sends the verification e-mail with a token bound to the lead and the request. For a `completed` request, it sends the access e-mail again. It skips an unsubscribed lead without an error to the page. When the outbox does not accept the message, the page shows the delivery error. The page never claims an e-mail that nobody sends.

The badge image `/badge/<domain>.svg`, the Open Graph image `/og/scan/<domain>` and the PDF download `/:locale/reports/<token>` come from the API Worker. The web routes pass each request through the service binding. The rendering unit owns the Open Graph image and the download ([rendering](rendering.md)).

## Report contract 4.0

The scan page selects the report contract from the methodology of the selected scan. Earlier scans use contract 3.2.

For contract 4.0, the page uses the same report builder as the public API. The builder reads the frozen report for the requested locale. An incomplete or not-measurable scan shows its reason without a headline grade.

### The result view of contract 4.0

The result view follows the Paper design of 2026-12. `apps/web/src/pages/scan/report-details.tsx` sets the order of the parts. A report with grade A or B puts the score in one strip below the header. A report with a lower grade starts with the full score card and the first fixes.

| Part | Content | File and component |
| --- | --- | --- |
| Header | The domain, then Compare, Rescan and one Share menu (LinkedIn, X, copy link). The title breaks the domain only after a dot, never with a hyphen. | `report-header.tsx`, `ShareMenu` |
| Score | The headline score, the grade, the grade bands with the score marked, the next grade with its lowest score, and the last scores as bars | `score-card.tsx`, `GradeScale` |
| Fix these first | The first three issues of the action plan, each with its category and the estimated change of the headline score. Each row links to the issue in the action plan. Grades A and B do not show this part. | `TopFixList` |
| Headline categories | One card with the points of each category. Each card links to the category section. Grades A and B show the categories in the strip. | `CategoryTiles` |
| How the score is built | A disclosure with the journey strip, the points of each category as one bar, and the footnote about Find, Read and Act. It is closed for grades A and B. | `report-summary.tsx`, `JourneyStrip`, `EarnedBar` |
| Action plan | The first issue on a dark card with its code, the estimated score and the check of the fix. Then the other issues with the score change of each. The view model sorts the issues on the change of the headline score, then on the checkpoint points. A stored report keeps its own order. | `report-plan.tsx`, `NextFixCard` |
| Checkpoints | The profile filter and the result filter, then the categories under the headings Find, Read and Act. A category lists failed checkpoints first, then partial, passed, not applicable and not measured. | `report-checkpoints.tsx`, `ProfileFilter`, `SegmentedFilter`, `CategorySection`, `CheckpointRow` |
| Unscored signals | The four panels as cards. Each signal opens to show what the scan found. | `report-signals.tsx` |
| Scan history | The earlier scans and the comparison with one of them | `report-history.tsx` |
| Next steps | The prompt for a coding assistant, the skills, the exports, the PDF report and the badge | `next-steps.tsx` |

A not-measurable scan shows "Not measurable" in place of the score (`unscored-report.tsx`). The journey strip shows the failed gate and "Not reached" for Find, Read and Act. Then the page shows these parts:

- When the WAF evidence of the scan found bot protection, a note names the vendor (`BotProtectionNote`). The scanner finds the vendor in the headers and cookies of the response of the home page (`packages/scanner/src/waf.ts`). The report keeps it in `access_blockers`, and the view model sends it as `bot_protection`.
- The remedy has a rescan button and a link to the scanner identity page.
- The gate facts hold the HTTP status, the robots.txt policy and the time of the scan.
- The robots.txt groups of the AI crawlers have one card each (`RobotsGroupCard`).

The page shows no checkpoint rows and no panels: the scanner read a challenge or error page, not the site. "Next steps" has no badge card, because the badge shows the latest ranked grade and a not-measurable scan has none.

The view model (`packages/scan-page/src/report-v4.ts`) supplies every number and the order of the issues: `journey` (the step of each category and the counts), `share` and `points_lost` of each category, `profile_checkpoints`, `bot_protection`, and `reason`, the message of the reason code of a failing checkpoint. The page derives no score. The step of a category is the step that most of its checkpoints test. Two checkpoints test another step (Soft-404 hygiene in Find, aria-hidden misuse in Act); a footnote on the page says so.

A snapshot reads the document of its scan ID. Only the latest page links to the latest 4.0 JSON for its domain and locale. The link says "Download the report as JSON"; its `title` names the contract version for developers. The Markdown and prompt exports of a scan under `2027-01` use contract 4.0 (`renderMarkdownV4`, `buildPromptV4`). An older scan uses contract 3.2. The visible text names no contract.

WebMCP Audit shows the frozen Agent interfaces category and protocol checkpoints from the panels. The link to the full report retains the scan ID and locale.

During a new scan, the page maps the checker IDs from the progress messages to steps. The steps follow the order in which the scanner completes the categories: Readable content, Interaction, Agent interfaces, Access and discovery. A page scan has no Agent interfaces step. The scanner runs `discovery` last, so this order differs from the report, which starts with Access and discovery. Readable content and Interaction complete together, because both wait for the `semantics` checker. Completion loads the report and moves keyboard focus to the result heading.

## Differences from Phoenix

| Area | Phoenix | Port | Reason |
| --- | --- | --- | --- |
| Category bodies | Rendered when opened | Rendered on the server | Crawlers and agents read the server HTML |
| Path that is not a scan path | 200 "Scan Not Found" | The same page with the status 404 | A soft 404 misleads crawlers ([web pages](../development/web-pages.md)) |
| Queue notice | Only for a position above 1 | From position 1, and for the starting state | The pipeline reports the place in the queue and the start of a container |
| Canceled scan on load | "An unexpected error occurred." | "Scan canceled" | The stored row has no text |
| Progress bar | A plain element | `role="progressbar"` with the value, and a live region for the text | Accessibility |
| Exports | Markdown only through `Accept` | A download of the Markdown and the prompt, and a copy action for the prompt | Deliverable of this unit |
| Reason code | Not shown | Shown in the open row, and as `data-reason-code` | Deliverable of this unit |
| E-mail format error | English in both locales | Translated in `web` | All text comes from the catalogs |
| Sources without `http`/`https` | Link to `#` | Text | Only web URLs are links |
| Session scan bucket | 20 an hour per browser session | Not used | A cookie gives no limit |
| Forms without JavaScript | Not possible | Posts with an `Origin` check | Server rendering first |
| Flash after a bad download link | Shown | Not shown | No flash store in the shell |
| Time attributes | Microseconds | Milliseconds | The view model keeps the ISO text of D1 |
| Cache of the HTML | `private, max-age=3600`, and LiveView loads the data again on connect | `private, no-cache` | The page hydrates the HTML that it gets, so a cached copy would show an old state |
| Browser task evidence | Updates live (`browser_tasks_updated`) | Not shown. The supplemental panel holds the training exposure only. | The owner dropped the browser probe on 2026-12-03 |
| A failed API call | (none: the LiveView reads the database) | "Too many requests" with 429 and `Retry-After`, or "Something went wrong" with 503 | The page reads the data through the API Worker |
| End of a scan for a screen reader | No announcement | One live region says "The result is ready.", "Scan Failed" or "Scan canceled" | Accessibility |

## Bundle

Measured on 2026-12-02 with `node apps/web/scripts/build-check.ts` in a clean checkout of the pushed head (load average 15 to 37, one build):

| Chunk | Raw | gzip |
| --- | --- | --- |
| Scan route (`_-*.js`) | 69.8 KB | 19.7 KB |
| Radar renderer, lazy after the mount | 6.8 KB | 3.0 KB |
| Shared entry of the app (React, router, shell) | 372.1 KB | 111.3 KB |

The route chunk holds no Effect code (measured: a search for the Effect schema and runtime markers in the chunk finds none). The progress client is the Effect-free client of `@isagentready/scan-progress`. The model types reach the browser as types only.

The server HTML of a completed scan with all checkpoints of the current methodology is about 680 KB (measured on a fixture site), with the dehydrated model. Phoenix sent less HTML, because it rendered the category bodies later.

## Tests

| Test | What it proves |
| --- | --- |
| `packages/scan-page/test/build.test.ts` | The model of each state, the lenses, the comparison, the WebMCP audit site, the bounds of hostile text |
| `apps/api/test/scan-page.test.ts` | The endpoints of each state, a snapshot of another domain, the export, the report request, the limits |
| `apps/web/test/scan-page.test.tsx` | The server HTML of each state, the head, the path forms, the hostile scan |
| `apps/web/test/page-scan-page.test.tsx` | The server HTML of each state of a page scan, the head without the path, the hostile path |
| `apps/web/test/page-scan-live.test.tsx` | The live progress of a page scan, the reload at the end and the focus |
| `test/stack/scan-page.test.ts` | In local workerd and Docker: the form without JavaScript to the result with the progress and the badge, the same with JavaScript in Chromium, a scan that waits for a container with two visitors, a queued scan, failed scans, a canceled scan, a refused URL and a foreign post, a scan under an older methodology |
| `apps/api/test/test-lane.test.ts` | The seed route answers 404 without the switch, and a switch outside a test lane stops the deploy |

The stack tests make no assumption about the start time of a container. Each wait follows the scan state on the progress socket (`scanEnd`, `scanPhase`), with no time limit of its own. A time limit applies only to the reaction of a page in Chromium after the scan reached a state (`PAGE_REACTION_MS`, 60 s), which contains no container start.

The browser tests use `playwright`. The root package has it as a `devDependency` for the stack lane (`test/stack`), and each package with a browser test has its own entry. `playwright` and `playwright-core` have no install scripts, and `allowBuilds` in `pnpm-workspace.yaml` permits only `esbuild` and `workerd`, so `pnpm install` downloads no browser. A machine that runs the stack lane installs Chromium one time with `pnpm exec playwright install chromium`.

## Proof of equal pages

`apps/web/scripts/scan-compare-cases.ts` writes the synthetic scans, a script of the former application stored them in Phoenix, and `scan-compare-seed.ts` stores them in a local stack with `SCAN_PAGE_TEST_SEED=1`. `compare-phoenix.ts --routes=<file>` then compares the two servers. Measured on 2026-12-02 (one run, load average 20 to 40) for the latest pages of a completed, hostile, older, failed (three kinds), canceled, pending and running scan and a domain without a scan, in both locales, and for the Markdown:

| Aspect | Result | Cause of each difference |
| --- | --- | --- |
| Status, head, JSON-LD, links | Equal, except the scan id in the Open Graph image, the snapshot links and the share text | The seeded scans have other ids in D1 |
| Visible text | Equal for the failed and the missing states | Completed: the category bodies and the exports (listed above), the score in the breadcrumb (Phoenix shows it after the socket connects), and the times of the seeded rows. Pending and running: the queue notice and the live region. Canceled: "Scan canceled". |
| Markdown | Equal except the snapshot id | Seeded ids |
| Screenshots, desktop and mobile, light and dark | 0.00 % to 1.2 % different pixels | The radar chart, the breadcrumb score and the active navigation item render on the server in the port; Phoenix draws them after its socket connects. The seeded times. |

The product's own semantics checker (`checkSemantics` of `packages/scanner`) gives the server HTML of the completed page 142 of 160 points, the same as the Phoenix page. Both lose points for a skipped heading level (the `h5` of the recommendation card) and for the dynamic widgets. A keyboard run in Chromium opened the profile lens, a category and a checkpoint row with Enter and Space, and the focus moves to the result heading when a scan completes.

## Test-only switches

One mechanism guards each switch that only a test lane may set: `requireTestLane` in `apps/api/src/config/testLane.ts`. Each lane sets `ALCHEMY_TEST_STAGE`. A deploy that sets a switch without it stops.

| Switch | Effect | Where |
| --- | --- | --- |
| `SCAN_PAGE_TEST_SEED=1` | Adds `POST /internal/test/scans`. `workerRoutes` takes the test routes as a value, and without the switch the route does not exist. `apps/api/test/test-lane.test.ts` proves the 404. | `testRoutesConfig` |
| `D1_MIGRATIONS_DIR` | Applies test rows with known tokens | `ScanServices.ts` |
| `REPLAY_R2_DIR` | Puts the R2 objects of the replay lane in the bucket | `ReplayDocuments.ts` |
| `RENDERING_TEST_HOOKS=1` | Adds the routes that test report rendering | `testHooksConfig` |
| `RENDERING_TEST_FAIL_FIRST_PRINT=1` | Fails the first print when rendering hooks are active | `testHooksConfig` |
| `SCAN_RUNNER_FIXTURES=1` | Enables fixture hosts for the runners and the audit checks | `siteAuditTestConfig` |
| `SITE_AUDIT_STRIPE_API_BASE` | Selects the test Stripe service for site audits | `siteAuditTestConfig` |
| `OUTBOUND_TEST_HOOKS=1` | Adds the test route of the outbound transport | `outboundTestHooksConfig` |
| `TEST_QUOTA_CLOCK_PORT` | Reads the clock of the quota counters from the test machine | `config/quotaClock.ts` |
| `MONITORING_TEST_HOOKS=1`, `MONITORING_TEST_HTTP_BASE`, `MONITORING_ALLOW_HTTP_WEBHOOKS=1` | The switches of the monitoring lane ([monitoring pages](monitoring-pages.md)) | `monitoringWeb/testHooks.ts`, `monitoring/testHttp.ts`, `monitoring/settings.ts` |

## Production settings

Leave `ALCHEMY_TEST_STAGE` and every switch in this table unset in production. The lane-only tuning values (`SCAN_DEADLINE_MS`, `SCAN_NOT_READY_DELAY_MS`, `SCAN_QUEUE_POLL_MS`, `SCAN_RUNNER_CAPACITY`) keep their defaults in production.

## Session cookie

The scan page does not read or set the `iar_session` cookie. A scan from the page counts only in the address buckets of `POST /api/v1/scan` (see "Endpoints"). Only the free tools use the cookie, so it stays in `apps/web/src/server/tools.ts`. When a second unit needs it, it moves to the shell.

## Not done

| Item | Reason | Next step |
| --- | --- | --- |
| The flash after a rescan without JavaScript | The page renders the notice in place instead | None |

The result page and the history load `GET /favicon/:domain`. The route of the rankings unit forwards it to the API Worker, which ports `FaviconCache` with the pinned outbound transport.
