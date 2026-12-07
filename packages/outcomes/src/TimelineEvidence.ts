import { Discoverability } from "@isagentready/db/Discoverability";
import { Outcomes } from "@isagentready/db/Outcomes";
import type { OutcomeImportBatchRow, OutcomeDailyMetricRow } from "@isagentready/db/Rows";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { ScanDocumentError } from "@isagentready/db/Errors";
import { isStableCheckpoint } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import type { Metric, ScanEvidence } from "./Association.ts";
import type { ProbePoint } from "./ProbeComparisons.ts";
export const iso = (ms: number): string => DateTime.formatIso(DateTime.makeUnsafe(ms));
const record = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
const object = (v: unknown): Readonly<Record<string, unknown>> =>
  Option.getOrElse(record(v), () => ({}));
const stringField = (r: Readonly<Record<string, unknown>>, k: string): string | null =>
  typeof r[k] === "string" ? r[k] : null;

const scanData = (websiteId: string, from: number, until: number) =>
  Effect.gen(function* () {
    const outcomes = yield* Outcomes;
    const scans = yield* outcomes.completedScans(websiteId, from, until);
    const ids = Arr.map(scans, (s) => s.id);
    const checkpoints = new Map<string, Record<string, string>>();
    for (const cp of yield* outcomes.scanCheckpoints(ids)) {
      if (!isStableCheckpoint(cp.checkpoint_id, "ai_search_visibility")) continue;
      const values = checkpoints.get(cp.scan_id) ?? {};
      values[cp.checkpoint_id] = cp.status;
      checkpoints.set(cp.scan_id, values);
    }
    const store = yield* ScanDocumentStore;
    const data = yield* Effect.forEach(
      scans,
      (scan) =>
        Effect.gen(function* () {
          const raw =
            scan.document_sha256 === null ? null : yield* store.get(scan.id, scan.document_sha256);
          const decoded =
            raw === null
              ? null
              : Schema.decodeUnknownOption(
                  Schema.Struct({
                    scan: Schema.Struct({ profile_results: Schema.optionalKey(Schema.Unknown) }),
                  }),
                )(raw);
          if (decoded?._tag === "None")
            return yield* new ScanDocumentError({
              scanId: scan.id,
              reason: "invalid",
              message: "Invalid scan document",
            });
          const profiles = object(decoded?.value.scan.profile_results);
          const completed = scan.completed_at ?? scan.inserted_at;
          const summary = {
            id: scan.id,
            completed_at: iso(completed),
            methodology_version: scan.methodology_version ?? "legacy",
            profile_results: profiles,
            overall_score: scan.overall_score,
            letter_grade: scan.letter_grade,
            label: "observation",
            // The browser probe is removed. The published contract keeps the field, always empty.
            browser_tasks: [],
          } as const;
          const evidence: ScanEvidence = {
            id: scan.id,
            date: DateTime.formatIsoDateUtc(DateTime.makeUnsafe(completed)),
            methodology_version: scan.methodology_version,
            profile_scores: Rec.map(profiles, (v) => {
              const score = object(v)["score"];
              return typeof score === "number" ? score : null;
            }),
            checkpoints: checkpoints.get(scan.id) ?? {},
          };
          return { summary, evidence };
        }),
      { concurrency: 2 },
    );
    return { scans: Arr.map(data, (d) => d.summary), evidence: Arr.map(data, (d) => d.evidence) };
  });
export const timelineScans = (
  websiteId: string,
  from: number,
  until: number,
): ReturnType<typeof scanData> => scanData(websiteId, from, until);

const probeData = (siteId: string, from: number, until: number) =>
  Effect.gen(function* () {
    const service = yield* Discoverability;
    const newest = yield* service.observationsInRange(siteId, from, until, 100);
    const rows = Arr.reverse(Arr.take(newest, 100));
    const batches = new Map(
      Arr.map(
        yield* service.batchesByIds(siteId, [...new Set(Arr.map(rows, (r) => r.batch_id))]),
        (b) => [b.id, b] as const,
      ),
    );
    const points: Array<ProbePoint> = [];
    const observations = Arr.flatMap(rows, (r) => {
      const batch = batches.get(r.batch_id);
      if (!batch) return [];
      const point = {
        observation_id: r.id,
        batch_id: r.batch_id,
        observed_at: iso(r.observed_at),
        probe_set_version: batch.probe_set_version,
        probe_set_hash: Hex.encode(batch.probe_set_hash),
        provider: r.provider,
        model: r.model,
        locale: r.locale,
        probe_key: r.probe_key,
        prompt_sha256: Hex.encode(r.prompt_sha256),
        status: r.status,
        position: r.position,
        citation_url: r.citation_url,
      };
      points.push(point);
      const { observation_id: id, ...fields } = point;
      return [
        {
          id,
          ...fields,
          answer_summary: r.answer_summary,
          evidence_source: r.evidence_source,
          evidence: r.evidence,
          provenance: r.provenance,
          experimental: true,
          included_in_score: false,
          causal_claim: false,
          label: "observation",
        } as const,
      ];
    });
    return {
      observations,
      points,
      meta: {
        limit: 100,
        returned: observations.length,
        truncated: newest.length > 100,
        order: "chronological",
      } as const,
    };
  });
export const timelineProbes = (
  siteId: string,
  from: number,
  until: number,
): ReturnType<typeof probeData> => probeData(siteId, from, until);

const associationMetric = (batch: OutcomeImportBatchRow, r: OutcomeDailyMetricRow): Metric => {
  const scope = object(batch.source_scope);
  return {
    date: r.date,
    key: r.metric_key,
    value: r.value_integer ?? r.value_decimal ?? 0,
    source: batch.source_type,
    source_timezone: batch.source_timezone,
    scope,
    version:
      batch.source_type === "crawler_log"
        ? {
            registry_version: stringField(scope, "registry_version"),
            classifier_version: r.classifier_version ?? stringField(scope, "classifier_version"),
          }
        : batch.schema_version,
    batch_id: batch.id,
  };
};

const metricData = (
  rows: ReadonlyArray<OutcomeDailyMetricRow>,
  batches: ReadonlyArray<OutcomeImportBatchRow>,
) =>
  Effect.gen(function* () {
    const byId = new Map(Arr.map(batches, (b) => [b.id, b] as const));
    const ids = new Set(
      Arr.flatMap(rows, (r) =>
        r.crawler_source_snapshot_id === null ? [] : [r.crawler_source_snapshot_id],
      ),
    );
    const snapshots = new Map(
      Arr.map(
        yield* (yield* Outcomes).snapshotsByIds([...ids]),
        (s) =>
          [
            s.id,
            {
              id: s.id,
              source_url: s.source_url,
              provider_creation_time: iso(s.provider_creation_time),
              fetched_at: iso(s.fetched_at),
              content_sha256: Hex.encode(s.content_sha256),
              verification_basis: "matched_provider_published_range_snapshot",
            },
          ] as const,
      ),
    );
    const groups = new Map<Metric["source"], Array<Metric>>();
    const daily = Arr.flatMap(rows, (r) => {
      const batch = byId.get(r.import_batch_id);
      if (!batch) return [];
      const group = groups.get(batch.source_type) ?? [];
      group.push(associationMetric(batch, r));
      groups.set(batch.source_type, group);
      return [
        {
          date: r.date,
          metric_key: r.metric_key,
          provider: r.provider,
          product: r.product,
          crawler_identity: r.crawler_identity,
          classifier_version: r.classifier_version,
          evidence_kind: r.evidence_kind,
          status_class: r.status_class,
          crawler_source_snapshot:
            r.crawler_source_snapshot_id === null
              ? null
              : (snapshots.get(r.crawler_source_snapshot_id) ?? null),
          value: r.value_integer ?? String(r.value_decimal),
        },
      ];
    });
    return { daily, groups };
  });
export const timelineMetrics = (
  rows: ReadonlyArray<OutcomeDailyMetricRow>,
  batches: ReadonlyArray<OutcomeImportBatchRow>,
): ReturnType<typeof metricData> => metricData(rows, batches);
