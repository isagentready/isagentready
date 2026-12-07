import * as Arr from "effect/Array";
import { describe, expect, it } from "@effect/vitest";
import { CATEGORY_ORDER } from "../src/palette.ts";
import { reportModel } from "../src/report-model.ts";
import { completeCurrentScan, reportScan, v3 } from "./support/reports.ts";

describe("reportModel", () => {
  it("sorts the categories in the canonical order", () => {
    const scan = completeCurrentScan();
    const report = v3(scan);
    const model = reportModel({ ...report, categories: Arr.reverse(report.categories) }, scan);
    expect(Arr.map(model.categories, (category) => category.id)).toEqual([...CATEGORY_ORDER]);
  });

  it("keeps the ten core recommendations with the largest gain, in a stable order", () => {
    const scan = reportScan();
    const report = v3(scan);
    const template = report.issues[0];
    expect(template).toBeDefined();
    if (template === undefined) {
      return;
    }
    const issues = Arr.map(Arr.range(1, 14), (n) => ({
      ...template,
      name: `issue ${n}`,
      potential_gain: n % 3,
      score_role: n === 13 ? ("bonus" as const) : ("core" as const),
      recommendation: n === 14 ? null : `fix ${n}`,
    }));
    const model = reportModel({ ...report, issues }, scan);
    expect(Arr.map(model.recommendations, (item) => item.name)).toEqual([
      "issue 2",
      "issue 5",
      "issue 8",
      "issue 11",
      "issue 1",
      "issue 4",
      "issue 7",
      "issue 10",
      "issue 3",
      "issue 6",
    ]);
  });

  it("reads the profiles of each source checkpoint", () => {
    const base = reportScan();
    const scan = {
      ...base,
      categories: Arr.map(base.categories, (category) => ({
        ...category,
        checkpoints: Arr.map(category.checkpoints, (checkpoint) => ({
          ...checkpoint,
          profile_applicability: ["ai_search_visibility", "unknown_profile"],
        })),
      })),
    };
    const model = reportModel(v3(scan), scan);
    expect(model.categories[0]?.checkpoints[0]?.profiles).toEqual(["ai_search_visibility"]);
  });

  it("has no headline without a grade", () => {
    const scan = reportScan();
    expect(reportModel({ ...v3(scan), letter_grade: null }, scan).headline).toBeNull();
  });
});
