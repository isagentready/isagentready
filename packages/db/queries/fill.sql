-- Synthetic data at production row counts (measured on 2026-12-02).
--
-- The script is deterministic and contains no production data. It runs in the
-- sqlite3 shell and in local D1 (`tooling/d1/local.ts`). Load
-- migrations/0001_initial.sql first.
--
-- Target counts:
--   websites 5 336 (5 137 ranked, 2 130 with an industry, 1 120 with rank_nl)
--   scans 15 374 (14 599 completed, 775 failed, 546 completed without a score)
--   scan_categories 72 995, scan_checkpoints 825 052
--   leads 141, report_requests 203, reports 183
--   monitoring: 4 sites, 4 policies, 187 runs, 12 alerts, 4 channels,
--   12 deliveries, 17 events, 5 sessions
--   benchmark: 1 published report with 500 observations and 89 checkpoint rates
--
-- UUID values are `<table code>-0000-4000-8000-<row number>` in hex.
-- Timestamps start at 2026-03-01T00:00:00Z (1772323200000 ms).

-- Websites --------------------------------------------------------------------

INSERT INTO websites (id, url, domain, title, description, og_image, language, rank_nl, category,
  last_scanned_at, inserted_at, updated_at)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5336),
industries(k, name) AS (VALUES
  (0, 'Tech'), (1, 'Other'), (2, 'E-commerce'), (3, 'Health'), (4, 'News'), (5, 'Education'),
  (6, 'Travel'), (7, 'Entertainment'), (8, 'Government'), (9, 'Finance'), (10, 'Real Estate'),
  (11, 'Food'), (12, 'Insurance'), (13, 'Sports'), (14, 'Jobs'), (15, 'Culture'),
  (16, 'Utilities'), (17, 'Energy'), (18, 'Telecom'), (19, 'Logistics'), (20, 'Weather'))
SELECT
  printf('00000001-0000-4000-8000-%012x', i),
  printf('https://www.site%d.example/', i),
  printf('site%d.example', i),
  printf('Site %d: a website about subject %d', i, i % 97),
  substr('This synthetic description has the length of a typical meta description on a ranked website. It repeats to fill the column with realistic text.', 1, 60 + (i % 90)),
  CASE WHEN i % 3 = 0 THEN printf('https://www.site%d.example/og.png', i) END,
  NULL,
  CASE WHEN i <= 1120 THEN i END,
  CASE WHEN i % 5 < 2 THEN (SELECT name FROM industries WHERE k = (i * 7) % 21) END,
  1772323200000 + i * 4000000,
  1772323200000 + i * 4000000,
  1772323200000 + i * 4000000
FROM n;

-- Scans -----------------------------------------------------------------------
-- Scan i belongs to website i for i <= 5336. Later scans go to websites 1..600.
-- Websites 5138..5336 have only a failed scan, so 5 137 websites are ranked.

INSERT INTO scans (id, website_id, lead_id, status, methodology_version, overall_score, letter_grade,
  stable_core_score, scan_duration_ms, error_message, started_at, completed_at, inserted_at,
  updated_at, ranking_overall_score, ranking_letter_grade, ranking_projection_version,
  ranking_profile_results, ranking_v1_profile_results, document_sha256)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 15374),
s AS (
  SELECT i,
    CASE WHEN i <= 5336 THEN i ELSE 1 + ((i * i) % 600) END AS w,
    CASE
      WHEN i BETWEEN 5138 AND 5336 THEN 'failed'
      WHEN i > 5336 AND (i * 7) % 1000 < 57 THEN 'failed'
      ELSE 'completed'
    END AS status,
    CASE WHEN i > 5336 AND (i * 7) % 1000 >= 57 AND (i * 3) % 1000 < 54 THEN 1 ELSE 0 END AS unscored,
    (i * 37) % 101 AS score,
    1772323200000 + i * 1550000 AS t0
  FROM n
)
SELECT
  printf('00000002-0000-4000-8000-%012x', i),
  printf('00000001-0000-4000-8000-%012x', w),
  NULL,
  status,
  CASE WHEN i % 2 = 0 THEN '2026-10-30' END,
  CASE WHEN status = 'completed' AND unscored = 0 THEN score END,
  CASE WHEN status = 'completed' AND unscored = 0 THEN
    CASE WHEN score >= 95 THEN 'A+' WHEN score >= 80 THEN 'A' WHEN score >= 70 THEN 'B'
         WHEN score >= 40 THEN 'C' WHEN score >= 20 THEN 'D' ELSE 'F' END END,
  CASE WHEN status = 'completed' AND unscored = 0 AND i % 2 = 0 THEN score END,
  10000 + (i % 50000),
  CASE WHEN status = 'failed' THEN 'Scan failed: the site did not answer within the time limit.' END,
  t0 + 1000,
  t0 + 11000 + (i % 50000),
  t0,
  t0 + 11000 + (i % 50000),
  CASE WHEN status = 'completed' AND unscored = 0 THEN score END,
  CASE WHEN status = 'completed' AND unscored = 0 THEN
    CASE WHEN score >= 95 THEN 'A+' WHEN score >= 80 THEN 'A' WHEN score >= 70 THEN 'B'
         WHEN score >= 40 THEN 'C' WHEN score >= 20 THEN 'D' ELSE 'F' END END,
  CASE WHEN status = 'completed' THEN 2 END,
  CASE WHEN status = 'completed' AND unscored = 0 THEN json_object(
    'agentic_commerce', json_object('grade', NULL, 'score', NULL, 'applicable', json('false'), 'completeness', 'not_applicable'),
    'api_tool_readiness', json_object('grade', 'F', 'score', score % 30, 'applicable', json('true'), 'completeness', 'complete'),
    'ai_search_visibility', json_object('grade', 'B', 'score', score, 'applicable', json('true'), 'completeness', 'complete'),
    'browser_agent_usability', json_object('grade', 'C', 'score', (score + 11) % 101, 'applicable', json('true'), 'completeness', 'complete')) END,
  CASE WHEN status = 'completed' AND unscored = 0 THEN json_object(
    'api_tool_readiness', json_object('grade', 'F', 'score', score % 30),
    'ai_search_visibility', json_object('grade', 'B', 'score', score),
    'browser_agent_usability', json_object('grade', 'C', 'score', (score + 11) % 101)) END,
  CASE WHEN status = 'completed' THEN CAST(printf('%032d', i) AS BLOB) END
FROM s;

-- Categories: 5 per completed scan ---------------------------------------------

INSERT INTO scan_categories (scan_id, category, score, max_score, weight)
WITH cats(k, category, weight, max_score) AS (VALUES
  (0, 'discovery', 30, 100), (1, 'structured_data', 20, 80), (2, 'semantics', 20, 90),
  (3, 'agent_protocols', 15, 120), (4, 'security', 15, 70))
SELECT s.id, c.category, (s.rowid * 13 + c.k * 29) % (c.max_score + 1),
  c.max_score, c.weight
FROM scans AS s CROSS JOIN cats AS c
WHERE s.status = 'completed';

-- Checkpoints: 56 or 57 per completed scan, 89 checkpoint ids in total ----------
-- The checkpoint catalog below has 89 ids. A scan uses the first 56 or 57.

INSERT INTO scan_checkpoints (scan_id, checkpoint_id, category, status, score, max_score,
  reason_code, evidence_tier, score_role)
WITH RECURSIVE ord(o) AS (SELECT 1 UNION ALL SELECT o + 1 FROM ord WHERE o < 89),
catalog AS (
  SELECT o,
    CASE
      WHEN o <= 15 THEN 'discovery'
      WHEN o <= 23 THEN 'structured_data'
      WHEN o <= 37 THEN 'semantics'
      WHEN o <= 65 THEN 'agent_protocols'
      WHEN o <= 77 THEN 'security'
      ELSE 'discovery'
    END AS category,
    CASE
      WHEN o <= 15 THEN printf('1.%d', o)
      WHEN o <= 23 THEN printf('2.%d', o - 15)
      WHEN o <= 37 THEN printf('3.%d', o - 23)
      WHEN o <= 65 THEN printf('4.%d', o - 37)
      WHEN o <= 77 THEN printf('5.%d', o - 65)
      ELSE printf('1.%d', o - 62)
    END AS checkpoint_id,
    CASE (o % 5) WHEN 0 THEN 'emerging' WHEN 1 THEN 'experimental' WHEN 4 THEN 'supported'
      ELSE 'standard' END AS evidence_tier,
    CASE (o % 5) WHEN 0 THEN 'bonus' WHEN 1 THEN 'informational' ELSE 'core' END AS score_role,
    2 + (o % 9) AS max_score
  FROM ord
),
scored AS (
  SELECT s.id, s.rowid AS n, CASE WHEN s.rowid % 2 = 0 THEN 57 ELSE 56 END AS cp_count
  FROM scans AS s WHERE s.status = 'completed'
),
rows AS (
  SELECT sc.id AS scan_id, c.checkpoint_id, c.category, c.evidence_tier, c.score_role, c.max_score,
    (sc.n * 7 + c.o * 13) % 100 AS r
  FROM scored AS sc JOIN catalog AS c ON (c.o + sc.n) % 89 < sc.cp_count
)
SELECT scan_id, checkpoint_id, category,
  CASE WHEN r < 34 THEN 'fail' WHEN r < 41 THEN 'partial' WHEN r < 79 THEN 'pass' ELSE 'skip' END,
  CASE WHEN r < 34 THEN 0 WHEN r < 41 THEN max_score / 2 WHEN r < 79 THEN max_score ELSE 0 END,
  max_score,
  CASE WHEN r < 6 THEN 'missing_resource' WHEN r BETWEEN 34 AND 36 THEN 'partial_coverage' END,
  evidence_tier, score_role
FROM rows;

-- Leads, report requests, reports ------------------------------------------------

INSERT INTO leads (id, email, company_name, source, email_verified_at, unsubscribed_at, inserted_at, updated_at)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 141)
SELECT printf('00000003-0000-4000-8000-%012x', i), printf('person%d@mail.example', i),
  CASE WHEN i % 2 = 0 THEN printf('Company %d', i) END, 'isagentready',
  1772323200000 + i * 60000000, NULL, 1772323200000 + i * 60000000, 1772323200000 + i * 60000000
FROM n;

INSERT INTO report_requests (id, scan_id, lead_id, locale, status, inserted_at, updated_at)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 203)
SELECT printf('00000004-0000-4000-8000-%012x', i), printf('00000002-0000-4000-8000-%012x', i * 70),
  printf('00000003-0000-4000-8000-%012x', 1 + (i % 141)), CASE WHEN i % 4 = 0 THEN 'nl' ELSE 'en' END,
  CASE WHEN i <= 183 THEN 'completed' ELSE 'pending' END,
  1772323200000 + i * 70 * 1550000, 1772323200000 + i * 70 * 1550000
FROM n;

INSERT INTO reports (id, scan_id, lead_id, file_path, file_size_bytes, download_count, inserted_at, updated_at)
SELECT printf('00000005-0000-4000-8000-%s', substr(id, 25)), scan_id, lead_id,
  printf('reports/%s.pdf', scan_id), 250000, 1, inserted_at, updated_at
FROM report_requests WHERE status = 'completed';

-- Monitoring ------------------------------------------------------------------------

INSERT INTO monitored_sites (id, website_id, status, management_token_digest, ownership_token_version,
  ownership_method, ownership_challenge, challenge_expires_at, ownership_verified_at, ownership_checked_at,
  ownership_expires_at, ownership_failure_count, schedule, next_run_at, deferred_scheduled_for,
  current_policy_version, locale, access_email, access_email_digest, inserted_at, updated_at)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4)
SELECT printf('00000008-0000-4000-8000-%012x', i), printf('00000001-0000-4000-8000-%012x', i),
  'verified', CAST(printf('%032d', 1000 + i) AS BLOB), 1, 'file', printf('challenge-%d', i), NULL,
  1772323200000, 1796000000000, 1800000000000, 0, 'daily', 1796200000000 + i * 1000, NULL, 1, 'en',
  NULL, NULL, 1772323200000, 1796000000000
FROM n;

INSERT INTO monitoring_policies (id, monitored_site_id, version, request_id, schema_version,
  methodology_version, profile, baseline_scan_id, required_checks, exceptions, inserted_at, updated_at)
SELECT printf('00000009-0000-4000-8000-%s', substr(id, 25)), id, 1,
  printf('0000000a-0000-4000-8000-%s', substr(id, 25)), '1', '2026-10-30', 'ai_search_visibility',
  printf('00000002-0000-4000-8000-%s', substr(website_id, 25)), '["1.1","1.2","2.1"]', '[]',
  1772323200000, 1772323200000
FROM monitored_sites;

INSERT INTO monitoring_runs (id, monitored_site_id, scan_id, policy_id, baseline_scan_id, scheduled_for,
  status, conclusion, severity, methodology_changed, result, evaluated_at, inserted_at, updated_at)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 187)
SELECT printf('0000000b-0000-4000-8000-%012x', i), printf('00000008-0000-4000-8000-%012x', 1 + (i % 4)),
  printf('00000002-0000-4000-8000-%012x', 5336 + i * 40),
  printf('00000009-0000-4000-8000-%012x', 1 + (i % 4)),
  printf('00000002-0000-4000-8000-%012x', 1 + (i % 4)),
  1790000000000 + i * 86400000, 'evaluated', 'success', 'none', 0,
  json_object('checks', json_array(json_object('id', '1.1', 'status', 'pass')),
    'summary', substr(hex(zeroblob(2900)), 1, 5800)),
  1790000000000 + i * 86400000 + 60000, 1790000000000 + i * 86400000,
  1790000000000 + i * 86400000 + 60000
FROM n;

INSERT INTO monitoring_alerts (id, run_id, kind, event_key, payload, inserted_at, updated_at)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 12)
SELECT printf('0000000c-0000-4000-8000-%012x', i), printf('0000000b-0000-4000-8000-%012x', 175 + i),
  CASE WHEN i % 2 = 0 THEN 'regression' ELSE 'recovery' END, printf('alert-%d', i),
  json_object('summary', substr(hex(zeroblob(1000)), 1, 2000)),
  1790000000000 + (175 + i) * 86400000, 1790000000000 + (175 + i) * 86400000
FROM n;

INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, status, secret_version,
  access_managed, verified_at, inserted_at, updated_at)
SELECT printf('0000000d-0000-4000-8000-%s', substr(id, 25)), id,
  printf('0000000e-0000-4000-8000-%s', substr(id, 25)), 'email', printf('owner%s@mail.example', substr(id, 25)),
  'verified', 1, 1, 1772323200000, 1772323200000, 1772323200000
FROM monitored_sites;

INSERT INTO monitoring_deliveries (id, alert_id, channel_id, status, attempts, last_error, delivered_at,
  inserted_at, updated_at)
SELECT printf('0000000f-0000-4000-8000-%s', substr(a.id, 25)), a.id, c.id, 'delivered', 1, NULL,
  a.inserted_at + 5000, a.inserted_at, a.inserted_at + 5000
FROM monitoring_alerts AS a
JOIN monitoring_runs AS r ON r.id = a.run_id
JOIN monitoring_channels AS c ON c.monitored_site_id = r.monitored_site_id;

INSERT INTO monitoring_events (id, monitored_site_id, kind, event_key, data, occurred_at, inserted_at)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 17)
SELECT printf('00000010-0000-4000-8000-%012x', i), printf('00000008-0000-4000-8000-%012x', 1 + (i % 4)),
  CASE WHEN i % 3 = 0 THEN 'schedule_updated' WHEN i % 3 = 1 THEN 'ownership_verified' ELSE 'baseline_updated' END,
  printf('event-%d', i), json_object('schedule', 'daily'),
  1772323200000 + i * 86400000, 1772323200000 + i * 86400000
FROM n;

INSERT INTO monitoring_browser_sessions (id, pending_setup_id, monitored_site_id, account_id, email_digest,
  token_digest, authenticated_at, last_used_at, idle_expires_at, expires_at, revoked_at, inserted_at, updated_at)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5)
SELECT printf('00000011-0000-4000-8000-%012x', i), NULL, printf('00000008-0000-4000-8000-%012x', 1 + (i % 4)),
  NULL, CAST(printf('%032d', 2000 + i) AS BLOB), CAST(printf('%032d', 3000 + i) AS BLOB),
  1796000000000, 1796000000000, 1796100000000, 1797000000000, NULL, 1796000000000, 1796000000000
FROM n;

-- Benchmark -------------------------------------------------------------------------
-- One published report. The cohort is the first 500 ranked websites.

INSERT INTO benchmark_cohorts (id, version, schema_version, selection_cutoff, cohort_seed,
  selection_algorithm_version, definition, frame_counts, limitations, total_entries, locked_at,
  inserted_at, updated_at)
VALUES ('00000012-0000-4000-8000-000000000001', '2026-q4', '1', 1795000000000, 'seed', '1',
  '{"strata":"industry"}', '{"total":500}', '[]', 500, NULL, 1795000000000, 1795000000000);

INSERT INTO benchmark_cohort_entries (id, cohort_id, website_id, frozen_domain, frozen_industry, ordinal,
  selection_hash, inserted_at, updated_at)
SELECT printf('00000013-0000-4000-8000-%s', substr(w.id, 25)), '00000012-0000-4000-8000-000000000001',
  w.id, w.domain, ifnull(w.category, 'Other'), ROW_NUMBER() OVER (ORDER BY w.id),
  printf('%064d', w.rowid), 1795000000000, 1795000000000
FROM websites AS w WHERE w.latest_ranked_scan_id IS NOT NULL ORDER BY w.id LIMIT 500;

UPDATE benchmark_cohorts SET locked_at = 1795000000001 WHERE id = '00000012-0000-4000-8000-000000000001';

INSERT INTO benchmark_reports (id, cohort_id, version, methodology_version, profile, analysis_version,
  intended_rescan_at, status, aggregate_snapshot, published_at, inserted_at, updated_at)
VALUES ('00000014-0000-4000-8000-000000000001', '00000012-0000-4000-8000-000000000001', '2026-q4',
  '2026-10-30', 'ai_search_visibility', '1', 1795500000000, 'collecting', NULL, NULL,
  1795000000000, 1795000000000);

INSERT INTO benchmark_observations (id, report_id, cohort_entry_id, scan_id, status, reason_code,
  inserted_at, updated_at)
SELECT printf('00000015-0000-4000-8000-%s', substr(e.id, 25)), '00000014-0000-4000-8000-000000000001',
  e.id, w.latest_ranked_scan_id, 'completed', NULL, 1795500000000, 1795500000000
FROM benchmark_cohort_entries AS e JOIN websites AS w ON w.id = e.website_id;

UPDATE benchmark_reports SET status = 'ready', aggregate_snapshot = '{"stable_checkpoints":{}}'
WHERE id = '00000014-0000-4000-8000-000000000001';

-- The publish batch: rates first, then the status change.
INSERT INTO benchmark_checkpoint_rates (report_id, checkpoint_id, denominator, pass_count, partial_count,
  fail_count, skip_count)
SELECT o.report_id, c.checkpoint_id, count(*),
  sum(c.status = 'pass'), sum(c.status = 'partial'), sum(c.status = 'fail'), sum(c.status = 'skip')
FROM benchmark_observations AS o
JOIN scan_checkpoints AS c ON c.scan_id = o.scan_id
WHERE o.report_id = '00000014-0000-4000-8000-000000000001' AND o.status = 'completed'
  AND (c.evidence_tier IS NULL OR c.evidence_tier <> 'experimental')
GROUP BY o.report_id, c.checkpoint_id;

UPDATE benchmark_reports SET status = 'published', published_at = 1795600000000
WHERE id = '00000014-0000-4000-8000-000000000001';

ANALYZE;
