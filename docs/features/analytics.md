# Browser analytics

PostHog measures consented public visits and the home, blog and About page scan funnel. It is disabled without a valid public project token. WebMCP Audit does not inherit the IsAgentReady project.

Set `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST=https://eu.i.posthog.com` in production. The token is the public ingestion token, never a personal API key. Nonproduction remains disabled unless `POSTHOG_TEST_ENABLED=true`; use a separate test project for that override.

The TypeScript stack reads the same two values from the stage environment (`POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST`, declared in `.env.schema`). The web Worker binds them as plain text (`apps/web/src/shell/analytics-bindings.ts`), and `apps/web/src/shell/config.ts` validates the token prefix and allowed host. A preview stage sets neither value, so it has no analytics, no PostHog meta tags, and no consent controls.

Before activation, select the EU region, set IP data capture to **discard**, verify the project's retention and free usage limit, and leave session replay, autocapture and person profiles disabled. No SDK or recording script is loaded. The native client sends explicit events through PostHog's public Capture API.

The bilingual consent controls offer equal allow/decline buttons. The preference expires after 180 days. Analytics settings lets visitors withdraw permission. It opens the banner and moves the keyboard focus to it. After a choice, the focus goes back to the settings button. Do Not Track, Global Privacy Control and inaccessible storage suppress capture. Withdrawal removes this tab's analytics session and scan correlation.

Events:

| Event | Meaning |
| --- | --- |
| `$pageview` | A public page view, including client navigation, with a sanitized route. The layout takes the page from the route on screen, so the page view follows that route. A not-found page sends no page view. |
| `Scan requested` | An accepted home, blog or About submission; `result` is `created`, `active` or `cooldown` |
| `Scan completed viewed` | The requesting tab views its correlated completed scan |
| `Scan failed viewed` | The requesting tab views its correlated failed or canceled scan |
| `snippet_copied` | A visitor clicked a copy button of a code snippet, a command or a link on a public page. The event leaves on the click, also when the clipboard write fails |
| `install_tab_selected` | A visitor chose a tool in a row of the install card |

Direct report visits do not complete the funnel. Correlation expires after 30 minutes; navigation/reconnect repeats are deduplicated. Scan and request IDs stay in tab storage and are never sent to PostHog. Events exclude scanned domains, form values, query strings, hashes and private audit, monitoring or workspace routes. Only recognized referral services are attributed; unknown sources become `other`.

Anonymous session UUIDs are stored per tab and rotate after inactivity or 24 hours. Visitor totals therefore describe anonymous visits, not people deduplicated across sessions. No historical funnel can be recovered from backend scan totals.

Verify ingestion in PostHog after deployment. An HTTP success from the Capture endpoint does not prove a valid token or stored event. Create a funnel from requested to completed viewed, broken down by `origin_type`, `blog_slug`, `locale`, `traffic_source` and `$device_type`.

### Usage events

The usage events show which snippets and install tools visitors use. The maintainers use them to choose the install card tabs.

- `snippet_copied` has the properties `snippet`, `row` (only in the install card), `$pathname` and `locale`.
- `install_tab_selected` has the properties `tool`, `row`, `$pathname` and `locale`.
- `row` is `scan` or `fix`. `snippet` and `tool` are fixed slugs, for example `code-json`, `cli-install`, `report-prompt` or `codex`. A slug has no dot, so a host name or an IP address cannot pass.

The design system dispatches the DOM events `iar:snippet-copied` and `iar:install-tab-selected` (`packages/ui/src/lib/usage-events.ts`). `CopyButton` dispatches the copy event on the click, before the clipboard write, but only when it has a `snippet` id. Thus the event has the consent state and the tool of the click. `CodeBlock`, `CommandBlock` and `ShareButtons` set an id. The prompt copy of a public report sends `report-prompt`. A copy button without an id dispatches nothing, so private text (for example a monitoring token) stays silent. The platform tabs dispatch the tab event when a click or a key press inside a `data-install-row` element changes the tab. A click on the current tab, a restored choice and a synced choice dispatch nothing.

The analytics client (`apps/web/src/client/analytics.ts`) listens for both events on the document. It sends an event only with consent and only on a public page, through the same capture path as the pageview. `$pathname` is the page that the visitor sees: during a navigation, the client keeps the old page until the new route has loaded. Without consent, the client sends nothing and keeps nothing for later. The client drops a value that is not a short lowercase slug, so no copied text, URL, query or scanned domain reaches PostHog.

The privacy statement (`apps/web/src/pages/page-copy.json`, `en` and `nl`) names the copy clicks and the install card choices. Change it together with this list.

### Browser runtime coverage (Fallow Cloud)

Browser runtime coverage is off by default so production visitors do not download instrumentation counters outside a measurement window. To run a timed measurement window (for example one week per release), set `FALLOW_BROWSER_COVERAGE=true` (or `1`) alongside `FALLOW_BROWSER_INGEST_KEY` (prefix `fallow_pub_k1_`) and `FALLOW_COMMIT_SHA`, then unset or remove `FALLOW_BROWSER_COVERAGE` and deploy again when the window ends.

When enabled, the client build of `apps/web` instruments workspace client modules with `@fallow-cli/beacon/coverage-plugin` and emits hidden source maps excluded from Cloudflare Workers Assets via `.assetsignore`. The deploy tool includes browser modules in the Fallow Cloud inventory and uploads the hidden client source maps. The web Worker adds the Fallow Cloud ingest origin to `connect-src` and sends `Document-Policy: js-profiling`. When `FALLOW_BROWSER_COVERAGE` is unset or off, the client build stays uninstrumented, the deploy tool skips browser inventory and source-map uploads, and the web Worker omits the Fallow Cloud `connect-src` entry and `Document-Policy: js-profiling`.

The browser client (`apps/web/src/client/browser-coverage.ts`) loads lazily only after the visitor grants updated analytics consent (version 2) and is sampled once per session (10% of consented sessions) before installing any hooks. It stops immediately and drops any in-flight or teardown flushes when consent is withdrawn, expires, or is cleared, when Do Not Track or Global Privacy Control is set, or on private lead and monitoring token routes (including client-side navigation). Opting in after an unconsented or disabled interval resets coverage, script chunk, and buffered performance baselines. It uses memory-only budget state (no browser storage), strips free-text error messages and non-asset stack frames, and collects function coverage, branch ranges, loaded script chunk paths, client error groups with breakdown, Chromium Long Animation Frames, and Chromium JS Self-Profiling windows (`runtimeSurface: "browser"`). No cookies, page URLs, query strings, form values, or scanned domains are sent.
