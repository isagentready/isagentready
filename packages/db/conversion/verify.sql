-- Run these checks after the data load, migration 0015 and the ranking rebuild.
-- Each check reports zero problems when the stored rows match the expected rows.

-- name: ranking_projection
-- Compare the public rank with the latest completed scan of each website.
SELECT 'ranking_projection' AS check_name, count(*) AS problems
FROM websites AS w
LEFT JOIN (
  SELECT website_id, id, methodology_version, ranking_overall_score, completed_at, inserted_at,
    ranking_projection_version, ranking_headline,
    row_number() OVER (PARTITION BY website_id ORDER BY completed_at DESC, inserted_at DESC, id DESC) AS rn
  FROM scans
  WHERE status = 'completed'
) AS r ON r.website_id = w.id AND r.rn = 1
  AND r.methodology_version = '2027-01' AND r.ranking_projection_version >= 3
  AND r.ranking_headline ->> 'status' = 'scored' AND r.ranking_overall_score IS NOT NULL
WHERE w.latest_ranked_scan_id IS NOT r.id
   OR w.latest_ranked_overall_score IS NOT r.ranking_overall_score
   OR w.latest_ranked_completed_at IS NOT r.completed_at
   OR w.latest_ranked_inserted_at IS NOT r.inserted_at;

-- name: completed_scans_have_categories
SELECT 'completed_scans_have_categories' AS check_name, count(*) AS problems
FROM scans AS s
WHERE s.status = 'completed'
  AND NOT EXISTS (SELECT 1 FROM scan_categories AS c WHERE c.scan_id = s.id);

-- name: rows_only_for_completed_scans
SELECT 'rows_only_for_completed_scans' AS check_name, count(*) AS problems
FROM scan_categories AS c
JOIN scans AS s ON s.id = c.scan_id
WHERE s.status <> 'completed';

-- name: foreign_keys
SELECT 'foreign_keys' AS check_name, count(*) AS problems FROM pragma_foreign_key_check;

-- name: ranking_score_counts
-- 0011: the ranked websites per industry and score, computed again. Each row
-- that is only in the projection or only in the computed counts is a problem.
SELECT 'ranking_score_counts' AS check_name, count(*) AS problems
FROM (
  WITH ranked(industry, score) AS (
    SELECT '', latest_ranked_overall_score FROM websites
    WHERE latest_ranked_scan_id IS NOT NULL AND latest_ranked_overall_score IS NOT NULL
      AND latest_ranked_inserted_at IS NOT NULL
    UNION ALL
    SELECT category, latest_ranked_overall_score FROM websites
    WHERE latest_ranked_scan_id IS NOT NULL AND latest_ranked_overall_score IS NOT NULL
      AND latest_ranked_inserted_at IS NOT NULL AND category IS NOT NULL AND category <> ''
  ),
  computed AS (SELECT industry, score, count(*) AS websites FROM ranked GROUP BY industry, score),
  stored AS (SELECT industry, score, websites FROM ranking_score_counts WHERE websites > 0)
  SELECT * FROM (SELECT * FROM stored EXCEPT SELECT * FROM computed)
  UNION ALL
  SELECT * FROM (SELECT * FROM computed EXCEPT SELECT * FROM stored)
);

-- name: ranking_category_counts
SELECT 'ranking_category_counts' AS check_name, count(*) AS problems FROM (
  WITH stored AS (SELECT * FROM ranking_category_counts WHERE websites > 0)
  SELECT * FROM (SELECT * FROM stored EXCEPT SELECT * FROM current_ranking_category_counts)
  UNION ALL
  SELECT * FROM (SELECT * FROM current_ranking_category_counts EXCEPT SELECT * FROM stored)
);

-- name: ranked_category_scores
-- 0011: one row per category of the ranked scan of each ranked website, with
-- the sort keys of the website. Each missing, extra or different row counts.
SELECT 'ranked_category_scores' AS check_name, count(*) AS problems
FROM (
  WITH computed AS (
    SELECT w.id AS website_id, c.category,
      c.percentage AS percentage,
      w.category AS industry, w.latest_ranked_overall_score AS overall_score,
      w.latest_ranked_completed_at AS completed_at, w.latest_ranked_scan_id AS scan_id, w.domain
    FROM websites AS w JOIN ranking_category_values AS c ON c.scan_id = w.latest_ranked_scan_id
    WHERE w.latest_ranked_scan_id IS NOT NULL AND w.latest_ranked_overall_score IS NOT NULL
      AND w.latest_ranked_inserted_at IS NOT NULL
  ),
  stored AS (
    SELECT website_id, category, percentage, industry, overall_score, completed_at, scan_id, domain
    FROM ranked_category_scores
  )
  SELECT * FROM (SELECT * FROM stored EXCEPT SELECT * FROM computed)
  UNION ALL
  SELECT * FROM (SELECT * FROM computed EXCEPT SELECT * FROM stored)
);

-- name: ranked_scans_have_every_category
-- Each ranked scan has the evidence categories. A headline category can have no score.
SELECT 'ranked_scans_have_every_category' AS check_name, count(*) AS problems
FROM websites AS w
WHERE w.latest_ranked_scan_id IS NOT NULL AND w.latest_ranked_overall_score IS NOT NULL
  AND w.latest_ranked_inserted_at IS NOT NULL
  AND (SELECT count(*) FROM ranked_category_scores AS r
       WHERE r.website_id = w.id AND r.category IN (SELECT DISTINCT category FROM scan_categories))
    <> (SELECT count(DISTINCT category) FROM scan_categories);

-- name: domain_trigrams
-- 0011: the trigrams of each domain and the number of websites per trigram.
SELECT 'domain_trigrams' AS check_name, count(*) AS problems
FROM (
  WITH computed AS (
    SELECT DISTINCT substr(w.domain, p.position, 3) AS trigram, w.id AS website_id
    FROM websites AS w JOIN trigram_positions AS p ON p.position <= length(w.domain) - 2
  ),
  stored AS (SELECT trigram, website_id FROM website_trigrams)
  SELECT * FROM (SELECT * FROM stored EXCEPT SELECT * FROM computed)
  UNION ALL
  SELECT * FROM (SELECT * FROM computed EXCEPT SELECT * FROM stored)
  UNION ALL
  SELECT t.trigram, NULL FROM trigram_counts AS t
  WHERE t.websites <> (SELECT count(*) FROM website_trigrams AS x WHERE x.trigram = t.trigram)
);

-- name: unranked_results
SELECT 'unranked_results' AS check_name, count(*) AS problems FROM (
  SELECT * FROM (SELECT * FROM unranked_results EXCEPT SELECT * FROM latest_unranked_results)
  UNION ALL
  SELECT * FROM (SELECT * FROM latest_unranked_results EXCEPT SELECT * FROM unranked_results)
);

-- name: earlier_methodology_ranks
-- Decision D5: the rankings restart under 2027-01. A website ranks only with a
-- scan of 2027-01; an earlier scan shows as a historical result instead.
SELECT 'earlier_methodology_ranks' AS check_name, count(*) AS problems
FROM websites AS w JOIN scans AS s ON s.id = w.latest_ranked_scan_id
WHERE s.methodology_version IS NOT '2027-01';

-- name: ranking_order
-- Not a check: the export of the public ranking order. After a conversion it
-- holds only websites with a scored scan of 2027-01 (decision D5).
SELECT w.domain, w.latest_ranked_overall_score
FROM websites AS w
WHERE w.latest_ranked_scan_id IS NOT NULL
ORDER BY w.latest_ranked_overall_score DESC, w.latest_ranked_completed_at DESC,
  w.latest_ranked_scan_id DESC, w.domain;
