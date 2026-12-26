/**
 * Port of `Isagentready.Benchmarks`: fixed-cohort selection, benchmark
 * waves and immutable published research snapshots.
 *
 * Trigger and retry contract:
 * - `createCohort`, `createWave` and `publishWave` run from the command line
 *   tool.
 * - A Cron Trigger calls `dueWaveWork`. It sends one Queue message per due
 *   observation and calls `finalizeWave` for each due wave. A wave is due for
 *   rescans at its rescan time, and for its finalize 2 hours later.
 * - `rescanObservation` handles one Queue message. A retry is safe: it does
 *   nothing for an observation that has a scan or is terminal.
 * - `finalizeWave` fails with `observations_incomplete` until the evidence
 *   is there; the next trigger tries again (Elixir snoozed 60 s). The data layer writes the
 *   snapshot only for a collecting report, so a repeated finalize changes
 *   nothing.
 */
import {
  Benchmarks,
  documentMissingGraceMillis,
  type ObservationDetail,
  type ObservationUpdate,
} from "@isagentready/db/Benchmarks";
import { type BatchError, type QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type {
  BenchmarkCohortRow,
  BenchmarkObservationRow,
  BenchmarkReportRow,
  WebsiteRow,
} from "@isagentready/db/Rows";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { compareCodePoints, downcase, trim, trimString } from "@isagentready/scanner/elixir";
import { hasScanOutcome } from "@isagentready/scanner/current-version";
import { methodologyRegistry } from "@isagentready/scanner/methodology-registry";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { type AnalysisCheckpoint, type AnalysisObservation, analyze } from "./Analyzer.ts";
import { FinalizeRefused, InvalidExclusion, PublishRefused, WaveRefused } from "./Errors.ts";

export const selectionAlgorithm = "sha256-domain-seed-v1";
export const samplingFrame = "eligible_previously_submitted_public_sites";
export const supportedProfile = "ai_search_visibility";
export const supportedAnalysisVersion = "1";

/** `Cohort.required_limitations/0`. */
export const requiredLimitations: ReadonlyArray<string> = [
  "self_selection",
  "public_submission_coverage",
  "industry_label_quality",
  "geographic_language_imbalance",
  "automation_blocking",
  "rescan_attrition",
  "fixed_sample_not_whole_web",
];

/** `normalize_industry/1`: lower case, runs of other characters become one hyphen. */
export const normalizeIndustry = (industry: string | null): string => {
  if (industry === null) {
    return "unknown";
  }
  const normalized = trimString(Str.replace(downcase(trim(industry)), /[^a-z0-9]+/gu, "-"), "-");
  return normalized === "" ? "unknown" : normalized;
};

const sha256 = (text: string): Effect.Effect<Uint8Array> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
    (digest) => new Uint8Array(digest),
  );

/** `Enum.sort/1` of binaries: UTF-8 byte order, which is code point order. */
const byteOrder = (left: string, right: string): -1 | 0 | 1 => {
  const result = compareCodePoints(left, right);
  return result < 0 ? -1 : result > 0 ? 1 : 0;
};

/** Byte order of two hashes, then code point order of two ids, as Elixir sorts `{binary, binary}`. */
const compareSelection = (
  left: { readonly raw: Uint8Array; readonly id: string },
  right: { readonly raw: Uint8Array; readonly id: string },
): number => {
  for (let index = 0; index < left.raw.length; index += 1) {
    const difference = (left.raw[index] ?? 0) - (right.raw[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return byteOrder(left.id, right.id);
};

export interface StratumCount {
  readonly requested: number;
  readonly actual: number;
  readonly eligible: number;
}

export interface Selection {
  readonly entries: ReadonlyArray<{
    readonly websiteId: string;
    readonly frozenDomain: string;
    readonly frozenIndustry: string;
    readonly selectionHash: string;
  }>;
  readonly frameCounts: Readonly<Record<string, StratumCount>>;
}

/**
 * `select_strata/3`: per stratum in name order, the websites with the lowest
 * SHA-256 of domain and seed. A score never takes part in the choice.
 */
export const selectStrata = (
  websites: ReadonlyArray<Pick<WebsiteRow, "id" | "domain" | "category">>,
  requested: Readonly<Record<string, number>>,
  seed: string,
): Effect.Effect<Selection> =>
  Effect.gen(function* () {
    const grouped = new Map<string, Array<Pick<WebsiteRow, "id" | "domain" | "category">>>();
    for (const website of websites) {
      const stratum = normalizeIndustry(website.category);
      const members = grouped.get(stratum);
      if (members === undefined) {
        grouped.set(stratum, [website]);
      } else {
        members.push(website);
      }
    }
    const strata = Arr.sort(Arr.dedupe([...grouped.keys(), ...Rec.keys(requested)]), byteOrder);
    const entries: Array<Selection["entries"][number]> = [];
    const frameCounts = new Map<string, StratumCount>();
    for (const stratum of strata) {
      const eligible = grouped.get(stratum) ?? [];
      const count = Math.max(Rec.has(requested, stratum) ? (requested[stratum] ?? 0) : 0, 0);
      const hashed = yield* Effect.forEach(eligible, (website) =>
        Effect.map(sha256(website.domain + seed), (raw) => ({ website, raw, id: website.id })),
      );
      const chosen = Arr.take([...hashed].sort(compareSelection), count);
      for (const { website, raw } of chosen) {
        entries.push({
          websiteId: website.id,
          frozenDomain: website.domain,
          frozenIndustry: stratum,
          selectionHash: Hex.encode(raw),
        });
      }
      frameCounts.set(stratum, {
        requested: count,
        actual: chosen.length,
        eligible: eligible.length,
      });
    }
    return { entries, frameCounts: Rec.fromEntries(frameCounts) };
  });

export interface Exclusion {
  readonly websiteId: string;
  readonly reasonCode: string;
}

/**
 * `create_cohort/1`: selects, inserts and locks a deterministic stratified
 * cohort of the websites with a completed scan at or before the cutoff.
 */
export const createCohort = (input: {
  readonly version: string;
  readonly selectionCutoff: number;
  readonly cohortSeed: string;
  readonly requestedPerStratum: Readonly<Record<string, number>>;
  readonly exclusions?: ReadonlyArray<Exclusion>;
}): Effect.Effect<BenchmarkCohortRow, InvalidExclusion | QueryError, Benchmarks> =>
  Effect.gen(function* () {
    const exclusions = input.exclusions ?? [];
    if (!Arr.every(exclusions, (exclusion) => exclusion.reasonCode === "legal_privacy_exclusion")) {
      return yield* new InvalidExclusion();
    }
    const benchmarks = yield* Benchmarks;
    const excluded = new Set(Arr.map(exclusions, (exclusion) => exclusion.websiteId));
    const eligible = Arr.filter(
      yield* benchmarks.eligibleWebsites(input.selectionCutoff),
      (website) => !excluded.has(website.id),
    );
    const selection = yield* selectStrata(eligible, input.requestedPerStratum, input.cohortSeed);
    return yield* benchmarks.createCohort({
      version: input.version,
      selectionCutoff: input.selectionCutoff,
      cohortSeed: input.cohortSeed,
      selectionAlgorithmVersion: selectionAlgorithm,
      definition: {
        frame: samplingFrame,
        exclusions: Arr.map(exclusions, (exclusion) => ({
          website_id: exclusion.websiteId,
          reason_code: exclusion.reasonCode,
        })),
      },
      frameCounts: selection.frameCounts,
      limitations: requiredLimitations,
      entries: selection.entries,
    });
  });

/** `create_report/1`: one collecting wave and one pending observation per cohort entry. */
export const createWave = (input: {
  readonly version: string;
  readonly cohortVersion: string;
  readonly methodologyVersion: string;
  readonly profile: string;
  readonly analysisVersion: string;
  readonly intendedRescanAt: number;
}): Effect.Effect<
  {
    readonly report: BenchmarkReportRow;
    readonly observations: ReadonlyArray<BenchmarkObservationRow>;
  },
  WaveRefused | QueryError,
  Benchmarks
> =>
  Effect.gen(function* () {
    if (input.profile !== supportedProfile) {
      return yield* new WaveRefused({ reason: "unsupported_profile" });
    }
    if (input.analysisVersion !== supportedAnalysisVersion) {
      return yield* new WaveRefused({ reason: "unsupported_analysis_version" });
    }
    if (Result.isFailure(methodologyRegistry.validate(input.methodologyVersion))) {
      return yield* new WaveRefused({ reason: "unsupported_methodology_version" });
    }
    const benchmarks = yield* Benchmarks;
    const cohort = yield* benchmarks.getCohortByVersion(input.cohortVersion);
    if (Option.isNone(cohort)) {
      return yield* new WaveRefused({ reason: "cohort_not_found" });
    }
    if (cohort.value.locked_at === null) {
      return yield* new WaveRefused({ reason: "cohort_not_locked" });
    }
    const created = yield* benchmarks.createReport({
      cohortId: cohort.value.id,
      version: input.version,
      methodologyVersion: input.methodologyVersion,
      profile: input.profile,
      analysisVersion: input.analysisVersion,
      intendedRescanAt: input.intendedRescanAt,
    });
    return Option.isSome(created)
      ? created.value
      : yield* new WaveRefused({ reason: "cohort_not_locked" });
  });

/** The start of a benchmark scan, as `Scanning.initiate_scan/2` with a benchmark actor answers it. */
export type ScanStart =
  | { readonly kind: "created"; readonly scanId: string; readonly websiteId: string }
  | { readonly kind: "busy" }
  | { readonly kind: "rate_limited"; readonly retryAfterSeconds: number }
  | { readonly kind: "failed" };

/** The scan pipeline of the Worker: it starts one scan for the benchmark quota of a wave. */
export interface ScanStarterShape {
  readonly start: (url: string, reportId: string) => Effect.Effect<ScanStart, QueryError>;
}

export class ScanStarter extends Context.Service<ScanStarter, ScanStarterShape>()(
  "@isagentready/benchmarks/ScanStarter",
) {}

/** The wave work that is due: one rescan message per observation, and the waves to finalize. */
export interface DueWaveWork {
  readonly rescans: ReadonlyArray<string>;
  readonly finalizations: ReadonlyArray<string>;
}

/**
 * The wave work that a Cron Trigger starts. A delayed message per wave is not
 * enough: the rescan time can be weeks ahead, and a lost message must not
 * stop a wave. Both functions that do the work are safe to run again, so a
 * second trigger before the work ends does no harm.
 */
export const dueWaveWork = (
  now: number,
  rescanLimit: number,
): Effect.Effect<DueWaveWork, QueryError, Benchmarks> =>
  Effect.gen(function* () {
    const benchmarks = yield* Benchmarks;
    const rescans = yield* benchmarks.dueRescans(now, rescanLimit);
    return {
      rescans: Arr.map(rescans, (row) => row.observation_id),
      finalizations: yield* benchmarks.dueFinalizations(now),
    };
  });

/** What a rescan message did: done, or try again after some seconds. */
export type RescanOutcome =
  | { readonly kind: "done" }
  | { readonly kind: "retry"; readonly afterSeconds: number };

/** `RescanJob.perform/1`: starts the exact scan of one frozen observation, read by id. */
export const rescanObservation = (
  observationId: string,
): Effect.Effect<RescanOutcome, QueryError, Benchmarks | ScanStarter> =>
  Effect.gen(function* () {
    const benchmarks = yield* Benchmarks;
    const observation = yield* benchmarks.getObservation(observationId);
    if (
      Option.isNone(observation) ||
      observation.value.status !== "pending" ||
      observation.value.scan_id !== null
    ) {
      return { kind: "done" };
    }
    const start = yield* (yield* ScanStarter).start(
      `https://${observation.value.frozen_domain}/`,
      observation.value.report_id,
    );
    switch (start.kind) {
      case "created": {
        const linked = yield* benchmarks.linkObservationScan(observationId, {
          id: start.scanId,
          websiteId: start.websiteId,
        });
        if (linked === "website_mismatch") {
          yield* benchmarks.failObservation(observationId, "unavailable", "frozen_target_mismatch");
        }
        return { kind: "done" };
      }
      case "busy":
        return { kind: "retry", afterSeconds: 60 };
      case "rate_limited":
        return { kind: "retry", afterSeconds: Math.max(start.retryAfterSeconds, 1) };
      case "failed":
        yield* benchmarks.failObservation(observationId, "failed", "scan_initiation_failed");
        return { kind: "done" };
    }
  });

type EvidenceReason =
  | "scan_website_mismatch"
  | "scan_status_mismatch"
  | "methodology_version_mismatch";

/** `validate_observation_evidence/2` for an observation with a scan, as an ordered rule table. */
const evidenceRules: ReadonlyArray<
  readonly [(row: ObservationDetail, sameMethodology: boolean) => boolean, EvidenceReason | null]
> = [
  [(row) => row.scan_website_id !== row.entry_website_id, "scan_website_mismatch"],
  [(row) => row.status === "completed" && row.scan_status !== "completed", "scan_status_mismatch"],
  [(row, same) => row.status === "completed" && !same, "methodology_version_mismatch"],
  [
    (row) => row.status === "methodology_mismatch" && row.scan_status !== "completed",
    "scan_status_mismatch",
  ],
  [(row, same) => row.status === "methodology_mismatch" && same, "methodology_version_mismatch"],
  [
    (row) =>
      row.status === "failed" && row.scan_status === "failed" && row.reason_code === "scan_failed",
    null,
  ],
  [
    (row) =>
      row.status === "failed" &&
      row.scan_status === "canceled" &&
      row.reason_code === "scan_canceled",
    null,
  ],
  [
    (row, same) =>
      row.status === "unavailable" &&
      row.reason_code === "scan_document_missing" &&
      row.scan_status === "completed" &&
      same,
    null,
  ],
  [(row) => row.status === "failed" || row.status === "unavailable", "scan_status_mismatch"],
];

const scanEvidenceRefusal = (
  report: BenchmarkReportRow,
  row: ObservationDetail,
): EvidenceReason | null => {
  const same = row.scan_methodology_version === report.methodology_version;
  return Option.getOrNull(
    Option.flatMap(
      Arr.findFirst(evidenceRules, ([applies]) => applies(row, same)),
      ([, reason]) => Option.fromNullishOr(reason),
    ),
  );
};

/** `validate_observation_evidence/2`. */
export const evidenceRefusal = (
  report: BenchmarkReportRow,
  row: ObservationDetail,
): EvidenceReason | null => {
  if (row.scan_id !== null) {
    return scanEvidenceRefusal(report, row);
  }
  const allowed =
    row.status === "pending" ||
    (row.status === "failed" && row.reason_code === "scan_initiation_failed") ||
    (row.status === "unavailable" && row.reason_code === "frozen_target_mismatch");
  return allowed ? null : "scan_status_mismatch";
};

/** `terminalize_observation/2`: the state that a pending observation takes from its scan. */
export const terminalState = (
  report: BenchmarkReportRow,
  row: ObservationDetail,
): ObservationUpdate | null => {
  if (row.status !== "pending" || row.scan_id === null) {
    return null;
  }
  if (row.scan_status === "completed") {
    return row.scan_methodology_version === report.methodology_version
      ? { id: row.id, scanId: row.scan_id, status: "completed", reasonCode: null }
      : {
          id: row.id,
          scanId: row.scan_id,
          status: "methodology_mismatch",
          reasonCode: "methodology_mismatch",
        };
  }
  if (row.scan_status === "failed" || row.scan_status === "canceled") {
    return {
      id: row.id,
      scanId: row.scan_id,
      status: "failed",
      reasonCode: row.scan_status === "canceled" ? "scan_canceled" : "scan_failed",
    };
  }
  return null;
};

const applyState = (row: ObservationDetail, update: ObservationUpdate | null): ObservationDetail =>
  update === null ? row : { ...row, status: update.status, reason_code: update.reasonCode };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

/** `profile_score/2`: the `score` of a profile in the scan document. */
export const profileScore = (document: unknown, profile: string): number | null => {
  const scan = isRecord(document) ? document["scan"] : undefined;
  const results = isRecord(scan) ? scan["profile_results"] : undefined;
  const entry = isRecord(results) ? results[profile] : undefined;
  const score = isRecord(entry) ? entry["score"] : undefined;
  return typeof score === "number" && Number.isFinite(score) ? score : null;
};

/**
 * `analysis_observation/2`: the analyzer input of one observation. Only a
 * completed observation reads its scan. A scan document that is missing
 * gives `missing`: the finalize waits for it, and leaves the observation out
 * after `documentMissingGraceMillis`. Another document error fails the step,
 * because a `null` score would change the published numbers without a sign.
 */
const readObservation = (
  row: ObservationDetail,
  profile: string,
): Effect.Effect<ObservationRead, QueryError | ScanDocumentError, Scanning | ScanDocumentStore> =>
  Effect.catchTag(
    Effect.map(analysisObservation(row, profile), (observation): ObservationRead => ({
      kind: "read",
      observation,
    })),
    "@isagentready/db/ScanDocumentError",
    (error) =>
      error.reason === "missing"
        ? Effect.succeed<ObservationRead>({ kind: "missing" })
        : Effect.fail(error),
  );

/** The analyzer input of one observation, or a scan document that is missing. */
type ObservationRead =
  | { readonly kind: "read"; readonly observation: AnalysisObservation }
  | { readonly kind: "missing" };

const analysisObservation = (
  row: ObservationDetail,
  profile: string,
): Effect.Effect<
  AnalysisObservation,
  QueryError | ScanDocumentError,
  Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    const empty = {
      status: row.status,
      reason_code: row.reason_code,
      industry: row.frozen_industry,
    };
    // The analyzer reads scores and checkpoints of completed observations only.
    if (row.scan_id === null || row.status !== "completed") {
      return { ...empty, profile_score: null, overall_score: null, grade: null, checkpoints: [] };
    }
    const detail = yield* (yield* Scanning).getScanDetail(row.scan_id);
    if (Option.isNone(detail)) {
      return { ...empty, profile_score: null, overall_score: null, grade: null, checkpoints: [] };
    }
    const { scan, checkpoints } = detail.value;
    const document =
      scan.document_sha256 === null
        ? null
        : yield* (yield* ScanDocumentStore).get(scan.id, scan.document_sha256);
    // A scan without a headline under a version with an outcome (not
    // measurable or incomplete) measured no site evidence: its checkpoints
    // stay out of the rates.
    const measured = scan.overall_score !== null || !hasScanOutcome(scan.methodology_version);
    return {
      ...empty,
      profile_score: profileScore(document, profile),
      overall_score: scan.overall_score,
      grade: scan.letter_grade,
      checkpoints: Arr.flatMap(checkpoints, (checkpoint): ReadonlyArray<AnalysisCheckpoint> =>
        !measured || checkpoint.evidence_tier === "experimental"
          ? []
          : [
              {
                id: checkpoint.checkpoint_id,
                status: checkpoint.status,
                evidence_tier: checkpoint.evidence_tier,
              },
            ],
      ),
    };
  });

/**
 * ISO 8601 text with milliseconds. D1 keeps milliseconds, so the snapshot
 * times have 3 fraction digits; Elixir wrote 6 (`utc_datetime_usec`).
 */
export const isoMillis = (millis: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(millis));

const decodeLimitations = Schema.decodeUnknownOption(Schema.Array(Schema.String));

/** The rows of a wave, each in the state that its scan gives it. */
const terminalized = (
  report: BenchmarkReportRow,
  rows: ReadonlyArray<ObservationDetail>,
): {
  readonly rows: ReadonlyArray<ObservationDetail>;
  readonly updates: ReadonlyArray<ObservationUpdate>;
} => {
  const states = Arr.map(rows, (row) => terminalState(report, row));
  return {
    rows: Arr.map(rows, (row, index) => applyState(row, states[index] ?? null)),
    updates: Arr.flatMap(states, (state) => (state === null ? [] : [state])),
  };
};

/** The first membership or evidence problem of the rows, or `null`. */
const waveRefusal = (
  report: BenchmarkReportRow,
  rows: ReadonlyArray<ObservationDetail>,
): "observation_cohort_mismatch" | EvidenceReason | null => {
  if (!Arr.every(rows, (row) => row.entry_cohort_id === report.cohort_id)) {
    return "observation_cohort_mismatch";
  }
  return (
    Option.getOrNull(
      Arr.findFirst(
        Arr.map(rows, (row) => evidenceRefusal(report, row)),
        (reason) => reason !== null,
      ),
    ) ?? null
  );
};

/** The snapshot of a wave: the analysis and the pins that publication checks. */
const snapshotOf = (
  cohort: BenchmarkCohortRow,
  report: BenchmarkReportRow,
  rows: ReadonlyArray<ObservationDetail>,
  observations: ReadonlyArray<AnalysisObservation>,
): {
  readonly snapshot: Record<string, unknown>;
  readonly start: number | null;
  readonly end: number | null;
} => {
  const analysis = analyze({
    cohort: {
      version: cohort.version,
      total: cohort.total_entries,
      definition: cohort.definition,
      selection_algorithm_version: cohort.selection_algorithm_version,
      cohort_seed: cohort.cohort_seed,
      frame_counts: cohort.frame_counts,
    },
    report: {
      version: report.version,
      methodology_version: report.methodology_version,
      profile: report.profile,
      analysis_version: report.analysis_version,
    },
    observations,
  });
  const times = Arr.flatMap(rows, (row) =>
    row.scan_completed_at === null ? [] : [row.scan_completed_at],
  );
  const start = times.length === 0 ? null : Math.min(...times);
  const end = times.length === 0 ? null : Math.max(...times);
  return {
    snapshot: {
      ...analysis,
      selection_cutoff: isoMillis(cohort.selection_cutoff),
      intended_rescan_at: isoMillis(report.intended_rescan_at),
      limitations: Option.getOrElse(decodeLimitations(cohort.limitations), () => []),
      actual_window_start: start === null ? null : isoMillis(start),
      actual_window_end: end === null ? null : isoMillis(end),
    },
    start,
    end,
  };
};

/** The analyzer input of a row that is left out because its scan document is missing. */
const withoutDocument = (row: ObservationDetail): AnalysisObservation => ({
  status: "unavailable",
  reason_code: "scan_document_missing",
  industry: row.frozen_industry,
  profile_score: null,
  overall_score: null,
  grade: null,
  checkpoints: [],
});

/**
 * The step of one row: a readable document clears an old failed read; a
 * missing one waits until 24 hours after its first failed read, then leaves.
 */
const documentStep = (
  row: ObservationDetail,
  read: ObservationRead | undefined,
  now: number,
): Effect.Effect<
  { readonly kind: "none" | "leave" } | { readonly kind: "wait"; readonly since: number },
  QueryError,
  Benchmarks
> =>
  Effect.gen(function* () {
    if (read?.kind !== "missing") {
      if (row.document_missing_since !== null) {
        // The document is readable again: a later miss starts a new 24 hours.
        yield* (yield* Benchmarks).clearDocumentMissing(row.id);
      }
      return { kind: "none" };
    }
    const since = yield* firstFailedRead(row, now);
    return now < since + documentMissingGraceMillis ? { kind: "wait", since } : { kind: "leave" };
  });

/** The time of the first failed read of a row: the recorded time, or now after it records it. */
const firstFailedRead = (
  row: ObservationDetail,
  now: number,
): Effect.Effect<number, QueryError, Benchmarks> =>
  row.document_missing_since === null
    ? Effect.map(
        Effect.flatMap(Effect.service(Benchmarks), (benchmarks) =>
          benchmarks.markDocumentMissing(row.id),
        ),
        (marked) =>
          Option.getOrElse(
            Option.flatMap(marked, (detail) => Option.fromNullishOr(detail.document_missing_since)),
            () => now,
          ),
      )
    : Effect.succeed(row.document_missing_since);

/**
 * The rule for a scan document that is missing for good (a deliberate
 * difference from Elixir, which read the score from PostgreSQL):
 * - Each read that finds no document records the time of the first failed
 *   read on its row, for every row in the same run. A read that finds the
 *   document again clears that time.
 * - Until `documentMissingGraceMillis` after that time, the finalize fails
 *   with the `ScanDocumentError`, and the next trigger tries again.
 * - After it, the finalize leaves the row out: `unavailable` with the reason
 *   code `scan_document_missing`, and the wave finalizes.
 */
const resolveMissingDocuments = (
  wave: {
    readonly rows: ReadonlyArray<ObservationDetail>;
    readonly updates: ReadonlyArray<ObservationUpdate>;
  },
  reads: ReadonlyArray<ObservationRead>,
): Effect.Effect<
  {
    readonly rows: ReadonlyArray<ObservationDetail>;
    readonly updates: ReadonlyArray<ObservationUpdate>;
    readonly observations: ReadonlyArray<AnalysisObservation>;
  },
  QueryError | ScanDocumentError,
  Benchmarks
> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const left = new Set<string>();
    let waiting: { readonly row: ObservationDetail; readonly since: number } | null = null;
    for (const [index, row] of wave.rows.entries()) {
      const step = yield* documentStep(row, reads[index], now);
      if (step.kind === "leave") {
        left.add(row.id);
      } else if (step.kind === "wait" && (waiting === null || step.since > waiting.since)) {
        waiting = { row, since: step.since };
      }
    }
    if (waiting !== null) {
      return yield* new ScanDocumentError({
        scanId: waiting.row.scan_id ?? waiting.row.id,
        reason: "missing",
        message: `the scan document is missing since ${isoMillis(waiting.since)}; the wave leaves the observation out at ${isoMillis(waiting.since + documentMissingGraceMillis)}`,
      });
    }
    const rows = Arr.map(wave.rows, (row) =>
      left.has(row.id)
        ? { ...row, status: "unavailable" as const, reason_code: "scan_document_missing" as const }
        : row,
    );
    const updates = Arr.map(wave.updates, (update): ObservationUpdate =>
      left.has(update.id)
        ? {
            id: update.id,
            scanId: update.scanId,
            status: "unavailable",
            reasonCode: "scan_document_missing",
          }
        : update,
    );
    const observations = Arr.map(wave.rows, (row, index) => {
      const read = reads[index];
      return read?.kind === "read" ? read.observation : withoutDocument(row);
    });
    return { rows, updates, observations };
  });

type MissingWait = { readonly row: ObservationDetail; readonly since: number };

const waitingObservation = (
  row: ObservationDetail,
  read: ObservationRead,
  now: number,
): MissingWait | null => {
  const since = row.document_missing_since;
  return read.kind === "missing" && since !== null && now < since + documentMissingGraceMillis
    ? { row, since }
    : null;
};

const latestWaiting = (
  current: MissingWait | null,
  candidate: MissingWait | null,
): MissingWait | null =>
  candidate === null
    ? current
    : current === null || candidate.since > current.since
      ? candidate
      : current;

/**
 * Re-checks observations that already recorded a missing document before reading the full wave.
 * If any already-missing observation is still within its 24-hour grace window, fails immediately
 * without reading healthy observations from D1 and R2.
 */
const precheckMissingObservations = (
  rows: ReadonlyArray<ObservationDetail>,
  profile: string,
): Effect.Effect<
  ReadonlyMap<string, ObservationRead>,
  QueryError | ScanDocumentError,
  Benchmarks | Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    const prechecked = new Map<string, ObservationRead>();
    const marked = Arr.filter(rows, (row) => row.document_missing_since !== null);
    if (marked.length === 0) {
      return prechecked;
    }
    const now = yield* Clock.currentTimeMillis;
    const benchmarks = yield* Benchmarks;
    const recoveredIds: Array<string> = [];
    let waiting: MissingWait | null = null;
    for (const row of marked) {
      const read = yield* readObservation(row, profile);
      prechecked.set(row.id, read);
      if (read.kind !== "missing") {
        recoveredIds.push(row.id);
      }
      waiting = latestWaiting(waiting, waitingObservation(row, read, now));
    }
    if (waiting !== null) {
      for (const id of recoveredIds) {
        yield* benchmarks.clearDocumentMissing(id);
      }
      return yield* new ScanDocumentError({
        scanId: waiting.row.scan_id ?? waiting.row.id,
        reason: "missing",
        message: `the scan document is missing since ${isoMillis(waiting.since)}; the wave leaves the observation out at ${isoMillis(waiting.since + documentMissingGraceMillis)}`,
      });
    }
    return prechecked;
  });

/** `finalize_report/1`: turns the exact terminal scan evidence of a wave into one draft snapshot. */
export const finalizeWave = (
  version: string,
): Effect.Effect<
  BenchmarkReportRow,
  FinalizeRefused | QueryError | BatchError | ScanDocumentError,
  Benchmarks | Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    const benchmarks = yield* Benchmarks;
    const report = yield* benchmarks.getReportByVersion(version);
    if (Option.isNone(report)) {
      return yield* new FinalizeRefused({ reason: "report_not_found" });
    }
    if (report.value.status !== "collecting") {
      return yield* new FinalizeRefused({ reason: "report_not_collecting" });
    }
    const wave = terminalized(report.value, yield* benchmarks.observations(report.value.id));
    const refusal = waveRefusal(report.value, wave.rows);
    if (refusal !== null) {
      return yield* new FinalizeRefused({ reason: refusal });
    }
    if (Arr.some(wave.rows, (row) => row.status === "pending")) {
      return yield* new FinalizeRefused({ reason: "observations_incomplete" });
    }
    const cohort = yield* benchmarks.getCohort(report.value.cohort_id);
    if (Option.isNone(cohort)) {
      return yield* new FinalizeRefused({ reason: "observation_cohort_mismatch" });
    }
    const prechecked = yield* precheckMissingObservations(wave.rows, report.value.profile);
    const reads = yield* Effect.forEach(wave.rows, (row) => {
      const cached = prechecked.get(row.id);
      return cached !== undefined
        ? Effect.succeed(cached)
        : readObservation(row, report.value.profile);
    });
    const resolved = yield* resolveMissingDocuments(wave, reads);
    const { snapshot, start, end } = snapshotOf(
      cohort.value,
      report.value,
      resolved.rows,
      resolved.observations,
    );
    return yield* benchmarks.finalizeReport(report.value.id, {
      updates: resolved.updates,
      snapshot,
      actualWindowStart: start,
      actualWindowEnd: end,
    });
  });

const pinFields = [
  "cohort_version",
  "report_version",
  "methodology_version",
  "profile",
  "analysis_version",
] as const;

/** `snapshot_pins_match?/2`. */
const pinsMatch = (report: BenchmarkReportRow, cohort: BenchmarkCohortRow): boolean => {
  const snapshot = isRecord(report.aggregate_snapshot) ? report.aggregate_snapshot : {};
  const expected: Readonly<Record<(typeof pinFields)[number], string>> = {
    cohort_version: cohort.version,
    report_version: report.version,
    methodology_version: report.methodology_version,
    profile: report.profile,
    analysis_version: report.analysis_version,
  };
  return Arr.every(pinFields, (field) => snapshot[field] === expected[field]);
};

/** `validate_snapshot_publication/3`. */
const snapshotRefusal = (
  report: BenchmarkReportRow,
  cohort: BenchmarkCohortRow,
  rows: ReadonlyArray<ObservationDetail>,
): PublishRefused["reason"] | null => {
  const limitations = Option.getOrElse(decodeLimitations(cohort.limitations), () => []);
  if (!pinsMatch(report, cohort)) {
    return "analysis_version_mismatch";
  }
  if (!Arr.every(requiredLimitations, (limitation) => Arr.contains(limitations, limitation))) {
    return "missing_required_limitation";
  }
  return rows.length !== cohort.total_entries ||
    Arr.some(rows, (row) => row.status === "pending" || row.status === "methodology_mismatch")
    ? "incomplete_observations"
    : null;
};

/** `publish_report/2`: publishes one ready immutable snapshot, only with an explicit confirmation. */
export const publishWave = (
  version: string,
  confirmed: boolean,
): Effect.Effect<BenchmarkReportRow, PublishRefused | QueryError | BatchError, Benchmarks> =>
  Effect.gen(function* () {
    if (!confirmed) {
      return yield* new PublishRefused({ reason: "confirmation_required" });
    }
    const benchmarks = yield* Benchmarks;
    const report = yield* benchmarks.getReportByVersion(version, "ready");
    const cohort = Option.isSome(report)
      ? yield* benchmarks.getCohort(report.value.cohort_id)
      : Option.none();
    if (Option.isNone(report) || Option.isNone(cohort)) {
      return yield* new PublishRefused({ reason: "report_not_ready" });
    }
    const rows = yield* benchmarks.observations(report.value.id);
    const refusal = waveRefusal(report.value, rows);
    if (refusal !== null) {
      return yield* new PublishRefused({ reason: refusal });
    }
    const snapshot = snapshotRefusal(report.value, cohort.value, rows);
    if (snapshot !== null) {
      return yield* new PublishRefused({ reason: snapshot });
    }
    return yield* Effect.catchTag(
      benchmarks.publishReport(report.value.id),
      "@isagentready/db/BatchConflict",
      () => Effect.fail(new PublishRefused({ reason: "report_not_ready" })),
    );
  });
