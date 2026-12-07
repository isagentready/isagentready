-- D1 schema, version 1: tables and indexes. The triggers are in 0002_triggers.sql.
--
-- Source: the PostgreSQL schema at migration 20261022120000.
-- Design document: docs/architecture/d1-data-model.md.
--
-- Type rules:
--   UUID          TEXT, 36 characters, lower case.
--   Timestamp     INTEGER, milliseconds since 1970-01-01 UTC. Columns end in `_at` or `_for`.
--   Date          TEXT, `YYYY-MM-DD`. The CHECK `x = date(x)` rejects other text.
--   Enum          TEXT with a CHECK list.
--   JSON          TEXT with a `json_valid` CHECK. Queries use the SQLite JSON functions.
--   Boolean       INTEGER 0 or 1.
--   Digest, key   BLOB with a length CHECK.
--
-- All tables are STRICT. Narrow tables with a composite key are WITHOUT ROWID.
-- D1 enforces foreign keys. The Oban tables, `scan_rate_limits`,
-- `schema_migrations` and `todos` do not move.

-- ---------------------------------------------------------------------------
-- Scanning
-- ---------------------------------------------------------------------------

CREATE TABLE websites (
  id TEXT PRIMARY KEY NOT NULL,
  url TEXT NOT NULL,
  domain TEXT NOT NULL,
  title TEXT,
  description TEXT,
  og_image TEXT,
  language TEXT,
  rank_nl INTEGER,
  category TEXT,
  last_scanned_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- Ranking projection. The triggers on `scans` write these four columns.
  -- Application code never writes them.
  latest_ranked_scan_id TEXT,
  latest_ranked_overall_score INTEGER,
  latest_ranked_completed_at INTEGER,
  latest_ranked_inserted_at INTEGER,
  CONSTRAINT websites_latest_ranked_snapshot_check CHECK (
    (latest_ranked_scan_id IS NULL AND latest_ranked_overall_score IS NULL
      AND latest_ranked_completed_at IS NULL AND latest_ranked_inserted_at IS NULL)
    OR (latest_ranked_scan_id IS NOT NULL AND latest_ranked_overall_score IS NOT NULL
      AND latest_ranked_inserted_at IS NOT NULL)
  )
) STRICT;

CREATE UNIQUE INDEX websites_domain_index ON websites (domain);
CREATE UNIQUE INDEX websites_url_index ON websites (url);
CREATE INDEX websites_category_index ON websites (category);
CREATE INDEX websites_rank_nl_index ON websites (rank_nl) WHERE rank_nl IS NOT NULL;
CREATE UNIQUE INDEX websites_latest_ranked_scan_id_index
  ON websites (latest_ranked_scan_id) WHERE latest_ranked_scan_id IS NOT NULL;
CREATE INDEX websites_rankings_score_desc_index
  ON websites (latest_ranked_overall_score DESC, latest_ranked_completed_at DESC,
    latest_ranked_scan_id DESC, domain)
  WHERE latest_ranked_scan_id IS NOT NULL;
CREATE INDEX websites_rankings_newest_index
  ON websites (latest_ranked_completed_at DESC, latest_ranked_scan_id DESC, domain)
  WHERE latest_ranked_scan_id IS NOT NULL;

CREATE TABLE leads (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL,
  company_name TEXT,
  source TEXT NOT NULL DEFAULT 'isagentready',
  email_verified_at INTEGER,
  unsubscribed_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX leads_email_index ON leads (email);

CREATE TABLE scans (
  id TEXT PRIMARY KEY NOT NULL,
  website_id TEXT NOT NULL REFERENCES websites (id) ON DELETE CASCADE,
  lead_id TEXT REFERENCES leads (id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed', 'canceled')),
  methodology_version TEXT,
  overall_score INTEGER CHECK (overall_score IS NULL OR overall_score BETWEEN 0 AND 100),
  letter_grade TEXT CHECK (letter_grade IS NULL OR letter_grade IN ('F', 'D', 'C', 'B', 'A', 'A+')),
  -- The integer `score_components.stable_core.score` of the scan document, or NULL.
  -- The monitoring baseline query filters on it.
  stable_core_score INTEGER,
  scan_duration_ms INTEGER,
  error_message TEXT,
  started_at INTEGER,
  completed_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ranking_overall_score INTEGER
    CHECK (ranking_overall_score IS NULL OR ranking_overall_score BETWEEN 0 AND 100),
  ranking_letter_grade TEXT,
  ranking_projection_version INTEGER,
  ranking_profile_results TEXT CHECK (ranking_profile_results IS NULL OR json_valid(ranking_profile_results)),
  ranking_v1_profile_results TEXT
    CHECK (ranking_v1_profile_results IS NULL OR json_valid(ranking_v1_profile_results)),
  -- SHA-256 of the R2 object `scans/<id>.json`. It is set once, when the scan completes.
  document_sha256 BLOB CHECK (document_sha256 IS NULL OR length(document_sha256) = 32),
  CONSTRAINT scans_ranking_projection_materialized
    CHECK (ranking_overall_score IS NULL OR ranking_projection_version IS NOT NULL),
  CONSTRAINT scans_completed_document CHECK (status <> 'completed' OR document_sha256 IS NOT NULL)
) STRICT;

CREATE UNIQUE INDEX scans_website_id_active_unique
  ON scans (website_id) WHERE status IN ('pending', 'running');
CREATE INDEX scans_website_id_inserted_at_index ON scans (website_id, inserted_at DESC, id DESC);
CREATE INDEX scans_latest_ranked_sort_index
  ON scans (website_id, completed_at DESC, inserted_at DESC, id DESC)
  WHERE status = 'completed' AND ranking_overall_score IS NOT NULL;
CREATE INDEX scans_lead_id_index ON scans (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX scans_updated_at_index ON scans (updated_at DESC, id DESC);
CREATE INDEX scans_active_index ON scans (status, updated_at) WHERE status IN ('pending', 'running');

-- One row per category of a completed scan.
CREATE TABLE scan_categories (
  scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN
    ('discovery', 'structured_data', 'semantics', 'agent_protocols', 'security')),
  score INTEGER NOT NULL DEFAULT 0,
  max_score INTEGER NOT NULL,
  weight INTEGER NOT NULL,
  PRIMARY KEY (scan_id, category)
) STRICT, WITHOUT ROWID;

-- One narrow row per checkpoint of a completed scan. The texts, bindings,
-- references and `observed` stay in the scan document in R2.
-- The key starts with (scan_id, category), so it also serves the foreign key to
-- scan_categories and the grouping per category. A checkpoint id belongs to one
-- category, so the key is also unique per (scan_id, checkpoint_id).
CREATE TABLE scan_checkpoints (
  scan_id TEXT NOT NULL,
  checkpoint_id TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pass', 'partial', 'fail', 'skip')),
  score INTEGER NOT NULL DEFAULT 0,
  max_score INTEGER NOT NULL,
  reason_code TEXT,
  evidence_tier TEXT CHECK (evidence_tier IS NULL OR evidence_tier IN
    ('standard', 'supported', 'emerging', 'experimental')),
  score_role TEXT CHECK (score_role IS NULL OR score_role IN ('core', 'bonus', 'informational')),
  PRIMARY KEY (scan_id, category, checkpoint_id),
  FOREIGN KEY (scan_id, category) REFERENCES scan_categories (scan_id, category) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

CREATE TABLE report_requests (
  id TEXT PRIMARY KEY NOT NULL,
  scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  locale TEXT NOT NULL DEFAULT 'en',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX report_requests_scan_id_lead_id_index ON report_requests (scan_id, lead_id);
CREATE INDEX report_requests_pending_lead_inserted_at_index
  ON report_requests (lead_id, inserted_at) WHERE status = 'pending';
CREATE INDEX report_requests_lead_id_index ON report_requests (lead_id);

CREATE TABLE reports (
  id TEXT PRIMARY KEY NOT NULL,
  scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
  -- R2 key of the PDF file.
  file_path TEXT NOT NULL,
  file_size_bytes INTEGER,
  download_count INTEGER NOT NULL DEFAULT 0,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX reports_scan_id_lead_id_index ON reports (scan_id, lead_id);
CREATE INDEX reports_lead_id_index ON reports (lead_id);

-- ---------------------------------------------------------------------------
-- Browser probe (experimental, not scored)
-- ---------------------------------------------------------------------------

CREATE TABLE browser_task_runs (
  id TEXT PRIMARY KEY NOT NULL,
  scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE CASCADE,
  task_key TEXT NOT NULL CHECK (task_key IN
    ('explain_site', 'same_origin_navigation', 'search_or_form_preparation', 'webmcp_form_preparation')),
  objective TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed', 'skipped')),
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('success', 'partial', 'failure', 'not_applicable')),
  protocol_path TEXT CHECK (protocol_path IS NULL OR protocol_path IN
    ('dom', 'accessibility', 'visual', 'webmcp_declarative', 'webmcp_imperative_discovery')),
  evidence TEXT CHECK (evidence IS NULL OR json_valid(evidence)),
  failure_code TEXT,
  probe_version TEXT NOT NULL CHECK (probe_version = '2026-08-13'),
  started_at INTEGER,
  completed_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX browser_task_runs_scan_id_task_key_index ON browser_task_runs (scan_id, task_key);
CREATE INDEX browser_task_runs_status_inserted_at_index ON browser_task_runs (status, inserted_at);

CREATE TABLE browser_task_dispositions (
  id TEXT PRIMARY KEY NOT NULL,
  scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'ineligible', 'disabled', 'failure')),
  reason_code TEXT,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX browser_task_dispositions_scan_id_index ON browser_task_dispositions (scan_id);
CREATE INDEX browser_task_dispositions_status_updated_at_index
  ON browser_task_dispositions (status, updated_at);

CREATE TABLE browser_probe_daily_usage (
  date TEXT PRIMARY KEY NOT NULL CHECK (date = date(date)),
  used_units INTEGER NOT NULL DEFAULT 0 CHECK (used_units >= 0),
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- ---------------------------------------------------------------------------
-- Benchmarks
-- ---------------------------------------------------------------------------

CREATE TABLE benchmark_cohorts (
  id TEXT PRIMARY KEY NOT NULL,
  version TEXT NOT NULL,
  schema_version TEXT NOT NULL CHECK (schema_version = '1'),
  selection_cutoff INTEGER NOT NULL,
  cohort_seed TEXT NOT NULL,
  selection_algorithm_version TEXT NOT NULL,
  definition TEXT NOT NULL,
  frame_counts TEXT NOT NULL,
  limitations TEXT NOT NULL,
  total_entries INTEGER NOT NULL CHECK (total_entries >= 0),
  locked_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT benchmark_cohorts_json_check CHECK (
    json_valid(definition) AND json_type(definition) = 'object'
    AND json_valid(frame_counts) AND json_type(frame_counts) = 'object'
    AND json_valid(limitations) AND json_type(limitations) = 'array'
  )
) STRICT;

CREATE UNIQUE INDEX benchmark_cohorts_version_index ON benchmark_cohorts (version);

CREATE TABLE benchmark_cohort_entries (
  id TEXT PRIMARY KEY NOT NULL,
  cohort_id TEXT NOT NULL REFERENCES benchmark_cohorts (id) ON DELETE RESTRICT,
  website_id TEXT NOT NULL REFERENCES websites (id) ON DELETE RESTRICT,
  frozen_domain TEXT NOT NULL,
  frozen_industry TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  selection_hash TEXT NOT NULL,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX benchmark_cohort_entries_cohort_id_ordinal_index
  ON benchmark_cohort_entries (cohort_id, ordinal);
CREATE UNIQUE INDEX benchmark_cohort_entries_cohort_id_website_id_index
  ON benchmark_cohort_entries (cohort_id, website_id);
CREATE INDEX benchmark_cohort_entries_website_id_index ON benchmark_cohort_entries (website_id);

CREATE TABLE benchmark_reports (
  id TEXT PRIMARY KEY NOT NULL,
  cohort_id TEXT NOT NULL REFERENCES benchmark_cohorts (id) ON DELETE RESTRICT,
  version TEXT NOT NULL,
  methodology_version TEXT NOT NULL,
  profile TEXT NOT NULL,
  analysis_version TEXT NOT NULL,
  intended_rescan_at INTEGER NOT NULL,
  actual_window_start INTEGER,
  actual_window_end INTEGER,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'collecting', 'ready', 'published')),
  aggregate_snapshot TEXT CHECK (aggregate_snapshot IS NULL OR json_valid(aggregate_snapshot)),
  published_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT benchmark_reports_publication_check CHECK (
    (status = 'published' AND aggregate_snapshot IS NOT NULL AND published_at IS NOT NULL)
    OR (status <> 'published' AND published_at IS NULL)
  )
) STRICT;

CREATE UNIQUE INDEX benchmark_reports_version_index ON benchmark_reports (version);
CREATE INDEX benchmark_reports_published_index
  ON benchmark_reports (published_at DESC, id DESC) WHERE status = 'published';

CREATE TABLE benchmark_observations (
  id TEXT PRIMARY KEY NOT NULL,
  report_id TEXT NOT NULL REFERENCES benchmark_reports (id) ON DELETE RESTRICT,
  cohort_entry_id TEXT NOT NULL REFERENCES benchmark_cohort_entries (id) ON DELETE RESTRICT,
  scan_id TEXT REFERENCES scans (id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'failed', 'unavailable', 'methodology_mismatch')),
  reason_code TEXT,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT benchmark_observations_terminal_check CHECK (
    (status = 'completed' AND scan_id IS NOT NULL AND reason_code IS NULL)
    OR (status = 'failed' AND scan_id IS NOT NULL AND reason_code IN ('scan_failed', 'scan_canceled'))
    OR (status = 'failed' AND scan_id IS NULL AND reason_code = 'scan_initiation_failed')
    OR (status = 'unavailable' AND scan_id IS NULL AND reason_code = 'frozen_target_mismatch')
    OR (status = 'methodology_mismatch' AND scan_id IS NOT NULL AND reason_code = 'methodology_mismatch')
    OR (status = 'pending' AND reason_code IS NULL)
  )
) STRICT;

CREATE UNIQUE INDEX benchmark_observations_report_id_cohort_entry_id_index
  ON benchmark_observations (report_id, cohort_entry_id);
CREATE INDEX benchmark_observations_cohort_entry_id_index ON benchmark_observations (cohort_entry_id);
CREATE INDEX benchmark_observations_scan_id_index ON benchmark_observations (scan_id) WHERE scan_id IS NOT NULL;

-- Stored projection of `aggregate_snapshot.stable_checkpoints`.
-- The publish batch writes the rows while the report is `ready`, then sets the
-- report to `published`. The checkpoint pages read one row each.
CREATE TABLE benchmark_checkpoint_rates (
  report_id TEXT NOT NULL REFERENCES benchmark_reports (id) ON DELETE RESTRICT,
  checkpoint_id TEXT NOT NULL,
  denominator INTEGER NOT NULL CHECK (denominator >= 0),
  pass_count INTEGER NOT NULL CHECK (pass_count >= 0),
  partial_count INTEGER NOT NULL CHECK (partial_count >= 0),
  fail_count INTEGER NOT NULL CHECK (fail_count >= 0),
  skip_count INTEGER NOT NULL CHECK (skip_count >= 0),
  PRIMARY KEY (report_id, checkpoint_id),
  CONSTRAINT benchmark_checkpoint_rates_sum_check
    CHECK (pass_count + partial_count + fail_count + skip_count = denominator)
) STRICT, WITHOUT ROWID;

-- ---------------------------------------------------------------------------
-- Monitoring
-- ---------------------------------------------------------------------------

CREATE TABLE monitored_sites (
  id TEXT PRIMARY KEY NOT NULL,
  website_id TEXT NOT NULL REFERENCES websites (id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'paused', 'ownership_lost')),
  management_token_digest BLOB NOT NULL,
  ownership_token_version INTEGER NOT NULL DEFAULT 1,
  ownership_method TEXT CHECK (ownership_method IS NULL OR ownership_method IN ('file', 'dns')),
  ownership_challenge TEXT,
  challenge_expires_at INTEGER,
  ownership_verified_at INTEGER,
  ownership_checked_at INTEGER,
  ownership_expires_at INTEGER,
  ownership_failure_count INTEGER NOT NULL DEFAULT 0,
  schedule TEXT CHECK (schedule IS NULL OR schedule IN ('daily', 'weekly')),
  next_run_at INTEGER,
  deferred_scheduled_for INTEGER,
  current_policy_version INTEGER NOT NULL DEFAULT 0,
  locale TEXT NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'nl')),
  access_email TEXT,
  access_email_digest BLOB CHECK (access_email_digest IS NULL OR length(access_email_digest) = 32),
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT monitored_sites_access_email_pair_check
    CHECK ((access_email IS NULL) = (access_email_digest IS NULL)),
  CONSTRAINT monitored_sites_counters_check CHECK (
    ownership_token_version > 0 AND ownership_failure_count >= 0 AND current_policy_version >= 0
  ),
  CONSTRAINT monitored_sites_ownership_challenge_pair_check
    CHECK ((ownership_method IS NULL) = (ownership_challenge IS NULL)),
  CONSTRAINT monitored_sites_ownership_challenge_value_check CHECK (
    ownership_challenge IS NULL
    OR (length(CAST(ownership_challenge AS BLOB)) BETWEEN 1 AND 255 AND trim(ownership_challenge) <> '')
  ),
  CONSTRAINT monitored_sites_pending_challenge_check
    CHECK (status <> 'pending' OR challenge_expires_at IS NOT NULL)
) STRICT;

CREATE UNIQUE INDEX monitored_sites_management_token_digest_index ON monitored_sites (management_token_digest);
CREATE UNIQUE INDEX monitored_sites_website_id_index ON monitored_sites (website_id);
CREATE INDEX monitored_sites_next_run_at_id_index
  ON monitored_sites (next_run_at, id) WHERE status = 'verified' AND schedule IS NOT NULL;

CREATE TABLE monitoring_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL,
  email_digest BLOB NOT NULL CHECK (length(email_digest) = 32),
  verified_at INTEGER NOT NULL,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX monitoring_accounts_email_index ON monitoring_accounts (email);
CREATE UNIQUE INDEX monitoring_accounts_email_digest_index ON monitoring_accounts (email_digest);

CREATE TABLE monitoring_memberships (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES monitoring_accounts (id) ON DELETE CASCADE,
  monitored_site_id TEXT NOT NULL REFERENCES monitored_sites (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role = 'owner'),
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX monitoring_memberships_account_id_monitored_site_id_index
  ON monitoring_memberships (account_id, monitored_site_id);
CREATE UNIQUE INDEX monitoring_memberships_monitored_site_id_index
  ON monitoring_memberships (monitored_site_id);

CREATE TABLE monitoring_pending_setups (
  id TEXT PRIMARY KEY NOT NULL,
  website_id TEXT NOT NULL REFERENCES websites (id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  email_digest BLOB NOT NULL CHECK (length(email_digest) = 32),
  locale TEXT NOT NULL CHECK (locale IN ('en', 'nl')),
  purpose TEXT NOT NULL CHECK (purpose IN ('setup', 'access', 'recovery', 'reauth', 'change_email')),
  state TEXT NOT NULL
    CHECK (state IN ('awaiting_email', 'email_confirmed', 'proof_pending', 'consumed', 'cancelled')),
  proof_method TEXT CHECK (proof_method IS NULL OR proof_method IN ('file', 'dns')),
  proof_version INTEGER NOT NULL DEFAULT 1 CHECK (proof_version > 0),
  challenge_expires_at INTEGER,
  expires_at INTEGER NOT NULL,
  cancelled_at INTEGER,
  consumed_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX monitoring_pending_setups_email_digest_index ON monitoring_pending_setups (email_digest);
CREATE INDEX monitoring_pending_setups_website_id_index ON monitoring_pending_setups (website_id);
CREATE INDEX monitoring_pending_setups_expires_at_index ON monitoring_pending_setups (expires_at);

CREATE TABLE monitoring_browser_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  pending_setup_id TEXT REFERENCES monitoring_pending_setups (id) ON DELETE CASCADE,
  monitored_site_id TEXT REFERENCES monitored_sites (id) ON DELETE CASCADE,
  account_id TEXT REFERENCES monitoring_accounts (id) ON DELETE CASCADE,
  email_digest BLOB NOT NULL CHECK (length(email_digest) = 32),
  token_digest BLOB NOT NULL CHECK (length(token_digest) = 32),
  authenticated_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  idle_expires_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT monitoring_browser_sessions_expiry_order_check CHECK (idle_expires_at <= expires_at),
  CONSTRAINT monitoring_browser_sessions_subject_xor_check CHECK (
    (pending_setup_id IS NOT NULL) + (monitored_site_id IS NOT NULL) + (account_id IS NOT NULL) = 1
  )
) STRICT;

CREATE UNIQUE INDEX monitoring_browser_sessions_token_digest_index ON monitoring_browser_sessions (token_digest);
CREATE INDEX monitoring_browser_sessions_account_id_index ON monitoring_browser_sessions (account_id);
CREATE INDEX monitoring_browser_sessions_email_digest_index ON monitoring_browser_sessions (email_digest);
CREATE INDEX monitoring_browser_sessions_monitored_site_id_index
  ON monitoring_browser_sessions (monitored_site_id);
CREATE INDEX monitoring_browser_sessions_pending_setup_id_index
  ON monitoring_browser_sessions (pending_setup_id);

CREATE TABLE monitoring_access_requests (
  id TEXT PRIMARY KEY NOT NULL,
  pending_setup_id TEXT REFERENCES monitoring_pending_setups (id) ON DELETE CASCADE,
  monitored_site_id TEXT REFERENCES monitored_sites (id) ON DELETE CASCADE,
  account_id TEXT REFERENCES monitoring_accounts (id) ON DELETE CASCADE,
  source_session_id TEXT REFERENCES monitoring_browser_sessions (id) ON DELETE CASCADE,
  selected_site_id TEXT REFERENCES monitored_sites (id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN
    ('setup', 'access', 'recovery', 'reauth', 'change_email', 'workspace')),
  email TEXT NOT NULL,
  email_digest BLOB NOT NULL CHECK (length(email_digest) = 32),
  token_digest BLOB NOT NULL CHECK (length(token_digest) = 32),
  expires_at INTEGER NOT NULL,
  activated_at INTEGER,
  consumed_at INTEGER,
  revoked_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT monitoring_access_requests_subject_xor_check CHECK (
    (pending_setup_id IS NOT NULL) + (monitored_site_id IS NOT NULL) + (account_id IS NOT NULL) = 1
  ),
  CONSTRAINT monitoring_access_requests_workspace_account_check
    CHECK (purpose <> 'workspace' OR account_id IS NOT NULL),
  CONSTRAINT monitoring_access_requests_account_reauth_check CHECK (
    (source_session_id IS NULL AND selected_site_id IS NULL
      AND NOT (purpose = 'reauth' AND account_id IS NOT NULL))
    OR (source_session_id IS NOT NULL AND selected_site_id IS NOT NULL AND purpose = 'reauth'
      AND account_id IS NOT NULL AND monitored_site_id IS NULL AND pending_setup_id IS NULL)
  )
) STRICT;

CREATE UNIQUE INDEX monitoring_access_requests_token_digest_index ON monitoring_access_requests (token_digest);
CREATE INDEX monitoring_access_requests_account_id_index ON monitoring_access_requests (account_id);
CREATE INDEX monitoring_access_requests_email_digest_index ON monitoring_access_requests (email_digest);
CREATE INDEX monitoring_access_requests_monitored_site_id_index ON monitoring_access_requests (monitored_site_id);
CREATE INDEX monitoring_access_requests_pending_setup_id_index ON monitoring_access_requests (pending_setup_id);
CREATE INDEX monitoring_access_requests_selected_site_id_index ON monitoring_access_requests (selected_site_id);
CREATE INDEX monitoring_access_requests_source_session_id_index
  ON monitoring_access_requests (source_session_id);
CREATE INDEX monitoring_access_requests_expires_at_index ON monitoring_access_requests (expires_at);

CREATE TABLE monitoring_policies (
  id TEXT PRIMARY KEY NOT NULL,
  monitored_site_id TEXT NOT NULL REFERENCES monitored_sites (id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  request_id TEXT NOT NULL,
  schema_version TEXT NOT NULL CHECK (schema_version = '1'),
  methodology_version TEXT NOT NULL,
  profile TEXT NOT NULL,
  baseline_scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE RESTRICT,
  required_checks TEXT NOT NULL,
  exceptions TEXT NOT NULL DEFAULT '[]',
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT monitoring_policies_json_arrays_check CHECK (
    json_valid(required_checks) AND json_type(required_checks) = 'array'
    AND json_valid(exceptions) AND json_type(exceptions) = 'array'
  )
) STRICT;

CREATE UNIQUE INDEX monitoring_policies_monitored_site_id_request_id_index
  ON monitoring_policies (monitored_site_id, request_id);
CREATE UNIQUE INDEX monitoring_policies_monitored_site_id_version_index
  ON monitoring_policies (monitored_site_id, version);
CREATE INDEX monitoring_policies_baseline_scan_id_index ON monitoring_policies (baseline_scan_id);

CREATE TABLE monitoring_runs (
  id TEXT PRIMARY KEY NOT NULL,
  monitored_site_id TEXT NOT NULL REFERENCES monitored_sites (id) ON DELETE CASCADE,
  scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE RESTRICT,
  policy_id TEXT NOT NULL REFERENCES monitoring_policies (id) ON DELETE RESTRICT,
  baseline_scan_id TEXT NOT NULL REFERENCES scans (id) ON DELETE RESTRICT,
  scheduled_for INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('awaiting_scan', 'evaluated', 'scan_failed')),
  conclusion TEXT CHECK (conclusion IS NULL OR conclusion IN ('success', 'failure', 'neutral', 'error')),
  severity TEXT CHECK (severity IS NULL OR severity IN ('none', 'info', 'warning', 'critical')),
  methodology_changed INTEGER NOT NULL DEFAULT 0 CHECK (methodology_changed IN (0, 1)),
  result TEXT CHECK (result IS NULL OR json_valid(result)),
  evaluated_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX monitoring_runs_monitored_site_id_scan_id_policy_id_index
  ON monitoring_runs (monitored_site_id, scan_id, policy_id);
CREATE UNIQUE INDEX monitoring_runs_monitored_site_id_scheduled_for_index
  ON monitoring_runs (monitored_site_id, scheduled_for);
CREATE INDEX monitoring_runs_history_index ON monitoring_runs (monitored_site_id, inserted_at DESC, id DESC);
CREATE INDEX monitoring_runs_scan_id_index ON monitoring_runs (scan_id);
CREATE INDEX monitoring_runs_policy_id_index ON monitoring_runs (policy_id);
CREATE INDEX monitoring_runs_baseline_scan_id_index ON monitoring_runs (baseline_scan_id);

CREATE TABLE monitoring_alerts (
  id TEXT PRIMARY KEY NOT NULL,
  run_id TEXT NOT NULL REFERENCES monitoring_runs (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('regression', 'recovery', 'methodology_changed', 'ownership_lost')),
  event_key TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX monitoring_alerts_event_key_index ON monitoring_alerts (event_key);
CREATE UNIQUE INDEX monitoring_alerts_run_edge_index ON monitoring_alerts (run_id, kind)
  WHERE kind <> 'ownership_lost';
CREATE INDEX monitoring_alerts_run_id_index ON monitoring_alerts (run_id, inserted_at DESC, id DESC);

CREATE TABLE monitoring_channels (
  id TEXT PRIMARY KEY NOT NULL,
  monitored_site_id TEXT NOT NULL REFERENCES monitored_sites (id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('email', 'webhook')),
  target TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'verified', 'disabled')),
  secret_version INTEGER NOT NULL DEFAULT 1 CHECK (secret_version > 0),
  access_managed INTEGER NOT NULL DEFAULT 0 CHECK (access_managed IN (0, 1)),
  verified_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT monitoring_channels_access_managed_kind_check CHECK (access_managed = 0 OR kind = 'email')
) STRICT;

CREATE UNIQUE INDEX monitoring_channels_access_managed_site_index
  ON monitoring_channels (monitored_site_id) WHERE access_managed = 1;
CREATE UNIQUE INDEX monitoring_channels_monitored_site_id_kind_target_index
  ON monitoring_channels (monitored_site_id, kind, target);
CREATE UNIQUE INDEX monitoring_channels_monitored_site_id_request_id_index
  ON monitoring_channels (monitored_site_id, request_id);

CREATE TABLE monitoring_deliveries (
  id TEXT PRIMARY KEY NOT NULL,
  alert_id TEXT NOT NULL REFERENCES monitoring_alerts (id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL REFERENCES monitoring_channels (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  delivered_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX monitoring_deliveries_alert_id_channel_id_index ON monitoring_deliveries (alert_id, channel_id);
CREATE INDEX monitoring_deliveries_channel_id_index ON monitoring_deliveries (channel_id);

CREATE TABLE monitoring_events (
  id TEXT PRIMARY KEY NOT NULL,
  monitored_site_id TEXT NOT NULL REFERENCES monitored_sites (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (
    'ownership_verified', 'ownership_lost', 'baseline_updated', 'schedule_updated',
    'alerts_updated', 'monitoring_paused', 'monitoring_resumed', 'access_email_changed'
  )),
  event_key TEXT NOT NULL CHECK (length(CAST(event_key AS BLOB)) BETWEEN 1 AND 255),
  data TEXT NOT NULL DEFAULT '{}' CHECK (
    json_valid(data) AND json_type(data) = 'object' AND length(CAST(data AS BLOB)) <= 2048
  ),
  occurred_at INTEGER NOT NULL,
  inserted_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX monitoring_events_monitored_site_id_event_key_index
  ON monitoring_events (monitored_site_id, event_key);
CREATE INDEX monitoring_events_timeline_index
  ON monitoring_events (monitored_site_id, occurred_at DESC, inserted_at DESC, id DESC);

CREATE TABLE mcp_event_subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  monitored_site_id TEXT NOT NULL REFERENCES monitored_sites (id) ON DELETE CASCADE,
  event_name TEXT NOT NULL CHECK (event_name IN ('monitoring.regression', 'monitoring.recovery')),
  callback_url TEXT NOT NULL CHECK (length(CAST(callback_url AS BLOB)) BETWEEN 1 AND 2048),
  principal_digest BLOB NOT NULL CHECK (length(principal_digest) = 32),
  secret_ciphertext BLOB NOT NULL CHECK (length(secret_ciphertext) BETWEEN 53 AND 93),
  previous_secret_ciphertext BLOB,
  previous_secret_expires_at INTEGER,
  expires_at INTEGER NOT NULL,
  activated_at INTEGER NOT NULL,
  verified_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'revoked')),
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT mcp_event_subscriptions_rotation_check CHECK (
    (previous_secret_ciphertext IS NULL AND previous_secret_expires_at IS NULL)
    OR (previous_secret_ciphertext IS NOT NULL AND length(previous_secret_ciphertext) BETWEEN 53 AND 93
      AND previous_secret_expires_at IS NOT NULL)
  )
) STRICT;

CREATE INDEX mcp_event_subscriptions_monitored_site_id_index ON mcp_event_subscriptions (monitored_site_id);
CREATE INDEX mcp_event_subscriptions_active_index
  ON mcp_event_subscriptions (monitored_site_id, event_name, expires_at) WHERE status = 'active';

CREATE TABLE mcp_event_deliveries (
  id TEXT PRIMARY KEY NOT NULL,
  subscription_id TEXT NOT NULL REFERENCES mcp_event_subscriptions (id) ON DELETE CASCADE,
  alert_id TEXT NOT NULL REFERENCES monitoring_alerts (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed', 'skipped')),
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX mcp_event_deliveries_subscription_id_alert_id_index
  ON mcp_event_deliveries (subscription_id, alert_id);
CREATE INDEX mcp_event_deliveries_alert_id_index ON mcp_event_deliveries (alert_id);

-- ---------------------------------------------------------------------------
-- Outcomes and discoverability (owner imports)
-- ---------------------------------------------------------------------------

CREATE TABLE crawler_source_snapshots (
  id TEXT PRIMARY KEY NOT NULL,
  registry_version TEXT NOT NULL,
  provider TEXT NOT NULL,
  crawler_identity TEXT NOT NULL,
  source_url TEXT NOT NULL,
  provider_creation_time INTEGER NOT NULL,
  fetched_at INTEGER NOT NULL,
  etag TEXT,
  content_sha256 BLOB NOT NULL,
  cidrs TEXT NOT NULL CHECK (json_valid(cidrs) AND json_type(cidrs) = 'array'),
  activation_set_id TEXT NOT NULL,
  active_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX crawler_source_snapshots_activation_index
  ON crawler_source_snapshots (registry_version, activation_set_id, active_at);

CREATE TABLE outcome_import_batches (
  id TEXT PRIMARY KEY NOT NULL,
  monitored_site_id TEXT NOT NULL REFERENCES monitored_sites (id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('search_console', 'crawler_log')),
  schema_version TEXT NOT NULL,
  content_sha256 BLOB NOT NULL,
  classifier_version TEXT,
  status TEXT NOT NULL CHECK (status IN ('completed', 'failed')),
  source_date_from TEXT NOT NULL CHECK (source_date_from = date(source_date_from)),
  source_date_to TEXT NOT NULL CHECK (source_date_to = date(source_date_to)),
  source_timezone TEXT NOT NULL,
  source_scope TEXT NOT NULL,
  accepted_rows INTEGER NOT NULL,
  rejected_rows INTEGER NOT NULL,
  unverified_rows INTEGER NOT NULL,
  error_code TEXT,
  retention_expires_at INTEGER NOT NULL,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT outcome_import_batches_schema_check CHECK (
    schema_version = '1' AND source_date_from <= source_date_to
    AND accepted_rows >= 0 AND rejected_rows >= 0 AND unverified_rows >= 0
    AND json_valid(source_scope) AND json_type(source_scope) = 'object'
  )
) STRICT;

CREATE UNIQUE INDEX outcome_import_batches_monitored_site_id_request_id_index
  ON outcome_import_batches (monitored_site_id, request_id);
CREATE UNIQUE INDEX outcome_import_batches_content_index
  ON outcome_import_batches (monitored_site_id, source_type, content_sha256);
CREATE INDEX outcome_import_batches_retention_expires_at_id_index
  ON outcome_import_batches (retention_expires_at, id);
CREATE INDEX outcome_import_batches_timeline_index
  ON outcome_import_batches (monitored_site_id, source_type, inserted_at DESC, id DESC);

CREATE TABLE outcome_daily_metrics (
  id TEXT PRIMARY KEY NOT NULL,
  import_batch_id TEXT NOT NULL REFERENCES outcome_import_batches (id) ON DELETE CASCADE,
  date TEXT NOT NULL CHECK (date = date(date)),
  metric_key TEXT NOT NULL,
  provider TEXT,
  product TEXT,
  classifier_version TEXT,
  crawler_source_snapshot_id TEXT REFERENCES crawler_source_snapshots (id) ON DELETE RESTRICT,
  evidence_kind TEXT NOT NULL,
  status_class INTEGER CHECK (status_class IS NULL OR status_class BETWEEN 1 AND 5),
  value_decimal REAL,
  value_integer INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT outcome_daily_metrics_value_check CHECK ((value_decimal IS NULL) <> (value_integer IS NULL))
) STRICT;

-- PostgreSQL uses NULLS NOT DISTINCT here. SQLite treats NULL values as
-- distinct in a unique index, so the index maps NULL to a fixed value.
-- The value 0 is outside the range of `status_class` (1 to 5).
CREATE UNIQUE INDEX outcome_daily_metrics_full_dimension_index ON outcome_daily_metrics (
  import_batch_id, date, metric_key, ifnull(provider, ''), ifnull(product, ''),
  ifnull(classifier_version, ''), ifnull(crawler_source_snapshot_id, ''), evidence_kind,
  ifnull(status_class, 0)
);
CREATE INDEX outcome_daily_metrics_crawler_source_snapshot_id_index
  ON outcome_daily_metrics (crawler_source_snapshot_id) WHERE crawler_source_snapshot_id IS NOT NULL;

CREATE TABLE outcome_interventions (
  id TEXT PRIMARY KEY NOT NULL,
  monitored_site_id TEXT NOT NULL REFERENCES monitored_sites (id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN
    ('readiness_change', 'content_change', 'infrastructure_change', 'measurement_change', 'other')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  related_scan_id TEXT REFERENCES scans (id) ON DELETE RESTRICT,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX outcome_interventions_monitored_site_id_request_id_index
  ON outcome_interventions (monitored_site_id, request_id);
CREATE INDEX outcome_interventions_timeline_index ON outcome_interventions (monitored_site_id, occurred_at, id);
CREATE INDEX outcome_interventions_related_scan_id_index
  ON outcome_interventions (related_scan_id) WHERE related_scan_id IS NOT NULL;

CREATE TABLE discoverability_observation_batches (
  id TEXT PRIMARY KEY NOT NULL,
  monitored_site_id TEXT NOT NULL REFERENCES monitored_sites (id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  probe_set_version TEXT NOT NULL,
  probe_set_hash BLOB NOT NULL,
  probe_set_snapshot TEXT NOT NULL,
  content_sha256 BLOB NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  locale TEXT NOT NULL,
  provenance TEXT NOT NULL,
  observation_count INTEGER NOT NULL,
  experimental INTEGER NOT NULL DEFAULT 1,
  included_in_score INTEGER NOT NULL DEFAULT 0,
  causal_claim INTEGER NOT NULL DEFAULT 0,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT discoverability_batches_contract_check CHECK (
    schema_version = '1' AND length(probe_set_hash) = 32 AND length(content_sha256) = 32
    AND observation_count BETWEEN 1 AND 20
    AND experimental = 1 AND included_in_score = 0 AND causal_claim = 0
    AND json_valid(probe_set_snapshot) AND json_type(probe_set_snapshot) = 'object'
    AND json_valid(provenance) AND json_type(provenance) = 'object'
  )
) STRICT;

CREATE UNIQUE INDEX discoverability_batches_id_site_index
  ON discoverability_observation_batches (id, monitored_site_id);
CREATE UNIQUE INDEX discoverability_batches_site_content_index
  ON discoverability_observation_batches (monitored_site_id, content_sha256);
CREATE UNIQUE INDEX discoverability_batches_site_request_index
  ON discoverability_observation_batches (monitored_site_id, request_id);
CREATE INDEX discoverability_batches_timeline_index
  ON discoverability_observation_batches (monitored_site_id, inserted_at, id);

CREATE TABLE discoverability_observations (
  id TEXT PRIMARY KEY NOT NULL,
  batch_id TEXT NOT NULL,
  monitored_site_id TEXT NOT NULL REFERENCES monitored_sites (id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  locale TEXT NOT NULL,
  probe_key TEXT NOT NULL,
  prompt_sha256 BLOB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('found', 'not_found', 'ambiguous', 'error')),
  position INTEGER,
  citation_url TEXT,
  answer_summary TEXT,
  evidence_source TEXT NOT NULL,
  evidence TEXT,
  observed_at INTEGER NOT NULL,
  provenance TEXT NOT NULL,
  experimental INTEGER NOT NULL DEFAULT 1,
  included_in_score INTEGER NOT NULL DEFAULT 0,
  causal_claim INTEGER NOT NULL DEFAULT 0,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (batch_id, monitored_site_id)
    REFERENCES discoverability_observation_batches (id, monitored_site_id) ON DELETE CASCADE,
  CONSTRAINT discoverability_observations_contract_check CHECK (
    length(prompt_sha256) = 32 AND experimental = 1 AND included_in_score = 0 AND causal_claim = 0
    AND json_valid(provenance) AND json_type(provenance) = 'object'
  ),
  CONSTRAINT discoverability_observations_position_check
    CHECK (position IS NULL OR (status = 'found' AND position BETWEEN 1 AND 10000))
) STRICT;

CREATE UNIQUE INDEX discoverability_observations_batch_id_probe_key_index
  ON discoverability_observations (batch_id, probe_key);
CREATE INDEX discoverability_observations_timeline_index
  ON discoverability_observations (monitored_site_id, observed_at, id);
CREATE INDEX discoverability_observations_batch_site_index
  ON discoverability_observations (batch_id, monitored_site_id);

-- ---------------------------------------------------------------------------
-- Site audits
-- ---------------------------------------------------------------------------

CREATE TABLE site_audit_orders (
  id TEXT PRIMARY KEY NOT NULL,
  url TEXT NOT NULL,
  owner_hash TEXT NOT NULL,
  plan TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL,
  max_pages INTEGER NOT NULL CHECK (max_pages BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'refunded', 'expired')),
  checkout_id TEXT,
  checkout_url TEXT,
  payment_intent_id TEXT,
  paid_at INTEGER,
  recheck_deadline INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX site_audit_orders_checkout_id_index ON site_audit_orders (checkout_id);
CREATE UNIQUE INDEX site_audit_orders_payment_intent_id_index ON site_audit_orders (payment_intent_id);

CREATE TABLE site_audit_runs (
  id TEXT PRIMARY KEY NOT NULL,
  order_id TEXT NOT NULL REFERENCES site_audit_orders (id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL CHECK (sequence IN (1, 2)),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  generation INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  progress TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(progress)),
  -- SHA-256 of the R2 object `site-audits/<id>.json`. The report body is in R2.
  report_sha256 BLOB CHECK (report_sha256 IS NULL OR length(report_sha256) = 32),
  error TEXT,
  started_at INTEGER,
  completed_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE UNIQUE INDEX site_audit_runs_order_id_sequence_index ON site_audit_runs (order_id, sequence);

-- Idempotency keys of processed payment events and refund markers.
CREATE TABLE site_audit_events (
  id TEXT PRIMARY KEY NOT NULL,
  inserted_at INTEGER NOT NULL
) STRICT;

-- ---------------------------------------------------------------------------
-- Batch assertions
--
-- D1 has no interactive transaction, and RAISE works only in a trigger. A batch
-- stops on the first failed statement and rolls back every statement. This
-- one-row table turns a condition into such a failure:
--
--   UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1;
--
-- When the statement before it changed no row, the CHECK fails with
-- `batch_assertion_failed` and the complete batch rolls back. The application
-- then reads again and retries. docs/architecture/d1-data-model.md lists the
-- call sites.
-- ---------------------------------------------------------------------------

CREATE TABLE batch_assertions (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  ok INTEGER NOT NULL CONSTRAINT batch_assertion_failed CHECK (ok = 1)
) STRICT;

INSERT INTO batch_assertions (id, ok) VALUES (1, 1);
