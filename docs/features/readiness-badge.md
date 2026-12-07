# Readiness badge and CI check

## Purpose

Developers can show their AI readiness grade in a README.
Developers can also stop a deploy when the readiness of their site drops.

## Modules

```text
lib/isagentready/scanning.ex                         # get_ranked_badge/1
lib/isagentready_web/badge_svg.ex                    # SVG rendering
lib/isagentready_web/controllers/badge_controller.ex # GET /badge/:domain.svg
lib/isagentready/rate_limit.ex                       # check_badge/1 bucket
lib/isagentready_web/plugs/rate_limiter.ex           # badge bucket for /badge/
lib/isagentready_web/live/scan_live.ex               # readiness_badge/1 disclosure
lib/isagentready_web/live/developer_live.ex          # CI workflow snippet
lib/isagentready_web/components/design_system/features.ex # result_disclosure/1
```

## Badge flow

1. A README embeds `https://isagentready.com/badge/example.com.svg`.
2. The rate limiter checks the badge bucket for the client IP.
3. The controller removes the `.svg` extension.
4. `Scanning.get_ranked_badge/1` normalizes the domain like the scan routes.
   It removes the scheme, the `www.` prefix and the letter case.
5. The context reads only `websites.latest_ranked_overall_score`.
   The letter grade comes from `Scoring.letter_grade/1`.
6. `BadgeSVG.render/3` draws a dark "AI-ready" label and a colored value, for example "A+ 99".
   The label color comes from `ReportHTML.ink_hex/0`.
7. The value color comes from `ReportHTML.score_text_hex/1`.
   That helper uses the same bands as `score_color/1`: 70 and up, 40 and up, below 40.

## Embed flow

1. The reader opens a completed scan on the latest scan page.
   The disclosure shows only when the website has a ranked headline.
   The scan page loads this once, together with the scan.
2. The "Add this badge to your README" disclosure shows a badge preview.
3. The disclosure gives a Markdown snippet and an HTML snippet.
   Each code block has a copy button.
4. Both snippets link the badge to the canonical scan page in the current locale.

## CI flow

1. The developer creates a monitored site and a policy through the monitoring API.
2. The developer stores the management token as the secret `ISAGENTREADY_TOKEN`.
3. The developer stores the site ID as the secret `ISAGENTREADY_SITE_ID`.
4. The developer pastes the `readiness` job into the workflow that deploys the site.
   The job goes next to the existing deploy job.
5. The job calls `GET /api/v1/monitoring/sites/:site_id/status` with a bearer token.
6. The job maps the HTTP status:
   - 200: the policy passed, and the job passes.
   - 202: the next scan is pending, and the job passes with a notice.
   - 412: the policy failed, and the job fails.
   - Any other status: the job fails.
7. The deploy job gets `needs: readiness`, so it does not start when the check fails.
   GitHub Actions resolves `needs` only between jobs in one workflow file.
   A separate workflow file cannot stop a deploy job in another file.

## Decisions

- The badge reads the ranked headline, not the latest scan.
  This keeps the badge equal to the public rankings.
- The badge has no locale. The label is a fixed English product term.
- A ranked badge has `cache-control: public, max-age=3600`.
- A "not scanned" badge has `cache-control: public, max-age=300`.
  A new first scan then shows in a README within five minutes.
- Each badge has a strong ETag.
  A request with a matching `If-None-Match` gets 304.
- The badge has its own per-IP bucket, `badge_per_ip_per_hour` (default 3000).
  GitHub serves README images through its camo proxy, which uses few egress IPs.
  The API bucket of 100 requests per hour would break badges in many READMEs.
  The badge query is one indexed lookup, so the larger limit is cheap.
- The badge route is outside the locale scope, like `/og/scan/:domain`.
- The SVG escapes all text and has a `<title>` and an `aria-label`.
- The repository has no `ranking_letter_grade` column.
  The grade is derived from the materialized score, which is the same rule the scorer uses.
- The CI snippet lives on the developer page.
  The monitoring UI does not show the management token, so the page refers to the secret only.
- The badge embed is not offered on immutable snapshots or on the WebMCP audit site.

## Edge cases

- Unknown domain: the badge shows a grey "not scanned" value.
- Known domain without a ranked scan: the badge shows "not scanned".
- Path without the `.svg` extension: 404.
- Path without a readable host, such as `/badge/.svg`: 404.
- A new ranked scan can take up to one hour to show, because of the cache lifetime.
- Too many requests from one IP: 429 with `retry-after` and a grey "rate limited" SVG.
  An image consumer gets an image, not JSON. The response has `cache-control: no-store`.
- A completed scan without a ranked headline, such as a blocked scan: the scan page does not offer the badge.
