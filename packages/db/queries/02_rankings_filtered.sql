-- Public rankings page with all filters: domain search, grade range, industry, rank_nl.
-- Replaces: rankings_filter_search (ILIKE), rankings_filter_grade_range,
--   rankings_filter_industry, rankings_filter_rank_nl in Scanning.
-- ILIKE becomes LIKE. SQLite LIKE ignores ASCII case, and stored domains are lower case.
-- The application escapes `%`, `_` and `\` in the search term.
-- Parameters: :search_pattern (for example '%site12%'), :industry, :min_score, :max_score,
--   :per_page, :offset.

-- name: rankings_filtered_total
SELECT count(*) AS total
FROM websites AS w
WHERE w.latest_ranked_scan_id IS NOT NULL
  AND w.domain LIKE :search_pattern ESCAPE '\'
  AND w.latest_ranked_overall_score BETWEEN :min_score AND :max_score
  AND w.category = :industry
  AND w.rank_nl IS NOT NULL;

-- name: rankings_filtered_page
SELECT s.id, w.domain, s.methodology_version, s.completed_at, s.ranking_overall_score,
  s.ranking_letter_grade, s.ranking_profile_results
FROM websites AS w
JOIN scans AS s ON s.id = w.latest_ranked_scan_id
WHERE w.latest_ranked_scan_id IS NOT NULL
  AND w.domain LIKE :search_pattern ESCAPE '\'
  AND w.latest_ranked_overall_score BETWEEN :min_score AND :max_score
  AND w.category = :industry
  AND w.rank_nl IS NOT NULL
ORDER BY w.latest_ranked_overall_score DESC, w.latest_ranked_completed_at DESC,
  w.latest_ranked_scan_id DESC, w.domain
LIMIT :per_page OFFSET :offset;

-- name: rankings_industry_page
-- The industry filter alone.
SELECT s.id, w.domain, s.completed_at, s.ranking_overall_score, s.ranking_letter_grade
FROM websites AS w
JOIN scans AS s ON s.id = w.latest_ranked_scan_id
WHERE w.latest_ranked_scan_id IS NOT NULL AND w.category = :industry
ORDER BY w.latest_ranked_overall_score DESC, w.latest_ranked_completed_at DESC,
  w.latest_ranked_scan_id DESC, w.domain
LIMIT :per_page OFFSET :offset;
