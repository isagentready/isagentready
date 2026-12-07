import * as Arr from "effect/Array";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { migrations } from "./support/migrations.ts";

it("keeps historical totals and distinguishes identity and purpose in the unique index", () => {
  const db = new DatabaseSync(":memory:");
  for (const migration of Arr.filter(migrations, (m) => m.name < "0014")) db.exec(migration.sql);
  db.exec("PRAGMA foreign_keys = OFF");
  const fields =
    "id, import_batch_id, date, metric_key, provider, product, evidence_kind, value_integer, inserted_at, updated_at";
  const values =
    "?, 'batch', '2026-07-01', 'claimed_crawler_requests', 'openai', ?, 'claimed_historical', ?, 0, 0";
  db.prepare(`INSERT INTO outcome_daily_metrics (${fields}) VALUES (${values})`).run(
    "old",
    "search",
    9,
  );
  for (const migration of Arr.filter(migrations, (m) => m.name >= "0014")) db.exec(migration.sql);
  const old = db.prepare("SELECT * FROM outcome_daily_metrics WHERE id = 'old'").get();
  expect(old).toMatchObject({ value_integer: 9, product: "search", crawler_identity: null });
  const insert = db.prepare(
    `INSERT INTO outcome_daily_metrics (${fields},crawler_identity) VALUES (${values},?)`,
  );
  insert.run("one", "search", 1, "alpha");
  insert.run("two", "search", 1, "beta");
  insert.run("three", "training", 1, "alpha");
  expect(() => insert.run("four", "search", 1, "alpha")).toThrow(/UNIQUE constraint/);
  expect(() => insert.run("five", "search", 1, null)).toThrow(/UNIQUE constraint/);
  db.close();
});
