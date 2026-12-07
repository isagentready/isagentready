# Methodology and checkpoint catalog

## Purpose

The checkpoint catalog is the single source of per-checkpoint spec data. All surfaces read checkpoint definitions from it: the REST API, the web pages, and later the MCP server, the CLI and the Agent Skills.

The catalog aligns the checkpoints with the open [agentready.org](https://www.agentready.org/) spec (v2.0, MIT). Each checkpoint has:

- a stable id (`ia.<slug>`) and the legacy id (`4.3`),
- a stage: `find`, `read` or `act`,
- the AR practice ids and the mapping (`full`, `partial` or `none`),
- a strength: `MUST`, `SHOULD`, `MAY`, or `null` for training exposure checks,
- an evidence type: `measured_study`, `scanner_data` or `recommendation`,
- why it matters, references, ordered fix steps and a read-only verify command,
- a lifecycle (introduced, revised, retired, replaced by),
- Dutch texts in `i18n.nl`.

The spec is not the score. `stage`, `strength`, `evidence_type` and `ar_practice_ids` never change a score. Weights, points and score roles stay in `Scoring` and `Methodology`.

## Methodology 2027-01: what the score measures

Version `2027-01` is the methodology of every new scan from the cutover to the TypeScript stack. [methodology-2027-01.md](../architecture/methodology-2027-01.md) lists each decision; the [proposal](../architecture/methodology-proposal.md) gives the evidence.

**What the score means.** The score tells how many of the documented conditions that current AI crawlers, AI search systems and browser agents depend on to reach, read and use a website are met, as one scan observes them. It does not measure or predict citations, traffic or task success.

**What is measured.** Four headline categories:

| Category | Weight | What it checks |
| --- | --- | --- |
| Access and discovery | 35 | robots.txt, AI crawler directives, meta robots, the sitemap and soft-404 hygiene |
| Readable content | 35 | server-rendered content, headings, title, language, semantic structure, alt text, link text, site identity and other structured data, trust pages |
| Interaction | 15 | form labels, autocomplete, keyboard use, button names, aria-hidden and widget state; only when the server HTML has content and the page has interactive elements |
| Agent interfaces | 15 | OpenAPI, its quality and a live check, API errors, a live MCP server and auth metadata; only when the site advertises an API or an MCP server |

A category that does not apply leaves the sum, and the other weights count in proportion. Grades: A from 90, B from 75, C from 60, D from 40, F below 40.

**What is not in the score.** Emerging files and protocols (llms.txt, Markdown negotiation, agent cards and others) show an adoption percentage. Experimental drafts (WebMCP, commerce protocols, NLWeb, DNS-AID) are informational. Browser security headers are a hygiene panel: they protect browsers, and no AI agent documents a use of them. AI usage preferences (training crawler rules, Content-Usage, the shared AI training token, TDMRep, ai.txt) are reported without pass or fail.

**Why a scan can be "not measurable".** When the homepage answers with a bot challenge, a block, an error page, or no page at all, the scanner saw the protection, not the site. The scan then has no score and no grade, and it does not rank. The report shows the access finding and the robots.txt policy. The scanner fetches the homepage one more time before it concludes this.

**Not measured.** When one of our checks does not finish in its time limit, the check is "not measured": it leaves the denominator and never counts as a fail. When not-measured checks hold more than a quarter of the points of a category, the scan is incomplete and gets no grade.

**What changed against 2026-10-30, and why.**

- An access gate replaces the score of a blocked homepage (decision D1).
- Security headers leave the score (D2). Agent interfaces count only when a site advertises one, and a broken advertised interface fails there (D3).
- Five grade bands replace six (D4). The rankings restart with the new version (D5).
- Three merges, so one fact moves one checkpoint: site identity in JSON-LD (2.1 and 2.2), semantic structure and landmarks (3.3 and 3.4), agent auth metadata (5.12 to 5.14). Auth metadata counts only for the origin of the site.
- Six retirements: AGENTS.md, agent content contracts, agents.json, Common Crawl presence, the Web Bot Auth directory, and Content-Usage moves to the usage preferences.
- robots.txt follows the status rules of RFC 9309; a path restriction counts only when it covers the homepage or a page that it links.
- The version holds the points of each checkpoint, and every percentage uses exact arithmetic.

**Earlier versions.** A stored scan keeps its methodology for ever: a scan under `2026-10-30` or earlier is read, scored and shown under its own version, with report contract 3.2. The sections below describe the catalog of those versions.

## Verification scope

A `full` mapping is a direct relation to an AR practice; `partial` is a supporting relation. Neither certifies complete measurement. Every AR practice carries `verification.coverage`, `verification.scope` and `verification.limitations`, with Dutch scope and limitations in `i18n.nl`. The measured coverage remains partial, including when all related checks pass.

`strength` remains compatible with existing clients. `strength_source` distinguishes `agentready` from `isagentready_policy` (or null for information), while `ar_strengths` lists the normative level of each related practice. Local MUST priorities such as HSTS or document titles are not AR MUST requirements. These fields do not affect scores.

Public v3 reports add `ar_assessment`: recorded checks and failed, partial and unverified checkpoint ids for every practice. Its `conformance` and each practice's `verification_status` remain `not_verified`. A failed bonus MUST, including AR-ACT-10, stays visible independently of the headline grade and the `checkpoints=failing` filter. Failure describes the checkpoint measurement, not a definitive violation of the entire practice. A skipped or missing measurement is unverified, including optional practices; it is not a conformance failure.

AR-READ-06 uses only the independent `observed.discovery_links` measurement from `ia.link-headers` (1.9), including on API sites where the checkpoint status can describe API-specific verification. Its check carries `evidence_basis: discovery_links` and the recorded advertised, sampled and verified URLs. Missing observations remain unverified. Other guessed-path resources remain mapping relations and cannot substitute for that measurement.

Evaluate Find, then Read, then Act. Read and Act prerequisites remain unverified because reachable sampled HTML does not prove that the expected answer exists. Act applies to products agents are expected to act on. The scanner does not infer that intent from missing optional surfaces, so `act_applicability` remains `unknown`.

Text volume, docs headings, language markers, pricing amounts and valid JSON-LD do not prove accurate, complete answers or visible-text parity. User-agent probes do not establish access from provider IPs. Guessed discovery paths do not establish incoming links. Authentication metadata, SDK references, checkout markers and WebMCP source do not prove a completed login, a CLI, a payment or an executed task. The per-practice limitations specify these boundaries.

Methodology `2026-10-30` records the checker corrections while preserving independent category weights, score roles and checkpoint maximum points. The same observations score identically under `2026-10-22` and `2026-10-30`; corrected observations can change a newly scanned site's result. Older stored reports keep their score, grade, methodology and measured outcomes. Their additive assessment has `evidence_scope: historical_scan`; it never invents corrected observations. Unknown methodology labels also remain historical evidence, even if definitions fall back to the current catalog.

## Data files

| Path | Content |
|---|---|
| `priv/methodology/checkpoints/<stable-id>.json` | One definition per checkpoint. Retired checkpoints keep their file. |
| `priv/methodology/versions/<version>.json` | The changelog note of one methodology version and `scoring.max_scores` (points per legacy id). |
| `priv/methodology/ar_practices.json` | The 24 practices of the agentready.org spec. |

`Isagentready.Scanning.CheckpointCatalog` loads the files at compile time with `Path.wildcard/1`. It declares each file with `@external_resource`, and `__mix_recompile__?/0` detects a new or a removed file. To add a checkpoint, add a file. No module lists the files.

`CheckpointCatalog.Loader` validates each file. A bad file stops the build. The loader checks:

- the required keys and no unknown keys,
- the enum values of `stage`, `strength`, `evidence_type`, `ar_mapping`, `category` and the reference `kind`,
- a unique `id` and a unique `legacy_id`, and a file name that matches the id,
- AR practice ids that exist in `ar_practices.json`,
- `ar_mapping: none` with empty `ar_practice_ids`, and the AR strength for a full mapping,
- a `verify.command` that starts with `curl`, sends no body and no write method, and uses only the placeholders `{domain}` and `{origin}`. `Loader.write_command?/1` blocks `-d`, `--data*`, `-F`, `--form*`, `-T`, `--upload-file`, `--json` (also in a group of short options such as `-sd`), and `-X` or `--request` with a write method,
- ordered fix steps, and a Dutch text for each step,
- a Dutch text for each human text: `name`, `why`, `fix.summary`, the steps and `verify.expect` of a checkpoint (`i18n.nl.verify_expect`, only when `verify.expect` is set), `name` of an AR practice, and `summary` of a version note.

A version note can only refer to legacy ids that have a file.

### Stable id rule

- Format: `ia.<slug>`, a lowercase kebab slug.
- The slug does not contain the category or the stage.
- A stable id is never used again. A retired checkpoint keeps its file with `lifecycle.retired` set.

### Strength rule

1. When `ar_mapping` is `full`, the strength is the strongest strength of the mapped AR practices.
2. In other cases, the strength comes from the maturity in `Methodology`: `essential` is MUST, `recommended` is SHOULD, `emerging` is MAY.
3. Training exposure checks have no strength (`null`).

`checkpoint_catalog_test.exs` enforces the rule.

### Code languages

`fix.steps[].language` is one of `json`, `html`, `nginx`, `text`, `markdown`, `xml`, `javascript` or `null`. A step with `code_example` needs a language.

## Public API of the module

| Function | Result |
|---|---|
| `list/1` | Active definitions of a version. Options: `stage`, `strength`, `category`, `ar`, `version`, `include_retired`. |
| `fetch/2` | `{:ok, definition}` for a stable or legacy id, or `{:error, :not_found \| :not_in_version \| :unknown_version}`. `:not_in_version` means that the checkpoint came in after the version. |
| `definition/2` | The definition or `nil`. |
| `result/2` | The definition plus the outcome of a scan checkpoint (section "Result shape"). |
| `methodology/1` | The spec document of a version. It has no weights and no points. |
| `scoring/1` | The scoring document: category weights, points, score roles and grade bands. |
| `changelog/0` | One entry per version, newest first, with stable ids. |
| `ar_practices/0` | The AR practices with the catalog checkpoints that map to them. |
| `aggregate/1` | The rates of the latest published benchmark snapshot, or `nil`. |

`Definition.localize/2` returns the Dutch texts of a definition for `nl`. `localize/2` does the same for a changelog entry or an AR practice. Machine surfaces use English and carry the Dutch texts in `i18n.nl`.

The web pages show a label for each raw enum value (`strength`, `stage`, `evidence_type`, `score_role`). The API keeps the raw values.

### Runtime metadata

`Definition.build/2` merges these fields from `Methodology.checkpoint_metadata!/2` for the requested version: `evidence_tier`, `score_role`, `maturity`, `profiles` and `applicability` (`mode`, `surfaces`, `condition`). It also adds `verify.rescan`, `methodology_version` and `detail_url`. Training exposure checks are not in the scoring registry. They get `score_role: "informational"`.

### Result shape

`result/2` accepts a `ScanCheckpoint` struct or a map with atom or string keys.

- `status`, `score`, `max_score` and `applicable` come from the scan checkpoint.
- `failure` is `nil` for `pass` and `skip`.
- `failure.reason_code` is `"unspecified"` until the checker sets a code. `failure.observed` is `%{}` until the checker sets values.
- `failure.message` is the `details` text with the `details_bindings` filled in.
- `failure.expected` comes from the optional `expected` field of the definition.
- `score_impact` and `priority` pass through when the input has them.
- `aggregate` is `nil` when the latest published snapshot has no row.

### Aggregate data

`CheckpointCatalog.Aggregate` reads `stable_checkpoints` from the latest published benchmark report. It joins the rows by legacy id. One query loads all rows, and an ETS table keeps them for 10 minutes. The `Aggregate` process owns the table, and the caller loads the rows. When the rows are stale, one caller reloads them. The other callers get the stale rows until the reload is done. A database error gives no rows and no cache entry. `Benchmarks.publish_report/2` calls `Aggregate.reset_cache/0`. The reset clears only the local node. Other nodes get the new rows when their TTL ends.

Each aggregate has two fail rates:

- `rates["fail"]` divides by `denominator`, which counts all rows. Skipped rows count too, so the rate is low for a conditional checkpoint.
- `applicable_fail_rate` divides fail by pass, partial and fail (`applicable_denominator`). It is `nil` when fewer than 30 rows apply.

The checkpoint page shows `applicable_fail_rate` only, and hides the line when the value is `nil`.

## REST endpoints

All endpoints are in `/api/v2` and return JSON.

| Endpoint | Content | Cache |
|---|---|---|
| `GET /checkpoints` | Definitions with `aggregate`. Filters: `stage`, `strength`, `category`, `ar`, `version`, `include_retired`. | 10 minutes, CDN 1 hour |
| `GET /checkpoints/:id` | One definition with `aggregate`. Accepts a stable or legacy id and `version`. | 10 minutes, CDN 1 hour |
| `GET /methodology` | The spec document of the current version. | 5 minutes, CDN 5 minutes |
| `GET /methodology/changelog` | The changelog. | 5 minutes, CDN 5 minutes |
| `GET /methodology/:version` | The spec document of a version. | 1 hour, CDN 1 day |
| `GET /methodology/:version/scoring` | The scoring document of a version. | 1 hour, CDN 1 day |

The current version and the changelog change when a new version ships, so they get a short cache time. A dated version does not change, so a CDN can keep it for a day.

An unknown id gives 404 `checkpoint_not_found`. A checkpoint that came in after the requested `version` gives 404 `checkpoint_not_in_version`. An unknown version gives 404 `unknown_methodology_version`. An invalid `stage` or `strength` gives 400 `invalid_filter`. The errors use the problem details format of `ProblemController`.

## Web pages

- `/:locale/methodology`: the version, the three stages, and these disclosures, all collapsed by default:
  - the checkpoint lists in stage tabs,
  - the strength and evidence legend,
  - the AR practices,
  - one "Version history" disclosure with one entry per version inside it (anchor `#changelog`),
  - the scoring policy with the weights and the grade bands (anchor `#scoring`).
- `/:locale/methodology/checkpoints/:id`: the badges, the fail rate with the benchmark version, why it matters, the fix steps, the verify commands, and a collapsed "Details" disclosure with the mapping, the lifecycle and the references.

A legacy id in the URL redirects to the stable id URL. An unknown id gives 404. The strings are in the gettext domain `methodology`. The sitemap lists both pages for each active checkpoint.

## Versioning

- The version notes come from `Methodology` `@updates`. A test checks that the notes match `Methodology.updates_between/2`, and that the notes cover `Methodology.supported_versions/0`.
- A new methodology version needs a new file in `priv/methodology/versions/` with `scoring.max_scores` for the new and changed checkpoints. A version without a value for a checkpoint uses the value of the newest older version.
- The checkers hold the real points inline. `scoring.max_scores` is a copy, because the points of an older version are not in the code any more. `ScoringParityTest` runs the checkers on a fixed page and compares the points of each checkpoint that applies with the scoring document of the current version. A checkpoint that skips on that page has `max_score` 0, so the test cannot compare it.
- When agentready.org publishes a new spec, update `ar_practices.json` and add a changelog entry. The scoring can stay the same.

## Edge cases

- Retired checkpoints resolve through `fetch/2`, so old reports keep working. `list/1` hides them unless `include_retired: true`.
- Diagnostic ids (`1.error`) have no definition. `result/2` returns `nil` for them.
- `ar_practices.json` can list planned checkpoint ids for AR-ACT-05, AR-ACT-06, AR-ACT-09 and AR-ACT-10. `ar_practices/0` returns only ids that have a file.
