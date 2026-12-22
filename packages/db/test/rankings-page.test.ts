import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import verifySql from "../conversion/verify.sql?raw";
import rebuildSql from "../conversion/rebuild_projections.sql?raw";
import { Rankings } from "../src/Rankings.ts";
import { latestResultsStatement, type PageQuery, trigrams } from "../src/RankingsPageSql.ts";
import { Scanning } from "../src/Scanning.ts";
import { completedScan, defaultCategories, rankedWebsite, website } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";
import { sqliteTestLayer } from "./support/sqlite-client.ts";

const layer = withDatabase(Layer.merge(Rankings.layer, Scanning.layer));

/** The same layer with descending identifiers: each new row has a lower one than the row before. */
const descendingLayer = Layer.merge(Rankings.layer, Scanning.layer).pipe(
  Layer.provideMerge(
    Layer.merge(
      sqliteTestLayer,
      Layer.sync(SecureRandom.SecureRandom, () => {
        const state = { next: 255 };
        return SecureRandom.make((size) => {
          state.next -= 1;
          return new Uint8Array(size).fill(state.next);
        });
      }),
    ),
  ),
);

const query = (fields: Partial<PageQuery> = {}): PageQuery => ({
  page: 1,
  perPage: 25,
  sort: "score_desc",
  category: null,
  industry: null,
  scoreRange: null,
  search: "",
  ...fields,
});

const domains = (rows: ReadonlyArray<{ readonly domain: string }>) =>
  Arr.map(rows, (row) => row.domain);

const checkNames = [
  "ranking_projection",
  "ranking_score_counts",
  "ranking_category_counts",
  "ranked_category_scores",
  "ranked_scans_have_every_category",
  "domain_trigrams",
  "unranked_results",
];

/** The statements of a SQL file without comment lines, split at each `;`. */
const statementsOf = (text: string): ReadonlyArray<string> =>
  Arr.filter(
    Arr.map(Str.split(";")(text), (statement) =>
      Str.trim(
        Arr.join(
          Arr.filter(Str.split("\n")(statement), (line) => !Str.startsWith("--")(Str.trim(line))),
          "\n",
        ),
      ),
    ),
    Str.isNonEmpty,
  );

/** The checks of verify.sql for the projections of 0011, by the name in their result. */
const projectionChecks = Arr.filter(statementsOf(verifySql), (statement) =>
  Arr.some(checkNames, (name) => Str.includes(`'${name}' AS check_name`)(statement)),
);

const problems = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* Effect.forEach(projectionChecks, (statement) =>
    Effect.map(sql.unsafe<Readonly<Record<string, unknown>>>(statement), (rows) => [
      rows[0]?.["check_name"],
      rows[0]?.["problems"],
    ]),
  );
});

const noProblems = Arr.map(checkNames, (name) => [name, 0]);

const categories = (scores: Readonly<Record<string, number>>) =>
  Arr.map(defaultCategories, (category) => ({
    ...category,
    score: scores[category.category] ?? category.score,
  }));

describe("Rankings.pageView", () => {
  it.effect("reads totals from the score counts and orders by score", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("low.example", 30, 1_000);
      yield* rankedWebsite("high.example", 90, 1_000);
      yield* rankedWebsite("tie-old.example", 60, 1_000);
      yield* rankedWebsite("tie-new.example", 60, 2_000);
      yield* website("unranked.example");
      const view = yield* rankings.pageView(query());
      expect(view.scoreCounts).toEqual([
        { score: 30, websites: 1 },
        { score: 60, websites: 2 },
        { score: 90, websites: 1 },
      ]);
      expect(view.searchTotal).toBeNull();
      expect(domains(view.rows)).toEqual([
        "high.example",
        "tie-new.example",
        "tie-old.example",
        "low.example",
      ]);
      expect(Arr.map(view.rows[0]?.categories ?? [], (category) => category.category)).toEqual([
        "access_discovery",
        "readable_content",
        "interaction",
      ]);
      expect(view.rows[0]?.categories[0]).toEqual({
        category: "access_discovery",
        score: 50,
        maxScore: 100,
        weight: 35,
        highlights: [{ checkpointId: "1.1", status: "partial", score: 1, maxScore: 2 }],
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("sorts ascending, by domain and by completion time", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("b.example", 50, 3_000);
      yield* rankedWebsite("a.example", 70, 1_000);
      yield* rankedWebsite("c.example", 50, 2_000);
      expect(domains((yield* rankings.pageView(query({ sort: "score_asc" }))).rows)).toEqual([
        "b.example",
        "c.example",
        "a.example",
      ]);
      expect(domains((yield* rankings.pageView(query({ sort: "domain" }))).rows)).toEqual([
        "a.example",
        "b.example",
        "c.example",
      ]);
      expect(domains((yield* rankings.pageView(query({ sort: "newest" }))).rows)).toEqual([
        "b.example",
        "c.example",
        "a.example",
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("sorts by a category percentage, then by the overall score", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      const plain = yield* website("plain.example");
      const strong = yield* website("strong.example");
      const tie = yield* website("tie.example");
      yield* completedScan(plain.id, { methodologyVersion: "2027-01", score: 90, at: 1_000 });
      yield* completedScan(strong.id, {
        methodologyVersion: "2027-01",
        score: 40,
        at: 1_000,
        headline: {
          status: "scored",
          reason: null,
          categories: [{ id: "access_discovery", weight: 35, percentage: 100 }],
        },
      });
      yield* completedScan(tie.id, { methodologyVersion: "2027-01", score: 95, at: 1_000 });
      const view = yield* rankings.pageView(
        query({ category: "access_discovery", sort: "domain" }),
      );
      expect(domains(view.rows)).toEqual(["strong.example", "tie.example", "plain.example"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("filters by industry and score range, with the counts of the industry", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("bank.example", 80, 1_000, { category: "Finance" });
      yield* rankedWebsite("loan.example", 50, 1_000, { category: "Finance" });
      yield* rankedWebsite("news.example", 75, 1_000, { category: "News" });
      const finance = yield* rankings.pageView(query({ industry: "Finance" }));
      expect(domains(finance.rows)).toEqual(["bank.example", "loan.example"]);
      expect(finance.scoreCounts).toEqual([
        { score: 50, websites: 1 },
        { score: 80, websites: 1 },
      ]);
      const high = yield* rankings.pageView(query({ scoreRange: [70, 100] }));
      expect(domains(high.rows)).toEqual(["bank.example", "news.example"]);
      const highFinance = yield* rankings.pageView(
        query({ industry: "Finance", scoreRange: [70, 100], category: "access_discovery" }),
      );
      expect(domains(highFinance.rows)).toEqual(["bank.example"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("pages with a stable order and an empty page after the end", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* Effect.forEach(Arr.range(1, 7), (index) =>
        rankedWebsite(`site${index}.example`, 50, 1_000),
      );
      const first = yield* rankings.pageView(query({ perPage: 3 }));
      const second = yield* rankings.pageView(query({ perPage: 3, page: 2 }));
      const third = yield* rankings.pageView(query({ perPage: 3, page: 3 }));
      const after = yield* rankings.pageView(query({ perPage: 3, page: 4 }));
      const all = [...first.rows, ...second.rows, ...third.rows];
      expect(new Set(domains(all)).size).toBe(7);
      expect(after.rows).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  // Without a last key, two pages can show one website twice and hide another one.
  it.effect("orders equal results by descending scan identifier in each sort", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      // The scans start in another order than the websites, so only the scan key gives this order.
      const [a, b, c, d] = yield* Effect.all([
        website("a.example"),
        website("b.example"),
        website("c.example"),
        website("d.example"),
      ]);
      const expected = yield* Effect.forEach([b, d, a, c], (site) =>
        Effect.map(
          completedScan(site.id, { score: 50, at: 1_000, methodologyVersion: "2027-01" }),
          (scan) => [site.domain, scan.id],
        ),
      );
      for (const fields of [
        { sort: "score_desc" },
        { sort: "score_asc" },
        { sort: "newest" },
        { category: "access_discovery" },
      ] satisfies ReadonlyArray<Partial<PageQuery>>) {
        const { rows } = yield* rankings.pageView(query(fields));
        expect([fields, Arr.map(rows, (row) => [row.domain, row.scanId])]).toEqual([
          fields,
          expected,
        ]);
      }
    }).pipe(Effect.provide(descendingLayer)),
  );

  it.effect("puts the newest of two equal results first in the category sort", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      // The older scan has the higher identifier and the first domain.
      yield* rankedWebsite("a-old.example", 50, 1_000);
      yield* rankedWebsite("b-new.example", 50, 2_000);
      const view = yield* rankings.pageView(query({ category: "access_discovery" }));
      expect(domains(view.rows)).toEqual(["b-new.example", "a-old.example"]);
    }).pipe(Effect.provide(descendingLayer)),
  );

  it.effect("adds the first domains of the default list, with and without a search", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("low.example", 30, 1_000);
      yield* rankedWebsite("high.example", 90, 1_000);
      yield* rankedWebsite("middle.example", 60, 1_000);
      const top = ["high.example", "middle.example"];
      const lowest = query({ sort: "score_asc" });
      expect((yield* rankings.pageView(lowest, 2)).topDomains).toEqual(top);
      const search = yield* rankings.pageView(query({ search: "low.example" }), 2);
      expect([search.searchTotal, search.topDomains]).toEqual([1, top]);
      expect((yield* rankings.pageView(lowest)).topDomains).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("finds a substring with the trigram index and a short text as a prefix", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("stripe.com", 80, 1_000);
      yield* rankedWebsite("mystripes.example", 60, 1_000);
      yield* rankedWebsite("other.example", 70, 1_000);
      const substring = yield* rankings.pageView(query({ search: "stripe" }));
      expect(substring.searchTotal).toBe(2);
      expect(domains(substring.rows)).toEqual(["stripe.com", "mystripes.example"]);
      const prefix = yield* rankings.pageView(query({ search: "st" }));
      expect(domains(prefix.rows)).toEqual(["stripe.com"]);
      const none = yield* rankings.pageView(query({ search: "zzz" }));
      expect(none.searchTotal).toBe(0);
      expect(none.rows).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("treats markup, LIKE wildcards and quotes in a search as plain text", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("a_b.example", 80, 1_000);
      yield* rankedWebsite("axb.example", 70, 1_000);
      for (const search of ["a_b", "%", "_", "'; DROP TABLE websites; --", "<script>", "\\"]) {
        const view = yield* rankings.pageView(query({ search }));
        const expected = search === "a_b" ? ["a_b.example"] : [];
        expect([search, domains(view.rows)]).toEqual([search, expected]);
        expect(view.searchTotal).toBe(expected.length);
      }
      const view = yield* rankings.pageView(query({ search: Str.repeat(100)("x") }));
      expect(view.rows).toEqual([]);
      // D1 refuses a LIKE pattern over 50 bytes; a long search must still answer.
      yield* rankedWebsite(`${Str.repeat(61)("a")}.example`, 60, 1_000);
      const long = yield* rankings.pageView(query({ search: Str.repeat(60)("a") }));
      expect(long.searchTotal).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps the projections equal to verify.sql through the scan lifecycle", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { website: site } = yield* rankedWebsite("life.example", 40, 1_000, {
        category: "Tech",
      });
      yield* completedScan(site.id, {
        methodologyVersion: "2027-01",
        score: 85,
        at: 5_000,
        categories: categories({ semantics: 3 }),
      });
      yield* rankedWebsite("gone.example", 20, 1_000);
      yield* sql`UPDATE websites SET category = 'Food' WHERE id = ${site.id}`;
      yield* sql`UPDATE websites SET domain = 'renamed.example' WHERE domain = 'life.example'`;
      yield* sql`DELETE FROM websites WHERE domain = 'gone.example'`;
      expect(yield* problems).toEqual(noProblems);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("rebuilds the projections after a load without triggers", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* rankedWebsite("one.example", 40, 1_000);
      yield* rankedWebsite("two.example", 90, 1_000);
      yield* rankedWebsite("historical.example", 80, 1_000, { methodologyVersion: "2026-10-30" });
      yield* sql`DELETE FROM unranked_results`;
      expect(yield* problems).toContainEqual(["unranked_results", 1]);
      yield* sql`DELETE FROM ranking_score_counts`;
      yield* sql`DELETE FROM ranked_category_scores`;
      yield* sql`DELETE FROM website_trigrams`;
      expect(yield* problems).not.toEqual(noProblems);
      yield* Effect.forEach(statementsOf(rebuildSql), (statement) => sql.unsafe(statement), {
        discard: true,
      });
      expect(yield* problems).toEqual(noProblems);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Rankings.homeActivity", () => {
  const WEEK = 604_800_000;
  const notMeasurable = { status: "not_measurable", reason: "challenge", categories: [] } as const;

  it.effect("merges ranked and not measurable results, newest first", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("old.example", 90, 1_000);
      yield* rankedWebsite("middle.example", 70, 2_000);
      const blocked = yield* website("blocked.example");
      yield* completedScan(blocked.id, {
        methodologyVersion: "2027-01",
        score: 0,
        at: 3_000,
        headline: notMeasurable,
      });
      yield* rankedWebsite("new.example", 50, 4_000);
      const activity = yield* rankings.homeActivity(3);
      expect(activity.latest).toEqual([
        { domain: "new.example", score: 50, letterGrade: "C", completedAt: 4_000 },
        { domain: "blocked.example", score: null, letterGrade: null, completedAt: 3_000 },
        { domain: "middle.example", score: 70, letterGrade: "B", completedAt: 2_000 },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("counts the new websites with a completed scan per week", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      for (const [domain, at] of [
        ["a.example", 10 * WEEK],
        ["b.example", 11 * WEEK - 1],
        ["c.example", 12 * WEEK],
      ] as const) {
        yield* TestClock.setTime(at);
        yield* completedScan((yield* website(domain)).id, { score: 60, at });
      }
      // A website whose scan did not complete is not a scanned website.
      yield* website("no-scan.example");
      expect((yield* rankings.homeActivity(4)).weeks).toEqual([
        { week: 10, websites: 2 },
        { week: 12, websites: 1 },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads the latest results from an index, not from a full table", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const statement = latestResultsStatement(4);
      const plan = yield* sql.unsafe<{ readonly detail: string }>(
        `EXPLAIN QUERY PLAN ${statement.sql}`,
        statement.params,
      );
      const details = Arr.map(plan, (step) => step.detail);
      expect(Arr.filter(details, (detail) => /^SCAN (w|u|s)$/u.test(detail))).toEqual([]);
      expect(details).toContainEqual(expect.stringContaining("unranked_results_by_group"));
    }).pipe(Effect.provide(layer)),
  );
});

describe("Rankings.listSizes", () => {
  it.effect("counts the ranked websites per industry and the websites without a rank", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("bank.example", 90, 1_000, { category: "Finance" });
      yield* rankedWebsite("broker.example", 70, 2_000, { category: "Finance" });
      yield* rankedWebsite("other.example", 60, 3_000);
      const blocked = yield* website("blocked.example");
      yield* completedScan(blocked.id, {
        methodologyVersion: "2027-01",
        score: 0,
        at: 4_000,
        headline: { status: "not_measurable", reason: "challenge", categories: [] },
      });
      expect(yield* rankings.listSizes).toEqual({
        industries: [{ industry: "Finance", websites: 2 }],
        unranked: { "not-measurable": 1, incomplete: 0, historical: 0 },
      });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE unranked_results SET result_group = 'incomplete'`;
      expect((yield* rankings.listSizes).unranked).toEqual({
        "not-measurable": 0,
        incomplete: 1,
        historical: 0,
      });
      yield* sql`UPDATE unranked_results SET result_group = 'historical'`;
      expect((yield* rankings.listSizes).unranked).toEqual({
        "not-measurable": 0,
        incomplete: 0,
        historical: 1,
      });
    }).pipe(Effect.provide(layer)),
  );
});

describe("Rankings.rankOf", () => {
  it.effect("gives the place of each row of the default list, also for equal scores", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("low.example", 30, 1_000);
      yield* rankedWebsite("high.example", 90, 1_000);
      yield* rankedWebsite("tie-old.example", 60, 1_000);
      yield* rankedWebsite("tie-new.example", 60, 2_000);
      yield* rankedWebsite("tie-same-time.example", 60, 2_000);
      const { rows } = yield* rankings.pageView(query());
      const positions = yield* Effect.forEach(rows, (row) => rankings.rankOf(row.scanId));
      expect(positions).toEqual(
        Arr.map(rows, (_, index) =>
          Option.some({ rank: index + 1, total: rows.length, median: 60 }),
        ),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("gives no place to a scan that is not the ranked one", () =>
    Effect.gen(function* () {
      const rankings = yield* Rankings;
      yield* rankedWebsite("ranked.example", 30, 1_000);
      expect(yield* rankings.rankOf("missing")).toEqual(Option.none());
    }).pipe(Effect.provide(layer)),
  );
});

describe("RankingsPageSql helpers", () => {
  it("splits a text into distinct trigrams by code point", () => {
    expect(trigrams("abcab")).toEqual(["abc", "bca", "cab"]);
    expect(trigrams("ab")).toEqual([]);
    expect(trigrams("\u{1F600}ab")).toEqual(["\u{1F600}ab"]);
  });
});
