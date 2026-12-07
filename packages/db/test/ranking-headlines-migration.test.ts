import { strict as assert } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "@effect/vitest";
import { pageStatements } from "../src/RankingsPageSql.ts";
import rebuild from "../conversion/rebuild_projections.sql?raw";
import { migrations } from "./support/migrations.ts";

const upgraded = (): DatabaseSync => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const migration of migrations) {
    if (migration.name === "0015_ranking_headlines.sql") {
      db.exec(`
        INSERT INTO websites (id, url, domain, inserted_at, updated_at) VALUES
          ('a', 'https://a.example', 'a.example', 0, 0),
          ('b', 'https://b.example', 'b.example', 0, 0);
        INSERT INTO scans (id, website_id, status, methodology_version, overall_score,
          ranking_overall_score, ranking_projection_version, completed_at, inserted_at,
          updated_at, document_sha256) VALUES
          ('a1', 'a', 'completed', '2026-10-30', 70, 70, 2, 1, 1, 1, zeroblob(32)),
          ('a2', 'a', 'pending', '2027-01', NULL, NULL, NULL, NULL, 2, 2, NULL),
          ('b1', 'b', 'completed', '2027-01', 80, 80, 2, 1, 1, 1, zeroblob(32));
      `);
    }
    db.exec(migration.sql);
  }
  return db;
};

const groups = (db: DatabaseSync) =>
  db.prepare("SELECT scan_id, result_group, reason FROM unranked_results ORDER BY scan_id").all();

describe("migration 0015", () => {
  it("withholds a stale score until the same score has a verified headline", () => {
    const db = upgraded();
    const ranks = () =>
      db.prepare("SELECT latest_ranked_scan_id FROM websites WHERE id = 'b'").get();
    const hidden = { latest_ranked_scan_id: null };
    expect(ranks()).toEqual(hidden);
    expect(db.prepare("SELECT ranking_overall_score FROM scans WHERE id = 'b1'").get()).toEqual({
      ranking_overall_score: 80,
    });
    db.exec(
      `UPDATE scans SET ranking_headline = '{"status":"scored","categories":[]}' WHERE id = 'b1'`,
    );
    expect(ranks()).toEqual(hidden);
    db.exec("UPDATE scans SET ranking_projection_version = 3 WHERE id = 'b1'");
    expect(ranks()).toEqual({ latest_ranked_scan_id: "b1" });
    db.exec("UPDATE scans SET ranking_headline = NULL WHERE id = 'b1'");
    expect(ranks()).toEqual(hidden);
    db.close();
  });

  it("keeps the previous completion until a scan completes and restores it after deletion", () => {
    const db = upgraded();
    const historical = { scan_id: "a1", result_group: "historical", reason: null };
    expect(groups(db)).toEqual([historical]);
    expect(db.prepare("SELECT overall_score FROM scans WHERE id = 'a1'").get()).toEqual({
      overall_score: 70,
    });
    db.exec(`UPDATE scans SET status = 'completed', completed_at = 1, document_sha256 = zeroblob(32), ranking_projection_version = 3,
      ranking_headline = '{"status":"not_measurable","reason":"access_gate"}' WHERE id = 'a2'`);
    expect(groups(db)).toEqual([
      { scan_id: "a2", result_group: "not-measurable", reason: "access_gate" },
    ]);
    db.exec(`UPDATE scans SET ranking_headline = '{"status":"incomplete","reason":"not_measured"}'
      WHERE id = 'a2'`);
    expect(groups(db)).toEqual([
      { scan_id: "a2", result_group: "incomplete", reason: "not_measured" },
    ]);
    db.exec(`UPDATE scans SET ranking_headline = '{"status":"scored","categories":[
        {"id":"access_discovery","percentage":75},{"id":"agent_interfaces","percentage":null}]}',
      ranking_overall_score = 75, ranking_projection_version = 3 WHERE id = 'a2'`);
    expect(
      db.prepare("SELECT scan_id, category, percentage FROM ranked_category_scores").all(),
    ).toEqual([{ scan_id: "a2", category: "access_discovery", percentage: 75 }]);
    expect(groups(db)).toEqual([]);
    db.exec("DELETE FROM scans WHERE id = 'a2'");
    expect(groups(db)).toEqual([historical]);
    db.close();
  });

  it("counts a category page by industry and grade without reading website rows", () => {
    const db = upgraded();
    db.exec(`UPDATE websites SET category = 'Finance' WHERE id = 'b';
      UPDATE scans SET ranking_headline = '{"status":"scored","categories":[{"id":"interaction","percentage":0}]}',
        ranking_projection_version = 3 WHERE id = 'b1'`);
    const count = (industry: string | null, scoreRange: readonly [number, number] | null) => {
      const statement = pageStatements(
        {
          page: 2,
          perPage: 1,
          industry,
          scoreRange,
          category: "interaction",
          sort: "score_desc",
          search: "",
        },
        "[]",
      ).searchTotal;
      assert(statement !== null);
      const queryPlan = db.prepare(`EXPLAIN QUERY PLAN ${statement.sql}`).all(...statement.params);
      expect(queryPlan).toContainEqual(
        expect.objectContaining({
          detail: expect.stringMatching(/SEARCH ranking_category_counts USING PRIMARY KEY/u),
        }),
      );
      return db.prepare(statement.sql).get(...statement.params)?.["total"];
    };
    expect(count(null, null)).toBe(1);
    expect(count("Finance", [80, 90])).toBe(1);
    expect(count("Finance", [0, 79])).toBe(0);
    db.exec("UPDATE websites SET category = 'News' WHERE id = 'b'");
    expect(count("Finance", null)).toBe(0);
    expect(count("News", null)).toBe(1);
    db.exec("DELETE FROM scans WHERE id = 'b1'");
    expect(count(null, null)).toBe(0);
    db.close();
  });

  it("rebuilds the counts from loaded scans when the copy has no triggers", () => {
    const db = upgraded();
    for (const { name } of db
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'trigger'")
      .all()) {
      db.exec(`DROP TRIGGER "${String(name)}"`);
    }
    db.exec(`UPDATE scans SET ranking_headline = '{"status":"scored","categories":[{"id":"interaction","percentage":0}]}',
      ranking_projection_version = 3 WHERE id = 'b1'`);
    db.exec(rebuild);
    expect(
      db
        .prepare(
          "SELECT score, websites FROM ranking_score_counts WHERE industry = '' AND websites > 0",
        )
        .all(),
    ).toEqual([{ score: 80, websites: 1 }]);
    expect(
      db
        .prepare(
          "SELECT category, score, websites FROM ranking_category_counts WHERE industry = ''",
        )
        .all(),
    ).toEqual([{ category: "interaction", score: 80, websites: 1 }]);
    expect(groups(db)).toEqual([{ scan_id: "a1", result_group: "historical", reason: null }]);
    db.close();
  });

  it("rebuilds projections with active triggers when unranked websites have stale category scores", () => {
    const db = upgraded();
    db.exec(`
      INSERT INTO websites (id, url, domain, inserted_at, updated_at) VALUES
        ('c', 'https://c.example', 'c.example', 0, 0),
        ('d', 'https://d.example', 'd.example', 0, 0);
      UPDATE scans SET ranking_headline = '{"status":"scored","categories":[{"id":"interaction","percentage":50}]}',
        ranking_projection_version = 3 WHERE id = 'b1';
      INSERT INTO ranked_category_scores (website_id, category, percentage, industry, overall_score,
        completed_at, scan_id, domain) VALUES
        ('c', 'interaction', 40, NULL, 80, 1, 'c1', 'c.example'),
        ('d', 'interaction', 30, NULL, 80, 1, 'd1', 'd.example');
    `);
    db.exec(rebuild);
    expect(
      db
        .prepare(
          "SELECT category, score, websites FROM ranking_category_counts WHERE industry = '' AND websites > 0",
        )
        .all(),
    ).toEqual([{ category: "interaction", score: 80, websites: 1 }]);
    expect(db.prepare("SELECT website_id, category FROM ranked_category_scores").all()).toEqual([
      { website_id: "b", category: "interaction" },
    ]);
    db.close();
  });
});
