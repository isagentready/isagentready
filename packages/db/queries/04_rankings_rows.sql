-- Category scores and the 4 most important checkpoints per category for one
-- rankings page (home page and rankings rows).
-- Replaces: Scanning.ranking_categories_by_scan/1 (window function row_number()).
-- SQLite supports the same window function. The list of scan ids is one JSON
-- array parameter, so a page of any size uses 1 bound parameter, not 1 per id.
-- The checkpoint name is not in D1. The application takes it from the checkpoint
-- catalog by `checkpoint_id`.
-- Index: scan_categories primary key, scan_checkpoints primary key.
-- Parameters: :scan_ids (JSON array of scan ids, 25 per page).

-- name: rankings_rows_categories
WITH page(scan_id) AS (SELECT value FROM json_each(:scan_ids)),
ranked AS (
  SELECT c.scan_id, c.category, c.checkpoint_id, c.status, c.score, c.max_score,
    row_number() OVER (
      PARTITION BY c.scan_id, c.category
      ORDER BY CASE c.status WHEN 'fail' THEN 0 WHEN 'partial' THEN 1 WHEN 'pass' THEN 2 ELSE 3 END,
        c.max_score DESC, c.checkpoint_id
    ) AS priority
  FROM scan_checkpoints AS c
  WHERE c.scan_id IN (SELECT scan_id FROM page)
)
SELECT cat.scan_id, cat.category, cat.score, cat.max_score, cat.weight,
  r.checkpoint_id, r.status AS checkpoint_status, r.score AS checkpoint_score,
  r.max_score AS checkpoint_max_score
FROM scan_categories AS cat
LEFT JOIN ranked AS r ON r.scan_id = cat.scan_id AND r.category = cat.category AND r.priority <= 4
WHERE cat.scan_id IN (SELECT scan_id FROM page)
ORDER BY cat.scan_id, cat.category, r.priority;
