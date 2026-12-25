/**
 * The methodology generation of a stored scan. A scan under `2027-01` has
 * report contract 4.0 and the headline of `headline-scoring.ts`; every
 * older scan keeps contract 3.2 and the scoring of its Elixir version.
 */
import * as Order from "effect/Order";
import * as Arr from "effect/Array";
import type { ReportV4 } from "./next/report-v4.ts";
import { requirementsHold } from "@isagentready/scanner/headline-scoring";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import { isHeadlineVersion } from "@isagentready/scanner/version-generation";
import type { StoredCheckpoint, StoredScan } from "./stored-scan.ts";

/** True for a stored scan whose methodology has contract 4.0. */
export const isContractV4Scan = (scan: Pick<StoredScan, "methodology_version">): boolean =>
  isHeadlineVersion(scan.methodology_version);

/** The detected surfaces of a stored scan. */
export const storedSurfaces = (scan: StoredScan): ReadonlyArray<string> => {
  const classification = scan.surface_classification;
  const list: unknown =
    typeof classification === "object" && classification !== null
      ? Reflect.get(classification, "surfaces")
      : undefined;
  return Arr.isArray(list)
    ? Arr.filter(list, (item): item is string => typeof item === "string")
    : ["website"];
};

/** The checkpoints of `2027-01` that need a surface outside the detected surfaces. */
export const checkpointsOutside = (surfaces: ReadonlyArray<string>): ReadonlySet<string> =>
  new Set(
    Arr.flatMap(version202701.checkpoints, (rule) =>
      requirementsHold(rule, surfaces) ? [] : [rule.id],
    ),
  );

/** The checkpoints of a stored scan by id, across all categories; the last row wins. */
export const storedCheckpoints = (
  scan: Pick<StoredScan, "categories">,
): ReadonlyMap<string, StoredCheckpoint> =>
  new Map(
    Arr.flatMap(scan.categories, (category) =>
      Arr.map(
        category.checkpoints,
        (checkpoint) => [checkpoint.checkpoint_id, checkpoint] as const,
      ),
    ),
  );

/** The evidence categories of a stored scan, in the shape that the scoring reads. */
export const storedEvidence = (
  scan: Pick<StoredScan, "categories">,
): ReadonlyArray<Readonly<Record<string, unknown>>> =>
  Arr.map(scan.categories, (category) => ({
    category: category.category,
    checkpoints: Arr.map(category.checkpoints, (checkpoint) => ({
      id: checkpoint.checkpoint_id,
      status: checkpoint.status,
      score: checkpoint.score,
      max_score: checkpoint.max_score,
      reason_code: checkpoint.reason_code ?? null,
    })),
  }));

type Highlight = readonly [string, StoredCheckpoint["status"], number, number];

const priority = { fail: 0, partial: 1, pass: 2, skip: 3 } as const;

const highlightsOf = (category: ReportV4["categories"][number]): ReadonlyArray<Highlight> => {
  const highlights = Arr.flatMap(category.checkpoints, (point): ReadonlyArray<Highlight> =>
    point.role === "headline" &&
    point.applicable &&
    point.status !== "not_measured" &&
    point.score !== null &&
    point.max_score !== null
      ? [[point.checkpoint_id, point.status, point.score, point.max_score]]
      : [],
  );
  return Arr.take(
    Arr.sort(
      highlights,
      Order.make<Highlight>(
        (left, right) =>
          Order.Number(priority[left[1]] - priority[right[1]] || right[3] - left[3], 0) ||
          Order.String(left[0], right[0]),
      ),
    ),
    4,
  );
};

/** The rankings use the outcome and points from the public report. */
export const headlineProjection = (
  report: ReportV4,
): {
  readonly overall_score: number | null;
  readonly letter_grade: string | null;
  readonly profile_results: ReportV4["profiles"];
  readonly headline: ReportV4["outcome"] & {
    readonly categories: ReadonlyArray<
      Pick<ReportV4["categories"][number], "id" | "percentage" | "weight"> & {
        readonly highlights: ReadonlyArray<Highlight>;
      }
    >;
  };
} => ({
  overall_score: report.outcome.status === "scored" ? report.overall_score : null,
  letter_grade: report.outcome.status === "scored" ? report.letter_grade : null,
  profile_results: report.profiles,
  headline: {
    ...report.outcome,
    categories: Arr.map(report.categories, (category) => ({
      id: category.id,
      percentage: category.state === "scored" ? category.percentage : null,
      weight: category.weight,
      highlights: highlightsOf(category),
    })),
  },
});
