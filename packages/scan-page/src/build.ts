/**
 * Builds the view model of the scan page (`model.ts`) from the stored scan.
 * Port of the derivations of `IsagentreadyWeb.ScanLive` and
 * `IsagentreadyWeb.ScanHelpers`: the report and the presenter of
 * `packages/report` give every score, order and label, and this module only
 * selects and bounds what the page shows.
 *
 * The module does no I/O. The API Worker reads the scan, the document, the
 * history and the website, and calls `buildScanPage`.
 */
import type { ReportBuilder, ReportTexts } from "@isagentready/report/build";
import { isContractV4Scan } from "@isagentready/report/generation";
import { buildV4 } from "@isagentready/report/v4";
import type { ReportV4 } from "@isagentready/report/next/report-v4";
import { compareScans } from "@isagentready/report/diff";
import { jsonText } from "@isagentready/report/text";
import {
  present,
  type ActionRow,
  type Presentation,
  type PresentOptions,
  type RenderCategory,
  type RenderCheckpoint,
} from "@isagentready/report/presenter";
import type { Locale } from "@isagentready/report/routes";
import type { ReportV3 } from "@isagentready/report/schema";
import type { StoredScan } from "@isagentready/report/stored-scan";
import type { CheckpointCatalog } from "@isagentready/scanner/checkpoint-catalog";
import { interpolate } from "@isagentready/scanner/messages";
import {
  checkpointMetadata,
  isStableEvidenceTier,
  methodologyVersion,
  profiles as methodologyProfiles,
  storedProfile,
} from "@isagentready/scanner/methodology";
import { checkpointJourneyStep } from "@isagentready/scanner/methodology-2027-01";
import { checkpointsCorrectedBetween } from "@isagentready/scanner/rule-revisions";
import { letterGrade } from "@isagentready/scanner/scoring";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type {
  ActionView,
  CategoryFigures,
  CategoryView,
  CheckpointChip,
  CheckpointView,
  ComparisonView,
  FailureKind,
  HistoryEntry,
  ProfileView,
  RadarPoint,
  Reference,
  ResultView,
  ScanPageModel,
  ScanStatus,
  ScoreRole,
  TrainingCheck,
  TrainingExposure,
  WafInfo,
} from "./model.ts";
import { protocolReport, scanReportView, type ScanReportView } from "./report-v4.ts";
import { boundedOptional, boundedText, limits } from "./text.ts";

/** The site of the request. The WebMCP audit site shows the protocol category only. */
export type SiteKey = "isagentready" | "webmcpaudit";

/** The services of the builder. */
export interface ScanPageDependencies {
  readonly builder: ReportBuilder;
  readonly catalog: CheckpointCatalog;
  readonly texts: ReportTexts;
}

/** The scan row facts. Times are milliseconds since 1970 UTC. */
export interface ScanRowInput {
  readonly id: string;
  readonly status: ScanStatus;
  readonly error_message: string | null;
  readonly methodology_version: string | null;
  readonly completed_at: number | null;
}

export interface HistoryRowInput {
  readonly methodology_version: string | null;
  readonly ranking_letter_grade: string | null;
  readonly id: string;
  readonly completed_at: number | null;
  readonly ranking_overall_score: number | null;
}

export interface ScanPageInput {
  readonly locale: Locale;
  readonly site: SiteKey;
  readonly domain: string;
  readonly snapshot: boolean;
  readonly scan: ScanRowInput;
  readonly queuePosition: number;
  readonly history: ReadonlyArray<HistoryRowInput>;
  /** The stored scan of a completed scan, else `null`. */
  readonly stored: StoredScan | null;
  readonly compareTo: string | null;
  /** The stored scan of `compare_to` when it is a completed scan of the domain. */
  readonly compared: StoredScan | null;
  readonly website: {
    readonly latest_ranked_scan_id: string | null;
    readonly latest_ranked_overall_score: number | null;
  } | null;
  /** The place of the scan in the rankings, or `null` for a scan that is not the ranked one. */
  readonly position?: {
    readonly rank: number;
    readonly total: number;
    readonly median: number;
  } | null;
}

/** A time of a database row as ISO 8601 UTC. */
export const iso = (millis: number | null): string | null =>
  millis === null ? null : DateTime.formatIso(DateTime.makeUnsafe(millis));

/** `failure_kind/1`: the stable English tokens of `ScanJob.format_error/1`. */
export const failureKind = (message: string | null): FailureKind | null => {
  if (message === null) {
    return null;
  }
  if (
    Str.includes("blocks automated")(message) ||
    Str.includes("blocking automated scanners")(message)
  ) {
    return "blocked";
  }
  return Str.includes("Domain not found")(message) ? "not_found" : "generic";
};

const uiKeys: Readonly<Record<string, string>> = {
  discovery: "discovery",
  structured_data: "search",
  semantics: "semantics",
  agent_protocols: "protocols",
  security: "security",
};

/** `category_ui_key/1`. A category that the design does not know keeps its id. */
const uiKeyOf = (id: string): string => uiKeys[id] ?? id;

/** `checkpoint_score_role/1`: a missing or unknown role counts as core. */
const roleOf = (checkpoint: { readonly score_role?: unknown }): ScoreRole =>
  checkpoint.score_role === "bonus" || checkpoint.score_role === "informational"
    ? checkpoint.score_role
    : "core";

const applicableOf = (checkpoint: { readonly applicable?: unknown }): boolean =>
  checkpoint.applicable !== false;

/** `score_checkpoint?/1`. */
const isScoreCheckpoint = (checkpoint: RenderCheckpoint): boolean =>
  roleOf(checkpoint) === "core" && applicableOf(checkpoint);

const isCheckerError = (checkpoint: RenderCheckpoint): boolean =>
  Str.endsWith(".error")(checkpoint.id);

const isFailing = (status: unknown): boolean => status === "fail" || status === "partial";

const numberOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const scoreOf = (checkpoint: RenderCheckpoint): number => numberOrNull(checkpoint["score"]) ?? 0;

const maxScoreOf = (checkpoint: RenderCheckpoint): number =>
  numberOrNull(checkpoint["max_score"]) ?? 0;

const textOf = (value: unknown, fallback: string): string =>
  typeof value === "string" ? value : fallback;

/** `round/1` of Elixir: half away from zero. */
const round = (value: number): number => Math.sign(value) * Math.round(Math.abs(value));

const total = (values: ReadonlyArray<number>): number =>
  Arr.reduce(values, 0, (sum, value) => sum + value);

interface ScoreFields {
  readonly applicable_score?: unknown;
  readonly applicable_max_score?: unknown;
  readonly score?: unknown;
  readonly max_score?: unknown;
}

/**
 * One clause of `category_percentage_from_score/1`: a percentage of a score and a maximum, 0 for
 * a maximum of 0, or `undefined` when the clause does not match.
 */
const percentageOf = (
  score: number | null,
  maxScore: number | null,
  zeroNeedsScore: boolean,
): number | null | undefined => {
  if (score !== null && maxScore !== null && maxScore > 0) {
    return round((score / maxScore) * 100);
  }
  return maxScore === 0 && (score !== null || !zeroNeedsScore) ? 0 : undefined;
};

/** `category_percentage_from_score/1`: the applicable sums first, then the raw sums. */
const percentageFromScore = (category: ScoreFields): number | null =>
  percentageOf(
    numberOrNull(category.applicable_score),
    numberOrNull(category.applicable_max_score),
    false,
  ) ??
  percentageOf(numberOrNull(category.score), numberOrNull(category.max_score), true) ??
  null;

/** `category_percentage/1`: a crashed checker gives no percentage. */
const categoryPercentage = (
  category: ScoreFields,
  checkpoints: ReadonlyArray<RenderCheckpoint>,
): number | null => (Arr.some(checkpoints, isCheckerError) ? null : percentageFromScore(category));

const countWhere = <A>(items: ReadonlyArray<A>, predicate: (item: A) => boolean): number =>
  Arr.filter(items, predicate).length;

/** The figures of one category for the checkpoints of one lens. */
const figuresOf = (
  category: ScoreFields,
  checkpoints: ReadonlyArray<RenderCheckpoint>,
): CategoryFigures => {
  const scoring = Arr.filter(checkpoints, isScoreCheckpoint);
  const assessed = Arr.some(
    scoring,
    (checkpoint) => checkpoint.status === "pass" || isFailing(checkpoint.status),
  );
  const count = (status: string): number =>
    countWhere(scoring, (checkpoint) => checkpoint.status === status);
  return {
    display_score: assessed ? categoryPercentage(category, checkpoints) : null,
    failed: count("fail"),
    partial: count("partial"),
    passed: count("pass"),
    skipped: countWhere(
      checkpoints,
      (checkpoint) =>
        roleOf(checkpoint) === "core" &&
        (checkpoint.status === "skip" || !applicableOf(checkpoint)),
    ),
    bonus_opportunities: countWhere(
      checkpoints,
      (checkpoint) => isFailing(checkpoint.status) && roleOf(checkpoint) === "bonus",
    ),
    has_failures: Arr.some(scoring, (checkpoint) => isFailing(checkpoint.status)),
    checkpoint_ids: Arr.map(checkpoints, (checkpoint) => checkpoint.id),
  };
};

/** `profile_category/2`: the checkpoints of one profile with their own applicable sums. */
const profileFigures = (
  checkpoints: ReadonlyArray<RenderCheckpoint>,
  profile: string,
): CategoryFigures | null => {
  const selected = Arr.filter(checkpoints, (checkpoint) =>
    Arr.contains(checkpoint.profile_applicability, profile),
  );
  if (selected.length === 0) {
    return null;
  }
  const scoring = Arr.filter(selected, isScoreCheckpoint);
  return figuresOf(
    {
      applicable_score: total(Arr.map(scoring, scoreOf)),
      applicable_max_score: total(Arr.map(scoring, maxScoreOf)),
    },
    selected,
  );
};

const fieldOf = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

/** The references of a report checkpoint. The report bounds them; the page keeps the bound. */
const referencesOf = (value: unknown): ReadonlyArray<Reference> =>
  Arr.isArray(value)
    ? Arr.flatMap(value, (reference: unknown) => {
        const title = fieldOf(reference, "title");
        const url = fieldOf(reference, "url");
        return typeof title === "string" && typeof url === "string"
          ? [
              {
                title: boundedText(title, limits.referenceTitle),
                url: boundedText(url, limits.referenceUrl),
              },
            ]
          : [];
      })
    : [];

/** `CheckpointStages.chip/3`. */
const chipOf = (catalog: CheckpointCatalog, id: string): CheckpointChip | null => {
  const definition = catalog.definition(id);
  if (definition === null) {
    return null;
  }
  return {
    stable_id: definition.id,
    stage: definition.stage,
    strength: definition.strength,
    strength_source: definition.strength_source,
    evidence_type: definition.evidence_type,
    ar_practice_ids: definition.ar_practice_ids,
    fail_rate: catalog.aggregate(definition.legacy_id)?.applicable_fail_rate ?? null,
  };
};

/** The reason codes of the stored checkpoints, by category and legacy id. The report has none. */
type ReasonCodes = ReadonlyMap<string, string | null | undefined>;

const reasonKey = (category: string, id: string): string => `${category}/${id}`;

const reasonCodesOf = (stored: StoredScan): ReasonCodes =>
  new Map(
    Arr.flatMap(stored.categories, (category) =>
      Arr.map(
        category.checkpoints,
        (checkpoint) =>
          [reasonKey(category.category, checkpoint.checkpoint_id), checkpoint.reason_code] as const,
      ),
    ),
  );

const checkpointView = (
  catalog: CheckpointCatalog,
  reasons: ReasonCodes,
  category: string,
  checkpoint: RenderCheckpoint,
): CheckpointView => ({
  id: checkpoint.id,
  name: boundedText(textOf(checkpoint["name"], checkpoint.id), limits.name),
  status: checkpoint.status,
  score: scoreOf(checkpoint),
  max_score: maxScoreOf(checkpoint),
  score_role: roleOf(checkpoint),
  profiles: checkpoint.profile_applicability,
  details: boundedOptional(checkpoint["details"], limits.details),
  why: boundedOptional(checkpoint["why"], limits.why),
  recommendation: boundedOptional(checkpoint["recommendation"], limits.recommendation),
  code_example: boundedOptional(checkpoint.code_example, limits.codeExample),
  references: referencesOf(checkpoint["references"]),
  reason_code: boundedOptional(reasons.get(reasonKey(category, checkpoint.id)), limits.name),
  chip: chipOf(catalog, checkpoint.id),
});

const categoryLabel = (category: RenderCategory): string =>
  boundedText(category.label ?? category.id, limits.name);

const categoryView = (
  catalog: CheckpointCatalog,
  reasons: ReasonCodes,
  category: RenderCategory,
  profileIds: ReadonlyArray<string>,
): CategoryView => {
  const profileLenses = Arr.flatMap(profileIds, (profile) => {
    const figures = profileFigures(category.checkpoints, profile);
    return figures === null ? [] : [[profile, figures] as const];
  });
  return {
    id: category.id,
    ui_key: uiKeyOf(category.id),
    label: categoryLabel(category),
    weight: numberOrNull(category["weight"]) ?? 0,
    checkpoints: Arr.map(category.checkpoints, (checkpoint) =>
      checkpointView(catalog, reasons, category.id, checkpoint),
    ),
    lenses: Rec.fromEntries([
      ["all", figuresOf(category, category.checkpoints)] as const,
      ...profileLenses,
    ]),
  };
};

/** `webmcp_category_score/1`: the applicable sums without skipped rows. */
const webmcpCategory = (category: RenderCategory): RenderCategory => {
  const counted = Arr.filter(
    category.checkpoints,
    (checkpoint) =>
      applicableOf(checkpoint) && checkpoint.status !== "skip" && maxScoreOf(checkpoint) > 0,
  );
  return {
    ...category,
    applicable: counted.length > 0,
    applicable_score: total(Arr.map(counted, scoreOf)),
    applicable_max_score: total(Arr.map(counted, maxScoreOf)),
  };
};

/** `webmcp_stable_core_score/2`. */
const webmcpScore = (
  categories: ReadonlyArray<RenderCategory>,
  version: string | null,
): number | null => {
  const protocols = Arr.findFirst(categories, (category) => category.id === "agent_protocols");
  const checkpoints = Arr.filter(
    protocols._tag === "Some" ? protocols.value.checkpoints : [],
    (checkpoint) => {
      const metadata = checkpointMetadata(checkpoint.id, version ?? methodologyVersion);
      return (
        applicableOf(checkpoint) &&
        maxScoreOf(checkpoint) > 0 &&
        metadata !== undefined &&
        metadata.score_role === "core" &&
        isStableEvidenceTier(metadata.evidence_tier)
      );
    },
  );
  const maximum = total(Arr.map(checkpoints, maxScoreOf));
  return maximum > 0 ? round((total(Arr.map(checkpoints, scoreOf)) / maximum) * 100) : null;
};

/** `protocol_execution_complete?/1`. */
const protocolExecutionComplete = (stored: StoredScan): boolean =>
  Arr.some(
    stored.categories,
    (category) =>
      category.category === "agent_protocols" &&
      !Arr.some(category.checkpoints, (checkpoint) =>
        Str.endsWith(".error")(checkpoint.checkpoint_id),
      ),
  );

/** `radar_data/1` and `checkpoint_radar_data/1`. */
const radarOf = (
  categories: ReadonlyArray<RenderCategory>,
  auditMode: boolean,
): ReadonlyArray<RadarPoint> => {
  if (
    Arr.some(categories, (category) => categoryPercentage(category, category.checkpoints) === null)
  ) {
    return [];
  }
  if (!auditMode) {
    return Arr.map(categories, (category) => ({
      axis: categoryLabel(category),
      value: categoryPercentage(category, category.checkpoints) ?? 0,
      weight: numberOrNull(category["weight"]) ?? 0,
      color: uiKeyOf(category.id),
      target: `cat-${category.id}`,
    }));
  }
  return Arr.flatMap(categories, (category) =>
    Arr.map(category.checkpoints, (checkpoint) => {
      const maxScore = maxScoreOf(checkpoint);
      return {
        axis: boundedText(textOf(checkpoint["name"], checkpoint.id), limits.name),
        value: maxScore > 0 ? round((scoreOf(checkpoint) / maxScore) * 100) : 0,
        color: uiKeyOf(category.id),
        target: `cp-${checkpoint.id}`,
      };
    }),
  );
};

/** The core checkpoints that apply, grouped by their 2027-01 journey step. */
const stageRows = (
  catalog: CheckpointCatalog,
  categories: ReadonlyArray<RenderCategory>,
): ReadonlyArray<{ readonly stage: string; readonly status: string }> => {
  const checkpoints: ReadonlyArray<RenderCheckpoint> = Arr.flatMap(
    categories,
    (category) => category.checkpoints,
  );
  return Arr.flatMap(checkpoints, (checkpoint) => {
    if (roleOf(checkpoint) !== "core" || !applicableOf(checkpoint)) {
      return [];
    }
    const id = textOf(checkpoint["checkpoint_id"], checkpoint.id);
    const step = checkpointJourneyStep(id, catalog.definition(id)?.stage ?? null);
    return step === null ? [] : [{ stage: step, status: checkpoint.status }];
  });
};

const integerField = (value: unknown, key: string): number | null => {
  const field = fieldOf(value, key);
  return typeof field === "number" && Number.isInteger(field) ? field : null;
};

/** The stored profile results of the report and of the scan row. */
const profileViews = (
  report: ReportV3,
  rawResults: unknown,
  categories: ReadonlyArray<RenderCategory>,
): ReadonlyArray<ProfileView> =>
  Arr.map(methodologyProfiles, (profile) => {
    const stored = report.profiles[profile];
    const raw = storedProfile(rawResults, profile);
    return {
      id: profile,
      available: Arr.some(categories, (category) =>
        Arr.some(
          category.checkpoints,
          (checkpoint) =>
            isScoreCheckpoint(checkpoint) &&
            Arr.contains(checkpoint.profile_applicability, profile),
        ),
      ),
      stored:
        stored === undefined
          ? null
          : {
              score: stored.score,
              applicable: stored.applicable,
              earned: integerField(raw, "applicable_score"),
              maximum: integerField(raw, "applicable_max_score"),
            },
    };
  });

const isBindings = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

/** The JSON values of a stored bindings map. Another value becomes its text. */
const bindingsOf = (
  value: Readonly<Record<string, unknown>>,
): Readonly<Record<string, string | number | boolean | null>> =>
  Rec.map(value, (binding) =>
    typeof binding === "string" ||
    typeof binding === "number" ||
    typeof binding === "boolean" ||
    binding === null
      ? binding
      : jsonText(binding),
  );

/** `ScanTranslations.translate_training_check/1` for one text. */
const translated = (
  texts: ReportTexts,
  locale: Locale,
  value: unknown,
  bindings: unknown,
): string => {
  if (typeof value !== "string" || value === "") {
    return "";
  }
  const text = texts.lookup("scanner", locale, value);
  const template = text === undefined || text === "" ? value : text;
  return isBindings(bindings) ? interpolate(template, bindingsOf(bindings)) : template;
};

const trainingStatuses: ReadonlyArray<TrainingCheck["status"]> = [
  "found",
  "not_found",
  "partial",
  "unknown",
];

const trainingStatusOf = (value: unknown): TrainingCheck["status"] => {
  const found = Arr.findFirst(trainingStatuses, (status) => status === value);
  return found._tag === "Some" ? found.value : "error";
};

const protectionIds: ReadonlyArray<string> = ["te.2", "te.3", "te.4"];

const trainingCheckOf =
  (texts: ReportTexts, locale: Locale) =>
  (check: unknown): TrainingCheck => {
    const id = fieldOf(check, "id");
    return {
      id: typeof id === "string" ? boundedText(id, limits.name) : "",
      name: boundedText(
        translated(texts, locale, fieldOf(check, "name"), fieldOf(check, "name_bindings")),
        limits.name,
      ),
      status: trainingStatusOf(fieldOf(check, "status")),
      details: boundedText(
        translated(texts, locale, fieldOf(check, "details"), fieldOf(check, "details_bindings")),
        limits.trainingDetails,
      ),
    };
  };

/** `parse_training_exposure/1` and the counts of `training_summary/1`. */
const trainingExposureOf = (
  texts: ReportTexts,
  locale: Locale,
  value: unknown,
): TrainingExposure | null => {
  if (!isBindings(value)) {
    return null;
  }
  const rawChecks = fieldOf(value, "checks");
  const checks = Arr.map(Arr.isArray(rawChecks) ? rawChecks : [], trainingCheckOf(texts, locale));
  const protections = Arr.filter(checks, (check) => Arr.contains(protectionIds, check.id));
  return {
    checks,
    active: countWhere(
      protections,
      (check) => check.status === "found" || check.status === "partial",
    ),
    total: protections.length,
    common_crawl_found: Arr.some(
      checks,
      (check) => check.id === "te.1" && check.status === "found",
    ),
  };
};

/** `parse_waf_info/1`. */
const wafOf = (value: unknown): WafInfo | null => {
  if (!isBindings(value)) {
    return null;
  }
  const provider = fieldOf(value, "provider");
  return {
    detected: fieldOf(value, "detected") === true,
    provider: typeof provider === "string" ? boundedText(provider, limits.provider) : null,
  };
};

const actionView = (row: ActionRow): ActionView => ({
  id: row.id,
  category: row.category,
  name: boundedText(textOf(row["name"], row.id), limits.name),
  status: row.status,
  potential: row.potential,
  details: boundedOptional(row["details"], limits.details),
  why: boundedOptional(row["why"], limits.why),
  recommendation: boundedOptional(row["recommendation"], limits.recommendation),
  code_example: boundedOptional(row.code_example, limits.codeExample),
  references: referencesOf(row["references"]),
});

/** What each site shows: the WebMCP audit site shows the protocol category only. */
interface SiteView {
  readonly presentOptions: PresentOptions;
  readonly categories: (categories: ReadonlyArray<RenderCategory>) => ReadonlyArray<RenderCategory>;
  readonly headline: (
    report: ReportV3,
    stored: StoredScan,
    categories: ReadonlyArray<RenderCategory>,
  ) => { readonly score: number | null; readonly grade: string | null };
  readonly actions: (presentation: Presentation<ReportV3>) => ReadonlyArray<ActionView>;
  readonly quickWins: (presentation: Presentation<ReportV3>) => number;
  readonly showsTraining: boolean;
}

/** `webmcp_stable_core_score/2` with its grade, when the protocol checker completed. */
const auditHeadline: SiteView["headline"] = (_report, stored, categories) => {
  const score = protocolExecutionComplete(stored)
    ? webmcpScore(categories, stored.methodology_version)
    : null;
  return { score, grade: score === null ? null : letterGrade(score) };
};

const siteViews: Readonly<Record<SiteKey, SiteView>> = {
  isagentready: {
    presentOptions: {},
    categories: (categories) => categories,
    headline: (report) => ({ score: report.overall_score, grade: report.letter_grade }),
    actions: (presentation) => Arr.map(presentation.action_rows, actionView),
    quickWins: (presentation) => presentation.quick_wins.length,
    showsTraining: true,
  },
  webmcpaudit: {
    presentOptions: { visibleCategoryIds: ["agent_protocols"], includeNonApplicable: true },
    categories: (categories) =>
      Arr.map(
        Arr.filter(categories, (category) => category.id === "agent_protocols"),
        webmcpCategory,
      ),
    headline: auditHeadline,
    actions: () => [],
    quickWins: () => 0,
    showsTraining: false,
  },
};

/**
 * The headline score and grade of a report older than contract 4.0 on a
 * site, as the scan page of that site shows them. The OG card uses it.
 */
export const siteHeadline = (
  site: SiteKey,
  stored: StoredScan,
  report: ReportV3,
): { readonly score: number | null; readonly grade: string | null } => {
  const view = siteViews[site];
  const presentation = present(report, {
    sourceCategories: stored.categories,
    ...view.presentOptions,
  });
  return view.headline(report, stored, view.categories(presentation.categories));
};

/** The version is current, or the categories carry score roles. */
const coreScoring = (
  auditMode: boolean,
  methodologyLabel: string,
  categories: ReadonlyArray<RenderCategory>,
): boolean =>
  auditMode ||
  methodologyLabel === methodologyVersion ||
  Arr.some(categories, (category) =>
    Arr.some(category.checkpoints, (checkpoint) => checkpoint.score_role !== null),
  );

const resultView = (
  dependencies: ScanPageDependencies,
  input: ScanPageInput,
  stored: StoredScan,
  report: ReportV3,
): ResultView => {
  const site = siteViews[input.site];
  const auditMode = input.site === "webmcpaudit";
  const presentation = present(report, {
    sourceCategories: stored.categories,
    ...site.presentOptions,
  });
  const categories = site.categories(presentation.categories);
  const headline = site.headline(report, stored, categories);
  const projection = dependencies.builder.canonicalScanProjectionFromReport(stored, report);
  const methodologyLabel = stored.methodology_version ?? "legacy";
  const { passed, partial, failed, skipped } = presentation.stats;
  return {
    overall_score: headline.score,
    letter_grade: headline.grade,
    methodology_label: methodologyLabel,
    core_scoring: coreScoring(auditMode, methodologyLabel, categories),
    audit_mode: auditMode,
    stats: { passed, partial, failed, skipped },
    stages: stageRows(dependencies.catalog, categories),
    radar: radarOf(categories, auditMode),
    categories: Arr.map(categories, (category) =>
      categoryView(dependencies.catalog, reasonCodesOf(stored), category, methodologyProfiles),
    ),
    actions: site.actions(presentation),
    quick_win_count: site.quickWins(presentation),
    profiles: profileViews(report, stored.profile_results, categories),
    failing_categories: Arr.map(presentation.failing_categories, ([key]) => key),
    training_exposure: site.showsTraining
      ? trainingExposureOf(dependencies.texts, input.locale, stored.training_exposure)
      : null,
    waf: wafOf(stored.waf_info),
    headline: { score: projection.overall_score, grade: projection.letter_grade },
  };
};

/** `checkpoint_names/1`: legacy id to name, for the comparison rows. */
const checkpointNames = (report: ReportV3): ReadonlyMap<string, string> =>
  new Map(
    Arr.flatMap(report.categories, (category) =>
      Arr.map(
        category.checkpoints,
        (checkpoint) =>
          [
            checkpoint.legacy_id ?? checkpoint.id,
            boundedText(checkpoint.name, limits.name),
          ] as const,
      ),
    ),
  );

/** `scan_comparison/1` with `comparison_changes/2` and `comparison_category_deltas/1`. */
const comparisonView = (
  dependencies: ScanPageDependencies,
  input: ScanPageInput,
  stored: StoredScan,
  compared: StoredScan,
  report: ReportV3,
): ComparisonView => {
  const diff = compareScans(
    dependencies.builder,
    { scan: compared, domain: input.domain },
    { scan: stored, domain: input.domain },
  );
  if (!diff.comparable) {
    return { comparable: false, reason: diff.reason };
  }
  const names = checkpointNames(report);
  const labels = new Map(
    Arr.map(report.categories, (category) => [category.id, category.label] as const),
  );
  const named = (id: string): { readonly id: string; readonly name: string | null } => ({
    id: boundedText(id, limits.name),
    name: names.get(id) ?? null,
  });
  return {
    comparable: true,
    overall_score_delta: diff.overall_score_delta,
    resolved: Arr.map(
      Arr.filter(
        diff.checkpoint_changes,
        (change) => change.after === "pass" && isFailing(change.before),
      ),
      (change) => named(change.id),
    ),
    new_issues: Arr.map(
      Arr.filter(
        diff.checkpoint_changes,
        (change) => isFailing(change.after) && !isFailing(change.before),
      ),
      (change) => named(change.id),
    ),
    category_deltas: Arr.map(
      Arr.filter(diff.category_deltas, (delta) => delta.delta !== 0),
      (delta) => ({
        id: delta.id,
        label: boundedText(labels.get(delta.id) ?? delta.id, limits.name),
        delta: delta.delta,
      }),
    ),
  };
};

const historyEntry = (row: HistoryRowInput): HistoryEntry => ({
  id: row.id,
  completed_at: iso(row.completed_at),
  overall_score: row.ranking_overall_score,
  report_grade: isContractV4Scan(row) ? row.ranking_letter_grade : null,
});

/** `badge_available?/2`: the latest page of a completed scan whose website has a ranked headline. */
const badgeAvailable = (input: ScanPageInput, result: PageReports["result"]): boolean =>
  !input.snapshot &&
  input.scan.status === "completed" &&
  input.website !== null &&
  input.website.latest_ranked_scan_id !== null &&
  input.website.latest_ranked_overall_score !== null &&
  (result === null ||
    !("contract_version" in result) ||
    (result.outcome.status === "scored" && input.website.latest_ranked_scan_id === result.id));

const report4 = (
  dependencies: ScanPageDependencies,
  input: ScanPageInput,
  stored: StoredScan,
): ReportV4 | null =>
  Result.getOrNull(
    Result.map(
      buildV4(dependencies.builder, dependencies, stored, input.domain, { locale: input.locale }),
      (report) => (input.site === "webmcpaudit" ? protocolReport(report) : report),
    ),
  );

type ReportIssue = ReportV4["issues"][number];

/** `corrected` holds the checkpoints whose rule changed between the two scans. */
const comparison4 = (
  report: ReportV4,
  prior: ReportV4,
  site: SiteKey,
  corrected: ReadonlySet<string>,
): ComparisonView => {
  const score = (snapshot: ReportV4): number | null =>
    site === "webmcpaudit" ? (snapshot.categories[0]?.percentage ?? null) : snapshot.overall_score;
  const currentScore = score(report);
  const priorScore = score(prior);
  if (currentScore === null || priorScore === null) {
    return { comparable: false, reason: "score_unavailable" };
  }
  const priorPercentages = new Map(
    Arr.map(prior.categories, (category) => [category.id, category.percentage] as const),
  );
  const passed = new Set(
    Arr.flatMap(report.categories, (category) =>
      Arr.flatMap(category.checkpoints, (cp) => (cp.status === "pass" ? [cp.checkpoint_id] : [])),
    ),
  );
  const priorIssues = new Set(Arr.map(prior.issues, (issue) => issue.checkpoint_id));
  const named = (issue: ReportIssue) => ({
    id: issue.checkpoint_id,
    name: boundedText(issue.name, limits.name),
  });
  const added = Arr.filter(report.issues, (issue) => !priorIssues.has(issue.checkpoint_id));
  const solved = Arr.filter(prior.issues, (issue) => passed.has(issue.checkpoint_id));
  const ruleChanged = (issue: ReportIssue): boolean =>
    Arr.some([issue.checkpoint_id, ...issue.legacy_ids], (id) => corrected.has(id));
  const sameRule = (issue: ReportIssue): boolean => !ruleChanged(issue);
  const uncounted = Arr.filter([...added, ...solved], ruleChanged);
  return {
    comparable: true,
    overall_score_delta: currentScore - priorScore,
    resolved: Arr.map(Arr.filter(solved, sameRule), named),
    new_issues: Arr.map(Arr.filter(added, sameRule), named),
    ...(uncounted.length === 0 ? {} : { corrected: Arr.map(uncounted, named) }),
    category_deltas: Arr.flatMap(report.categories, (category) => {
      const earlier = priorPercentages.get(category.id);
      return category.percentage === null || earlier == null || earlier === category.percentage
        ? []
        : [{ id: category.id, label: category.label, delta: category.percentage - earlier }];
    }),
  };
};

interface PageReports {
  readonly result: ResultView | ScanReportView | null;
  readonly comparison: ComparisonView | null;
}

const v4Comparison = (
  dependencies: ScanPageDependencies,
  input: ScanPageInput,
  stored: StoredScan,
  report: ReportV4,
): ComparisonView | null => {
  const compared = input.compared;
  if (compared === null) return null;
  if (compared.methodology_version !== report.methodology_version) {
    return {
      comparable: false,
      reason:
        compared.methodology_version === null ? "methodology_unavailable" : "methodology_changed",
    };
  }
  const prior = report4(dependencies, input, compared);
  if (prior === null) return null;
  const corrected = checkpointsCorrectedBetween(
    report.methodology_version,
    compared.rule_revision,
    stored.rule_revision,
  );
  return comparison4(report, prior, input.site, corrected);
};

const pageReports = (dependencies: ScanPageDependencies, input: ScanPageInput): PageReports => {
  const { stored, compared } = input;
  if (stored === null || input.scan.status !== "completed") {
    return { result: null, comparison: null };
  }
  if (isContractV4Scan(stored)) {
    const report = report4(dependencies, input, stored);
    return report === null
      ? { result: null, comparison: null }
      : {
          result: scanReportView(report),
          comparison: v4Comparison(dependencies, input, stored, report),
        };
  }
  const options = { locale: input.locale };
  const report = Result.getOrNull(dependencies.builder.buildV3(stored, input.domain, options));
  if (report === null) return { result: null, comparison: null };
  return {
    result: resultView(dependencies, input, stored, report),
    comparison:
      compared === null ? null : comparisonView(dependencies, input, stored, compared, report),
  };
};

/** Builds the page for the selected scan and locale. */
export const buildScanPage = (
  dependencies: ScanPageDependencies,
  input: ScanPageInput,
): ScanPageModel => {
  const { result, comparison } = pageReports(dependencies, input);
  return {
    kind: "scan",
    domain: input.domain,
    snapshot: input.snapshot,
    scan: {
      ...(isContractV4Scan(input.scan) ? { progress_steps: "reported" as const } : {}),
      id: input.scan.id,
      status: input.scan.status,
      error_message:
        input.scan.error_message === null
          ? null
          : boundedText(input.scan.error_message, limits.errorMessage),
      failure_kind: input.scan.status === "failed" ? failureKind(input.scan.error_message) : null,
      methodology_version: input.scan.methodology_version,
      completed_at: iso(input.scan.completed_at),
    },
    queue_position: input.scan.status === "pending" ? input.queuePosition : 0,
    history: Arr.map(input.history, historyEntry),
    compare_to: comparison === null ? null : input.compareTo,
    comparison,
    result,
    badge_available: badgeAvailable(input, result),
    ...(input.position ? { position: input.position } : {}),
  };
};
