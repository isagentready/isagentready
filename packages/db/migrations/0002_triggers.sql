-- D1 schema, version 2: triggers.
--
-- The triggers are a separate migration. The data conversion loads all rows
-- after 0001 and before 0002, because the immutability triggers reject the
-- load order of a copy (for example, entries of a cohort that is already
-- locked). A new database applies 0001 and 0002 directly after each other.
-- Design document: docs/architecture/d1-data-model.md.

-- ---------------------------------------------------------------------------
-- Triggers: ranking projection
--
-- `websites.latest_ranked_*` names the newest completed scan of the website
-- that has a ranking score. Order: completed_at DESC, inserted_at DESC, id DESC.
-- The triggers fire in the same statement as the scan write, so the projection
-- is part of the same atomic batch.
-- ---------------------------------------------------------------------------

CREATE TRIGGER scans_latest_ranked_after_insert AFTER INSERT ON scans
WHEN NEW.status = 'completed' AND NEW.ranking_overall_score IS NOT NULL
BEGIN
  UPDATE websites
  SET (latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_completed_at,
       latest_ranked_inserted_at) = (
    SELECT s.id, s.ranking_overall_score, s.completed_at, s.inserted_at
    FROM scans AS s
    WHERE s.website_id = NEW.website_id AND s.status = 'completed'
      AND s.ranking_overall_score IS NOT NULL
    ORDER BY s.completed_at DESC, s.inserted_at DESC, s.id DESC
    LIMIT 1
  )
  WHERE id = NEW.website_id;
END;

CREATE TRIGGER scans_latest_ranked_after_update AFTER UPDATE ON scans
WHEN OLD.status IS NOT NEW.status
  OR OLD.ranking_overall_score IS NOT NEW.ranking_overall_score
  OR OLD.completed_at IS NOT NEW.completed_at
  OR OLD.inserted_at IS NOT NEW.inserted_at
  OR OLD.website_id IS NOT NEW.website_id
BEGIN
  UPDATE websites
  SET (latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_completed_at,
       latest_ranked_inserted_at) = (
    SELECT s.id, s.ranking_overall_score, s.completed_at, s.inserted_at
    FROM scans AS s
    WHERE s.website_id = websites.id AND s.status = 'completed'
      AND s.ranking_overall_score IS NOT NULL
    ORDER BY s.completed_at DESC, s.inserted_at DESC, s.id DESC
    LIMIT 1
  )
  WHERE id IN (NEW.website_id, OLD.website_id);
END;

CREATE TRIGGER scans_latest_ranked_after_delete AFTER DELETE ON scans
WHEN OLD.status = 'completed' AND OLD.ranking_overall_score IS NOT NULL
BEGIN
  UPDATE websites
  SET (latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_completed_at,
       latest_ranked_inserted_at) = (
    SELECT s.id, s.ranking_overall_score, s.completed_at, s.inserted_at
    FROM scans AS s
    WHERE s.website_id = OLD.website_id AND s.status = 'completed'
      AND s.ranking_overall_score IS NOT NULL
    ORDER BY s.completed_at DESC, s.inserted_at DESC, s.id DESC
    LIMIT 1
  )
  WHERE id = OLD.website_id;
END;

-- ---------------------------------------------------------------------------
-- Triggers: immutable records
--
-- Most triggers replace a PostgreSQL trigger with the same rule. Three rules
-- are new: `scans_document_immutable` replaces the public snapshot rule,
-- `scan_categories_immutable` and `scan_checkpoints_immutable` protect the
-- narrow rows, and the `benchmark_checkpoint_rates_*` triggers protect the new
-- projection. A rejected write aborts the statement and the complete batch.
-- ---------------------------------------------------------------------------

CREATE TRIGGER scans_document_immutable BEFORE UPDATE OF document_sha256 ON scans
WHEN OLD.document_sha256 IS NOT NULL AND NEW.document_sha256 IS NOT OLD.document_sha256
BEGIN
  SELECT RAISE(ABORT, 'scan documents are immutable');
END;

CREATE TRIGGER scan_categories_immutable BEFORE UPDATE ON scan_categories
BEGIN
  SELECT RAISE(ABORT, 'scan categories are immutable');
END;

CREATE TRIGGER scan_checkpoints_immutable BEFORE UPDATE ON scan_checkpoints
BEGIN
  SELECT RAISE(ABORT, 'scan checkpoints are immutable');
END;

CREATE TRIGGER benchmark_cohorts_locked_update BEFORE UPDATE ON benchmark_cohorts
WHEN OLD.locked_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'locked benchmark cohorts are immutable');
END;

CREATE TRIGGER benchmark_cohorts_locked_delete BEFORE DELETE ON benchmark_cohorts
WHEN OLD.locked_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'locked benchmark cohorts are immutable');
END;

CREATE TRIGGER benchmark_cohort_entries_locked_insert BEFORE INSERT ON benchmark_cohort_entries
WHEN EXISTS (SELECT 1 FROM benchmark_cohorts WHERE id = NEW.cohort_id AND locked_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'locked benchmark cohort entries are immutable');
END;

CREATE TRIGGER benchmark_cohort_entries_locked_update BEFORE UPDATE ON benchmark_cohort_entries
WHEN NEW.cohort_id IS NOT OLD.cohort_id
  OR EXISTS (SELECT 1 FROM benchmark_cohorts WHERE id = OLD.cohort_id AND locked_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'locked benchmark cohort entries are immutable');
END;

CREATE TRIGGER benchmark_cohort_entries_locked_delete BEFORE DELETE ON benchmark_cohort_entries
WHEN EXISTS (SELECT 1 FROM benchmark_cohorts WHERE id = OLD.cohort_id AND locked_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'locked benchmark cohort entries are immutable');
END;

CREATE TRIGGER benchmark_reports_published_update BEFORE UPDATE ON benchmark_reports
WHEN OLD.status = 'published'
BEGIN
  SELECT RAISE(ABORT, 'published benchmark reports are immutable');
END;

CREATE TRIGGER benchmark_reports_published_delete BEFORE DELETE ON benchmark_reports
WHEN OLD.status = 'published'
BEGIN
  SELECT RAISE(ABORT, 'published benchmark reports are immutable');
END;

CREATE TRIGGER benchmark_observations_published_insert BEFORE INSERT ON benchmark_observations
WHEN EXISTS (SELECT 1 FROM benchmark_reports WHERE id = NEW.report_id AND status = 'published')
BEGIN
  SELECT RAISE(ABORT, 'published benchmark observations are immutable');
END;

CREATE TRIGGER benchmark_observations_published_update BEFORE UPDATE ON benchmark_observations
WHEN NEW.report_id IS NOT OLD.report_id
  OR EXISTS (SELECT 1 FROM benchmark_reports WHERE id = OLD.report_id AND status = 'published')
BEGIN
  SELECT RAISE(ABORT, 'published benchmark observations are immutable');
END;

CREATE TRIGGER benchmark_observations_published_delete BEFORE DELETE ON benchmark_observations
WHEN EXISTS (SELECT 1 FROM benchmark_reports WHERE id = OLD.report_id AND status = 'published')
BEGIN
  SELECT RAISE(ABORT, 'published benchmark observations are immutable');
END;

-- Rates are written only while the report is `ready`, in the publish batch.
CREATE TRIGGER benchmark_checkpoint_rates_insert BEFORE INSERT ON benchmark_checkpoint_rates
WHEN NOT EXISTS (SELECT 1 FROM benchmark_reports WHERE id = NEW.report_id AND status = 'ready')
BEGIN
  SELECT RAISE(ABORT, 'benchmark checkpoint rates need a ready report');
END;

CREATE TRIGGER benchmark_checkpoint_rates_update BEFORE UPDATE ON benchmark_checkpoint_rates
BEGIN
  SELECT RAISE(ABORT, 'benchmark checkpoint rates are immutable');
END;

CREATE TRIGGER benchmark_checkpoint_rates_delete BEFORE DELETE ON benchmark_checkpoint_rates
WHEN EXISTS (SELECT 1 FROM benchmark_reports WHERE id = OLD.report_id AND status = 'published')
BEGIN
  SELECT RAISE(ABORT, 'benchmark checkpoint rates are immutable');
END;

CREATE TRIGGER crawler_source_snapshots_immutable BEFORE UPDATE ON crawler_source_snapshots
BEGIN
  SELECT RAISE(ABORT, 'crawler source snapshots are immutable');
END;

CREATE TRIGGER discoverability_observation_batches_immutable
BEFORE UPDATE ON discoverability_observation_batches
BEGIN
  SELECT RAISE(ABORT, 'discoverability observation batches are immutable');
END;

CREATE TRIGGER discoverability_observations_immutable BEFORE UPDATE ON discoverability_observations
BEGIN
  SELECT RAISE(ABORT, 'discoverability observations are immutable');
END;

CREATE TRIGGER monitoring_events_immutable_update BEFORE UPDATE ON monitoring_events
BEGIN
  SELECT RAISE(ABORT, 'monitoring events are immutable');
END;

-- A cascade from `monitored_sites` deletes events after the parent row is gone,
-- so this trigger lets the cascade pass and rejects a direct delete.
-- PostgreSQL uses pg_trigger_depth() for the same rule.
CREATE TRIGGER monitoring_events_immutable_delete BEFORE DELETE ON monitoring_events
WHEN EXISTS (SELECT 1 FROM monitored_sites WHERE id = OLD.monitored_site_id)
BEGIN
  SELECT RAISE(ABORT, 'monitoring events are immutable');
END;

CREATE TRIGGER monitoring_policies_immutable BEFORE UPDATE ON monitoring_policies
BEGIN
  SELECT RAISE(ABORT, 'monitoring policies are immutable');
END;

CREATE TRIGGER monitoring_runs_snapshot_immutable BEFORE UPDATE ON monitoring_runs
WHEN NEW.monitored_site_id IS NOT OLD.monitored_site_id
  OR NEW.scan_id IS NOT OLD.scan_id
  OR NEW.policy_id IS NOT OLD.policy_id
  OR NEW.baseline_scan_id IS NOT OLD.baseline_scan_id
  OR NEW.scheduled_for IS NOT OLD.scheduled_for
  OR (OLD.result IS NOT NULL AND (
    NEW.result IS NOT OLD.result
    OR NEW.conclusion IS NOT OLD.conclusion
    OR NEW.severity IS NOT OLD.severity
    OR NEW.methodology_changed IS NOT OLD.methodology_changed
    OR NEW.evaluated_at IS NOT OLD.evaluated_at
  ))
BEGIN
  SELECT RAISE(ABORT, 'monitoring run snapshots are immutable');
END;

CREATE TRIGGER outcome_daily_metrics_immutable BEFORE UPDATE ON outcome_daily_metrics
BEGIN
  SELECT RAISE(ABORT, 'outcome daily metrics are immutable');
END;

CREATE TRIGGER outcome_import_batches_completed BEFORE UPDATE ON outcome_import_batches
WHEN OLD.status = 'completed'
BEGIN
  SELECT RAISE(ABORT, 'completed outcome imports are immutable');
END;

CREATE TRIGGER outcome_interventions_immutable BEFORE UPDATE ON outcome_interventions
BEGIN
  SELECT RAISE(ABORT, 'outcome interventions are immutable');
END;
