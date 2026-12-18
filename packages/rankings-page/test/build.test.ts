import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import type { PageRow } from "@isagentready/db/Rankings";
import { buildHomeView, buildView, resolveView } from "../src/build.ts";

const row = (fields: Partial<PageRow>): PageRow => ({
  domain: "alpha.example",
  scanId: "scan-1",
  overallScore: 80,
  letterGrade: "B",
  methodologyVersion: "2027-01",
  completedAt: 1_765_098_000_000,
  industry: null,
  categories: [],
  ...fields,
});

const build = (rows: ReadonlyArray<PageRow>) =>
  buildView({
    industry: null,
    resolved: resolveView({}, null, null),
    defaultCategory: null,
    data: {
      scoreCounts: [{ score: 80, websites: rows.length }],
      searchTotal: null,
      rows,
      topDomains: [],
    },
    checkpointName: (id) => id,
  });

describe("buildView", () => {
  it("gives each row the completion time of its ranked scan", () => {
    const view = build([row({}), row({ domain: "beta.example", completedAt: null })]);
    expect(Arr.map(view.rows, (item) => item.completedAt)).toEqual([1_765_098_000_000, null]);
  });

  it("labels the industry of a row, and gives no label to an unknown or missing one", () => {
    const view = build([row({ industry: "Finance" }), row({ industry: "Nope" }), row({})]);
    expect(Arr.map(view.rows, (item) => item.industry)).toEqual(["Finance", null, null]);
  });
});

describe("buildHomeView", () => {
  const home = (
    weeks: ReadonlyArray<{ readonly week: number; readonly websites: number }>,
    scoreCounts: ReadonlyArray<{ readonly score: number; readonly websites: number }> = [],
  ) =>
    buildHomeView(
      { scoreCounts, searchTotal: null, rows: [], topDomains: [] },
      {
        latest: [
          { domain: "www.alpha.example", score: 92, letterGrade: null, completedAt: 2 },
          { domain: "beta.example", score: null, letterGrade: null, completedAt: 1 },
        ],
        weeks,
      },
      (id) => id,
    ).activity;

  it("gives a score and a grade only to a measurable result", () => {
    expect(Arr.map(home([])?.latest ?? [], (scan) => scan.result)).toEqual([
      { score: 92, grade: "A" },
      null,
    ]);
  });

  it("adds the websites per week and repeats the number in a week without a new website", () => {
    const activity = home([
      { week: 10, websites: 5 },
      { week: 12, websites: 2 },
    ]);
    expect(activity?.growth).toEqual([5, 5, 7]);
    expect(activity?.scanned).toBe(7);
  });

  it("shows the last twelve weeks and counts the websites before them", () => {
    const weeks = Arr.map(Arr.range(1, 20), (week) => ({ week, websites: 1 }));
    expect(home(weeks)?.growth).toEqual(Arr.range(9, 20));
  });

  it("gives an empty line without websites", () => {
    expect(home([])).toMatchObject({ growth: [], scanned: 0 });
  });

  it("counts the ranked websites per grade, from F to A", () => {
    const counts = Arr.map([39, 40, 60, 75, 89, 90], (score) => ({ score, websites: 1 }));
    expect(home([], counts)?.distribution).toEqual([
      { grade: "F", websites: 1 },
      { grade: "D", websites: 1 },
      { grade: "C", websites: 1 },
      { grade: "B", websites: 2 },
      { grade: "A", websites: 1 },
    ]);
  });
});
