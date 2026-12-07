-- Compare page: the latest scan of two domains with their category scores.
-- Replaces: two calls of Scanning.get_latest_scan_by_domain/1 in CompareLive.
-- One statement serves both domains. The latest scan per website comes from a
-- correlated subquery, because SQLite has no DISTINCT ON and no LATERAL join.
-- Index: websites_domain_index, scans_website_id_inserted_at_index,
--   scan_categories primary key.
-- Parameters: :domain_a, :domain_b.

-- name: compare_latest
WITH latest AS (
  SELECT w.domain,
    (SELECT s.id FROM scans AS s WHERE s.website_id = w.id
     ORDER BY s.inserted_at DESC, s.id DESC LIMIT 1) AS scan_id
  FROM websites AS w
  WHERE w.domain IN (:domain_a, :domain_b)
)
SELECT l.domain, s.id, s.status, s.completed_at, s.ranking_overall_score, s.ranking_letter_grade,
  c.category, c.score, c.max_score, c.weight
FROM latest AS l
JOIN scans AS s ON s.id = l.scan_id
LEFT JOIN scan_categories AS c ON c.scan_id = s.id
ORDER BY l.domain, c.category;
