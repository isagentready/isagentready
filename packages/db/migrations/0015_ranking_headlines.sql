-- Each current scan stores its public outcome and headline category percentages.
ALTER TABLE scans ADD COLUMN ranking_headline TEXT
  CHECK (ranking_headline IS NULL OR json_valid(ranking_headline));

-- The backfill retries missing documents after this time and reads due scans in index order.
ALTER TABLE scans ADD COLUMN ranking_retry_at INTEGER;
CREATE INDEX scans_pending_headline_backfill ON scans (coalesce(ranking_retry_at, 0), id)
WHERE status = 'completed' AND methodology_version = '2027-01'
  AND (ranking_projection_version IS NULL OR ranking_projection_version < 3);

-- Each website update refreshes both kinds of category from the same scan.
CREATE VIEW ranking_category_values AS
SELECT scan_id, category,
  CASE WHEN max_score > 0 THEN score * 100.0 / max_score ELSE 0 END AS percentage
FROM scan_categories
UNION ALL
SELECT s.id, category.value ->> 'id', category.value ->> 'percentage'
FROM scans AS s, json_each(s.ranking_headline, '$.categories') AS category
WHERE category.value ->> 'percentage' IS NOT NULL;

DROP TRIGGER websites_category_scores_after_insert;
CREATE TRIGGER websites_category_scores_after_insert AFTER INSERT ON websites
WHEN NEW.latest_ranked_scan_id IS NOT NULL AND NEW.latest_ranked_overall_score IS NOT NULL
  AND NEW.latest_ranked_inserted_at IS NOT NULL
BEGIN
  DELETE FROM ranked_category_scores WHERE website_id = NEW.id;
  INSERT INTO ranked_category_scores (website_id, category, percentage, industry,
    overall_score, completed_at, scan_id, domain)
  SELECT NEW.id, c.category,
    c.percentage,
    NEW.category, NEW.latest_ranked_overall_score, NEW.latest_ranked_completed_at,
    NEW.latest_ranked_scan_id, NEW.domain
  FROM ranking_category_values AS c WHERE c.scan_id = NEW.latest_ranked_scan_id;
END;

DROP TRIGGER websites_category_scores_after_update;
CREATE TRIGGER websites_category_scores_after_update AFTER UPDATE OF
  latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_completed_at,
  latest_ranked_inserted_at, category, domain
ON websites
BEGIN
  DELETE FROM ranked_category_scores WHERE website_id = OLD.id;
  INSERT INTO ranked_category_scores (website_id, category, percentage, industry, overall_score,
    completed_at, scan_id, domain)
  SELECT NEW.id, c.category,
    c.percentage,
    NEW.category, NEW.latest_ranked_overall_score, NEW.latest_ranked_completed_at,
    NEW.latest_ranked_scan_id, NEW.domain
  FROM ranking_category_values AS c
  WHERE c.scan_id = NEW.latest_ranked_scan_id AND NEW.latest_ranked_overall_score IS NOT NULL
    AND NEW.latest_ranked_inserted_at IS NOT NULL;
END;

-- Update a late evidence row in place. REPLACE can skip the delete trigger for its old row.
DROP TRIGGER scan_categories_ranked_after_insert;
CREATE TRIGGER scan_categories_ranked_after_insert AFTER INSERT ON scan_categories
BEGIN
  INSERT INTO ranked_category_scores (website_id, category, percentage, industry, overall_score,
    completed_at, scan_id, domain)
  SELECT w.id, NEW.category,
    CASE WHEN NEW.max_score > 0 THEN NEW.score * 100.0 / NEW.max_score ELSE 0 END,
    w.category, w.latest_ranked_overall_score, w.latest_ranked_completed_at,
    w.latest_ranked_scan_id, w.domain
  FROM websites AS w
  WHERE w.latest_ranked_scan_id = NEW.scan_id AND w.latest_ranked_overall_score IS NOT NULL
    AND w.latest_ranked_inserted_at IS NOT NULL
  ON CONFLICT (website_id, category) DO UPDATE SET percentage = excluded.percentage;
END;

-- A completed scan ranks only after its verified report supplies a scored headline.
DROP VIEW current_ranked_results;
CREATE VIEW latest_completed_ranking_scans AS
SELECT w.id AS website_id, s.id, s.ranking_overall_score, s.completed_at, s.inserted_at,
       s.methodology_version, s.ranking_projection_version,
       s.ranking_headline ->> 'status' AS outcome, s.ranking_headline ->> 'reason' AS reason
FROM websites AS w JOIN scans AS s ON s.id = (
  SELECT latest.id FROM scans AS latest
  WHERE latest.website_id = w.id AND latest.status = 'completed'
  ORDER BY latest.completed_at DESC, latest.inserted_at DESC, latest.id DESC LIMIT 1
);

CREATE VIEW current_ranked_results AS
SELECT website_id, id, ranking_overall_score, completed_at, inserted_at
FROM latest_completed_ranking_scans
WHERE methodology_version = '2027-01' AND ranking_projection_version >= 3
  AND outcome = 'scored' AND ranking_overall_score IS NOT NULL;

DROP TRIGGER scans_latest_ranked_after_update;
CREATE TRIGGER scans_latest_ranked_after_update AFTER UPDATE ON scans
WHEN (NEW.status = 'completed' OR OLD.status = 'completed') AND
  (OLD.status IS NOT NEW.status OR OLD.website_id IS NOT NEW.website_id
   OR OLD.methodology_version IS NOT NEW.methodology_version
   OR OLD.ranking_overall_score IS NOT NEW.ranking_overall_score
   OR OLD.completed_at IS NOT NEW.completed_at OR OLD.inserted_at IS NOT NEW.inserted_at
   OR OLD.ranking_projection_version IS NOT NEW.ranking_projection_version
   OR OLD.ranking_headline IS NOT NEW.ranking_headline)
BEGIN
  UPDATE websites
  SET (latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_completed_at,
       latest_ranked_inserted_at) = (
    SELECT r.id, r.ranking_overall_score, r.completed_at, r.inserted_at
    FROM current_ranked_results AS r WHERE r.website_id = websites.id
  )
  WHERE id IN (NEW.website_id, OLD.website_id);
END;

-- The added headline column is empty for every scan at upgrade time.
UPDATE websites SET latest_ranked_scan_id = NULL, latest_ranked_overall_score = NULL,
  latest_ranked_completed_at = NULL, latest_ranked_inserted_at = NULL
WHERE latest_ranked_scan_id IS NOT NULL;

-- Each website has at most one public unranked result. A pending scan keeps the previous result.
CREATE TABLE unranked_results (
  website_id TEXT PRIMARY KEY REFERENCES websites(id) ON DELETE CASCADE,
  scan_id TEXT NOT NULL,
  result_group TEXT NOT NULL CHECK (result_group IN ('not-measurable','incomplete','historical')),
  reason TEXT,
  methodology_version TEXT,
  completed_at INTEGER
) WITHOUT ROWID;
CREATE INDEX unranked_results_by_group ON unranked_results
  (result_group, completed_at DESC, scan_id DESC);

CREATE VIEW latest_unranked_results AS
SELECT website_id, id AS scan_id,
  CASE WHEN methodology_version IS NOT '2027-01' THEN 'historical'
    WHEN outcome = 'not_measurable' THEN 'not-measurable'
    ELSE 'incomplete' END AS result_group,
  reason, methodology_version, completed_at
FROM latest_completed_ranking_scans
WHERE methodology_version IS NOT '2027-01'
  OR (ranking_projection_version >= 3 AND outcome IN ('not_measurable', 'incomplete'));

INSERT INTO unranked_results SELECT * FROM latest_unranked_results;

-- Migration 0013 refreshes this website field on every change of the latest completed scan.
CREATE TRIGGER websites_refresh_unranked AFTER UPDATE OF latest_ranked_scan_id ON websites
BEGIN
  DELETE FROM unranked_results WHERE website_id = NEW.id;
  INSERT INTO unranked_results SELECT * FROM latest_unranked_results WHERE website_id = NEW.id;
END;

-- A category page counts at most one row per overall score in the selected industry.
CREATE TABLE ranking_category_counts (
  category TEXT NOT NULL, industry TEXT NOT NULL, score INTEGER NOT NULL,
  websites INTEGER NOT NULL CHECK (websites >= 0),
  PRIMARY KEY (category, industry, score)
) WITHOUT ROWID;

CREATE VIEW current_ranking_category_counts AS
SELECT category, industry, score, count(*) AS websites FROM (
  SELECT category, '' AS industry, overall_score AS score FROM ranked_category_scores
  UNION ALL
  SELECT category, industry, overall_score FROM ranked_category_scores
  WHERE industry IS NOT NULL AND industry <> ''
) GROUP BY category, industry, score;

CREATE TRIGGER ranking_category_counts_after_insert AFTER INSERT ON ranked_category_scores
BEGIN
  INSERT INTO ranking_category_counts (category, industry, score, websites)
  SELECT NEW.category, industry, NEW.overall_score, 1
  FROM (SELECT '' AS industry UNION SELECT NEW.industry) WHERE industry IS NOT NULL
  ON CONFLICT (category, industry, score) DO UPDATE SET websites = websites + 1;
END;

CREATE TRIGGER ranking_category_counts_after_delete AFTER DELETE ON ranked_category_scores
BEGIN
  UPDATE ranking_category_counts SET websites = websites - 1
  WHERE category = OLD.category AND score = OLD.overall_score
    AND industry IN ('', coalesce(OLD.industry, ''));
END;
