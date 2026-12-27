# Observability of the TypeScript stack

Workers Observability replaces Sentry for the TypeScript stack (decision of 2026-12-03).

`apps/api/src/config/observability.ts` holds the settings. `alchemy.run.ts` applies them.

## Settings

| Unit | Workers Logs | Invocation logs | Traces | Workers Issues | Head sampling rate |
| --- | --- | --- | --- | --- | --- |
| API Worker | on | on (query string removed) | on (query string removed) | on | 1 |
| Website Worker | on | off | off | on | 1 |
| Scan, tool, audit and outbound runners (containers) | on | | | | all lines |

- The head sampling rate is 1, because the volume is about 50 scans per day. Lower `HEAD_SAMPLING_RATE` in `apps/api/src/config/observability.ts` when the ingestion approaches the included 50 GB per month (see [Cost](#cost)).
- The Website Worker keeps no invocation log and no trace. Cloudflare stores the request URL in both (the message of the invocation log, `url.full` and `url.path` of the fetch span). The URL of a report download, an e-mail verification, a monitoring access link and a site audit access link holds a token.
- Both Workers set `redactQueryString`: Cloudflare removes the query string of each request URL in logs and traces.
- The API Worker receives no token in a URL. The Website Worker sends the report download token in the `x-report-download-token` header (`apps/api/src/RenderRoutes.ts`).
- The invocation logs hold the request headers. Cloudflare redacts the value of `cookie`, `set-cookie` and each header with `auth`, `jwt`, `key`, `secret` or `token` in its name. Give a header that carries a token or a session one of these words, for example `x-monitoring-session-token`. [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)

## Alerts

With `OBSERVABILITY_ALERT_EMAIL` set, `alchemy.run.ts` creates two resources:

1. A notification policy of the alert type `workers_observability_real_time_issue`, with e-mail to that address.
2. One Workers Issues automation for each Worker of the stage (the API and the Website Worker) that notifies the policy after 1 occurrence.

Without the address, for example in local development and in the stack lane, the stack creates no alert. The address comes from 1Password (`.env.production`). It is not in the repository.

## What a log line may hold

A log line never holds a secret, a token, an e-mail address or a query string. The rules:

- The request log of the API Worker writes the method and the path after `redactPath` (`apps/api/src/http/frame/privacy.ts`). The path of a signed token keeps only its route prefix.
- The scanner writes the scheme, the host and the path of a scanned URL, without the query, the fragment and the user info (`logUrl` in `packages/scanner/src/scanner.ts`). For a page scan it writes the scan id and the domain, not the path (`logTarget`).
- The API Worker writes `MCP call refused` when a limit refuses `scan_website`, `compare_websites` or `scan_page`. The line holds the `tool` and the `bucket` (`burst`, `hourly` or `domain`), not the client address or the domain.
- An error annotation holds a tag or a reason code, not the error message of a dependency. For an Effect `Cause`, spread `causeLogFields(cause)` from `apps/api/src/http/frame/defect.ts`. The oxlint rule `isagentready/no-raw-cause-log` rejects raw `cause` log annotations.
- A secret error names the secret, never its value (`packages/monitoring/src/Secrets.ts`).
- Fallow Cloud runtime telemetry (`apps/api/src/config/apiCoverage.ts` and `apps/scan-runner/src/fallowCloud/runnerCoverage.ts`) sends function counts, runner branch block ranges, sanitized error groups (free-text messages replaced with the error type), and normalized API route patterns with 5xx counts. Unknown API paths are dropped so probe traffic and dynamic parameters never leave the Worker.

Tests: `packages/scanner/test/scanner.test.ts` ("writes no query string"), `apps/web/test/rendering.test.tsx` (the token is not in the URL), `apps/api/test/frame-parts.test.ts`, `apps/api/test/defect.test.ts`, `apps/api/test/site-audit-routes.test.ts` and `tooling/oxlint/test/no-raw-cause-log.test.ts`.

## Cost

Source: Cloudflare Observability pricing, <https://developers.cloudflare.com/observability/pricing/>, page date 2026-11-11, read on 2026-12-03. The pricing applies from 2026-12-01.

| Allowance or rate | Workers Paid |
| --- | --- |
| Included ingestion | 50 GB per billing cycle |
| Included storage | 10 GB-month per billing cycle (seven days of retention) |
| Extra ingestion | $0.25 per GB |
| Extra storage | $0.10 per GB-month |

Storage is about ingestion × 7 / 30 GB-month. The storage allowance covers about 43 GB of ingestion. Workers Logs, Workers traces, container logs and Issues share the allowances.

The settings come from an estimate with the measured event volume of the preview stage.
