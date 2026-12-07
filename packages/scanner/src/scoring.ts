/**
 * Port of `Isagentready.Scanning.Scoring`: the weighted score of a scan and
 * the letter grade.
 *
 * Scores are public and compared over time, so the arithmetic follows the
 * Elixir code operation for operation: the same float operations in the same
 * order, and `round/1` that rounds half away from zero. A property test
 * compares the port with the Elixir results on random category results
 * (`test/parity/scoring-oracle.exs`).
 *
 * Elixir reads a field from an atom key or a string key. The port reads the
 * one key of a JavaScript object. A missing or non-number score reads as 0.
 *
 * A methodology version is a `MethodologyRules` value: its categories and
 * weights, its checkpoint rules (role, applicability, optional points), its
 * aggregate, its rounding and its grade bands. `scoreWithRules` runs the
 * pipeline of `score_scan/2` with these rules. `methodology.ts` defines the
 * rules of the Elixir versions, and `methodology-registry.ts` holds the
 * versions. A new version is data and one aggregate function.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { type CheckerRules, elixirCheckerRules } from "./checker-rules.ts";
import type { HeadlineScore } from "./headline-scoring.ts";
import { type CategoryId, categoryIds, categoryWeights } from "./checkpoint.ts";
import { compareCodePoints, round, trim } from "./elixir.ts";
import { type Fields, isFields, numberOrZero, truthyOr, valueOr } from "./fields.ts";

export { categoryWeights } from "./checkpoint.ts";

/** `@category_checkpoint_counts`: the scored checkpoints per category. */
export const categoryCheckpointCounts: Readonly<Record<CategoryId, number>> = {
  discovery: 15,
  structured_data: 8,
  semantics: 14,
  agent_protocols: 28,
  security: 12,
};

/** `@informational_checkpoint_count`: the training exposure checks. */
export const informationalCheckpointCount = 5;

/** `checkpoint_count/0,1`. */
export const checkpointCount = (category?: CategoryId): number =>
  category === undefined
    ? Arr.reduce(categoryIds, 0, (sum, id) => sum + categoryCheckpointCounts[id])
    : categoryCheckpointCounts[category];

/** `category_count/0`. */
export const categoryCount = (): number => categoryIds.length;

export type LetterGrade = "A+" | "A" | "B" | "C" | "D" | "F";

/** `@grade_bands`: `[minimum score, grade]`, highest first. */
export const gradeBands: ReadonlyArray<readonly [number, LetterGrade]> = [
  [95, "A+"],
  [80, "A"],
  [70, "B"],
  [40, "C"],
  [20, "D"],
  [0, "F"],
];

/** `letter_grade/1`. */
export const letterGrade = (score: number): LetterGrade => {
  for (const [minimum, grade] of gradeBands) {
    if (score >= minimum) {
      return grade;
    }
  }
  return "F";
};

/** `clamp/3`. */
const clamp = (value: number, minimum: number, maximum: number): number =>
  value < minimum ? minimum : value > maximum ? maximum : value;

/** `calculate_category_percentage/1`: a float from 0.0 to 100.0. */
export const calculateCategoryPercentage = (result: {
  readonly score: number;
  readonly max_score: number;
}): number => (result.max_score <= 0 ? 0 : clamp((result.score / result.max_score) * 100, 0, 100));

/** A category result of the legacy `score_scan/1` and of `calculate_overall/1`. */
export interface PlainCategoryResult {
  readonly category: string;
  readonly score: number;
  readonly max_score: number;
  readonly [key: string]: unknown;
}

const isScoredCategory = (category: unknown): category is CategoryId =>
  Arr.some(categoryIds, (id) => id === category);

const weightOf = (category: unknown): number =>
  isScoredCategory(category) ? categoryWeights[category] : 0;

/**
 * `rounded_overall_score/1`: rounds and clamps to 0..100. Only a
 * mathematically perfect score gives 100.
 */
const roundedOverallScore = (value: number): number => {
  const rounded = clamp(round(value), 0, 100);
  return rounded === 100 && value < 100 ? 99 : rounded;
};

/**
 * `calculate_overall/1`: the weighted average of the five category
 * percentages. A missing category counts as 0 %. With duplicate categories
 * the last result wins.
 */
export const calculateOverall = (results: ReadonlyArray<PlainCategoryResult>): number => {
  const byCategory = new Map<string, PlainCategoryResult>();
  for (const result of results) {
    byCategory.set(result.category, result);
  }
  const total = Arr.reduce(categoryIds, 0, (sum, category) => {
    const result = byCategory.get(category);
    const percentage = result === undefined ? 0 : calculateCategoryPercentage(result);
    return sum + percentage * categoryWeights[category];
  });
  return roundedOverallScore(total);
};

/** A category of the legacy `score_scan/1` output. */
export interface PlainScoredCategory extends PlainCategoryResult {
  readonly percentage: number;
  readonly weight: number;
  readonly letter_grade: LetterGrade;
}

/** `score_scan/1` (no methodology): the overall score, the grade and the enriched categories. */
export const scoreScan = (
  results: ReadonlyArray<PlainCategoryResult>,
): {
  readonly overall_score: number;
  readonly letter_grade: LetterGrade;
  readonly categories: ReadonlyArray<PlainScoredCategory>;
} => {
  const overall = calculateOverall(results);
  return {
    overall_score: overall,
    letter_grade: letterGrade(overall),
    categories: Arr.map(results, (result) => {
      const percentage = calculateCategoryPercentage(result);
      return {
        ...result,
        percentage,
        weight: weightOf(result.category),
        letter_grade: letterGrade(round(percentage)),
      };
    }),
  };
};

// ── Methodology rules ────────────────────────────────────────────────────

export type ScoreRole = "core" | "bonus" | "informational";
export type Applicability = "always" | "detected_surface";

/** A scored category of a methodology version and its weight in the headline. */
export interface CategoryRule {
  readonly id: string;
  readonly weight: number;
}

/** The scoring rule of one checkpoint in one methodology version. */
export interface CheckpointRule {
  /** The category that owns the checkpoint. */
  readonly category: string;
  readonly score_role: ScoreRole;
  readonly applicability: Applicability;
  /** The surfaces that make a `detected_surface` checkpoint apply. */
  readonly surfaces: ReadonlyArray<string>;
  /**
   * The points of the checkpoint in this version. The checker result is
   * scaled to these points. Without it, the points of the checker count.
   */
  readonly points?: number;
}

/**
 * The scanner contract of a version: the checkpoint ids that each category
 * must supply once. `order` is the order of the `missing_checkpoint_evidence`
 * diagnostics.
 */
export interface ScannerContract {
  readonly order: ReadonlyArray<string>;
  readonly ids: (category: string) => ReadonlyArray<string>;
}

/** The scoring rules of one methodology version. */
export interface MethodologyRules {
  readonly version: string;
  readonly categories: ReadonlyArray<CategoryRule>;
  /** `[minimum score, grade]`, highest first. */
  readonly gradeBands: ReadonlyArray<readonly [number, string]>;
  /** The rule of a checkpoint that is active in this version, or `undefined`. */
  readonly checkpoint: (id: string) => CheckpointRule | undefined;
  /**
   * True for an id that the registry knows in any version. An unknown id
   * gives `unknown_checkpoint_id`, a known id that is not active gives
   * `inactive_checkpoint_id`.
   */
  readonly isKnownCheckpoint: (id: string) => boolean;
  /** The scanner contract, or `null` when the version checks no contract. */
  readonly contract: ScannerContract | null;
  /**
   * The exact headline before rounding, from the stable-core categories.
   * Each category map has `category`, `score` and `max_score`, and can have
   * `applicable_score` and `applicable_max_score` (see `categoryTotals`).
   */
  readonly aggregate: (categories: ReadonlyArray<Fields>) => number;
  /** The rounding of the exact headline to the published integer. */
  readonly round: (exact: number) => number;
  /** True when the headline is available for these core categories. */
  readonly isHeadlineAvailable: (categories: ReadonlyArray<Fields>, complete: boolean) => boolean;
  /** The checker rules of the version (see `checker-rules.ts`). */
  readonly checker: CheckerRules;
  /**
   * `score_scan/2` of the version. The default runs `scoreWithRules` with
   * these rules. A version with another result structure sets its own.
   */
  readonly scoreScan: (
    categories: ReadonlyArray<ScoringCategoryInput>,
    surfaces: ReadonlyArray<string>,
  ) => MethodologyScore;
}

/** `letter_grade/1` with the grade bands of a version. */
export const gradeFor = (
  bands: ReadonlyArray<readonly [number, string]>,
  score: number,
): string => {
  for (const [minimum, grade] of bands) {
    if (score >= minimum) {
      return grade;
    }
  }
  return Arr.last(bands).pipe((last) => (last._tag === "Some" ? last.value[1] : "F"));
};

/** `category_name/1`: `category`, else `id`. */
export const categoryNameOf = (category: unknown): unknown =>
  isFields(category) ? valueOr(category, "category", valueOr(category, "id", null)) : category;

/** `applicable_category_value/2`: `applicable_score` or `applicable_max_score` before the raw value. */
const applicableValue = (category: unknown, key: "score" | "max_score"): number =>
  numberOrZero(
    isFields(category) ? valueOr(category, `applicable_${key}`, valueOr(category, key, 0)) : null,
  );

/** The applicable totals of a category map, as the aggregate reads them. */
export const categoryTotals = (
  category: Fields,
): { readonly score: number; readonly max_score: number } => ({
  score: applicableValue(category, "score"),
  max_score: applicableValue(category, "max_score"),
});

/** The weight of a category name under a version, 0 for an unknown name. */
export const weightIn = (rules: Pick<MethodologyRules, "categories">, name: unknown): number =>
  Arr.findFirst(rules.categories, (category) => category.id === name).pipe((found) =>
    found._tag === "Some" ? found.value.weight : 0,
  );

/**
 * `applicable_overall_value/1`: the weighted average of the category
 * percentages over the categories with an applicable maximum. The weights of
 * the other categories drop out of the denominator.
 */
export const weightedAverageAggregate =
  (categoryRules: ReadonlyArray<CategoryRule>) =>
  (categories: ReadonlyArray<Fields>): number => {
    const rules = { categories: categoryRules };
    const applicable = Arr.filter(categories, (category) => categoryTotals(category).max_score > 0);
    const totalWeight = Arr.reduce(
      applicable,
      0,
      (sum, category) => sum + weightIn(rules, categoryNameOf(category)),
    );
    if (totalWeight === 0) {
      return 0;
    }
    return Arr.reduce(
      applicable,
      0,
      (score, category) =>
        score +
        (calculateCategoryPercentage(categoryTotals(category)) *
          weightIn(rules, categoryNameOf(category))) /
          totalWeight,
    );
  };

/** The headline rounding of methodology 2026-08-24 to 2026-10-30. */
export const roundHeadline = (exact: number): number => roundedOverallScore(exact);

/**
 * The headline rule of methodology 2026-08-24 to 2026-10-30: every scored
 * category is complete, and one category has an applicable maximum.
 */
export const completeAndApplicable = (
  categories: ReadonlyArray<Fields>,
  complete: boolean,
): boolean =>
  complete &&
  Arr.some(categories, (category) => numberOrZero(valueOr(category, "max_score", 0)) > 0);

/** The parts of a version that `defineMethodology` needs. The other parts have defaults. */
export interface MethodologySpec {
  readonly version: string;
  readonly categories: ReadonlyArray<CategoryRule>;
  readonly gradeBands: ReadonlyArray<readonly [number, string]>;
  readonly checkpoints: ReadonlyMap<string, CheckpointRule>;
  /** Default: the weighted average of `weightedAverageAggregate`. */
  readonly aggregate?: MethodologyRules["aggregate"];
  /** Default: `roundHeadline`. */
  readonly round?: MethodologyRules["round"];
  /** Default: `completeAndApplicable`. */
  readonly isHeadlineAvailable?: MethodologyRules["isHeadlineAvailable"];
  /** Default: `null` (no scanner contract). */
  readonly contract?: ScannerContract | null;
  /** Default: the ids of `checkpoints`. */
  readonly isKnownCheckpoint?: MethodologyRules["isKnownCheckpoint"];
  /** Default: the checker rules of the Elixir versions. */
  readonly checker?: CheckerRules;
  /** Default: `scoreWithRules` with the rules of the version. */
  readonly scoreScan?: MethodologyRules["scoreScan"];
}

/** Builds the rules of a new methodology version from data and, when needed, one aggregate function. */
export const defineMethodology = (spec: MethodologySpec): MethodologyRules => {
  const rules: MethodologyRules = {
    version: spec.version,
    categories: spec.categories,
    gradeBands: spec.gradeBands,
    checkpoint: (id) => spec.checkpoints.get(id),
    isKnownCheckpoint: spec.isKnownCheckpoint ?? ((id) => spec.checkpoints.has(id)),
    contract: spec.contract ?? null,
    aggregate: spec.aggregate ?? weightedAverageAggregate(spec.categories),
    round: spec.round ?? roundHeadline,
    isHeadlineAvailable: spec.isHeadlineAvailable ?? completeAndApplicable,
    checker: spec.checker ?? elixirCheckerRules(spec.version),
    scoreScan:
      spec.scoreScan ?? ((categories, surfaces) => scoreWithRules(categories, rules, surfaces)),
  };
  return rules;
};

// ── score_scan/2 ─────────────────────────────────────────────────────────

/** A category result as `score_scan/2` reads it: a fresh checker result or a stored JSON map. */
export interface ScoringCategoryInput {
  readonly [key: string]: unknown;
}

/** A checkpoint after `normalize_category_results/1`. */
export interface NormalizedCheckpoint {
  readonly [key: string]: unknown;
  readonly id: unknown;
  readonly status: unknown;
  readonly score: number;
  readonly max_score: number;
}

/** A category after `normalize_category_results/1`. */
export interface NormalizedCategory {
  readonly [key: string]: unknown;
  readonly category: unknown;
  readonly checkpoints: ReadonlyArray<NormalizedCheckpoint>;
  readonly score: number;
  readonly max_score: number;
}

/** A category of the `score_scan/2` output. */
export interface ScoredCategory extends NormalizedCategory {
  readonly percentage: number | null;
  readonly weight: number;
  readonly letter_grade: string | null;
  readonly available: boolean;
  readonly completeness: "complete" | "incomplete";
}

/** A scoring diagnostic: one checkpoint that makes a category unavailable. */
export interface CheckpointDiagnostic {
  readonly category: string;
  readonly checkpoint_id: string | null;
  readonly reason: string;
}

/** `score_components.stable_core`. */
export interface StableCoreComponent {
  readonly score: number | null;
  readonly applicable_score: number;
  readonly applicable_max_score: number;
  readonly applicable: boolean;
  readonly complete: boolean;
  readonly measured_categories: number;
  readonly expected_categories: number;
  readonly failed_categories: ReadonlyArray<string>;
  readonly missing_categories: ReadonlyArray<string>;
  readonly duplicate_categories: ReadonlyArray<string>;
  readonly unexpected_categories: ReadonlyArray<string>;
  readonly invalid_checkpoints: ReadonlyArray<CheckpointDiagnostic>;
  readonly measured_coverage: {
    readonly earned_points: number;
    readonly applicable_points: number;
  };
}

/** `score_components.emerging` and `score_components.informational`. */
export interface CheckpointComponent {
  readonly score: number | null;
  readonly applicable_score: number;
  readonly applicable_max_score: number;
  readonly applicable: boolean;
}

export interface ScoreComponents {
  readonly stable_core: StableCoreComponent;
  readonly emerging: CheckpointComponent;
  readonly informational: CheckpointComponent;
}

/** The `score_scan/2` output. */
export interface MethodologyScore {
  readonly overall_score: number | null;
  readonly letter_grade: string | null;
  readonly categories: ReadonlyArray<ScoredCategory>;
  readonly score_components: ScoreComponents;
  /**
   * The full result of a version of the 2027 generation
   * (`headline-scoring.ts`). Absent for the Elixir versions.
   */
  readonly headline?: HeadlineScore;
}

/** `checkpoint_id/1` of `Scoring`: `id` before `checkpoint_id`. */
const checkpointId = (checkpoint: Fields): unknown =>
  truthyOr(checkpoint, "id", truthyOr(checkpoint, "checkpoint_id", null));

/** `checkpoint_status/1`. */
const checkpointStatus = (checkpoint: Fields): unknown => truthyOr(checkpoint, "status", null);

const normalizeCheckpoint = (checkpoint: unknown): NormalizedCheckpoint => {
  const record = isFields(checkpoint) ? checkpoint : {};
  return {
    ...record,
    id: checkpointId(record),
    status: checkpointStatus(record),
    score: numberOrZero(valueOr(record, "score", 0)),
    max_score: numberOrZero(valueOr(record, "max_score", 0)),
  };
};

/** `normalize_category_results/1`. */
export const normalizeCategory = (category: ScoringCategoryInput): NormalizedCategory => {
  const checkpointsValue = valueOr(category, "checkpoints", []);
  return {
    ...category,
    category: categoryNameOf(category),
    checkpoints: Arr.map(
      Arr.isArray(checkpointsValue) ? checkpointsValue : [],
      normalizeCheckpoint,
    ),
    score: numberOrZero(valueOr(category, "score", 0)),
    max_score: numberOrZero(valueOr(category, "max_score", 0)),
  };
};

const isErrorCheckpointId = (id: unknown): boolean =>
  typeof id === "string" && Str.endsWith(id, ".error");

/** `checker_failure?/1`: the category has a diagnostic `.error` checkpoint. */
const isCheckerFailure = (category: NormalizedCategory): boolean =>
  Arr.some(category.checkpoints, (checkpoint) => isErrorCheckpointId(checkpoint.id));

/** The category name as `to_string/1` gives it in a diagnostic or a completeness list. */
const nameString = (name: unknown): string =>
  typeof name === "string"
    ? name
    : typeof name === "number" || typeof name === "boolean"
      ? String(name)
      : "";

const diagnosticId = (id: unknown): string | null => (typeof id === "string" ? id : null);

const diagnosticKey = (diagnostic: CheckpointDiagnostic): string =>
  `${diagnostic.category}\u0000${diagnostic.checkpoint_id ?? "\u0001"}\u0000${diagnostic.reason}`;

/** `Enum.uniq/1` and then `Enum.sort_by(&{&1.category, &1.checkpoint_id || "", &1.reason})`. */
export const sortDiagnostics = (
  diagnostics: ReadonlyArray<CheckpointDiagnostic>,
): ReadonlyArray<CheckpointDiagnostic> => {
  const seen = new Set<string>();
  const unique = Arr.filter(diagnostics, (diagnostic) => {
    const key = diagnosticKey(diagnostic);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  return [...unique].sort(
    (left, right) =>
      compareCodePoints(left.category, right.category) ||
      compareCodePoints(left.checkpoint_id ?? "", right.checkpoint_id ?? "") ||
      compareCodePoints(left.reason, right.reason),
  );
};

/**
 * `scanner_checkpoint_contract_diagnostics/3`: duplicate ids and ids of
 * another category. A category with a checker failure has none.
 */
export const contractDiagnostics = (
  rules: MethodologyRules,
  category: string,
  ids: ReadonlyArray<unknown>,
): ReadonlyArray<CheckpointDiagnostic> => {
  if (rules.contract === null || Arr.some(ids, isErrorCheckpointId)) {
    return [];
  }
  const counts = new Map<unknown, number>();
  for (const id of ids) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const duplicates = Arr.flatMap([...counts.entries()], ([id, count]) =>
    typeof id === "string" && count > 1
      ? [{ category, checkpoint_id: id, reason: "duplicate_checkpoint_id" }]
      : [],
  );
  const mismatches = Arr.flatMap([...new Set(ids)], (id) => {
    const rule = typeof id === "string" ? rules.checkpoint(id) : undefined;
    return typeof id === "string" && rule !== undefined && rule.category !== category
      ? [{ category, checkpoint_id: id, reason: "checkpoint_category_mismatch" }]
      : [];
  });
  return sortDiagnostics([...duplicates, ...mismatches]);
};

const isScoredIn = (rules: MethodologyRules, name: unknown): name is string =>
  Arr.some(rules.categories, (category) => category.id === name);

/** `invalid_checkpoint_diagnostics/2`. */
const invalidCheckpointDiagnostics = (
  rules: MethodologyRules,
  categories: ReadonlyArray<NormalizedCategory>,
): ReadonlyArray<CheckpointDiagnostic> =>
  sortDiagnostics(
    Arr.flatMap(categories, (category) => {
      const name = category.category;
      if (!isScoredIn(rules, name)) {
        return [];
      }
      const basic = Arr.flatMap(
        category.checkpoints,
        (checkpoint): ReadonlyArray<CheckpointDiagnostic> => {
          const id = checkpoint.id;
          const reason =
            typeof id !== "string" || trim(id) === ""
              ? "missing_checkpoint_id"
              : !rules.isKnownCheckpoint(id)
                ? "unknown_checkpoint_id"
                : rules.checkpoint(id) === undefined
                  ? "inactive_checkpoint_id"
                  : null;
          return reason === null
            ? []
            : [{ category: name, checkpoint_id: diagnosticId(id), reason }];
        },
      );
      return [
        ...basic,
        ...contractDiagnostics(
          rules,
          name,
          Arr.map(category.checkpoints, (checkpoint) => checkpoint.id),
        ),
      ];
    }),
  );

/** `missing_checkpoint_diagnostics/2`: the contract checkpoints that a category does not supply. */
const missingCheckpointDiagnostics = (
  rules: MethodologyRules,
  categories: ReadonlyArray<NormalizedCategory>,
): ReadonlyArray<CheckpointDiagnostic> => {
  const contract = rules.contract;
  if (contract === null) {
    return [];
  }
  return Arr.flatMap(contract.order, (name) => {
    const group = Arr.filter(categories, (category) => category.category === name);
    const [only] = group;
    if (group.length !== 1 || only === undefined || isCheckerFailure(only)) {
      return [];
    }
    const supplied = new Set<unknown>(Arr.map(only.checkpoints, (checkpoint) => checkpoint.id));
    return Arr.flatMap(contract.ids(name), (id) =>
      supplied.has(id)
        ? []
        : [{ category: name, checkpoint_id: id, reason: "missing_checkpoint_evidence" }],
    );
  });
};

interface Completeness {
  readonly complete: boolean;
  readonly expected_categories: number;
  readonly measured_categories: number;
  readonly failed_categories: ReadonlyArray<string>;
  readonly missing_categories: ReadonlyArray<string>;
  readonly duplicate_categories: ReadonlyArray<string>;
  readonly unexpected_categories: ReadonlyArray<string>;
  readonly invalid_checkpoints: ReadonlyArray<CheckpointDiagnostic>;
}

/** `scoring_completeness/2`. */
const scoringCompleteness = (
  rules: MethodologyRules,
  categories: ReadonlyArray<NormalizedCategory>,
  invalid: ReadonlyArray<CheckpointDiagnostic>,
): Completeness => {
  const names = Arr.map(rules.categories, (category) => category.id);
  const groupOf = (name: string): ReadonlyArray<NormalizedCategory> =>
    Arr.filter(categories, (category) => category.category === name);
  const duplicate = Arr.filter(names, (name) => groupOf(name).length > 1);
  const unexpected = Arr.dedupe(
    Arr.flatMap(categories, (category) =>
      isScoredIn(rules, category.category) ? [] : [nameString(category.category)],
    ),
  );
  const failed = Arr.filter(names, (name) => Arr.some(groupOf(name), isCheckerFailure));
  const missing = Arr.filter(names, (name) => groupOf(name).length === 0);
  const unavailable = new Set<string>([
    ...failed,
    ...missing,
    ...duplicate,
    ...Arr.map(invalid, (diagnostic) => diagnostic.category),
  ]);
  return {
    complete:
      failed.length === 0 &&
      missing.length === 0 &&
      duplicate.length === 0 &&
      unexpected.length === 0 &&
      invalid.length === 0,
    expected_categories: names.length,
    measured_categories: names.length - unavailable.size,
    failed_categories: failed,
    missing_categories: missing,
    duplicate_categories: duplicate,
    unexpected_categories: unexpected,
    invalid_checkpoints: invalid,
  };
};

/** `category_unavailable?/2`. */
const isCategoryUnavailable = (
  category: NormalizedCategory,
  completeness: Completeness,
): boolean => {
  const name = nameString(category.category);
  return (
    Arr.contains(completeness.failed_categories, name) ||
    Arr.contains(completeness.duplicate_categories, name) ||
    Arr.contains(completeness.unexpected_categories, name) ||
    Arr.some(completeness.invalid_checkpoints, (diagnostic) => diagnostic.category === name)
  );
};

/** `applicable?/3`: the checkpoint belongs in a denominator for the detected surfaces. */
export const ruleApplies = (
  rule: Pick<CheckpointRule, "applicability" | "surfaces">,
  surfaces: ReadonlyArray<string>,
  status: unknown,
): boolean => {
  if (status === "skip") {
    return false;
  }
  return (
    rule.applicability === "always" ||
    Arr.some(rule.surfaces, (surface) => Arr.contains(surfaces, surface))
  );
};

/** A checkpoint with the points of its version rule. */
interface Points {
  readonly score: number;
  readonly max_score: number;
}

/** The points of a checkpoint under its rule: the checker points, or scaled to the rule points. */
const pointsOf = (checkpoint: NormalizedCheckpoint, rule: CheckpointRule): Points => {
  if (rule.points === undefined) {
    return checkpoint;
  }
  return checkpoint.max_score > 0
    ? { score: (checkpoint.score / checkpoint.max_score) * rule.points, max_score: rule.points }
    : { score: 0, max_score: 0 };
};

/** The points of the checkpoints of a role that apply to the detected surfaces. */
const rolePoints = (
  rules: MethodologyRules,
  checkpoints: ReadonlyArray<NormalizedCheckpoint>,
  surfaces: ReadonlyArray<string>,
  role: ScoreRole,
): ReadonlyArray<Points> =>
  Arr.flatMap(checkpoints, (checkpoint) => {
    const rule = typeof checkpoint.id === "string" ? rules.checkpoint(checkpoint.id) : undefined;
    return rule !== undefined &&
      rule.score_role === role &&
      ruleApplies(rule, surfaces, checkpoint.status)
      ? [pointsOf(checkpoint, rule)]
      : [];
  });

const sumScores = (points: ReadonlyArray<Points>): number =>
  Arr.reduce(points, 0, (sum, entry) => sum + entry.score);

const sumMaxScores = (points: ReadonlyArray<Points>): number =>
  Arr.reduce(points, 0, (sum, entry) => sum + entry.max_score);

/** `filter_and_recalculate_core/4`: the stable-core points of each category. */
const recalculateCore = (
  rules: MethodologyRules,
  categories: ReadonlyArray<NormalizedCategory>,
  surfaces: ReadonlyArray<string>,
  completeness: Completeness,
): ReadonlyArray<NormalizedCategory> =>
  Arr.map(categories, (category) => {
    if (
      !isScoredIn(rules, category.category) ||
      isCheckerFailure(category) ||
      isCategoryUnavailable(category, completeness)
    ) {
      return { ...category, score: 0, max_score: 0 };
    }
    const core = rolePoints(rules, category.checkpoints, surfaces, "core");
    return { ...category, score: sumScores(core), max_score: sumMaxScores(core) };
  });

/** `applicable_checkpoints/5`: the bonus or informational points that apply. */
const applicablePoints = (
  rules: MethodologyRules,
  categories: ReadonlyArray<NormalizedCategory>,
  surfaces: ReadonlyArray<string>,
  role: ScoreRole,
  completeness: Completeness,
): ReadonlyArray<Points> =>
  Arr.flatMap(categories, (category) =>
    isScoredIn(rules, category.category) && !isCategoryUnavailable(category, completeness)
      ? rolePoints(rules, category.checkpoints, surfaces, role)
      : [],
  );

/** `expected_category_max_score/1`: the denominator of an unavailable category. */
const expectedCategoryMaxScore = (category: NormalizedCategory): number =>
  category.max_score > 0 ? category.max_score : sumMaxScores(category.checkpoints);

/** `materialize_categories/3` and `enrich_categories/2`. */
const enrichCategories = (
  rules: MethodologyRules,
  categories: ReadonlyArray<NormalizedCategory>,
  core: ReadonlyArray<NormalizedCategory>,
  completeness: Completeness,
): ReadonlyArray<ScoredCategory> =>
  Arr.map(categories, (category, index): ScoredCategory => {
    const weight = weightIn(rules, category.category);
    if (isCheckerFailure(category) || isCategoryUnavailable(category, completeness)) {
      return {
        ...category,
        max_score: expectedCategoryMaxScore(category),
        percentage: null,
        weight,
        letter_grade: null,
        available: false,
        completeness: "incomplete",
      };
    }
    const materialized = core[index] ?? category;
    const percentage = calculateCategoryPercentage(materialized);
    return {
      ...category,
      score: materialized.score,
      max_score: materialized.max_score,
      percentage,
      weight,
      letter_grade: gradeFor(rules.gradeBands, round(percentage)),
      available: true,
      completeness: "complete",
    };
  });

/** `score_checkpoint_component/1`. */
const checkpointComponent = (points: ReadonlyArray<Points>): CheckpointComponent => {
  const earned = sumScores(points);
  const maximum = sumMaxScores(points);
  return {
    score: maximum > 0 ? round((earned / maximum) * 100) : null,
    applicable_score: earned,
    applicable_max_score: maximum,
    applicable: maximum > 0,
  };
};

/** `score_category_component/3`. */
const stableCoreComponent = (
  core: ReadonlyArray<NormalizedCategory>,
  overall: number | null,
  completeness: Completeness,
): StableCoreComponent => {
  const earned = Arr.reduce(core, 0, (sum, category) => sum + category.score);
  const maximum = Arr.reduce(core, 0, (sum, category) => sum + category.max_score);
  return {
    score: overall,
    applicable_score: earned,
    applicable_max_score: maximum,
    applicable: maximum > 0,
    complete: completeness.complete,
    measured_categories: completeness.measured_categories,
    expected_categories: completeness.expected_categories,
    failed_categories: completeness.failed_categories,
    missing_categories: completeness.missing_categories,
    duplicate_categories: completeness.duplicate_categories,
    unexpected_categories: completeness.unexpected_categories,
    invalid_checkpoints: completeness.invalid_checkpoints,
    measured_coverage: { earned_points: earned, applicable_points: maximum },
  };
};

/**
 * `score_scan/2` under the rules of one methodology version: only stable-core
 * checkpoints that apply to the detected surfaces count. The headline is
 * `null` until the rules of the version make it available.
 */
export const scoreWithRules = (
  input: ReadonlyArray<ScoringCategoryInput>,
  rules: MethodologyRules,
  surfaces: ReadonlyArray<string> = ["website"],
): MethodologyScore => {
  const categories = Arr.map(input, normalizeCategory);
  const invalid = [
    ...invalidCheckpointDiagnostics(rules, categories),
    ...missingCheckpointDiagnostics(rules, categories),
  ];
  const completeness = scoringCompleteness(rules, categories, invalid);
  const core = recalculateCore(rules, categories, surfaces, completeness);
  const overall = rules.isHeadlineAvailable(core, completeness.complete)
    ? rules.round(rules.aggregate(core))
    : null;
  return {
    overall_score: overall,
    letter_grade: overall === null ? null : gradeFor(rules.gradeBands, overall),
    categories: enrichCategories(rules, categories, core, completeness),
    score_components: {
      stable_core: stableCoreComponent(core, overall, completeness),
      emerging: checkpointComponent(
        applicablePoints(rules, categories, surfaces, "bonus", completeness),
      ),
      informational: checkpointComponent(
        applicablePoints(rules, categories, surfaces, "informational", completeness),
      ),
    },
  };
};

// ── action_impact/2 ──────────────────────────────────────────────────────

/** The headline change of one action (`action_impact/2`). */
export interface ActionImpact {
  readonly score_before: number;
  readonly score_after: number;
  readonly score_delta: number;
  readonly exact_score_delta: number;
}

/** `score_action?/1`: a core action that applies. */
const isScoreAction = (action: Fields): boolean =>
  valueOr(action, "score_role", null) === "core" && valueOr(action, "applicable", true) === true;

/** `put_category_score/2`. */
const putCategoryScore = (category: Fields, score: number): Fields =>
  Rec.has(category, "applicable_score")
    ? { ...category, applicable_score: score }
    : { ...category, score };

/** `apply_action_gain/2`. */
const applyActionGain = (
  categories: ReadonlyArray<Fields>,
  action: Fields,
): ReadonlyArray<Fields> => {
  const target = categoryNameOf(valueOr(action, "category", null));
  return Arr.map(categories, (category) => {
    if (categoryNameOf(category) !== target) {
      return category;
    }
    const totals = categoryTotals(category);
    const requested = Math.max(
      numberOrZero(valueOr(action, "max_score", null)) -
        numberOrZero(valueOr(action, "score", null)),
      0,
    );
    const gain = Math.min(requested, Math.max(totals.max_score - totals.score, 0));
    return putCategoryScore(category, totals.score + gain);
  });
};

/**
 * `action_impact/2` under the rules of a version: the headline change when one
 * action is complete. A non-core or non-applicable action changes nothing.
 */
export const actionImpactWithRules = (
  categories: ReadonlyArray<Fields>,
  action: Fields,
  rules: Pick<MethodologyRules, "aggregate" | "round">,
): ActionImpact => {
  const beforeExact = rules.aggregate(categories);
  const before = rules.round(beforeExact);
  const updated = isScoreAction(action) ? applyActionGain(categories, action) : categories;
  const afterExact = rules.aggregate(updated);
  const after = rules.round(afterExact);
  return {
    score_before: before,
    score_after: after,
    score_delta: after - before,
    exact_score_delta: afterExact - beforeExact,
  };
};
