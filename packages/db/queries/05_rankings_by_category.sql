-- Rankings sorted by the score of one category.
-- Replaces: ranking_website_order/3 and rankings_order/3 with a category slug
--   (fragment "CASE WHEN ? > 0 THEN (?::float / ?::float) * 100 ELSE 0 END").
-- The cast to float becomes a multiplication by 100.0. The two expressions can
-- differ in the last bit of the double, but the sort order is the same for all
-- score and maximum pairs up to 150.
-- Index: websites_rankings_score_desc_index for the scan of ranked websites,
--   scan_categories primary key for the join. The sort runs over all ranked
--   websites, because no index holds the category percentage.
-- Parameters: :category, :per_page, :offset.

-- name: rankings_by_category_page
SELECT s.id, w.domain, s.completed_at, s.ranking_overall_score, s.ranking_letter_grade
FROM websites AS w
JOIN scans AS s ON s.id = w.latest_ranked_scan_id
LEFT JOIN scan_categories AS c ON c.scan_id = w.latest_ranked_scan_id AND c.category = :category
WHERE w.latest_ranked_scan_id IS NOT NULL
ORDER BY CASE WHEN c.max_score > 0 THEN c.score * 100.0 / c.max_score ELSE 0 END DESC,
  w.latest_ranked_overall_score DESC, w.latest_ranked_completed_at DESC,
  w.latest_ranked_scan_id DESC, w.domain
LIMIT :per_page OFFSET :offset;
