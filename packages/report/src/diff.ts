/**
 * Port of `PublicReport.Diff` (monitoring alerts, history) and of
 * `Scanning.Comparison.build/2` (the compare page): methodology-safe deltas
 * between two stored scans.
 *
 * Two scans compare only when they have the same methodology version, both
 * have a public headline and both hold the same category and checkpoint ids.
 */
import { round } from "@isagentready/scanner/elixir";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import type { ReportBuilder } from "./build.ts";
import type { StoredCategory, StoredScan } from "./stored-scan.ts";
import { compareStrings } from "./values.ts";
import { storedCheckpoints } from "./generation.ts";

export type DiffReason =
  | "methodology_unavailable"
  | "methodology_changed"
  | "score_unavailable"
  | "evidence_unavailable";

export interface CategoryDelta {
  readonly id: string;
  readonly before: number;
  readonly after: number;
  readonly delta: number;
}

export interface CheckpointChange {
  readonly id: string;
  readonly before: string | null;
  readonly after: string | null;
  readonly score_delta: number;
}

export type ScanDiff =
  | { readonly comparable: false; readonly reason: DiffReason }
  | {
      readonly comparable: true;
      readonly methodology_version: string;
      readonly overall_score_delta: number;
      readonly category_deltas: ReadonlyArray<CategoryDelta>;
      readonly checkpoint_changes: ReadonlyArray<CheckpointChange>;
    };

/** A stored scan with the domain of its website. */
export interface DomainScan {
  readonly scan: StoredScan;
  readonly domain: string;
}

const sortedUnique = (ids: ReadonlyArray<string>): ReadonlyArray<string> =>
  [...new Set(ids)].sort(compareStrings);

/** `category_map/1`: the last row of a repeated category wins. */
const categoryMap = (scan: StoredScan): ReadonlyMap<string, StoredCategory> =>
  new Map(Arr.map(scan.categories, (category) => [category.category, category] as const));

/** `checkpoint_map/1`: checkpoint ids across all categories; the last row wins. */
const checkpointMap = (
  scan: StoredScan,
): ReadonlyMap<string, { readonly status: string; readonly score: number }> =>
  storedCheckpoints(scan);

const sameNonEmptyKeys = (
  left: ReadonlyMap<string, unknown>,
  right: ReadonlyMap<string, unknown>,
): boolean =>
  left.size > 0 && left.size === right.size && Arr.every([...left.keys()], (id) => right.has(id));

/** `category_score/1`: the rounded percentage, 0 without a maximum. */
const categoryScore = (category: StoredCategory | undefined): number =>
  category === undefined || category.max_score <= 0
    ? 0
    : Math.min(Math.max(round((category.score / category.max_score) * 100), 0), 100);

type CheckpointEvidence = { readonly status: string; readonly score: number } | undefined;

const missingEvidence = { status: null, score: 0 } as const;

/** One changed checkpoint, or nothing when the status and the score stay. */
const checkpointChange = (
  id: string,
  before: CheckpointEvidence,
  after: CheckpointEvidence,
): ReadonlyArray<CheckpointChange> => {
  const left = before ?? missingEvidence;
  const right = after ?? missingEvidence;
  const scoreDelta = right.score - left.score;
  return left.status !== right.status || scoreDelta !== 0
    ? [{ id, before: left.status, after: right.status, score_delta: scoreDelta }]
    : [];
};

/**
 * `public_score/1`: under the current version the headline of the canonical
 * v3 report, else the stored headline.
 */
const publicScore = (builder: ReportBuilder, entry: DomainScan): number | null => {
  if (entry.scan.methodology_version !== methodologyVersion) {
    return entry.scan.overall_score;
  }
  const projection = builder.canonicalScanProjection(entry.scan, entry.domain);
  return Result.isSuccess(projection) ? projection.success.overall_score : null;
};

/** `Diff.compare/2`. */
export const compareScans = (
  builder: ReportBuilder,
  left: DomainScan,
  right: DomainScan,
): ScanDiff => {
  const leftVersion = left.scan.methodology_version;
  const rightVersion = right.scan.methodology_version;
  if (leftVersion === null || rightVersion === null) {
    return { comparable: false, reason: "methodology_unavailable" };
  }
  if (leftVersion !== rightVersion) {
    return { comparable: false, reason: "methodology_changed" };
  }
  const leftScore = publicScore(builder, left);
  const rightScore = publicScore(builder, right);
  if (
    leftScore === null ||
    rightScore === null ||
    !Number.isInteger(leftScore) ||
    !Number.isInteger(rightScore)
  ) {
    return { comparable: false, reason: "score_unavailable" };
  }
  const leftCategories = categoryMap(left.scan);
  const rightCategories = categoryMap(right.scan);
  const leftCheckpoints = checkpointMap(left.scan);
  const rightCheckpoints = checkpointMap(right.scan);
  // Stored rows always hold integer scores and a known status, so the
  // remaining checks of `detailed_evidence_available?/2` always pass.
  if (
    !sameNonEmptyKeys(leftCategories, rightCategories) ||
    !sameNonEmptyKeys(leftCheckpoints, rightCheckpoints) ||
    Arr.some(
      [...leftCategories.values(), ...rightCategories.values()],
      (category) => category.max_score < 0,
    )
  ) {
    return { comparable: false, reason: "evidence_unavailable" };
  }
  return {
    comparable: true,
    methodology_version: leftVersion,
    overall_score_delta: rightScore - leftScore,
    category_deltas: Arr.map(
      sortedUnique([...leftCategories.keys(), ...rightCategories.keys()]),
      (id) => {
        const before = categoryScore(leftCategories.get(id));
        const after = categoryScore(rightCategories.get(id));
        return { id, before, after, delta: after - before };
      },
    ),
    checkpoint_changes: Arr.flatMap(
      sortedUnique([...leftCheckpoints.keys(), ...rightCheckpoints.keys()]),
      (id) => checkpointChange(id, leftCheckpoints.get(id), rightCheckpoints.get(id)),
    ),
  };
};

export interface ComparisonSide {
  readonly domain: string;
  readonly overall_score: number | null;
  readonly letter_grade: string | null;
  readonly methodology_version: string | null;
}

export type Comparison =
  | {
      readonly state: "ready";
      readonly left: ComparisonSide;
      readonly right: ComparisonSide;
      readonly comparable: false;
      readonly reason: DiffReason;
    }
  | {
      readonly state: "ready";
      readonly left: ComparisonSide;
      readonly right: ComparisonSide;
      readonly comparable: true;
      readonly winner: "left" | "right" | "tie";
      readonly score_gap: number;
      readonly methodology_version: string;
      readonly category_deltas: ReadonlyArray<{
        readonly id: string;
        readonly left: number;
        readonly right: number;
        readonly delta: number;
      }>;
      readonly checkpoint_changes: ReadonlyArray<{
        readonly id: string;
        readonly left: string | null;
        readonly right: string | null;
        readonly score_delta: number;
      }>;
    };

/** `public_scan/1`: the scan with its canonical headline. */
const publicScan = (builder: ReportBuilder, entry: DomainScan): DomainScan => {
  const projection = builder.canonicalScanProjection(entry.scan, entry.domain);
  if (Result.isFailure(projection)) {
    return { ...entry, scan: { ...entry.scan, overall_score: null, letter_grade: null } };
  }
  return {
    ...entry,
    scan: {
      ...entry.scan,
      overall_score: projection.success.overall_score,
      letter_grade: projection.success.letter_grade,
      profile_results: projection.success.profile_results,
    },
  };
};

const summary = (entry: DomainScan): ComparisonSide => ({
  domain: entry.domain,
  overall_score: entry.scan.overall_score,
  letter_grade: entry.scan.letter_grade,
  methodology_version: entry.scan.methodology_version,
});

const scoreAvailable = (
  scan: StoredScan,
): scan is StoredScan & { readonly overall_score: number } =>
  typeof scan.overall_score === "number" &&
  Number.isInteger(scan.overall_score) &&
  scan.letter_grade !== null;

/**
 * `Comparison.build/2`: a stable public comparison of two completed scans.
 * The domain of each side is the domain of its website.
 */
export const buildComparison = (
  builder: ReportBuilder,
  leftInput: DomainScan,
  rightInput: DomainScan,
): Comparison => {
  const left = publicScan(builder, leftInput);
  const right = publicScan(builder, rightInput);
  const base = { state: "ready" as const, left: summary(left), right: summary(right) };
  if (!scoreAvailable(left.scan) || !scoreAvailable(right.scan)) {
    return { ...base, comparable: false, reason: "score_unavailable" };
  }
  const leftScore = left.scan.overall_score;
  const rightScore = right.scan.overall_score;
  const diff = compareScans(builder, left, right);
  if (!diff.comparable) {
    return { ...base, comparable: false, reason: diff.reason };
  }
  return {
    ...base,
    comparable: true,
    winner: leftScore > rightScore ? "left" : rightScore > leftScore ? "right" : "tie",
    score_gap: Math.abs(leftScore - rightScore),
    methodology_version: diff.methodology_version,
    category_deltas: Arr.map(diff.category_deltas, (delta) => ({
      id: delta.id,
      left: delta.before,
      right: delta.after,
      delta: delta.delta,
    })),
    checkpoint_changes: Arr.map(diff.checkpoint_changes, (change) => ({
      id: change.id,
      left: change.before,
      right: change.after,
      score_delta: change.score_delta,
    })),
  };
};
