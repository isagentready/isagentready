import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { migrations } from "./support/migrations.ts";

const DIGEST_A = "CAST('01234567890123456789012345678901' AS BLOB)";
const DIGEST_B = "CAST('abcdefghijabcdefghijabcdefghijab' AS BLOB)";
const DIGEST_C = "CAST('11111111111111111111111111111111' AS BLOB)";
const DIGEST_D = "CAST('22222222222222222222222222222222' AS BLOB)";

const openDatabases: Array<DatabaseSync> = [];

const openDatabase = (): DatabaseSync => {
  const db = new DatabaseSync(":memory:");
  openDatabases.push(db);
  db.exec("PRAGMA foreign_keys = ON");
  for (const migration of migrations) {
    db.exec(migration.sql);
  }
  return db;
};

afterEach(() => {
  while (openDatabases.length > 0) {
    openDatabases.pop()?.close();
  }
});

const seedWebsite = (db: DatabaseSync, id = "w1", domain = "a.example"): void => {
  db.exec(`
    INSERT INTO websites (id, url, domain, inserted_at, updated_at)
      VALUES ('${id}', 'https://${domain}/', '${domain}', 1, 1);
  `);
};

const seedCompletedScan = (
  db: DatabaseSync,
  id = "s1",
  websiteId = "w1",
  completedAt = 100,
  score = 50,
): void => {
  db.exec(`
    INSERT INTO scans (id, website_id, status, methodology_version, inserted_at, updated_at,
      completed_at, overall_score, ranking_overall_score, ranking_letter_grade,
      ranking_projection_version, ranking_headline, document_sha256)
      VALUES ('${id}', '${websiteId}', 'completed', '2027-01', ${completedAt}, ${completedAt},
        ${completedAt}, ${score}, ${score}, 'C', 3, '{"status":"scored","categories":[]}',
        ${DIGEST_A});
  `);
};

const seedMonitoredSite = (db: DatabaseSync, id = "m1", websiteId = "w1"): void => {
  db.exec(`
    INSERT INTO monitored_sites (id, website_id, status, management_token_digest, inserted_at, updated_at)
      VALUES ('${id}', '${websiteId}', 'verified', ${DIGEST_A}, 1, 1);
  `);
};

const seedBenchmarkCohort = (db: DatabaseSync, id = "c1"): void => {
  db.exec(`
    INSERT INTO benchmark_cohorts (id, version, schema_version, selection_cutoff, cohort_seed,
      selection_algorithm_version, definition, frame_counts, limitations, total_entries,
      inserted_at, updated_at)
      VALUES ('${id}', 'v1', '1', 1, 'seed', '1', '{}', '{}', '[]', 1, 1, 1);
  `);
};

const seedBenchmarkEntry = (
  db: DatabaseSync,
  id = "e1",
  cohortId = "c1",
  websiteId = "w1",
): void => {
  db.exec(`
    INSERT INTO benchmark_cohort_entries (id, cohort_id, website_id, frozen_domain,
      frozen_industry, ordinal, selection_hash, inserted_at, updated_at)
      VALUES ('${id}', '${cohortId}', '${websiteId}', 'a.example', 'news', 1, 'h1', 1, 1);
  `);
};

const seedBenchmarkReport = (
  db: DatabaseSync,
  id = "r1",
  cohortId = "c1",
  status = "collecting",
): void => {
  const snapshot = status === "collecting" ? "NULL" : "'{}'";
  const publishedAt = status === "published" ? "2" : "NULL";
  db.exec(`
    INSERT INTO benchmark_reports (id, cohort_id, version, methodology_version, profile,
      analysis_version, intended_rescan_at, status, aggregate_snapshot, published_at,
      inserted_at, updated_at)
      VALUES ('${id}', '${cohortId}', 'v1', '2026-10-30', 'ai_search_visibility', '1', 1,
        '${status}', ${snapshot}, ${publishedAt}, 1, 1);
  `);
};

const extractLiveRaiseTriggers = (db: DatabaseSync): ReadonlyArray<string> => {
  const rows = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
    .all();
  const names: Array<string> = [];
  for (const row of rows) {
    const name = row["name"];
    const sql = row["sql"];
    if (typeof name === "string" && typeof sql === "string" && /\bRAISE\s*\(/iu.test(sql)) {
      names.push(name);
    }
  }
  return Arr.sort(names, Order.String);
};

interface AbortTriggerCase {
  readonly trigger: string;
  readonly message: string;
  readonly seed: (db: DatabaseSync) => void;
  readonly act: (db: DatabaseSync) => void;
}

const abortTriggerCases: ReadonlyArray<AbortTriggerCase> = [
  {
    trigger: "scans_document_immutable",
    message: "scan documents are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedCompletedScan(db);
    },
    act: (db) => {
      db.exec(`UPDATE scans SET document_sha256 = ${DIGEST_B} WHERE id = 's1'`);
    },
  },
  {
    trigger: "scan_categories_immutable",
    message: "scan categories are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedCompletedScan(db);
      db.exec(`
        INSERT INTO scan_categories (scan_id, category, score, max_score, weight)
          VALUES ('s1', 'discovery', 10, 30, 30);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE scan_categories SET score = 20 WHERE scan_id = 's1'`);
    },
  },
  {
    trigger: "scan_checkpoints_immutable",
    message: "scan checkpoints are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedCompletedScan(db);
      db.exec(`
        INSERT INTO scan_categories (scan_id, category, score, max_score, weight)
          VALUES ('s1', 'discovery', 10, 30, 30);
        INSERT INTO scan_checkpoints (scan_id, checkpoint_id, category, status, score, max_score)
          VALUES ('s1', '1.1', 'discovery', 'fail', 0, 2);
      `);
    },
    act: (db) => {
      db.exec(
        `UPDATE scan_checkpoints SET status = 'pass' WHERE scan_id = 's1' AND checkpoint_id = '1.1'`,
      );
    },
  },
  {
    trigger: "benchmark_cohorts_locked_update",
    message: "locked benchmark cohorts are immutable",
    seed: (db) => {
      seedBenchmarkCohort(db);
      db.exec(`UPDATE benchmark_cohorts SET locked_at = 2 WHERE id = 'c1'`);
    },
    act: (db) => {
      db.exec(`UPDATE benchmark_cohorts SET cohort_seed = 'other' WHERE id = 'c1'`);
    },
  },
  {
    trigger: "benchmark_cohorts_locked_delete",
    message: "locked benchmark cohorts are immutable",
    seed: (db) => {
      seedBenchmarkCohort(db);
      db.exec(`UPDATE benchmark_cohorts SET locked_at = 2 WHERE id = 'c1'`);
    },
    act: (db) => {
      db.exec(`DELETE FROM benchmark_cohorts WHERE id = 'c1'`);
    },
  },
  {
    trigger: "benchmark_cohort_entries_locked_insert",
    message: "locked benchmark cohort entries are immutable",
    seed: (db) => {
      seedWebsite(db, "w1", "a.example");
      seedBenchmarkCohort(db);
      db.exec(`UPDATE benchmark_cohorts SET locked_at = 2 WHERE id = 'c1'`);
    },
    act: (db) => {
      seedBenchmarkEntry(db);
    },
  },
  {
    trigger: "benchmark_cohort_entries_locked_update",
    message: "locked benchmark cohort entries are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedBenchmarkCohort(db);
      seedBenchmarkEntry(db);
      db.exec(`UPDATE benchmark_cohorts SET locked_at = 2 WHERE id = 'c1'`);
    },
    act: (db) => {
      db.exec(`UPDATE benchmark_cohort_entries SET frozen_domain = 'b.example' WHERE id = 'e1'`);
    },
  },
  {
    trigger: "benchmark_cohort_entries_locked_delete",
    message: "locked benchmark cohort entries are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedBenchmarkCohort(db);
      seedBenchmarkEntry(db);
      db.exec(`UPDATE benchmark_cohorts SET locked_at = 2 WHERE id = 'c1'`);
    },
    act: (db) => {
      db.exec(`DELETE FROM benchmark_cohort_entries WHERE id = 'e1'`);
    },
  },
  {
    trigger: "benchmark_reports_published_update",
    message: "published benchmark reports are immutable",
    seed: (db) => {
      seedBenchmarkCohort(db);
      seedBenchmarkReport(db, "r1", "c1", "published");
    },
    act: (db) => {
      db.exec(`UPDATE benchmark_reports SET profile = 'other' WHERE id = 'r1'`);
    },
  },
  {
    trigger: "benchmark_reports_published_delete",
    message: "published benchmark reports are immutable",
    seed: (db) => {
      seedBenchmarkCohort(db);
      seedBenchmarkReport(db, "r1", "c1", "published");
    },
    act: (db) => {
      db.exec(`DELETE FROM benchmark_reports WHERE id = 'r1'`);
    },
  },
  {
    trigger: "benchmark_observations_published_insert",
    message: "published benchmark observations are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedBenchmarkCohort(db);
      seedBenchmarkEntry(db);
      seedBenchmarkReport(db, "r1", "c1", "published");
    },
    act: (db) => {
      db.exec(`
        INSERT INTO benchmark_observations (id, report_id, cohort_entry_id, status, reason_code,
          inserted_at, updated_at)
          VALUES ('o1', 'r1', 'e1', 'failed', 'scan_initiation_failed', 1, 1);
      `);
    },
  },
  {
    trigger: "benchmark_observations_published_update",
    message: "published benchmark observations are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedBenchmarkCohort(db);
      seedBenchmarkEntry(db);
      seedBenchmarkReport(db, "r1", "c1", "collecting");
      db.exec(`
        INSERT INTO benchmark_observations (id, report_id, cohort_entry_id, status, reason_code,
          inserted_at, updated_at)
          VALUES ('o1', 'r1', 'e1', 'failed', 'scan_initiation_failed', 1, 1);
        UPDATE benchmark_reports SET status = 'published', aggregate_snapshot = '{}', published_at = 2
          WHERE id = 'r1';
      `);
    },
    act: (db) => {
      db.exec(`UPDATE benchmark_observations SET updated_at = 3 WHERE id = 'o1'`);
    },
  },
  {
    trigger: "benchmark_observations_published_delete",
    message: "published benchmark observations are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedBenchmarkCohort(db);
      seedBenchmarkEntry(db);
      seedBenchmarkReport(db, "r1", "c1", "collecting");
      db.exec(`
        INSERT INTO benchmark_observations (id, report_id, cohort_entry_id, status, reason_code,
          inserted_at, updated_at)
          VALUES ('o1', 'r1', 'e1', 'failed', 'scan_initiation_failed', 1, 1);
        UPDATE benchmark_reports SET status = 'published', aggregate_snapshot = '{}', published_at = 2
          WHERE id = 'r1';
      `);
    },
    act: (db) => {
      db.exec(`DELETE FROM benchmark_observations WHERE id = 'o1'`);
    },
  },
  {
    trigger: "benchmark_checkpoint_rates_insert",
    message: "benchmark checkpoint rates need a ready report",
    seed: (db) => {
      seedBenchmarkCohort(db);
      seedBenchmarkReport(db, "r1", "c1", "collecting");
    },
    act: (db) => {
      db.exec(`INSERT INTO benchmark_checkpoint_rates VALUES ('r1', '1.1', 1, 1, 0, 0, 0)`);
    },
  },
  {
    trigger: "benchmark_checkpoint_rates_update",
    message: "benchmark checkpoint rates are immutable",
    seed: (db) => {
      seedBenchmarkCohort(db);
      seedBenchmarkReport(db, "r1", "c1", "ready");
      db.exec(`INSERT INTO benchmark_checkpoint_rates VALUES ('r1', '1.1', 2, 1, 0, 1, 0)`);
    },
    act: (db) => {
      db.exec(`UPDATE benchmark_checkpoint_rates SET pass_count = 2 WHERE report_id = 'r1'`);
    },
  },
  {
    trigger: "benchmark_checkpoint_rates_delete",
    message: "benchmark checkpoint rates are immutable",
    seed: (db) => {
      seedBenchmarkCohort(db);
      seedBenchmarkReport(db, "r1", "c1", "ready");
      db.exec(`
        INSERT INTO benchmark_checkpoint_rates VALUES ('r1', '1.1', 2, 1, 0, 1, 0);
        UPDATE benchmark_reports SET status = 'published', published_at = 2 WHERE id = 'r1';
      `);
    },
    act: (db) => {
      db.exec(`DELETE FROM benchmark_checkpoint_rates WHERE report_id = 'r1'`);
    },
  },
  {
    trigger: "crawler_source_snapshots_immutable",
    message: "crawler source snapshots are immutable",
    seed: (db) => {
      db.exec(`
        INSERT INTO crawler_source_snapshots (id, registry_version, provider, crawler_identity,
          source_url, provider_creation_time, fetched_at, content_sha256, cidrs, activation_set_id,
          inserted_at, updated_at)
          VALUES ('cs1', '1', 'openai', 'gptbot', 'https://openai.example/ips.json', 1, 1,
            ${DIGEST_A}, '[]', 'as1', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE crawler_source_snapshots SET etag = 'v2' WHERE id = 'cs1'`);
    },
  },
  {
    trigger: "discoverability_observation_batches_immutable",
    message: "discoverability observation batches are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO discoverability_observation_batches (id, monitored_site_id, request_id,
          schema_version, probe_set_version, probe_set_hash, probe_set_snapshot, content_sha256,
          provider, model, locale, provenance, observation_count, inserted_at, updated_at)
          VALUES ('db1', 'm1', 'req-1', '1', '1', ${DIGEST_A}, '{}', ${DIGEST_B},
            'openai', 'gpt', 'en', '{}', 1, 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE discoverability_observation_batches SET locale = 'nl' WHERE id = 'db1'`);
    },
  },
  {
    trigger: "discoverability_observations_immutable",
    message: "discoverability observations are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO discoverability_observation_batches (id, monitored_site_id, request_id,
          schema_version, probe_set_version, probe_set_hash, probe_set_snapshot, content_sha256,
          provider, model, locale, provenance, observation_count, inserted_at, updated_at)
          VALUES ('db1', 'm1', 'req-1', '1', '1', ${DIGEST_A}, '{}', ${DIGEST_B},
            'openai', 'gpt', 'en', '{}', 1, 1, 1);
        INSERT INTO discoverability_observations (id, batch_id, monitored_site_id, provider, model,
          locale, probe_key, prompt_sha256, status, evidence_source, observed_at, provenance,
          inserted_at, updated_at)
          VALUES ('do1', 'db1', 'm1', 'openai', 'gpt', 'en', 'p1', ${DIGEST_C}, 'not_found',
            'manual', 1, '{}', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE discoverability_observations SET status = 'error' WHERE id = 'do1'`);
    },
  },
  {
    trigger: "monitoring_events_immutable_update",
    message: "monitoring events are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO monitoring_events (id, monitored_site_id, kind, event_key, data, occurred_at, inserted_at)
          VALUES ('me1', 'm1', 'ownership_verified', 'k1', '{}', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitoring_events SET event_key = 'k2' WHERE id = 'me1'`);
    },
  },
  {
    trigger: "monitoring_events_immutable_delete",
    message: "monitoring events are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO monitoring_events (id, monitored_site_id, kind, event_key, data, occurred_at, inserted_at)
          VALUES ('me1', 'm1', 'ownership_verified', 'k1', '{}', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`DELETE FROM monitoring_events WHERE id = 'me1'`);
    },
  },
  {
    trigger: "monitoring_policies_immutable",
    message: "monitoring policies are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedCompletedScan(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO monitoring_policies (id, monitored_site_id, version, request_id, schema_version,
          methodology_version, profile, baseline_scan_id, required_checks, inserted_at, updated_at)
          VALUES ('mp1', 'm1', 1, 'req-1', '1', '2026-10-30', 'p', 's1', '[]', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitoring_policies SET profile = 'other' WHERE id = 'mp1'`);
    },
  },
  {
    trigger: "monitoring_runs_snapshot_immutable",
    message: "monitoring run snapshots are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedCompletedScan(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO monitoring_policies (id, monitored_site_id, version, request_id, schema_version,
          methodology_version, profile, baseline_scan_id, required_checks, inserted_at, updated_at)
          VALUES ('mp1', 'm1', 1, 'req-1', '1', '2026-10-30', 'p', 's1', '[]', 1, 1);
        INSERT INTO monitoring_runs (id, monitored_site_id, scan_id, policy_id, baseline_scan_id,
          scheduled_for, status, result, evaluated_at, inserted_at, updated_at)
          VALUES ('mr1', 'm1', 's1', 'mp1', 's1', 1000, 'evaluated', '{}', 1001, 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitoring_runs SET result = '{"changed":true}' WHERE id = 'mr1'`);
    },
  },
  {
    trigger: "outcome_daily_metrics_immutable",
    message: "outcome daily metrics are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO outcome_import_batches (id, monitored_site_id, request_id, source_type,
          schema_version, content_sha256, status, source_date_from, source_date_to,
          source_timezone, source_scope, accepted_rows, rejected_rows, unverified_rows,
          retention_expires_at, inserted_at, updated_at)
          VALUES ('ob1', 'm1', 'req-1', 'search_console', '1', ${DIGEST_A}, 'failed',
            '2026-11-01', '2026-11-30', 'UTC', '{}', 0, 0, 0, 9, 1, 1);
        INSERT INTO outcome_daily_metrics (id, import_batch_id, date, metric_key, evidence_kind,
          value_integer, inserted_at, updated_at)
          VALUES ('om1', 'ob1', '2026-11-01', 'search_clicks', 'reported', 4, 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE outcome_daily_metrics SET value_integer = 5 WHERE id = 'om1'`);
    },
  },
  {
    trigger: "outcome_import_batches_completed",
    message: "completed outcome imports are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO outcome_import_batches (id, monitored_site_id, request_id, source_type,
          schema_version, content_sha256, status, source_date_from, source_date_to,
          source_timezone, source_scope, accepted_rows, rejected_rows, unverified_rows,
          retention_expires_at, inserted_at, updated_at)
          VALUES ('ob1', 'm1', 'req-1', 'search_console', '1', ${DIGEST_A}, 'completed',
            '2026-11-01', '2026-11-30', 'UTC', '{}', 1, 0, 0, 9, 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE outcome_import_batches SET accepted_rows = 2 WHERE id = 'ob1'`);
    },
  },
  {
    trigger: "outcome_interventions_immutable",
    message: "outcome interventions are immutable",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO outcome_interventions (id, monitored_site_id, request_id, occurred_at, kind,
          title, inserted_at, updated_at)
          VALUES ('oi1', 'm1', 'req-1', 10, 'content_change', 'Updated docs', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE outcome_interventions SET title = 'Changed title' WHERE id = 'oi1'`);
    },
  },
  {
    trigger: "page_scans_document_immutable",
    message: "page scan documents are immutable",
    seed: (db) => {
      db.exec(`
        INSERT INTO page_targets (id, domain, origin, path, inserted_at)
          VALUES ('t1', 'a.example', 'https://a.example', '/docs/', 1);
        INSERT INTO page_scans (id, target_id, status, methodology_version, outcome, page_score,
          completed_at, inserted_at, updated_at, document_sha256)
          VALUES ('ps1', 't1', 'completed', '2027-01', 'scored', 75, 20, 10, 20, ${DIGEST_A});
      `);
    },
    act: (db) => {
      db.exec(`UPDATE page_scans SET document_sha256 = ${DIGEST_B} WHERE id = 'ps1'`);
    },
  },
  {
    trigger: "leads_email_key_insert",
    message: "email_key_required",
    seed: () => {},
    act: (db) => {
      db.exec(`
        INSERT INTO leads (id, email, email_key, source, inserted_at, updated_at)
          VALUES ('l1', 'a@example.com', '', 'isagentready', 1, 1);
      `);
    },
  },
  {
    trigger: "leads_email_key_update",
    message: "email_key_required",
    seed: (db) => {
      db.exec(`
        INSERT INTO leads (id, email, email_key, source, inserted_at, updated_at)
          VALUES ('l1', 'a@example.com', 'a@example.com', 'isagentready', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE leads SET email_key = '' WHERE id = 'l1'`);
    },
  },
  {
    trigger: "monitoring_accounts_email_key_insert",
    message: "email_key_required",
    seed: () => {},
    act: (db) => {
      db.exec(`
        INSERT INTO monitoring_accounts (id, email, email_key, email_digest, email_digest_key_id,
          verified_at, inserted_at, updated_at)
          VALUES ('ma1', 'a@example.com', '', ${DIGEST_A}, 'k1', 1, 1, 1);
      `);
    },
  },
  {
    trigger: "monitoring_accounts_email_key_update",
    message: "email_key_required",
    seed: (db) => {
      db.exec(`
        INSERT INTO monitoring_accounts (id, email, email_key, email_digest, email_digest_key_id,
          verified_at, inserted_at, updated_at)
          VALUES ('ma1', 'a@example.com', 'a@example.com', ${DIGEST_A}, 'k1', 1, 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitoring_accounts SET email_key = '' WHERE id = 'ma1'`);
    },
  },
  {
    trigger: "monitoring_pending_setups_email_key_insert",
    message: "email_key_required",
    seed: (db) => {
      seedWebsite(db);
    },
    act: (db) => {
      db.exec(`
        INSERT INTO monitoring_pending_setups (id, website_id, email, email_key, email_digest,
          email_digest_key_id, locale, purpose, state, expires_at, inserted_at, updated_at)
          VALUES ('ps1', 'w1', 'a@example.com', '', ${DIGEST_A}, 'k1',
            'en', 'setup', 'awaiting_email', 9999, 1, 1);
      `);
    },
  },
  {
    trigger: "monitoring_access_requests_email_key_insert",
    message: "email_key_required",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
    },
    act: (db) => {
      db.exec(`
        INSERT INTO monitoring_access_requests (id, monitored_site_id, purpose, email, email_key,
          email_digest, email_digest_key_id, token_digest, expires_at, inserted_at, updated_at)
          VALUES ('ar1', 'm1', 'access', 'a@example.com', '', ${DIGEST_A}, 'k1',
            ${DIGEST_B}, 9999, 1, 1);
      `);
    },
  },
  {
    trigger: "monitoring_channels_target_key_insert",
    message: "target_key_required",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
    },
    act: (db) => {
      db.exec(`
        INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
          status, inserted_at, updated_at)
          VALUES ('ch1', 'm1', 'req-1', 'webhook', 'https://hook.example', '', 'verified', 1, 1);
      `);
    },
  },
  {
    trigger: "monitoring_channels_target_key_update",
    message: "target_key_required",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
          status, inserted_at, updated_at)
          VALUES ('ch1', 'm1', 'req-1', 'webhook', 'https://hook.example', 'https://hook.example',
            'verified', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitoring_channels SET target_key = '' WHERE id = 'ch1'`);
    },
  },
  {
    trigger: "monitored_sites_access_email_key_insert",
    message: "access_email_key_required",
    seed: (db) => {
      seedWebsite(db);
    },
    act: (db) => {
      db.exec(`
        INSERT INTO monitored_sites (id, website_id, status, management_token_digest,
          access_email, access_email_key, access_email_digest, access_email_digest_key_id,
          inserted_at, updated_at)
          VALUES ('m1', 'w1', 'verified', ${DIGEST_A}, 'a@example.com', NULL, ${DIGEST_B}, 'k1', 1, 1);
      `);
    },
  },
  {
    trigger: "monitored_sites_access_email_key_update",
    message: "access_email_key_required",
    seed: (db) => {
      seedWebsite(db);
      db.exec(`
        INSERT INTO monitored_sites (id, website_id, status, management_token_digest,
          access_email, access_email_key, access_email_digest, access_email_digest_key_id,
          inserted_at, updated_at)
          VALUES ('m1', 'w1', 'verified', ${DIGEST_A}, 'a@example.com', 'a@example.com',
            ${DIGEST_B}, 'k1', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitored_sites SET access_email_key = '' WHERE id = 'm1'`);
    },
  },
  {
    trigger: "monitored_sites_digest_key_insert",
    message: "digest_key_id_required",
    seed: (db) => {
      seedWebsite(db);
    },
    act: (db) => {
      db.exec(`
        INSERT INTO monitored_sites (id, website_id, status, management_token_digest,
          access_email, access_email_key, access_email_digest, access_email_digest_key_id,
          inserted_at, updated_at)
          VALUES ('m1', 'w1', 'verified', ${DIGEST_A}, 'a@example.com', 'a@example.com',
            ${DIGEST_B}, NULL, 1, 1);
      `);
    },
  },
  {
    trigger: "monitored_sites_digest_key_update",
    message: "digest_key_id_required",
    seed: (db) => {
      seedWebsite(db);
      db.exec(`
        INSERT INTO monitored_sites (id, website_id, status, management_token_digest,
          access_email, access_email_key, access_email_digest, access_email_digest_key_id,
          inserted_at, updated_at)
          VALUES ('m1', 'w1', 'verified', ${DIGEST_A}, 'a@example.com', 'a@example.com',
            ${DIGEST_B}, 'k1', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitored_sites SET access_email_digest_key_id = NULL WHERE id = 'm1'`);
    },
  },
  {
    trigger: "monitoring_accounts_digest_key_insert",
    message: "digest_key_id_required",
    seed: () => {},
    act: (db) => {
      db.exec(`
        INSERT INTO monitoring_accounts (id, email, email_key, email_digest, email_digest_key_id,
          verified_at, inserted_at, updated_at)
          VALUES ('ma1', 'a@example.com', 'a@example.com', ${DIGEST_A}, NULL, 1, 1, 1);
      `);
    },
  },
  {
    trigger: "monitoring_accounts_digest_key_update",
    message: "digest_key_id_required",
    seed: (db) => {
      db.exec(`
        INSERT INTO monitoring_accounts (id, email, email_key, email_digest, email_digest_key_id,
          verified_at, inserted_at, updated_at)
          VALUES ('ma1', 'a@example.com', 'a@example.com', ${DIGEST_A}, 'k1', 1, 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitoring_accounts SET email_digest_key_id = NULL WHERE id = 'ma1'`);
    },
  },
  {
    trigger: "monitoring_pending_setups_digest_key_insert",
    message: "digest_key_id_required",
    seed: (db) => {
      seedWebsite(db);
    },
    act: (db) => {
      db.exec(`
        INSERT INTO monitoring_pending_setups (id, website_id, email, email_key, email_digest,
          email_digest_key_id, locale, purpose, state, expires_at, inserted_at, updated_at)
          VALUES ('ps1', 'w1', 'a@example.com', 'a@example.com', ${DIGEST_A}, NULL,
            'en', 'setup', 'awaiting_email', 9999, 1, 1);
      `);
    },
  },
  {
    trigger: "monitoring_access_requests_digest_key_insert",
    message: "digest_key_id_required",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
    },
    act: (db) => {
      db.exec(`
        INSERT INTO monitoring_access_requests (id, monitored_site_id, purpose, email, email_key,
          email_digest, email_digest_key_id, token_digest, expires_at, inserted_at, updated_at)
          VALUES ('ar1', 'm1', 'access', 'a@example.com', 'a@example.com', ${DIGEST_A}, NULL,
            ${DIGEST_B}, 9999, 1, 1);
      `);
    },
  },
  {
    trigger: "monitoring_browser_sessions_digest_key_insert",
    message: "digest_key_id_required",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
    },
    act: (db) => {
      db.exec(`
        INSERT INTO monitoring_browser_sessions (id, monitored_site_id, email_digest,
          email_digest_key_id, token_digest, authenticated_at, last_used_at, idle_expires_at,
          expires_at, inserted_at, updated_at)
          VALUES ('bs1', 'm1', ${DIGEST_A}, NULL, ${DIGEST_B}, 1, 1, 10, 20, 1, 1);
      `);
    },
  },
  {
    trigger: "monitoring_pending_setups_email_key_update",
    message: "email_key_required",
    seed: (db) => {
      seedWebsite(db);
      db.exec(`
        INSERT INTO monitoring_pending_setups (id, website_id, email, email_key, email_digest,
          email_digest_key_id, locale, purpose, state, expires_at, inserted_at, updated_at)
          VALUES ('ps1', 'w1', 'a@example.com', 'a@example.com', ${DIGEST_A}, 'k1',
            'en', 'setup', 'awaiting_email', 9999, 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitoring_pending_setups SET email_key = '' WHERE id = 'ps1'`);
    },
  },
  {
    trigger: "monitoring_access_requests_email_key_update",
    message: "email_key_required",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO monitoring_access_requests (id, monitored_site_id, purpose, email, email_key,
          email_digest, email_digest_key_id, token_digest, expires_at, inserted_at, updated_at)
          VALUES ('ar1', 'm1', 'access', 'a@example.com', 'a@example.com', ${DIGEST_A}, 'k1',
            ${DIGEST_B}, 9999, 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitoring_access_requests SET email_key = '' WHERE id = 'ar1'`);
    },
  },
  {
    trigger: "monitoring_pending_setups_digest_key_update",
    message: "digest_key_id_required",
    seed: (db) => {
      seedWebsite(db);
      db.exec(`
        INSERT INTO monitoring_pending_setups (id, website_id, email, email_key, email_digest,
          email_digest_key_id, locale, purpose, state, expires_at, inserted_at, updated_at)
          VALUES ('ps1', 'w1', 'a@example.com', 'a@example.com', ${DIGEST_A}, 'k1',
            'en', 'setup', 'awaiting_email', 9999, 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitoring_pending_setups SET email_digest_key_id = NULL WHERE id = 'ps1'`);
    },
  },
  {
    trigger: "monitoring_access_requests_digest_key_update",
    message: "digest_key_id_required",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO monitoring_access_requests (id, monitored_site_id, purpose, email, email_key,
          email_digest, email_digest_key_id, token_digest, expires_at, inserted_at, updated_at)
          VALUES ('ar1', 'm1', 'access', 'a@example.com', 'a@example.com', ${DIGEST_A}, 'k1',
            ${DIGEST_B}, 9999, 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitoring_access_requests SET email_digest_key_id = NULL WHERE id = 'ar1'`);
    },
  },
  {
    trigger: "monitoring_browser_sessions_digest_key_update",
    message: "digest_key_id_required",
    seed: (db) => {
      seedWebsite(db);
      seedMonitoredSite(db);
      db.exec(`
        INSERT INTO monitoring_browser_sessions (id, monitored_site_id, email_digest,
          email_digest_key_id, token_digest, authenticated_at, last_used_at, idle_expires_at,
          expires_at, inserted_at, updated_at)
          VALUES ('bs1', 'm1', ${DIGEST_A}, 'k1', ${DIGEST_B}, 1, 1, 10, 20, 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`UPDATE monitoring_browser_sessions SET email_digest_key_id = NULL WHERE id = 'bs1'`);
    },
  },
  {
    trigger: "report_requests_failure_state_insert",
    message: "report_request_failure_state_invalid",
    seed: (db) => {
      seedWebsite(db);
      seedCompletedScan(db);
      db.exec(`
        INSERT INTO leads (id, email, email_key, source, inserted_at, updated_at)
          VALUES ('l1', 'a@example.com', 'a@example.com', 'isagentready', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`
        INSERT INTO report_requests (id, scan_id, lead_id, locale, status, inserted_at, updated_at,
          failed_at, failure_reason)
          VALUES ('rr1', 's1', 'l1', 'en', 'pending', 1, 1, 10, NULL);
      `);
    },
  },
  {
    trigger: "report_requests_failure_state_update",
    message: "report_request_failure_state_invalid",
    seed: (db) => {
      seedWebsite(db);
      seedCompletedScan(db);
      db.exec(`
        INSERT INTO leads (id, email, email_key, source, inserted_at, updated_at)
          VALUES ('l1', 'a@example.com', 'a@example.com', 'isagentready', 1, 1);
        INSERT INTO report_requests (id, scan_id, lead_id, locale, status, inserted_at, updated_at)
          VALUES ('rr1', 's1', 'l1', 'en', 'pending', 1, 1);
      `);
    },
    act: (db) => {
      db.exec(`
        UPDATE report_requests SET status = 'completed', failed_at = 10, failure_reason = 'no_slot'
        WHERE id = 'rr1';
      `);
    },
  },
];

describe("schema trigger abort coverage", () => {
  it("covers every live RAISE trigger in sqlite_master", () => {
    const db = openDatabase();
    const liveTriggers = extractLiveRaiseTriggers(db);
    const coveredTriggers = Arr.sort(
      Arr.map(abortTriggerCases, (testCase) => testCase.trigger),
      Order.String,
    );
    expect(coveredTriggers).toEqual(liveTriggers);
  });

  for (const testCase of abortTriggerCases) {
    it(`${testCase.trigger} aborts with "${testCase.message}"`, () => {
      const db = openDatabase();
      testCase.seed(db);
      expect(() => testCase.act(db)).toThrow(new RegExp(`^${testCase.message}$`, "u"));
    });
  }
});

describe("schema ranking projection and scan constraints", () => {
  it("maintains websites.latest_ranked_* across insert, completion, failure, move, and delete", () => {
    const db = openDatabase();
    seedWebsite(db, "w1", "a.example");
    seedWebsite(db, "w2", "b.example");
    seedCompletedScan(db, "s1", "w1", 200, 50);

    expect(
      db
        .prepare(
          "SELECT latest_ranked_scan_id, latest_ranked_overall_score FROM websites WHERE id = 'w1'",
        )
        .get(),
    ).toEqual({
      latest_ranked_scan_id: "s1",
      latest_ranked_overall_score: 50,
    });

    db.exec(`
      INSERT INTO scans (id, website_id, status, inserted_at, updated_at)
        VALUES ('s2', 'w1', 'pending', 300, 300);
    `);

    expect(() =>
      db.exec(`
        INSERT INTO scans (id, website_id, status, inserted_at, updated_at)
          VALUES ('s3', 'w1', 'running', 301, 301);
      `),
    ).toThrow(/UNIQUE/u);

    expect(() =>
      db.exec(`
        UPDATE scans SET status = 'completed', completed_at = 400, ranking_overall_score = 80,
          ranking_letter_grade = 'A', ranking_projection_version = 2
        WHERE id = 's2' AND status IN ('pending', 'running');
      `),
    ).toThrow(/CHECK/u);

    const completeBatch = `
      INSERT INTO scan_categories (scan_id, category, score, max_score, weight)
        SELECT 's2', 'discovery', 10, 30, 30
        WHERE EXISTS (SELECT 1 FROM scans WHERE id = 's2' AND status IN ('pending', 'running'));
      INSERT INTO scan_checkpoints (scan_id, checkpoint_id, category, status, score, max_score)
        SELECT 's2', j.value ->> 'id', 'discovery', j.value ->> 'status', j.value ->> 'score', j.value ->> 'max'
        FROM json_each('[{"id":"1.1","status":"pass","score":2,"max":2},{"id":"1.2","status":"fail","score":0,"max":3}]') AS j
        WHERE EXISTS (SELECT 1 FROM scans WHERE id = 's2' AND status IN ('pending', 'running'));
      UPDATE scans SET status = 'completed', methodology_version = '2027-01', completed_at = 400,
        updated_at = 400, ranking_overall_score = 80, ranking_letter_grade = 'A',
        ranking_projection_version = 3, ranking_headline = '{"status":"scored","categories":[]}',
        document_sha256 = ${DIGEST_A}
      WHERE id = 's2' AND status IN ('pending', 'running');
    `;
    db.exec(completeBatch);
    expect(
      db.prepare("SELECT count(*) AS n FROM scan_checkpoints WHERE scan_id = 's2'").get(),
    ).toEqual({
      n: 2,
    });
    expect(
      db
        .prepare(
          "SELECT latest_ranked_scan_id, latest_ranked_overall_score FROM websites WHERE id = 'w1'",
        )
        .get(),
    ).toEqual({
      latest_ranked_scan_id: "s2",
      latest_ranked_overall_score: 80,
    });

    // A second completion batch is a no-op.
    db.exec(completeBatch);
    expect(
      db.prepare("SELECT count(*) AS n FROM scan_checkpoints WHERE scan_id = 's2'").get(),
    ).toEqual({
      n: 2,
    });

    db.exec(`UPDATE scans SET status = 'failed' WHERE id = 's2'`);
    expect(db.prepare("SELECT latest_ranked_scan_id FROM websites WHERE id = 'w1'").get()).toEqual({
      latest_ranked_scan_id: "s1",
    });

    db.exec(`UPDATE scans SET website_id = 'w2' WHERE id = 's1'`);
    expect(db.prepare("SELECT latest_ranked_scan_id FROM websites WHERE id = 'w1'").get()).toEqual({
      latest_ranked_scan_id: null,
    });
    expect(db.prepare("SELECT latest_ranked_scan_id FROM websites WHERE id = 'w2'").get()).toEqual({
      latest_ranked_scan_id: "s1",
    });

    db.exec(`DELETE FROM scans WHERE id = 's1'`);
    expect(db.prepare("SELECT latest_ranked_scan_id FROM websites WHERE id = 'w2'").get()).toEqual({
      latest_ranked_scan_id: null,
    });
  });

  it("rolls back a failed batch assertion and keeps a passed assertion", () => {
    const db = openDatabase();
    seedWebsite(db);
    db.exec(`
      INSERT INTO scans (id, website_id, status, inserted_at, updated_at)
        VALUES ('s3', 'w1', 'canceled', 500, 500);
    `);

    expect(() =>
      db.exec(`
        BEGIN;
        INSERT INTO site_audit_events (id, inserted_at) VALUES ('assertion-probe', 1);
        UPDATE scans SET updated_at = 600 WHERE id = 's3' AND status = 'running';
        UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1;
        COMMIT;
      `),
    ).toThrow(/batch_assertion_failed/u);
    db.exec("ROLLBACK");
    expect(
      db.prepare("SELECT count(*) AS n FROM site_audit_events WHERE id = 'assertion-probe'").get(),
    ).toEqual({ n: 0 });

    db.exec(`
      BEGIN;
      UPDATE scans SET updated_at = 600 WHERE id = 's3' AND status = 'canceled';
      UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1;
      INSERT INTO site_audit_events (id, inserted_at) VALUES ('assertion-probe', 1);
      COMMIT;
    `);
    expect(
      db.prepare("SELECT count(*) AS n FROM site_audit_events WHERE id = 'assertion-probe'").get(),
    ).toEqual({ n: 1 });
  });

  it("cascades monitored_sites deletion through the monitoring_events immutability trigger", () => {
    const db = openDatabase();
    seedWebsite(db);
    seedMonitoredSite(db);
    db.exec(`
      INSERT INTO monitoring_events (id, monitored_site_id, kind, event_key, data, occurred_at, inserted_at)
        VALUES ('me1', 'm1', 'ownership_verified', 'k1', '{}', 1, 1);
    `);

    db.exec(`DELETE FROM monitored_sites WHERE id = 'm1'`);
    expect(db.prepare("SELECT count(*) AS n FROM monitoring_events").get()).toEqual({ n: 0 });
  });

  it("enforces NULLS NOT DISTINCT replacement and ISO date checks on outcome_daily_metrics", () => {
    const db = openDatabase();
    seedWebsite(db);
    seedMonitoredSite(db);
    db.exec(`
      INSERT INTO outcome_import_batches (id, monitored_site_id, request_id, source_type,
        schema_version, content_sha256, status, source_date_from, source_date_to,
        source_timezone, source_scope, accepted_rows, rejected_rows, unverified_rows,
        retention_expires_at, inserted_at, updated_at)
        VALUES ('ob1', 'm1', 'req-1', 'search_console', '1', ${DIGEST_A}, 'failed',
          '2026-11-01', '2026-11-30', 'UTC', '{}', 0, 0, 0, 9, 1, 1);
      INSERT INTO outcome_daily_metrics (id, import_batch_id, date, metric_key, evidence_kind,
        value_integer, inserted_at, updated_at)
        VALUES ('om1', 'ob1', '2026-11-01', 'search_clicks', 'reported', 4, 1, 1);
    `);

    expect(() =>
      db.exec(`
        INSERT INTO outcome_daily_metrics (id, import_batch_id, date, metric_key, evidence_kind,
          value_integer, inserted_at, updated_at)
          VALUES ('om2', 'ob1', '2026-11-01', 'search_clicks', 'reported', 5, 1, 1);
      `),
    ).toThrow(/UNIQUE/u);

    expect(() =>
      db.exec(`
        INSERT INTO outcome_daily_metrics (id, import_batch_id, date, metric_key, evidence_kind,
          value_integer, inserted_at, updated_at)
          VALUES ('om3', 'ob1', '2026-11-02T00:00:00Z', 'search_clicks', 'reported', 4, 1, 1);
      `),
    ).toThrow(/CHECK/u);
  });

  it("enforces page_targets and page_scans constraints without touching websites or scans", () => {
    const db = openDatabase();
    seedWebsite(db);
    seedCompletedScan(db);
    const before = db
      .prepare(
        "SELECT (SELECT count(*) FROM scans) AS scans, (SELECT count(*) FROM websites) AS websites, latest_ranked_scan_id FROM websites WHERE id = 'w1'",
      )
      .get();

    db.exec(`
      INSERT INTO page_targets (id, domain, origin, path, inserted_at)
        VALUES ('t1', 'a.example', 'https://a.example', '/docs/', 1);
    `);
    expect(() =>
      db.exec(`
        INSERT INTO page_targets (id, domain, origin, path, inserted_at)
          VALUES ('t2', 'a.example', 'https://a.example', '/docs/', 1);
      `),
    ).toThrow(/UNIQUE/u);

    db.exec(`
      INSERT INTO page_targets (id, domain, origin, path, inserted_at)
        VALUES ('t2', 'a.example', 'http://a.example', '/docs/', 1);
    `);

    expect(() =>
      db.exec(`
        INSERT INTO page_targets (id, domain, origin, path, inserted_at)
          VALUES ('t3', 'a.example', 'https://b.example', '/docs/', 1);
      `),
    ).toThrow(/CHECK/u);

    expect(() =>
      db.exec(`
        INSERT INTO page_targets (id, domain, origin, path, inserted_at)
          VALUES ('t3', 'a.example', 'https://a.example', 'docs/', 1);
      `),
    ).toThrow(/CHECK/u);

    db.exec(`
      INSERT INTO page_scans (id, target_id, status, methodology_version, inserted_at, updated_at)
        VALUES ('ps1', 't1', 'pending', '2027-01', 10, 10);
    `);

    expect(() =>
      db.exec(`
        INSERT INTO page_scans (id, target_id, status, methodology_version, inserted_at, updated_at)
          VALUES ('ps2', 't1', 'running', '2027-01', 11, 11);
      `),
    ).toThrow(/UNIQUE/u);

    expect(() =>
      db.exec(`
        UPDATE page_scans SET status = 'completed', outcome = 'scored', page_score = 60
        WHERE id = 'ps1';
      `),
    ).toThrow(/CHECK/u);

    expect(() =>
      db.exec(`UPDATE page_scans SET outcome = 'incomplete', page_score = 60 WHERE id = 'ps1'`),
    ).toThrow(/CHECK/u);

    expect(() =>
      db.exec(`UPDATE page_scans SET outcome = NULL, page_score = 60 WHERE id = 'ps1'`),
    ).toThrow(/CHECK/u);

    expect(() =>
      db.exec(`UPDATE page_scans SET outcome = 'scored', page_score = NULL WHERE id = 'ps1'`),
    ).toThrow(/CHECK/u);

    db.exec(`
      UPDATE page_targets SET last_scanned_at = max(coalesce(last_scanned_at, 0), 20)
        WHERE id = (SELECT target_id FROM page_scans WHERE id = 'ps1' AND status IN ('pending', 'running'));
      UPDATE page_scans SET status = 'completed', completed_at = 20, updated_at = 20, outcome = 'scored',
        page_score = 60, document_sha256 = ${DIGEST_D}
        WHERE id = 'ps1' AND status IN ('pending', 'running');
    `);
    expect(db.prepare("SELECT last_scanned_at FROM page_targets WHERE id = 't1'").get()).toEqual({
      last_scanned_at: 20,
    });

    const after = db
      .prepare(
        "SELECT (SELECT count(*) FROM scans) AS scans, (SELECT count(*) FROM websites) AS websites, latest_ranked_scan_id FROM websites WHERE id = 'w1'",
      )
      .get();
    expect(after).toEqual(before);

    db.exec(`DELETE FROM page_targets WHERE id = 't1'`);
    expect(db.prepare("SELECT count(*) AS n FROM page_scans").get()).toEqual({ n: 0 });
  });

  it("enforces paired failure columns and clean completed state on report_requests", () => {
    const db = openDatabase();
    seedWebsite(db);
    seedCompletedScan(db);
    db.exec(`
      INSERT INTO leads (id, email, email_key, source, inserted_at, updated_at)
        VALUES ('l1', 'a@example.com', 'a@example.com', 'isagentready', 1, 1);
      INSERT INTO report_requests (id, scan_id, lead_id, locale, status, inserted_at, updated_at)
        VALUES ('rr1', 's1', 'l1', 'en', 'pending', 1, 1);
    `);

    // Accept: paired failed_at and failure_reason on pending request.
    db.exec(`
      UPDATE report_requests SET failed_at = 10, failure_reason = 'render_failed' WHERE id = 'rr1';
    `);
    // Reject: clearing only one side of the failure pair.
    expect(() => db.exec(`UPDATE report_requests SET failed_at = NULL WHERE id = 'rr1'`)).toThrow(
      /report_request_failure_state_invalid/u,
    );
    expect(() =>
      db.exec(`UPDATE report_requests SET failure_reason = NULL WHERE id = 'rr1'`),
    ).toThrow(/report_request_failure_state_invalid/u);
    // Reject: marking completed without clearing failure fields.
    expect(() =>
      db.exec(`UPDATE report_requests SET status = 'completed' WHERE id = 'rr1'`),
    ).toThrow(/report_request_failure_state_invalid/u);
    // Accept: completing while clearing both failure fields.
    db.exec(`
      UPDATE report_requests SET status = 'completed', failed_at = NULL, failure_reason = NULL
      WHERE id = 'rr1';
    `);
    expect(
      db
        .prepare("SELECT status, failed_at, failure_reason FROM report_requests WHERE id = 'rr1'")
        .get(),
    ).toEqual({ status: "completed", failed_at: null, failure_reason: null });
  });
});
