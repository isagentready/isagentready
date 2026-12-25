/**
 * The view model of the scan page: one value that holds every fact the page
 * renders. The API Worker builds it with `build.ts` from the stored scan and
 * the public report of `packages/report`. The web app decodes it on the
 * server and renders it, on the server and again in the browser after a
 * scan completes. The page derives no score, order or label of its own.
 *
 * Text from the scanned site (checkpoint details, titles, URLs, provider
 * names) is data. The model bounds its length; the page renders it as text.
 *
 * The browser imports the types of this module only (`import type`), so the
 * Effect schema stays out of the browser bundle.
 */
import { ScanReportView } from "./report-v4.ts";
import * as Schema from "effect/Schema";

const Int = Schema.Int;
const NullableString = Schema.NullOr(Schema.String);
const NullableInt = Schema.NullOr(Int);

/** The status of a scan row. */
export const ScanStatus = Schema.Literals([
  "pending",
  "running",
  "completed",
  "failed",
  "canceled",
]);
export type ScanStatus = typeof ScanStatus.Type;

/** The cause of a failed scan, from the stored failure text. It selects the suggestions. */
export const FailureKind = Schema.Literals(["blocked", "not_found", "generic"]);
export type FailureKind = typeof FailureKind.Type;

export const CheckpointStatus = Schema.Literals(["pass", "partial", "fail", "skip"]);
export type CheckpointStatus = typeof CheckpointStatus.Type;

export const ScoreRole = Schema.Literals(["core", "bonus", "informational"]);
export type ScoreRole = typeof ScoreRole.Type;

/** The scan row facts that every state of the page needs. */
export const ScanSummary = Schema.Struct({
  progress_steps: Schema.optionalKey(Schema.Literal("reported")),
  id: Schema.String,
  status: ScanStatus,
  /** The stored failure text of a failed scan, in English, as Phoenix shows it. */
  error_message: NullableString,
  failure_kind: Schema.NullOr(FailureKind),
  methodology_version: NullableString,
  /** ISO 8601 UTC, or `null`. */
  completed_at: NullableString,
});
export type ScanSummary = typeof ScanSummary.Type;

/** One completed scan of the history list. */
export const HistoryEntry = Schema.Struct({
  report_grade: Schema.optionalKey(NullableString),
  id: Schema.String,
  completed_at: NullableString,
  overall_score: NullableInt,
});
export type HistoryEntry = typeof HistoryEntry.Type;

export const Reference = Schema.Struct({ title: Schema.String, url: Schema.String });
export type Reference = typeof Reference.Type;

/** The spec data of a checkpoint for its chip row. `null` for a checkpoint that the catalog does not know. */
export const CheckpointChip = Schema.Struct({
  stable_id: Schema.String,
  stage: NullableString,
  strength: NullableString,
  strength_source: NullableString,
  evidence_type: NullableString,
  ar_practice_ids: Schema.Array(Schema.String),
  /** The benchmark fail rate from 0 to 1, or `null`. */
  fail_rate: Schema.NullOr(Schema.Finite),
});
export type CheckpointChip = typeof CheckpointChip.Type;

export const CheckpointView = Schema.Struct({
  /** The legacy id. The row id and the action anchors use it. */
  id: Schema.String,
  name: Schema.String,
  status: CheckpointStatus,
  score: Int,
  max_score: Int,
  score_role: ScoreRole,
  /** The profiles that the checkpoint counts for. A lens filters on it. */
  profiles: Schema.Array(Schema.String),
  details: NullableString,
  why: NullableString,
  recommendation: NullableString,
  code_example: NullableString,
  references: Schema.Array(Reference),
  reason_code: NullableString,
  chip: Schema.NullOr(CheckpointChip),
});
export type CheckpointView = typeof CheckpointView.Type;

/** The figures of a category under one lens (all checks, or one profile). */
export const CategoryFigures = Schema.Struct({
  /** The percentage, or `null` when no core checkpoint was assessed ("Not assessed"). */
  display_score: NullableInt,
  failed: Int,
  partial: Int,
  passed: Int,
  skipped: Int,
  bonus_opportunities: Int,
  has_failures: Schema.Boolean,
  /** The ids of the checkpoints that the lens shows, in order. */
  checkpoint_ids: Schema.Array(Schema.String),
});
export type CategoryFigures = typeof CategoryFigures.Type;

export const CategoryView = Schema.Struct({
  /** The id of the report category. A contract 4.0 report brings its own ids. */
  id: Schema.String,
  /** The design key of the category: its colour and icon. */
  ui_key: Schema.String,
  label: Schema.String,
  weight: Int,
  checkpoints: Schema.Array(CheckpointView),
  /** `all` and each profile id. A missing lens hides the category under that lens. */
  lenses: Schema.Record(Schema.String, CategoryFigures),
});
export type CategoryView = typeof CategoryView.Type;

/** One row of the action plan, in the order of the report. */
export const ActionView = Schema.Struct({
  id: Schema.String,
  category: Schema.String,
  name: Schema.String,
  status: CheckpointStatus,
  /** The rounded gain of the overall stable-core score. */
  potential: Int,
  details: NullableString,
  why: NullableString,
  recommendation: NullableString,
  code_example: NullableString,
  references: Schema.Array(Reference),
});
export type ActionView = typeof ActionView.Type;

export const ProfileView = Schema.Struct({
  id: Schema.String,
  /** A lens is available when the profile has an applicable core checkpoint. */
  available: Schema.Boolean,
  /** The stored profile result: `null` when the scan has none ("Historical result"). */
  stored: Schema.NullOr(
    Schema.Struct({
      score: NullableInt,
      applicable: Schema.NullOr(Schema.Boolean),
      earned: NullableInt,
      maximum: NullableInt,
    }),
  ),
});
export type ProfileView = typeof ProfileView.Type;

export const RadarPoint = Schema.Struct({
  axis: Schema.String,
  value: Int,
  weight: Schema.optionalKey(Int),
  color: Schema.String,
  target: Schema.String,
});
export type RadarPoint = typeof RadarPoint.Type;

export const StageRow = Schema.Struct({ stage: Schema.String, status: Schema.String });

export const TrainingCheck = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: Schema.Literals(["found", "not_found", "partial", "unknown", "error"]),
  details: Schema.String,
});
export type TrainingCheck = typeof TrainingCheck.Type;

export const TrainingExposure = Schema.Struct({
  checks: Schema.Array(TrainingCheck),
  /** The protections (te.2 to te.4) that are active, and their total. */
  active: Int,
  total: Int,
  common_crawl_found: Schema.Boolean,
});
export type TrainingExposure = typeof TrainingExposure.Type;

export const WafInfo = Schema.Struct({ detected: Schema.Boolean, provider: NullableString });
export type WafInfo = typeof WafInfo.Type;

/** The completed result. A failed or running scan has none. */
export const ResultView = Schema.Struct({
  overall_score: NullableInt,
  letter_grade: NullableString,
  methodology_label: Schema.String,
  /** The methodology label equals the current version, or the categories carry score roles. */
  core_scoring: Schema.Boolean,
  audit_mode: Schema.Boolean,
  stats: Schema.Struct({ passed: Int, partial: Int, failed: Int, skipped: Int }),
  stages: Schema.Array(StageRow),
  /** Empty when a category has no percentage, as `radar_data/1`. */
  radar: Schema.Array(RadarPoint),
  categories: Schema.Array(CategoryView),
  actions: Schema.Array(ActionView),
  quick_win_count: Int,
  profiles: Schema.Array(ProfileView),
  failing_categories: Schema.Array(Schema.String),
  training_exposure: Schema.NullOr(TrainingExposure),
  waf: Schema.NullOr(WafInfo),
  /** The overall score and grade of the canonical projection, for the head and the share text. */
  headline: Schema.Struct({ score: NullableInt, grade: NullableString }),
});
export type ResultView = typeof ResultView.Type;

export const ComparisonView = Schema.Union([
  Schema.Struct({
    comparable: Schema.Literal(false),
    reason: Schema.Literals([
      "score_unavailable",
      "evidence_unavailable",
      "methodology_unavailable",
      "methodology_changed",
    ]),
  }),
  Schema.Struct({
    comparable: Schema.Literal(true),
    overall_score_delta: Int,
    resolved: Schema.Array(Schema.Struct({ id: Schema.String, name: NullableString })),
    new_issues: Schema.Array(Schema.Struct({ id: Schema.String, name: NullableString })),
    /**
     * The checks that are no new or resolved issue, because their rule changed between the scans.
     * The key is optional: during a rollback, the web Worker can read an API without it.
     */
    corrected: Schema.optionalKey(
      Schema.Array(Schema.Struct({ id: Schema.String, name: NullableString })),
    ),
    category_deltas: Schema.Array(
      Schema.Struct({ id: Schema.String, label: Schema.String, delta: Int }),
    ),
  }),
]);
export type ComparisonView = typeof ComparisonView.Type;

/** The page of a domain or of one stored scan. */
export const ScanPageModel = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("missing"),
    /** The canonical domain, or `null` when the path has no valid domain. */
    domain: NullableString,
  }),
  Schema.Struct({
    kind: Schema.Literal("scan"),
    domain: Schema.String,
    snapshot: Schema.Boolean,
    scan: ScanSummary,
    /** The place of a pending scan in the queue. 0 when the scan is not pending. */
    queue_position: Int,
    history: Schema.Array(HistoryEntry),
    compare_to: NullableString,
    comparison: Schema.NullOr(ComparisonView),
    result: Schema.NullOr(Schema.Union([ScanReportView, ResultView])),
    /** The website has a ranked headline, so the badge shows a grade. */
    badge_available: Schema.Boolean,
    /**
     * The place of the scan in the rankings. Absent for a scan that is not the ranked one. The key
     * is optional, so a web Worker of this version also reads a page of an older API Worker.
     */
    position: Schema.optionalKey(Schema.Struct({ rank: Int, total: Int, median: Int })),
  }),
]);
export type ScanPageModel = typeof ScanPageModel.Type;
export type ScanPage = Extract<ScanPageModel, { readonly kind: "scan" }>;

/** The state of one scan for the polling fallback of the progress. */
export const ScanState = Schema.Struct({
  id: Schema.String,
  status: ScanStatus,
  queue_position: Int,
  error_message: NullableString,
});
export type ScanState = typeof ScanState.Type;

export const decodeScanPageModel = Schema.decodeUnknownResult(ScanPageModel);
export const decodeScanState = Schema.decodeUnknownResult(ScanState);

/** The page of an entered URL that has a path. */
export const EnteredPage = Schema.Struct({
  /** The exact URL, without its query and fragment. A form posts it to scan the page. */
  url: Schema.String,
  /** The path as text: bounded, on one line. */
  path_text: Schema.String,
});
export type EnteredPage = typeof EnteredPage.Type;

/** The answer of the URL check: `Scanning.validate_scan_url_format/1`. */
export const ScanTargetCheck = Schema.Union([
  Schema.Struct({
    ok: Schema.Literal(true),
    url: Schema.String,
    domain: Schema.String,
    /** The page of the URL. Absent for a URL without a path, and while page scans are off. */
    page: Schema.optionalKey(EnteredPage),
  }),
  Schema.Struct({ ok: Schema.Literal(false), message: Schema.String }),
]);
export type ScanTargetCheck = typeof ScanTargetCheck.Type;

/** One error of a field of the report form. */
export const LeadFieldError = Schema.Struct({
  field: Schema.Literals(["email", "company_name"]),
  code: Schema.Literals(["blank", "format", "too_long"]),
  count: Schema.optionalKey(Int),
});
export type LeadFieldError = typeof LeadFieldError.Type;

/** The answer of a report request. */
export const ReportRequestOutcome = Schema.Union([
  Schema.Struct({ status: Schema.Literal("verification_sent") }),
  Schema.Struct({ status: Schema.Literal("rate_limited"), retryAfterSeconds: Int }),
  Schema.Struct({ status: Schema.Literal("invalid"), errors: Schema.Array(LeadFieldError) }),
  Schema.Struct({ status: Schema.Literal("not_found") }),
  Schema.Struct({ status: Schema.Literal("delivery_failed") }),
]);
export type ReportRequestOutcome = typeof ReportRequestOutcome.Type;

/** An export of a completed report and the canonical path of the report. */
export const ScanExport = Schema.Struct({ text: Schema.String, path: Schema.String });
export type ScanExport = typeof ScanExport.Type;

/** One scanned domain entry for the XML sitemap. */
export const ScannedDomain = Schema.Struct({
  domain: Schema.String,
  /** The ISO date and time of the completed scan, or null. */
  completedAt: NullableString,
});
export type ScannedDomain = typeof ScannedDomain.Type;

/** The domains with a completed public scan, for the XML sitemap. */
export const ScannedDomains = Schema.Array(ScannedDomain);
