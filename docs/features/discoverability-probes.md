# Discoverability probe runner

## Purpose

A site owner can run the official discoverability probes against an AI assistant.
The owner uses their own provider API key.
The results go to their monitored site as an observation import.
IsAgentReady does not call AI providers and does not pay for AI calls.

The import itself is described in `scanner-specification.md` (External discoverability observations) and in `design-decisions.md` (Discoverability observations).

## Parts

- `GET /api/v1/discoverability/probe-set` is a public, read-only endpoint.
  It returns the probe set version, the SHA-256 hash, the probes, the site prompt template, the allowed statuses and evidence sources, the import limits and the import path.
  `Isagentready.Discoverability.probe_set_manifest/0` builds the body.
  The `/api` rate limit applies.
- `/tools/discoverability-probe.mjs` is a static Node.js 20+ ES module without dependencies.
  The source is `priv/static/tools/discoverability-probe.mjs`.
  `tools` is in `IsagentreadyWeb.static_paths/0`.
- The developer page (`/:locale/developers`) has a "Run discoverability probes" section with the commands in English and Dutch.

## Flow

1. The owner downloads the script.
2. The owner sets these environment variables:
   - `ISAGENTREADY_SITE_ID` and `ISAGENTREADY_TOKEN` (the monitoring management token).
   - `PROVIDER` (`anthropic` or `openai`).
   - `MODEL`. There is no default. The owner picks the model.
   - `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`.
   - Optional: `LOCALE` and `ISAGENTREADY_BASE_URL`.
   The developer page reads the key and the token with `read -rs`.
   This keeps them out of the shell history and the process list.
3. The script reads the probe set and the monitored site (for the domain and the locale).
4. For each probe, the script sends one prompt to the provider.
   The prompt is `site_prompt_template` with `{prompt}` and `{domain}` filled in.
5. The script extracts URLs from each answer and classifies the answer.
6. The script prints a short summary.
7. With `--dry-run`, the script prints the payload and stops.
   Without it, the script posts the payload to the import endpoint.
8. When every probe failed, the script sends nothing.
   It prints the first error and exits with code 1.

## Classification

- `found`: the answer has a URL on the site domain.
  `www.` is ignored.
  Subdomains count only when the probe has `allow_subdomains`.
  `position` is the 1-based place of that URL among all URLs in the answer.
- `found` without a citation: only for probes without `same_site_citation_required`, when the answer names the domain.
  The domain must be a whole host token.
  `notexample.com` and `example.com.evil.net` do not count for `example.com`.
- `not_found`: no match.
- `ambiguous`: the provider returned an empty answer.
- `error`: the provider call failed. The evidence holds a short error text.

All observations use `evidence_source: "provider_response"`, because the URLs come from the answer text.

## Decisions

- The import payload has no probe set fields at the top level, because the import rejects unknown keys.
  The script puts `probe_set_version`, `probe_set_hash`, the runner name, the runner version and the domain in `provenance`.
  The server stamps its own registry version and hash on the batch.
- The site prompt template lives on the server, outside the probe set hash.
  The import stores only the hash of the registry prompt, so the template does not change the hash.
- The script redacts credential-like text in answers before it builds the payload.
  It uses the same patterns as the server secret screen.
  Without this, one stray `api_key: ...` in an answer would reject the whole batch.
- The script drops URLs with user info or credential-like query parameters.
  It also drops a URL when the secret screen matches any part of it, the path included.
  The server screens every string, so one URL such as `/sk-learn-integration` would otherwise reject the whole batch.
- The script never logs the provider key or the management token.
  Error text has both values replaced with `[redacted]`.
- The script asks the provider without web search tools.
  The result shows what the model knows, not a live search.
- `buildObservationPayload` is a pure exported function.
  `assets/scripts/discoverability-probe.test.mjs` checks it against `assets/scripts/fixtures/discoverability_probe_runner_payload.json`.
  `test/isagentready/discoverability/probe_runner_payload_test.exs` imports the same fixture.
  Run the Node test with `UPDATE_FIXTURES=1` to write the fixture again after a deliberate format change.
- The Node test reads the probe set from `assets/scripts/fixtures/discoverability_probe_set.json` (inside `assets/`, because the release image runs the asset tests and has no `test/` directory).
  The controller test checks that fixture against the live probe set response.
  A change to a probe flag without a fixture update fails that test.
  Run the controller test with `UPDATE_FIXTURES=1` to write the fixture again.

## Edge cases

- A missing variable or an unknown provider stops the script with a list of what is missing.
- A failed probe call does not stop the run. The probe gets `status: "error"`.
- Provider calls time out after 120 seconds. A timeout gives the probe `status: "error"`.
- Calls to IsAgentReady time out after 30 seconds. A timeout stops the run.
- Each run makes a new `request_id` and new timestamps, so each run creates a new batch.
- Results are experimental. They do not count toward any score and do not prove a cause.
