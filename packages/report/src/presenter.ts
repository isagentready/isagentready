/**
 * Port of `Scanning.ResultPresenter`: the render-ready view model of a
 * public report for the scan page. The report stays the wire contract; this
 * module owns the UI-only derivations (ordering, applicability summaries,
 * strongest and weakest category, action rows and quick wins), so a page
 * does not build a second presentation model.
 *
 * Elixir converts statuses, roles and categories to atoms. Here they stay
 * strings from a closed list; an unknown value becomes the Elixir fallback
 * (`skip` for a status, `null` for a role or a tier, `unknown` for a category).
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import type { CheckpointStatus } from "./schema.ts";
import type { StoredCategory } from "./stored-scan.ts";

/** A checkpoint as the presenter reads it. A v2 or v3 checkpoint fits. */
export interface PresentableCheckpoint {
  readonly id: string;
  readonly status?: unknown;
  readonly score_role?: unknown;
  readonly evidence_tier?: unknown;
  readonly applicable?: boolean;
  readonly [key: string]: unknown;
}

/** A category as the presenter reads it. A v2 or v3 category fits. */
export interface PresentableCategory {
  readonly id: string;
  readonly label?: string | null;
  readonly percentage?: number | null;
  readonly applicable?: boolean;
  readonly applicable_score?: number | null;
  readonly applicable_max_score?: number | null;
  readonly available?: boolean;
  readonly completeness?: string;
  readonly checkpoints?: ReadonlyArray<PresentableCheckpoint>;
  readonly [key: string]: unknown;
}

/** An issue as the presenter reads it. */
export interface PresentableIssue {
  readonly id: string;
  readonly category?: string | null;
  readonly score_impact?: {
    readonly score_delta?: number | null;
    readonly exact_score_delta?: number | null;
  } | null;
  readonly [key: string]: unknown;
}

export interface PresentableReport {
  readonly categories: ReadonlyArray<PresentableCategory>;
  readonly issues: ReadonlyArray<PresentableIssue>;
}

export type ScoreRole = "core" | "bonus" | "informational";
export type EvidenceTier = "standard" | "supported" | "emerging" | "experimental";
export type CategoryKey =
  | "discovery"
  | "structured_data"
  | "semantics"
  | "agent_protocols"
  | "security"
  | "unknown";

export interface RenderCheckpoint extends PresentableCheckpoint {
  readonly status: CheckpointStatus;
  readonly evidence_tier: EvidenceTier | null;
  readonly score_role: ScoreRole | null;
  readonly profile_applicability: ReadonlyArray<string>;
  readonly details_bindings: unknown;
  readonly recommendation_bindings: unknown;
  readonly code_example: string | null;
}

export interface RenderCategory extends PresentableCategory {
  readonly category: CategoryKey;
  readonly checkpoints: ReadonlyArray<RenderCheckpoint>;
}

export interface ActionRow extends RenderCheckpoint {
  readonly category_label: string;
  readonly category: CategoryKey;
  readonly potential: number;
  readonly exact_potential: number;
}

export interface PresentationStats {
  readonly passed: number;
  readonly partial: number;
  readonly failed: number;
  readonly skipped: number;
  readonly best_label: string;
  readonly best_target: string | null;
  readonly worst_label: string;
  readonly worst_target: string | null;
}

export interface Presentation<R extends PresentableReport> {
  readonly report: R;
  readonly categories: ReadonlyArray<RenderCategory>;
  readonly strongest_category: RenderCategory | null;
  readonly weakest_category: RenderCategory | null;
  readonly actions: ReadonlyArray<PresentableIssue>;
  readonly quick_wins: ReadonlyArray<ActionRow>;
  readonly action_rows: ReadonlyArray<ActionRow>;
  readonly stats: PresentationStats;
  readonly failing_categories: ReadonlyArray<readonly [CategoryKey, string | null]>;
  readonly roles: Readonly<Record<ScoreRole, ReadonlyArray<string>>>;
  readonly ordering: {
    readonly categories: ReadonlyArray<string>;
    readonly checkpoints: ReadonlyArray<string>;
  };
  readonly applicability: {
    readonly categories: Readonly<Record<string, boolean>>;
    /** Keyed by category id and checkpoint id, joined with `/`. */
    readonly checkpoints: Readonly<Record<string, boolean>>;
  };
}

export interface PresentOptions {
  /** The stored category rows: they give the fields that the report does not carry. */
  readonly sourceCategories?: ReadonlyArray<StoredCategory>;
  /** Only these categories count for rankings and remediation. */
  readonly visibleCategoryIds?: ReadonlyArray<string>;
  readonly includeNonApplicable?: boolean;
}

const quickWinCount = 3;
const categoryKeys: ReadonlyArray<CategoryKey> = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
];

const statusOf = (status: unknown): CheckpointStatus =>
  status === "pass" || status === "partial" || status === "fail" ? status : "skip";

const scoreRoleOf = (role: unknown): ScoreRole | null =>
  role === "core" || role === "bonus" || role === "informational" ? role : null;

const evidenceTierOf = (tier: unknown): EvidenceTier | null =>
  tier === "standard" || tier === "supported" || tier === "emerging" || tier === "experimental"
    ? tier
    : null;

const categoryKeyOf = (category: unknown): CategoryKey =>
  Arr.findFirst(categoryKeys, (key) => key === category).pipe((found) =>
    found._tag === "Some" ? found.value : "unknown",
  );

/** `score_role/1`: a missing or unknown role counts as core. */
const roleOf = (checkpoint: PresentableCheckpoint): ScoreRole =>
  scoreRoleOf(checkpoint.score_role) ?? "core";

const evidenceAvailable = (category: PresentableCategory): boolean =>
  category.available !== false && category.completeness !== "incomplete";

const rankable = (category: PresentableCategory): boolean =>
  evidenceAvailable(category) && typeof category.percentage === "number";

/** `applicable_percentage/1`. */
const applicablePercentage = (category: PresentableCategory): number => {
  const score = category.applicable_score;
  const maxScore = category.applicable_max_score;
  return typeof score === "number" && typeof maxScore === "number" && maxScore > 0
    ? (score / maxScore) * 100
    : (category.percentage ?? 0);
};

/** `Enum.max_by/3` and `Enum.min_by/3`: the first element wins a tie. */
const extremeBy = <A>(
  items: ReadonlyArray<A>,
  value: (item: A) => number,
  max: boolean,
): A | null => {
  let best: A | null = null;
  let bestValue = 0;
  for (const item of items) {
    const current = value(item);
    if (best === null || (max ? current > bestValue : current < bestValue)) {
      best = item;
      bestValue = current;
    }
  }
  return best;
};

const renderCategories = (
  categories: ReadonlyArray<PresentableCategory>,
  sourceCategories: ReadonlyArray<StoredCategory>,
): ReadonlyArray<RenderCategory> => {
  const sources = new Map<string, StoredCategory>(
    Arr.map(sourceCategories, (source) => [source.category, source] as const),
  );
  return Arr.map(categories, (category) => {
    const source = sources.get(category.id);
    const sourceCheckpoints = new Map(
      Arr.map(
        source?.checkpoints ?? [],
        (checkpoint) => [checkpoint.checkpoint_id, checkpoint] as const,
      ),
    );
    return {
      ...category,
      category: categoryKeyOf(category.id),
      checkpoints: Arr.map(category.checkpoints ?? [], (checkpoint): RenderCheckpoint => {
        const stored = sourceCheckpoints.get(checkpoint.id);
        return {
          ...checkpoint,
          status: statusOf(checkpoint.status),
          evidence_tier: evidenceTierOf(checkpoint.evidence_tier),
          score_role: scoreRoleOf(checkpoint.score_role),
          profile_applicability: stored?.profile_applicability ?? [],
          details_bindings: stored?.details_bindings ?? null,
          recommendation_bindings: stored?.recommendation_bindings ?? null,
          code_example: stored?.code_example ?? null,
        };
      }),
    };
  });
};

const actionable = (issue: PresentableIssue): boolean =>
  (issue.score_impact?.score_delta ?? 0) > 0 || (issue.score_impact?.exact_score_delta ?? 0) > 0;

const labelOf = (category: PresentableCategory | null): string =>
  category === null ? "-" : (category.label ?? "-");

const targetOf = (category: PresentableCategory | null): string | null =>
  category === null ? null : `cat-${category.id}`;

const pairKey = (category: string, checkpoint: string): string => `${category}/${checkpoint}`;

/** `ResultPresenter.present/2`. */
export const present = <R extends PresentableReport>(
  report: R,
  options: PresentOptions = {},
): Presentation<R> => {
  const visibleIds =
    options.visibleCategoryIds === undefined ? null : new Set(options.visibleCategoryIds);
  const categories = renderCategories(report.categories, options.sourceCategories ?? []);
  const surface = Arr.filter(
    categories,
    (category) => visibleIds === null || visibleIds.has(category.id),
  );
  const visible = Arr.filter(
    surface,
    (category) => category.applicable !== false || options.includeNonApplicable === true,
  );
  const available = Arr.filter(visible, evidenceAvailable);
  const ranked = Arr.filter(available, rankable);
  const actionableIds = new Set(Arr.map(available, (category) => category.id));
  const actions = Arr.filter(
    report.issues,
    (issue) =>
      actionable(issue) &&
      (issue.category === null ||
        issue.category === undefined ||
        actionableIds.has(issue.category)),
  );

  const checkpointIndex = new Map<string, readonly [RenderCategory, RenderCheckpoint]>();
  for (const category of categories) {
    for (const checkpoint of category.checkpoints) {
      checkpointIndex.set(pairKey(category.id, checkpoint.id), [category, checkpoint]);
    }
  }
  const actionRows = Arr.flatMap(actions, (action): ReadonlyArray<ActionRow> => {
    const categoryId = action.category ?? "";
    const found = checkpointIndex.get(pairKey(categoryId, action.id));
    if (found === undefined) {
      return [];
    }
    const [category, checkpoint] = found;
    return [
      {
        ...checkpoint,
        category_label: labelOf(category),
        category: categoryKeyOf(categoryId),
        potential: action.score_impact?.score_delta ?? 0,
        exact_potential: action.score_impact?.exact_score_delta ?? 0,
      },
    ];
  });

  const statsCategories = Arr.filter(surface, evidenceAvailable);
  const core = Arr.filter(
    Arr.flatMap(statsCategories, (category) => category.checkpoints),
    (checkpoint) => roleOf(checkpoint) === "core",
  );
  const assessed = Arr.filter(
    core,
    (checkpoint) => checkpoint.applicable !== false && checkpoint.status !== "skip",
  );
  const count = (status: CheckpointStatus): number =>
    Arr.filter(assessed, (checkpoint) => checkpoint.status === status).length;
  const best = extremeBy(ranked, applicablePercentage, true);
  const worst = extremeBy(ranked, applicablePercentage, false);
  const allCheckpoints = Arr.flatMap(categories, (category) => category.checkpoints);
  const roleIds = (role: ScoreRole): ReadonlyArray<string> =>
    Arr.map(
      Arr.filter(allCheckpoints, (checkpoint) => roleOf(checkpoint) === role),
      (checkpoint) => checkpoint.id,
    );

  return {
    report,
    categories,
    strongest_category: best,
    weakest_category: worst,
    actions,
    quick_wins: Arr.take(actionRows, quickWinCount),
    action_rows: actionRows,
    stats: {
      passed: count("pass"),
      partial: count("partial"),
      failed: count("fail"),
      skipped: Arr.filter(
        core,
        (checkpoint) => checkpoint.status === "skip" || checkpoint.applicable === false,
      ).length,
      best_label: labelOf(best),
      best_target: targetOf(best),
      worst_label: labelOf(worst),
      worst_target: targetOf(worst),
    },
    failing_categories: Arr.map(
      Arr.filter(available, (category) =>
        Arr.some(
          category.checkpoints,
          (checkpoint) =>
            roleOf(checkpoint) === "core" &&
            checkpoint.applicable !== false &&
            (checkpoint.status === "fail" || checkpoint.status === "partial"),
        ),
      ),
      (category) => [category.category, category.label ?? null] as const,
    ),
    roles: {
      core: roleIds("core"),
      bonus: roleIds("bonus"),
      informational: roleIds("informational"),
    },
    ordering: {
      categories: Arr.map(categories, (category) => category.id),
      checkpoints: Arr.map(allCheckpoints, (checkpoint) => checkpoint.id),
    },
    applicability: {
      categories: Rec.fromEntries(
        Arr.map(categories, (category) => [category.id, category.applicable !== false] as const),
      ),
      checkpoints: Rec.fromEntries(
        Arr.flatMap(categories, (category) =>
          Arr.map(
            category.checkpoints,
            (checkpoint) =>
              [pairKey(category.id, checkpoint.id), checkpoint.applicable !== false] as const,
          ),
        ),
      ),
    },
  };
};
