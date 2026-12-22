/**
 * A new methodology version is data and one aggregate function. This test
 * registers a toy version with another category structure, another
 * aggregate (a gate on one category), other checkpoint points and other
 * grade bands, and scores one result under the toy version and under the
 * current version.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import { elixirRules, methodologyVersion, supportedVersions } from "../src/methodology.ts";
import {
  actionImpact,
  makeMethodologyRegistry,
  methodologyRegistry,
} from "../src/methodology-registry.ts";
import {
  calculateCategoryPercentage,
  categoryNameOf,
  categoryTotals,
  type CheckpointRule,
  defineMethodology,
  type MethodologyScore,
} from "../src/scoring.ts";
import { checkpoint, completeCurrentContract } from "./support/scoring.ts";

const rule = (category: string, points?: number): CheckpointRule => ({
  category,
  score_role: "core",
  applicability: "always",
  surfaces: ["website"],
  ...(points === undefined ? {} : { points }),
});

/**
 * The toy version has two categories. `findable` holds the discovery and
 * structured data checkpoints, `usable` the semantics and security
 * checkpoints. The headline is the weighted average, but a `usable` score
 * under 50 % caps the headline at 49. Each 1.x checkpoint is worth 4 points.
 */
const toy = defineMethodology({
  version: "2027-01-01",
  categories: [
    { id: "findable", weight: 0.5 },
    { id: "usable", weight: 0.5 },
  ],
  gradeBands: [
    [90, "excellent"],
    [50, "fair"],
    [0, "poor"],
  ],
  checkpoints: new Map<string, CheckpointRule>([
    ["1.1", rule("findable", 4)],
    ["1.2", rule("findable", 4)],
    ["2.1", rule("findable")],
    ["3.1", rule("usable")],
    ["5.1", rule("usable")],
  ]),
  aggregate: (categories) => {
    const weighted = Arr.reduce(categories, 0, (sum, category) => {
      const totals = categoryTotals(category);
      return sum + calculateCategoryPercentage(totals) * 0.5;
    });
    const usable = Arr.findFirst(categories, (category) => categoryNameOf(category) === "usable");
    const gate =
      usable._tag === "Some" ? calculateCategoryPercentage(categoryTotals(usable.value)) : 0;
    return gate < 50 ? Math.min(weighted, 49) : weighted;
  },
});

const registry = makeMethodologyRegistry([...Arr.map(supportedVersions, elixirRules), toy]);

const scoreUnder = (
  categories: ReadonlyArray<Readonly<Record<string, unknown>>>,
  version: string,
): MethodologyScore =>
  Result.getOrThrow(registry.scoreScan(categories, { methodologyVersion: version }));

describe("methodology registry", () => {
  it("holds 2027-01 and every Elixir version, newest first, and scores through the registry", () => {
    expect(methodologyRegistry.versions).toEqual(["2027-01", ...supportedVersions]);
    expect(registry.versions).toEqual([...supportedVersions, "2027-01-01"]);
    expect(registry.rules("2027-01-01")).toBe(toy);
    expect(registry.rules("2025-01-01")).toBeUndefined();
    expect(Result.isFailure(registry.scoreScan([], { methodologyVersion: "2025-01-01" }))).toBe(
      true,
    );
  });

  it("scores one result under a toy version and under the current version", () => {
    const toyInput = [
      { category: "findable", checkpoints: [checkpoint("1.1", "pass", 15, 15), checkpoint("2.1")] },
      {
        category: "usable",
        checkpoints: [checkpoint("3.1", "partial", 4, 10), checkpoint("5.1", "fail", 0, 10)],
      },
    ];
    const underToy = scoreUnder(toyInput, "2027-01-01");
    // findable: 1.1 counts 4 of 4 points and 2.1 counts 10 of 10, so 100 %.
    // usable: 4 of 20, so 20 %. The weighted average is 60, the gate caps it at 49.
    expect(underToy.overall_score).toBe(49);
    expect(underToy.letter_grade).toBe("poor");
    expect(
      Arr.map(underToy.categories, (category) => [
        category.category,
        category.score,
        category.max_score,
        category.weight,
        category.letter_grade,
      ]),
    ).toEqual([
      ["findable", 14, 14, 0.5, "excellent"],
      ["usable", 4, 20, 0.5, "poor"],
    ]);
    expect(underToy.score_components.stable_core.expected_categories).toBe(2);

    const passingUsable = [
      toyInput[0] ?? {},
      { category: "usable", checkpoints: [checkpoint("3.1"), checkpoint("5.1", "partial", 5, 10)] },
    ];
    expect(scoreUnder(passingUsable, "2027-01-01").overall_score).toBe(88);

    // The same checkpoints in the five categories of the current version.
    const current = scoreUnder(
      completeCurrentContract([
        { category: "discovery", checkpoints: [checkpoint("1.1", "pass", 15, 15)] },
        { category: "structured_data", checkpoints: [checkpoint("2.1")] },
        { category: "semantics", checkpoints: [checkpoint("3.1", "partial", 4, 10)] },
        { category: "security", checkpoints: [checkpoint("5.1", "fail", 0, 10)] },
      ]),
      methodologyVersion,
    );
    // 100 % x 0.3 + 100 % x 0.2 + 40 % x 0.2 + 0 % x 0.15, divided by 0.85 (4.5 has no API surface).
    expect(current.overall_score).toBe(68);
    expect(current.letter_grade).toBe("C");
    expect(current.score_components.stable_core.expected_categories).toBe(5);
  });

  it("treats the categories of another version as unexpected", () => {
    const underToy = scoreUnder(
      [{ category: "discovery", checkpoints: [checkpoint("1.1")] }],
      "2027-01-01",
    );
    expect(underToy.overall_score).toBeNull();
    expect(underToy.score_components.stable_core.unexpected_categories).toEqual(["discovery"]);
    expect(underToy.score_components.stable_core.missing_categories).toEqual([
      "findable",
      "usable",
    ]);
  });

  it("knows only the checkpoints of the toy version", () => {
    const underToy = scoreUnder(
      [
        { category: "findable", checkpoints: [checkpoint("1.3")] },
        { category: "usable", checkpoints: [checkpoint("3.1")] },
      ],
      "2027-01-01",
    );
    expect(underToy.score_components.stable_core.invalid_checkpoints).toEqual([
      { category: "findable", checkpoint_id: "1.3", reason: "unknown_checkpoint_id" },
    ]);
  });

  it("computes the action impact with the aggregate of a version", () => {
    const categories = [
      { category: "findable", score: 10, max_score: 10 },
      { category: "usable", score: 2, max_score: 10 },
    ];
    // 4 of 10 usable points keep the gate closed.
    const action = { category: "usable", score: 0, max_score: 2, score_role: "core" };
    expect(actionImpact(categories, action, toy)).toEqual({
      score_before: 49,
      score_after: 49,
      score_delta: 0,
      exact_score_delta: 0,
    });
    // 7 of 10 usable points open the gate: (100 + 70) / 2.
    expect(actionImpact(categories, { ...action, max_score: 5 }, toy)).toEqual({
      score_before: 49,
      score_after: 85,
      score_delta: 36,
      exact_score_delta: 36,
    });
  });
});

describe("the version seam", () => {
  it("validates a registered version and refuses another value", () => {
    expect(Result.isSuccess(methodologyRegistry.validate(methodologyVersion))).toBe(true);
    expect(Result.isFailure(methodologyRegistry.validate("2099-01"))).toBe(true);
    expect(Result.isFailure(methodologyRegistry.validate(42))).toBe(true);
  });

  it("gives each registered version the checker rules of that version", () => {
    for (const version of supportedVersions) {
      expect(methodologyRegistry.rules(version)?.checker.version).toBe(version);
    }
  });
});

describe("the checkpoint rules of 2027-01", () => {
  // The scan runner stores the role and the surfaces of these rules in D1
  // (`checkpoint_roles`), and the benchmark rates read them from there.
  const rules = methodologyRegistry.rules("2027-01");

  it("gives the gate and a headline checkpoint the core role", () => {
    expect(rules?.checkpoint("1.8")).toStrictEqual({
      category: "discovery",
      score_role: "core",
      applicability: "always",
      surfaces: ["website"],
    });
    expect(rules?.checkpoint("4.5")).toStrictEqual({
      category: "agent_protocols",
      score_role: "core",
      applicability: "detected_surface",
      surfaces: ["api"],
      points: 20,
    });
    expect(rules?.checkpoint("ia.agent-auth-metadata")).toStrictEqual({
      category: "security",
      score_role: "core",
      applicability: "detected_surface",
      surfaces: ["api", "mcp", "auth"],
      points: 10,
    });
  });

  it("gives a bonus checkpoint the bonus role", () => {
    expect(rules?.checkpoint("1.4")).toStrictEqual({
      category: "discovery",
      score_role: "bonus",
      applicability: "always",
      surfaces: ["website"],
      points: 15,
    });
  });

  it("gives the informational, hygiene and usage preference checkpoints the informational role", () => {
    expect(Arr.map(["4.1", "5.1", "te.2"], (id) => rules?.checkpoint(id)?.score_role)).toEqual([
      "informational",
      "informational",
      "informational",
    ]);
  });
});
