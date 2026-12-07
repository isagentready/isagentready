-- Scan result page for a domain: the latest scan in any state, its categories
-- and its checkpoint rows. The page body (texts, evidence, public report)
-- comes from the R2 object `scans/<id>.json`.
-- Replaces: Scanning.get_latest_scan_by_domain/1, latest_scan_id_by_domain/1,
--   latest_scan_headline_by_domain/1 and the preload of categories and
--   checkpoints.
-- Index: websites_domain_index, scans_website_id_inserted_at_index,
--   scan_categories and scan_checkpoints primary keys.
-- Parameters: :domain, :scan_id.

-- name: latest_scan_by_domain
SELECT s.id, s.status, s.methodology_version, s.overall_score, s.letter_grade,
  s.ranking_overall_score, s.ranking_letter_grade, s.ranking_projection_version,
  s.error_message, s.started_at, s.completed_at, s.inserted_at, s.document_sha256,
  w.id AS website_id, w.domain, w.url, w.title, w.category
FROM websites AS w
JOIN scans AS s ON s.website_id = w.id
WHERE w.domain = :domain
ORDER BY s.inserted_at DESC, s.id DESC
LIMIT 1;

-- name: scan_categories
SELECT category, score, max_score, weight
FROM scan_categories
WHERE scan_id = :scan_id;

-- name: scan_checkpoints
SELECT checkpoint_id, category, status, score, max_score, reason_code, evidence_tier, score_role
FROM scan_checkpoints
WHERE scan_id = :scan_id;

-- name: public_scan
-- A completed scan by full id, only when it belongs to the domain.
-- Replaces: Scanning.get_public_scan/2 and public_scan_exists?/2.
SELECT s.id, s.status, s.completed_at, s.ranking_overall_score, s.ranking_letter_grade,
  s.document_sha256
FROM scans AS s
JOIN websites AS w ON w.id = s.website_id
WHERE s.id = :scan_id AND w.domain = :domain AND s.status = 'completed';
