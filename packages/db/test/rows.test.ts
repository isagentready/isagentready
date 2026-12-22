import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import * as Rows from "../src/Rows.ts";
import { databaseLayer } from "./support/layers.ts";

/** The table of each row schema. */
const tables: ReadonlyArray<
  readonly [string, { readonly fields: Readonly<Record<string, Schema.Top>> }]
> = [
  ["websites", Rows.WebsiteRow],
  ["leads", Rows.LeadRow],
  ["scans", Rows.ScanRow],
  ["scan_categories", Rows.ScanCategoryRow],
  ["scan_checkpoints", Rows.ScanCheckpointRow],
  ["page_targets", Rows.PageTargetRow],
  ["page_scans", Rows.PageScanRow],
  ["report_requests", Rows.ReportRequestRow],
  ["reports", Rows.ReportRow],
  ["benchmark_cohorts", Rows.BenchmarkCohortRow],
  ["benchmark_cohort_entries", Rows.BenchmarkCohortEntryRow],
  ["benchmark_reports", Rows.BenchmarkReportRow],
  ["benchmark_observations", Rows.BenchmarkObservationRow],
  ["benchmark_checkpoint_rates", Rows.BenchmarkCheckpointRateRow],
  ["monitored_sites", Rows.MonitoredSiteRow],
  ["monitoring_accounts", Rows.MonitoringAccountRow],
  ["monitoring_memberships", Rows.MonitoringMembershipRow],
  ["monitoring_pending_setups", Rows.MonitoringPendingSetupRow],
  ["monitoring_browser_sessions", Rows.MonitoringBrowserSessionRow],
  ["monitoring_access_requests", Rows.MonitoringAccessRequestRow],
  ["monitoring_policies", Rows.MonitoringPolicyRow],
  ["monitoring_runs", Rows.MonitoringRunRow],
  ["monitoring_alerts", Rows.MonitoringAlertRow],
  ["monitoring_channels", Rows.MonitoringChannelRow],
  ["monitoring_deliveries", Rows.MonitoringDeliveryRow],
  ["monitoring_events", Rows.MonitoringEventRow],
  ["monitoring_outbox", Rows.MonitoringOutboxRow],
  ["mcp_event_subscriptions", Rows.McpEventSubscriptionRow],
  ["mcp_event_deliveries", Rows.McpEventDeliveryRow],
  ["crawler_source_snapshots", Rows.CrawlerSourceSnapshotRow],
  ["outcome_import_batches", Rows.OutcomeImportBatchRow],
  ["outcome_daily_metrics", Rows.OutcomeDailyMetricRow],
  ["outcome_interventions", Rows.OutcomeInterventionRow],
  ["discoverability_observation_batches", Rows.DiscoverabilityObservationBatchRow],
  ["discoverability_observations", Rows.DiscoverabilityObservationRow],
  ["site_audit_orders", Rows.SiteAuditOrderRow],
  ["site_audit_runs", Rows.SiteAuditRunRow],
  ["site_audit_events", Rows.SiteAuditEventRow],
  ["site_audit_access_links", Rows.SiteAuditAccessLinkRow],
  ["site_audit_urls", Rows.SiteAuditUrlRow],
  ["site_audit_pages", Rows.SiteAuditPageRow],
  ["unranked_results", Rows.UnrankedResultRow],
  ["ranking_score_counts", Rows.RankingScoreCountRow],
  ["ranking_category_counts", Rows.RankingCategoryCountRow],
  ["ranked_category_scores", Rows.RankedCategoryScoreRow],
  ["trigram_positions", Rows.TrigramPositionRow],
  ["website_trigrams", Rows.WebsiteTrigramRow],
  ["trigram_counts", Rows.TrigramCountRow],
];

/** Each column and value of the `column IN (...)` lists in the constraints of a table. */
const checkedValues = (sql: string): ReadonlyArray<readonly [string, string | number]> =>
  Arr.flatMap([...Str.matchAll(/(\w+)\s+IN\s*\(([^)]*)\)/giu)(sql)], ([, column = "", list = ""]) =>
    Arr.map([...Str.matchAll(/'([^']*)'|(\d+)/gu)(list)], ([, text, number]) => [
      column,
      text ?? Number(number),
    ]),
  );

describe("row schemas", () => {
  // A migration that adds or renames a column must change the row schema too.
  it.effect("list the columns of their table, and every table has a schema", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const names = yield* sql`SELECT name FROM sqlite_schema WHERE type = 'table'
        AND name NOT IN ('batch_assertions') AND name NOT LIKE 'sqlite_%' ORDER BY name`;
      expect(Arr.map(names, (row) => row["name"])).toEqual(
        Arr.sort(
          Arr.map(tables, ([table]) => table),
          Order.String,
        ),
      );
      for (const [table, schema] of tables) {
        const columns = yield* sql`SELECT name FROM pragma_table_xinfo(${table})`;
        expect([table, Arr.map(columns, (row) => row["name"])]).toEqual([
          table,
          Record.keys(schema.fields),
        ]);
      }
    }).pipe(Effect.provide(databaseLayer)),
  );

  // A NOT NULL column has a field that refuses null, and a nullable column has
  // a field that accepts null.
  it.effect("accept null exactly for the nullable columns", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const [table, schema] of tables) {
        const columns =
          yield* sql`SELECT name, "notnull" AS required, pk FROM pragma_table_xinfo(${table})`;
        const mismatches = Arr.filter(columns, (column) => {
          const field = schema.fields[String(column["name"])];
          const required = column["required"] === 1 || column["pk"] === 1;
          return field === undefined || Schema.is(Schema.toEncoded(field))(null) === required;
        });
        expect([table, Arr.map(mismatches, (column) => column["name"])]).toEqual([table, []]);
      }
    }).pipe(Effect.provide(databaseLayer)),
  );

  // A read fails on a status that its row schema does not list.
  it.effect("accept each value that an `IN` list of a constraint holds", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const checked: Array<string> = [];
      const refused: Array<string> = [];
      for (const [table, schema] of tables) {
        const rows = yield* sql`SELECT sql FROM sqlite_schema WHERE name = ${table}`;
        for (const [column, value] of checkedValues(String(rows[0]?.["sql"]))) {
          const field = schema.fields[column];
          const name = `${table}.${column}=${value}`;
          checked.push(name);
          if (field === undefined || !Schema.is(Schema.toEncoded(field))(value)) {
            refused.push(name);
          }
        }
      }
      expect(refused).toEqual([]);
      expect(checked).toContain("scans.status=canceled");
      expect(checked).toContain("benchmark_observations.reason_code=scan_canceled");
      expect(checked).toContain("monitoring_access_requests.purpose=change_email");
    }).pipe(Effect.provide(databaseLayer)),
  );

  it.effect("read a BLOB as bytes from D1 (an array) and from SQLite (a Uint8Array)", () =>
    Effect.gen(function* () {
      const bytes = new Uint8Array([0, 1, 255]);
      const decode = Schema.decodeEffect(Rows.Blob);
      expect(yield* decode([0, 1, 255])).toEqual(bytes);
      expect(yield* decode(bytes)).toEqual(bytes);
      expect(yield* Schema.encodeEffect(Rows.Blob)(bytes)).toEqual(bytes);
    }),
  );
});
