/**
 * Builds the localized view model of a published benchmark report.
 * Port of `IsagentreadyWeb.BenchmarkLive` snapshot projections.
 */
import type { BenchmarkReportRow } from "@isagentready/db/Rows";
import type {
  BenchmarkCheckpointGroup,
  BenchmarkCheckpointRow,
  BenchmarkKeyValueRow,
  BenchmarkRate,
  BenchmarkReportView,
  BenchmarkScoreBin,
  BenchmarkStageId,
  BenchmarkStratumRow,
} from "@isagentready/rankings-page/benchmark-model";
import { definitions202701 } from "@isagentready/scanner/checkpoint-catalog-2027-01";
import {
  localize,
  makeCheckpointCatalog,
  stableId,
} from "@isagentready/scanner/checkpoint-catalog";
import { compareCodePoints } from "@isagentready/scanner/elixir";
import { isHeadlineVersion } from "@isagentready/scanner/version-generation";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import type { PageLocale } from "./pageRequest.ts";

const catalog = makeCheckpointCatalog({ host: "isagentready.com" });
const catalog202701 = definitions202701(catalog);
const byId202701 = new Map([
  ...Arr.map(catalog202701, (entry) => [entry.id, entry] as const),
  ...Arr.map(catalog202701, (entry) => [entry.legacy_id, entry] as const),
]);

const STAGES: ReadonlyArray<BenchmarkStageId> = ["find", "read", "act", "other"];

const byKey: Order.Order<readonly [string, unknown]> = ([left], [right]) => {
  const diff = compareCodePoints(left, right);
  return diff < 0 ? -1 : diff > 0 ? 1 : 0;
};

const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object" && !Arr.isArray(value);

const recordAt = (
  source: Readonly<Record<string, unknown>> | null,
  key: string,
): Readonly<Record<string, unknown>> | null => {
  if (source === null) {
    return null;
  }
  const value = source[key];
  return isPlainObject(value) ? value : null;
};

const stringAt = (source: Readonly<Record<string, unknown>> | null, key: string): string | null => {
  if (source === null) {
    return null;
  }
  const value = source[key];
  return typeof value === "string" ? value : null;
};

const intAt = (source: Readonly<Record<string, unknown>> | null, key: string): number | null => {
  if (source === null) {
    return null;
  }
  const value = source[key];
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
};

const formatTimestamp = (ms: number | null): string | null =>
  ms === null ? null : Option.getOrNull(Option.map(DateTime.make(ms), DateTime.formatIso));

const scalarText = (value: unknown): string => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  return "-";
};

const sortedEntries = (
  source: Readonly<Record<string, unknown>> | null,
): ReadonlyArray<readonly [string, unknown]> => {
  if (source === null) {
    return [];
  }
  return Arr.sort(Rec.toEntries(source), byKey);
};

const keyValueRows = (
  source: Readonly<Record<string, unknown>> | null,
  excluded: ReadonlyArray<string> = [],
): ReadonlyArray<BenchmarkKeyValueRow> =>
  Arr.flatMap(sortedEntries(source), ([key, value]) =>
    excluded.includes(key) ? [] : [{ key, value: scalarText(value) }],
  );

const scoreBins = (
  snapshot: Readonly<Record<string, unknown>> | null,
): ReadonlyArray<BenchmarkScoreBin> => {
  const bins = recordAt(recordAt(snapshot, "profile_scores"), "bins");
  return Arr.flatMap(sortedEntries(bins), ([label, value]) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return [];
    }
    const rounded = Math.round(value);
    return Number.isSafeInteger(rounded) ? [{ label, value: rounded }] : [];
  });
};

const frameRows = (
  snapshot: Readonly<Record<string, unknown>> | null,
): ReadonlyArray<BenchmarkStratumRow> => {
  const frameCounts = recordAt(recordAt(snapshot, "sampling"), "frame_counts");
  return Arr.map(sortedEntries(frameCounts), ([stratum, value]) => {
    const counts = isPlainObject(value) ? value : null;
    return {
      stratum,
      requested: intAt(counts, "requested"),
      actual: intAt(counts, "actual"),
      eligible: intAt(counts, "eligible"),
    };
  });
};

const limitationsOf = (
  snapshot: Readonly<Record<string, unknown>> | null,
): ReadonlyArray<string> => {
  const raw = snapshot?.["limitations"];
  if (!Arr.isArray(raw)) {
    return [];
  }
  return Arr.filter(raw, (item): item is string => typeof item === "string");
};

const countText = (value: unknown): string =>
  typeof value === "number" && Number.isSafeInteger(value) ? String(value) : "-";

const rateText = (value: unknown): string => {
  if (typeof value !== "number") {
    return "-";
  }
  const scaled = value * 100;
  return Number.isFinite(scaled) ? `${Math.round(scaled)}%` : "-";
};

const rateOf = (
  statuses: Readonly<Record<string, unknown>> | null,
  rates: Readonly<Record<string, unknown>> | null,
  key: "pass" | "partial" | "fail" | "skip",
): BenchmarkRate => ({
  count: countText(statuses?.[key]),
  rate: rateText(rates?.[key]),
});

const stageOf = (stage: string): BenchmarkStageId =>
  stage === "find" || stage === "read" || stage === "act" ? stage : "other";

const lookupDefinition = (id: string, methodologyVersion: string) =>
  isHeadlineVersion(methodologyVersion)
    ? (byId202701.get(id) ?? catalog.definition(id))
    : (catalog.definition(id) ?? byId202701.get(id) ?? null);

const checkpointRow = (
  id: string,
  data: unknown,
  locale: PageLocale,
  methodologyVersion: string,
): BenchmarkCheckpointRow => {
  const record = isPlainObject(data) ? data : null;
  const statuses = recordAt(record, "statuses");
  const ratesRecord = recordAt(record, "rates");
  const rates = {
    pass: rateOf(statuses, ratesRecord, "pass"),
    partial: rateOf(statuses, ratesRecord, "partial"),
    fail: rateOf(statuses, ratesRecord, "fail"),
    skip: rateOf(statuses, ratesRecord, "skip"),
  };
  const definition = lookupDefinition(id, methodologyVersion);
  if (definition === null) {
    return { id, name: id, arIds: [], path: null, stage: "other", rates };
  }
  const localized = localize(definition, locale);
  const detailPath =
    stableId(definition.id) === null
      ? null
      : `/${locale}/methodology/checkpoints/${encodeURIComponent(definition.id)}`;
  return {
    id,
    name: localized.name,
    arIds: [...definition.ar_practice_ids],
    path: detailPath,
    stage: stageOf(definition.stage),
    rates,
  };
};

const checkpointGroups = (
  snapshot: Readonly<Record<string, unknown>> | null,
  locale: PageLocale,
  methodologyVersion: string,
): ReadonlyArray<BenchmarkCheckpointGroup> => {
  const stable = recordAt(snapshot, "stable_checkpoints");
  const rows = Arr.map(sortedEntries(stable), ([id, data]) =>
    checkpointRow(id, data, locale, methodologyVersion),
  );
  const grouped = new Map<BenchmarkStageId, Array<BenchmarkCheckpointRow>>();
  for (const row of rows) {
    const bucket = grouped.get(row.stage);
    if (bucket === undefined) {
      grouped.set(row.stage, [row]);
    } else {
      bucket.push(row);
    }
  }
  return Arr.flatMap(STAGES, (stage) => {
    const stageRows = grouped.get(stage);
    if (stage === "other" && (stageRows === undefined || stageRows.length === 0)) {
      return [];
    }
    return [{ id: stage, rows: stageRows ?? [] }];
  });
};

/** Builds the localized benchmark view from a published `benchmark_reports` row. */
export const buildBenchmarkReport = (
  report: BenchmarkReportRow,
  locale: PageLocale,
): BenchmarkReportView => {
  const snapshot = isPlainObject(report.aggregate_snapshot) ? report.aggregate_snapshot : null;
  const sampling = recordAt(snapshot, "sampling");
  const denominators = recordAt(snapshot, "denominators");
  const attrition = recordAt(snapshot, "attrition");
  return {
    state: "report",
    version: report.version,
    methodologyVersion: report.methodology_version,
    cohortVersion: stringAt(snapshot, "cohort_version"),
    analysisVersion: report.analysis_version,
    selectionCutoff: stringAt(snapshot, "selection_cutoff"),
    publishedAt: formatTimestamp(report.published_at) ?? stringAt(snapshot, "published_at"),
    cohortMembers: intAt(denominators, "cohort"),
    completedScans: intAt(denominators, "completed"),
    actualWindowStart: formatTimestamp(report.actual_window_start),
    actualWindowEnd: formatTimestamp(report.actual_window_end),
    selectionAlgorithm: stringAt(sampling, "selection_algorithm_version"),
    samplingFrame: stringAt(recordAt(sampling, "frame_definition"), "frame"),
    scoreBins: scoreBins(snapshot),
    limitations: limitationsOf(snapshot),
    attritionRows: keyValueRows(attrition, ["reasons"]),
    reasonRows: keyValueRows(recordAt(attrition, "reasons")),
    stratumRows: frameRows(snapshot),
    checkpointGroups: checkpointGroups(snapshot, locale, report.methodology_version),
  };
};
