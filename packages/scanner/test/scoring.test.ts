/**
 * Port of `test/isagentready/scanning/scoring_test.exs` and the doctests of
 * `Scoring`. The "checkpoint count source of truth" cases run the real
 * checkers, so they wait for the checker units (see the pull request).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import { categoryIds } from "../src/checkpoint.ts";
import { methodologyVersion, profileScores } from "../src/methodology.ts";
import {
  calculateCategoryPercentage,
  calculateOverall,
  categoryCheckpointCounts,
  categoryCount,
  categoryWeights,
  checkpointCount,
  gradeBands,
  informationalCheckpointCount,
  letterGrade,
  type MethodologyScore,
  type PlainCategoryResult,
  type ScoredCategory,
  scoreScan,
  weightedAverageAggregate,
} from "../src/scoring.ts";
import {
  actionImpact,
  scoreScanWithMethodology,
  type ScoreScanOptions,
} from "../src/methodology-registry.ts";
import {
  checkpoint,
  completeCurrentContract,
  type TestCategory,
  withRequiredCategories,
} from "./support/scoring.ts";

const allCategories = (score: number, maxScore: number): ReadonlyArray<PlainCategoryResult> =>
  Arr.map(categoryIds, (category) => ({ category, score, max_score: maxScore }));

const result = (category: string, score: number, maxScore: number): PlainCategoryResult => ({
  category,
  score,
  max_score: maxScore,
});

const scored = (
  categories: ReadonlyArray<Readonly<Record<string, unknown>>>,
  options: ScoreScanOptions,
): MethodologyScore => {
  const outcome = scoreScanWithMethodology(categories, options);
  expect(Result.isSuccess(outcome)).toBe(true);
  return Result.getOrThrow(outcome);
};

const findCategory = (score: MethodologyScore, name: string): ScoredCategory | undefined =>
  Arr.findFirst(score.categories, (category) => category.category === name).pipe((found) =>
    found._tag === "Some" ? found.value : undefined,
  );

const replaceCategory = (
  categories: ReadonlyArray<TestCategory>,
  name: string,
  change: (category: TestCategory) => TestCategory,
): ReadonlyArray<TestCategory> =>
  Arr.map(categories, (category) => (category.category === name ? change(category) : category));

describe("category_weights/0", () => {
  it("returns all 5 categories with correct weights", () => {
    expect(categoryWeights).toEqual({
      discovery: 0.3,
      structured_data: 0.2,
      semantics: 0.2,
      agent_protocols: 0.15,
      security: 0.15,
    });
  });

  it("weights sum to 1.0", () => {
    const total = Arr.reduce(categoryIds, 0, (sum, id) => sum + categoryWeights[id]);
    expect(total).toBeCloseTo(1, 4);
  });
});

describe("checkpoint counts", () => {
  it("counts the scored checkpoints per category and in total (doctests)", () => {
    expect(categoryCheckpointCounts).toEqual({
      discovery: 15,
      structured_data: 8,
      semantics: 14,
      agent_protocols: 28,
      security: 12,
    });
    expect(checkpointCount()).toBe(77);
    expect(checkpointCount("agent_protocols")).toBe(28);
    expect(categoryCount()).toBe(5);
    expect(informationalCheckpointCount).toBe(5);
  });
});

describe("calculate_category_percentage/1", () => {
  it("calculates percentage correctly", () => {
    expect(calculateCategoryPercentage({ score: 75, max_score: 100 })).toBe(75);
    expect(calculateCategoryPercentage({ score: 3, max_score: 10 })).toBe(30);
    expect(calculateCategoryPercentage({ score: 15, max_score: 20 })).toBe(75);
  });

  it("returns 0.0 when score is 0", () => {
    expect(calculateCategoryPercentage({ score: 0, max_score: 100 })).toBe(0);
  });

  it("returns 100.0 when score equals max_score", () => {
    expect(calculateCategoryPercentage({ score: 50, max_score: 50 })).toBe(100);
  });

  it("returns 0.0 when max_score is 0", () => {
    expect(calculateCategoryPercentage({ score: 0, max_score: 0 })).toBe(0);
  });

  it("returns 0.0 when max_score is negative", () => {
    expect(calculateCategoryPercentage({ score: 10, max_score: -5 })).toBe(0);
  });

  it("clamps result to 100.0 when score exceeds max_score", () => {
    expect(calculateCategoryPercentage({ score: 150, max_score: 100 })).toBe(100);
  });

  it("clamps a negative score to 0.0", () => {
    expect(calculateCategoryPercentage({ score: -10, max_score: 100 })).toBe(0);
  });

  it("handles fractional percentages", () => {
    expect(calculateCategoryPercentage({ score: 1, max_score: 3 })).toBeCloseTo(33.333, 3);
  });
});

describe("calculate_overall/1", () => {
  it("returns 100 when all categories score perfectly", () => {
    expect(calculateOverall(allCategories(100, 100))).toBe(100);
  });

  it("reserves 100 for a mathematically perfect score", () => {
    const results = Arr.map(allCategories(100, 100), (category) =>
      category.category === "security" ? { ...category, score: 99 } : category,
    );
    expect(calculateOverall(results)).toBe(99);
  });

  it("returns 0 when all categories score zero", () => {
    expect(calculateOverall(allCategories(0, 100))).toBe(0);
  });

  it("returns 0 for empty list (no categories)", () => {
    expect(calculateOverall([])).toBe(0);
  });

  it("treats missing categories as 0%", () => {
    expect(calculateOverall([result("discovery", 100, 100)])).toBe(30);
  });

  it("applies correct weights to each category", () => {
    expect(calculateOverall([result("discovery", 100, 100)])).toBe(30);
    expect(calculateOverall([result("structured_data", 100, 100)])).toBe(20);
    expect(calculateOverall([result("semantics", 100, 100)])).toBe(20);
    expect(calculateOverall([result("agent_protocols", 100, 100)])).toBe(15);
    expect(calculateOverall([result("security", 100, 100)])).toBe(15);
  });

  it("calculates weighted average correctly with mixed scores", () => {
    const results = [
      result("discovery", 80, 100),
      result("structured_data", 60, 100),
      result("semantics", 70, 100),
      result("agent_protocols", 50, 100),
      result("security", 90, 100),
    ];
    expect(calculateOverall(results)).toBe(71);
  });

  it("handles non-100 max scores", () => {
    const results = [
      result("discovery", 15, 20),
      result("structured_data", 8, 10),
      result("semantics", 45, 50),
      result("agent_protocols", 30, 40),
      result("security", 18, 20),
    ];
    expect(calculateOverall(results)).toBe(81);
  });

  it("rounds to nearest integer", () => {
    expect(calculateOverall(allCategories(50, 100))).toBe(50);
  });

  it("rounds 0.5 away from zero (Erlang round behavior)", () => {
    expect(calculateOverall([result("discovery", 85, 100)])).toBe(26);
  });

  it("handles max_score of 0 in category", () => {
    const results = [
      result("discovery", 0, 0),
      result("structured_data", 100, 100),
      result("semantics", 100, 100),
      result("agent_protocols", 100, 100),
      result("security", 100, 100),
    ];
    expect(calculateOverall(results)).toBe(70);
  });

  it("ignores unknown categories", () => {
    expect(
      calculateOverall([result("discovery", 100, 100), result("unknown_category", 100, 100)]),
    ).toBe(30);
  });

  it("uses the last result of a duplicate category", () => {
    expect(calculateOverall([result("discovery", 100, 100), result("discovery", 0, 100)])).toBe(0);
  });
});

describe("grade_bands/0 and letter_grade/1", () => {
  it("reproduces letter_grade/1 for every score", () => {
    for (let score = 0; score <= 100; score += 1) {
      const band = Arr.findFirst(gradeBands, ([minimum]) => score >= minimum);
      expect(band._tag === "Some" ? band.value[1] : undefined).toBe(letterGrade(score));
    }
  });

  it("returns F for scores 0-19", () => {
    expect(Arr.map([0, 10, 19], letterGrade)).toEqual(["F", "F", "F"]);
  });

  it("returns D for scores 20-39", () => {
    expect(Arr.map([20, 30, 39], letterGrade)).toEqual(["D", "D", "D"]);
  });

  it("returns C for scores 40-69", () => {
    expect(Arr.map([40, 50, 59, 60, 69], letterGrade)).toEqual(["C", "C", "C", "C", "C"]);
  });

  it("returns B for scores 70-79", () => {
    expect(Arr.map([70, 75, 79], letterGrade)).toEqual(["B", "B", "B"]);
  });

  it("returns A for scores 80-94", () => {
    expect(Arr.map([80, 87, 94], letterGrade)).toEqual(["A", "A", "A"]);
  });

  it("returns A+ for scores 95-100", () => {
    expect(Arr.map([95, 97, 100], letterGrade)).toEqual(["A+", "A+", "A+"]);
  });

  it("all boundary transitions", () => {
    expect(Arr.map([19, 20, 39, 40, 69, 70, 79, 80, 94, 95], letterGrade)).toEqual([
      "F",
      "D",
      "D",
      "C",
      "C",
      "B",
      "B",
      "A",
      "A",
      "A+",
    ]);
  });

  it("gives F below every band", () => {
    expect(letterGrade(-1)).toBe("F");
  });
});

describe("score_scan/2", () => {
  it("does not round an incomplete stable core up to 100", () => {
    const categories = completeCurrentContract([
      { category: "discovery", checkpoints: [checkpoint("1.1")] },
      { category: "structured_data", checkpoints: [checkpoint("2.1")] },
      { category: "semantics", checkpoints: [checkpoint("3.1")] },
      { category: "agent_protocols", checkpoints: [checkpoint("4.5")] },
      { category: "security", checkpoints: [checkpoint("5.1", "partial", 999, 1000)] },
    ]);
    const outcome = scored(categories, {
      methodologyVersion,
      surfaces: ["website", "api"],
    });
    expect(outcome.overall_score).toBe(99);
    expect(outcome.score_components.stable_core.applicable_score).toBeLessThan(
      outcome.score_components.stable_core.applicable_max_score,
    );
  });

  it("calculates action impact from applicable stable-core category weights", () => {
    const categories = [
      { category: "discovery", score: 5, max_score: 10 },
      { category: "structured_data", score: 5, max_score: 10 },
      { category: "agent_protocols", score: 0, max_score: 10 },
      { category: "security", score: 0, max_score: 0 },
    ];
    const partialDiscovery = {
      category: "discovery",
      score: 5,
      max_score: 10,
      score_role: "core",
      applicable: true,
    };
    const impact = actionImpact(categories, partialDiscovery);
    expect([impact.score_before, impact.score_after, impact.score_delta]).toEqual([38, 62, 24]);
    expect(impact.exact_score_delta).toBeCloseTo(23.0769, 4);
    expect(actionImpact(categories, { ...partialDiscovery, score_role: "bonus" })).toEqual({
      score_before: 38,
      score_after: 38,
      score_delta: 0,
      exact_score_delta: 0,
    });
  });

  it("uses applicable category totals when raw totals include excluded checkpoints", () => {
    const categories = [
      { id: "discovery", score: 5, max_score: 20, applicable_score: 0, applicable_max_score: 10 },
      {
        id: "structured_data",
        score: 10,
        max_score: 20,
        applicable_score: 10,
        applicable_max_score: 10,
      },
    ];
    const action = {
      category: "discovery",
      score: 0,
      max_score: 10,
      score_role: "core",
      applicable: true,
    };
    expect(actionImpact(categories, action)).toEqual({
      score_before: 40,
      score_after: 100,
      score_delta: 60,
      exact_score_delta: 60,
    });
  });

  it("gives an inapplicable or non-core action no impact", () => {
    const categories = [{ category: "discovery", score: 0, max_score: 10 }];
    const action = { category: "discovery", score: 0, max_score: 10, score_role: "core" };
    expect(actionImpact(categories, { ...action, applicable: false }).score_delta).toBe(0);
    expect(actionImpact(categories, { ...action, applicable: null }).score_delta).toBe(0);
    expect(actionImpact(categories, action).score_delta).toBe(100);
    expect(actionImpact(categories, { ...action, category: "security" }).score_delta).toBe(0);
  });

  it("gains the open points of the action, not its maximum", () => {
    const categories = [{ category: "discovery", score: 0, max_score: 20 }];
    const action = { category: "discovery", score: 5, max_score: 10, score_role: "core" };
    expect(actionImpact(categories, action).score_after).toBe(25);
  });

  it("caps the action gain at the open points of the category", () => {
    const categories = [{ category: "discovery", score: 8, max_score: 10 }];
    const action = { category: "discovery", score: 0, max_score: 10, score_role: "core" };
    expect(actionImpact(categories, action)).toEqual({
      score_before: 80,
      score_after: 100,
      score_delta: 20,
      exact_score_delta: 20,
    });
  });

  it("emerging failures do not reduce stable core score", () => {
    const categories = withRequiredCategories([
      {
        category: "discovery",
        checkpoints: [checkpoint("1.1"), checkpoint("1.4", "fail", 0, 10)],
      },
    ]);
    const outcome = scored(categories, { methodologyVersion: "2026-08-24", surfaces: ["website"] });
    expect(outcome.overall_score).toBe(100);
    expect(outcome.letter_grade).toBe("A+");
    expect(outcome.score_components.emerging.applicable_score).toBe(0);
    expect(outcome.score_components.emerging.applicable_max_score).toBe(10);
    expect(outcome.score_components.emerging.score).toBe(0);
  });

  it("counts a checkpoint that always applies on a scan without the website surface", () => {
    const categories = withRequiredCategories([
      {
        category: "discovery",
        checkpoints: [checkpoint("1.1", "fail", 0, 10), checkpoint("1.2")],
      },
    ]);
    const outcome = scored(categories, { methodologyVersion: "2026-08-24", surfaces: ["api"] });
    expect(findCategory(outcome, "discovery")?.max_score).toBe(20);
    expect(outcome.overall_score).toBeLessThan(100);
  });

  it("missing AI Catalog never changes the live API stable-core denominator", () => {
    const categories = withRequiredCategories([
      {
        category: "agent_protocols",
        checkpoints: [checkpoint("4.19"), checkpoint("4.21", "fail", 0, 10)],
      },
    ]);
    const outcome = scored(categories, {
      methodologyVersion: "2026-08-24",
      surfaces: ["website", "api"],
    });
    expect(outcome.overall_score).toBe(100);
    expect(outcome.score_components.stable_core.applicable_max_score).toBe(50);
    expect(outcome.score_components.emerging.applicable_max_score).toBe(10);
  });

  it("replaces production category aggregates with stable-core aggregates", () => {
    const outcome = scored(
      [
        {
          category: "discovery",
          score: 10,
          max_score: 20,
          checkpoints: [checkpoint("1.1"), checkpoint("1.4", "fail", 0, 10)],
        },
      ],
      { methodologyVersion: "2026-08-24", surfaces: ["website"] },
    );
    const [category] = outcome.categories;
    expect([category?.score, category?.max_score]).toEqual([10, 10]);
  });

  it("renormalizes the headline when optional protocol surfaces are absent", () => {
    const categories = withRequiredCategories([
      { category: "discovery", score: 10, max_score: 10, checkpoints: [checkpoint("1.1")] },
      {
        category: "agent_protocols",
        score: 0,
        max_score: 10,
        checkpoints: [checkpoint("4.5", "fail", 0, 10)],
      },
    ]);
    const outcome = scored(categories, { methodologyVersion: "2026-08-24", surfaces: ["website"] });
    expect(outcome.overall_score).toBe(100);
    expect(findCategory(outcome, "agent_protocols")?.max_score).toBe(0);
  });

  it("uses only the website surface by default", () => {
    const categories = withRequiredCategories([
      { category: "agent_protocols", checkpoints: [checkpoint("4.5", "fail", 0, 10)] },
    ]);
    const outcome = scored(categories, { methodologyVersion: "2026-08-24" });
    expect(findCategory(outcome, "agent_protocols")?.max_score).toBe(0);
  });

  it("makes the headline unavailable when a scored category checker fails", () => {
    const categories = [
      { category: "discovery", score: 10, max_score: 10, checkpoints: [checkpoint("1.1")] },
      { category: "structured_data", score: 10, max_score: 10, checkpoints: [checkpoint("2.1")] },
      { category: "semantics", score: 10, max_score: 10, checkpoints: [checkpoint("3.1")] },
      {
        category: "agent_protocols",
        score: 0,
        max_score: 100,
        checkpoints: [checkpoint("4.error", "fail", 0, 1)],
      },
      { category: "security", score: 10, max_score: 10, checkpoints: [checkpoint("5.1")] },
    ];
    const outcome = scored(categories, { methodologyVersion: "2026-08-24", surfaces: ["website"] });
    expect(outcome.overall_score).toBeNull();
    expect(outcome.letter_grade).toBeNull();
    expect(outcome.score_components.stable_core.complete).toBe(false);
    expect(outcome.score_components.stable_core.failed_categories).toEqual(["agent_protocols"]);
    expect(outcome.score_components.stable_core.missing_categories).toEqual([]);
    const failed = findCategory(outcome, "agent_protocols");
    expect(failed?.score).toBe(0);
    expect(failed?.max_score).toBe(100);
    expect(failed?.percentage).toBeNull();
    expect(failed?.letter_grade).toBeNull();
    expect(failed?.available).toBe(false);
    expect(failed?.completeness).toBe("incomplete");
    expect(Arr.map(failed?.checkpoints ?? [], (entry) => [entry.id, entry.status])).toEqual([
      ["4.error", "fail"],
    ]);
  });

  it("gives a failed category without a positive maximum the sum of its checkpoint maxima", () => {
    const categories = withRequiredCategories([
      {
        category: "agent_protocols",
        score: 0,
        max_score: 0,
        checkpoints: [checkpoint("4.error", "fail", 0, 1)],
      },
    ]);
    const outcome = scored(categories, { methodologyVersion: "2026-08-24" });
    expect(findCategory(outcome, "agent_protocols")?.max_score).toBe(1);
  });

  it("rejects inactive checkpoints in current input but scores them historically", () => {
    const current = scored(
      completeCurrentContract([
        {
          category: "structured_data",
          checkpoints: [checkpoint("2.1"), checkpoint("2.5", "fail", 0, 90)],
        },
        {
          category: "semantics",
          checkpoints: [
            checkpoint("3.1"),
            checkpoint("3.8", "fail", 0, 90),
            checkpoint("3.16", "fail", 0, 90),
          ],
        },
        {
          category: "agent_protocols",
          checkpoints: [
            checkpoint("4.5"),
            checkpoint("4.2", "fail", 0, 90),
            checkpoint("4.8", "fail", 0, 90),
          ],
        },
      ]),
      { methodologyVersion, surfaces: ["website", "api"] },
    );
    expect(current.overall_score).toBeNull();
    for (const name of ["structured_data", "semantics", "agent_protocols"]) {
      const category = findCategory(current, name);
      expect([category?.available, category?.completeness]).toEqual([false, "incomplete"]);
    }
    expect(
      Arr.every(
        current.score_components.stable_core.invalid_checkpoints,
        (diagnostic) => diagnostic.reason === "inactive_checkpoint_id",
      ),
    ).toBe(true);
    expect(current.score_components.stable_core.invalid_checkpoints.length).toBeGreaterThan(0);

    const historical = scored(
      withRequiredCategories([
        {
          category: "structured_data",
          checkpoints: [checkpoint("2.1"), checkpoint("2.5", "fail", 0, 10)],
        },
      ]),
      { methodologyVersion: "2026-08-29", surfaces: ["website", "api"] },
    );
    expect(historical.overall_score).toBeLessThan(100);
    expect(historical.score_components.stable_core.invalid_checkpoints).toEqual([]);
  });

  it("marks categories unavailable for duplicate and invalid checkpoint evidence", () => {
    const categories = completeCurrentContract([
      { category: "discovery", checkpoints: [checkpoint("9.9", "fail", 0, 10)] },
      { category: "security", checkpoints: [checkpoint("5.1")] },
      { category: "security", checkpoints: [checkpoint("5.3")] },
    ]);
    const outcome = scored(categories, { methodologyVersion, surfaces: ["website"] });
    expect(outcome.overall_score).toBeNull();
    for (const category of outcome.categories) {
      if (category.category === "discovery" || category.category === "security") {
        expect([category.available, category.percentage, category.letter_grade]).toEqual([
          false,
          null,
          null,
        ]);
      } else {
        expect(category.available).toBe(true);
      }
    }
  });

  it("makes empty or partial current category output incomplete", () => {
    const complete = completeCurrentContract([]);
    const inputs = [
      replaceCategory(complete, "structured_data", (category) => ({
        ...category,
        checkpoints: [],
      })),
      replaceCategory(complete, "semantics", (category) => ({
        ...category,
        checkpoints: Arr.filter(category.checkpoints, (entry) => entry.id !== "3.2"),
      })),
    ];
    for (const categories of inputs) {
      const outcome = scored(categories, {
        methodologyVersion,
        surfaces: ["website", "api", "mcp", "commerce"],
      });
      expect(outcome.overall_score).toBeNull();
      expect(outcome.letter_grade).toBeNull();
      expect(outcome.score_components.stable_core.complete).toBe(false);
      expect(
        Arr.some(
          outcome.score_components.stable_core.invalid_checkpoints,
          (diagnostic) => diagnostic.reason === "missing_checkpoint_evidence",
        ),
      ).toBe(true);
      expect(
        Arr.some(
          outcome.categories,
          (category) => !category.available && category.completeness === "incomplete",
        ),
      ).toBe(true);
      const profiles = Result.getOrThrow(profileScores(outcome.categories));
      expect(Arr.some(Rec.values(profiles), (profile) => profile.complete === false)).toBe(true);
    }
  });

  it("rejects duplicate and foreign checkpoint evidence in the current contract", () => {
    const complete = completeCurrentContract([]);
    const duplicate = replaceCategory(complete, "discovery", (category) => {
      const [first] = category.checkpoints;
      return {
        ...category,
        checkpoints: [
          ...category.checkpoints,
          { ...(first ?? checkpoint("1.1")), status: "pass", score: 10, max_score: 10 },
        ],
      };
    });
    const foreign = replaceCategory(complete, "discovery", (category) => ({
      ...category,
      checkpoints: [...category.checkpoints, checkpoint("5.1")],
    }));
    const cases: ReadonlyArray<readonly [ReadonlyArray<TestCategory>, string, string]> = [
      [duplicate, "duplicate_checkpoint_id", "1.1"],
      [foreign, "checkpoint_category_mismatch", "5.1"],
    ];
    for (const [categories, reason, id] of cases) {
      const outcome = scored(categories, { methodologyVersion, surfaces: ["website", "api"] });
      expect(outcome.overall_score).toBeNull();
      expect(outcome.letter_grade).toBeNull();
      expect(outcome.score_components.stable_core.complete).toBe(false);
      expect(outcome.score_components.stable_core.invalid_checkpoints).toContainEqual({
        category: "discovery",
        checkpoint_id: id,
        reason,
      });
      const discovery = findCategory(outcome, "discovery");
      expect([discovery?.available, discovery?.completeness, discovery?.percentage]).toEqual([
        false,
        "incomplete",
        null,
      ]);
      const profiles = Result.getOrThrow(profileScores(outcome.categories));
      expect(profiles.ai_search_visibility.score).toBeNull();
      expect(profiles.browser_agent_usability.score).toBeNull();
    }
  });

  it("makes the headline unavailable when an expected category is absent", () => {
    const categories = [
      { category: "discovery", checkpoints: [checkpoint("1.1")] },
      { category: "structured_data", checkpoints: [checkpoint("2.1")] },
      { category: "semantics", checkpoints: [checkpoint("3.1")] },
      { category: "security", checkpoints: [checkpoint("5.1")] },
    ];
    const outcome = scored(categories, { methodologyVersion: "2026-08-24", surfaces: ["website"] });
    const stable = outcome.score_components.stable_core;
    expect(outcome.overall_score).toBeNull();
    expect(outcome.letter_grade).toBeNull();
    expect(stable.complete).toBe(false);
    expect(stable.failed_categories).toEqual([]);
    expect(stable.missing_categories).toEqual(["agent_protocols"]);
    expect(stable.measured_categories).toBe(4);
    expect(stable.expected_categories).toBe(5);
  });

  it("rejects duplicate categories in either order and unexpected categories", () => {
    const failed = { category: "discovery", checkpoints: [checkpoint("1.error", "fail", 0, 1)] };
    const passed = { category: "discovery", checkpoints: [checkpoint("1.1")] };
    const base = Arr.filter(
      withRequiredCategories([]),
      (category) => category.category !== "discovery",
    );
    for (const categories of [
      [failed, passed, ...base],
      [passed, failed, ...base],
    ]) {
      const stable = scored(categories, { methodologyVersion: "2026-08-24" }).score_components
        .stable_core;
      expect(stable.complete).toBe(false);
      expect(stable.duplicate_categories).toEqual(["discovery"]);
      expect(stable.measured_categories).toBe(4);
      expect(stable.measured_coverage).toEqual({ earned_points: 30, applicable_points: 30 });
    }
    const duplicatePasses = scored([passed, passed, ...base], { methodologyVersion: "2026-08-24" });
    expect(duplicatePasses.overall_score).toBeNull();
    expect(duplicatePasses.score_components.stable_core.measured_categories).toBe(4);
    expect(duplicatePasses.score_components.stable_core.measured_coverage).toEqual({
      earned_points: 30,
      applicable_points: 30,
    });
    const unexpected = scored(
      [...withRequiredCategories([]), { category: "other", checkpoints: [] }],
      {
        methodologyVersion: "2026-08-24",
      },
    );
    expect(unexpected.overall_score).toBeNull();
    expect(unexpected.score_components.stable_core.unexpected_categories).toEqual(["other"]);
    const other = findCategory(unexpected, "other");
    expect([other?.available, other?.weight]).toEqual([false, 0]);
  });

  it("keeps a complete but wholly inapplicable core score unavailable", () => {
    const categories = Arr.map(
      [
        ["discovery", "1.1"],
        ["structured_data", "2.1"],
        ["semantics", "3.1"],
        ["agent_protocols", "4.5"],
        ["security", "5.1"],
      ] as const,
      ([category, id]) => ({ category, checkpoints: [checkpoint(id, "skip", 0, 0)] }),
    );
    const outcome = scored(categories, { methodologyVersion: "2026-08-24" });
    expect(outcome.overall_score).toBeNull();
    expect(outcome.letter_grade).toBeNull();
    expect(outcome.score_components.stable_core.complete).toBe(true);
    expect(outcome.score_components.stable_core.applicable).toBe(false);
  });

  it("normalizes historical JSON category and checkpoint shapes", () => {
    const categories = [
      {
        category: "discovery",
        checkpoints: [{ checkpoint_id: "1.1", status: "pass", score: 10, max_score: 10 }],
      },
      {
        category: "structured_data",
        checkpoints: [{ id: "2.1", status: "pass", score: 10, max_score: 10 }],
      },
      {
        category: "semantics",
        checkpoints: [{ id: "3.1", status: "pass", score: 10, max_score: 10 }],
      },
      {
        category: "agent_protocols",
        checkpoints: [
          {
            checkpoint_id: "4.error",
            status: "fail",
            score: 0,
            max_score: 1,
            details: "historical diagnostic",
          },
        ],
      },
      {
        category: "security",
        checkpoints: [{ id: "5.1", status: "pass", score: 10, max_score: 10 }],
      },
    ];
    const outcome = scored(categories, { methodologyVersion: "2026-08-24" });
    expect(outcome.overall_score).toBeNull();
    expect(findCategory(outcome, "discovery")?.score).toBe(10);
    const [diagnostic] = findCategory(outcome, "agent_protocols")?.checkpoints ?? [];
    expect(diagnostic?.["details"]).toBe("historical diagnostic");
    expect(diagnostic?.id).toBe("4.error");
  });

  it("makes unknown checkpoint input unavailable without losing diagnostics", () => {
    const invalid = {
      id: "1.unknown",
      status: "pass",
      score: 10,
      max_score: 10,
      details: "unknown atom checkpoint",
    };
    const outcome = scored(
      withRequiredCategories([{ category: "discovery", checkpoints: [invalid] }]),
      {
        methodologyVersion: "2026-08-24",
      },
    );
    expect(outcome.overall_score).toBeNull();
    expect(outcome.score_components.stable_core.invalid_checkpoints).toEqual([
      { category: "discovery", checkpoint_id: "1.unknown", reason: "unknown_checkpoint_id" },
    ]);
    const [kept] = findCategory(outcome, "discovery")?.checkpoints ?? [];
    expect(kept?.["details"]).toBe("unknown atom checkpoint");
  });

  it("names a repeated unknown checkpoint once (`Enum.uniq/1`)", () => {
    const invalid = { id: "1.unknown", status: "pass", score: 10, max_score: 10 };
    const outcome = scored(
      withRequiredCategories([{ category: "discovery", checkpoints: [invalid, invalid] }]),
      { methodologyVersion: "2026-08-24" },
    );
    expect(outcome.score_components.stable_core.invalid_checkpoints).toEqual([
      { category: "discovery", checkpoint_id: "1.unknown", reason: "unknown_checkpoint_id" },
    ]);
  });

  it("makes missing JSON checkpoint identity unavailable without losing diagnostics", () => {
    const categories = Arr.map(withRequiredCategories([]), (category) =>
      category.category === "discovery"
        ? {
            category: "discovery",
            checkpoints: [
              { status: "pass", score: 10, max_score: 10, details: "missing JSON identity" },
            ],
          }
        : category,
    );
    const outcome = scored(categories, { methodologyVersion: "2026-08-24" });
    expect(outcome.overall_score).toBeNull();
    expect(outcome.score_components.stable_core.invalid_checkpoints).toEqual([
      { category: "discovery", checkpoint_id: null, reason: "missing_checkpoint_id" },
    ]);
    const [kept] = findCategory(outcome, "discovery")?.checkpoints ?? [];
    expect(kept?.["details"]).toBe("missing JSON identity");
  });

  it("treats a blank checkpoint id as missing", () => {
    const outcome = scored(
      withRequiredCategories([{ category: "discovery", checkpoints: [checkpoint(" \u0085 ")] }]),
      { methodologyVersion: "2026-08-24" },
    );
    expect(outcome.score_components.stable_core.invalid_checkpoints).toEqual([
      { category: "discovery", checkpoint_id: " \u0085 ", reason: "missing_checkpoint_id" },
    ]);
  });

  it("keeps the headline available when a measured category has no applicable core maximum", () => {
    const categories = [
      { category: "discovery", checkpoints: [checkpoint("1.1")] },
      { category: "structured_data", checkpoints: [checkpoint("2.1")] },
      { category: "semantics", checkpoints: [checkpoint("3.1")] },
      { category: "agent_protocols", checkpoints: [checkpoint("4.5", "skip", 0, 0)] },
      { category: "security", checkpoints: [checkpoint("5.1")] },
    ];
    const outcome = scored(categories, { methodologyVersion: "2026-08-24", surfaces: ["website"] });
    expect(outcome.overall_score).toBe(100);
    expect(outcome.letter_grade).toBe("A+");
    expect(outcome.score_components.stable_core.complete).toBe(true);
    expect(outcome.score_components.stable_core.measured_categories).toBe(5);
    expect(outcome.score_components.stable_core.measured_coverage).toEqual({
      earned_points: 40,
      applicable_points: 40,
    });
  });

  it("rejects an unsupported methodology version", () => {
    const outcome = scoreScanWithMethodology([], { methodologyVersion: "2025-01-01" });
    expect(Result.isFailure(outcome)).toBe(true);
  });
});

describe("score_scan/1", () => {
  it("returns complete scoring result", () => {
    const outcome = scoreScan(allCategories(80, 100));
    expect([outcome.overall_score, outcome.letter_grade, outcome.categories.length]).toEqual([
      80,
      "A",
      5,
    ]);
  });

  it("returns correct result for empty input", () => {
    expect(scoreScan([])).toEqual({ overall_score: 0, letter_grade: "F", categories: [] });
  });

  it("enriches each category with percentage, weight, and letter_grade", () => {
    const [category] = scoreScan([result("discovery", 75, 100)]).categories;
    expect(category).toEqual({
      category: "discovery",
      score: 75,
      max_score: 100,
      percentage: 75,
      weight: 0.3,
      letter_grade: "B",
    });
  });

  it("handles mixed scores with correct enrichment", () => {
    const outcome = scoreScan([
      result("discovery", 30, 100),
      result("structured_data", 90, 100),
      result("semantics", 55, 100),
      result("agent_protocols", 0, 100),
      result("security", 100, 100),
    ]);
    expect(Arr.map(outcome.categories, (category) => category.letter_grade)).toEqual([
      "D",
      "A",
      "C",
      "F",
      "A+",
    ]);
  });

  it("overall score reflects weighted average in score_scan", () => {
    const outcome = scoreScan([
      result("discovery", 80, 100),
      result("structured_data", 60, 100),
      result("semantics", 70, 100),
      result("agent_protocols", 50, 100),
      result("security", 90, 100),
    ]);
    expect([outcome.overall_score, outcome.letter_grade]).toEqual([71, "B"]);
  });

  it("partial categories result in lower overall", () => {
    const outcome = scoreScan([result("discovery", 100, 100), result("security", 100, 100)]);
    expect([outcome.overall_score, outcome.letter_grade]).toEqual([45, "C"]);
  });

  it("preserves original map keys in category output", () => {
    const [category] = scoreScan([
      { category: "discovery", score: 50, max_score: 100, extra_field: "preserved" },
    ]).categories;
    expect(category?.["extra_field"]).toBe("preserved");
  });

  it("gives an unknown category no weight", () => {
    const [category] = scoreScan([result("other", 5, 10)]).categories;
    expect(category?.weight).toBe(0);
  });
});

describe("realistic scenarios", () => {
  const scenario = (scores: ReadonlyArray<number>): readonly [number, string] => {
    const outcome = scoreScan(
      Arr.map(categoryIds, (category, index) => result(category, scores[index] ?? 0, 100)),
    );
    return [outcome.overall_score, outcome.letter_grade];
  };

  it("typical website with basic SEO but no agent protocols", () => {
    expect(scenario([60, 40, 55, 5, 75])).toEqual([49, "C"]);
  });

  it("well-optimized site with agent protocols", () => {
    expect(scenario([90, 85, 80, 60, 95])).toEqual([83, "A"]);
  });

  it("minimal site with only HTTPS", () => {
    expect(scenario([0, 0, 10, 0, 35])).toEqual([7, "F"]);
  });

  it("perfect score across all categories", () => {
    expect(scenario([100, 100, 100, 100, 100])).toEqual([100, "A+"]);
  });

  it("with varying max_scores per category (realistic checkpoint totals)", () => {
    expect(scenario([70, 80, 75, 55, 75])).toEqual([72, "B"]);
  });
});

describe("applicable_overall_value/1", () => {
  it("gives 0 when no category with an applicable maximum has a weight", () => {
    const aggregate = weightedAverageAggregate([{ id: "discovery", weight: 0.3 }]);
    expect(aggregate([{ category: "unknown", score: 5, max_score: 10 }])).toBe(0);
  });
});
