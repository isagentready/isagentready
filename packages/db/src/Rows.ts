import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

/**
 * Row schemas of the D1 tables. One schema per table in
 * `migrations/0001_initial.sql`, with the same column names. The test
 * `rows.test.ts` checks that each schema lists the columns of its table.
 *
 * Column rules:
 * - Timestamps are integer milliseconds in UTC.
 * - A JSON column is JSON text in D1. The schema decodes it to a value.
 * - A boolean column is 0 or 1 in D1.
 * - D1 returns a BLOB as an array of byte values. SQLite returns a Uint8Array.
 */

/** JSON text in the database, a value in the application. */
export const JsonText = Schema.fromJsonString(Schema.Unknown);

/** 0 or 1 in the database, a boolean in the application. */
export const Bit = Schema.BooleanFromBit;

/** A BLOB column. */
export const Blob = Schema.Union([Schema.Uint8Array, Schema.Array(Schema.Int)]).pipe(
  Schema.decodeTo(
    Schema.Uint8Array,
    SchemaTransformation.transform({
      decode: (value) => (value instanceof Uint8Array ? value : Uint8Array.from(value)),
      encode: (value) => value,
    }),
  ),
);

/** One row of `websites`. */
export const WebsiteRow = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  domain: Schema.String,
  title: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  og_image: Schema.NullOr(Schema.String),
  language: Schema.NullOr(Schema.String),
  rank_nl: Schema.NullOr(Schema.Int),
  category: Schema.NullOr(Schema.String),
  last_scanned_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  latest_ranked_scan_id: Schema.NullOr(Schema.String),
  latest_ranked_overall_score: Schema.NullOr(Schema.Int),
  latest_ranked_completed_at: Schema.NullOr(Schema.Int),
  latest_ranked_inserted_at: Schema.NullOr(Schema.Int),
});

export type WebsiteRow = typeof WebsiteRow.Type;

/** One row of `leads`. */
export const LeadRow = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  company_name: Schema.NullOr(Schema.String),
  source: Schema.String,
  email_verified_at: Schema.NullOr(Schema.Int),
  unsubscribed_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  email_key: Schema.String,
});

export type LeadRow = typeof LeadRow.Type;

/** One row of `scans`. */
export const ScanRow = Schema.Struct({
  id: Schema.String,
  website_id: Schema.String,
  lead_id: Schema.NullOr(Schema.String),
  status: Schema.Literals(["pending", "running", "completed", "failed", "canceled"]),
  methodology_version: Schema.NullOr(Schema.String),
  overall_score: Schema.NullOr(Schema.Int),
  letter_grade: Schema.NullOr(Schema.Literals(["F", "D", "C", "B", "A", "A+"])),
  stable_core_score: Schema.NullOr(Schema.Int),
  scan_duration_ms: Schema.NullOr(Schema.Int),
  error_message: Schema.NullOr(Schema.String),
  started_at: Schema.NullOr(Schema.Int),
  completed_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  ranking_overall_score: Schema.NullOr(Schema.Int),
  ranking_letter_grade: Schema.NullOr(Schema.String),
  ranking_projection_version: Schema.NullOr(Schema.Int),
  ranking_profile_results: Schema.NullOr(JsonText),
  ranking_v1_profile_results: Schema.NullOr(JsonText),
  document_sha256: Schema.NullOr(Blob),
  ranking_headline: Schema.NullOr(JsonText),
  ranking_retry_at: Schema.NullOr(Schema.Int),
});

export type ScanRow = typeof ScanRow.Type;

/** One row of `scan_categories`. */
export const ScanCategoryRow = Schema.Struct({
  scan_id: Schema.String,
  category: Schema.Literals([
    "discovery",
    "structured_data",
    "semantics",
    "agent_protocols",
    "security",
  ]),
  score: Schema.Int,
  max_score: Schema.Int,
  weight: Schema.Int,
});

export type ScanCategoryRow = typeof ScanCategoryRow.Type;

/** One row of `scan_checkpoints`. */
export const ScanCheckpointRow = Schema.Struct({
  scan_id: Schema.String,
  checkpoint_id: Schema.String,
  category: Schema.String,
  status: Schema.Literals(["pass", "partial", "fail", "skip"]),
  score: Schema.Int,
  max_score: Schema.Int,
  reason_code: Schema.NullOr(Schema.String),
  evidence_tier: Schema.NullOr(
    Schema.Literals(["standard", "supported", "emerging", "experimental"]),
  ),
  score_role: Schema.NullOr(Schema.Literals(["core", "bonus", "informational"])),
});

export type ScanCheckpointRow = typeof ScanCheckpointRow.Type;

/** Fixed reasons recorded when a report request attempt fails. */
export const ReportFailureReason = Schema.Literals([
  "no_slot",
  "render_failed",
  "no_report",
  "workflow_failed",
]);

export type ReportFailureReason = typeof ReportFailureReason.Type;

/** One row of `report_requests`. */
export const ReportRequestRow = Schema.Struct({
  id: Schema.String,
  scan_id: Schema.String,
  lead_id: Schema.String,
  locale: Schema.String,
  status: Schema.Literals(["pending", "completed"]),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  email_sent_at: Schema.NullOr(Schema.Int),
  /** The site of the request. WebMCP Audit renders the PDF with the Agent interfaces score. */
  site: Schema.Literals(["isagentready", "webmcpaudit"]),
  attempt: Schema.Int,
  failed_at: Schema.NullOr(Schema.Int),
  failure_reason: Schema.NullOr(ReportFailureReason),
});

export type ReportRequestRow = typeof ReportRequestRow.Type;

/** The visible state of a report request from its status and failure record. */
export const reportRequestState = (
  row: Pick<ReportRequestRow, "status" | "failed_at">,
): "pending" | "failed" | "completed" => {
  if (row.status === "completed") return "completed";
  return row.failed_at !== null ? "failed" : "pending";
};

/** One row of `reports`. */
export const ReportRow = Schema.Struct({
  id: Schema.String,
  scan_id: Schema.String,
  lead_id: Schema.String,
  file_path: Schema.String,
  file_size_bytes: Schema.NullOr(Schema.Int),
  download_count: Schema.Int,
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type ReportRow = typeof ReportRow.Type;

/** One row of `benchmark_cohorts`. */
export const BenchmarkCohortRow = Schema.Struct({
  id: Schema.String,
  version: Schema.String,
  schema_version: Schema.String,
  selection_cutoff: Schema.Int,
  cohort_seed: Schema.String,
  selection_algorithm_version: Schema.String,
  definition: JsonText,
  frame_counts: JsonText,
  limitations: JsonText,
  total_entries: Schema.Int,
  locked_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type BenchmarkCohortRow = typeof BenchmarkCohortRow.Type;

/** One row of `benchmark_cohort_entries`. */
export const BenchmarkCohortEntryRow = Schema.Struct({
  id: Schema.String,
  cohort_id: Schema.String,
  website_id: Schema.String,
  frozen_domain: Schema.String,
  frozen_industry: Schema.String,
  ordinal: Schema.Int,
  selection_hash: Schema.String,
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type BenchmarkCohortEntryRow = typeof BenchmarkCohortEntryRow.Type;

/** One row of `benchmark_reports`. */
export const BenchmarkReportRow = Schema.Struct({
  id: Schema.String,
  cohort_id: Schema.String,
  version: Schema.String,
  methodology_version: Schema.String,
  profile: Schema.String,
  analysis_version: Schema.String,
  intended_rescan_at: Schema.Int,
  actual_window_start: Schema.NullOr(Schema.Int),
  actual_window_end: Schema.NullOr(Schema.Int),
  status: Schema.Literals(["draft", "collecting", "ready", "published"]),
  aggregate_snapshot: Schema.NullOr(JsonText),
  published_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type BenchmarkReportRow = typeof BenchmarkReportRow.Type;

/** One row of `benchmark_observations`. */
export const BenchmarkObservationRow = Schema.Struct({
  id: Schema.String,
  report_id: Schema.String,
  cohort_entry_id: Schema.String,
  scan_id: Schema.NullOr(Schema.String),
  status: Schema.Literals([
    "pending",
    "completed",
    "failed",
    "unavailable",
    "methodology_mismatch",
  ]),
  reason_code: Schema.NullOr(
    Schema.Literals([
      "scan_failed",
      "scan_canceled",
      "scan_initiation_failed",
      "frozen_target_mismatch",
      "methodology_mismatch",
      "scan_document_missing",
    ]),
  ),
  document_missing_since: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type BenchmarkObservationRow = typeof BenchmarkObservationRow.Type;

/** One row of `benchmark_checkpoint_rates`. */
export const BenchmarkCheckpointRateRow = Schema.Struct({
  report_id: Schema.String,
  checkpoint_id: Schema.String,
  denominator: Schema.Int,
  pass_count: Schema.Int,
  partial_count: Schema.Int,
  fail_count: Schema.Int,
  skip_count: Schema.Int,
});

export type BenchmarkCheckpointRateRow = typeof BenchmarkCheckpointRateRow.Type;

/** One row of `monitored_sites`. */
export const MonitoredSiteRow = Schema.Struct({
  id: Schema.String,
  website_id: Schema.String,
  status: Schema.Literals(["pending", "verified", "paused", "ownership_lost"]),
  management_token_digest: Blob,
  ownership_token_version: Schema.Int,
  ownership_method: Schema.NullOr(Schema.Literals(["file", "dns"])),
  ownership_challenge: Schema.NullOr(Schema.String),
  challenge_expires_at: Schema.NullOr(Schema.Int),
  ownership_verified_at: Schema.NullOr(Schema.Int),
  ownership_checked_at: Schema.NullOr(Schema.Int),
  ownership_expires_at: Schema.NullOr(Schema.Int),
  ownership_failure_count: Schema.Int,
  schedule: Schema.NullOr(Schema.Literals(["daily", "weekly"])),
  next_run_at: Schema.NullOr(Schema.Int),
  deferred_scheduled_for: Schema.NullOr(Schema.Int),
  current_policy_version: Schema.Int,
  locale: Schema.Literals(["en", "nl"]),
  access_email: Schema.NullOr(Schema.String),
  access_email_digest: Schema.NullOr(Blob),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  access_email_key: Schema.NullOr(Schema.String),
  access_email_digest_key_id: Schema.NullOr(Schema.String),
  /** The time of the last counted proof failure (0019). */
  ownership_failed_at: Schema.NullOr(Schema.Int),
});

export type MonitoredSiteRow = typeof MonitoredSiteRow.Type;

/** One row of `monitoring_accounts`. */
export const MonitoringAccountRow = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  email_digest: Blob,
  verified_at: Schema.Int,
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  email_key: Schema.String,
  email_digest_key_id: Schema.NullOr(Schema.String),
});

export type MonitoringAccountRow = typeof MonitoringAccountRow.Type;

/** One row of `monitoring_memberships`. */
export const MonitoringMembershipRow = Schema.Struct({
  id: Schema.String,
  account_id: Schema.String,
  monitored_site_id: Schema.String,
  role: Schema.String,
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type MonitoringMembershipRow = typeof MonitoringMembershipRow.Type;

/** One row of `monitoring_pending_setups`. */
export const MonitoringPendingSetupRow = Schema.Struct({
  id: Schema.String,
  website_id: Schema.String,
  email: Schema.String,
  email_digest: Blob,
  locale: Schema.Literals(["en", "nl"]),
  purpose: Schema.Literals(["setup", "access", "recovery", "reauth", "change_email"]),
  state: Schema.Literals([
    "awaiting_email",
    "email_confirmed",
    "proof_pending",
    "consumed",
    "cancelled",
  ]),
  proof_method: Schema.NullOr(Schema.Literals(["file", "dns"])),
  proof_version: Schema.Int,
  challenge_expires_at: Schema.NullOr(Schema.Int),
  expires_at: Schema.Int,
  cancelled_at: Schema.NullOr(Schema.Int),
  consumed_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  email_key: Schema.String,
  email_digest_key_id: Schema.NullOr(Schema.String),
});

export type MonitoringPendingSetupRow = typeof MonitoringPendingSetupRow.Type;

/** One row of `monitoring_browser_sessions`. */
export const MonitoringBrowserSessionRow = Schema.Struct({
  id: Schema.String,
  pending_setup_id: Schema.NullOr(Schema.String),
  monitored_site_id: Schema.NullOr(Schema.String),
  account_id: Schema.NullOr(Schema.String),
  email_digest: Blob,
  token_digest: Blob,
  authenticated_at: Schema.Int,
  last_used_at: Schema.Int,
  idle_expires_at: Schema.Int,
  expires_at: Schema.Int,
  revoked_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  email_digest_key_id: Schema.NullOr(Schema.String),
});

export type MonitoringBrowserSessionRow = typeof MonitoringBrowserSessionRow.Type;

/** One row of `monitoring_access_requests`. */
export const MonitoringAccessRequestRow = Schema.Struct({
  id: Schema.String,
  pending_setup_id: Schema.NullOr(Schema.String),
  monitored_site_id: Schema.NullOr(Schema.String),
  account_id: Schema.NullOr(Schema.String),
  source_session_id: Schema.NullOr(Schema.String),
  selected_site_id: Schema.NullOr(Schema.String),
  purpose: Schema.Literals(["setup", "access", "recovery", "reauth", "change_email", "workspace"]),
  email: Schema.String,
  email_digest: Blob,
  token_digest: Blob,
  expires_at: Schema.Int,
  activated_at: Schema.NullOr(Schema.Int),
  consumed_at: Schema.NullOr(Schema.Int),
  revoked_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  email_key: Schema.String,
  email_digest_key_id: Schema.NullOr(Schema.String),
});

export type MonitoringAccessRequestRow = typeof MonitoringAccessRequestRow.Type;

/** One row of `monitoring_policies`. */
export const MonitoringPolicyRow = Schema.Struct({
  id: Schema.String,
  monitored_site_id: Schema.String,
  version: Schema.Int,
  request_id: Schema.String,
  schema_version: Schema.String,
  methodology_version: Schema.String,
  profile: Schema.String,
  baseline_scan_id: Schema.String,
  required_checks: JsonText,
  exceptions: JsonText,
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type MonitoringPolicyRow = typeof MonitoringPolicyRow.Type;

/** One row of `monitoring_runs`. */
export const MonitoringRunRow = Schema.Struct({
  id: Schema.String,
  monitored_site_id: Schema.String,
  scan_id: Schema.String,
  policy_id: Schema.String,
  baseline_scan_id: Schema.String,
  scheduled_for: Schema.Int,
  status: Schema.Literals(["awaiting_scan", "evaluated", "scan_failed"]),
  conclusion: Schema.NullOr(Schema.Literals(["success", "failure", "neutral", "error"])),
  severity: Schema.NullOr(Schema.Literals(["none", "info", "warning", "critical"])),
  methodology_changed: Bit,
  result: Schema.NullOr(JsonText),
  evaluated_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type MonitoringRunRow = typeof MonitoringRunRow.Type;

/** One row of `monitoring_alerts`. */
export const MonitoringAlertRow = Schema.Struct({
  id: Schema.String,
  run_id: Schema.String,
  kind: Schema.Literals(["regression", "recovery", "methodology_changed", "ownership_lost"]),
  event_key: Schema.String,
  payload: JsonText,
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type MonitoringAlertRow = typeof MonitoringAlertRow.Type;

/** One row of `monitoring_channels`. */
export const MonitoringChannelRow = Schema.Struct({
  id: Schema.String,
  monitored_site_id: Schema.String,
  request_id: Schema.String,
  kind: Schema.Literals(["email", "webhook"]),
  target: Schema.String,
  status: Schema.Literals(["pending", "verified", "disabled"]),
  secret_version: Schema.Int,
  access_managed: Bit,
  verified_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  target_key: Schema.String,
});

export type MonitoringChannelRow = typeof MonitoringChannelRow.Type;

/** One row of `monitoring_deliveries`. */
export const MonitoringDeliveryRow = Schema.Struct({
  id: Schema.String,
  alert_id: Schema.String,
  channel_id: Schema.String,
  status: Schema.Literals(["pending", "delivered", "failed"]),
  attempts: Schema.Int,
  last_error: Schema.NullOr(Schema.String),
  delivered_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type MonitoringDeliveryRow = typeof MonitoringDeliveryRow.Type;

/** One row of `monitoring_outbox`: a send that follows a committed batch. */
export const MonitoringOutboxRow = Schema.Struct({
  id: Schema.String,
  monitored_site_id: Schema.String,
  kind: Schema.Literals(["channel_email", "scan_start"]),
  payload: JsonText,
  attempts: Schema.Int,
  claimed_at: Schema.NullOr(Schema.Int),
  sent_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type MonitoringOutboxRow = typeof MonitoringOutboxRow.Type;

/** One row of `monitoring_events`. */
export const MonitoringEventRow = Schema.Struct({
  id: Schema.String,
  monitored_site_id: Schema.String,
  kind: Schema.Literals([
    "ownership_verified",
    "ownership_lost",
    "baseline_updated",
    "schedule_updated",
    "alerts_updated",
    "monitoring_paused",
    "monitoring_resumed",
    "access_email_changed",
  ]),
  event_key: Schema.String,
  data: JsonText,
  occurred_at: Schema.Int,
  inserted_at: Schema.Int,
});

export type MonitoringEventRow = typeof MonitoringEventRow.Type;

/** One row of `mcp_event_subscriptions`. */
export const McpEventSubscriptionRow = Schema.Struct({
  id: Schema.String,
  monitored_site_id: Schema.String,
  event_name: Schema.Literals(["monitoring.regression", "monitoring.recovery"]),
  callback_url: Schema.String,
  principal_digest: Blob,
  secret_ciphertext: Blob,
  previous_secret_ciphertext: Schema.NullOr(Blob),
  previous_secret_expires_at: Schema.NullOr(Schema.Int),
  expires_at: Schema.Int,
  activated_at: Schema.Int,
  verified_at: Schema.Int,
  status: Schema.Literals(["active", "revoked"]),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type McpEventSubscriptionRow = typeof McpEventSubscriptionRow.Type;

/** One row of `mcp_event_deliveries`. */
export const McpEventDeliveryRow = Schema.Struct({
  id: Schema.String,
  subscription_id: Schema.String,
  alert_id: Schema.String,
  status: Schema.Literals(["pending", "delivered", "failed", "skipped"]),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type McpEventDeliveryRow = typeof McpEventDeliveryRow.Type;

/** One row of `crawler_source_snapshots`. */
export const CrawlerSourceSnapshotRow = Schema.Struct({
  id: Schema.String,
  registry_version: Schema.String,
  provider: Schema.String,
  crawler_identity: Schema.String,
  source_url: Schema.String,
  provider_creation_time: Schema.Int,
  fetched_at: Schema.Int,
  etag: Schema.NullOr(Schema.String),
  content_sha256: Blob,
  cidrs: JsonText,
  activation_set_id: Schema.String,
  active_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type CrawlerSourceSnapshotRow = typeof CrawlerSourceSnapshotRow.Type;

/** One row of `outcome_import_batches`. */
export const OutcomeImportBatchRow = Schema.Struct({
  id: Schema.String,
  monitored_site_id: Schema.String,
  request_id: Schema.String,
  source_type: Schema.Literals(["search_console", "crawler_log"]),
  schema_version: Schema.String,
  content_sha256: Blob,
  classifier_version: Schema.NullOr(Schema.String),
  status: Schema.Literals(["completed", "failed"]),
  source_date_from: Schema.String,
  source_date_to: Schema.String,
  source_timezone: Schema.String,
  source_scope: JsonText,
  accepted_rows: Schema.Int,
  rejected_rows: Schema.Int,
  unverified_rows: Schema.Int,
  error_code: Schema.NullOr(Schema.String),
  retention_expires_at: Schema.Int,
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type OutcomeImportBatchRow = typeof OutcomeImportBatchRow.Type;

/** One row of `outcome_daily_metrics`. */
export const OutcomeDailyMetricRow = Schema.Struct({
  id: Schema.String,
  import_batch_id: Schema.String,
  date: Schema.String,
  metric_key: Schema.String,
  provider: Schema.NullOr(Schema.String),
  product: Schema.NullOr(Schema.String),
  classifier_version: Schema.NullOr(Schema.String),
  crawler_source_snapshot_id: Schema.NullOr(Schema.String),
  evidence_kind: Schema.String,
  status_class: Schema.NullOr(Schema.Int),
  value_decimal: Schema.NullOr(Schema.Finite),
  value_integer: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  crawler_identity: Schema.NullOr(Schema.String),
});

export type OutcomeDailyMetricRow = typeof OutcomeDailyMetricRow.Type;

/** One row of `outcome_interventions`. */
export const OutcomeInterventionRow = Schema.Struct({
  id: Schema.String,
  monitored_site_id: Schema.String,
  request_id: Schema.String,
  occurred_at: Schema.Int,
  kind: Schema.Literals([
    "readiness_change",
    "content_change",
    "infrastructure_change",
    "measurement_change",
    "other",
  ]),
  title: Schema.String,
  related_scan_id: Schema.NullOr(Schema.String),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type OutcomeInterventionRow = typeof OutcomeInterventionRow.Type;

/** One row of `discoverability_observation_batches`. */
export const DiscoverabilityObservationBatchRow = Schema.Struct({
  id: Schema.String,
  monitored_site_id: Schema.String,
  request_id: Schema.String,
  schema_version: Schema.String,
  probe_set_version: Schema.String,
  probe_set_hash: Blob,
  probe_set_snapshot: JsonText,
  content_sha256: Blob,
  provider: Schema.String,
  model: Schema.String,
  locale: Schema.String,
  provenance: JsonText,
  observation_count: Schema.Int,
  experimental: Schema.Int,
  included_in_score: Schema.Int,
  causal_claim: Schema.Int,
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type DiscoverabilityObservationBatchRow = typeof DiscoverabilityObservationBatchRow.Type;

/** One row of `discoverability_observations`. */
export const DiscoverabilityObservationRow = Schema.Struct({
  id: Schema.String,
  batch_id: Schema.String,
  monitored_site_id: Schema.String,
  provider: Schema.String,
  model: Schema.String,
  locale: Schema.String,
  probe_key: Schema.String,
  prompt_sha256: Blob,
  status: Schema.Literals(["found", "not_found", "ambiguous", "error"]),
  position: Schema.NullOr(Schema.Int),
  citation_url: Schema.NullOr(Schema.String),
  answer_summary: Schema.NullOr(Schema.String),
  evidence_source: Schema.String,
  evidence: Schema.NullOr(Schema.String),
  observed_at: Schema.Int,
  provenance: JsonText,
  experimental: Schema.Int,
  included_in_score: Schema.Int,
  causal_claim: Schema.Int,
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type DiscoverabilityObservationRow = typeof DiscoverabilityObservationRow.Type;

/** One row of `site_audit_orders`. */
export const SiteAuditOrderRow = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  owner_hash: Schema.String,
  plan: Schema.String,
  amount_cents: Schema.Int,
  currency: Schema.String,
  max_pages: Schema.Int,
  status: Schema.Literals(["pending", "paid", "refunded", "expired"]),
  checkout_id: Schema.NullOr(Schema.String),
  checkout_url: Schema.NullOr(Schema.String),
  payment_intent_id: Schema.NullOr(Schema.String),
  paid_at: Schema.NullOr(Schema.Int),
  recheck_deadline: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
});

export type SiteAuditOrderRow = typeof SiteAuditOrderRow.Type;

/** One row of `site_audit_runs`. */
export const SiteAuditRunRow = Schema.Struct({
  id: Schema.String,
  order_id: Schema.String,
  sequence: Schema.Int,
  status: Schema.Literals(["queued", "running", "completed", "failed"]),
  generation: Schema.Int,
  attempts: Schema.Int,
  progress: JsonText,
  report_sha256: Schema.NullOr(Blob),
  error: Schema.NullOr(Schema.String),
  started_at: Schema.NullOr(Schema.Int),
  completed_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  crawl_state: Schema.NullOr(JsonText),
  crawl_position: Schema.Int,
});

export type SiteAuditRunRow = typeof SiteAuditRunRow.Type;

/** A run that the rescue looks at. */
export const SiteAuditRescueRow = Schema.Struct({
  ...SiteAuditRunRow.fields,
  /** 1 when a new attempt can start: an attempt is left and the order is paid. */
  can_start: Schema.Literals([0, 1]),
});

export type SiteAuditRescueRow = typeof SiteAuditRescueRow.Type;

/** One row of `site_audit_events`. */
export const SiteAuditEventRow = Schema.Struct({
  id: Schema.String,
  inserted_at: Schema.Int,
});

export type SiteAuditEventRow = typeof SiteAuditEventRow.Type;

/** One row of `site_audit_access_links`: an exchanged single-use access link. */
export const SiteAuditAccessLinkRow = Schema.Struct({
  token_sha256: Schema.String,
  order_id: Schema.String,
  redeemed_at: Schema.Int,
});

export type SiteAuditAccessLinkRow = typeof SiteAuditAccessLinkRow.Type;

/** One row of `site_audit_urls`: a discovered URL of a crawl. */
export const SiteAuditUrlRow = Schema.Struct({
  run_id: Schema.String,
  generation: Schema.Int,
  seq: Schema.Int,
  url: Schema.String,
});

export type SiteAuditUrlRow = typeof SiteAuditUrlRow.Type;

/** One row of `site_audit_pages`: an audited page of a crawl. */
export const SiteAuditPageRow = Schema.Struct({
  run_id: Schema.String,
  generation: Schema.Int,
  position: Schema.Int,
  page: JsonText,
  inserted_at: Schema.Int,
});

export type SiteAuditPageRow = typeof SiteAuditPageRow.Type;

/** One row of `ranking_score_counts` (0011). `industry` is '' for all websites. */
export const RankingScoreCountRow = Schema.Struct({
  industry: Schema.String,
  score: Schema.Int,
  websites: Schema.Int,
});

export type RankingScoreCountRow = typeof RankingScoreCountRow.Type;

/** The number of ranked websites for a category, industry and overall score. */
export const RankingCategoryCountRow = Schema.Struct({
  category: Schema.String,
  ...RankingScoreCountRow.fields,
});

/** One row of `ranked_category_scores` (0011). */
export const RankedCategoryScoreRow = Schema.Struct({
  website_id: Schema.String,
  category: Schema.String,
  percentage: Schema.Finite,
  industry: Schema.NullOr(Schema.String),
  overall_score: Schema.Int,
  completed_at: Schema.NullOr(Schema.Int),
  scan_id: Schema.String,
  domain: Schema.String,
});

export type RankedCategoryScoreRow = typeof RankedCategoryScoreRow.Type;

/** One row of `trigram_positions` (0011): the positions 1 to 251. */
export const TrigramPositionRow = Schema.Struct({ position: Schema.Int });

export type TrigramPositionRow = typeof TrigramPositionRow.Type;

/** One row of `website_trigrams` (0011). */
export const WebsiteTrigramRow = Schema.Struct({
  trigram: Schema.String,
  website_id: Schema.String,
});

export type WebsiteTrigramRow = typeof WebsiteTrigramRow.Type;

/** One row of `trigram_counts` (0011). */
export const TrigramCountRow = Schema.Struct({
  trigram: Schema.String,
  websites: Schema.Int,
});

export type TrigramCountRow = typeof TrigramCountRow.Type;

export const UnrankedResultRow = Schema.Struct({
  website_id: Schema.String,
  scan_id: Schema.String,
  result_group: Schema.Literals(["not-measurable", "incomplete", "historical"]),
  reason: Schema.NullOr(Schema.String),
  methodology_version: Schema.NullOr(Schema.String),
  completed_at: Schema.NullOr(Schema.Int),
});

/** One row of `page_targets` (0018): one scanned page, without a website row. */
export const PageTargetRow = Schema.Struct({
  id: Schema.String,
  domain: Schema.String,
  origin: Schema.String,
  path: Schema.String,
  inserted_at: Schema.Int,
  last_scanned_at: Schema.NullOr(Schema.Int),
});

export type PageTargetRow = typeof PageTargetRow.Type;

/** One row of `page_scans` (0018): one scan of a page target. */
export const PageScanRow = Schema.Struct({
  id: Schema.String,
  target_id: Schema.String,
  status: Schema.Literals(["pending", "running", "completed", "failed", "canceled"]),
  methodology_version: Schema.String,
  outcome: Schema.NullOr(Schema.Literals(["scored", "not_measurable", "incomplete"])),
  page_score: Schema.NullOr(Schema.Int),
  scan_duration_ms: Schema.NullOr(Schema.Int),
  error_message: Schema.NullOr(Schema.String),
  started_at: Schema.NullOr(Schema.Int),
  completed_at: Schema.NullOr(Schema.Int),
  inserted_at: Schema.Int,
  updated_at: Schema.Int,
  document_sha256: Schema.NullOr(Blob),
});

export type PageScanRow = typeof PageScanRow.Type;
