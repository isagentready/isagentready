# Browser analytics

PostHog measures consented public visits and the home, blog and About page scan funnel. It is disabled without a valid public project token. WebMCP Audit does not inherit the IsAgentReady project.

Set `POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST=https://eu.i.posthog.com` in production. The token is the public ingestion token, never a personal API key. Nonproduction remains disabled unless `POSTHOG_TEST_ENABLED=true`; use a separate test project for that override.

The TypeScript stack reads the same two values from the stage environment (`POSTHOG_PROJECT_TOKEN` and `POSTHOG_HOST`, declared in `.env.schema`). The web Worker binds them as plain text (`apps/web/src/shell/analytics-bindings.ts`), and `apps/web/src/shell/config.ts` validates the token prefix and allowed host. A preview stage sets neither value, so it has no analytics, no PostHog meta tags, and no consent controls.

Before activation, select the EU region, set IP data capture to **discard**, verify the project's retention and free usage limit, and leave session replay, autocapture and person profiles disabled. No SDK or recording script is loaded. The native client sends explicit events through PostHog's public Capture API.

The bilingual consent controls offer equal allow/decline buttons. The preference expires after 180 days. Analytics settings lets visitors withdraw permission. Do Not Track, Global Privacy Control and inaccessible storage suppress capture. Withdrawal removes this tab's analytics session and scan correlation.

Events:

| Event | Meaning |
| --- | --- |
| `$pageview` | A public page view, including LiveView navigation, with a sanitized route |
| `Scan requested` | An accepted home, blog or About submission; `result` is `created`, `active` or `cooldown` |
| `Scan completed viewed` | The requesting tab views its correlated completed scan |
| `Scan failed viewed` | The requesting tab views its correlated failed or canceled scan |

Direct report visits do not complete the funnel. Correlation expires after 30 minutes; navigation/reconnect repeats are deduplicated. Scan and request IDs stay in tab storage and are never sent to PostHog. Events exclude scanned domains, form values, query strings, hashes and private audit, monitoring or workspace routes. Only recognized referral services are attributed; unknown sources become `other`.

Anonymous session UUIDs are stored per tab and rotate after inactivity or 24 hours. Visitor totals therefore describe anonymous visits, not people deduplicated across sessions. No historical funnel can be recovered from backend scan totals.

Verify ingestion in PostHog after deployment. An HTTP success from the Capture endpoint does not prove a valid token or stored event. Create a funnel from requested to completed viewed, broken down by `origin_type`, `blog_slug`, `locale`, `traffic_source` and `$device_type`.
