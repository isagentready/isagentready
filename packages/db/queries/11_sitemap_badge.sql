-- Sitemap and readiness badge.
-- Parameters: :domain.

-- name: sitemap_domains
-- Replaces: Scanning.list_scanned_domains_for_sitemap/0 (INNER LATERAL JOIN).
-- SQLite has no LATERAL join. A correlated subquery picks the latest scan of
-- each seeded website. The outer filter keeps websites whose latest scan is
-- completed and has a ranking score and grade.
-- Index: websites_rank_nl_index, scans_website_id_inserted_at_index.
SELECT w.domain, s.completed_at
FROM websites AS w
JOIN scans AS s ON s.id = (
  SELECT x.id FROM scans AS x WHERE x.website_id = w.id ORDER BY x.inserted_at DESC, x.id DESC LIMIT 1
)
WHERE w.rank_nl IS NOT NULL AND w.latest_ranked_scan_id IS NOT NULL
  AND s.status = 'completed' AND s.ranking_overall_score IS NOT NULL
  AND s.ranking_letter_grade IS NOT NULL
ORDER BY w.rank_nl;

-- name: ranked_badge
-- Replaces: Scanning.get_ranked_badge/1.
-- Index: websites_domain_index, scans primary key.
SELECT w.domain, s.ranking_overall_score AS score, s.ranking_letter_grade AS grade
FROM websites AS w
JOIN scans AS s ON s.id = w.latest_ranked_scan_id AND s.website_id = w.id
WHERE w.domain = :domain AND w.latest_ranked_overall_score IS NOT NULL
  AND s.ranking_letter_grade IS NOT NULL;
