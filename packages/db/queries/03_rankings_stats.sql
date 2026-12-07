-- Rankings headline numbers: total, average score, and the count per score color.
-- Replaces: Scanning.rankings_stats/1 (COUNT(*) FILTER (WHERE ...)).
-- FILTER becomes sum() over a boolean expression. SQLite also accepts FILTER on
-- aggregates, but sum() reads the same in both engines.
-- avg() returns a REAL. The application rounds it, as the Elixir code does.
-- Index: websites_rankings_score_desc_index (covering).
-- Parameters: :industry (the second statement only).

-- name: rankings_stats
SELECT count(*) AS total,
  avg(w.latest_ranked_overall_score) AS avg_score,
  sum(w.latest_ranked_overall_score >= 70) AS green,
  sum(w.latest_ranked_overall_score >= 40 AND w.latest_ranked_overall_score < 70) AS orange,
  sum(w.latest_ranked_overall_score < 40) AS red
FROM websites AS w
WHERE w.latest_ranked_scan_id IS NOT NULL;

-- name: rankings_stats_industry
SELECT count(*) AS total,
  avg(w.latest_ranked_overall_score) AS avg_score,
  sum(w.latest_ranked_overall_score >= 70) AS green,
  sum(w.latest_ranked_overall_score >= 40 AND w.latest_ranked_overall_score < 70) AS orange,
  sum(w.latest_ranked_overall_score < 40) AS red
FROM websites AS w
WHERE w.latest_ranked_scan_id IS NOT NULL AND w.category = :industry;
