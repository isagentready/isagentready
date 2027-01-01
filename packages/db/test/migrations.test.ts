import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { migrations } from "./support/migrations.ts";

describe("migrations", () => {
  // Two files with one number have no defined order. D1 then applies them in
  // the order of the full name, which can differ from the intended order.
  it("have unique number prefixes without gaps, from 0001", () => {
    const numbers = Arr.map(migrations, (migration) =>
      Number(/^(\d{4})_/.exec(migration.name)?.[1]),
    );
    expect(numbers).toEqual(Arr.makeBy(migrations.length, (index) => index + 1));
  });

  it("create the schema before the triggers, and drop the proof table last", () => {
    expect(Arr.map(migrations, (migration) => migration.name)).toEqual([
      "0001_initial.sql",
      "0002_triggers.sql",
      "0003_probe_runs.sql",
      "0004_report_email_sent_at.sql",
      "0005_email_keys.sql",
      "0006_access_digest_keys.sql",
      "0007_drop_probe_runs.sql",
      "0008_site_audit_crawl.sql",
      "0009_monitoring_outbox.sql",
      "0010_benchmark_document_missing.sql",
      "0011_rankings_read_model.sql",
      "0012_site_audit_access_links.sql",
      "0013_ranking_restart.sql",
      "0014_outcome_crawler_identity.sql",
      "0015_ranking_headlines.sql",
      "0016_drop_browser_probe.sql",
      "0017_report_request_site.sql",
      "0018_page_scans.sql",
      "0019_ownership_failed_at.sql",
      "0020_drop_scans_updated_at_index.sql",
      "0021_report_request_attempts.sql",
      "0022_indexes_and_triggers.sql",
    ]);
  });

  // Applied migrations are append-only in D1. Pinning every file's content hash
  // catches any accidental edit to an existing migration in CI.
  it.effect("keep the pinned SHA-256 digest for every applied migration", () =>
    Effect.gen(function* () {
      const expectedMigrationDigests: ReadonlyArray<readonly [string, string]> = [
        [
          "0001_initial.sql",
          "sha256:c93a61691ae7bfaacd69c05f0bd9fddaa9252a53adfabb6734be83057eb5d7e2",
        ],
        [
          "0002_triggers.sql",
          "sha256:ea3102540176d4a23e006f336b1e88fdd26058163858afb9739b820f8854d50b",
        ],
        [
          "0003_probe_runs.sql",
          "sha256:31f8851497c76f71bc133ac9ae5eb65953e901420b0bebcb0972a2d8ad712a83",
        ],
        [
          "0004_report_email_sent_at.sql",
          "sha256:1dae1e8dedf9367b391b376455c1def69d477ca58e7a3a625774c9a6dca637dc",
        ],
        [
          "0005_email_keys.sql",
          "sha256:d0de1f11f8d8cf27059f5e0a61a1b45ef250507dfd6eff4224ef1fd51d2e5946",
        ],
        [
          "0006_access_digest_keys.sql",
          "sha256:f018ae1b7910abfee0f45c394d803d1c5ce6886a1ee5b68a333a07aef7b905c7",
        ],
        [
          "0007_drop_probe_runs.sql",
          "sha256:6c50a5236ba1363ee6bcd6f997edb9342d22a38f168facb0de3ea324bbbefd5b",
        ],
        [
          "0008_site_audit_crawl.sql",
          "sha256:32f72f066960f6471b97850127c1a530f528433858defcb0f3247b211c902f4b",
        ],
        [
          "0009_monitoring_outbox.sql",
          "sha256:57fd6b651b32ce171c66232f5f729b41fd9f4d941cb21780587d0cf8ba83c463",
        ],
        [
          "0010_benchmark_document_missing.sql",
          "sha256:416604834de1f8d29ccc68003fdd9ef02f71ab806fb58fb08a3597c2855fb0c3",
        ],
        [
          "0011_rankings_read_model.sql",
          "sha256:e64ae772a1dda55d1ae5818334b9590dbe6f552cf02746130796911ffd2a982c",
        ],
        [
          "0012_site_audit_access_links.sql",
          "sha256:c2be294256992eebf5d14b4ced7bbd8b1037c0e12f03e5a6239a80d1ce8e35e5",
        ],
        [
          "0013_ranking_restart.sql",
          "sha256:41e9bb28bc94adc59208081b7c2660506aa5bb5935c70437c54dc2a5b52f8615",
        ],
        [
          "0014_outcome_crawler_identity.sql",
          "sha256:02a4712d7e8aa2e3eacadf045e93052c9f251420d48dc9c04e7255ff11ed07b3",
        ],
        [
          "0015_ranking_headlines.sql",
          "sha256:b50535706888b607a5a9a34a2e964b86b5081378fea2466a16c4a99bbcfdc701",
        ],
        [
          "0016_drop_browser_probe.sql",
          "sha256:3794ab2e4a049c5415cf4e9e33d3b9af347d58d4333aad66c8d567d3929ca346",
        ],
        [
          "0017_report_request_site.sql",
          "sha256:a43e2689849a8d73604ed1aea05e574d0a18bab0a1afe78f468e2809fdf31f9d",
        ],
        [
          "0018_page_scans.sql",
          "sha256:02f1c7111a53a386ad62e8d016e1a064b1d450e5933a15624943df1e093c4955",
        ],
        [
          "0019_ownership_failed_at.sql",
          "sha256:8473011de9dbe10c98efda32b5aff39ce0aab8231981f69660188d20d15412e0",
        ],
        [
          "0020_drop_scans_updated_at_index.sql",
          "sha256:bf21e35fcb88b70b275a345a628d99b9198d8c2821bb4a2a4634b2cc9cf07d39",
        ],
        [
          "0021_report_request_attempts.sql",
          "sha256:c0a8b27279c3e3f8ceba15e6ecad3b54d71716b3de99a4ceea3ce19d4efc673a",
        ],
        [
          "0022_indexes_and_triggers.sql",
          "sha256:235013f2e46d2dea8976957a85feaad257cc7241a55a9a26055bbf05ec6ebcdf",
        ],
      ];

      const encoder = new TextEncoder();
      const entries = yield* Effect.forEach(migrations, (migration) =>
        Effect.map(
          Effect.promise(() => crypto.subtle.digest("SHA-256", encoder.encode(migration.sql))),
          (digest): readonly [string, string] => [
            migration.name,
            `sha256:${Arr.join(
              Arr.map(Array.from(new Uint8Array(digest)), (byte) =>
                Str.padStart(byte.toString(16), 2, "0"),
              ),
              "",
            )}`,
          ],
        ),
      );
      expect(entries).toEqual(expectedMigrationDigests);
    }),
  );
});

describe("migration 0022", () => {
  const apply = (db: DatabaseSync, keep: (name: string) => boolean): void =>
    Arr.forEach(
      Arr.filter(migrations, (migration) => keep(migration.name)),
      (migration) => db.exec(migration.sql),
    );

  it("drops the unused scans index, indexes every foreign key, and covers sweep plans", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    apply(db, (name) => name < "0022");
    db.exec(`
      INSERT INTO websites (id, url, domain, inserted_at, updated_at)
        VALUES ('w1', 'https://a.example', 'a.example', 10, 10);
      INSERT INTO scans (id, website_id, status, inserted_at, updated_at)
        VALUES ('s1', 'w1', 'pending', 20, 20);
      INSERT INTO leads (id, email, email_key, source, inserted_at, updated_at)
        VALUES ('l1', 'a@example.com', 'a@example.com', 'isagentready', 30, 30);
      INSERT INTO report_requests (id, scan_id, lead_id, locale, status, inserted_at, updated_at, site, attempt)
        VALUES ('r1', 's1', 'l1', 'en', 'pending', 40, 40, 'isagentready', 1);
    `);
    apply(db, (name) => name >= "0022");

    expect(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND name = ?")
        .all("scans_latest_ranked_sort_index"),
    ).toEqual([]);

    const plan = (sql: string): ReadonlyArray<string> =>
      Arr.map(db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(), (row) => String(row["detail"]));

    expect(plan("DELETE FROM benchmark_cohorts WHERE id = 'c1'")).toContainEqual(
      expect.stringContaining("benchmark_reports_cohort_id_index"),
    );
    expect(
      plan(
        "SELECT r.id, r.monitored_site_id FROM monitoring_runs AS r JOIN scans AS s ON s.id = r.scan_id WHERE r.status = 'awaiting_scan' AND s.status IN ('completed', 'failed', 'canceled') ORDER BY r.scheduled_for, r.id LIMIT 100",
      ),
    ).toContainEqual(expect.stringContaining("monitoring_runs_awaiting_scan_index"));
    expect(
      plan(
        "SELECT d.id, c.kind, d.attempts FROM monitoring_deliveries AS d JOIN monitoring_channels AS c ON c.id = d.channel_id WHERE d.status = 'pending' ORDER BY d.inserted_at, d.id LIMIT 100",
      ),
    ).toContainEqual(expect.stringContaining("monitoring_deliveries_pending_index"));
    expect(
      plan(
        "SELECT d.id, d.updated_at, d.updated_at <> d.inserted_at AS claimed FROM mcp_event_deliveries AS d WHERE d.status = 'pending' AND ((d.updated_at = d.inserted_at AND d.inserted_at <= 100) OR (d.updated_at > d.inserted_at AND d.updated_at <= 50) OR (d.updated_at < d.inserted_at AND 2 * d.inserted_at - d.updated_at - 1 <= 50)) ORDER BY d.inserted_at, d.id LIMIT 100",
      ),
    ).toContainEqual(expect.stringContaining("mcp_event_deliveries_pending_index"));
    expect(
      plan(
        "SELECT o.id AS observation_id, o.report_id FROM benchmark_observations AS o JOIN benchmark_reports AS r ON r.id = o.report_id WHERE r.status = 'collecting' AND r.intended_rescan_at <= 100 AND o.status = 'pending' AND o.scan_id IS NULL ORDER BY r.intended_rescan_at, r.id, o.id LIMIT 100",
      ),
    ).toContainEqual(expect.stringContaining("benchmark_observations_pending_unscanned_index"));
    expect(
      plan(
        "SELECT version FROM benchmark_reports WHERE status = 'collecting' AND intended_rescan_at <= 100 ORDER BY intended_rescan_at, id",
      ),
    ).toContainEqual(expect.stringContaining("benchmark_reports_collecting_index"));
    expect(
      plan(
        "SELECT s.id FROM crawler_source_snapshots AS s LEFT JOIN outcome_daily_metrics AS m ON m.crawler_source_snapshot_id = s.id WHERE m.id IS NULL AND s.fetched_at < 100 ORDER BY s.fetched_at, s.id LIMIT 100",
      ),
    ).toContainEqual(expect.stringContaining("crawler_source_snapshots_fetched_at_id_index"));
    expect(
      plan(
        "SELECT r.id FROM site_audit_runs AS r JOIN site_audit_orders AS o ON o.id = r.order_id WHERE r.status <> 'completed' AND (r.status = 'running' OR o.status = 'paid')",
      ),
    ).toContainEqual(expect.stringContaining("site_audit_runs_rescue_index"));

    // Verify every foreign key in the schema has a covering leading index or primary key.
    const tables = Arr.map(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all(),
      (row) => String(row["name"]),
    );
    const unindexed: Array<string> = [];
    for (const table of tables) {
      const fks = db.prepare(`PRAGMA foreign_key_list("${table}")`).all();
      const grouped = new Map<number, Array<string>>();
      for (const fk of fks) {
        const id = Number(fk["id"]);
        const cols = grouped.get(id) ?? [];
        cols.push(String(fk["from"]));
        grouped.set(id, cols);
      }
      if (grouped.size === 0) continue;
      const pkCols = Arr.map(
        Arr.filter(
          db.prepare(`PRAGMA table_info("${table}")`).all(),
          (col) => Number(col["pk"]) > 0,
        ),
        (col) => String(col["name"]),
      );
      const indexes = Arr.map(db.prepare(`PRAGMA index_list("${table}")`).all(), (ix) => {
        const name = String(ix["name"]);
        const cols = Arr.map(
          Arr.filter(
            db.prepare(`PRAGMA index_xinfo("${name}")`).all(),
            (col) => Number(col["key"]) === 1,
          ),
          (col) => String(col["name"]),
        );
        const partial = Number(ix["partial"]) === 1;
        const sqlText = String(
          db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'index' AND name = ?").get(name)?.[
            "sql"
          ] ?? "",
        );
        return { cols, partial, sqlText };
      });
      for (const fkCols of grouped.values()) {
        const coveredByCols = (lead: ReadonlyArray<string>): boolean =>
          lead.length >= fkCols.length &&
          Arr.every(fkCols, (col) => lead.slice(0, fkCols.length).includes(col));
        const hasIndex =
          coveredByCols(pkCols) ||
          Arr.some(
            indexes,
            (ix) =>
              coveredByCols(ix.cols) &&
              (!ix.partial ||
                (fkCols.length === 1 &&
                  new RegExp(`WHERE\\s+${fkCols[0]}\\s+IS\\s+NOT\\s+NULL\\s*$`, "iu").test(
                    ix.sqlText,
                  ))),
          );
        if (!hasIndex) {
          unindexed.push(`${table}(${Arr.join(fkCols, ",")})`);
        }
      }
    }
    expect(unindexed).toEqual([]);
    db.close();
  });
});

describe("migration 0021", () => {
  const apply = (db: DatabaseSync, keep: (name: string) => boolean): void =>
    Arr.forEach(
      Arr.filter(migrations, (migration) => keep(migration.name)),
      (migration) => db.exec(migration.sql),
    );

  const seedPre0021 = (): DatabaseSync => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    apply(db, (name) => name < "0021");
    db.exec(`
      INSERT INTO websites (id, url, domain, inserted_at, updated_at)
        VALUES ('w1', 'https://a.example', 'a.example', 10, 10);
      INSERT INTO scans (id, website_id, status, inserted_at, updated_at)
        VALUES ('s1', 'w1', 'pending', 20, 20);
      INSERT INTO leads (id, email, email_key, source, inserted_at, updated_at)
        VALUES ('l1', 'a@example.com', 'a@example.com', 'isagentready', 30, 30);
      INSERT INTO report_requests (id, scan_id, lead_id, locale, status, inserted_at, updated_at, email_sent_at, site)
        VALUES ('r1', 's1', 'l1', 'nl', 'pending', 40, 50, NULL, 'webmcpaudit');
    `);
    return db;
  };

  it("keeps existing report_requests rows intact with default attempt and null failure fields", () => {
    const db = seedPre0021();
    apply(db, (name) => name >= "0021");
    expect(db.prepare("SELECT * FROM report_requests WHERE id = 'r1'").all()).toEqual([
      {
        id: "r1",
        scan_id: "s1",
        lead_id: "l1",
        locale: "nl",
        status: "pending",
        inserted_at: 40,
        updated_at: 50,
        email_sent_at: null,
        site: "webmcpaudit",
        attempt: 1,
        failed_at: null,
        failure_reason: null,
      },
    ]);
    db.close();
  });

  // The deployed API Worker decodes rows with the pre-0021 ReportRequestRow schema
  // until the follow-up code deploy lands.
  it.effect("decodes a post-0021 row with the pre-0021 ReportRequestRow schema", () =>
    Effect.gen(function* () {
      const OldReportRequestRow = Schema.Struct({
        id: Schema.String,
        scan_id: Schema.String,
        lead_id: Schema.String,
        locale: Schema.String,
        status: Schema.Literals(["pending", "completed"]),
        inserted_at: Schema.Int,
        updated_at: Schema.Int,
        email_sent_at: Schema.NullOr(Schema.Int),
        site: Schema.Literals(["isagentready", "webmcpaudit"]),
      });
      const db = seedPre0021();
      apply(db, (name) => name >= "0021");
      const row = db.prepare("SELECT * FROM report_requests WHERE id = 'r1'").get();
      db.close();
      const decoded = yield* Schema.decodeUnknownEffect(OldReportRequestRow)(row);
      expect(decoded).toEqual({
        id: "r1",
        scan_id: "s1",
        lead_id: "l1",
        locale: "nl",
        status: "pending",
        inserted_at: 40,
        updated_at: 50,
        email_sent_at: null,
        site: "webmcpaudit",
      });
    }),
  );
});

describe("migration 0019", () => {
  it("starts the pause of a site that already has a counted failure", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    const apply = (keep: (name: string) => boolean): void =>
      Arr.forEach(
        Arr.filter(migrations, (migration) => keep(migration.name)),
        (migration) => db.exec(migration.sql),
      );
    apply((name) => name < "0019");
    const site = (id: string, count: number, checkedAt: number | null): void =>
      db.exec(`
        INSERT INTO websites (id, url, domain, inserted_at, updated_at)
          VALUES ('w${id}', 'https://${id}.example', '${id}.example', 0, 0);
        INSERT INTO monitored_sites (id, website_id, status, management_token_digest,
            ownership_checked_at, ownership_failure_count, locale, inserted_at, updated_at)
          VALUES ('${id}', 'w${id}', 'paused', randomblob(32), ${checkedAt}, ${count}, 'en', 0, 7)`);
    site("failed", 2, 5000);
    site("passed", 0, 6000);
    apply((name) => name >= "0019");
    expect(
      db
        .prepare("SELECT id, ownership_failed_at, updated_at FROM monitored_sites ORDER BY id")
        .all(),
    ).toEqual([
      { id: "failed", ownership_failed_at: 5000, updated_at: 7 },
      { id: "passed", ownership_failed_at: null, updated_at: 7 },
    ]);
  });
});

describe("migration 0010", () => {
  const before = Arr.filter(migrations, (migration) => migration.name < "0010");
  const rebuild = Arr.filter(migrations, (migration) => migration.name >= "0010");

  /** A database at version 8 with one published wave of one observation. */
  const versionEight = (): DatabaseSync => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    for (const migration of before) {
      db.exec(migration.sql);
    }
    db.exec(`
      INSERT INTO websites (id, url, domain, inserted_at, updated_at)
        VALUES ('w1', 'https://a.example', 'a.example', 0, 0);
      INSERT INTO benchmark_cohorts (id, version, schema_version, selection_cutoff, cohort_seed,
          selection_algorithm_version, definition, frame_counts, limitations, total_entries,
          inserted_at, updated_at)
        VALUES ('c1', 'c', '1', 0, 's', 'v', '{}', '{}', '[]', 1, 0, 0);
      INSERT INTO benchmark_cohort_entries (id, cohort_id, website_id, frozen_domain,
          frozen_industry, ordinal, selection_hash, inserted_at, updated_at)
        VALUES ('e1', 'c1', 'w1', 'a.example', 'news', 1, 'h', 0, 0);
      INSERT INTO benchmark_reports (id, cohort_id, version, methodology_version, profile,
          analysis_version, intended_rescan_at, status, inserted_at, updated_at)
        VALUES ('r1', 'c1', 'r', '2026-10-30', 'ai_search_visibility', '1', 0, 'collecting', 0, 0);
      INSERT INTO benchmark_observations (id, report_id, cohort_entry_id, status, reason_code,
          inserted_at, updated_at)
        VALUES ('o1', 'r1', 'e1', 'failed', 'scan_initiation_failed', 0, 0);
      UPDATE benchmark_reports SET status = 'published', aggregate_snapshot = '{}', published_at = 1
        WHERE id = 'r1';
    `);
    return db;
  };

  it("keeps the rows and the guard of a published wave", () => {
    const db = versionEight();
    for (const migration of rebuild) {
      db.exec(migration.sql);
    }
    expect(
      db
        .prepare(
          "SELECT id, status, reason_code, document_missing_since FROM benchmark_observations",
        )
        .all(),
    ).toEqual([
      {
        id: "o1",
        status: "failed",
        reason_code: "scan_initiation_failed",
        document_missing_since: null,
      },
    ]);
    expect(() => db.exec("DELETE FROM benchmark_observations")).toThrow(
      /published benchmark observations are immutable/u,
    );
    expect(() => db.exec("UPDATE benchmark_observations SET updated_at = 2")).toThrow(
      /published benchmark observations are immutable/u,
    );
    const names = db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE tbl_name = 'benchmark_observations' ORDER BY name",
      )
      .all();
    expect(names).toEqual([
      { name: "benchmark_observations" },
      { name: "benchmark_observations_cohort_entry_id_index" },
      { name: "benchmark_observations_pending_unscanned_index" },
      { name: "benchmark_observations_published_delete" },
      { name: "benchmark_observations_published_insert" },
      { name: "benchmark_observations_published_update" },
      { name: "benchmark_observations_report_id_cohort_entry_id_index" },
      { name: "benchmark_observations_scan_id_index" },
      { name: "sqlite_autoindex_benchmark_observations_1" },
    ]);
    db.close();
  });

  it("allows scan_document_missing only with a scan and a first failed read", () => {
    const db = versionEight();
    for (const migration of rebuild) {
      db.exec(migration.sql);
    }
    db.exec(`
      INSERT INTO scans (id, website_id, status, inserted_at, updated_at)
        VALUES ('s1', 'w1', 'running', 0, 0);
      INSERT INTO benchmark_reports (id, cohort_id, version, methodology_version, profile,
          analysis_version, intended_rescan_at, status, inserted_at, updated_at)
        VALUES ('r2', 'c1', 'r2', '2026-10-30', 'ai_search_visibility', '1', 0, 'collecting', 0, 0);
    `);
    const insert = (scan: string | null, since: number | null): void => {
      db.prepare(
        `INSERT INTO benchmark_observations (id, report_id, cohort_entry_id, scan_id, status,
            reason_code, document_missing_since, inserted_at, updated_at)
          VALUES (?, 'r2', 'e1', ?, 'unavailable', 'scan_document_missing', ?, 0, 0)`,
      ).run(`o-${scan}-${since}`, scan, since);
    };
    expect(() => insert(null, 1)).toThrow(/CHECK constraint failed/u);
    expect(() => insert("s1", null)).toThrow(/CHECK constraint failed/u);
    insert("s1", 1);
    db.close();
  });
});
