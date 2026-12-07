-- Monitoring dashboard of one monitored site.
-- Replaces: Monitoring.DashboardSnapshot.fetch/2 (load_site, load_policy, load_runs,
--   load_events, load_alerts, load_deliveries) and Accounts.latest_runs_by_site/1.
-- The alert and delivery lists take their ids as one JSON array parameter, so
-- a list of 200 ids does not reach the limit of 100 bound parameters.
-- Parameters: :site_id, :runs_limit, :events_limit, :run_ids, :event_keys,
--   :alerts_limit, :alert_ids, :site_ids.

-- name: dashboard_site
-- Index: monitored_sites primary key, websites primary key, an index of
--   monitoring_channels that starts with monitored_site_id.
SELECT m.id, m.status, m.schedule, m.next_run_at, m.current_policy_version, m.locale,
  m.ownership_expires_at, w.domain, w.url,
  ch.id AS channel_id, ch.kind, ch.target, ch.status AS channel_status, ch.verified_at
FROM monitored_sites AS m
JOIN websites AS w ON w.id = m.website_id
LEFT JOIN monitoring_channels AS ch ON ch.monitored_site_id = m.id
WHERE m.id = :site_id
ORDER BY ch.inserted_at, ch.id;

-- name: dashboard_policy
-- Index: monitoring_policies_monitored_site_id_version_index.
SELECT p.*
FROM monitoring_policies AS p
JOIN monitored_sites AS m ON m.id = p.monitored_site_id AND p.version = m.current_policy_version
WHERE m.id = :site_id
LIMIT 1;

-- name: dashboard_runs
-- Index: monitoring_runs_history_index.
SELECT id, scan_id, scheduled_for, status, conclusion, severity, methodology_changed, result,
  evaluated_at, inserted_at
FROM monitoring_runs
WHERE monitored_site_id = :site_id
ORDER BY inserted_at DESC, id DESC
LIMIT :runs_limit;

-- name: dashboard_events
-- Index: monitoring_events_timeline_index.
SELECT id, kind, event_key, data, occurred_at
FROM monitoring_events
WHERE monitored_site_id = :site_id
ORDER BY occurred_at DESC, inserted_at DESC, id DESC
LIMIT :events_limit;

-- name: dashboard_alerts
-- The OR of two lists in the Elixir query becomes UNION ALL, so that each part
-- uses its own index. The two parts cannot return the same row, because
-- `kind` separates them.
-- Index: monitoring_alerts_run_edge_index, monitoring_alerts_event_key_index. With
-- 12 alerts (production) the planner scans the table. With 20 000 alerts it uses
-- both indexes (measured).
SELECT id, run_id, kind, event_key, payload, inserted_at
FROM (
  SELECT a.* FROM monitoring_alerts AS a
  WHERE a.run_id IN (SELECT value FROM json_each(:run_ids)) AND a.kind <> 'ownership_lost'
  UNION ALL
  SELECT a.* FROM monitoring_alerts AS a
  WHERE a.event_key IN (SELECT value FROM json_each(:event_keys)) AND a.kind = 'ownership_lost'
)
ORDER BY inserted_at DESC, id DESC
LIMIT :alerts_limit;

-- name: dashboard_deliveries
-- Index: monitoring_deliveries_alert_id_channel_id_index.
SELECT d.id, d.alert_id, d.status, d.attempts, d.delivered_at, ch.kind, ch.target
FROM monitoring_deliveries AS d
JOIN monitoring_channels AS ch ON ch.id = d.channel_id
WHERE d.alert_id IN (SELECT value FROM json_each(:alert_ids))
ORDER BY d.inserted_at DESC, d.id DESC;

-- name: workspace_latest_runs
-- Replaces DISTINCT ON (monitored_site_id) with a window function.
-- Index: monitoring_runs_history_index.
SELECT id, monitored_site_id, status, conclusion, severity, methodology_changed, evaluated_at,
  inserted_at
FROM (
  SELECT r.*, row_number() OVER (
    PARTITION BY r.monitored_site_id ORDER BY r.inserted_at DESC, r.id DESC) AS rn
  FROM monitoring_runs AS r
  WHERE r.monitored_site_id IN (SELECT value FROM json_each(:site_ids))
)
WHERE rn = 1;
