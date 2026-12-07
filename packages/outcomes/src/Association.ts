import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Equal from "effect/Equal";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type { OutcomeImportBatchRow } from "@isagentready/db/Rows";

type Version =
  | string
  | { readonly registry_version: string | null; readonly classifier_version: string | null };
export interface Metric {
  readonly date: string;
  readonly key: string;
  readonly value: number;
  readonly source: OutcomeImportBatchRow["source_type"];
  readonly source_timezone: string;
  readonly scope: unknown;
  readonly version: Version;
  readonly batch_id: string;
}
export interface ScanEvidence {
  readonly id: string;
  readonly date: string;
  readonly methodology_version: string | null;
  readonly profile_scores: Readonly<Record<string, number | null>>;
  readonly checkpoints: Readonly<Record<string, string>>;
}

/**
 * The browser probe is removed, so an association has no browser evidence.
 * The field stays, because the published contract requires it.
 */
const noBrowserEvidence = {
  status: "compatible",
  probe_versions: [],
  evidence: [],
} as const;

const dayMs = 86_400_000;
const precision = (value: BigDecimal.BigDecimal): BigDecimal.BigDecimal => {
  const digits = String(value.value < 0n ? -value.value : value.value).length;
  return digits <= 34
    ? value
    : BigDecimal.round(value, { scale: value.scale + 34 - digits, mode: "half-from-zero" });
};

// Keep the decimal scale of the operation when the API returns decimal text.
const decimalText = (value: BigDecimal.BigDecimal): string => {
  const negative = value.value < 0n;
  const digits = String(negative ? -value.value : value.value);
  const adjusted = digits.length - value.scale - 1;
  if (value.scale < 0 || adjusted < -6) {
    const mantissa = digits.length === 1 ? digits : `${digits[0]}.${Str.slice(1)(digits)}`;
    return `${negative ? "-" : ""}${mantissa}E${adjusted >= 0 ? "+" : ""}${adjusted}`;
  }
  const padded = Str.padStart(value.scale + 1, "0")(digits);
  const text =
    value.scale <= 0
      ? digits + Str.repeat(-value.scale)("0")
      : Str.slice(0, -value.scale)(padded) + "." + Str.slice(-value.scale)(padded);
  return negative ? "-" + text : text;
};
const asNumberOrText = (value: BigDecimal.BigDecimal): number | string =>
  BigDecimal.isInteger(value) && Number.isSafeInteger(BigDecimal.toNumberUnsafe(value))
    ? BigDecimal.toNumberUnsafe(value)
    : decimalText(value);
const changes = (
  left: Readonly<Record<string, string | number | null>>,
  right: Readonly<Record<string, string | number | null>>,
) =>
  Rec.fromEntries(
    Arr.map([...new Set([...Rec.keys(left), ...Rec.keys(right)])], (key) => {
      const before = left[key] ?? null;
      const after = right[key] ?? null;
      return [
        key,
        typeof before === "number" && typeof after === "number"
          ? { before, after, absolute_delta: after - before }
          : { before, after },
      ];
    }),
  );

type Side = { days: Set<string>; values: Array<number> };
const side = (): Side => ({ days: new Set(), values: [] });
const aggregate = (key: string, s: Side): BigDecimal.BigDecimal => {
  if (key === "search_ctr" || key === "search_average_position") {
    s.values.sort((a, b) => a - b);
    return BigDecimal.fromNumberUnsafe(s.values[Math.floor((s.values.length - 1) / 2)] ?? 0);
  }
  const total = BigDecimal.sumAll(Arr.map(s.values, BigDecimal.fromNumberUnsafe));
  return precision(BigDecimal.divideUnsafe(total, BigDecimal.fromNumberUnsafe(s.days.size)));
};

const unavailable = (
  status: "methodology_version_mismatch" | "source_version_mismatch" | "insufficient_coverage",
) => ({ status, result: null }) as const;

const compare = (key: string, before: Side, after: Side) => {
  const left = aggregate(key, before);
  const right = aggregate(key, after);
  const delta = precision(BigDecimal.subtract(right, left));
  const pct = BigDecimal.isZero(left)
    ? null
    : precision(
        BigDecimal.multiply(
          precision(BigDecimal.divideUnsafe(delta, left)),
          BigDecimal.fromBigInt(100n),
        ),
      );
  return {
    key,
    before: asNumberOrText(left),
    after: asNumberOrText(right),
    absolute_delta: asNumberOrText(delta),
    percentage_delta: pct === null ? null : decimalText(pct),
  };
};

const adjacent = (day: string, scans: ReadonlyArray<ScanEvidence>) => {
  const left = Arr.findLast(scans, (s) => s.date < day);
  const right = Arr.findFirst(scans, (s) => s.date > day);
  if (left._tag === "Some" && right._tag === "Some") {
    const a = left.value;
    const b = right.value;
    if (a.methodology_version !== b.methodology_version) return null;
    return {
      readiness: {
        before_scan_id: a.id,
        after_scan_id: b.id,
        methodology_version: a.methodology_version,
        profile_changes: changes(a.profile_scores, b.profile_scores),
        checkpoint_changes: changes(a.checkpoints, b.checkpoints),
      },
    };
  }
  return { readiness: null };
};

const compatibleSource = (a: Metric, b: Metric): boolean =>
  a.source_timezone === b.source_timezone &&
  Equal.equals(a.scope, b.scope) &&
  Equal.equals(a.version, b.version);

const groupMetrics = (day: string, metrics: ReadonlyArray<Metric>) => {
  const sources = new Map<string, { first: Metric; ids: Set<string> }>();
  const series = new Map<string, { before: Side; after: Side }>();
  const intervention = Date.parse(day);
  for (const row of metrics) {
    const source = sources.get(row.source);
    if (source !== undefined) {
      if (!compatibleSource(source.first, row)) return null;
      source.ids.add(row.batch_id);
    } else sources.set(row.source, { first: row, ids: new Set([row.batch_id]) });
    const offset = (Date.parse(row.date) - intervention) / dayMs;
    if (offset === 0 || Math.abs(offset) > 28) continue;
    const pair = series.get(row.key) ?? { before: side(), after: side() };
    series.set(row.key, pair);
    const group = offset < 0 ? pair.before : pair.after;
    group.days.add(row.date);
    group.values.push(row.value);
  }
  return { sources, series };
};

const analysis = (
  day: string,
  metrics: ReadonlyArray<Metric>,
  scans: ReadonlyArray<ScanEvidence>,
) => {
  const groups = groupMetrics(day, metrics);
  if (groups === null) return unavailable("source_version_mismatch");
  const { sources, series } = groups;
  const scan = adjacent(day, scans);
  if (scan === null) return unavailable("methodology_version_mismatch");
  const summaries = [];
  const coverage: Record<string, { before: number; after: number }> = {};
  for (const [key, { before, after }] of [...series].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    if (before.days.size < 21 || after.days.size < 21) return unavailable("insufficient_coverage");
    coverage[key] = { before: before.days.size, after: after.days.size };
    summaries.push(compare(key, before, after));
  }
  return {
    status: "available",
    result: {
      analysis_version: "1",
      interpretation: "observed_association_only",
      causal_claim: false,
      window_days: 28,
      coverage,
      methodology_version: scan.readiness?.methodology_version ?? null,
      source_versions: Rec.fromEntries(Arr.map([...sources], ([k, v]) => [k, v.first.version])),
      source_batch_ids: Rec.fromEntries(Arr.map([...sources], ([k, v]) => [k, [...v.ids].sort()])),
      metrics: summaries,
      readiness: scan.readiness,
      browser_evidence: noBrowserEvidence,
      limitations: [
        "Seasonality, content, campaigns, platform changes, crawler infrastructure, measurement changes, or other factors may explain the observed association.",
      ],
    },
  } as const;
};
export const analyze = (
  day: string,
  metrics: ReadonlyArray<Metric>,
  scans: ReadonlyArray<ScanEvidence> = [],
): ReturnType<typeof analysis> => analysis(day, metrics, scans);
