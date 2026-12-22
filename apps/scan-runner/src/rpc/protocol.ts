/**
 * The typed messages between the scan runner container and the Durable
 * Object that hosts it. The container sends a stream of `RunnerEvent`
 * values for one `ScanRequest`: progress events, then one terminal event.
 */
import { CategoryResult, TrainingExposure, WafInfo } from "@isagentready/scanner/checkpoint";
import * as Schema from "effect/Schema";

export const ScanRequest = Schema.Struct({
  scanId: Schema.String,
  url: Schema.String,
  methodologyVersion: Schema.String,
  /**
   * The page of a page scan. `url` is then the root of its website: a container that does
   * not know this field scans that root. A request without the field scans the site at `url`.
   */
  pageUrl: Schema.optionalKey(Schema.String),
});
export type ScanRequest = typeof ScanRequest.Type;

export const LetterGrade = Schema.Literals(["F", "D", "C", "B", "A", "A+"]);
export type LetterGrade = typeof LetterGrade.Type;

export const EvidenceTier = Schema.Literals(["standard", "supported", "emerging", "experimental"]);
export const ScoreRole = Schema.Literals(["core", "bonus", "informational"]);

/** The methodology metadata of one checkpoint that D1 keeps. */
export const CheckpointRole = Schema.Struct({
  evidence_tier: Schema.NullOr(EvidenceTier),
  score_role: Schema.NullOr(ScoreRole),
  profile_applicability: Schema.Array(Schema.String),
  surface_applicability: Schema.Array(Schema.String),
});
export type CheckpointRole = typeof CheckpointRole.Type;

/** The scores of a scan. `ScanScoring` computes them from the checker results. */
export const ScanScores = Schema.Struct({
  overall_score: Schema.NullOr(Schema.Int),
  letter_grade: Schema.NullOr(LetterGrade),
  stable_core_score: Schema.NullOr(Schema.Int),
  score_components: Schema.Json,
  profile_results: Schema.Json,
  industry: Schema.NullOr(Schema.String),
  /** The weight of each category as a fraction, from the methodology. */
  category_weights: Schema.Record(Schema.String, Schema.Finite),
  /** Keyed by checkpoint id: the methodology metadata of each checkpoint. */
  checkpoint_roles: Schema.Record(Schema.String, CheckpointRole),
});
export type ScanScores = typeof ScanScores.Type;

/**
 * The result of one completed scan. The page body stays in the container:
 * the scan document does not keep it, and it can be 2 MB.
 */
export const ScanResult = Schema.Struct({
  categories: Schema.Array(CategoryResult),
  surfaces: Schema.Json,
  training_exposure: Schema.NullOr(TrainingExposure),
  waf_info: WafInfo,
  methodology_version: Schema.String,
  /** The revision of the rules of the version. A runner of an older release does not send it. */
  rule_revision: Schema.optionalKey(Schema.Int),
  page_status: Schema.Int,
  final_url: Schema.String,
  scores: ScanScores,
});
export type ScanResult = typeof ScanResult.Type;

/** The scores of a page scan. The report package owns the words of the categories and the reasons. */
export const PageScores = Schema.Struct({
  outcome: Schema.Struct({
    status: Schema.Literals(["scored", "not_measurable", "incomplete"]),
    reason: Schema.NullOr(Schema.String),
  }),
  page_score: Schema.NullOr(Schema.Int),
  /** The headline categories of the page score. */
  categories: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      state: Schema.String,
      percentage: Schema.NullOr(Schema.Int),
      unavailable_reason: Schema.NullOr(Schema.String),
    }),
  ),
  surfaces: Schema.Array(Schema.String),
  /** Keyed by checkpoint id: the methodology metadata of each checkpoint. */
  checkpoint_roles: Schema.Record(Schema.String, CheckpointRole),
});
export type PageScores = typeof PageScores.Type;

/** The result of one completed page scan: the page checkpoints and the page score. */
export const PageScanResult = Schema.Struct({
  categories: Schema.Array(CategoryResult),
  training_exposure: Schema.NullOr(TrainingExposure),
  waf_info: WafInfo,
  methodology_version: Schema.String,
  final_url: Schema.String,
  scores: PageScores,
});
export type PageScanResult = typeof PageScanResult.Type;

/**
 * Why a scan stopped before the checkers ran. The first five are the fatal
 * reasons of `Scanner.scan/2`. `private_ip` is a URL that resolves to an
 * address that the outbound policy refuses.
 */
export const FailureReason = Schema.Literals([
  "timeout",
  "nxdomain",
  "econnrefused",
  "invalid_url",
  "blocked_access",
  "private_ip",
]);
export type FailureReason = typeof FailureReason.Type;

/** The resource use of the runner process at the end of a scan, for the logs. */
export const RunnerStats = Schema.Struct({
  rss_bytes: Schema.Int,
  heap_used_bytes: Schema.Int,
  scan_ms: Schema.Int,
});
export type RunnerStats = typeof RunnerStats.Type;

export const RunnerEvent = Schema.Union([
  Schema.TaggedStruct("Progress", {
    checker: Schema.NullOr(Schema.String),
    message: Schema.String,
    percent: Schema.NullOr(Schema.Finite),
  }),
  Schema.TaggedStruct("Completed", { result: ScanResult, stats: RunnerStats }),
  /** The answer to a request with a `pageUrl`. */
  Schema.TaggedStruct("PageCompleted", { result: PageScanResult, stats: RunnerStats }),
  /** `target` marks the failure of a page scan. A container before page scans scans the site. */
  Schema.TaggedStruct("Failed", {
    reason: FailureReason,
    target: Schema.optionalKey(Schema.Literal("page")),
  }),
  /** The runner already runs a scan. The host must not send a second one. */
  Schema.TaggedStruct("Busy", {}),
]);
export type RunnerEvent = typeof RunnerEvent.Type;
