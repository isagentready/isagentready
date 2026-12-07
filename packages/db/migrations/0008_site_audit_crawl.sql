-- D1 schema, version 8: the durable crawl of a site audit.
--
-- Elixir ran an audit in one job of up to 60 minutes and kept the crawl in
-- memory. A workflow runs it in steps: one step reads robots.txt and the
-- sitemaps, and each later step audits one page. Each step stores its result
-- in one batch, so a restarted workflow continues at the last stored step.
--
-- `crawl_position` counts the stored steps of the current generation. A
-- step writes only when the position is still the one that it read (a
-- compare-and-set), so a repeated step changes nothing.
--
-- `crawl_state` holds the counters, the robots rules and the reasons of the
-- crawl. The discovered URLs go to `site_audit_urls`, one row each, because
-- 2 500 URLs can pass the 2 MB value limit of one column. The audited pages
-- go to `site_audit_pages`. A retry starts a new generation and resets the
-- position. The rows of an older generation stay until their run goes.

ALTER TABLE site_audit_runs ADD COLUMN crawl_state TEXT
  CHECK (crawl_state IS NULL OR json_valid(crawl_state));
ALTER TABLE site_audit_runs ADD COLUMN crawl_position INTEGER NOT NULL DEFAULT 0
  CHECK (crawl_position >= 0);

CREATE TABLE site_audit_urls (
  run_id TEXT NOT NULL REFERENCES site_audit_runs (id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  seq INTEGER NOT NULL CHECK (seq >= 0),
  url TEXT NOT NULL CHECK (length(CAST(url AS BLOB)) BETWEEN 1 AND 2048),
  PRIMARY KEY (run_id, generation, seq)
) STRICT, WITHOUT ROWID;

CREATE TABLE site_audit_pages (
  run_id TEXT NOT NULL REFERENCES site_audit_runs (id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 1),
  page TEXT NOT NULL CHECK (json_valid(page) AND json_type(page) = 'object'),
  inserted_at INTEGER NOT NULL,
  PRIMARY KEY (run_id, generation, position)
) STRICT, WITHOUT ROWID;
