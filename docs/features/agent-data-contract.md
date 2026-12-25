# Agent data contract

## Purpose

Agents that fix websites need more data than the web UI shows. Each machine surface of isagentready.com gives the full per-checkpoint contract: a stable id, the agentready.org mapping, the stage, the strength, the evidence type, the failure reason, fix steps, a read-only verify command, aggregate benchmark rates and the methodology version.

The methodology and checkpoint pages explain the verification scope and show per-practice limits. Machine data preserves the same distinction.

All definition data comes from the checkpoint catalog, `packages/scanner/src/checkpoint-catalog.ts` and `checkpoint-catalog-2027-01.ts` (see [methodology.md](methodology.md)). No surface copies definition text.

## Rules

- The change is additive. Each checkpoint keeps its legacy `id` (`"1.1"`) and all its current fields. The new `checkpoint_id` field carries the stable id (`"ia.robots-txt"`).
- `schema_version` stays `"3"`, so clients that check it keep working. The new field `contract_version` is `"3.2"`. It tells that the report carries the contract fields.
- REST, MCP and A2A build the report with `PublicReport.build_v3/3`, so they return the same checkpoint object for the same scan. A test compares the three surfaces.
- The stored scan snapshot does not hold the contract fields. `PublicReport.Contract.enrich/3` adds them when the report is built. An old snapshot also shows the current catalog data.
- The definition uses the scan methodology version when the catalog knows it. Otherwise it uses the current version.
- `stage`, `strength`, `evidence_type` and `ar_practice_ids` never change a score.
- Verify commands are read-only `curl` and `jq` checks. No client runs them automatically. `{domain}` and `{origin}` are filled when the domain is known.
- Machine surfaces return English texts.

## Checkpoint fields (v3 report, `contract_version` 3.2)

Each checkpoint in `categories[].checkpoints[]` gains these fields. A diagnostic checkpoint without a catalog definition (for example `1.error`) does not get them. A checkpoint that is new in `2027-01` (for example `ia.semantic-structure`) also does not get them: its `id` already is the stable id.

| Field | Type | Content |
|---|---|---|
| `checkpoint_id` | string | Stable id, for example `ia.robots-txt`. |
| `legacy_id` | string | The legacy id. It is the same value as `id`. |
| `ar_practice_ids` | string[] | agentready.org practice ids, for example `AR-FIND-01`. |
| `ar_mapping` | string | `full`, `partial` or `none`. |
| `stage` | string | `find`, `read` or `act`. |
| `strength` | string or null | `MUST`, `SHOULD`, `MAY`, or null for informational checks. |
| `evidence_type` | string | `measured_study`, `scanner_data` or `recommendation`. |
| `fix` | object | `summary`, ordered `steps[]` (`order`, `action`, `code_example`, `language`) and `skill`. |
| `verify` | object | `command` (null when no shell check exists), `expect` and `rescan`, with the domain filled in. |
| `failure` | object or null | `reason_code`, `message`, `observed`, `expected`. Null for `pass` and `skip`. `reason_code` is `unspecified` until the checker sets a code. |
| `aggregate` | object or null | `benchmark_version`, `denominator`, `rates` (`pass`, `partial`, `fail`, `skip`) and `source_url` from the latest published benchmark. Null when the snapshot has no row. |
| `lifecycle` | object | `introduced`, `revised`, `retired`, `replaced_by`. |
| `detail_url` | string | The public checkpoint page. |
| `methodology_version` | string | The catalog version of the definition. |
| `contract` | object | Only with `include=contract`: the full definition plus the outcome, without translations. |

`strength_source` identifies `agentready`, `isagentready_policy` or null. `ar_strengths` maps each related AR id to its normative level. The legacy `strength` value remains compatible. A full relation does not establish complete verification.

## Issue fields

Each item in `issues[]` gains `checkpoint_id`, `ar_practice_ids`, `stage`, `strength`, `fix` and `verify`. The issues stay in priority order.

## Report fields

| Field | Content |
|---|---|
| `contract_version` | `"3.2"`. |
| `ar_assessment` | Conservative per-practice evidence, independent of grade. Conformance is `not_verified`; Act applicability is `unknown`. Includes stage order, historical versus bounded scan scope, failed/partial/unverified checkpoint ids and measurement limitations. Computed before filtering checkpoints. |
| `stage_summary` | Status counts per stage: `{"find": {"pass", "partial", "fail", "skip"}, "read": ..., "act": ...}`. A checkpoint that does not apply to the detected surfaces counts as `skip`. |
| `spec_alignment` | `agentready_spec`, `url`, `license`, `methodology_version`, and links to the methodology, scoring, checkpoint and changelog endpoints. |

## Purpose profiles in API v1

`GET /api/v1/scan/:domain`, the full answer of `GET /api/v1/rankings`, and `POST /api/v1/scan` for an existing scan give `profiles`. For a scan under `2027-01`, these values changed. API v1 and report contract 4.0 now agree.

| Field | Before | Now |
|---|---|---|
| `grade` | The bands of the older methodologies (`A+` from 95, A from 80, B from 70, C from 40, D from 20). | The bands of `2027-01`: A from 90, B from 75, C from 60, D from 40, F below 40. |
| `applicable` | `false` for each profile. | `true` for a profile with a score. |
| `completeness` | `legacy_unknown` for a profile without a score. | `not_applicable` or `incomplete`. |

A `grade` can be one letter lower than before for the same `score`. The `score` of a profile, `overall_score` and `letter_grade` did not change. Scans of older methodologies keep their values.

The `profiles` of contract 3.2 now have the same values, with one difference. MCP and A2A give contract 3.2 by default, so their `profiles` changed too. A profile with `completeness: "incomplete"` has `applicable: null` in contract 3.2 and `applicable: false` in API v1.

## Checks of an interface in contract 3.2

Some checks of `2027-01` need an API, an MCP server or another surface, for example `ia.openapi`. For a site without that surface, contract 3.2 and API v1 now agree with contract 4.0:

| Value | Before | Now |
|---|---|---|
| `applicable` of the check, also in `contract` | `true` | `false` |
| `issues` | The check was an issue. | The check is not an issue. |
| `stage_summary`, also in contract 4.0 | The check counted as `fail`, `partial` or `pass`. | The check counts as `skip`. |
| `applicable_score` and `applicable_max_score` of the category | They included the points of the check. | They do not include them. The `score_impact` of the other issues follows. |

A check that is new in `2027-01`, for example `ia.agent-auth-metadata`, has no `contract` and no `stage`. For such a check, `contract` and `stage_summary` do not change.

The `status` of the check does not change. `checkpoints=failing` selects on `status`, so it still returns a check that failed and does not apply. Read `applicable` to leave it out. The score and the grade of the site do not change. A stored scan gives the new values too.

## Markdown and prompt exports of 2027-01 scans

The Markdown export (`Accept: text/markdown` and `?export=markdown`) and the prompt export (`?export=prompt`) of a `2027-01` scan now read report contract 4.0. Clients that parse the Markdown headings of a `2027-01` scan must update to the new headings:

| Section | Before (contract 3.2) | Now (contract 4.0) |
|---|---|---|
| Summary | `## General stable-core summary` | `## Summary` |
| Categories | `## Category results` (five evidence categories) | `## Headline categories` (four headline categories with weights and points) and `## Panels` |
| Failed access gate | `## Access blockers` and empty `## Prioritized issues` | `## Access gate` with blocker, remedy, gate checkpoint fix, and robots policy |
| Issue headings and prompt IDs | Numeric legacy IDs (for example `### 2.2:` and `Checkpoint 2.2`) | Stable `ia.*` IDs (for example `### ia.site-identity-schema:` and `Checkpoint ia.site-identity-schema`) |

Checks introduced in `2027-01` (`ia.semantic-structure`, `ia.site-identity-schema`, `ia.agent-auth-metadata`) now include their catalog fix steps and verify commands in both exports. Scans of older methodologies keep the contract 3.2 Markdown and prompt text.

## Surfaces

### REST

| Endpoint | Content |
|---|---|
| `GET /api/v1/scan/:domain` | The v3 report with the contract fields. |
| `GET /api/v1/scan/:domain?checkpoints=failing` | Each category lists only the `fail` and `partial` checkpoints. Scores and issues do not change. |
| `GET /api/v1/scan/:domain?include=contract` | Each checkpoint also gets `contract`. |
| `GET /api/v2/checkpoints` | Definitions with the filters `stage`, `strength`, `category`, `ar`, `version`, `include_retired`. |
| `GET /api/v2/checkpoints/:id` | One definition by stable or legacy id. |
| `GET /api/v2/methodology`, `/:version` | The spec document. It holds no weights or points. |
| `GET /api/v2/methodology/:version/scoring` | The scoring policy. |
| `GET /api/v2/methodology/changelog` | The changelog. |

The scan endpoint ignores an unknown `checkpoints` or `include` value and returns the default payload with `200`. Before this change, the endpoint ignored these parameters, so a client that sends another value keeps its old response.

### OpenAPI

`mix isagentready.openapi` generates these parts of `priv/static/openapi.json` from the output schemas:

- `info.x-methodology-version`,
- the `ScanResult` schema (from `PublicReport.output_schema_v3/0`),
- the missing scan properties of the shared `Checkpoint` schema (for example `applicable`). Ranking entries also use this schema, so it does not get the contract fields,
- `CheckpointDefinition`, `CheckpointList`, `MethodologyDocument`, `ScoringDocument` and `MethodologyChangelog` (from `PublicReport.ContractSchema`),
- the six `/api/v2/checkpoints` and `/api/v2/methodology` operations,
- the `checkpoints` and `include` query parameters of `GET /api/v1/scan/{domain}`.

The Worker produces the document from its API definition. `pnpm api:contract` compares it with the baseline. All changes are additive, so oasdiff reports no breaking change.

### MCP

| Entry | Content |
|---|---|
| `get_scan_results` | New argument `only_failing` (boolean). |
| `list_checkpoints` | Filters `stage`, `strength`, `category`, `ar`, `version`, `include_retired`. Same shape as `GET /api/v2/checkpoints`. |
| `get_checkpoint` | `id` (stable or legacy), optional `version` and `domain`. The domain fills `verify`. A domain that is not a bare hostname gives a tool error. |
| `get_methodology` | Optional `version` and `document` (`spec`, `scoring` or `changelog`). |
| `get_checkpoint_stats` | Aggregate rates per checkpoint. Optional `id` and the list filters. |
| `resources/templates/list` | `isagentready://methodology/{version}` (`current` is allowed) and `isagentready://checkpoints/{id}`. |

Each tool has a strict `inputSchema` (`additionalProperties: false`) and omits `outputSchema` to keep `tools/list` compact. Tool responses include `structuredContent` and a bounded, null-stripped text block. The checkpoint tools are MCP only; WebMCP does not expose them. `/mcp` supports `?read_only=true` and `?toolsets=scans,checkpoints,monitoring` scoping, and hides owner monitoring tools when no `Authorization: Bearer` header is present.

The server-side skill `fix-checkpoints` (in `AgentContract.skills/0`) describes the fix workflow: `get_scan_results` with `only_failing`, then `get_checkpoint`, the fix steps, the verify command with consent, and a rescan.

### A2A

- `POST /a2a/v1/message:send` takes a skill request as a data part with `skillId` and `arguments`. A text part starts no skill.
- Skill `explain_checkpoint` with the arguments `id`, `version` and `domain`. It returns the definition as a data part. An unknown id returns `404`. A domain that is not a bare hostname returns `400` with the code `INVALID_ARGUMENT`.
- The scan artifact and `get_scan_results` carry the enriched report.

```bash
curl --fail-with-body --header "Content-Type: application/json" \
  --data '{
    "message": {
      "messageId": "1",
      "role": "ROLE_USER",
      "parts": [{"data": {"skillId": "explain_checkpoint", "arguments": {"id": "ia.robots-txt"}}}]
    }
  }' https://isagentready.com/a2a/v1/message:send
```

### Markdown and prompt

- Pre-`2027-01` scans use contract 3.2 (`renderMarkdown` and `buildPrompt`): each checkpoint line adds the stable id, the stage, the strength and the AR ids. A failing checkpoint adds its fix steps, its verify command and its rescan command. Each issue adds the same labels.
- `2027-01` scans use contract 4.0 (`renderMarkdownV4` and `buildPromptV4`):
  - The Markdown uses `## Summary`, `## Purpose profiles` (with the five grade bands of `2027-01`), `## Headline categories` (four headline categories with weights and points), and `## Panels` (non-headline panels).
  - Issue headings and prompt checkpoint IDs use stable `ia.*` IDs.
  - A failed check whose surface requirements are not met shows "not applicable" without fix steps or verify commands.
  - A failed access gate renders `## Access gate` with the blocker, the one remedy, the gate checkpoint fix, and the robots.txt policy (including truncation notes when truncated). The prompt holds one entry for `ia.bot-accessibility`.
- The compact MCP text of a report has `applicable` for each check.
- Prompt exports (`buildPrompt` and `buildPromptV4`) add the stable id, the stage, the strength, the AR ids and the fix steps. The verification line uses the per-checkpoint verify data and tells the reader to run the command only with consent. A report without contract data keeps the generic verification sentence.
- The prompt budget stays at 24000 bytes. When the full block of an issue (with fix steps and code examples) does not fit, the prompt uses the short block of that issue (without fix steps). Thus the fix steps never remove an issue that fits in its short form.

### llms.txt and llms-full.txt

- `llms.txt` links the methodology, checkpoint and changelog endpoints.
- `llms-full.txt` lists the endpoints and the tools, and has a generated checkpoint index between the `checkpoint-index:start` and `checkpoint-index:end` markers. `node apps/web/scripts/write-checkpoint-index.ts` writes the index.
- `AGENTS.md` and `/.well-known/agents.json` link the same endpoints.

## Edge cases

- A checkpoint id without a catalog definition keeps the v3 fields only.
- `verify.command` and `verify.rescan` are shell commands. Only a bare hostname fills `{domain}` and `{origin}` (`PublicReport.Contract.validate_domain/1`: two or more labels of letters, digits and inner hyphens, 253 bytes maximum). The MCP `domain` pattern is the same rule. In a scan report, the host part of the report domain fills the placeholders. When that host is not a bare hostname, the placeholders stay in the text.
- `checkpoints=failing` filters after the REST merge of the legacy fields, so it also removes the legacy checkpoints that pass.
- The aggregate lookup never breaks a response. A database error gives `aggregate: null`.
- `reason_code` and `observed` come from the scan checkpoint when the checker sets them.
