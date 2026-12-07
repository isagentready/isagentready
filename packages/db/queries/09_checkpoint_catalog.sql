-- Checkpoint catalog aggregates: the published benchmark rates of one checkpoint.
-- Replaces: CheckpointCatalog.Aggregate.load_rows/0, which reads the complete
--   `aggregate_snapshot` JSON of the latest published report and caches it in ETS.
-- D1 keeps the rates as a stored projection (benchmark_checkpoint_rates). The
-- publish batch writes it. A checkpoint page reads one narrow row.
-- Index: benchmark_reports_published_index, benchmark_checkpoint_rates primary key.
-- Parameters: :checkpoint_id, :report_id.

-- name: checkpoint_rates
SELECT r.version AS benchmark_version, x.denominator, x.pass_count, x.partial_count,
  x.fail_count, x.skip_count
FROM (
  SELECT id, version FROM benchmark_reports
  WHERE status = 'published'
  ORDER BY published_at DESC, id DESC
  LIMIT 1
) AS r
JOIN benchmark_checkpoint_rates AS x ON x.report_id = r.id AND x.checkpoint_id = :checkpoint_id;

-- name: checkpoint_rates_build
-- The projection rule. The publish batch runs this INSERT ... SELECT while the
-- report is `ready`, then sets the report to `published`. Experimental
-- checkpoints do not count, as in Benchmarks.scan_checkpoints/1.
SELECT o.report_id, c.checkpoint_id, count(*) AS denominator,
  sum(c.status = 'pass') AS pass_count, sum(c.status = 'partial') AS partial_count,
  sum(c.status = 'fail') AS fail_count, sum(c.status = 'skip') AS skip_count
FROM benchmark_observations AS o
JOIN scan_checkpoints AS c ON c.scan_id = o.scan_id
WHERE o.report_id = :report_id AND o.status = 'completed'
  AND (c.evidence_tier IS NULL OR c.evidence_tier <> 'experimental')
GROUP BY o.report_id, c.checkpoint_id;
