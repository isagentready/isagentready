import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as SqlClient from "effect/sql/SqlClient";
import { GRADE_RANGES, Rankings } from "../src/Rankings.ts";
import { Scanning } from "../src/Scanning.ts";
import {
  completedScan,
  defaultCategories,
  pendingScan,
  rankedWebsite,
  website,
} from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";

const layer = withDatabase(Layer.merge(Rankings.layer, Scanning.layer));

const domains = (entries: ReadonlyArray<{ readonly domain: string }>) =>
  Arr.map(entries, (entry) => entry.domain);

describe("Rankings.summaries", () => {
  it.effect("returns an empty page when no completed scans exist", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* website("empty.example");
      const page = yield* rankings.summaries();
      expect(page).toEqual({ entries: [], total: 0, page: 1, perPage: 25, totalPages: 0 });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("orders by overall score, then completion time, newest first", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("low.example", 30, 1_000);
      yield* rankedWebsite("high.example", 90, 1_000);
      yield* rankedWebsite("tie-old.example", 60, 1_000);
      yield* rankedWebsite("tie-new.example", 60, 2_000);
      const page = yield* rankings.summaries();
      expect(domains(page.entries)).toEqual([
        "high.example",
        "tie-new.example",
        "tie-old.example",
        "low.example",
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("uses the most recent completed scan of each website", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      const { website: site } = yield* rankedWebsite("site.example", 40, 1_000);
      const newer = yield* completedScan(site.id, {
        methodologyVersion: "2027-01",
        score: 80,
        at: 10_000_000,
      });
      const page = yield* rankings.summaries();
      expect(page.total).toBe(1);
      expect(page.entries[0]?.id).toBe(newer.id);
      expect(page.entries[0]?.ranking_overall_score).toBe(80);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("ignores pending and failed scans", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      const scanning = yield* Scanning;
      const { website: site, scan } = yield* rankedWebsite("site.example", 55, 1_000);
      const pending = yield* pendingScan(site.id);
      const other = yield* website("failed.example");
      const failed = yield* pendingScan(other.id);
      yield* scanning.failScan(failed.id, "boom");
      const page = yield* rankings.summaries();
      expect(Arr.map(page.entries, (entry) => entry.id)).toEqual([scan.id]);
      expect(pending.status).toBe("pending");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("filters by grade range with inclusive bounds", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      for (const [domain, score] of [
        ["s0.example", 0],
        ["s39.example", 39],
        ["s40.example", 40],
        ["s69.example", 69],
        ["s70.example", 70],
        ["s100.example", 100],
      ] as const) {
        yield* rankedWebsite(domain, score, 1_000);
      }
      const low = yield* rankings.summaries({ gradeRange: "low" });
      const mid = yield* rankings.summaries({ gradeRange: "mid" });
      const high = yield* rankings.summaries({ gradeRange: "high" });
      expect(domains(low.entries)).toEqual(["s39.example", "s0.example"]);
      expect(domains(mid.entries)).toEqual(["s69.example", "s40.example"]);
      expect(domains(high.entries)).toEqual(["s100.example", "s70.example"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("answers a search longer than the LIKE pattern limit of D1", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      const domain = `${Str.repeat(60)("a")}.example`;
      yield* rankedWebsite(domain, 50, 1_000);
      const page = yield* rankings.summaries({ search: Str.repeat(60)("A") });
      expect(domains(page.entries)).toEqual([domain]);
      expect(page.total).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("searches the domain without regard to case, with LIKE characters escaped", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("alpha-shop.example", 50, 1_000);
      yield* rankedWebsite("beta.example", 60, 1_000);
      yield* rankedWebsite("a_b.example", 70, 1_000);
      expect(domains((yield* rankings.summaries({ search: "SHOP" })).entries)).toEqual([
        "alpha-shop.example",
      ]);
      expect(domains((yield* rankings.summaries({ search: "a_b" })).entries)).toEqual([
        "a_b.example",
      ]);
      expect((yield* rankings.summaries({ search: "%" })).total).toBe(0);
      expect((yield* rankings.summaries({ search: "" })).total).toBe(3);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("paginates and reports the page count", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      for (const index of Arr.range(1, 5)) {
        yield* rankedWebsite(`site${index}.example`, index * 10, 1_000);
      }
      const second = yield* rankings.summaries({ page: 2, perPage: 2 });
      expect(domains(second.entries)).toEqual(["site3.example", "site2.example"]);
      expect(second.total).toBe(5);
      expect(second.totalPages).toBe(3);
      const clamped = yield* rankings.summaries({ page: 1_000_000, perPage: 2 });
      expect(clamped.page).toBe(10_000);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("sorts by score ascending, by domain and by newest", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("b.example", 50, 3_000);
      yield* rankedWebsite("c.example", 20, 1_000);
      yield* rankedWebsite("a.example", 80, 2_000);
      expect(domains((yield* rankings.summaries({ sort: "score_asc" })).entries)).toEqual([
        "c.example",
        "b.example",
        "a.example",
      ]);
      expect(domains((yield* rankings.summaries({ sort: "domain" })).entries)).toEqual([
        "a.example",
        "b.example",
        "c.example",
      ]);
      expect(domains((yield* rankings.summaries({ sort: "newest" })).entries)).toEqual([
        "b.example",
        "a.example",
        "c.example",
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("sorts by the normalized category percentage, which overrides the sort option", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      const withSecurity = (score: number, maxScore: number) =>
        Arr.map(defaultCategories, (category) =>
          category.category === "security" ? { ...category, score, maxScore } : category,
        );
      const raw = yield* website("raw.example");
      yield* completedScan(raw.id, {
        methodologyVersion: "2027-01",
        score: 90,
        at: 1_000,
        categories: withSecurity(15, 30),
      });
      const ratio = yield* website("ratio.example");
      yield* completedScan(ratio.id, {
        methodologyVersion: "2027-01",
        score: 10,
        at: 1_000,
        categories: withSecurity(9, 10),
      });
      const page = yield* rankings.summaries({ category: "security", sort: "score_asc" });
      expect(domains(page.entries)).toEqual(["ratio.example", "raw.example"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("filters by industry and combines it with the grade range", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("shop-high.example", 80, 1_000, { category: "retail" });
      yield* rankedWebsite("shop-low.example", 20, 1_000, { category: "retail" });
      yield* rankedWebsite("bank.example", 85, 1_000, { category: "finance" });
      expect(domains((yield* rankings.summaries({ industry: "retail" })).entries)).toEqual([
        "shop-high.example",
        "shop-low.example",
      ]);
      expect(
        domains((yield* rankings.summaries({ industry: "retail", gradeRange: "high" })).entries),
      ).toEqual(["shop-high.example"]);
      expect((yield* rankings.summaries({ industry: "unknown" })).total).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps a website with a rank only when rankNlOnly is set", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("seeded.example", 50, 1_000, { rankNl: 1 });
      yield* rankedWebsite("other.example", 60, 1_000);
      expect(domains((yield* rankings.summaries({ rankNlOnly: true })).entries)).toEqual([
        "seeded.example",
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("repairs the materialized latest scan after a deletion", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      const sql = yield* SqlClient.SqlClient;
      const { website: site, scan: first } = yield* rankedWebsite("site.example", 40, 1_000);
      const second = yield* completedScan(site.id, {
        methodologyVersion: "2027-01",
        score: 70,
        at: 10_000_000,
      });
      expect((yield* rankings.summaries()).entries[0]?.id).toBe(second.id);
      yield* sql`DELETE FROM scans WHERE id = ${second.id}`;
      expect((yield* rankings.summaries()).entries[0]?.id).toBe(first.id);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Rankings.rows", () => {
  it.effect("adds the categories with at most four highlights, failures first", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      const site = yield* website("site.example");
      const checkpoints = Arr.map(
        [
          ["c.pass", "pass", 10],
          ["c.fail-small", "fail", 2],
          ["c.partial", "partial", 5],
          ["c.fail-big", "fail", 8],
          ["c.skip", "skip", 1],
        ] as const,
        ([checkpointId, status, maxScore]) => ({
          checkpointId,
          status,
          score: status === "pass" ? maxScore : 0,
          maxScore,
          reasonCode: null,
          evidenceTier: null,
          scoreRole: null,
        }),
      );
      const categories = [
        { category: "discovery" as const, score: 5, maxScore: 26, weight: 30, checkpoints },
        { category: "security" as const, score: 0, maxScore: 0, weight: 15, checkpoints: [] },
      ];
      const scan = yield* completedScan(site.id, {
        methodologyVersion: "2027-01",
        score: 50,
        at: 1_000,
        categories,
      });
      const page = yield* rankings.rows();
      expect(page.entries[0]?.categories).toEqual([
        {
          category: "discovery",
          score: 5,
          maxScore: 26,
          weight: 30,
          checkpoints: [
            { checkpointId: "c.fail-big", status: "fail", score: 0, maxScore: 8 },
            { checkpointId: "c.fail-small", status: "fail", score: 0, maxScore: 2 },
            { checkpointId: "c.partial", status: "partial", score: 0, maxScore: 5 },
            { checkpointId: "c.pass", status: "pass", score: 10, maxScore: 10 },
          ],
        },
        { category: "security", score: 0, maxScore: 0, weight: 15, checkpoints: [] },
      ]);
      expect(page.entries[0]?.id).toBe(scan.id);
    }).pipe(Effect.provide(layer)),
  );

  // 150 scan ids in one JSON parameter: one statement, under the limit of 100 parameters.
  it.effect("reads the categories of many scans in one statement", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      const scans = yield* Effect.forEach(Arr.range(1, 150), (index) =>
        rankedWebsite(`site${index}.example`, index % 100, 1_000),
      );
      const categories = yield* rankings.categoriesByScan(Arr.map(scans, ({ scan }) => scan.id));
      expect(categories.size).toBe(150);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Rankings.stats, countRanked and badge", () => {
  it.effect("computes the bands from the latest scan of each website", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      expect(yield* rankings.stats(GRADE_RANGES)).toEqual({
        total: 0,
        avgScore: 0,
        green: 0,
        orange: 0,
        red: 0,
      });
      const { website: site } = yield* rankedWebsite("a.example", 10, 1_000, {
        category: "retail",
      });
      yield* completedScan(site.id, { methodologyVersion: "2027-01", score: 75, at: 10_000_000 });
      yield* rankedWebsite("b.example", 50, 1_000, { category: "retail" });
      yield* rankedWebsite("c.example", 20, 1_000, { category: "finance" });
      expect(yield* rankings.stats(GRADE_RANGES)).toEqual({
        total: 3,
        avgScore: 48,
        green: 1,
        orange: 1,
        red: 1,
      });
      expect(yield* rankings.stats(GRADE_RANGES, "retail")).toEqual({
        total: 2,
        avgScore: 63,
        green: 1,
        orange: 1,
        red: 0,
      });
      expect((yield* rankings.stats(GRADE_RANGES, "none")).total).toBe(0);
      expect(yield* rankings.countRanked).toBe(3);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("returns the badge of the latest ranked scan only", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      const { website: site } = yield* rankedWebsite("badge.example", 30, 1_000);
      yield* completedScan(site.id, { methodologyVersion: "2027-01", score: 96, at: 10_000_000 });
      yield* pendingScan(site.id);
      expect(Option.getOrNull(yield* rankings.badge("badge.example"))).toEqual({
        domain: "badge.example",
        score: 96,
        grade: "A+",
      });
      yield* website("unranked.example");
      expect(Option.isNone(yield* rankings.badge("unranked.example"))).toBe(true);
      expect(Option.isNone(yield* rankings.badge("unknown.example"))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );
});
