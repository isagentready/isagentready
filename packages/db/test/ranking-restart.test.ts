/**
 * Migration 0013: the restart of the rankings under methodology 2027-01
 * (decision D5). A scan of an older version keeps its score and leaves the
 * ranking; a scan of 2027-01 keeps its rank.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { Rankings } from "../src/Rankings.ts";
import { Scanning } from "../src/Scanning.ts";
import { completedScan, rankedWebsite } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";

const layer = withDatabase(Layer.merge(Rankings.layer, Scanning.layer));

describe("migration 0013: the ranking restart", () => {
  it.effect("withdraws a site when its latest completion has no rank", () =>
    Effect.gen(function* () {
      const current = yield* rankedWebsite("site.example", 90, 1_000, {
        methodologyVersion: "2027-01",
      });
      const later = yield* completedScan(current.website.id, {
        score: 85,
        at: 2_000,
        methodologyVersion: "2027-01",
      });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE scans SET overall_score = NULL, letter_grade = NULL, ranking_overall_score = NULL WHERE id = ${later.id}`;
      const rankings = yield* Rankings;
      expect((yield* rankings.summaries({})).entries).toEqual([]);
      expect(yield* sql`SELECT score FROM ranking_score_counts WHERE websites > 0`).toEqual([]);
      expect(yield* sql`SELECT website_id FROM ranked_category_scores`).toEqual([]);
      yield* sql`DELETE FROM scans WHERE id = ${later.id}`;
      expect((yield* rankings.summaries({})).entries[0]?.id).toBe(current.scan.id);
      yield* completedScan(current.website.id, {
        score: 95,
        at: 3_000,
        methodologyVersion: "2026-10-30",
      });
      expect((yield* rankings.summaries({})).entries).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("removes older scans from the ranking and keeps their score", () =>
    Effect.gen(function* () {
      const older = yield* rankedWebsite("older.example", 90, 1_000, {
        methodologyVersion: "2026-10-30",
      });
      yield* rankedWebsite("current.example", 80, 2_000, { methodologyVersion: "2027-01" });
      const sql = yield* SqlClient.SqlClient;
      const page = yield* (yield* Rankings).summaries({});
      expect(Arr.map(page.entries, (entry) => entry.domain)).toEqual(["current.example"]);
      const rows = yield* sql<{ readonly overall_score: number | null }>`
        SELECT overall_score FROM scans WHERE id = ${older.scan.id}`;
      expect(rows[0]?.overall_score).toBe(90);
    }).pipe(Effect.provide(layer)),
  );
});

describe("migration 0015: unranked pages", () => {
  it.effect("paginates tied completions by scan id within one outcome group", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO websites (id, url, domain, inserted_at, updated_at) VALUES
        ('a', 'https://a.example', 'a.example', 0, 0), ('b', 'https://b.example', 'b.example', 0, 0),
        ('c', 'https://c.example', 'c.example', 0, 0), ('d', 'https://d.example', 'd.example', 0, 0)`;
      yield* sql`INSERT INTO scans (id, website_id, status, methodology_version, completed_at, inserted_at,
        updated_at, document_sha256, ranking_projection_version, ranking_headline) VALUES
        ('s1', 'a', 'completed', '2027-01', 2, 0, 2, zeroblob(32), 3, '{"status":"not_measurable","reason":"access_blocked"}'),
        ('s3', 'b', 'completed', '2027-01', 2, 0, 2, zeroblob(32), 3, '{"status":"not_measurable","reason":"access_error"}'),
        ('s4', 'c', 'completed', '2027-01', 1, 0, 1, zeroblob(32), 3, '{"status":"not_measurable","reason":"access_challenge"}'),
        ('s5', 'd', 'completed', '2027-01', 3, 0, 3, zeroblob(32), 3, '{"status":"incomplete","reason":"checker_failed"}')`;
      const rankings = yield* Rankings;
      const first = yield* rankings.unranked("not-measurable", 2, 0);
      const next = yield* rankings.unranked("not-measurable", 2, 2);
      expect(Arr.map(first, (row) => row.domain)).toEqual(["b.example", "a.example"]);
      expect(Arr.map(next, (row) => row.domain)).toEqual(["c.example"]);
      expect(yield* rankings.unranked("incomplete", 2, 0)).toEqual([
        {
          domain: "d.example",
          scanId: "s5",
          reason: "checker_failed",
          methodologyVersion: "2027-01",
          completedAt: 3,
        },
      ]);
    }).pipe(Effect.provide(layer)),
  );
});
