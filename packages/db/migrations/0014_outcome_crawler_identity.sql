-- Converted aggregates retain their original counts and an unknown identity.
ALTER TABLE outcome_daily_metrics ADD COLUMN crawler_identity TEXT;
DROP INDEX outcome_daily_metrics_full_dimension_index;
CREATE UNIQUE INDEX outcome_daily_metrics_full_dimension_index ON outcome_daily_metrics (
  import_batch_id, date, metric_key, ifnull(provider, ''), ifnull(product, ''), ifnull(crawler_identity, ''),
  ifnull(classifier_version, ''), ifnull(crawler_source_snapshot_id, ''), evidence_kind,
  ifnull(status_class, 0)
);
