/**
 * The view model of the benchmark research pages:
 * `/:locale/research/state-of-agent-ready-web` and
 * `/:locale/research/state-of-agent-ready-web/:version`.
 *
 * The API Worker builds this shape from a published `benchmark_reports` row
 * and sends it over the internal service binding. The web app validates it
 * on the server only (`apps/web/src/server/page-views.ts`), so client
 * modules import only the TypeScript types and keep Effect out of the
 * browser bundle.
 */
import * as Schema from "effect/Schema";

const NullableString = Schema.NullOr(Schema.String);
const NullableInt = Schema.NullOr(Schema.Int);

/** The longest accepted benchmark report version parameter. */
export const MAX_BENCHMARK_VERSION_LENGTH = 128;

export const BenchmarkStageId = Schema.Literals(["find", "read", "act", "other"]);
export type BenchmarkStageId = typeof BenchmarkStageId.Type;

export const BenchmarkRate = Schema.Struct({
  count: Schema.String,
  rate: Schema.String,
});
export type BenchmarkRate = typeof BenchmarkRate.Type;

export const BenchmarkCheckpointRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  arIds: Schema.Array(Schema.String),
  path: NullableString,
  stage: BenchmarkStageId,
  rates: Schema.Struct({
    pass: BenchmarkRate,
    partial: BenchmarkRate,
    fail: BenchmarkRate,
    skip: BenchmarkRate,
  }),
});
export type BenchmarkCheckpointRow = typeof BenchmarkCheckpointRow.Type;

export const BenchmarkCheckpointGroup = Schema.Struct({
  id: BenchmarkStageId,
  rows: Schema.Array(BenchmarkCheckpointRow),
});
export type BenchmarkCheckpointGroup = typeof BenchmarkCheckpointGroup.Type;

export const BenchmarkStratumRow = Schema.Struct({
  stratum: Schema.String,
  requested: NullableInt,
  actual: NullableInt,
  eligible: NullableInt,
});
export type BenchmarkStratumRow = typeof BenchmarkStratumRow.Type;

export const BenchmarkKeyValueRow = Schema.Struct({
  key: Schema.String,
  value: Schema.String,
});
export type BenchmarkKeyValueRow = typeof BenchmarkKeyValueRow.Type;

export const BenchmarkScoreBin = Schema.Struct({
  label: Schema.String,
  value: Schema.Int,
});
export type BenchmarkScoreBin = typeof BenchmarkScoreBin.Type;

export const BenchmarkEmptyView = Schema.Struct({
  state: Schema.Literal("empty"),
});
export type BenchmarkEmptyView = typeof BenchmarkEmptyView.Type;

export const BenchmarkReportView = Schema.Struct({
  state: Schema.Literal("report"),
  version: Schema.String,
  methodologyVersion: Schema.String,
  cohortVersion: NullableString,
  analysisVersion: Schema.String,
  selectionCutoff: NullableString,
  publishedAt: NullableString,
  cohortMembers: NullableInt,
  completedScans: NullableInt,
  actualWindowStart: NullableString,
  actualWindowEnd: NullableString,
  selectionAlgorithm: NullableString,
  samplingFrame: NullableString,
  scoreBins: Schema.Array(BenchmarkScoreBin),
  limitations: Schema.Array(Schema.String),
  attritionRows: Schema.Array(BenchmarkKeyValueRow),
  reasonRows: Schema.Array(BenchmarkKeyValueRow),
  stratumRows: Schema.Array(BenchmarkStratumRow),
  checkpointGroups: Schema.Array(BenchmarkCheckpointGroup),
});
export type BenchmarkReportView = typeof BenchmarkReportView.Type;

export const BenchmarkView = Schema.Union([BenchmarkEmptyView, BenchmarkReportView]);
export type BenchmarkView = typeof BenchmarkView.Type;
