/**
 * Port of `Isagentready.Benchmarks.Analyzer`: the pure, versioned aggregate
 * analysis of frozen benchmark observations.
 *
 * Published research snapshots must stay reproducible, so this port keeps
 * every Elixir rule, also the key of a missing value in a JSON object
 * (`"nil"` for a group key, `""` for an evidence tier). A test compares it
 * with the Elixir code on generated inputs. One deliberate difference: the
 * browser probe is removed, so a snapshot has no `browser_tasks` counts and
 * a comparison does not compare probe versions. No published snapshot exists
 * (0 benchmark reports in production on 2026-12-02).
 */
import * as Arr from "effect/Array";
import * as Equal from "effect/Equal";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";

/** One checkpoint of a completed scan, without the experimental ones. */
export interface AnalysisCheckpoint {
  readonly id: string;
  readonly status: string;
  readonly evidence_tier: string | null;
}

/** One observation of a wave, as `analysis_observation/2` builds it. */
export interface AnalysisObservation {
  readonly status: string;
  readonly reason_code: string | null;
  readonly industry: string | null;
  readonly profile_score: number | null;
  readonly overall_score: number | null;
  readonly grade: string | null;
  readonly checkpoints: ReadonlyArray<AnalysisCheckpoint>;
}

export interface AnalyzerInput {
  readonly cohort: {
    readonly version: string;
    readonly total: number;
    readonly definition?: unknown;
    readonly selection_algorithm_version?: string | null;
    readonly cohort_seed?: string | null;
    readonly frame_counts?: unknown;
  };
  readonly report: {
    readonly version: string;
    readonly methodology_version: string;
    readonly profile: string;
    readonly analysis_version: string;
  };
  readonly observations: ReadonlyArray<AnalysisObservation>;
}

type Counts = Record<string, number>;

/** The JSON key of an Elixir group key: Jason writes the `nil` atom as `"nil"`. */
const groupKey = (value: string | null): string => (value === null ? "nil" : value);

/** `frequencies/2`: the count of each value, without `nil`. A `Map` has no inherited keys. */
const frequencies = <A>(rows: ReadonlyArray<A>, selector: (row: A) => string | null): Counts => {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = selector(row);
    if (value !== null) {
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }
  return Rec.fromEntries(counts);
};

/** `Enum.group_by/2` in first-seen order. */
const groupBy = <A>(rows: ReadonlyArray<A>, key: (row: A) => string): Map<string, Array<A>> => {
  const groups = new Map<string, Array<A>>();
  for (const row of rows) {
    const name = key(row);
    const members = groups.get(name);
    if (members === undefined) {
      groups.set(name, [row]);
    } else {
      members.push(row);
    }
  }
  return groups;
};

/** `percentile/2`: the value at the nearest zero-based index, half away from zero. */
const percentile = (values: ReadonlyArray<number>, fraction: number): number | null =>
  values.length === 0 ? null : (values[Math.round((values.length - 1) * fraction)] ?? null);

const binOf = (value: number): string => {
  if (value < 20) {
    return "0-19";
  }
  if (value < 40) {
    return "20-39";
  }
  if (value < 60) {
    return "40-59";
  }
  return value < 80 ? "60-79" : "80-100";
};

const bins = (values: ReadonlyArray<number>): Counts => {
  const counts: Counts = { "0-19": 0, "20-39": 0, "40-59": 0, "60-79": 0, "80-100": 0 };
  for (const value of values) {
    const key = binOf(value);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
};

interface Distribution {
  readonly count: number;
  readonly median: number | null;
  readonly q1: number | null;
  readonly q3: number | null;
  readonly bins: Counts;
  readonly rounding_rule: string;
}

/** `distribution/2`. */
const distribution = (
  rows: ReadonlyArray<AnalysisObservation>,
  key: "profile_score" | "overall_score",
): Distribution => {
  const values = Arr.sort(
    Arr.flatMap(rows, (row) => {
      const value = row[key];
      return value === null ? [] : [value];
    }),
    Order.Number,
  );
  return {
    count: values.length,
    median: percentile(values, 0.5),
    q1: percentile(values, 0.25),
    q3: percentile(values, 0.75),
    bins: bins(values),
    rounding_rule: "nearest_zero_based_index_half_away_from_zero",
  };
};

const statuses = ["pass", "partial", "fail", "skip"] as const;

const fixedStatusCounts = (rows: ReadonlyArray<AnalysisCheckpoint>): Counts => {
  const counts = frequencies(rows, (row) => row.status);
  return Rec.fromEntries(Arr.map(statuses, (status) => [status, counts[status] ?? 0]));
};

/** `Float.round(count / denominator, 6)`. `toFixed` rounds the exact binary value, as `Float.round/2` does. */
const roundRate = (count: number, denominator: number): number =>
  denominator === 0 ? 0 : Number((count / denominator).toFixed(6));

const fixedStatusRates = (rows: ReadonlyArray<AnalysisCheckpoint>): Counts => {
  const counts = fixedStatusCounts(rows);
  return Rec.fromEntries(
    Arr.map(statuses, (status) => [status, roundRate(counts[status] ?? 0, rows.length)]),
  );
};

const rateGroups = (
  rows: ReadonlyArray<AnalysisCheckpoint>,
  key: (row: AnalysisCheckpoint) => string,
): Record<string, unknown> =>
  Rec.fromEntries(
    Arr.map([...groupBy(rows, key)], ([name, members]) => [
      name,
      {
        denominator: members.length,
        statuses: fixedStatusCounts(members),
        rates: fixedStatusRates(members),
      },
    ]),
  );

const attrition = (observations: ReadonlyArray<AnalysisObservation>): Record<string, unknown> => {
  const attrited = Arr.filter(observations, (row) => row.status !== "completed");
  const count = (status: string): number =>
    Arr.filter(attrited, (row) => row.status === status).length;
  return {
    failed: count("failed"),
    unavailable: count("unavailable"),
    methodology_mismatch: count("methodology_mismatch"),
    completed: Arr.filter(observations, (row) => row.status === "completed").length,
    reasons: frequencies(attrited, (row) => row.reason_code),
  };
};

/** `analyze/1`: the aggregate snapshot of a wave. */
export const analyze = (input: AnalyzerInput): Record<string, unknown> => {
  const completed = Arr.filter(input.observations, (row) => row.status === "completed");
  const checkpoints = Arr.flatMap(completed, (row) => row.checkpoints);
  const { cohort, report } = input;
  return {
    schema_version: "1",
    cohort_version: cohort.version,
    report_version: report.version,
    methodology_version: report.methodology_version,
    profile: report.profile,
    analysis_version: report.analysis_version,
    sampling: {
      frame_definition: cohort.definition === undefined ? {} : cohort.definition,
      selection_algorithm_version: cohort.selection_algorithm_version ?? null,
      cohort_seed: cohort.cohort_seed ?? null,
      frame_counts: cohort.frame_counts === undefined ? {} : cohort.frame_counts,
    },
    denominators: {
      scheduled: cohort.total,
      cohort: cohort.total,
      completed: completed.length,
      strata: frequencies(input.observations, (row) => row.industry),
    },
    attrition: attrition(input.observations),
    profile_scores: {
      ...distribution(completed, "profile_score"),
      by_stratum: Rec.fromEntries(
        Arr.map([...groupBy(completed, (row) => groupKey(row.industry))], ([stratum, rows]) => [
          stratum,
          distribution(rows, "profile_score"),
        ]),
      ),
    },
    stable_checkpoints: rateGroups(checkpoints, (row) => row.id),
    evidence_tiers: rateGroups(checkpoints, (row) => row.evidence_tier ?? ""),
    compatibility_metrics: {
      label: "legacy compatibility metrics",
      overall_scores: distribution(completed, "overall_score"),
      grades: frequencies(completed, (row) => row.grade),
    },
  };
};

const comparisonFields = [
  "cohort_version",
  "methodology_version",
  "profile",
  "analysis_version",
] as const;

type ComparisonField = (typeof comparisonFields)[number];

/** `comparison_value/2`: a plain field keeps `false` apart from a missing value. */
const comparisonValue = (
  snapshot: Readonly<Record<string, unknown>>,
  field: ComparisonField,
): unknown => snapshot[field] ?? null;

/** `comparable?/2`: `ok`, or the first field that differs, as `<field>_mismatch`. */
export const comparable = (
  left: Readonly<Record<string, unknown>>,
  right: Readonly<Record<string, unknown>>,
): "ok" | `${ComparisonField}_mismatch` => {
  for (const field of comparisonFields) {
    if (!Equal.equals(comparisonValue(left, field), comparisonValue(right, field))) {
      return `${field}_mismatch`;
    }
  }
  return "ok";
};
