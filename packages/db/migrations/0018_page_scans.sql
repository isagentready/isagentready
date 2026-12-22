-- D1 schema, version 18: page scans.
--
-- A page scan reads one URL with a path and gives a page score without a
-- letter grade. It is a separate scan stream: no row goes into `scans`,
-- `scan_categories` or `scan_checkpoints`, so the site grade, the rankings,
-- the badge, monitoring and the benchmarks cannot change.
--
-- This migration only adds tables, indexes and one trigger. It changes no
-- existing table, view or trigger. Old code ignores the new tables.
-- Design document: docs/architecture/d1-data-model.md, "Page scans".

-- One row per scanned path of a website. The website row gives the scheme and
-- the host. The target URL is the origin of `websites.url` plus `path`.
CREATE TABLE page_targets (
  id TEXT PRIMARY KEY NOT NULL,
  website_id TEXT NOT NULL REFERENCES websites (id) ON DELETE CASCADE,
  -- The normalized path, from "/" on. No query and no fragment.
  path TEXT NOT NULL
    CHECK (substr(path, 1, 1) = '/' AND length(CAST(path AS BLOB)) BETWEEN 1 AND 1024),
  inserted_at INTEGER NOT NULL,
  -- The completion time of the newest completed page scan of the target.
  last_scanned_at INTEGER
) STRICT;

CREATE UNIQUE INDEX page_targets_website_path_index ON page_targets (website_id, path);

CREATE TABLE page_scans (
  id TEXT PRIMARY KEY NOT NULL,
  target_id TEXT NOT NULL REFERENCES page_targets (id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed', 'canceled')),
  methodology_version TEXT NOT NULL,
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('scored', 'not_measurable', 'incomplete')),
  page_score INTEGER CHECK (page_score IS NULL OR page_score BETWEEN 0 AND 100),
  scan_duration_ms INTEGER,
  error_message TEXT,
  started_at INTEGER,
  completed_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  -- SHA-256 of the R2 object `page-scans/<id>.json`. It is set once, when the scan completes.
  document_sha256 BLOB CHECK (document_sha256 IS NULL OR length(document_sha256) = 32),
  CONSTRAINT page_scans_completed_document
    CHECK (status <> 'completed' OR (document_sha256 IS NOT NULL AND outcome IS NOT NULL)),
  -- `IS` and not `=`: a NULL outcome must fail the check, not pass it.
  CONSTRAINT page_scans_score_needs_outcome CHECK (page_score IS NULL OR outcome IS 'scored')
) STRICT;

CREATE UNIQUE INDEX page_scans_target_active_unique
  ON page_scans (target_id) WHERE status IN ('pending', 'running');
CREATE INDEX page_scans_target_inserted_at_index
  ON page_scans (target_id, inserted_at DESC, id DESC);
-- The history of a target: its completed page scans, newest completion first.
CREATE INDEX page_scans_target_completed_index
  ON page_scans (target_id, completed_at DESC, id DESC) WHERE status = 'completed';
CREATE INDEX page_scans_active_index
  ON page_scans (status, updated_at) WHERE status IN ('pending', 'running');

CREATE TRIGGER page_scans_document_immutable BEFORE UPDATE OF document_sha256 ON page_scans
WHEN OLD.document_sha256 IS NOT NULL AND NEW.document_sha256 IS NOT OLD.document_sha256
BEGIN
  SELECT RAISE(ABORT, 'page scan documents are immutable');
END;
