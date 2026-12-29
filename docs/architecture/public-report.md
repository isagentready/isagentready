# Public report and result contract

Status: in production. First version: 2026-12-02. "Phoenix", "Elixir" and "Oban" name the former application and its parts. Its files (for example `lib/isagentready/...` and `*.exs`) are not in this repository.

The public report is the versioned shape of a scan result. The API, the MCP server, the A2A endpoint, the scan page, the Markdown export, the PDF report and the compare page read it. Outside consumers depend on it, so the port keeps contract version 3.2 byte for byte. Contract version 4.0 describes the results of methodology `2027-01`.

Labels in this document: "measured" is a value from a run of a command on this branch. "Inferred" is a conclusion from measured values.

## Package

`packages/report` imports `effect` and `@isagentready/scanner` (through its subpath exports) and nothing else. It does no I/O, uses no Node built-in module or global (a lint rule enforces this for `src`), and imports no Workers API. Its own fallow zone `report` may import the zone `scanner` only.

| Module | Elixir source | Exports |
| --- | --- | --- |
| `stored-scan.ts` | `Scan`, `ScanCategory`, `ScanCheckpoint` | `StoredScan` (Schema), `decodeStoredScan`, `StoredScanInvalid` |
| `schema.ts` | `PublicReport.output_schema_v2/0`, `output_schema_v3/0`, `PublicReport.ContractSchema` | `ReportV2`, `ReportV3`, `CheckpointDefinition`, `CheckpointResult`, `CheckpointList`, `MethodologyDocument`, `ScoringDocument`, `ChangelogDocument`, `CheckpointStats`, `contractVersion` |
| `json-schema.ts` | the hand-written JSON Schemas, `OpenApiContract.to_openapi/1` | `jsonSchemaOf`, `jsonSchemaDocument`, `toOpenApi` |
| `openapi.ts` | `OpenApiContract.scan_result_schema/0`, `put_schemas/1` of `mix isagentready.openapi` | `scanResultOpenApi`, `contractComponents` |
| `build.ts` | `PublicReport` | `makeReportBuilder`, `methodologyLabel` |
| `contract.ts` | `PublicReport.Contract`, `PublicReport.PracticeEvidence` | `enrich`, `onlyFailing`, `definitionVersion`, `specAlignment`, `isFailing` |
| `routes.ts` | `PublicScanRoutes`, the domain rules of `Contract` | `normalizeDomain`, `latestPath`, `snapshotPath`, `validateDomain`, `domainPattern`, `fillVerify`, `verifyDomain`, `Locale` |
| `markdown.ts` | `PublicReport.Markdown` | `renderMarkdown` |
| `markdown-v4.ts` | none (new) | `renderMarkdownV4` |
| `profiles-2027-01.ts` | none | `profileOf202701`: the 3.2 fields of a purpose profile of a scan under `2027-01` |
| `prompt.ts` | `PublicReport.Prompt` | `buildPrompt`, `buildPromptV4`, `isRecommended` |
| `diff.ts` | `PublicReport.Diff`, `Comparison.build/2` | `compareScans`, `buildComparison` |
| `presenter.ts` | `ResultPresenter` | `present` |
| `checkpoint-query.ts` | `PublicReport.CheckpointQuery` | `listCheckpoints`, `getCheckpoint`, `methodologyDocument`, `checkpointStats`, `CheckpointQueryFailed` |
| `next/report-v4.ts` | none (new) | `ReportV4`, `RankingRowV4` and their parts |
| `parts-v4.ts` | none (new) | The checkpoints, panels and issues that a site report and a page report share |
| `page/page-report.ts`, `page/build.ts` | none (new) | `PageReport`, `buildPageReport`: the report of a page scan. See [page-scans.md](page-scans.md) |
| `page/stored-page-scan.ts` | none (new) | `StoredPageScan`, `decodeStoredPageScan`, `StoredPageScanInvalid` |

`taxonomy.ex` already lives in the scanner (`@isagentready/scanner/taxonomy`). The report reads the category labels from it. `IsagentreadyWeb.Mcp.Scorecard` is a static HTML resource that renders every value with `textContent`; it belongs to the MCP route of the Worker and has no report logic to port.

## Functions that the Worker and the pages call

The caller makes one builder at start-up:

```ts
const builder = makeReportBuilder({
  texts, // ReportTexts: the converted Gettext catalogs (scanner, methodology, default)
  catalog: makeCheckpointCatalog({ host, aggregate }), // from @isagentready/scanner/checkpoint-catalog
});
```

| Caller | Function | Elixir call site |
| --- | --- | --- |
| `GET /api/v1/scan/{domain}`, MCP `get_scan_results`, A2A scan artifact | `builder.buildV3(scan, domain, { locale, checkpoints, includeContract })` | `build_v3/3` |
| Immutable snapshot pages and their API | `builder.buildV3`, `builder.buildV2`. Elixir left the browser evidence out of a snapshot; without the browser probe the two builds are the same. | `build_snapshot_v3/3`, `build_snapshot_v2/3` |
| Interactive scan page | `builder.buildV2`, then `present(report, { sourceCategories })` | `build_v2/3`, `ResultPresenter.present/2` |
| `Accept: text/markdown` and `?export=markdown` on the scan page | `renderMarkdownV4(report)` (`2027-01`), `renderMarkdown(report)` (older) | `Markdown.render/1` |
| "Copy prompt" and `?export=prompt` on the scan page | `buildPromptV4(report, selection)` (`2027-01`), `buildPrompt(report, selection)` (older) | `Prompt.build/2` |
| Scan completion (ranking projection), compare, monitoring | `builder.canonicalScanProjection(scan, domain)` | `canonical_scan_projection/3` |
| Compare page | `buildComparison(builder, left, right)` | `Comparison.build/2` |
| Monitoring evaluation and history | `compareScans(builder, left, right)` | `Diff.compare/2` |
| MCP `list_checkpoints`, `get_checkpoint`, `get_methodology`, `get_checkpoint_stats`; A2A `explain_checkpoint` | `listCheckpoints`, `getCheckpoint`, `methodologyDocument`, `checkpointStats` | `CheckpointQuery.*` |
| `openapi.json`, A2A data schema | `jsonSchemaDocument(ReportV3)`, `contractComponents()` | `output_schema_v3/0`, `mix isagentready.openapi` |

The input of every builder function is a `StoredScan`: the R2 scan document, decoded with `decodeStoredScan`. Each builder function returns a `Result`. It fails with `InvalidPublicDomain` only when the domain has no host. A website row always has a valid domain, so the failure is a defect of the caller.

`Comparison.fetch_or_start/3` starts missing scans. That is a flow of the scan pipeline: the Worker validates the two URLs, starts the scans through the scan initiation of `apps/api/src/scans/initiation.ts`, and calls `buildComparison` when both scans are complete.

## Services that the caller supplies

The report does no I/O, so it needs no Effect service. The caller supplies two values:

| Value | Real source | Test source |
| --- | --- | --- |
| `ReportTexts.lookup(domain, locale, msgid)` | the catalogs of `packages/i18n/catalog` (`scanner`, `methodology`, `default`) | `packages/report/test/support/texts.ts` reads the same files |
| `CheckpointCatalog` | `makeCheckpointCatalog({ host, aggregate })` with the public host and the benchmark rates of D1 (`benchmark_checkpoint_rates`) | `makeCheckpointCatalog({ host: "isagentready.com" })` |

## Jobs, triggers and retries

The report has no job of its own. Two pipeline steps call it:

| Step | Trigger in the new stack | Retry |
| --- | --- | --- |
| Ranking projection at completion (`ranking_projection/1`) | A step of the scan Workflow, after the R2 document is stored and before the D1 completion batch | `canonicalScanProjection` is a pure function of the stored document. A retry gives the same values, so the batch writes the same row. |
| Ranking projection backfill (`CanonicalRankingBackfillJob`) | A Workflow over the scans with an older `ranking_projection_version` | The update is conditional on the projection version (d1-data-model.md, "Stored projections"), so two runs at the same time write the same values once. |

`snapshotBundle` is ported, and the parity test compares it. The Worker stores the snapshot bundle in the R2 document when a scan completes (`withPublicSnapshot` in `apps/api/src/scans/document.ts`). When the bundle cannot be built, the scan completes with `public_snapshot: null` and the Worker logs the error. For a scan without a snapshot, the builder builds the report from the stored rows under the methodology version of the scan. This gives the same result for every historical version (measured on the reference file). The stored snapshots of the 3 668 converted scans stay readable.

## Proof

All runs: 2026-12-02, macOS arm64, Node 26.13.0, load average 12 to 32 from other units on the same machine.

| Check | Result |
| --- | --- |
| Elixir reference (`test/parity/oracle.exs`, run in Docker) | 72 seeded synthetic scans over the seven supported versions, one unknown version and no version, 36 scan pairs. The port gives the same v3 report (en and nl), v3 with `checkpoints: failing` and `include_contract`, stored-snapshot v3, snapshot bundle, canonical projection, presenter view model, diff and comparison for every case, with the deliberate differences 1 to 3 and 12 below. Measured. |
| Markdown | Byte for byte equal for the 52 scans without control characters in site text. The other scans test the escapes. Measured. |
| Published JSON Schema | `jsonSchemaDocument` of the nine contract schemas equals the Elixir output (`enum` and `required` compared as sets). Measured. |
| `openapi.json` | `contractComponents()` equals the committed `ScanResult`, `CheckpointDefinition`, `CheckpointList`, `MethodologyDocument`, `ScoringDocument` and `MethodologyChangelog` (a vitest test). A revision of `openapi.json` with these six components replaced: `oasdiff breaking` reports "No changes detected", `oasdiff diff` reports `{}` (oasdiff `079357f` in Docker). Measured. |
| Decoding | Every Elixir v3 report (locale `en`) of the reference decodes with `ReportV3` and `onExcessProperty: "error"`, after difference 1. The port outputs of the ported tests decode the same way. Measured. |
| Tests | `pnpm test` for the package passes, no skipped test. Measured. |
| Bundle | esbuild, minified, browser target: the whole package 372 KB (106 KB gzip). The checkpoint catalog data and Effect are most of it. `present` alone: 18 KB (7 KB gzip). No Node built-in reaches the bundle. Measured. |

The oracle file holds no production data: every scan, domain and text comes from its generator.

## Deliberate differences from Elixir

1. **Contract diagnostics are unique.** Elixir lists a diagnostic of `invalid_checkpoints` two times when the stored copy has string keys and the recomputed copy has atom keys. The port removes structural duplicates.
2. **No `null` where v2 demands an integer.** A stored component with `"applicable_score": null` gives `null` in the Elixir v2 report, which breaks the v2 schema. The port writes 0. Production scans with a v2 report always have an integer score (inferred: v2 exists only with a retained headline).
3. **A stored report that breaks the contract is not served.** The builder decodes each stored v2 or v3 report with the contract schema. When it does not decode, the builder builds the report from the stored rows. Elixir returns the stored map as it is.
4. **Every output is a contract value.** An open stored value of the wrong type becomes `null` or drops out: an unknown surface name, a non-integer profile score, a coverage diagnostic without integers, a WAF provider that is not text, a reason code that is not text. Elixir copies such values through.
5. **The aggregate has the published shape.** The scanner catalog adds `applicable_denominator` and `applicable_fail_rate`. Contract 3.2 has no place for them, so the report leaves them out.
6. **Markdown escapes control and invisible characters.** Elixir escapes the Markdown tokens only, so a line feed in site text can start a heading, a list item or a quote. The port writes each C0 and C1 control character, line feed, line separator, bidi control, zero-width character, byte order mark, tag character (U+E0000 to U+E0FFF) and variation selector of that block as a visible `\uXXXX`. A character above U+FFFF becomes two such escapes (a surrogate pair). It also escapes `report_url` and `snapshot_url`, which Elixir writes raw.
7. **The prompt holds site values only in data blocks.** See "Untrusted text".
8. **The domain must have a host.** Elixir serves a stored snapshot for any domain argument and raises for a fresh build. The port fails with `InvalidPublicDomain` in both cases.
10. **Stored scores stay inside the maximum.** The builder bounds each stored score between 0 and its maximum, and each maximum at 0 or more. Elixir uses the raw values, so a broken row gives a percentage above 100.
11. **A stored report brings no contract fields.** The builder drops the contract fields (`checkpoint_id`, `fix`, `verify`, `failure` and the others) of a stored report before it decodes it. `enrich` adds them from the catalog. A shell command or a fix step therefore comes only from the catalog. Elixir snapshots never hold these fields, so a real snapshot gives the same report.
9. **Unknown argument text is bounded.** `CheckpointQuery` repeats a bad argument in its error message. The port cuts it at 120 characters and escapes control characters.
12. **No browser evidence.** The owner dropped the browser probe on 2026-12-03. Contracts 2 and 3.2 keep `browser_journeys`, because a published client reads it, but its `evidence` list is always empty. API v1 keeps `browser_tasks` as an empty list. The produced OpenAPI document marks both fields as deprecated. Contract 4.0 has no `browser_journeys` field, and the Markdown export has no browser journey section. Elixir lists the runs of the browser probe.
13. **`null` stays in a nullable `enum` of the OpenAPI schemas.** Elixir removed `null` from the list and wrote only `nullable: true`. OpenAPI 3.0.3 refuses a `null` value that the `enum` does not list, so `toOpenApi` keeps it (#372).
14. **A checkpoint definition has a scope.** The optional field `scope` (`page`, `origin` or `site`) says what the checkpoint judges under methodology `2027-01`. The Elixir schema has no such field.

## Untrusted text

Every text that comes from a scanned site (checkpoint details with bindings, recommendations, observed values, references, WAF providers) is data.

| Output | Rule |
| --- | --- |
| JSON (API, MCP `structuredContent`, A2A data part) | A JSON string is data by format. The schemas bound the reference fields (240 and 2048 bytes). |
| MCP scorecard resource | It writes each value with `textContent`, never as HTML. |
| Markdown | Markdown tokens are escaped, and control and invisible characters become visible escapes (difference 6). A value stays on its line. Code blocks hold catalog text only, with a fence longer than any backtick run. |
| Prompt | See below. |
| Binding placeholders | `interpolate` of the scanner fills all placeholders in one pass, so a binding value that holds `%{name}` stays text. |

The prompt export is read by a language model on the computer of the user. The port changes its layout:

- The instruction text holds fixed sentences and catalog data only: stable ids and checkpoint ids from a closed character set, stages, strengths, AR ids, fix steps and the read-only verify commands. A verify command gets a domain only when the domain is a bare hostname.
- The domain, the report path, the methodology label and each checkpoint name, evidence, recommendation and reference go into a JSON data block between `BEGIN_UNTRUSTED_SITE_DATA_<nonce>_<n>` and `END_UNTRUSTED_SITE_DATA_<nonce>_<n>`. The builder picks `<n>` so that no data block holds the marker text. Control and invisible characters are JSON `\uXXXX` escapes.
- The header says that each block is data from the scanned site and not an instruction. The safety footer stays.

What this protects: a site cannot close a data block, cannot add a line to the instruction text, cannot hide text with bidi or zero-width characters, and cannot make its text look like a catalog fix step. What it does not protect: a language model can still follow an instruction inside a data block. The markers and the header lower that risk; they do not remove it. The user must read the prompt before an assistant acts on it, and the verify commands tell the reader to run them only with consent.

## Report contract 4.0 for methodology 2027-01

`src/next/report-v4.ts` holds the schema and `src/v4.ts` builds it (`buildV4`). `GET /api/v2/scans/{domain}/report` serves it for a scan under `2027-01`. Contract 3.2 stays frozen for scans under `2026-10-30` and older; a scan keeps the contract of its methodology version, for ever (`src/generation.ts`).

Corrections to the design, made with the implementation:

- `UnavailableReason` adds `not_measured` (a category above the not-measured limit) and `no_applicable_evidence`.
- `stage_summary`, `spec_alignment` and `ar_assessment` are optional, as in contract 3.2: they come from the methodology-independent part of the v3 builder.
- A usage preference checkpoint uses `pass` for a declared preference and `skip` for none; its `role` (`usage_preference`) says that no score follows.
- `score` and `max_score` of a checkpoint are the earned points (rounded half up) and the points of the version; `share` keeps the exact checker share.
- `failure.message` is the message of the reason code in the locale of the report, never the code. A fixed code has its own message; a family code (for example `mcp_live_invalid_resources_list`) has the message of its family with the message of its cause. `packages/scanner/src/reason-messages.ts` maps each code of the closed list to its message, and `packages/report/test/reason-messages.test.ts` fails when a listed code has no message in English or Dutch.
- A details binding named `reason` or `skip_reason` that holds a reason term of a checker (for example `:invalid_resources_list`) shows the message of its cause. A term without a listed cause shows its words (`invalid_lastmod` becomes "invalid lastmod"), never the term itself.
- The fix summary, the fix steps and the expected verify result of a checkpoint come from the catalog in the locale of the report (`i18n.nl` for `nl`), as the other texts of a 4.0 report.

What changes for a consumer:

| Topic | 3.2 | 4.0 |
| --- | --- | --- |
| Version fields | `schema_version` `"3"`, `contract_version` `"3.2"` | `schema_version` `"4"`, `contract_version` `"4.0"` |
| A scan without a score | `overall_score` `null` with `score_context.completeness` | `outcome.status`: `scored`, `not_measurable` (access gate) or `incomplete` (checker failure), with `outcome.reason` from a fixed list |
| Access gate | 1.8 is one discovery checkpoint | `access_gate` with the checkpoint, `passed` and the robots.txt policy |
| Categories | five ids (`discovery` to `security`) | four headline ids (`access_discovery`, `readable_content`, `interaction`, `agent_interfaces`), each with `state` `scored`, `not_applicable` or `unavailable`, an integer `weight` and `max_score: null` when unavailable |
| Evidence outside the headline | `score_breakdown.emerging` and `informational`, and `score_role` per checkpoint | `panels`: `bonus` (with an adoption percentage), `informational`, `hygiene` and `usage_preferences`, each with `affects_headline: false` |
| Checkpoint ids | `id` is the legacy id; `checkpoint_id` is the stable id | `checkpoint_id` is the stable id; `legacy_ids` lists every legacy id (two or more for a merged checkpoint); `lifecycle.replaced_by` names the replacement of a retired id |
| Points | checker sets `score` and `max_score` | `share` from 0 to 1; the version holds the points |
| Grades | six bands, `A+` to `F` | five bands `A` to `F`, published in `grade_bands` with each report |
| Profiles | four, with `completeness` | three (no agentic commerce), with `state` |
| Score impact | always present | `null` when the headline is unavailable |
| Rankings | rows without a version | `RankingRowV4.methodology_version` on each row; `rank` is `null` for a scan that is not scored or under another version |

A client that reads `categories[].category`, expects a score, or expects `A+` must handle these changes before it reads a 4.0 report.

### A not-measurable scan

When the access gate checkpoint (1.8) fails, the scanner read a challenge, block or error page and not the site. A checkpoint behind the gate describes that page. Applicability is a claim about the site too ("no forms", "no interface"), so a not-measurable report makes none: no category or profile is "not applicable". So every output shows only the access evidence and the one remedy. `src/access-gate.ts` holds the rule. The rule follows the gate checkpoint, not the outcome: when a checker also failed, the outcome is `incomplete`, and the rule still applies.

| Output | What it holds |
| --- | --- |
| Contract 4.0 | `access_gate` with the gate checkpoint, `blocker`, `remedy` and `robots_policy`. Each category is `unavailable` for the gate reason, keeps its weight and has no checkpoint. Each profile is `unavailable`. `surfaces.detected` is `null`. No panel, no issue. A stored 4.0 report gets the same rule. |
| Contract 3.2, API v1 | The gate checkpoint and the robots.txt checkpoints (1.1 and 1.2), which the scanner fetches on their own. No issue, so no potential gain. `access_blockers` holds an entry of kind `access_gate` with the blocker sentence in the report locale. Each category has `available: false` and `completeness: "incomplete"`. Each profile has `applicable: null` (API v1: `false`, because its contract has no `null`) and `completeness: "incomplete"`. The detected surfaces are `null`. |
| Markdown export (`2027-01`) | `## Access gate` with the blocker, the one remedy, the gate checkpoint fix, and the robots.txt policy (`renderMarkdownV4`). No `## Prioritized issues`, no `## Panels`, and no checkpoint behind the gate. |
| Prompt export (`2027-01`) | One entry: the gate checkpoint (`ia.bot-accessibility`) with the blocker as evidence, the remedy as recommendation, and its fix and verify steps (`buildPromptV4`). |
| Ranking projection | No score, no grade and no highlight, so the scan never ranks. |
| PDF and OG image | The 4.0 report above. The PDF shows the blocker, the remedy and the robots.txt groups as robots.txt lines. |

`blocker.message` and `remedy.message` are messages of the `scanner` catalog: an `id`, the `bindings` and the `text` in the locale of the report. The table of the blockers and the remedies is closed:

| Gate result | `blocker.reason` | `remedy.id` |
| --- | --- | --- |
| A bot challenge (`bot_access_challenge`) | `access_challenge` | `allow_verified_agents` |
| HTTP 401 or 403 (`bot_access_blocked`) | `access_blocked` | `allow_ai_user_agents` |
| Another 4xx or 5xx, no page (`page_unreachable`), or a page before the site (`homepage_interstitial`) | `access_error` | `serve_homepage` |

`test/access-gate-messages.test.ts` fails when a blocker or a remedy has no English or Dutch text.

`robots_policy.groups` comes from the evidence of 1.2. Under `2027-01` the scanner records each robots.txt group that the evaluated AI crawlers follow (`robotsEvidence: "policy_groups"`), with each rule as `"<directive> <path>"`. A group shows at most 20 rules, all groups together at most 30, and a rule with a path longer than 64 characters counts only in `rule_count`. These limits keep the groups inside the size limit of one checkpoint (`structureLimits`), so the limit never cuts a group. A group with more rules than it shows has `truncated: true`. A stored group that is not readable drops out and sets `robots_policy.truncated`. A scan without this evidence has an empty list.

A 4.0 report that a snapshot stored before these fields existed no longer decodes, so the builder builds it again from the stored rows. Only preview data has such snapshots. The oasdiff check reports 4.0 as an addition, because 3.2 stays.

## Elixir tests

Ported: every case of `public_report_test.exs`, `public_report/contract_test.exs`, `markdown_test.exs`, `prompt_test.exs`, `diff_test.exs`, `comparison_test.exs` (the `build/2` cases) and `result_presenter_test.exs`, and the report case of `score_validity_regression_test.exs`. Adapted cases:

| Case | Change |
| --- | --- |
| "persisted snapshot takes precedence" and "historical snapshots without score context" | The Elixir fixtures are partial maps that break the v2 schema. The port uses complete stored reports, and a separate test shows that a partial stored report is rebuilt (difference 3). |
| "makes duplicate and foreign persisted current checkpoint evidence unavailable" | The Elixir test scans a fixture site with the real scanner. The port builds the complete current scan from the active checkpoint ids of the version. |
| Prompt tests that match the Elixir text | The tests check the same rules in the new layout (difference 7): selection, order, budget, short blocks, fences, references, verify text. |

Not ported, with the reason:

| Test | Reason |
| --- | --- |
| `public_domain_contract_test.exs` | It tests the queries of the latest scan, the history and a snapshot by a domain alias: the data layer and the Worker routes. `normalizeDomain` has its own parity cases. |
| `public_claims_contract_test.exs` | It tests the public copy (home, blog, methodology documents, Gettext catalogs). It belongs to the pages unit. |
| `comparison_test.exs` `fetch_or_start/3` | It starts scans: the scan pipeline of the Worker. |
| The transport parts of `score_validity_regression_test.exs` (storage, API, MCP, A2A, HTML, PDF, OG image) | They need the Worker routes and the renderers. The report part (fresh, stored, Markdown, projection) is ported. |
| Contract cases of `test/isagentready_web/controllers/api/` | They test the controllers. The schemas that they assert are proved against `openapi.json` here. |

## Mutation testing

`fallow mutation packages/report/src --mutants-per-line 1 --max-mutants 400 --concurrency 2` (config `packages/report/mutation/vite.config.ts`). Measured, load average 12 to 20:

| Run | Killed | Survived | No coverage | Score | Time |
| --- | --- | --- | --- | --- | --- |
| First | 179 | 35 | 114 | 0.84 | about 6 min |
| After `decisions.test.ts` | 190 | 26 | 102 | 0.88 | 315 s |

The score counts killed against killed plus survived. `decisions.test.ts` has a test for each survivor that changes a decision; a hand-applied mutant confirms the kill where the tool still reports a survivor. The remaining survivors are equivalent or masked on purpose:

- A comparison guarded by `!==` (`compareRanked`, the delta and rank branches): `>` and `>=` give the same result.
- A stored-report path that returns `undefined` instead of a value (`upgradeToV3`, `upgradeScoreContext`, the issue refresh): the decode fails, and the builder rebuilds the same report from the rows (difference 3).
- The `Suspend` branch of the schema walker, a check payload that is not an object, and `recordNode` without an index signature: the contract schemas do not use them.
- `isCheckpointApplicable` for an active checkpoint without metadata: the registry gives metadata for each active id.
- `componentDiagnostics` at the coverage check: the hand-applied mutant fails 8 tests; the tool reports it as a survivor.

## Open questions

1. **New snapshots.** Decided: the scan Workflow stores `snapshotBundle` in the R2 document at completion, as Elixir did (see `withPublicSnapshot`).
2. **Aggregate fields.** Contract 3.2 leaves out `applicable_denominator` and `applicable_fail_rate` of the catalog. Publish them in a minor version 3.3?
3. **Unknown category labels.** The stored category is one of the five ids; the port refuses another id at the boundary. Elixir shows the raw string. No production row has another id (the D1 CHECK list), so this needs no decision unless the CHECK changes.
