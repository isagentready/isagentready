/** Rows and snapshots for the dashboard tests. */
import type {
  MonitoredSiteRow,
  MonitoringAlertRow,
  MonitoringChannelRow,
  MonitoringDeliveryRow,
  MonitoringRunRow,
} from "@isagentready/db/Rows";
import type { DashboardSnapshot } from "../src/Dashboard.ts";

export const site = (fields: Partial<MonitoredSiteRow> = {}): MonitoredSiteRow => ({
  id: "site",
  website_id: "web",
  status: "verified",
  management_token_digest: new Uint8Array(32),
  ownership_token_version: 1,
  ownership_method: "file",
  ownership_challenge: "c",
  challenge_expires_at: 100,
  ownership_verified_at: 1,
  ownership_checked_at: 1,
  ownership_expires_at: 100,
  ownership_failure_count: 0,
  ownership_failed_at: null,
  schedule: "daily",
  next_run_at: 50,
  deferred_scheduled_for: null,
  current_policy_version: 1,
  locale: "en",
  access_email: "o@example.com",
  access_email_digest: new Uint8Array(32),
  inserted_at: 0,
  updated_at: 0,
  access_email_key: "o@example.com",
  access_email_digest_key_id: "a1",
  ...fields,
});

export const emailChannel: MonitoringChannelRow = {
  id: "email",
  monitored_site_id: "site",
  request_id: "r",
  kind: "email",
  target: "o@example.com",
  status: "verified",
  secret_version: 1,
  access_managed: true,
  verified_at: 1,
  inserted_at: 0,
  updated_at: 0,
  target_key: "o@example.com",
};

export const run = (id: string, fields: Partial<MonitoringRunRow> = {}): MonitoringRunRow => ({
  id,
  monitored_site_id: "site",
  scan_id: "scan",
  policy_id: "policy",
  baseline_scan_id: "baseline",
  scheduled_for: 10,
  status: "evaluated",
  conclusion: "success",
  severity: "none",
  methodology_changed: false,
  result: {},
  evaluated_at: 20,
  inserted_at: 15,
  updated_at: 20,
  ...fields,
});

export const alert = (
  id: string,
  runId: string,
  kind: MonitoringAlertRow["kind"],
  at = 30,
): MonitoringAlertRow => ({
  id,
  run_id: runId,
  kind,
  event_key: `run:${runId}:${kind}`,
  payload: {},
  inserted_at: at,
  updated_at: at,
});

export const delivery = (
  alertId: string,
  fields: Partial<MonitoringDeliveryRow> = {},
): MonitoringDeliveryRow => ({
  id: `d-${alertId}`,
  alert_id: alertId,
  channel_id: "email",
  status: "delivered",
  attempts: 1,
  last_error: null,
  delivered_at: 40,
  inserted_at: 30,
  updated_at: 40,
  ...fields,
});

export const snapshot = (fields: Partial<DashboardSnapshot> = {}): DashboardSnapshot => ({
  site: site(),
  channels: [emailChannel],
  policy: {
    id: "policy",
    monitored_site_id: "site",
    version: 1,
    request_id: "r",
    schema_version: "1",
    methodology_version: "2026-10-30",
    profile: "stable_core",
    baseline_scan_id: "baseline",
    required_checks: [{ id: "1.1", minimum_status: "pass" }],
    exceptions: [],
    inserted_at: 0,
    updated_at: 0,
  },
  latestRun: null,
  latestAlert: null,
  alerts: [],
  deliveries: [],
  runs: [],
  events: [],
  ...fields,
});

export const withRuns = (
  runs: ReadonlyArray<MonitoringRunRow>,
  fields: Partial<DashboardSnapshot> = {},
): DashboardSnapshot => snapshot({ runs, latestRun: runs[0] ?? null, ...fields });
