# Readiness badge and CI check

## Purpose

Developers can show their AI readiness grade in a README.
Developers can also stop a deploy when the readiness of their site drops.

## Modules

| Path | Role |
|---|---|
| `packages/db/src/Rankings.ts` | `badge`: the ranked result of a domain. |
| `apps/api/src/badge/badgeRoute.ts` | `GET /badge/:domain.svg`: status, cache headers and ETag. |
| `apps/api/src/badge/badgeSvg.ts` | The SVG. |
| `apps/api/src/http/frame/rateLimit.ts` | The badge bucket for `/badge/`. |
| `apps/web/src/routes/badge/$domain.ts` | The website route that forwards to the API Worker. |
| `apps/web/src/pages/scan/next-steps.tsx` | The badge snippets on the scan page. |
| `apps/web/src/routes/$locale/developers.tsx` | The CI setup steps and the workflow on the developer page. |

## Badge flow

1. A README embeds `https://isagentready.com/badge/example.com.svg`.
2. The rate limiter checks the badge bucket for the client IP.
3. The route removes the `.svg` extension.
4. The route normalizes the domain like the scan routes.
   It removes the scheme, the `www.` prefix and the letter case.
5. The route reads the ranked score and the grade of the website.
6. `rankedBadge` draws a dark "AI-ready" label and a colored value, for example "D 52".
7. The value color uses the color bands of the methodology: 75 and up, 60 to 74, and below 60.

## Embed flow

1. The reader opens a completed scan on the latest scan page.
   The disclosure shows only when the website has a ranked headline.
   The scan page loads this once, together with the scan.
2. The "Add this badge to your README" disclosure shows a badge preview.
3. The disclosure gives a Markdown snippet and an HTML snippet.
   Each code block has a copy button.
4. Both snippets link the badge to the canonical scan page in the current locale.

## CI flow

The developer sets up monitoring one time. After that, the CI job reads only the status.

### Set up monitoring

The commands need `curl`, `jq` and `uuidgen`.

1. Create a monitored site. The API shows the management token one time only.

   ```bash
   export API=https://isagentready.com/api/v1
   curl --fail-with-body --silent --show-error --output site.json \
     --header "Content-Type: application/json" \
     --data '{"url": "https://example.com"}' \
     "$API/monitoring/sites"
   export ISAGENTREADY_TOKEN=$(jq -r .management_token site.json)
   export ISAGENTREADY_SITE_ID=$(jq -r .site.id site.json)
   jq -r '.proof_url, .challenge' site.json
   ```

2. Publish the challenge as the full content of the file at the proof URL.
   Serve the file as `text/plain`, without a redirect.
3. Ask for the ownership check. The API answers with HTTP 202 and does the check in the background.

   ```bash
   curl --fail-with-body --request POST \
     --header "Authorization: Bearer $ISAGENTREADY_TOKEN" \
     "$API/monitoring/sites/$ISAGENTREADY_SITE_ID/verify"
   ```

   Before the check passes, `GET /monitoring/sites/{site_id}` gives HTTP 404. After that, it gives the site with the status `verified`.

4. Scan the site. The second command sets `SCAN_ID` only after the scan is complete.
   Before that, it fails. Run it again until it passes.

   ```bash
   curl --fail-with-body --header "Content-Type: application/json" \
     --data '{"url": "https://example.com"}' "$API/scan"
   SCAN_ID=$(curl --fail-with-body --silent "$API/scan/example.com" |
     jq -er 'select(.status == "completed") | .id') && export SCAN_ID
   ```

5. Create a policy with this scan as the baseline.

   ```bash
   jq -n --arg request "$(uuidgen)" --arg scan "$SCAN_ID" '{
     request_id: $request,
     schema_version: "1",
     profile: "stable_core",
     baseline_scan_id: $scan,
     required_checks: [{id: "1.1", minimum_status: "pass"}]
   }' | curl --fail-with-body --data @- \
     --header "Content-Type: application/json" \
     --header "Authorization: Bearer $ISAGENTREADY_TOKEN" \
     "$API/monitoring/sites/$ISAGENTREADY_SITE_ID/policies"
   ```

   - The policy fails only when a required check is below its `minimum_status`. A lower score alone does not fail it. A policy with an empty `required_checks` list never fails.
   - `profile` selects the score that the result compares. `stable_core` is the overall score. The baseline scan must have this score.
   - Each other profile must be applicable in the baseline scan. If it is not, the API answers with HTTP 422.
   - Each `id` in `required_checks` is the legacy ID of a checkpoint, for example `1.1`. The API does not accept the stable ID of such a checkpoint, for example `ia.robots-txt`. A checkpoint that is new in methodology `2027-01` has only a stable ID, for example `ia.semantic-structure`.
   - With `stable_core`, a required check must be a core checkpoint that the baseline scan did not skip. Under `2027-01`, these are the checkpoints that give the score, the access gate and the web security checkpoints. With another profile, it must be a checkpoint of that profile. The methodology of the baseline scan must have the checkpoint.

6. Set the schedule. This step needs a policy. The first monitoring scan then starts.

   ```bash
   curl --fail-with-body --request PATCH --data '{"schedule": "daily"}' \
     --header "Content-Type: application/json" \
     --header "Authorization: Bearer $ISAGENTREADY_TOKEN" \
     "$API/monitoring/sites/$ISAGENTREADY_SITE_ID"
   ```

### Add the job

1. The developer stores the management token as the secret `ISAGENTREADY_TOKEN`.
2. The developer stores the site ID as the secret `ISAGENTREADY_SITE_ID`.
3. The developer pastes the `readiness` job into the workflow that deploys the site.
   The job goes next to the existing deploy job.
4. The job calls `GET /api/v1/monitoring/sites/:site_id/status` with a bearer token.
5. The job maps the HTTP status:
   - 200: no required check failed, and the job passes. A scan with a score and a new methodology version also gives 200, because the two scans are not comparable.
   - 202: the next scan is pending, and the job passes with a notice.
   - 412: a required check is below its minimum status, and the job fails.
   - Any other status: the job fails. The status is 404 before the first monitoring scan, and 503 when the latest scan failed or has no score.
6. The deploy job gets `needs: readiness`, so it does not start when the check fails.
   GitHub Actions resolves `needs` only between jobs in one workflow file.
   A separate workflow file cannot stop a deploy job in another file.

[Monitoring](monitoring.md#webhook-channels) describes how to get an alert at a webhook.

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
- A website whose latest result has no score: the badge shows "not measurable", "incomplete" or "score unavailable" in grey.
- A completed scan without a ranked headline, such as a blocked scan: the scan page does not offer the badge.
