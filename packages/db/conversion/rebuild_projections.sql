-- Restore the public rankings after a bulk load. The load can bypass the scan triggers.
-- Run this file after conversion parity checks and before the ranking cutover.
-- Clear the imported ranks first. A count trigger can then add a rank without a stale count to subtract.
DELETE FROM ranking_category_counts;
DELETE FROM ranked_category_scores;
DELETE FROM ranking_score_counts;
UPDATE websites SET latest_ranked_scan_id = NULL, latest_ranked_overall_score = NULL,
  latest_ranked_completed_at = NULL, latest_ranked_inserted_at = NULL
WHERE latest_ranked_scan_id IS NOT NULL;

UPDATE websites
SET (latest_ranked_scan_id, latest_ranked_overall_score, latest_ranked_completed_at,
     latest_ranked_inserted_at) = (
  SELECT r.id, r.ranking_overall_score, r.completed_at, r.inserted_at
  FROM current_ranked_results AS r WHERE r.website_id = websites.id
);

DELETE FROM ranking_score_counts;
INSERT INTO ranking_score_counts (industry, score, websites)
SELECT industry, score, count(*)
FROM (
  SELECT '' AS industry, latest_ranked_overall_score AS score
  FROM websites
  WHERE latest_ranked_scan_id IS NOT NULL AND latest_ranked_overall_score IS NOT NULL
    AND latest_ranked_inserted_at IS NOT NULL
  UNION ALL
  SELECT category, latest_ranked_overall_score
  FROM websites
  WHERE latest_ranked_scan_id IS NOT NULL AND latest_ranked_overall_score IS NOT NULL
    AND latest_ranked_inserted_at IS NOT NULL AND category IS NOT NULL AND category <> ''
)
GROUP BY industry, score;

DELETE FROM ranking_category_counts;
DELETE FROM ranked_category_scores;
INSERT INTO ranked_category_scores (website_id, category, percentage, industry, overall_score,
  completed_at, scan_id, domain)
SELECT w.id, c.category,
  c.percentage,
  w.category, w.latest_ranked_overall_score, w.latest_ranked_completed_at,
  w.latest_ranked_scan_id, w.domain
FROM websites AS w
JOIN ranking_category_values AS c ON c.scan_id = w.latest_ranked_scan_id
WHERE w.latest_ranked_scan_id IS NOT NULL AND w.latest_ranked_overall_score IS NOT NULL
  AND w.latest_ranked_inserted_at IS NOT NULL;

DELETE FROM ranking_category_counts;
INSERT INTO ranking_category_counts SELECT * FROM current_ranking_category_counts;

DELETE FROM website_trigrams;
INSERT INTO website_trigrams (trigram, website_id)
SELECT DISTINCT substr(w.domain, p.position, 3), w.id
FROM websites AS w
JOIN trigram_positions AS p ON p.position <= length(w.domain) - 2;

DELETE FROM trigram_counts;
INSERT INTO trigram_counts (trigram, websites)
SELECT trigram, count(*) FROM website_trigrams GROUP BY trigram;

DELETE FROM unranked_results;
INSERT INTO unranked_results SELECT * FROM latest_unranked_results;
