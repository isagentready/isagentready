-- Score history of a domain on the scan page and in the API.
-- Replaces: Scanning.list_public_scan_history/2.
-- Index: websites_domain_index, scans_completed_by_website (added in 0013).
-- PostgreSQL sorts NULL first in a DESC order, SQLite sorts it last, so the
-- query says NULLS FIRST.
-- Parameters: :domain, :limit.

-- name: scan_history
SELECT s.id, s.methodology_version, s.completed_at, s.ranking_overall_score, s.ranking_letter_grade
FROM scans AS s
JOIN websites AS w ON w.id = s.website_id
WHERE w.domain = :domain AND s.status = 'completed'
ORDER BY s.completed_at DESC NULLS FIRST, s.id DESC
LIMIT :limit;
