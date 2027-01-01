# D1 data model

Status: in production. First version: 2026-12-02. "Phoenix", "Elixir" and "Oban" name the former application and its parts. Its files (for example `lib/isagentready/...` and `*.exs`) are not in this repository.

This document describes the relational data on D1 and the scan documents on R2. It gives the change for each table and column, the stored projections, the replacement for each PostgreSQL feature, the D1 limits, the indexes and the size. The copy from PostgreSQL is complete. Its tool and its document (`tools/etl`, `d1-data-conversion.md`) are not in this repository.

Artefacts:

| Path | Content |
| --- | --- |
| `packages/db/migrations/0001_initial.sql` | Tables, indexes and the `batch_assertions` row |
| `packages/db/migrations/0002_triggers.sql` | Ranking projection triggers and immutability triggers |
| `packages/db/migrations/0003` to `0010`, `0012` to `0017` | See [Later migrations](#later-migrations) |
| `packages/db/migrations/0011_rankings_read_model.sql` | The read model of the rankings pages: score counts, category scores, domain trigrams, sort indexes ([rankings-pages.md](rankings-pages.md)) |
| `packages/db/migrations/0018_page_scans.sql` | The page targets and the page scans (see [Page scans](#page-scans-0018_page_scanssql)) |
| `packages/db/migrations/0019_ownership_failed_at.sql` | `monitored_sites.ownership_failed_at`: the time of the last counted proof failure |
| `packages/db/migrations/0020_drop_scans_updated_at_index.sql` | Drops `scans_updated_at_index`, which no query needs |
| `packages/db/migrations/0021_report_request_attempts.sql` | `report_requests.attempt`, `failed_at`, and `failure_reason`: visible failure state and retry attempts |
| `packages/db/migrations/0022_indexes_and_triggers.sql` | Drops unused `scans_latest_ranked_sort_index`, indexes `benchmark_reports.cohort_id`, adds partial and covering sweep indexes, and adds update triggers for `email_key`, `email_digest_key_id`, and `report_requests` failure state |
| `packages/db/conversion/rebuild_projections.sql` | Computes the read model of the rankings (0011, 0013, 0015) from the rows; the data conversion ran it after its load |
| `packages/db/queries/*.sql` | The main read queries, as named statements |
| `packages/db/queries/fill.sql` | Synthetic data at production row counts |
| `packages/db/queries/prove.sh` | Query plans and timings in SQLite and in local D1 |
| `packages/db/tests/schema_rules.sh` | Checks of the projection, immutability, conditional writes and batch assertions |
| `packages/db/test/schema-rules.test.ts` | Automated `pnpm test` suite for all live `RAISE(ABORT, '...')` triggers, ranking projections, batch assertions and schema constraints |
| `packages/db/test/migrations.test.ts` | Automated `pnpm test` suite for migration numbering, ordering, upgrade paths and pinned SHA-256 content digests |
| `test/stack/d1-batch.test.ts` | Checks of the batch rules through the real `env.DB.batch()` binding, in the stack lane |
| `packages/db/conversion/verify.sql` | Checks after the data load |
| `packages/db/conversion/rehearse_load.sh` | Rehearsal of the load step |

The table sections below show the schema of `0001_initial.sql` and its conversion from PostgreSQL. [Later migrations](#later-migrations) lists the columns and tables that came after it.

Labels in this document: "measured" is a number from production or from a run of the scripts above. "Inferred" is a conclusion from measured numbers. "Guess" has no measurement.

## Decisions

Each decision had two good answers. The table gives the choice, the reason and the cost if the choice is wrong.

| Decision | Choice | Reason | Cost if wrong |
| --- | --- | --- | --- |
| UUID storage | TEXT, 36 characters | The plan rule. Readable in logs and in exports. One format in D1, R2 keys and URLs. | About 20 bytes more per key than a 16-byte BLOB. For `scan_checkpoints` that is about 16 MB (inferred). A change later is a table rebuild. |
| Timestamp precision | INTEGER milliseconds, truncated | The plan rule. JavaScript `Date` has milliseconds. Production has no two scans of one website, and no two runs of one monitored site, in the same millisecond (measured). | Two events in one millisecond sort by `id`, not by time. The R2 document keeps the microsecond value. |
| Ranking projection | Triggers on `scans` | PostgreSQL used triggers. A trigger runs in the same statement as the scan write, for every write path (completion, failure, delete, conversion check). | Hidden logic. If the team prefers explicit SQL, the same UPDATE moves into the completion batch. One statement per write path. |
| Checkpoint rows | One narrow row per checkpoint in D1, key `(scan_id, category, checkpoint_id)`, WITHOUT ROWID | The key also serves the foreign key to `scan_categories` and the grouping per category. A separate index on `(scan_id, category)` cost 52 MiB of 170 MiB (measured). | The key does not stop one checkpoint id in two categories of one scan. The scanner catalog prevents that today: each checkpoint id has one category in production (measured). |
| Checkpoint name | Not in D1 | The catalog gives the name per `checkpoint_id`. Production has 89 ids and 90 names (measured): one rename. | The ranking rows show the current name of a renamed checkpoint, not the name at scan time. The scan page reads the document and shows the old name. |
| Scan document format | One gzip JSON object per completed scan | A document with the public snapshot is 388 KB on average, 77 KB with gzip (measured on 60 production scans). | Each read needs a gzip decode (DecompressionStream in the Worker). |
| Site audit report | R2 object, not a D1 column | A report covers up to 500 pages. The 2 MB row limit can stop it. | One R2 read per audit page view. Audit pages are private and rare. |
| Multi-row writes | One statement with one JSON parameter and `json_each` | One bound parameter for any number of rows. No chunks under the limit of 100 parameters. | The statement text depends on the SQLite JSON functions. D1 supports them (measured in local D1). |
| Read-decide-write flows | A batch that starts with a compare-and-set and a batch assertion | No lock is necessary. The batch fails as a whole when the data changed after the read. | The application must retry on `batch_assertion_failed`. A flow with much contention retries often. No flow in this product has much contention. |
| Counters with time windows (scan quota, access rate limits) | Durable Objects | The plan rule. A counter per actor needs serial decisions across requests. | One more class to deploy and test per counter type. |
| Trigger placement | Separate migration `0002_triggers.sql` | The conversion loads the rows between 0001 and 0002. The immutability triggers reject the load order of a copy (measured: a locked cohort rejects its entries). | A new database must apply both migrations. Both D1 migration tools apply all files in order. |
| Text order of `domain` | Code-point order (SQLite `BINARY`), decided | D1 has no ICU collation. Code-point order is predictable for domain names. | The rankings sort `domain` shows 4 536 of 5 138 domains at another position than PostgreSQL with `en_US.utf-8` (measured). A sort key column computed in the Worker can restore the old order. |
| `numeric` values | REAL | Search Console CTR and position have far fewer than 15 significant digits. | An exact decimal from a future source rounds at about 15 digits. |

## Type rules

| PostgreSQL | D1 | Rule |
| --- | --- | --- |
| `uuid` | `TEXT` | Lower case, 36 characters. Production has no upper-case id (measured). |
| `timestamp` (`utc_datetime_usec`) | `INTEGER` | Milliseconds since 1970-01-01 UTC. Truncate, do not round, so that the order of two values does not change. |
| `date` | `TEXT` | `YYYY-MM-DD`. The CHECK `x = date(x)` rejects other text. |
| `varchar`, `text` | `TEXT` | The `varchar(n)` limits (`varchar(255)` from Ecto `:string`, and a few explicit limits) do not move. Text has no length limit in D1. The Ecto changesets, and later the Effect schemas, validate the lengths that matter. The explicit CHECKs on length (for example `callback_url`, `event_key`, `title`) stay. |
| `integer`, `bigint` | `INTEGER` | No change. |
| `boolean` | `INTEGER` | 0 or 1. |
| `jsonb` | `TEXT` | A `json_valid` CHECK. Object and array CHECKs use `json_type`. The text is compact JSON. Key order can differ from the PostgreSQL text, because `jsonb` sorts keys. |
| `bytea` | `BLOB` | Length CHECKs keep the PostgreSQL rules (`length(x) = 32`). |
| `numeric` | `REAL` | See the decisions. |
| `varchar[]` | none | The two array columns move to the R2 document. |
| `Ecto.Enum` string | `TEXT` with a CHECK list | The CHECK lists come from the PostgreSQL CHECKs and the Ecto schemas. Six columns had no CHECK in PostgreSQL and get one now (`scans.status`, `scan_categories.category`, `scan_checkpoints.status`, `scan_checkpoints.evidence_tier`, `site_audit_orders.status`, `site_audit_runs.status`). |

PostgreSQL functions in CHECKs change as follows: `octet_length(text)` becomes `length(CAST(x AS BLOB))`, `octet_length(bytea)` becomes `length(x)`, `char_length` becomes `length`, `btrim` becomes `trim`, `num_nonnulls(a, b, c) = 1` becomes `(a IS NOT NULL) + (b IS NOT NULL) + (c IS NOT NULL) = 1`, `jsonb_typeof` becomes `json_type`.

All tables are `STRICT`. `scan_categories`, `scan_checkpoints` and `benchmark_checkpoint_rates` are `WITHOUT ROWID`, because their key is the only access path.

## Tables that do not move

| Table | Reason |
| --- | --- |
| `oban_jobs`, `oban_peers` | Workflows and Queues replace Oban. |
| `scan_rate_limits` | A Durable Object replaces the scan quota and the access rate limits. |
| `schema_migrations` | The D1 migration tool keeps its own table. |
| `todos` | Left over from the project template. No schema module refers to it. Production has 4 rows (measured). |

## Tables

Each table keeps its name. A column that is not in the "Change" column as dropped or new keeps its name and meaning.

### Scanning

#### `websites`

Source: `websites`. Target: `websites`. Production rows (2026-12-02): 5 336.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `url` | varchar | TEXT | None. |
| `domain` | varchar | TEXT | None. |
| `title` | varchar | TEXT | None. |
| `description` | text | TEXT | None. |
| `og_image` | varchar | TEXT | None. |
| `language` | varchar | TEXT | None. |
| `rank_nl` | integer | INTEGER | None. |
| `category` | varchar | TEXT | None. |
| `last_scanned_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `latest_ranked_scan_id` | uuid | TEXT (UUID, 36 characters) | The foreign key to `scans` is gone. The triggers keep the value correct. |
| `latest_ranked_overall_score` | integer | INTEGER | None. |
| `latest_ranked_completed_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `latest_ranked_inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `scans`

Source: `scans`. Target: `scans`. Production rows (2026-12-02): 15 374.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `website_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `lead_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `status` | varchar | TEXT | Adds a CHECK for the five Ecto.Enum values. |
| `overall_score` | integer | INTEGER | Adds a CHECK `BETWEEN 0 AND 100`, the rule of `Scan.changeset`. |
| `letter_grade` | varchar | TEXT | Adds a CHECK for the grade list of `Scan.changeset`. |
| `scan_duration_ms` | integer | INTEGER | None. |
| `error_message` | text | TEXT | None. |
| `started_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `completed_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `training_exposure` | jsonb | dropped | Moves to the R2 scan document. No query reads it in SQL. |
| `waf_info` | jsonb | dropped | Moves to the R2 scan document. No query reads it in SQL. |
| `methodology_version` | varchar | TEXT | None. |
| `profile_results` | jsonb | dropped | Moves to the R2 scan document. `ranking_profile_results` keeps the ranked profiles. The benchmark analysis reads the document. |
| `surface_classification` | jsonb | dropped | Moves to the R2 scan document. No query reads it in SQL. |
| `score_components` | jsonb | dropped | Moves to the R2 scan document. D1 keeps `stable_core_score`, the one value that a query filters on. |
| `public_snapshot` | jsonb | dropped | Moves to the R2 scan document. `document_sha256` replaces the immutability trigger. |
| `ranking_overall_score` | integer | INTEGER | None. |
| `ranking_projection_version` | integer | INTEGER | None. |
| `ranking_letter_grade` | varchar | TEXT | None. |
| `ranking_profile_results` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `ranking_v1_profile_results` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `stable_core_score` | none | INTEGER | New. The integer `score_components.stable_core.score`, or NULL. Replaces the JSON filter in `RecommendedBaseline.eligible/2`. |
| `document_sha256` | none | BLOB | New. SHA-256 of the uncompressed R2 document. Required when `status` is `completed`. |

#### `scan_categories`

Source: `scan_categories`. Target: `scan_categories`. Production rows (2026-12-02): 72 995.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | dropped | The key is `(scan_id, category)`. No row refers to the id after the checkpoint change. |
| `scan_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `category` | varchar | TEXT | Adds a CHECK. |
| `score` | integer | INTEGER | None. |
| `max_score` | integer | INTEGER | None. |
| `weight` | integer | INTEGER | None. |
| `inserted_at` | timestamp (µs) | dropped | Equal to the scan completion time. No query reads it. |
| `updated_at` | timestamp (µs) | dropped | Rows never change. No query reads it. |

#### `scan_checkpoints`

Source: `scan_checkpoints`. Target: `scan_checkpoints`. Production rows (2026-12-02): 825 052.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | dropped | The key is `(scan_id, category, checkpoint_id)`. |
| `scan_category_id` | uuid | dropped | Replaced by `scan_id` and `category`. |
| `checkpoint_id` | varchar | TEXT | None. |
| `name` | varchar | dropped | The checkpoint catalog gives the name per `checkpoint_id`. The document keeps the name at scan time. |
| `status` | varchar | TEXT | Adds a CHECK. |
| `score` | integer | INTEGER | None. |
| `max_score` | integer | INTEGER | None. |
| `details` | text | dropped | Moves to the R2 scan document. |
| `recommendation` | text | dropped | Moves to the R2 scan document. |
| `inserted_at` | timestamp (µs) | dropped | Equal to the scan completion time. No query reads it. |
| `updated_at` | timestamp (µs) | dropped | Rows never change. No query reads it. |
| `why` | text | dropped | Moves to the R2 scan document. |
| `code_example` | text | dropped | Moves to the R2 scan document. |
| `references` | jsonb | dropped | Moves to the R2 scan document. |
| `details_bindings` | jsonb | dropped | Moves to the R2 scan document. |
| `recommendation_bindings` | jsonb | dropped | Moves to the R2 scan document. |
| `evidence_tier` | varchar | TEXT | Adds a CHECK. |
| `profile_applicability` | varchar[] | dropped | Moves to the R2 scan document. The methodology also derives it from `checkpoint_id`. |
| `score_role` | varchar | TEXT | Adds a CHECK. |
| `surface_applicability` | varchar[] | dropped | Moves to the R2 scan document. The methodology also derives it from `checkpoint_id`. |
| `reason_code` | varchar | TEXT | None. |
| `observed` | jsonb | dropped | Moves to the R2 scan document. |
| `scan_id` | none | TEXT | New. From `scan_categories.scan_id` of the old parent row. |
| `category` | none | TEXT | New. From `scan_categories.category` of the old parent row. |

#### `leads`

Source: `leads`. Target: `leads`. Production rows (2026-12-02): 141.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `email` | varchar | TEXT | None. |
| `company_name` | varchar | TEXT | None. |
| `email_verified_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `unsubscribed_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `source` | varchar | TEXT | None. |

#### `report_requests`

Source: `report_requests`. Target: `report_requests`. Production rows (2026-12-02): 203.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `scan_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `lead_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `locale` | varchar | TEXT | None. |
| `status` | varchar | TEXT | None. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `attempt` | none | INTEGER | New (0021). Render attempt number, default `1`, `CHECK (attempt >= 1)`. |
| `failed_at` | none | INTEGER | New (0021). Time in milliseconds when the current attempt failed, or NULL. |
| `failure_reason` | none | TEXT | New (0021). Fixed failure reason (`no_slot`, `render_failed`, `no_report`, or `workflow_failed`), or NULL. |

#### `reports`

Source: `reports`. Target: `reports`. Production rows (2026-12-02): 183.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `scan_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `lead_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `file_path` | varchar | TEXT | None. |
| `file_size_bytes` | integer | INTEGER | None. |
| `download_count` | integer | INTEGER | None. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

### Browser probe (dropped)

The owner dropped the browser probe on 2026-12-03. D1 has no browser probe table: migration `0016_drop_browser_probe.sql` drops `browser_task_runs`, `browser_task_dispositions` and `browser_probe_daily_usage`. The conversion left the three PostgreSQL tables out. Production rows (2026-12-02): 9 468, 7 464 and 56.

### Benchmarks

#### `benchmark_cohorts`

Source: `benchmark_cohorts`. Target: `benchmark_cohorts`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `version` | text | TEXT | None. |
| `schema_version` | text | TEXT | None. |
| `selection_cutoff` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `cohort_seed` | text | TEXT | None. |
| `selection_algorithm_version` | text | TEXT | None. |
| `definition` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `frame_counts` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `limitations` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `total_entries` | integer | INTEGER | None. |
| `locked_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `benchmark_cohort_entries`

Source: `benchmark_cohort_entries`. Target: `benchmark_cohort_entries`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `cohort_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `website_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `frozen_domain` | text | TEXT | None. |
| `frozen_industry` | text | TEXT | None. |
| `ordinal` | integer | INTEGER | None. |
| `selection_hash` | text | TEXT | None. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `benchmark_reports`

Source: `benchmark_reports`. Target: `benchmark_reports`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `cohort_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `version` | text | TEXT | None. |
| `methodology_version` | text | TEXT | None. |
| `profile` | text | TEXT | None. |
| `analysis_version` | text | TEXT | None. |
| `intended_rescan_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `actual_window_start` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `actual_window_end` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `status` | text | TEXT | None. |
| `aggregate_snapshot` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `published_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `benchmark_observations`

Source: `benchmark_observations`. Target: `benchmark_observations`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `report_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `cohort_entry_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `scan_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `status` | text | TEXT | None. |
| `reason_code` | text | TEXT | None. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

### Monitoring

#### `monitored_sites`

Source: `monitored_sites`. Target: `monitored_sites`. Production rows (2026-12-02): 4.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `website_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `status` | varchar | TEXT | None. |
| `management_token_digest` | bytea | BLOB | None. |
| `ownership_token_version` | integer | INTEGER | None. |
| `challenge_expires_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `ownership_verified_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `ownership_checked_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `ownership_expires_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `ownership_failure_count` | integer | INTEGER | None. |
| `schedule` | varchar | TEXT | None. |
| `next_run_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `deferred_scheduled_for` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `current_policy_version` | integer | INTEGER | None. |
| `locale` | varchar | TEXT | None. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `access_email` | varchar | TEXT | None. |
| `access_email_digest` | bytea | BLOB | None. |
| `ownership_method` | varchar | TEXT | None. |
| `ownership_challenge` | text | TEXT | None. |
| `ownership_failed_at` | none | INTEGER (ms, UTC) | New (0019): the last counted proof failure. The conversion gives `NULL`. |

#### `monitoring_accounts`

Source: `monitoring_accounts`. Target: `monitoring_accounts`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `email` | varchar | TEXT | None. |
| `email_digest` | bytea | BLOB | None. |
| `verified_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `monitoring_memberships`

Source: `monitoring_memberships`. Target: `monitoring_memberships`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `account_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `role` | varchar | TEXT | None. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `monitoring_pending_setups`

Source: `monitoring_pending_setups`. Target: `monitoring_pending_setups`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `website_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `email` | varchar | TEXT | None. |
| `email_digest` | bytea | BLOB | None. |
| `locale` | varchar | TEXT | None. |
| `purpose` | varchar | TEXT | None. |
| `state` | varchar | TEXT | None. |
| `proof_method` | varchar | TEXT | None. |
| `proof_version` | integer | INTEGER | None. |
| `challenge_expires_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `expires_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `cancelled_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `consumed_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `monitoring_browser_sessions`

Source: `monitoring_browser_sessions`. Target: `monitoring_browser_sessions`. Production rows (2026-12-02): 5.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `pending_setup_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `email_digest` | bytea | BLOB | None. |
| `token_digest` | bytea | BLOB | None. |
| `authenticated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `last_used_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `idle_expires_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `expires_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `revoked_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `account_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |

#### `monitoring_access_requests`

Source: `monitoring_access_requests`. Target: `monitoring_access_requests`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `pending_setup_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `purpose` | varchar | TEXT | None. |
| `email` | varchar | TEXT | None. |
| `email_digest` | bytea | BLOB | None. |
| `token_digest` | bytea | BLOB | None. |
| `expires_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `consumed_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `revoked_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `activated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `account_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `source_session_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `selected_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |

#### `monitoring_policies`

Source: `monitoring_policies`. Target: `monitoring_policies`. Production rows (2026-12-02): 4.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `version` | integer | INTEGER | None. |
| `request_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `schema_version` | varchar | TEXT | None. |
| `methodology_version` | varchar | TEXT | None. |
| `profile` | varchar | TEXT | None. |
| `baseline_scan_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `required_checks` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `exceptions` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `monitoring_runs`

Source: `monitoring_runs`. Target: `monitoring_runs`. Production rows (2026-12-02): 187.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `scan_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `policy_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `baseline_scan_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `scheduled_for` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `status` | varchar | TEXT | None. |
| `conclusion` | varchar | TEXT | None. |
| `severity` | varchar | TEXT | None. |
| `methodology_changed` | boolean | INTEGER (0 or 1) | CHECK or contract CHECK keeps the value. |
| `result` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `evaluated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `monitoring_alerts`

Source: `monitoring_alerts`. Target: `monitoring_alerts`. Production rows (2026-12-02): 12.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `run_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `kind` | varchar | TEXT | None. |
| `payload` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `event_key` | varchar | TEXT | None. |

#### `monitoring_channels`

Source: `monitoring_channels`. Target: `monitoring_channels`. Production rows (2026-12-02): 4.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `request_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `kind` | varchar | TEXT | None. |
| `target` | varchar | TEXT | None. |
| `status` | varchar | TEXT | None. |
| `secret_version` | integer | INTEGER | None. |
| `verified_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `access_managed` | boolean | INTEGER (0 or 1) | CHECK or contract CHECK keeps the value. |

#### `monitoring_deliveries`

Source: `monitoring_deliveries`. Target: `monitoring_deliveries`. Production rows (2026-12-02): 12.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `alert_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `channel_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `status` | varchar | TEXT | None. |
| `attempts` | integer | INTEGER | None. |
| `last_error` | varchar | TEXT | None. |
| `delivered_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `monitoring_events`

Source: `monitoring_events`. Target: `monitoring_events`. Production rows (2026-12-02): 17.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `kind` | varchar | TEXT | None. |
| `event_key` | varchar | TEXT | None. |
| `data` | jsonb | TEXT (JSON) | The 2 048-byte CHECK measures the compact JSON text. PostgreSQL measures `jsonb::text`, which has spaces, so D1 accepts slightly larger objects. |
| `occurred_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `mcp_event_subscriptions`

Source: `mcp_event_subscriptions`. Target: `mcp_event_subscriptions`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `event_name` | varchar | TEXT | None. |
| `callback_url` | text | TEXT | None. |
| `principal_digest` | bytea | BLOB | None. |
| `secret_ciphertext` | bytea | BLOB | None. |
| `previous_secret_ciphertext` | bytea | BLOB | None. |
| `previous_secret_expires_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `expires_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `activated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `verified_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `status` | varchar | TEXT | None. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `mcp_event_deliveries`

Source: `mcp_event_deliveries`. Target: `mcp_event_deliveries`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `subscription_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `alert_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `status` | varchar | TEXT | None. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

### Outcomes and discoverability

#### `crawler_source_snapshots`

Source: `crawler_source_snapshots`. Target: `crawler_source_snapshots`. Production rows (2026-12-02): 435.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `registry_version` | text | TEXT | None. |
| `provider` | text | TEXT | None. |
| `crawler_identity` | text | TEXT | None. |
| `source_url` | text | TEXT | None. |
| `provider_creation_time` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `fetched_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `etag` | text | TEXT | None. |
| `content_sha256` | bytea | BLOB | None. |
| `cidrs` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `activation_set_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `active_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `outcome_import_batches`

Source: `outcome_import_batches`. Target: `outcome_import_batches`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `request_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `source_type` | text | TEXT | None. |
| `schema_version` | text | TEXT | None. |
| `content_sha256` | bytea | BLOB | None. |
| `classifier_version` | text | TEXT | None. |
| `status` | text | TEXT | None. |
| `source_date_from` | date | TEXT (`YYYY-MM-DD`) | CHECK `x = date(x)`. |
| `source_date_to` | date | TEXT (`YYYY-MM-DD`) | CHECK `x = date(x)`. |
| `source_timezone` | text | TEXT | None. |
| `source_scope` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `accepted_rows` | integer | INTEGER | None. |
| `rejected_rows` | integer | INTEGER | None. |
| `unverified_rows` | integer | INTEGER | None. |
| `error_code` | text | TEXT | None. |
| `retention_expires_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `outcome_daily_metrics`

Source: `outcome_daily_metrics`. Target: `outcome_daily_metrics`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `import_batch_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `date` | date | TEXT (`YYYY-MM-DD`) | CHECK `x = date(x)`. |
| `metric_key` | text | TEXT | None. |
| `provider` | text | TEXT | None. |
| `product` | text | TEXT | None. |
| `classifier_version` | text | TEXT | None. |
| `crawler_source_snapshot_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `evidence_kind` | text | TEXT | None. |
| `status_class` | integer | INTEGER | None. |
| `value_decimal` | numeric | REAL | Search Console values (CTR, position) have far fewer than 15 significant digits. |
| `value_integer` | bigint | INTEGER | None. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `outcome_interventions`

Source: `outcome_interventions`. Target: `outcome_interventions`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `request_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `occurred_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `kind` | text | TEXT | None. |
| `title` | text | TEXT | None. |
| `related_scan_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `discoverability_observation_batches`

Source: `discoverability_observation_batches`. Target: `discoverability_observation_batches`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `request_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `schema_version` | text | TEXT | None. |
| `probe_set_version` | text | TEXT | None. |
| `probe_set_hash` | bytea | BLOB | None. |
| `probe_set_snapshot` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `content_sha256` | bytea | BLOB | None. |
| `provider` | text | TEXT | None. |
| `model` | text | TEXT | None. |
| `locale` | text | TEXT | None. |
| `provenance` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `observation_count` | integer | INTEGER | None. |
| `experimental` | boolean | INTEGER (0 or 1) | CHECK or contract CHECK keeps the value. |
| `included_in_score` | boolean | INTEGER (0 or 1) | CHECK or contract CHECK keeps the value. |
| `causal_claim` | boolean | INTEGER (0 or 1) | CHECK or contract CHECK keeps the value. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

#### `discoverability_observations`

Source: `discoverability_observations`. Target: `discoverability_observations`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `batch_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `monitored_site_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `provider` | text | TEXT | None. |
| `model` | text | TEXT | None. |
| `locale` | text | TEXT | None. |
| `probe_key` | text | TEXT | None. |
| `prompt_sha256` | bytea | BLOB | None. |
| `status` | text | TEXT | None. |
| `position` | integer | INTEGER | None. |
| `citation_url` | text | TEXT | None. |
| `answer_summary` | text | TEXT | None. |
| `evidence_source` | text | TEXT | None. |
| `evidence` | text | TEXT | None. |
| `observed_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `provenance` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `experimental` | boolean | INTEGER (0 or 1) | CHECK or contract CHECK keeps the value. |
| `included_in_score` | boolean | INTEGER (0 or 1) | CHECK or contract CHECK keeps the value. |
| `causal_claim` | boolean | INTEGER (0 or 1) | CHECK or contract CHECK keeps the value. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

### Site audits

#### `site_audit_orders`

Source: `site_audit_orders`. Target: `site_audit_orders`. Production rows (2026-12-02): 5.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `url` | text | TEXT | None. |
| `owner_hash` | varchar | TEXT | None. |
| `plan` | varchar | TEXT | None. |
| `amount_cents` | integer | INTEGER | None. |
| `currency` | varchar | TEXT | None. |
| `max_pages` | integer | INTEGER | None. |
| `status` | varchar | TEXT | Adds a CHECK for the Ecto.Enum values. |
| `checkout_id` | varchar | TEXT | None. |
| `payment_intent_id` | varchar | TEXT | None. |
| `paid_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `recheck_deadline` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `checkout_url` | text | TEXT | None. |

#### `site_audit_runs`

Source: `site_audit_runs`. Target: `site_audit_runs`. Production rows (2026-12-02): 0.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `order_id` | uuid | TEXT (UUID, 36 characters) | Lower-case text. |
| `sequence` | integer | INTEGER | None. |
| `status` | varchar | TEXT | Adds a CHECK for the Ecto.Enum values. |
| `report` | jsonb | dropped | Moves to the R2 object `site-audits/<run id>/<generation>.json`. A report of 500 pages can pass the 2 MB row limit. `report_sha256` names the object version. |
| `error` | text | TEXT | None. |
| `attempts` | integer | INTEGER | None. |
| `started_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `completed_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `updated_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |
| `progress` | jsonb | TEXT (JSON) | `json_valid` CHECK. |
| `generation` | integer | INTEGER | None. |
| `report_sha256` | none | BLOB | New. SHA-256 of the R2 report object. |

#### `site_audit_events`

Source: `site_audit_events`. Target: `site_audit_events`. Production rows (2026-12-02): 7.

| Column | PostgreSQL | D1 | Change |
| --- | --- | --- | --- |
| `id` | varchar | TEXT | None. |
| `inserted_at` | timestamp (µs) | INTEGER (ms, UTC) | Microseconds are truncated to milliseconds. |

### Later migrations

| Migration | Change |
| --- | --- |
| `0003_probe_runs.sql`, `0007_drop_probe_runs.sql` | A table of probe runs. `0007` drops it again. |
| `0004_report_email_sent_at.sql` | `report_requests.email_sent_at`: the claim of the report e-mail |
| `0005_email_keys.sql` | `email_key` on `leads`, `monitoring_accounts`, `monitoring_pending_setups` and `monitoring_access_requests`, `monitored_sites.access_email_key`, `monitoring_channels.target_key`. The unique indexes move to the key columns. |
| `0006_access_digest_keys.sql` | `email_digest_key_id` on `monitoring_accounts`, `monitoring_pending_setups`, `monitoring_access_requests` and `monitoring_browser_sessions`, `monitored_sites.access_email_digest_key_id` |
| `0008_site_audit_crawl.sql`, `0009_monitoring_outbox.sql` | See [New tables](#new-tables) |
| `0010_benchmark_document_missing.sql` | `benchmark_observations.document_missing_since`: the time when the R2 document of the scan was missing for the first time |
| `0011_rankings_read_model.sql` | `ranking_score_counts`, `ranked_category_scores`, `website_trigrams`, `trigram_counts`, `trigram_positions` and their triggers (see [Stored projections](#stored-projections)) |
| `0012_site_audit_access_links.sql` | `site_audit_access_links`: the SHA-256 of each used access link of an order, so a link works one time |
| `0013_ranking_restart.sql` | Only the newest completed scan of a website can rank, and only with methodology `2027-01`. The view `current_ranked_results` holds the rule. |
| `0014_outcome_crawler_identity.sql` | `outcome_daily_metrics.crawler_identity`, also part of the unique index |
| `0015_ranking_headlines.sql` | `scans.ranking_headline` and `ranking_retry_at`, `unranked_results`, `ranking_category_counts`, and the views that fill them |
| `0016_drop_browser_probe.sql` | See [Browser probe](#browser-probe-dropped) |
| `0017_report_request_site.sql` | `report_requests.site`: the site of the visitor, `isagentready` or `webmcpaudit` |

### New tables

#### Durable crawl of a site audit (`0008_site_audit_crawl.sql`)

Elixir ran an audit in one job and kept the crawl in memory. The new stack audits one page per step and stores each step in one batch (`SiteAudits.saveCrawlStep`), so a restarted audit continues at the last stored step.

| Table or column | Content |
| --- | --- |
| `site_audit_runs.crawl_state` | The counters, the robots rules and the reasons of the crawl, as JSON. `NULL` before the first step. |
| `site_audit_runs.crawl_position` | The count of stored steps of the current generation. A step writes only at the position that it read (compare-and-set). A retry resets it to 0. |
| `site_audit_urls` | One row per discovered URL, key `(run_id, generation, seq)`. 2 500 URLs can pass the 2 MB limit of one column. |
| `site_audit_pages` | One row per audited page, key `(run_id, generation, position)`, the compact page record as JSON. |

The conversion creates no rows in these tables: Elixir has no stored crawl.

#### Monitoring outbox (`0009_monitoring_outbox.sql`)

Elixir inserts an Oban job in the transaction that needs it. A Worker sends a queue message or starts a workflow only after its batch, so the batch writes an outbox row, and the sender marks it sent. See "Sends after a committed batch" in [monitoring-domain.md](monitoring-domain.md).

| Table or column | Content |
| --- | --- |
| `monitoring_outbox` | One row per send: `channel_email` (the confirmation e-mail of a new e-mail channel) or `scan_start` (the start of a new scan). `payload` holds the ids of the send as JSON, `claimed_at` the claim of one sender, `sent_at` the end. |

The conversion creates no rows in this table: Elixir keeps the jobs in Oban.

#### Page scans (`0018_page_scans.sql`)

A page scan reads one URL with a path and gives a page score from 0 to 100, without a letter grade. It is a separate scan stream. No page scan writes a row in `scans`, `scan_categories`, `scan_checkpoints` or `websites`, so the site grade, the rankings, the badge, the sitemap, monitoring and the benchmarks cannot change. The migration adds two tables, their indexes and one trigger. It changes no existing table, view or trigger, so it needs no contract step.

`page_targets`: one row per scanned page. It has no reference to `websites`.

| Column | D1 | Meaning |
| --- | --- | --- |
| `id` | TEXT (UUID) | The target |
| `domain` | TEXT | The domain of the website rule of `scanTarget`, as in `websites.domain` |
| `origin` | TEXT | `https://` or `http://` plus `domain`, without the final slash. A CHECK refuses another form. |
| `path` | TEXT | The normalized path, from `/` on, without the query and the fragment. A CHECK requires the leading `/` and at most 1024 bytes. The API normalizes the path before the write. |
| `inserted_at` | INTEGER (ms, UTC) | Creation time |
| `last_scanned_at` | INTEGER (ms, UTC) | The completion time of the newest completed page scan. The completion batch writes it. |

The target URL is `origin` plus `path`. A page scan creates no `websites` row and changes none. `findOrCreateWebsite` keeps the URL of the first row of a domain, and the site workflow scans that URL. A website row that a page scan created would choose the scheme of each later site scan of the domain. Two targets with the same path and another scheme are two pages.

`page_scans`: one row per page scan of a target.

| Column | D1 | Meaning |
| --- | --- | --- |
| `id` | TEXT (UUID) | The page scan. It is also the name of the Workflow instance and of the Durable Objects of the scan. |
| `target_id` | TEXT (UUID) | The target. A target delete removes its page scans (cascade). |
| `status` | TEXT | `pending`, `running`, `completed`, `failed` or `canceled`, as `scans.status` |
| `methodology_version` | TEXT | The methodology version of the scan. Required. |
| `outcome` | TEXT | `scored`, `not_measurable` or `incomplete`. Required when `status` is `completed`. |
| `page_score` | INTEGER | 0 to 100. A CHECK requires a score exactly when the outcome is `scored`. |
| `scan_duration_ms` | INTEGER | As `scans.scan_duration_ms` |
| `error_message` | TEXT | The message of a failed page scan |
| `started_at`, `completed_at`, `inserted_at`, `updated_at` | INTEGER (ms, UTC) | As in `scans` |
| `document_sha256` | BLOB (32 bytes) | SHA-256 of the R2 object `page-scans/<id>.json`. Required when `status` is `completed`. The trigger `page_scans_document_immutable` refuses a change after the first value. |

Rules:

- At most one `pending` or `running` page scan per target (partial unique index). A site scan and a page scan of one website do not block each other.
- The cooldown key is the target: 1 hour after `completed_at`, the value of the site cooldown. A failed or canceled page scan starts no cooldown.
- No category rows and no checkpoint rows in D1. The rankings, the benchmarks, monitoring and the outcome timeline read those rows in SQL, and none of them reads a page scan. The page report reads the R2 document.
- `PageScanning.ts` follows the write rules of `Scanning.ts`. A new page scan is an INSERT with a plan guard and a batch assertion. A `replace` plan fails the orphan only when its status and `updated_at` are still the values that the caller read, so an orphan that resumed stays as it is. Each status change is a conditional write on `status IN ('pending', 'running')`, so a terminal state never changes. The completion batch writes `page_targets.last_scanned_at` and the page scan row, and both statements check that the page scan is still active.

The conversion creates no rows in these tables: Elixir has no page scans.

#### `benchmark_checkpoint_rates`

No source table. A stored projection of `benchmark_reports.aggregate_snapshot -> stable_checkpoints`. See [Stored projections](#stored-projections).

| Column | D1 | Meaning |
| --- | --- | --- |
| `report_id` | TEXT | The published benchmark report |
| `checkpoint_id` | TEXT | The checkpoint id |
| `denominator` | INTEGER | Observed rows, `skip` included |
| `pass_count`, `partial_count`, `fail_count`, `skip_count` | INTEGER | Rows per status. A CHECK makes the sum equal to `denominator`. |

#### `batch_assertions`

No source table. One row. A statement `UPDATE batch_assertions SET ok = (<condition>) WHERE id = 1` fails its CHECK `batch_assertion_failed` when the condition is false, and the batch rolls back. See [PostgreSQL features and their replacement](#postgresql-features-and-their-replacement).

## R2 scan document

Key: `scans/<scan id>.json`. One object per completed scan. Failed and canceled scans have no object: production has no failed scan with results (measured).

Object properties:

| Property | Value |
| --- | --- |
| Body | Compact JSON, UTF-8, gzip |
| `Content-Type` | `application/json` |
| `Content-Encoding` | `gzip` |
| Custom metadata `schema` | `scan-document/1` |
| Custom metadata `sha256` | Hex SHA-256 of the uncompressed JSON. Equal to `scans.document_sha256`. |

Content:

```json
{
  "schema": "scan-document/1",
  "scan": {
    "id": "<uuid>",
    "website_id": "<uuid>",
    "domain": "example.com",
    "url": "https://example.com/",
    "status": "completed",
    "methodology_version": "2026-10-30",
    "rule_revision": 1,
    "overall_score": 72,
    "letter_grade": "B",
    "scan_duration_ms": 10033,
    "inserted_at": "2026-11-30T10:00:00.123456Z",
    "started_at": "2026-11-30T10:00:01.234567Z",
    "completed_at": "2026-11-30T10:00:11.345678Z",
    "training_exposure": {},
    "waf_info": {},
    "profile_results": {},
    "surface_classification": {},
    "score_components": {}
  },
  "categories": [
    {
      "category": "discovery",
      "score": 61,
      "max_score": 100,
      "weight": 30,
      "checkpoints": [
        {
          "checkpoint_id": "1.1",
          "name": "HTTP bot accessibility",
          "status": "pass",
          "score": 4,
          "max_score": 4,
          "reason_code": null,
          "evidence_tier": "standard",
          "score_role": "core",
          "profile_applicability": ["ai_search_visibility"],
          "surface_applicability": ["content"],
          "details": "...",
          "details_bindings": {},
          "recommendation": "...",
          "recommendation_bindings": {},
          "why": "...",
          "code_example": "...",
          "references": [],
          "observed": {}
        }
      ]
    }
  ],
  "public_snapshot": null
}
```

Field rules:

- `scan` holds the scan row without `lead_id`, `error_message`, `updated_at` and the `ranking_*` columns. `lead_id` links a scan to a person, so it stays only in D1. `error_message` exists only for failed scans. The `ranking_*` columns are a projection: D1 is their source, and the application can compute them again from this document.
- Timestamps are ISO 8601 UTC strings with microseconds. The document keeps the full PostgreSQL precision. D1 keeps milliseconds.
- `categories` and `checkpoints` keep every PostgreSQL column except the surrogate ids and the row timestamps. Order: categories by name, checkpoints by `checkpoint_id`, so that the bytes and the SHA-256 do not depend on the database order.
- `public_snapshot` is the locale-complete public report of the scan, or `null` for scans from before the snapshot migration. 3 668 completed scans have a snapshot and 10 931 do not (measured). The application builds the report of a scan without a snapshot from `scan` and `categories`, as the legacy projection in `PublicReport` did.
- The document never changes after the D1 completion batch sets `scans.document_sha256`. The trigger `scans_document_immutable` rejects a second hash. This replaces the PostgreSQL trigger `scan_public_snapshot_immutable`.

Write order at completion: the scan Workflow writes the R2 object first, then runs the D1 completion batch. A reader finds a scan as `completed` only after the batch, so a completed scan always has its object. The write is create-only (`onlyIf: { etagDoesNotMatch: "*" }`; on local R2 a second put returns `null`, measured). A Workflow retry, or a second attempt at the same time, thus keeps the first object and gets its SHA-256 for the batch. An orphan object from a scan that never completes is harmless. A monthly check can list objects without a completed row.

### Repair of a corrupt scan document

`ScanDocumentStore.put` writes only a free key. When the stored object of a scan is corrupt (the gzip does not decompress, or the SHA-256 differs from `scans.document_sha256`), every later `put` for that scan fails with `ScanDocumentError`, and the scan Workflow cannot finish. An operator repairs it by hand:

1. Read `scans.document_sha256` of the scan. A completed scan has one; a scan that is not completed has none.
2. For a scan that is not completed, delete the object `scans/<scan id>.json`. The next Workflow attempt writes it again.
3. For a completed scan, rebuild the document from the source of the scan (for converted scans, the conversion export). Check that its SHA-256 equals `document_sha256`. Then replace the object with a normal put (not create-only), with the same metadata.
4. Never change `document_sha256`: the trigger `scans_document_immutable` rejects it.

### Why each field stays in D1

| D1 column | Reader that needs it in SQL |
| --- | --- |
| `scans.id`, `website_id` | Every join |
| `scans.status` | Lifecycle conditions, the unique active scan, ranking and history filters |
| `scans.methodology_version` | History list, monitoring baseline filter, benchmark methodology check |
| `scans.overall_score`, `letter_grade` | Benchmark analysis, monitoring baseline filter, API and A2A headline of the raw score |
| `scans.ranking_*` | Rankings order and filters, badge, history, sitemap, API v1 and v2 |
| `scans.stable_core_score` | Monitoring baseline filter (`RecommendedBaseline.eligible/2`) |
| `scans.started_at`, `completed_at`, `inserted_at`, `updated_at` | Order, cooldown, stale scan cleanup |
| `scans.scan_duration_ms` | Operations. 4 bytes. |
| `scans.error_message` | Failed scans have no document |
| `scans.lead_id` | Foreign key to `leads`. No application query sets it or filters on it. |
| `scans.document_sha256` | Integrity of the R2 object, immutability rule |
| `scan_categories.*` | Rankings rows, category sort, compare, scan page header |
| `scan_checkpoints.status`, `score`, `max_score` | Ranking highlights, benchmark rates, monitoring evaluation, outcome timeline |
| `scan_checkpoints.reason_code` | Monitoring evaluation and the outcome timeline compare reason codes between scans |
| `scan_checkpoints.evidence_tier`, `score_role` | Benchmark rates leave out experimental checkpoints. Monitoring separates core from bonus checkpoints. |
| `scan_checkpoints.category` | Grouping per category without the catalog |

## Stored projections

| Projection | Update rule | Query that it replaces |
| --- | --- | --- |
| `websites.latest_ranked_scan_id`, `latest_ranked_overall_score`, `latest_ranked_completed_at`, `latest_ranked_inserted_at` | The triggers `scans_latest_ranked_after_insert`, `_after_update` and `_after_delete` (now in `0013` and `0015`) take the newest completed scan of the website. Order: `completed_at DESC, inserted_at DESC, id DESC`. The columns are NULL unless that scan has methodology `2027-01`, projection version 3 or later, a `scored` headline and a ranking score. The update trigger fires only when the status, the website, the methodology, the ranking score, a time, the projection version or the headline changes. | The PostgreSQL triggers `maintain_latest_ranked_scan` and `refresh_latest_ranked_scan`. All ranking queries read these columns: `Scanning.ranking_websites_query/1`, `ranked_scan_page_query/1`, `rankings_stats/1`, `count_ranked_websites/0`, `fetch_ranked_badge/1`. |
| `scans.ranking_overall_score`, `ranking_letter_grade`, `ranking_profile_results`, `ranking_v1_profile_results`, `ranking_projection_version` | The completion batch writes them. The application computes them from the scan document with the canonical projection (`rankingProjection` in `apps/api/src/scans/document.ts`). A scan with a report 4.0 headline gets version 3 and `ranking_headline`. Every other scan gets version 2. A Cron Trigger job (`apps/api/src/scans/backfill.ts`) reads the document of each `2027-01` scan below version 3 and writes its projection. When a document is not readable, `ranking_retry_at` holds the time of the next try. | `Scanning.stale_ranking_projections/1`, which projects old rows on read. All 14 599 converted scans had version 2 (measured), so the TypeScript port has no read fallback. |
| `scans.stable_core_score` | The completion batch writes the integer `score_components.stable_core.score`, or NULL when the value is not an integer. | The fragment on `score_components` in `RecommendedBaseline.eligible/2`. The filter becomes `(overall_score IS NOT NULL OR stable_core_score IS NOT NULL)`. 7 100 scans have the value (measured). |
| `ranking_score_counts` | Triggers on `websites` count the ranked websites per industry and score. The industry `''` is the total. | The totals and the statistics of the rankings pages |
| `ranked_category_scores`, `ranking_category_counts` | Triggers on `websites` and `scan_categories` store the percentage of each category of a ranked website in `ranked_category_scores`. Triggers on that table count its rows in `ranking_category_counts` per category, industry and overall score. | The category sort and its totals |
| `website_trigrams`, `trigram_counts` | Triggers on `websites` store the trigrams of each domain. `trigram_positions` holds the numbers that split a domain. | The domain search |
| `unranked_results` | The trigger `websites_refresh_unranked` stores the newest completed scan of a website that does not rank, with its group (`not-measurable`, `incomplete` or `historical`) and reason. | The unranked lists |
| `benchmark_checkpoint_rates` | The publish batch: `INSERT INTO benchmark_checkpoint_rates SELECT ...` (see `09_checkpoint_catalog.sql`, statement `checkpoint_rates_build`) while the report is `ready`, then `UPDATE benchmark_reports SET status = 'published'`. Triggers reject rates for a report that is not `ready`, and any change after publication. | `CheckpointCatalog.Aggregate.load_rows/0`, which reads the complete `aggregate_snapshot` of the latest published report and keeps it in ETS for 10 minutes. A checkpoint page now reads one row. |

The rankings pages read no aggregate over all ranked websites. [rankings-pages.md](rankings-pages.md) describes their read model.

## PostgreSQL features and their replacement

### Why the replacements are safe

D1 runs the statements of one database one at a time on the primary instance. A `batch` runs in one transaction: all statements succeed or all roll back (measured with the real binding in `test/stack/d1-batch.test.ts`). From this follow three patterns:

1. **Conditional write.** One statement checks and writes: `UPDATE ... WHERE <expected state> RETURNING ...`, `INSERT ... SELECT ... WHERE <condition>`, or `INSERT ... ON CONFLICT ... DO UPDATE ... WHERE <condition>`. No other write can run between the check and the write. The caller reads `meta.changes` or the returned rows.
2. **Batch.** Several statements in one `batch`. Each statement that depends on the state carries its own condition. Two more tools make a batch safe after a read in application code:
   - `changes()` in a statement reads the row count of the statement before it in the same batch (measured). Example: `INSERT INTO runs SELECT ... WHERE changes() = 1`.
   - A batch assertion stops the batch: `UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1`. The first statement of such a batch is a compare-and-set on the values that the application read. If another write changed them, the compare-and-set changes no row, the assertion fails with `batch_assertion_failed`, and the batch rolls back (measured). The application reads again and retries.
3. **Durable Object.** For counters with time windows (scan quota, access rate limits) and for schedules (one alarm per monitored site). A Durable Object serializes the decisions for one key. Input gates do not cover D1 calls, because D1 calls are not Durable Object storage calls. A Durable Object that reads D1, decides and writes must run that section under its own lock (a promise chain), not only under the input gate.

Read replicas: when the Worker uses the D1 Sessions API, a read can be stale. The patterns above stay safe, because the batch checks the state again on the primary. A flow that reads and then decides uses the primary for the read (session `first-primary`), so that retries are rare.

Time: the data layer takes the time from the Effect `Clock` and binds it as a parameter, also in a conditional write that compares with a stored expiry (`clock_timestamp()` and `CURRENT_TIMESTAMP` in PostgreSQL). The Worker clock and the D1 clock agree within milliseconds, and the tests control the time through `TestClock`. The database clock decided in Elixir because several Fly machines could write.

Oban jobs inside a transaction (an outbox) become a Workflow or a Queue message after the batch. The Workflow instance id is the id of the row that it serves (scan id, run id, report request id). A second create call with the same id fails, and the caller treats that failure as success. A cron sweeper finds rows that wait for work without a live instance and creates the instance. The Elixir code already has this repair path for scans (`active_scan_has_live_job?/1` and the replacement of an orphan scan).

### Call sites

Kinds: **C** conditional write, **B** batch, **B+A** batch with a compare-and-set and a batch assertion, **DO** Durable Object, **W** Workflow or Queue, **Q** a query rewrite without a write.

#### `lib/isagentready/scanning.ex`

| Function | PostgreSQL feature | Replacement | Kind | Why it is safe |
| --- | --- | --- | --- | --- |
| `mark_scan_running/1` | `update_all` with `select` (RETURNING) | `UPDATE scans SET status = 'running', started_at = ? WHERE id = ? AND status IN ('pending', 'running') RETURNING *` | C | One statement |
| `save_scan_results/2`, `mark_scan_completed/2` (`complete_scan_transaction/4`) | Transaction, `FOR UPDATE`, one INSERT per row | The Workflow writes the R2 document, then one batch: `INSERT INTO scan_categories ... SELECT ... FROM json_each(?) WHERE EXISTS (active scan)`, `INSERT INTO scan_checkpoints ... SELECT ... FROM json_each(?) WHERE EXISTS (active scan)`, `UPDATE scans SET status = 'completed', ranking_*, stable_core_score, document_sha256 ... WHERE id = ? AND status IN ('pending', 'running')`. The trigger updates the ranking projection. | B | Every statement checks that the scan is still active, inside one serial transaction. After a cancel, the batch changes no row and the caller returns `:not_completable`. A second completion is a no-op (tested in `schema_rules.sh`). |
| `mark_scan_failed/2`, `conditional_scan_update/4` | Transaction, `FOR UPDATE` | `UPDATE scans SET ... WHERE id = ? AND status IN ('pending', 'running')` | C | One statement |
| `save_training_exposure/2`, `save_waf_info/2` | Transaction, `FOR UPDATE` | No D1 write. The values stay in the Workflow state and go into the R2 document. | none | Nothing to serialize |
| `cancel_scan/1` | `update_all` with RETURNING, `Oban.cancel_all_jobs` with `fragment("?->>'scan_id' = ?")` | Conditional UPDATE to `canceled`, then terminate the Workflow instance with id = scan id | C, W | A late completion finds the scan `canceled` and changes no row |
| `initiate_scans/3` (`initiation_multi/4`) | Advisory locks per quota bucket, capacity preflight, scan inserts, Oban inserts, quota upsert, one transaction | 1. The scan quota Durable Object of the actor reserves the units. 2. One batch: per planned scan a conditional INSERT (no active scan, no completed scan inside the cooldown), each followed by a batch assertion `changes() = 1`. 3. The Worker creates one Workflow per new scan. 4. The Durable Object confirms the reservation after a successful batch, or releases it when the batch failed. After `batch_assertion_failed` the Worker plans again, as the Elixir retry does. | DO, B+A, W | The Durable Object serializes all quota decisions for one actor. A scan that loses a race fails the batch, so no unit is charged for a scan that does not exist. The partial unique index `scans_website_id_active_unique` serializes active scans per website. |
| `validate_expected_completed_scan/4`, `locked_active_or_recent_scan/3` | `FOR UPDATE` on the newest scan | `INSERT INTO scans ... SELECT ... WHERE ifnull((SELECT status = 'completed' AND id = ? FROM scans WHERE website_id = ? AND (<active> OR <recent completed>) ORDER BY inserted_at DESC LIMIT 1), 1)`, then a batch assertion. No newest scan passes, as `:no_completed_cooldown` does in Elixir. | B+A | The check and the insert are one statement. A changed newest scan fails the assertion, and the caller maps it to `:active_scan_changed` or `:starting_scan_changed` after a new read. |
| `maybe_replace_active_scan/3` | `update_all` in a Multi step | Batch: `UPDATE scans SET status = 'failed' ... WHERE id = ? AND status = ? AND updated_at = ?` with the values that the caller read, batch assertion, then the scan INSERT | B+A | When the orphan changed after the read, the batch fails and the caller plans again, as the `:active_scan_changed` retry does |
| `find_or_create_website/1` | Insert, rescue the unique error, read again | Batch: `INSERT INTO websites ... ON CONFLICT (domain) DO NOTHING`, `SELECT ... WHERE domain = ?` | B | The unique index decides |
| `active_scan_has_live_job?/1`, `stale_scan_query/1` | `fragment("?->>'scan_id' = ?")` on `oban_jobs.args`, `parent_as` subquery | Workflow instance status by id = scan id | W | No JSON query |
| `get_queue_position/1` | Count on `oban_jobs` | `SELECT count(*) FROM scans WHERE status = 'pending' AND inserted_at <= ?` (index `scans_active_index`) | Q | Read only |
| `cleanup_stale_scans/1`, `cleanup_stale_scan/2` | `FOR UPDATE` on the scan and on its jobs | Cron trigger: select candidates, check the Workflow status, then `UPDATE scans SET status = 'failed' ... WHERE id = ? AND status = ? AND coalesce(started_at, updated_at) < ?`, then terminate the instance | C, W | A Workflow that completes later finds the scan `failed` and changes no row |
| `backfill_canonical_ranked_scores/1` | Transaction per page, `update_all` | Backfill Workflow, one conditional UPDATE per scan (`ranking_projection_version < ?`) | C, W | Each update is one statement. The trigger keeps the projection. |
| `rankings_stats/1` | `COUNT(*) FILTER (WHERE ...)` | `sum(<condition>)` | Q | Read only |
| `ranking_categories_by_scan/1` | Window function, `IN` list | Same window function. The ids are one JSON parameter (`04_rankings_rows.sql`). | Q | Read only |
| `ranking_website_order/3`, `rankings_order/3` | `fragment("CASE WHEN ? > 0 THEN (?::float / ?::float) * 100 ELSE 0 END")` | `CASE WHEN max_score > 0 THEN score * 100.0 / max_score ELSE 0 END` | Q | Read only. The two expressions can differ in the last bit, but the sort order is the same for every score and maximum pair up to 150. |
| `rankings_filter_search/2` | `ilike` | `instr(lower(domain), lower(?)) > 0`. D1 refuses a LIKE pattern over 50 bytes, so a search over 48 characters failed with LIKE (measured in local workerd). `instr` has no wildcard to escape. All stored domains are lower case (measured). | Q | Read only |
| `list_scanned_domains_for_sitemap/0` | `INNER LATERAL JOIN` | Correlated subquery (`11_sitemap_badge.sql`) | Q | Read only |
| `request_report/3` | Insert, rescue the unique error | `INSERT ... ON CONFLICT (scan_id, lead_id) DO NOTHING`, then `SELECT` | B | The unique index decides |
| `complete_report_request/2` | `Ecto.Multi`, `FOR UPDATE`, Oban insert | Report Workflow step 1: batch `INSERT INTO reports ... ON CONFLICT (scan_id, lead_id) DO NOTHING`, `UPDATE report_requests SET status = 'completed' WHERE id = ?`. Step 2: send the e-mail. | B, W | The unique index makes step 1 idempotent. The send step claims the send first, and a retry uses the same idempotency key at the mail provider (see open questions). |
| `increment_download_count/1` | `update_all inc:` | `UPDATE reports SET download_count = download_count + 1 WHERE id = ?` | C | One statement |

#### `lib/isagentready/rate_limit.ex`

| Function | PostgreSQL feature | Replacement | Kind | Why it is safe |
| --- | --- | --- | --- | --- |
| `scan_quota_preflight/3`, `scan_quota_consume/3`, `new_scan_quota_multi/3` | Advisory lock per bucket, `date_trunc`, `interval`, upsert `count + EXCLUDED.count` | Scan quota Durable Object per actor. Its storage keeps the counts per hour window. | DO | One object serializes all decisions for one actor |
| `cleanup_expired_scan_buckets/0` | CTE, `ctid`, `FOR UPDATE SKIP LOCKED`, `DELETE USING` | A Durable Object alarm deletes expired windows | DO | No shared table |
| `check_monitoring_access/2`, `check_all/2`, `check_durable_buckets/2` | Six advisory locks, `clock_timestamp()`, upserts | Rate limit Durable Object per bucket key (email digest, IP) with minute, hour and day windows. The Workers Rate Limiting binding accepts only 10 or 60 second periods, so it cannot hold the hour and day windows. | DO | One object per key |
| Hammer with ETS | Memory per node | Workers Rate Limiting binding for the short API, MCP, badge and tool limits | none | The limit is approximate per location, as Hammer is per node today |

#### `lib/isagentready/monitoring.ex` and `monitoring/*`

All writes that change one monitored site go through the site Durable Object that the plan adds for the schedule alarm. The Durable Object orders the requests for one site. Each batch still starts with a compare-and-set, so a write from another path (an owner request, a delivery) cannot be lost.

| Function | PostgreSQL feature | Replacement | Kind | Why it is safe |
| --- | --- | --- | --- | --- |
| `schedule_due_sites/0`, `due_site_ids/1`, `schedule_site/2` | `FOR UPDATE SKIP LOCKED`, Multi with advisory quota lock, scan insert, run insert, Oban insert, `next_run_at` update | The site alarm fires. The Durable Object reserves quota, then one batch: a conditional scan INSERT when no scan is active, `INSERT INTO monitoring_runs SELECT ... FROM scans WHERE website_id = ? AND status IN ('pending', 'running')`, batch assertion `changes() = 1`, `UPDATE monitored_sites SET next_run_at = ? WHERE id = ? AND next_run_at = ?`, batch assertion. The run takes the active scan, new or not, so the same batch also covers the plan that reuses an active scan. The quota is confirmed only when `meta.changes` of the scan INSERT is 1. Then the Workflows start. | DO, B+A, W | A user scan that becomes active first is reused, so the slot is not lost (tested in `schema_rules.sh`). The compare-and-set on `next_run_at` and the unique index `(monitored_site_id, scheduled_for)` stop a second run for one slot. |
| `defer_due_site/2` | Transaction, `FOR UPDATE` | `UPDATE monitored_sites SET next_run_at = ?, deferred_scheduled_for = coalesce(deferred_scheduled_for, next_run_at) WHERE id = ? AND next_run_at = ?` | C | One statement |
| `create_policy/3`, `insert_policy` | Transaction, `FOR UPDATE`, read for idempotency, `version = current + 1` | The application validates the baseline scan. Then one batch: a compare-and-set `UPDATE monitored_sites SET updated_at = ? WHERE id = ? AND status = 'verified' AND ownership_expires_at > <now> AND current_policy_version = ?`, batch assertion, `INSERT INTO monitoring_policies SELECT ..., (SELECT current_policy_version + 1 FROM monitored_sites WHERE id = ?) ... WHERE NOT EXISTS (same request_id)`, `UPDATE monitored_sites SET current_policy_version = current_policy_version + 1 WHERE id = ? AND changes() = 1` (only when the policy INSERT added a row, so a repeated request changes nothing), event INSERT `ON CONFLICT DO NOTHING` | B+A | The site check and the version come from the row inside the batch. The unique indexes on `(monitored_site_id, request_id)` and `(monitored_site_id, version)` stop duplicates. |
| `evaluate_run/1`, `persist_evaluation/2`, `persist_alert_and_deliveries` | Two `FOR UPDATE`, nested transaction, upserts with RETURNING, Oban inserts | The evaluation Workflow computes the result. Then one batch: `UPDATE monitoring_runs SET result = ?, ... WHERE id = ? AND status = 'awaiting_scan'`, batch assertion, `INSERT INTO monitoring_alerts ... ON CONFLICT (event_key) DO NOTHING`, `INSERT INTO monitoring_deliveries SELECT ... FROM monitoring_channels WHERE ... ON CONFLICT DO NOTHING`, the same for `mcp_event_deliveries`. Then Queue messages, one per delivery id. | B+A, W | The run changes once. The unique indexes make the alerts and deliveries idempotent. A message for a delivery that is already final is a no-op. |
| `earlier_run_pending?` | Exists check inside the locked transaction | Part of the compare-and-set: `... AND NOT EXISTS (SELECT 1 FROM monitoring_runs WHERE monitored_site_id = ? AND scheduled_for < ? AND status = 'awaiting_scan')` | B+A | The check and the write are one statement |
| `deliver_email/1`, `locked_delivery` | `FOR UPDATE` with the e-mail send inside the transaction | Claim: `UPDATE monitoring_deliveries SET attempts = attempts + 1, last_error = ? WHERE id = ? AND status = 'pending' AND <no live claim> RETURNING *`. Send outside the database. Finalize with a compare-and-set on the claim. | C | Same pattern as the webhook claim today. No external call holds a lock. |
| `claim_webhook_delivery/1`, `finalize_claimed_webhook`, `retry_claimed_webhook` | `FOR UPDATE`, conditional `update_all` | Conditional UPDATE with RETURNING | C | Already compare-and-set today |
| `disable_claimed_webhook` | Transaction: compare-and-set, then channel update | Batch: compare-and-set on the delivery, `UPDATE monitoring_channels SET status = 'disabled' WHERE id = ? AND changes() = 1` | B | The channel changes only when the claim held |
| `verify_ownership/1`, `with_locked_ownership_snapshot` | `FOR SHARE` on the website, `FOR UPDATE` on the site, snapshot compare | The application reads the snapshot and fetches the proof. A pass or a first or second failure uses `Monitoring.changeSite` with its event. The third failure uses `Monitoring.markOwnershipLost`, which also writes the alert on the latest run and its deliveries. `confirm_recovery_transaction/2` uses `Monitoring.confirmRecovery`, which asserts a verified e-mail channel. Each is one batch: compare-and-set `UPDATE monitored_sites SET ... WHERE id = ? AND ownership_token_version = ? AND ownership_method IS ? AND ownership_challenge IS ? AND status = ?`, batch assertion, event INSERT, optional alert and deliveries | B+A | A changed snapshot fails the assertion. The flow then reads again, as the rollback path does today. |
| `update_site/3`, `activate_site/2` | Transaction, `FOR UPDATE`, events | Batch: compare-and-set on `updated_at` and the fields that the decision used, batch assertion, event INSERTs `ON CONFLICT DO NOTHING` | B+A | Optimistic concurrency on the site row |
| `delete_site/1` | Transaction, `delete_all`, cascades, the event trigger with `pg_trigger_depth()` | Batch: `DELETE FROM monitoring_pending_setups WHERE website_id = ?`, `DELETE FROM monitored_sites WHERE id = ?`. The cascade removes the child rows. The trigger `monitoring_events_immutable_delete` allows the cascade and rejects a direct delete (tested). | B | One transaction |
| `create_channel/3`, `create_channel_within_limit` | Transaction, `FOR UPDATE`, count, DNS check inside the transaction | DNS check first. Then one batch: `INSERT INTO monitoring_channels SELECT ... WHERE (SELECT count(*) FROM monitoring_channels WHERE monitored_site_id = ?) < 10 AND NOT EXISTS (same request_id)`, batch assertion, event INSERT. Then the e-mail Queue message. | B+A | The count and the insert are one statement |
| `bump_webhook_secret_version/2` | Transaction, two `FOR UPDATE` | `UPDATE monitoring_channels SET secret_version = secret_version + 1 WHERE id = ? AND monitored_site_id = ? RETURNING secret_version` | C | One statement |
| `delete_cast_channel/2` | Transaction, two `FOR UPDATE`, event | Batch: `DELETE ... WHERE id = ? AND monitored_site_id = ?`, batch assertion, event INSERT | B+A | One transaction |
| `verify_email_channel/1`, `confirm_recovery_transaction` | Transaction, `FOR UPDATE` | Conditional UPDATE on the expected status and token version | C | One statement |
| `create_or_replace_claim/2` | `FOR UPDATE` on a row that may not exist, unique error | `INSERT INTO monitored_sites ... ON CONFLICT (website_id) DO UPDATE SET ... WHERE monitored_sites.status IN (<replaceable>)` | C | The unique index and the condition decide in one statement |
| `database_now/0` | `SELECT clock_timestamp()` | `CAST(unixepoch('subsec') * 1000 AS INTEGER)` in the statement | none | The database clock decides, as today |
| `Accounts.ensure_account/1` | Upsert with RETURNING | `INSERT ... ON CONFLICT (email_key) DO UPDATE SET email_digest = excluded.email_digest, ... RETURNING *` | C | One statement |
| `Accounts.link_site/2`, `transfer_site*` | Nested transaction, `FOR UPDATE` | Batch: compare-and-set on the site, batch assertion, `INSERT INTO monitoring_memberships ... ON CONFLICT (monitored_site_id) DO UPDATE SET account_id = ? WHERE <transfer allowed>` | B+A | The unique index on `monitored_site_id` keeps one owner |
| `Accounts.latest_runs_by_site/1` | `DISTINCT ON` | Window function (`10_monitoring_dashboard.sql`, `workspace_latest_runs`) | Q | Read only |
| `Events.persist_subscription/3` | Transaction, two `FOR UPDATE`, count, HTTP verification inside the transaction | HTTP verification first. Then one batch: upsert `WHERE (SELECT count(*) ... status = 'active') < 64`, batch assertion | B+A | The count and the write are one statement |
| `Events.enqueue_alert/1`, `enqueue_matching` | Nested transaction, `FOR UPDATE`, insert `ON CONFLICT DO NOTHING` with RETURNING, Oban | Part of the evaluation batch: `INSERT INTO mcp_event_deliveries SELECT ... ON CONFLICT (subscription_id, alert_id) DO NOTHING`. Queue messages after the batch. | B, W | The unique index makes it idempotent |
| `Events.Delivery.deliver/1` | `FOR UPDATE` on three rows, HTTP send inside the transaction | Claim with a conditional UPDATE, send, finalize with a compare-and-set | C | No external call holds a lock |
| `Event.insert!/2` | Upsert `ON CONFLICT DO NOTHING` | Same SQL | C | One statement |
| `DashboardSnapshot.load_alerts/3`, `load_deliveries/1` | `IN` lists of up to 200 ids | One JSON parameter with `json_each` (`10_monitoring_dashboard.sql`) | Q | Read only. Stays under 100 bound parameters. |
| `RecommendedBaseline.eligible/2` | JSON fragment with a regular expression | `(overall_score IS NOT NULL OR stable_core_score IS NOT NULL)` | Q | Read only |
| `Jobs.AccessRetentionJob` | CTE, `DELETE ... USING`, `clock_timestamp()` | Cron trigger: `DELETE FROM monitoring_access_requests WHERE id IN (SELECT id FROM monitoring_access_requests WHERE expires_at < ? LIMIT 500)`, the same for pending setups | C | Each delete is one statement |

#### `lib/isagentready/monitoring/access.ex`

The access flows read a session, a site and a request, decide in application code, and write several rows. Each flow becomes one batch with a compare-and-set on every row that the decision read, then a batch assertion, then the writes.

| Function | PostgreSQL feature | Replacement | Kind | Why it is safe |
| --- | --- | --- | --- | --- |
| `request_setup/3`, `request_recovery/3`, `request_access/3`, `issue_request`, `issue_pending_request` | Advisory locks (`acquire_issuance_lock`, `acquire_site_issuance_lock`, `acquire_account_issuance_lock`), rate limit transaction | Rate limit Durable Object check first. Then one batch: `INSERT INTO monitoring_pending_setups SELECT ... WHERE NOT EXISTS (<open, unexpired setup for the website, digests and purpose>)`, `UPDATE monitoring_access_requests SET revoked_at = ? WHERE pending_setup_id = (<newest open setup>) AND <open>`, `INSERT INTO monitoring_access_requests SELECT ... FROM monitoring_pending_setups WHERE <newest open setup>`. The site and account paths use the same revoke-then-insert shape on their subject. | DO, B | The batch finds or creates the setup inside the transaction. A second request in the same moment reuses the first setup and revokes its request, so one setup and one open request remain, as with the lock (tested in `schema_rules.sh`). |
| `issue_subject_request`, `issue_account_reauthentication_request` | `update_all`, insert | Same batch | B | As above |
| `request_reauthentication/2`, `request_email_change/3`, `issue_sensitive_request` | Three `FOR UPDATE`, nested rate limit transaction, advisory lock | Rate limit Durable Object check. Batch: compare-and-set on the session (`revoked_at IS NULL AND idle_expires_at > now`), batch assertion, revoke, insert | DO, B+A | A revoked or expired session fails the assertion |
| `save_site_to_workspace/2` | Three `FOR UPDATE`, upsert, nested transaction | `MonitoringAccessFlows.saveSiteToWorkspace`. Batch: compare-and-set on the session (live, fresh, site subject, access e-mail and digest still current), compare-and-set on the current ownership of the site, account upsert, membership insert that fails when another account owns the site, revoke of the site sessions, the account session INSERT | B+A | One transaction with a check of the read |
| `with_locked_owned_site/3` (`update_owned_site`, `delete_owned_site`, `activate_owned_site`, `create_owned_policy`, `request_owned_recheck`) | Three `FOR UPDATE`, nested transactions | `MonitoringAccess.statements.authorizeOwnedSite` gives the compare-and-set on the session, its route (the site, or the owner membership of an account), its authority and the ownership. The caller passes it to the action: `changeSite(..., authorization)`, `createPolicy({ authorization })` or `deleteSite(siteId, authorization)` | B+A | The authorization check and the write are one transaction |
| `consume_request/2`, `consume_locked_request` | Many `FOR UPDATE`, nested transactions, upserts | `MonitoringAccessFlows.consume`. The application reads the request and its subject, checks the token and chooses the clause of `consume_destination/6`. One batch: `UPDATE monitoring_access_requests SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > ?`, batch assertion, compare-and-set on the subject row, batch assertion, the writes of the clause, the session INSERT | B+A | A token is consumed once: the second consumer fails the first assertion |
| `authorize_session/2`, `authorize_session_id/2`, `touch_session` | `FOR UPDATE`, conditional `update_all` | Read the session and its subject. `UPDATE monitoring_browser_sessions SET last_used_at = ?, idle_expires_at = ? WHERE id = ? AND revoked_at IS NULL AND idle_expires_at > ?` | C | The touch is one statement. A revoke between the read and the touch makes the touch change no row, and the request fails. |
| `revoke_session/1`, `revoke_request`, `activate_request` | `update_all` | Same SQL | C | One statement |
| `cancel_pending_setup/2` | Three `FOR UPDATE`, three updates | Batch: compare-and-set on the session, batch assertion, three UPDATEs | B+A | One transaction |
| `select_proof_method/3`, `select_site_proof_method/3` | Several `FOR UPDATE`, `proof_version + 1` | Batch: compare-and-set with `proof_version = ?`, batch assertion, update with `proof_version = proof_version + 1` | B+A | A second selection fails the assertion |
| `load_pending_verification/2`, `finalize_pending_verification/3` | Read-only transaction with `FOR UPDATE` on 5 tables, external proof check, second transaction with snapshot compare | `MonitoringAccessFlows.finalizePendingVerification`. Read the rows. Fetch the proof. One batch: compare-and-set on the session, on the pending setup snapshot, on the website snapshot and on the site authority snapshot (or an assertion that no site exists), the site INSERT or UPDATE, the access-managed channel merge in SQL, the session revokes, the setup consume, the events, the site session INSERT | B+A | This is the same optimistic snapshot check as today, without locks. The channel merge reads the channels inside the batch, so the channels need no snapshot |

#### `lib/isagentready/site_audits.ex`

| Function | PostgreSQL feature | Replacement | Kind | Why it is safe |
| --- | --- | --- | --- | --- |
| `create_checkout/1` | Insert, Stripe call, update, no transaction | No change: INSERT, Stripe call, conditional UPDATE | C | No change in the guarantee |
| `handle_webhook/2` | Transaction, `insert_all` `ON CONFLICT DO NOTHING` for the event id | Batch: `INSERT INTO site_audit_events ... ON CONFLICT DO NOTHING`, batch assertion `changes() = 1`, then the event writes | B+A | A repeated event fails the assertion and does nothing |
| `apply_event/1` (paid), `lock_payment/1` | `pg_advisory_xact_lock` on the payment intent, `FOR UPDATE` on the order | One batch: the event id INSERT and its assertion, then `UPDATE site_audit_orders SET status = CASE WHEN EXISTS (<refund marker>) THEN 'refunded' ELSE 'paid' END, paid_at = ?, payment_intent_id = ? WHERE checkout_id = ? AND status = 'pending'`, then `INSERT INTO site_audit_runs SELECT ... WHERE status = 'paid' AND changes() = 1`. The Worker reads the order and runs the payment match check (`payment_matches?/2`) before the batch. A mismatch returns `:payment_mismatch`, as the rollback does today. The amount and currency of an order never change, so the read cannot go stale. The Workflow starts after the batch. | B+A, W | Payment and refund events run as serial batches. A payment after a refund marks the order `refunded` with its payment intent and creates no run, as in Elixir (tested in `schema_rules.sh`). |
| `apply_event/1` (refunded) | Advisory lock, marker insert, `FOR UPDATE` | Batch: marker INSERT `ON CONFLICT DO NOTHING`, `UPDATE site_audit_orders SET status = 'refunded' WHERE payment_intent_id = ?` | B | As above |
| `apply_event/1` (expired) | `FOR UPDATE` | `UPDATE ... SET status = 'expired' WHERE checkout_id = ? AND status = 'pending'` | C | One statement |
| `request_recheck/2`, `retry_run/2`, `mutate_owned` | `FOR UPDATE`, insert, Oban | Batch: compare-and-set on the order (`owner_hash`, status), batch assertion, `INSERT INTO site_audit_runs ... ` (unique `(order_id, sequence)`), then the Workflow | B+A, W | The unique index stops a second recheck |
| `claim_execution/2` | Two `FOR UPDATE`, `attempts + 1` | `UPDATE site_audit_runs SET status = 'running', attempts = attempts + 1 WHERE id = ? AND generation = ? AND status IN (...) AND attempts = ? - 1 AND attempts < 3 AND EXISTS (SELECT 1 FROM site_audit_orders WHERE id = site_audit_runs.order_id AND status = 'paid') RETURNING *`. When no row changes, a read of the run and the order gives the reason (`:not_paid`, `:retry_limit`, a stale generation, a late attempt). | C | One statement checks the order status, the attempt number, the attempt limit and the generation |
| `update_progress/2` | Conditional `update_all` with RETURNING | Same SQL | C | One statement |
| `finish_run/3` | Two `FOR UPDATE`, run update, order update | The Workflow writes the report to R2. Batch: `UPDATE site_audit_runs SET status = ?, report_sha256 = ? WHERE id = ? AND status = 'running' AND generation = ? AND attempts = ?`, batch assertion, `UPDATE site_audit_orders SET recheck_deadline = ? WHERE id = ? AND recheck_deadline IS NULL AND ? = 1` | B+A | A stale generation or a late attempt fails the assertion |
| `Lifeline.rescue_jobs/0` | Oban engine calls | A cron job reads `SiteAudits.rescueRuns`: the runs that are not at their end, and the runs that failed in the last hour without a report. The query reads the full `site_audit_runs` table one time in each pass, because no index has the status. When the attempt of a running run without progress for 65 minutes stored a readable report with a scanned page, the job finishes the run with it. Without such a report, and when the attempts are spent or the order got a refund, the job calls `finishRun(runId, { status: "failed", error: "abandoned" }, { generation, attempt })`, the port of `fail_run(run_id, :abandoned, generation)`. When R2 does not answer, the job waits with that call until the first pass after 24 hours without a step. A run of a paid order with an attempt left gets a new Workflow when the audit queue holds no slot and no fresh entry for it. The same check applies to a queued run without a claim for 5 minutes. | W, C | Each call is one statement or one package batch. `completeFailedRun` completes a failed run whose report came late. `claimRun` and `finishRun` check the generation and the attempt, so a late call changes nothing |

#### `lib/isagentready/browser_tasks.ex` and `browser_tasks/*`

No port. The browser probe is dropped (owner decision of 2026-12-03).

#### `lib/isagentready/benchmarks.ex`

| Function | PostgreSQL feature | Replacement | Kind | Why it is safe |
| --- | --- | --- | --- | --- |
| `eligible_websites/1` | `DISTINCT ON`, unbounded | Window function or `EXISTS` subquery | Q | Read only |
| `create_cohort/1` | Transaction: cohort, N entries, `locked_at` | One batch: cohort INSERT, entries INSERT from one JSON parameter, `UPDATE benchmark_cohorts SET locked_at = ?`. The lock is the last statement, so the lock trigger allows the entries. | B | One transaction |
| `create_report/1`, `new_report_multi` | Multi: report, N observations, N + 1 Oban jobs | Batch: report INSERT, observations INSERT from one JSON parameter. Then one Queue message per observation. | B, W | A missing message is found again by a sweep over `pending` observations |
| `link_observation_scan/2`, `fail_observation/2` | Conditional `update_all` | Same SQL | C | One statement |
| `finalize_report/1` | `FOR UPDATE`, N updates, read of all scans with checkpoints | The analysis reads D1 rows and R2 documents (for `profile_results`). Batch: the N observation updates as one statement from a JSON parameter, `UPDATE benchmark_reports SET status = 'ready', aggregate_snapshot = ? WHERE id = ? AND status = 'collecting'`, batch assertion. Each observation update names the scan that the analysis read, and its state must follow from that scan. An assertion checks that every update applied and that no observation stays pending | B+A | A second finalize fails the assertion. A link that changed after the read fails the batch |
| `publish_report/2` | Update, the publication trigger | Batch: `INSERT INTO benchmark_checkpoint_rates SELECT ...`, `UPDATE benchmark_reports SET status = 'published', aggregate_snapshot = json_set(aggregate_snapshot, '$.published_at', ?) ... WHERE id = ? AND status = 'ready'`, batch assertion | B+A | The batch publishes the stored snapshot. The caller cannot replace it. The rate triggers and the report triggers keep the published data fixed |

#### `lib/isagentready/outcomes.ex`, `outcomes/*` and `lib/isagentready/discoverability.ex`

| Function | PostgreSQL feature | Replacement | Kind | Why it is safe |
| --- | --- | --- | --- | --- |
| `Outcomes.persist_import/3` | Transaction: batch row and N metric rows, unique error recovery | Batch: `INSERT INTO outcome_import_batches ...`, `INSERT INTO outcome_daily_metrics SELECT ... FROM json_each(?)`. More than one JSON parameter when the text passes the statement size limit (see limits). | B | The unique indexes on `(site, request_id)` and `(site, source_type, content_sha256)` make a repeat fail as a whole |
| `Outcomes.database_now/0`, `authorize_verified_site/2` | `SELECT CURRENT_TIMESTAMP` | `unixepoch('subsec')` in the statement | none | Database clock |
| `Timeline.select_batches/3` | `DISTINCT ON (source_type)` | Window function | Q | Read only |
| `Timeline.load_metrics/3`, `load_scan_checkpoints/1` | `IN` lists | One JSON parameter | Q | Read only |
| `RetentionJob.perform/1` | CTE, `DELETE ... USING`, `interval '730 days'` | Cron: `DELETE FROM outcome_import_batches WHERE id IN (SELECT id ... WHERE retention_expires_at < ? LIMIT 500)`. Snapshots without references: `DELETE ... WHERE id IN (SELECT s.id FROM crawler_source_snapshots s LEFT JOIN outcome_daily_metrics m ON ... WHERE m.id IS NULL AND ... LIMIT 100)` | C | One statement each |
| `RefreshCrawlerSourcesJob.perform/1` | Transaction with N inserts | One batch | B | One transaction |
| `Discoverability.persist/4`, `persist_new`, `recover_race` | Transaction: batch and up to 20 observations, unique error replay | One batch. Up to 20 rows fit in one JSON parameter. | B | The unique indexes make a race fail as a whole. The replay path stays. |

#### Other call sites

| Call site | PostgreSQL feature | Replacement | Kind |
| --- | --- | --- | --- |
| `Leads.find_or_create_lead/2` | Insert with unique error recovery | `INSERT ... ON CONFLICT (email_key) DO NOTHING`, then `SELECT` | B |
| `Leads.verify_lead/1`, `unsubscribe/1` | Read, then update | Conditional UPDATE | C |
| `Leads.enqueue_verification_email/1` | Oban unique for 300 s | Queue message with a dedupe key in KV or in the rate limit Durable Object | W |
| `HealthController.check_database/1` | `SELECT 1` | `SELECT 1` through the binding | Q |
| `Mix.Tasks.ScanWebsites` | `fragment("?->>'scan_id'")` on `oban_jobs` | Workflow status by id | W |

## D1 limits that affect the design

| Limit | Value | Affected call sites | Design answer |
| --- | --- | --- | --- |
| Bound parameters per statement | 100 (measured: 101 fail in local D1) | Checkpoint inserts (up to 77 rows of 9 columns), `DashboardSnapshot.load_alerts` and `load_deliveries` (up to 200 ids), `Timeline.load_scan_checkpoints` and `BrowserTasks.list_evidence_for_scans` (550 days of scans), `BrowserTasks.list_dispositions_for_scans` (one id per cohort entry), `Accounts.latest_runs_by_site` (one id per site), `Timeline.load_metrics`, `Benchmarks.create_cohort` and `create_report` (N rows), `Outcomes.persist_import` (N rows) | Every list and every multi-row insert passes one JSON text parameter and reads it with `json_each`. 300 rows in one parameter work through the binding (measured). |
| SQL statement length | 100 KB | The conversion load, which writes literal rows | Multi-row INSERT statements of at most 90 000 bytes (`rehearse_load.sh`). Application statements bind values, so their text stays short. |
| Row and value size | 2 MB | `scans.public_snapshot` (up to 525 KB in production, measured), the site audit report (up to 500 pages), `benchmark_reports.aggregate_snapshot`, `monitoring_runs.result` (up to 12 KB, measured) | The scan document and the site audit report move to R2. The other JSON values stay far below the limit. |
| One writer, serial statements | A long statement delays all writes | The checkpoint rate build (10 to 11 ms, measured), the stale cleanup aggregate, the backfill | Stored projections keep the request path short. Long work runs in Workflow steps of bounded size (pages of 100 rows). |
| Queries per Worker invocation | 1 000 on Workers Paid | The completion batch (3 statements), the backfill Workflow | Each Workflow step does one bounded page |
| No `RAISE` outside a trigger | | Every read-decide-write flow | `batch_assertions` |
| Database size | 10 GB | All tables | 118 MiB at production row counts (measured, synthetic). See the size estimate. |
| Query duration | 30 s, for each statement and for the whole batch | `Outcomes.persist_import` (one batch for all metrics of an import) | The Elixir parsers accept at most 90 days with 72 metric keys a day, so an import holds at most 6 480 metrics. `persistImport` refuses more than 50 000 metrics with `LimitExceeded` (`import_metrics`) before it writes a row. In one batch, local D1 wrote 30 000 metrics in 0.33 s, 100 000 in 1.1 s and 500 000 in 8.7 s (one run each). The slowest other measured statement takes 15 ms. |

## Indexes

SQLite has no index on a foreign key by default. A delete of a parent row scans the child table when no index starts with the child columns. The table below marks these indexes with "foreign key".

### Scanning

| Index | Query or rule that needs it |
| --- | --- |
| `websites_domain_index` (unique) | Every lookup by domain: scan page, history, compare, badge, `find_or_create_website` |
| `websites_url_index` (unique) | The unique URL rule of `Website.changeset` |
| `websites_category_index` | Rankings and stats with the industry filter |
| `websites_rank_nl_index` (partial) | Sitemap, the `rank_nl` filter |
| `websites_latest_ranked_scan_id_index` (unique, partial) | One website per ranked scan. Count of ranked websites (covering). |
| `websites_rankings_score_desc_index` (partial) | Default rankings order, grade range filter, rankings stats (covering) |
| `websites_rankings_newest_index` (partial) | Rankings with sort `newest` |
| The other `websites_rankings_*` indexes (partial) | The other sort orders, with and without an industry ([rankings-pages.md](rankings-pages.md)) |
| `ranked_category_scores_sort_index`, `ranked_category_scores_industry_sort_index` | Category sort, with and without an industry |
| `unranked_results_by_group` | The unranked lists |
| `leads_email_key_index` (unique) | `find_or_create_lead` |
| `scans_website_id_active_unique` (unique, partial) | One pending or running scan per website |
| `scans_website_id_inserted_at_index` | Latest scan by domain, active or recent scan, sitemap, compare, history; foreign key to `websites` |
| `scans_latest_ranked_sort_index` (dropped in `0022`) | Replaced by `scans_completed_by_website` in `0013` and dropped in `0022` |
| `scans_completed_by_website` (partial) | The newest completed scan of a website, in the ranking views |
| `scans_pending_headline_backfill` (partial) | The backfill of the ranking headlines |
| `scans_lead_id_index` (partial) | Foreign key to `leads` |
| `scans_active_index` (partial) | Stale scan cleanup, queue position |
| `page_targets_origin_path_index` (unique) | One target per origin and path, `findOrCreateTarget`, the targets of a domain and a path |
| `page_scans_target_active_unique` (unique, partial) | One pending or running page scan per target |
| `page_scans_target_inserted_at_index` | Active or recent page scan of a target; foreign key to `page_targets` |
| `page_scans_target_completed_index` (partial) | History of a target, newest completion first, without a sort |
| `page_scans_active_index` (partial) | Stale page scan cleanup |
| `scan_categories` primary key `(scan_id, category)` | Scan page, rankings rows, category sort, compare; foreign key to `scans` |
| `scan_checkpoints` primary key `(scan_id, category, checkpoint_id)` | Scan page, rankings rows, benchmark rate build; foreign key to `scan_categories` |
| `report_requests_scan_id_lead_id_index` (unique) | `request_report` idempotency |
| `report_requests_pending_lead_inserted_at_index` (partial) | `enqueue_pending_report_requests` |
| `report_requests_lead_id_index` | Foreign key to `leads` |
| `reports_scan_id_lead_id_index` (unique) | `get_report_for_scan_and_lead`, report idempotency; foreign key to `scans` |
| `reports_lead_id_index` | Foreign key to `leads` |

### Benchmarks

| Index | Query or rule that needs it |
| --- | --- |
| `benchmark_cohorts_version_index`, `benchmark_reports_version_index` (unique) | Lookup by version |
| `benchmark_cohort_entries_cohort_id_ordinal_index`, `..._cohort_id_website_id_index` (unique) | Cohort contract |
| `benchmark_cohort_entries_website_id_index` | Foreign key to `websites` |
| `benchmark_reports_cohort_id_index` | Foreign key to `benchmark_cohorts` (added in `0022`) |
| `benchmark_reports_collecting_index` (partial) | `dueRescans` and `dueFinalizations` sweeps (added in `0022`) |
| `benchmark_reports_published_index` (partial) | `latest_published_report` |
| `benchmark_observations_report_id_cohort_entry_id_index` (unique) | One observation per entry; the rate build |
| `benchmark_observations_cohort_entry_id_index`, `benchmark_observations_scan_id_index` (partial) | Foreign keys |
| `benchmark_observations_pending_unscanned_index` (partial) | `dueRescans` sweep of pending unscanned observations (added in `0022`) |
| `benchmark_checkpoint_rates` primary key | Checkpoint page |

### Monitoring, outcomes, discoverability, site audits

The unique indexes keep their PostgreSQL definitions and rules. Four indexes have a shorter name: `crawler_source_snapshots_activation_index`, `mcp_event_subscriptions_active_index`, `outcome_import_batches_content_index` and `monitoring_events_timeline_index` (which adds `inserted_at` for the dashboard order). New indexes:

| Index | Query or rule that needs it |
| --- | --- |
| `monitoring_runs_scan_id_index`, `monitoring_runs_policy_id_index`, `monitoring_runs_baseline_scan_id_index`, `monitoring_policies_baseline_scan_id_index` | Foreign keys with `ON DELETE RESTRICT` to `scans` and `monitoring_policies` |
| `monitoring_runs_awaiting_scan_index` (partial) | `awaitingRuns` cron sweep (added in `0022`) |
| `monitoring_alerts_run_id_index` | Foreign key to `monitoring_runs`. The partial unique index on `(run_id, kind)` cannot serve a foreign key, because it leaves out `ownership_lost`. |
| `monitoring_deliveries_channel_id_index` | Foreign key to `monitoring_channels` |
| `monitoring_deliveries_pending_index`, `mcp_event_deliveries_pending_index` (partial) | `unsentDeliveries` cron sweep (added in `0022`) |
| `crawler_source_snapshots_fetched_at_id_index` | `Outcomes.applyRetention` sweep (added in `0022`) |
| `site_audit_runs_rescue_index` (partial) | `SiteAudits.rescueRuns` cron sweep (added in `0022`) |
| `monitoring_events_timeline_index` | Dashboard events, order `occurred_at DESC, inserted_at DESC, id DESC` |
| `monitoring_pending_setups_expires_at_index`, `monitoring_access_requests_expires_at_index` | Retention deletes |
| `outcome_import_batches_timeline_index` | `Timeline.select_batches` (latest batch per source type) |
| `outcome_interventions_timeline_index` | `Timeline.load_interventions` |
| `outcome_interventions_related_scan_id_index`, `outcome_daily_metrics_crawler_source_snapshot_id_index` | Foreign keys |
| `site_audit_access_links_order_id` | Foreign key to `site_audit_orders` |
| `discoverability_observations_batch_site_index` | Composite foreign key to `discoverability_observation_batches` |

### PostgreSQL indexes that are not in D1

| Index | Reason |
| --- | --- |
| `scans_website_id_index` | Prefix of `scans_website_id_inserted_at_index` |
| `scans_status_index` | Only the active statuses are queried. `scans_active_index` covers them. |
| `scans_methodology_version_index` | No query filters on the methodology without the website |
| `scans_completed_overall_score_index` | No reader |
| `scans_completed_website_completed_at_index` | `Benchmarks.eligible_websites/1` is the only reader. It runs once per cohort over 15 000 rows. |
| `scans_canonical_ranking_backfill_index` | `scans_pending_headline_backfill` serves the backfill of the current methodology. |
| `scan_categories_scan_id_index`, `scan_checkpoints_scan_category_id_index` | Prefix of the primary key |
| `scan_checkpoints_checkpoint_id_index` | No D1 query filters on the checkpoint id alone. The catalog rates are a projection. |
| `reports_scan_id_index` | Prefix of `reports_scan_id_lead_id_index` |
| `oban_jobs_*`, `scan_rate_limits_*` | The tables do not move |

## Size estimate

Measured on the synthetic database at production row counts (`fill.sql`, SQLite `dbstat`):

| Object | Size |
| --- | --- |
| `scan_checkpoints` (825 177 rows) | 76.7 MiB |
| `scans` (15 374 rows) | 11.3 MiB |
| `browser_task_runs` (9 468 rows; migration 0016 drops the table) | 9.3 MiB |
| `scan_categories` (73 025 rows) | 4.7 MiB |
| All other tables and indexes | 16.4 MiB |
| **Total** | **118.4 MiB** |

Differences between the synthetic rows and production (measured on both sides): production has no `evidence_tier` and `score_role` in 35% of the checkpoint rows, and the synthetic rows always have them. Production browser evidence is about 1 000 bytes per run, the synthetic evidence about 700 bytes. Migration 0016 drops the browser runs, so D1 holds about 9 MiB less (inferred). Estimate for production after the conversion: 110 to 130 MiB in D1 (inferred). PostgreSQL holds 1.35 GB today.

Growth per completed scan: 57 checkpoint rows at about 97 bytes, the scan row and its index entries at about 1 KB, 5 category rows. About 7 KB per scan, 0.35 MB per day at 50 scans per day, about 130 MB per year (inferred). The D1 limit of 10 GB is far away.

R2, from the production sample of 60 documents (measured): 3 668 documents with a public snapshot at 388 KB (77 KB gzip) and 10 931 documents without at 61 KB (14 KB gzip). Total 2.1 GB raw, 0.43 GB with gzip. Each new scan has a snapshot: about 3.9 MB per day with gzip, 1.4 GB per year (inferred).

## Proof

Method:

- Engine: a `sqlite3` shell built from the SQLite 3.47.0 amalgamation, the version inside the local D1 runtime of wrangler 4.81.1 (source id 2024-10-21), and local D1 through `wrangler d1 execute --local`.
- Data: `fill.sql`. 5 336 websites (5 137 ranked), 15 374 scans, 73 025 category rows, 825 177 checkpoint rows, plus reports, monitoring rows and one published benchmark of 500 websites.
- `prove.sh sqlite` runs `EXPLAIN QUERY PLAN` and gives the mean of 200 executions in one shell process, minus the same process with `SELECT 1`. Three runs give the spread. `prove.sh d1` gives the median of 21 executions of `meta.duration`, which D1 reports in whole milliseconds.
- The test machine had a load average of 13 to 33 during the runs, so the times are upper bounds. Values under 0.1 ms are below the resolution of the method.
- The query plans in SQLite 3.47 and in local D1 are identical for every statement (measured).
- Since 2026-12-03, `prove.sh d1` runs local D1 through `tooling/d1/local.ts` on Miniflare 4.20260409.0, the D1 runtime of wrangler 4.81.1. The report of a run is equal to the report of the wrangler path, except for the durations (measured). The runner returns one result per statement, so the note `*` below no longer applies.

Results (one row per statement in `packages/db/queries`):

| File | Statement | Rows | SQLite 3.47, mean ms (run 1 / 2 / 3) | Local D1, median ms (min to max) | Access path |
| --- | --- | --- | --- | --- | --- |
| `01_rankings_page.sql` | `rankings_total` | 1 | <0.1 / <0.1 / <0.1 | 0 (0 to 1) | SEARCH w COVERING INDEX websites_latest_ranked_scan_id_index |
| `01_rankings_page.sql` | `rankings_page` | 25 | <0.1 / <0.1 / <0.1 | 0 (0 to 1) | SCAN w COVERING INDEX websites_rankings_score_desc_index; SEARCH s INDEX sqlite_autoindex_scans_1 |
| `02_rankings_filtered.sql` | `rankings_filtered_total` | 1 | 0.2 / 0.1 / 0.2 | 0 (0 to 1) | SEARCH w INDEX websites_rankings_score_desc_index |
| `02_rankings_filtered.sql` | `rankings_filtered_page` | 15 | 0.2 / 0.2 / 0.2 | 0 (0 to 1) | SEARCH w INDEX websites_rankings_score_desc_index; SEARCH s INDEX sqlite_autoindex_scans_1 |
| `02_rankings_filtered.sql` | `rankings_industry_page` | 25 | 1.0 / 0.7 / 0.9 | 1 (0 to 1) | SEARCH w INDEX websites_category_index; SEARCH s INDEX sqlite_autoindex_scans_1; USE TEMP B-TREE FOR ORDER BY |
| `03_rankings_stats.sql` | `rankings_stats` | 1 | 0.4 / 0.3 / 0.3 | 0 (0 to 1) | SCAN w COVERING INDEX websites_rankings_score_desc_index |
| `03_rankings_stats.sql` | `rankings_stats_industry` | 1 | 0.2 / 0.1 / 0.1 | 0 (0 to 1) | SEARCH w INDEX websites_category_index |
| `04_rankings_rows.sql` | `rankings_rows_categories` | 418 | 1.8 / 1.8 / 2.1 | 3 (2 to 4) * | SEARCH c PRIMARY KEY; USE TEMP B-TREE FOR LAST 3 TERMS OF ORDER BY; SEARCH cat PRIMARY KEY; SEARCH r AUTOMATIC PARTIAL COVERING INDEX (scan_id=? AND category=?) LEFT-JOIN; USE TEMP B-TREE FOR ORDER BY |
| `05_rankings_by_category.sql` | `rankings_by_category_page` | 25 | 3.1 / 2.9 / 3.6 | 4 (2 to 7) | SEARCH w INDEX websites_latest_ranked_scan_id_index; SEARCH s INDEX sqlite_autoindex_scans_1; SEARCH c PRIMARY KEY (scan_id=? AND category=?) LEFT-JOIN; USE TEMP B-TREE FOR ORDER BY |
| `06_scan_page.sql` | `latest_scan_by_domain` | 1 | <0.1 / <0.1 / <0.1 | 0 (0 to 0) | SEARCH w INDEX websites_domain_index; SEARCH s INDEX scans_website_id_inserted_at_index |
| `06_scan_page.sql` | `scan_categories` | 5 | <0.1 / <0.1 / <0.1 | 0 (0 to 1) | SEARCH scan_categories PRIMARY KEY |
| `06_scan_page.sql` | `scan_checkpoints` | 56 | <0.1 / <0.1 / <0.1 | 0 (0 to 1) | SEARCH scan_checkpoints PRIMARY KEY |
| `06_scan_page.sql` | `public_scan` | 1 | <0.1 / <0.1 / <0.1 | 0 (0 to 1) | SEARCH s INDEX sqlite_autoindex_scans_1; SEARCH w INDEX sqlite_autoindex_websites_1 |
| `07_scan_history.sql` | `scan_history` | 20 | 0.6 / 0.5 / 0.6 | 1 (0 to 1) | SEARCH w INDEX websites_domain_index; SEARCH s INDEX scans_website_id_inserted_at_index; USE TEMP B-TREE FOR ORDER BY |
| `08_compare.sql` | `compare_latest` | 10 | <0.1 / <0.1 / <0.1 | 0 (0 to 1) | SEARCH w INDEX websites_domain_index; SEARCH s INDEX sqlite_autoindex_scans_1; SEARCH s COVERING INDEX scans_website_id_inserted_at_index; SEARCH c PRIMARY KEY (scan_id=?) LEFT-JOIN |
| `09_checkpoint_catalog.sql` | `checkpoint_rates` | 1 | <0.1 / <0.1 / <0.1 | 0 (0 to 0) | SCAN benchmark_reports INDEX benchmark_reports_published_index; SCAN r; SEARCH x PRIMARY KEY |
| `09_checkpoint_catalog.sql` | `checkpoint_rates_build` | 71 | 11.0 / 9.6 / 10.7 | 10 (9 to 15) | SEARCH o INDEX benchmark_observations_report_id_cohort_entry_id_index; SEARCH c PRIMARY KEY; USE TEMP B-TREE FOR GROUP BY |
| `10_monitoring_dashboard.sql` | `dashboard_site` | 1 | <0.1 / <0.1 / <0.1 | 0 (0 to 1) | SEARCH m INDEX sqlite_autoindex_monitored_sites_1; SEARCH w INDEX sqlite_autoindex_websites_1; SEARCH ch INDEX monitoring_channels_monitored_site_id_request_id_index (monitored_site_id=?) LEFT-JOIN; USE TEMP B-TREE FOR ORDER BY |
| `10_monitoring_dashboard.sql` | `dashboard_policy` | 1 | <0.1 / <0.1 / <0.1 | 0 (0 to 0) | SEARCH p INDEX monitoring_policies_monitored_site_id_version_index; SEARCH m INDEX sqlite_autoindex_monitored_sites_1 |
| `10_monitoring_dashboard.sql` | `dashboard_runs` | 25 | <0.1 / <0.1 / <0.1 | 0 (0 to 1) | SEARCH monitoring_runs INDEX monitoring_runs_history_index |
| `10_monitoring_dashboard.sql` | `dashboard_events` | 4 | <0.1 / <0.1 / <0.1 | 0 (0 to 0) | SEARCH monitoring_events INDEX monitoring_events_timeline_index |
| `10_monitoring_dashboard.sql` | `dashboard_alerts` | 12 | 0.1 / <0.1 / 0.1 | 0 (0 to 1) | MERGE; SCAN a; USE TEMP B-TREE FOR ORDER BY; SCAN a; USE TEMP B-TREE FOR ORDER BY |
| `10_monitoring_dashboard.sql` | `dashboard_deliveries` | 12 | <0.1 / <0.1 / <0.1 | 0 (0 to 1) | SCAN ch; SEARCH d INDEX monitoring_deliveries_alert_id_channel_id_index; USE TEMP B-TREE FOR ORDER BY |
| `10_monitoring_dashboard.sql` | `workspace_latest_runs` | 4 | 0.7 / 0.5 / 0.7 | 1 (0 to 2) | SEARCH r INDEX monitoring_runs_history_index |
| `11_sitemap_badge.sql` | `sitemap_domains` | 1108 | 0.9 / 0.9 / 1.0 | 1 (1 to 2) | SEARCH w INDEX websites_rank_nl_index; SEARCH s INDEX sqlite_autoindex_scans_1; SEARCH x COVERING INDEX scans_website_id_inserted_at_index |
| `11_sitemap_badge.sql` | `ranked_badge` | 1 | <0.1 / <0.1 / <0.1 | 0 (0 to 0) | SEARCH w INDEX websites_domain_index; SEARCH s INDEX sqlite_autoindex_scans_1 |

`*` Wrangler returns one result for a repeated statement of this form, so the script ran 7 separate invocations.

Notes on the plans:

- No statement scans `scans` or `scan_checkpoints`. The two largest tables are read only through their keys.
- `rankings_by_category_page` sorts all ranked websites (temp B-tree). This is the slowest request query: 2.9 to 3.6 ms in SQLite, a median of 4 ms in local D1. See the projection note above.
- `checkpoint_rates_build` reads 500 scans of checkpoint rows. It runs once per benchmark publication, not per request.
- `dashboard_alerts` scans the table at 12 rows. With 20 000 alerts the planner uses both indexes (measured on a copy).

Other proof:

| Check | Result |
| --- | --- |
| `tests/schema_rules.sh` on SQLite 3.47 and on local D1 | All cases pass on both engines: projection after insert, update, move and delete; unique active scan; completion batch; immutability of documents, checkpoints, events, policies and benchmarks; cascade through the event trigger; batch assertions; the NULLS NOT DISTINCT replacement; the budget upsert, also for the first request of a day; a scheduled run that reuses an active user scan; two setup requests that share one pending setup; a payment event after a refund; the page scan tables (one target per origin and path, one active page scan per target, the completion batch, the immutable page document, the score and origin checks, no change of `scans` and `websites`) |
| `packages/db/test/schema-rules.test.ts` (`pnpm test`) | Applies all migrations in `node:sqlite`, verifies that every live `RAISE(ABORT, '...')` trigger in `sqlite_master` has a failing-operation test, and runs the ranking projection, batch assertion, cascade, unique active scan, NULLS NOT DISTINCT and page scan constraint checks |
| `packages/db/test/migrations.test.ts` (`pnpm test`) | Verifies migration sequence numbers without gaps, file order, pinned SHA-256 content digests for every applied migration (`0001` through `0021`) and key upgrade migrations |
| `test/stack/d1-batch.test.ts` (real `env.DB.batch()` in a local Worker, `pnpm test:stack`) | `changes()` reads the previous statement; a trigger abort and a failed assertion roll back the batch; 300 rows in one JSON parameter; 100 bound parameters pass and 101 fail; a blob parameter keeps its bytes; one batch writes an outcome import of 50 000 metrics |
| `conversion/rehearse_load.sh` | 107 MiB of SQL in 1 266 statements. Load into local D1: 41.7 s, 46.7 s and 58.5 s in three runs. Triggers: under 1 s. All checks of `verify.sql` return 0 problems. |
| `verify.sql` with one changed projection value | `ranking_projection` returns 1 (the check finds the change) |

## Deliberate differences from Elixir

Decided by the owner on 2026-12-02.

- **Access follows the access e-mail.** When a site gets a new access e-mail, every account other than the account of the new address loses its access to that site, in the same batch as the change:
  - its membership of the site is deleted;
  - every open access request for the site that went to another address is revoked (requests of the site and reauthentication requests with the site selected);
  - its account sessions lose the site with the membership. They keep their other sites, and the account stays.
  - The site sessions of the site are revoked, as before.
  - This holds for a recovery (`finalizePendingVerification` with an existing site; Elixir `activate_site/6` keeps the old membership) and for a change of the access e-mail (`consume` with `change_email`; Elixir moves the membership too). A membership of the account of the new address stays. An existing account of the new address gets the membership through the usual flows (`saveSiteToWorkspace`, `consume` with an account).
- **A lost ownership does not change who has access.** `markOwnershipLost` keeps the membership and the sessions, because the owner needs them to prove the ownership again. Actions that need a current ownership (`authorizeOwnedSite` with `manage` or `fresh_manage`) fail until the proof passes.
- **E-mail identity.** Elixir trims and downcases an address (`String.trim/1`, `String.downcase/1`) and stores only that form. The port keeps two values per address and never copies that rule:
  - The **entered form**: the address as the person entered it, without surrounding white space. Delivery and display use it.
  - The **canonical key** (`lib/email-address`). Every lookup, uniqueness rule, comparison, join and digest uses it. The rules:
    - The whole address is Unicode NFC first.
    - The domain is the host of a WHATWG URL: UTS 46 mapping, lower case, the ASCII (punycode) form, without one trailing dot. `Bücher.example` and `xn--bcher-kva.example` are one domain. The URL API exists in Workers, Node and browsers; one test runs the same inputs in all three (Node, workerd, Chromium) and gets equal keys.
    - The local part is lower case per code point, independent of locale, then NFC again. Dots and `+tags` stay, and no rule of one mail provider applies: they can be other mailboxes.
    - Simple lower case, not full Unicode case folding: folding changes the length (`ß` to `ss`) and merges addresses that mail systems keep apart (`straße` and `strasse`). Lower case per code point also has no context rule, so `Σ` becomes `σ` everywhere. A typed final `ς` stays `ς`: `ΟΔΟΣ` and `οδος` are two keys, which is the safe direction (no merge).
  - **Validation** at the boundary, as a typed error (`InvalidEmailAddress`): exactly one `@`; no white space or control or format character anywhere; a dot-atom local part (no leading, trailing or double dot; no quoted local part, comment or list characters `"(),:;<>[]\`); at most 64 octets in the local part and 254 in the key; a domain of at least two labels of 1 to 63 letters, digits or hyphens (after the ASCII conversion), no IP literal or IPv4 address. The full RFC 5322 grammar (quoted local parts, comments) is refused on purpose.
  - Production (copy of 2026-12-02, counts only): 141 lead addresses, 4 access e-mails and 4 e-mail channels. None fails validation, none has a key other than its stored value, and no two collide under the key. The other address tables have no rows. An address that fails validation at the conversion stops the export (the owner then decides); none does today.
  - **Digests.** In Elixir, `monitored_sites.access_email_digest` and the `email_digest` of `monitoring_accounts`, `monitoring_pending_setups`, `monitoring_access_requests` and `monitoring_browser_sessions` hold HMAC-SHA256 over the Elixir form of an address. The key is the first entry of `MONITORING_ACCESS_HMAC_KEYS`, which production does not set, so `SECRET_KEY_BASE`, the cookie secret of Phoenix. The new stack does not use that secret (coordinator ruling, 2026-12-02; the owner can reverse it):
    - The Worker reads its own secret `ACCESS_DIGEST_KEYS` through `Config` as a redacted value (`apps/api/src/config/AccessDigestKeys.ts`): `id:base64url` entries of at least 32 bytes, comma separated. The first key signs; every key verifies. The data layer gets the key ring from its caller (`AccessDigests.ts`) and never reads the environment.
    - Each digest stores the identifier of its key (`*_digest_key_id`, migration `0006_access_digest_keys.sql`), so a rotation needs no rewrite of the rows: put the new key first and keep the old one until no stored digest uses it. A comparison matches the key identifier and the digest together; a digest with an unknown or missing key identifier matches nothing (fail closed). Triggers refuse a new digest without a key identifier.
    - The input of a digest is the canonical e-mail key.
    - The conversion computes the digest of each site and each account again from the canonical key with the new key. It does not convert the rows whose digest belongs to a live credential: browser sessions, access requests and pending setups. People sign in again after the cutover.
    - Token digests (`token_digest`) are not address digests. They belong to the rows that the conversion drops, and new rows use the signing key.
  - **Delivery for an existing identity.** Two entered forms can share a key but be two mailboxes, because a mail server may treat case or a mapped character differently. So a mail for an existing identity never goes to a new variant:
    - A request for a site, an account or a pending setup takes its delivery address from the stored row of that key (the access e-mail, or for a site without one the target of a verified e-mail channel; the account e-mail; the setup e-mail). An address with another key fails the batch. Only `change_email` uses the new entered form.
    - An account keeps its first entered form; an upsert by a variant does not replace it.
    - The caller sends each mail to the `email` of the returned request row.
  - The migration `0005_email_keys.sql` adds `email_key` (leads, accounts, pending setups, access requests), `access_email_key` (sites) and `target_key` (channels; a webhook target is its own key). The unique indexes on `leads.email`, `monitoring_accounts.email` and `(monitored_site_id, kind, target)` of the channels move to the key columns. Triggers refuse a row without a key, because SQL cannot compute it.

## Known behaviour copied from Elixir

The port keeps these behaviours of the Elixir code. The owner decides whether they stay.

- A failed ownership check on a site that is already `ownership_lost` writes the failure count without an event or an alert (`record_exact_proof_failure/3`). The caller uses `changeSite` for it, because `markOwnershipLost` refuses that site.
- The HMAC digests of an address (`email_digest`, the session and request digests) and the ownership challenge come from secrets that the database does not have. The caller computes them from the address that the batch binds to the stored row. The batch can compare a digest with a stored digest, but it cannot compute one.

## Open questions

1. **E-mail delivery on a Workflow retry.** Decided: `0004_report_email_sent_at.sql` adds `report_requests.email_sent_at`. The step claims the send with a conditional UPDATE before it sends (`Scanning.claimReportEmail`). A retry can claim its own send again, with the same idempotency key at the mail provider. The access e-mail can claim again after its resend interval. Monitoring e-mails use the delivery claim (`Monitoring.claimDelivery`).
2. **Remote D1 import speed.** Closed: the production data is on D1. The load times in this document are from local D1.
3. **D1 engine version.** The proof uses the SQLite version of the local runtime (3.47.0). The remote engine version cannot be read (`sqlite_version()` is not allowed). The schema uses only features that 3.47 has.
4. **R2 immutability.** Decided: no bucket lock rule. The trigger on `document_sha256` protects the link. `ScanDocumentStore.put` never replaces an existing object, so a retried step cannot change a document that D1 refers to.
5. **Category sort at scale.** Decided: `0011_rankings_read_model.sql` stores the category percentages in `ranked_category_scores` with a sort index.
6. **`todos` table.** Decided: the conversion left it out.

## Data layer (`packages/db`)

The package turns this model into typed services on `effect/sql`. Each module is an Effect service with its layer:

| Module | Port of |
| --- | --- |
| `Scanning.ts` | Websites, scans, completion, stale cleanup, reports in `Scanning` |
| `PageScanning.ts` | New: page targets and page scans (`0018_page_scans.sql`). No Elixir source. |
| `Rankings.ts`, `RankingsPageSql.ts` | The ranking functions of `Scanning` |
| `Leads.ts` | `Leads` |
| `Benchmarks.ts` | `Benchmarks` and the checkpoint rate projection |
| `Outcomes.ts` | `Outcomes`, `Outcomes.Timeline` and the outcome jobs |
| `Discoverability.ts` | `Discoverability` |
| `SiteAudits.ts` | `SiteAudits` |
| `Monitoring.ts` | Sites, schedule, policies, runs, alerts, channels and deliveries of `Monitoring` |
| `MonitoringAccess.ts`, `MonitoringAccessFlows.ts` | `Monitoring.Access` and `Monitoring.Accounts` |
| `McpEvents.ts` | `Monitoring.Events` |
| `ScanDocumentStore.ts` | The R2 scan documents |

Helper modules without a service: `Addresses.ts` (e-mail keys), `AccessDigests.ts` (digest key ring), `ChannelEmails.ts`, `EmailChanges.ts`, `SiteActor.ts`, `Rows.ts` and `Errors.ts`. `Sql.ts` defines the service `SqlBatch` and the checks of the D1 limits.

Rules that the code enforces:

- Each e-mail address has two columns: the entered form for delivery and display, and its canonical key for identity (see "E-mail identity" under "Deliberate differences from Elixir"). Every function that takes an address parses it at its boundary (`Addresses.ts`) and fails with `InvalidEmailAddress`. Every lookup, unique index, comparison and join uses the key column. The package never uses SQL `lower()` or `trim()` on an address.

- `Sql.ts` compiles each statement before it runs. It fails with `LimitExceeded` above 100 000 bytes of SQL text, above 100 bound parameters, or above 2 000 000 bytes in one value. The test database sets the same SQLite limits for parameters and values.
- A list or a multi-row write uses one JSON parameter with `json_each`. `jsonChunks` splits rows into chunks under 1 000 000 bytes when they can pass the value limit.
- A flow that reads, decides and writes runs one batch that starts with a compare-and-set and a batch assertion. A failed assertion is `BatchConflict`: read again and decide again.
- The package takes the D1 client (`D1Client` from `@effect/sql-d1`, through `SqlBatch.d1`) and the R2 bucket (`DocumentBucket`) as services. It imports no Alchemy and no Workers runtime API.

Tests run on SQLite with the D1 limits (`packages/db/test`). The stack lane runs the batch rules and the SQL features of the data layer on local D1 (`test/stack/d1-batch.test.ts`).
