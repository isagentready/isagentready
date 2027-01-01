-- D1 schema, version 22: index coverage, sweep indexes, and update invariants.
--
-- 1. Drop `scans_latest_ranked_sort_index`. Migration 0013 replaced it with
--    `scans_completed_by_website`, and no query or trigger reads it.
-- 2. Index `benchmark_reports.cohort_id`, the only unindexed foreign key.
-- 3. Add partial and covering indexes for recurring cron sweeps so they stop
--    scanning finished historical rows on every pass.
-- 4. Add missing BEFORE UPDATE triggers for `email_key` (0005) and
--    `email_digest_key_id` (0006), and pair-state triggers for
--    `report_requests` failure columns (0021).

DROP INDEX scans_latest_ranked_sort_index;

CREATE INDEX benchmark_reports_cohort_id_index ON benchmark_reports (cohort_id);

CREATE INDEX monitoring_runs_awaiting_scan_index
  ON monitoring_runs (scheduled_for, id) WHERE status = 'awaiting_scan';
CREATE INDEX monitoring_deliveries_pending_index
  ON monitoring_deliveries (inserted_at, id) WHERE status = 'pending';
CREATE INDEX mcp_event_deliveries_pending_index
  ON mcp_event_deliveries (inserted_at, id) WHERE status = 'pending';
CREATE INDEX benchmark_reports_collecting_index
  ON benchmark_reports (intended_rescan_at, id) WHERE status = 'collecting';
CREATE INDEX benchmark_observations_pending_unscanned_index
  ON benchmark_observations (report_id, id) WHERE status = 'pending' AND scan_id IS NULL;
CREATE INDEX crawler_source_snapshots_fetched_at_id_index
  ON crawler_source_snapshots (fetched_at, id);
CREATE INDEX site_audit_runs_rescue_index
  ON site_audit_runs (status, updated_at, id) WHERE status <> 'completed';

CREATE TRIGGER monitoring_pending_setups_email_key_update
  BEFORE UPDATE OF email_key ON monitoring_pending_setups
  WHEN NEW.email_key = ''
  BEGIN SELECT RAISE(ABORT, 'email_key_required'); END;
CREATE TRIGGER monitoring_access_requests_email_key_update
  BEFORE UPDATE OF email_key ON monitoring_access_requests
  WHEN NEW.email_key = ''
  BEGIN SELECT RAISE(ABORT, 'email_key_required'); END;

CREATE TRIGGER monitoring_pending_setups_digest_key_update
  BEFORE UPDATE OF email_digest, email_digest_key_id ON monitoring_pending_setups
  WHEN NEW.email_digest_key_id IS NULL
  BEGIN SELECT RAISE(ABORT, 'digest_key_id_required'); END;
CREATE TRIGGER monitoring_access_requests_digest_key_update
  BEFORE UPDATE OF email_digest, email_digest_key_id ON monitoring_access_requests
  WHEN NEW.email_digest_key_id IS NULL
  BEGIN SELECT RAISE(ABORT, 'digest_key_id_required'); END;
CREATE TRIGGER monitoring_browser_sessions_digest_key_update
  BEFORE UPDATE OF email_digest, email_digest_key_id ON monitoring_browser_sessions
  WHEN NEW.email_digest_key_id IS NULL
  BEGIN SELECT RAISE(ABORT, 'digest_key_id_required'); END;

CREATE TRIGGER report_requests_failure_state_insert
  BEFORE INSERT ON report_requests
  WHEN (NEW.failed_at IS NULL) <> (NEW.failure_reason IS NULL)
    OR (NEW.status = 'completed' AND (NEW.failed_at IS NOT NULL OR NEW.failure_reason IS NOT NULL))
  BEGIN SELECT RAISE(ABORT, 'report_request_failure_state_invalid'); END;
CREATE TRIGGER report_requests_failure_state_update
  BEFORE UPDATE OF status, failed_at, failure_reason ON report_requests
  WHEN (NEW.failed_at IS NULL) <> (NEW.failure_reason IS NULL)
    OR (NEW.status = 'completed' AND (NEW.failed_at IS NOT NULL OR NEW.failure_reason IS NOT NULL))
  BEGIN SELECT RAISE(ABORT, 'report_request_failure_state_invalid'); END;
