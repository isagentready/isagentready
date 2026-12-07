-- D1 schema, version 10: a benchmark observation whose scan document is
-- missing for good.
--
-- The finalize of a wave reads the R2 scan document of each completed
-- observation. `document_missing_since` holds the time of the first read that
-- found no document. When the document is still missing 24 hours later, the
-- finalize marks the observation `unavailable` with the reason code
-- `scan_document_missing`, and the wave finalizes without it.
--
-- SQLite cannot change a CHECK constraint, so this migration rebuilds the
-- table. It drops the triggers first: a DROP TABLE with foreign keys on does
-- an implicit DELETE, and the trigger for published waves must not see it.
-- No other table refers to `benchmark_observations`.

DROP TRIGGER IF EXISTS benchmark_observations_published_insert;
DROP TRIGGER IF EXISTS benchmark_observations_published_update;
DROP TRIGGER IF EXISTS benchmark_observations_published_delete;

CREATE TABLE benchmark_observations_v10 (
  id TEXT PRIMARY KEY NOT NULL,
  report_id TEXT NOT NULL REFERENCES benchmark_reports (id) ON DELETE RESTRICT,
  cohort_entry_id TEXT NOT NULL REFERENCES benchmark_cohort_entries (id) ON DELETE RESTRICT,
  scan_id TEXT REFERENCES scans (id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'failed', 'unavailable', 'methodology_mismatch')),
  reason_code TEXT,
  document_missing_since INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CONSTRAINT benchmark_observations_terminal_check CHECK (
    (status = 'completed' AND scan_id IS NOT NULL AND reason_code IS NULL)
    OR (status = 'failed' AND scan_id IS NOT NULL AND reason_code IN ('scan_failed', 'scan_canceled'))
    OR (status = 'failed' AND scan_id IS NULL AND reason_code = 'scan_initiation_failed')
    OR (status = 'unavailable' AND scan_id IS NULL AND reason_code = 'frozen_target_mismatch')
    OR (status = 'unavailable' AND scan_id IS NOT NULL AND reason_code = 'scan_document_missing'
      AND document_missing_since IS NOT NULL)
    OR (status = 'methodology_mismatch' AND scan_id IS NOT NULL AND reason_code = 'methodology_mismatch')
    OR (status = 'pending' AND reason_code IS NULL)
  )
) STRICT;

INSERT INTO benchmark_observations_v10
  (id, report_id, cohort_entry_id, scan_id, status, reason_code, document_missing_since,
    inserted_at, updated_at)
SELECT id, report_id, cohort_entry_id, scan_id, status, reason_code, NULL, inserted_at, updated_at
FROM benchmark_observations;

DROP TABLE benchmark_observations;

ALTER TABLE benchmark_observations_v10 RENAME TO benchmark_observations;

CREATE UNIQUE INDEX benchmark_observations_report_id_cohort_entry_id_index
  ON benchmark_observations (report_id, cohort_entry_id);
CREATE INDEX benchmark_observations_cohort_entry_id_index ON benchmark_observations (cohort_entry_id);
CREATE INDEX benchmark_observations_scan_id_index ON benchmark_observations (scan_id) WHERE scan_id IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS benchmark_observations_published_insert BEFORE INSERT ON benchmark_observations
WHEN EXISTS (SELECT 1 FROM benchmark_reports WHERE id = NEW.report_id AND status = 'published')
BEGIN
  SELECT RAISE(ABORT, 'published benchmark observations are immutable');
END;

CREATE TRIGGER IF NOT EXISTS benchmark_observations_published_update BEFORE UPDATE ON benchmark_observations
WHEN NEW.report_id IS NOT OLD.report_id
  OR EXISTS (SELECT 1 FROM benchmark_reports WHERE id = OLD.report_id AND status = 'published')
BEGIN
  SELECT RAISE(ABORT, 'published benchmark observations are immutable');
END;

CREATE TRIGGER IF NOT EXISTS benchmark_observations_published_delete BEFORE DELETE ON benchmark_observations
WHEN EXISTS (SELECT 1 FROM benchmark_reports WHERE id = OLD.report_id AND status = 'published')
BEGIN
  SELECT RAISE(ABORT, 'published benchmark observations are immutable');
END;
