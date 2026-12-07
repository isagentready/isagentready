/**
 * Builders for the category results of the scoring and methodology tests.
 * They follow the helpers of `scoring_test.exs` and `methodology_test.exs`.
 */
import * as Arr from "effect/Array";
import type { CategoryId } from "../../src/checkpoint.ts";
import { activeScannerCheckpointIds, methodologyVersion } from "../../src/methodology.ts";

interface TestCheckpoint {
  readonly id: string | null;
  readonly status: string;
  readonly score: number;
  readonly max_score: number;
  readonly [key: string]: unknown;
}

export interface TestCategory {
  readonly category: string;
  readonly checkpoints: ReadonlyArray<TestCheckpoint>;
  readonly [key: string]: unknown;
}

/** `checkpoint/1,4`. */
export const checkpoint = (
  id: string,
  status = "pass",
  score = 10,
  maxScore = 10,
): TestCheckpoint => ({ id, status, score, max_score: maxScore });

const fillers: ReadonlyArray<TestCategory> = [
  { category: "discovery", checkpoints: [checkpoint("1.1")] },
  { category: "structured_data", checkpoints: [checkpoint("2.1")] },
  { category: "semantics", checkpoints: [checkpoint("3.1")] },
  { category: "agent_protocols", checkpoints: [checkpoint("4.5")] },
  { category: "security", checkpoints: [checkpoint("5.1")] },
];

/** `with_required_categories/1`: adds a passing category for each absent category. */
export const withRequiredCategories = (
  categories: ReadonlyArray<TestCategory>,
): ReadonlyArray<TestCategory> => {
  const present = new Set(Arr.map(categories, (category) => category.category));
  return [...categories, ...Arr.filter(fillers, (filler) => !present.has(filler.category))];
};

/**
 * `complete_current_contract/1` of `methodology_test.exs`: completes only the
 * given categories, and leaves training exposure as it is.
 */
export const completeGivenCategories = (
  categories: ReadonlyArray<TestCategory>,
): ReadonlyArray<TestCategory> =>
  Arr.map(categories, (category) => {
    if (category.category === "training_exposure") {
      return category;
    }
    const present = new Set(Arr.map(category.checkpoints, (entry) => entry.id));
    const scanner = categoryOf(category.category);
    const missing =
      scanner === null
        ? []
        : Arr.map(
            Arr.filter(
              activeScannerCheckpointIds(scanner, methodologyVersion),
              (id) => !present.has(id),
            ),
            (id) => checkpoint(id, "skip", 0, 0),
          );
    return { ...category, checkpoints: [...category.checkpoints, ...missing] };
  });

const categoryOf = (name: string): CategoryId | null => {
  switch (name) {
    case "discovery":
    case "structured_data":
    case "semantics":
    case "agent_protocols":
    case "security":
      return name;
    default:
      return null;
  }
};

/**
 * `complete_current_contract/1` of `scoring_test.exs`: adds the absent
 * categories, then each missing scanner checkpoint of the current contract
 * as a skip.
 */
export const completeCurrentContract = (
  categories: ReadonlyArray<TestCategory>,
): ReadonlyArray<TestCategory> => completeGivenCategories(withRequiredCategories(categories));
