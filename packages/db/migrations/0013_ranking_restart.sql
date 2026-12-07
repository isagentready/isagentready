-- Only the newest completed scan can represent a website in the rankings.
-- Keep earlier scans intact for their reports and for conversion checks.
CREATE INDEX scans_completed_by_website ON scans
  (website_id, completed_at DESC, inserted_at DESC, id DESC) WHERE status = 'completed';

CREATE VIEW current_ranked_results AS
SELECT w.id AS website_id, s.id, s.ranking_overall_score, s.completed_at, s.inserted_at
FROM websites AS w
JOIN scans AS s ON s.id = (
  SELECT latest.id FROM scans AS latest
  WHERE latest.website_id = w.id AND latest.status = 'completed'
  ORDER BY latest.completed_at DESC, latest.inserted_at DESC, latest.id DESC
  LIMIT 1
)
WHERE s.methodology_version = '2027-01' AND s.ranking_overall_score IS NOT NULL;

DROP TRIGGER scans_latest_ranked_after_insert;
CREATE TRIGGER scans_latest_ranked_after_insert AFTER INSERT ON scans
WHEN NEW.status = 'completed'
BEGIN
  UPDATE websites
  SET (latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_completed_at,
       latest_ranked_inserted_at) = (
    SELECT r.id, r.ranking_overall_score, r.completed_at, r.inserted_at
    FROM current_ranked_results AS r WHERE r.website_id = websites.id
  )
  WHERE id = NEW.website_id;
END;

DROP TRIGGER scans_latest_ranked_after_update;
CREATE TRIGGER scans_latest_ranked_after_update AFTER UPDATE ON scans
WHEN (NEW.status = 'completed' OR OLD.status = 'completed') AND
  (OLD.status IS NOT NEW.status OR OLD.website_id IS NOT NEW.website_id
   OR OLD.methodology_version IS NOT NEW.methodology_version
   OR OLD.ranking_overall_score IS NOT NEW.ranking_overall_score
   OR OLD.completed_at IS NOT NEW.completed_at OR OLD.inserted_at IS NOT NEW.inserted_at)
BEGIN
  UPDATE websites
  SET (latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_completed_at,
       latest_ranked_inserted_at) = (
    SELECT r.id, r.ranking_overall_score, r.completed_at, r.inserted_at
    FROM current_ranked_results AS r WHERE r.website_id = websites.id
  )
  WHERE id IN (NEW.website_id, OLD.website_id);
END;

DROP TRIGGER scans_latest_ranked_after_delete;
CREATE TRIGGER scans_latest_ranked_after_delete AFTER DELETE ON scans
WHEN OLD.status = 'completed'
BEGIN
  UPDATE websites
  SET (latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_completed_at,
       latest_ranked_inserted_at) = (
    SELECT r.id, r.ranking_overall_score, r.completed_at, r.inserted_at
    FROM current_ranked_results AS r WHERE r.website_id = websites.id
  )
  WHERE id = OLD.website_id;
END;

UPDATE websites
SET (latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_completed_at,
     latest_ranked_inserted_at) = (
  SELECT r.id, r.ranking_overall_score, r.completed_at, r.inserted_at
  FROM current_ranked_results AS r WHERE r.website_id = websites.id
);
