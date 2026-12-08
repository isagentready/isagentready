import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import type { PageRow } from "@isagentready/db/Rankings";
import { buildView, resolveView } from "../src/build.ts";

const row = (fields: Partial<PageRow>): PageRow => ({
  domain: "alpha.example",
  scanId: "scan-1",
  overallScore: 80,
  letterGrade: "B",
  methodologyVersion: "2027-01",
  completedAt: 1_765_098_000_000,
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
});
