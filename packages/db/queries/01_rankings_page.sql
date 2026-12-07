-- Public rankings page: one page of ranked websites, with the total for the pager.
-- Replaces: Scanning.list_ranking_summaries/1 and Scanning.list_rankings/1
--   (ranking_websites_query, ranking_website_page_ids, ranked_scan_page_query).
-- Index: websites_rankings_score_desc_index (order and partial filter), scans primary key.
-- Parameters: :per_page, :offset. The application adds each filter only when the
-- request has it. This file shows the default sort without filters.

-- name: rankings_total
SELECT count(*) AS total
FROM websites AS w
WHERE w.latest_ranked_scan_id IS NOT NULL;

-- name: rankings_page
SELECT s.id, w.domain, s.methodology_version, s.completed_at, s.ranking_overall_score,
  s.ranking_letter_grade, s.ranking_profile_results
FROM websites AS w
JOIN scans AS s ON s.id = w.latest_ranked_scan_id
WHERE w.latest_ranked_scan_id IS NOT NULL
ORDER BY w.latest_ranked_overall_score DESC, w.latest_ranked_completed_at DESC,
  w.latest_ranked_scan_id DESC, w.domain
LIMIT :per_page OFFSET :offset;
