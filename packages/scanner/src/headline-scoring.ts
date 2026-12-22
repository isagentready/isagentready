/**
 * The scoring of the methodology generation that starts with `2027-01`.
 *
 * A version of this generation is data (`HeadlineVersion`): its checkpoints
 * with their role, headline category, points and surface rule, its four
 * headline categories with integer weights, its access gate, its grade bands
 * and its profiles. `scoreHeadline` is the one function that applies the
 * data to the evidence of a scan. See docs/architecture/methodology-2027-01.md.
 *
 * The rules (numbers refer to the arithmetic rules of the proposal):
 *
 * - The version holds the points. A checker gives a status and a share
 *   (score over maximum). A share outside 0 to 1, a broken number or an
 *   unknown status is a contract error (rules 6, 7).
 * - Every evidence category must hold the expected checkpoints of the
 *   version once (rule 8). A checker failure or a contract error makes the
 *   scan `incomplete`.
 * - A fail of the gate checkpoint makes the scan `not_measurable`.
 * - A skip with a not-measured reason code leaves the denominator. When it
 *   holds more than the limit of the points of a category, the category is
 *   `unavailable` and the scan `incomplete`.
 * - Every percentage is exact: rational arithmetic, half up, and 99 when the
 *   exact value is below 100 (rules 4, 5).
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { compareCodePoints } from "./elixir.ts";
import type { CheckerRules } from "./checker-rules.ts";
import { type Fields, isFields, valueOr } from "./fields.ts";
import * as Q from "./rational.ts";
import {
  type CheckpointRule,
  defineMethodology,
  type MethodologyRules,
  type MethodologyScore,
  normalizeCategory,
  type ScoredCategory,
  type ScoreRole,
} from "./scoring.ts";

/** The part of the methodology that a checkpoint belongs to. */
export type CheckpointRole =
  | "gate"
  | "headline"
  | "bonus"
  | "informational"
  | "hygiene"
  | "usage_preference";

export type HeadlineCategoryId =
  | "access_discovery"
  | "readable_content"
  | "interaction"
  | "agent_interfaces";

/** The checker category that emits a checkpoint. */
export type EvidenceCategory =
  | "discovery"
  | "structured_data"
  | "semantics"
  | "agent_protocols"
  | "security"
  | "training_exposure";

/** The scored evidence categories, in the order of the diagnostics. */
export const evidenceCategories: ReadonlyArray<Exclude<EvidenceCategory, "training_exposure">> = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
];

export type CategoryState = "scored" | "not_applicable" | "unavailable";

/** Why a scan or a category has no score. A closed list. */
export type UnavailableReason =
  | "access_challenge"
  | "access_blocked"
  | "access_error"
  | "checker_failed"
  | "contract_violation"
  | "not_measured"
  | "no_applicable_evidence";

export type OutcomeStatus = "scored" | "not_measurable" | "incomplete";

/** How a checkpoint was measured in one scan. */
export type Measurement = "measured" | "not_measured" | "not_applicable";

/**
 * What a checkpoint judges:
 *
 * - `page`: the scanned page, from its HTML, its headers or its status.
 * - `origin`: a fixed location of the origin or a DNS record. The scanned page
 *   can still decide whether the checkpoint applies.
 * - `site`: a fact about the site that the checker reads from the home page.
 */
export type CheckpointScope = "page" | "origin" | "site";

/** One checkpoint of a version. */
export interface VersionCheckpoint {
  /** The id that the checker writes: the legacy id, or the stable id of a merged checkpoint. */
  readonly id: string;
  readonly stableId: string;
  /** The ids of the earlier versions that this checkpoint covers. */
  readonly legacyIds: ReadonlyArray<string>;
  readonly evidence: EvidenceCategory;
  readonly scope: CheckpointScope;
  readonly role: CheckpointRole;
  /** The headline category, for a `headline` checkpoint only. */
  readonly category: HeadlineCategoryId | null;
  /** The points, for a `headline` or `bonus` checkpoint only. */
  readonly points: number | null;
  /**
   * The surfaces that make the checkpoint apply: each inner list needs one
   * detected surface. An empty list means always.
   */
  readonly requires: ReadonlyArray<ReadonlyArray<string>>;
}

/** When a headline category applies. */
export type CategoryApplicability = "always" | "interaction" | "interfaces";

export interface HeadlineCategoryRule {
  readonly id: HeadlineCategoryId;
  /** An integer weight. */
  readonly weight: number;
  readonly applicability: CategoryApplicability;
}

export type ProfileId = "ai_search_visibility" | "browser_agent_usability" | "api_tool_readiness";

export interface HeadlineVersion {
  readonly version: string;
  readonly categories: ReadonlyArray<HeadlineCategoryRule>;
  readonly checkpoints: ReadonlyArray<VersionCheckpoint>;
  /** `[minimum score, grade]`, highest first. */
  readonly gradeBands: ReadonlyArray<readonly [number, string]>;
  readonly gate: {
    readonly id: string;
    /** The outcome reason of a failed gate, by reason code. Another code gives `access_error`. */
    readonly reasons: ReadonlyMap<string, UnavailableReason>;
  };
  readonly interaction: {
    /** The interaction category applies only when this checkpoint passes or is partial. */
    readonly contentId: string;
    /** One of these checkpoints must apply. */
    readonly interactiveIds: ReadonlyArray<string>;
  };
  /** One of these surfaces makes the agent interfaces category apply. */
  readonly interfaceSurfaces: ReadonlyArray<string>;
  /** The reason codes of a skip that means "our probe did not get a result". */
  readonly notMeasuredReasons: ReadonlyArray<string>;
  /** A category is unavailable when not-measured points exceed this share of its points. */
  readonly notMeasuredLimit: Q.Rational;
  /** The checkpoint ids of each profile. */
  readonly profiles: Readonly<Record<ProfileId, ReadonlyArray<string>>>;
  /** A profile that applies only when this headline category is scored. */
  readonly profileRequires: Readonly<Partial<Record<ProfileId, HeadlineCategoryId>>>;
}

/** A contract error of the evidence. */
export interface EvidenceDiagnostic {
  readonly category: string;
  readonly checkpoint_id: string | null;
  readonly reason:
    | "checker_failed"
    | "missing_category"
    | "duplicate_category"
    | "unexpected_category"
    | "missing_checkpoint_evidence"
    | "duplicate_checkpoint_id"
    | "unknown_checkpoint_id"
    | "checkpoint_category_mismatch"
    | "invalid_status"
    | "invalid_points";
}

export interface CheckpointScore {
  readonly id: string;
  readonly role: CheckpointRole;
  readonly category: HeadlineCategoryId | null;
  readonly status: "pass" | "partial" | "fail" | "skip";
  readonly measurement: Measurement;
  /** Score over maximum of the checker, or `null` for a skip. */
  readonly share: number | null;
  /** The points of the version, or `null` for a role without points. */
  readonly points: number | null;
  /** The share times the points, rounded half up, or `null`. */
  readonly earned: number | null;
  /** The checkpoint counts in the denominator of its category or of the bonus. */
  readonly applicable: boolean;
}

export interface CategoryScore {
  readonly id: HeadlineCategoryId;
  readonly weight: number;
  readonly state: CategoryState;
  readonly percentage: number | null;
  readonly grade: string | null;
  /** The earned points, rounded half up, or `null`. */
  readonly score: number | null;
  /** The applicable points, or `null` when unavailable or not applicable. */
  readonly max_score: number | null;
  readonly not_measured_points: number;
  readonly unavailable_reason: UnavailableReason | null;
}

export interface HeadlineProfile {
  readonly state: CategoryState;
  readonly score: number | null;
  readonly grade: string | null;
}

export interface HeadlineScore {
  readonly methodology_version: string;
  readonly outcome: {
    readonly status: OutcomeStatus;
    readonly reason: UnavailableReason | null;
  };
  readonly overall_score: number | null;
  readonly letter_grade: string | null;
  readonly categories: ReadonlyArray<CategoryScore>;
  readonly checkpoints: ReadonlyArray<CheckpointScore>;
  readonly bonus: {
    readonly adoption_percentage: number | null;
    readonly earned: number;
    readonly points: number;
  };
  readonly profiles: Readonly<Record<ProfileId, HeadlineProfile>>;
  readonly diagnostics: ReadonlyArray<EvidenceDiagnostic>;
  readonly surfaces: ReadonlyArray<string>;
}

/** The input of `scoreHeadline`: fresh checker results or a stored scan document. */
export type EvidenceInput = ReadonlyArray<unknown>;

const statuses: ReadonlyArray<CheckpointScore["status"]> = ["pass", "partial", "fail", "skip"];

const isStatus = (value: unknown): value is CheckpointScore["status"] =>
  Arr.some(statuses, (status) => status === value);

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** The grade of a score under bands. */
export const gradeIn = (bands: ReadonlyArray<readonly [number, string]>, score: number): string => {
  for (const [minimum, grade] of bands) {
    if (score >= minimum) {
      return grade;
    }
  }
  const last = bands[bands.length - 1];
  return last === undefined ? "F" : last[1];
};

/** The checkpoint id of a stored or fresh checkpoint (`id`, else `checkpoint_id`). */
const checkpointIdOf = (checkpoint: Fields): unknown => {
  const id = valueOr(checkpoint, "id", null);
  return typeof id === "string" ? id : valueOr(checkpoint, "checkpoint_id", null);
};

/** A checkpoint after the contract check. */
interface ReadCheckpoint {
  readonly rule: VersionCheckpoint;
  readonly status: CheckpointScore["status"];
  readonly share: Q.Rational | null;
  readonly reasonCode: string | null;
}

interface ReadEvidence {
  readonly checkpoints: ReadonlyMap<string, ReadCheckpoint>;
  readonly diagnostics: ReadonlyArray<EvidenceDiagnostic>;
}

const diagnosticOrder = (
  left: EvidenceDiagnostic,
  right: EvidenceDiagnostic,
  order: ReadonlyArray<string>,
): number =>
  order.indexOf(left.category) - order.indexOf(right.category) ||
  compareCodePoints(left.checkpoint_id ?? "", right.checkpoint_id ?? "") ||
  compareCodePoints(left.reason, right.reason);

const shareError = (
  status: CheckpointScore["status"],
  score: number,
  maximum: number,
  rule: VersionCheckpoint,
): EvidenceDiagnostic["reason"] | null => {
  const needsShare = status !== "skip" && hasPoints(rule);
  if (needsShare && maximum === 0) {
    return "invalid_points";
  }
  // A fail with the full share or a pass without any share contradicts itself.
  const contradicts =
    maximum > 0 && ((status === "fail" && score === maximum) || (status === "pass" && score === 0));
  return contradicts ? "invalid_status" : null;
};

/** Reads one checkpoint of a category, or gives the diagnostic of its contract error. */
const readCheckpoint = (
  raw: Fields,
  rule: VersionCheckpoint,
  category: string,
): ReadCheckpoint | EvidenceDiagnostic => {
  const status = valueOr(raw, "status", null);
  const score = valueOr(raw, "score", 0);
  const maximum = valueOr(raw, "max_score", 0);
  if (!isStatus(status)) {
    return { category, checkpoint_id: rule.id, reason: "invalid_status" };
  }
  if (!isCount(score) || !isCount(maximum) || score > maximum) {
    return { category, checkpoint_id: rule.id, reason: "invalid_points" };
  }
  const error = shareError(status, score, maximum, rule);
  if (error !== null) {
    return { category, checkpoint_id: rule.id, reason: error };
  }
  const code = valueOr(raw, "reason_code", null);
  return {
    rule,
    status,
    share: status === "skip" || maximum === 0 ? null : Q.fraction(score, maximum),
    reasonCode: typeof code === "string" ? code : null,
  };
};

const isDiagnostic = (value: ReadCheckpoint | EvidenceDiagnostic): value is EvidenceDiagnostic =>
  "reason" in value;

type EvidenceName = (typeof evidenceCategories)[number];

/** The mutable state of one pass over the evidence. */
interface ReadState {
  readonly byId: ReadonlyMap<string, VersionCheckpoint>;
  readonly diagnostics: Array<EvidenceDiagnostic>;
  readonly read: Map<string, ReadCheckpoint>;
  readonly categoryCounts: Map<string, number>;
}

/** The rule of a checkpoint id in its category, or the reason why it has none. */
const ruleFor = (
  state: ReadState,
  id: unknown,
  category: EvidenceName,
  seen: ReadonlySet<string>,
): VersionCheckpoint | EvidenceDiagnostic["reason"] => {
  if (typeof id === "string" && Str.endsWith(id, ".error")) {
    return "checker_failed";
  }
  const rule = typeof id === "string" ? state.byId.get(id) : undefined;
  if (rule === undefined) {
    return "unknown_checkpoint_id";
  }
  if (rule.evidence !== category) {
    return "checkpoint_category_mismatch";
  }
  return seen.has(rule.id) ? "duplicate_checkpoint_id" : rule;
};

/** Reads the checkpoints of one evidence category into the state. */
const readCategory = (state: ReadState, category: EvidenceName, list: unknown): void => {
  const seen = new Set<string>();
  for (const raw of Arr.isArray(list) ? list : []) {
    const fields = isFields(raw) ? raw : {};
    const id = checkpointIdOf(fields);
    const rule = ruleFor(state, id, category, seen);
    if (typeof rule === "string") {
      state.diagnostics.push({
        category,
        checkpoint_id: typeof id === "string" ? id : null,
        reason: rule,
      });
      continue;
    }
    seen.add(rule.id);
    const result = readCheckpoint(fields, rule, category);
    if (isDiagnostic(result)) {
      state.diagnostics.push(result);
    } else {
      state.read.set(rule.id, result);
    }
  }
};

/** A missing or repeated evidence category. */
const categoryCountDiagnostics = (state: ReadState): ReadonlyArray<EvidenceDiagnostic> =>
  Arr.flatMap(evidenceCategories, (category): ReadonlyArray<EvidenceDiagnostic> => {
    const count = state.categoryCounts.get(category) ?? 0;
    if (count === 1) {
      return [];
    }
    return [
      {
        category,
        checkpoint_id: null,
        reason: count === 0 ? "missing_category" : "duplicate_category",
      },
    ];
  });

/** The expected checkpoints that a complete, single category does not supply. */
const missingDiagnostics = (
  spec: HeadlineVersion,
  state: ReadState,
): ReadonlyArray<EvidenceDiagnostic> => {
  const failed = new Set<string>();
  const named = new Set<string | null>();
  for (const diagnostic of state.diagnostics) {
    named.add(diagnostic.checkpoint_id);
    if (diagnostic.reason === "checker_failed") {
      failed.add(diagnostic.category);
    }
  }
  return Arr.flatMap(spec.checkpoints, (rule): ReadonlyArray<EvidenceDiagnostic> =>
    rule.evidence === "training_exposure" ||
    state.read.has(rule.id) ||
    failed.has(rule.evidence) ||
    state.categoryCounts.get(rule.evidence) !== 1 ||
    named.has(rule.id)
      ? []
      : [
          {
            category: rule.evidence,
            checkpoint_id: rule.id,
            reason: "missing_checkpoint_evidence",
          },
        ],
  );
};

/** Checks the evidence against the expected checkpoint set of the version (rule 8). */
const readEvidence = (spec: HeadlineVersion, input: EvidenceInput): ReadEvidence => {
  const state: ReadState = {
    byId: new Map(Arr.map(spec.checkpoints, (rule) => [rule.id, rule] as const)),
    diagnostics: [],
    read: new Map(),
    categoryCounts: new Map(),
  };
  for (const category of input) {
    const name = isFields(category) ? valueOr(category, "category", null) : null;
    const known = Arr.findFirst(evidenceCategories, (id) => id === name);
    if (known._tag === "None") {
      state.diagnostics.push({
        category: typeof name === "string" ? name : "",
        checkpoint_id: null,
        reason: "unexpected_category",
      });
      continue;
    }
    state.categoryCounts.set(known.value, (state.categoryCounts.get(known.value) ?? 0) + 1);
    readCategory(
      state,
      known.value,
      isFields(category) ? valueOr(category, "checkpoints", []) : [],
    );
  }
  state.diagnostics.push(...categoryCountDiagnostics(state));
  state.diagnostics.push(...missingDiagnostics(spec, state));
  const order: ReadonlyArray<string> = evidenceCategories;
  return {
    checkpoints: state.read,
    diagnostics: [...state.diagnostics].sort((left, right) => diagnosticOrder(left, right, order)),
  };
};

/** True when the site has the surfaces that the checkpoint needs. */
export const requirementsHold = (
  rule: VersionCheckpoint,
  surfaces: ReadonlyArray<string>,
): boolean =>
  Arr.every(rule.requires, (anyOf) =>
    Arr.some(anyOf, (surface) => Arr.contains(surfaces, surface)),
  );

const isNotMeasured = (spec: HeadlineVersion, checkpoint: ReadCheckpoint): boolean =>
  checkpoint.status === "skip" &&
  checkpoint.reasonCode !== null &&
  Arr.contains(spec.notMeasuredReasons, checkpoint.reasonCode);

const measurementOf = (
  spec: HeadlineVersion,
  checkpoint: ReadCheckpoint,
  surfaces: ReadonlyArray<string>,
): Measurement => {
  if (!requirementsHold(checkpoint.rule, surfaces)) {
    return "not_applicable";
  }
  if (checkpoint.status !== "skip") {
    return "measured";
  }
  return isNotMeasured(spec, checkpoint) ? "not_measured" : "not_applicable";
};

const earnedOf = (checkpoint: ReadCheckpoint): Q.Rational =>
  checkpoint.share === null || checkpoint.rule.points === null
    ? Q.zero
    : Q.multiply(checkpoint.share, Q.integer(checkpoint.rule.points));

interface CategoryTotals {
  readonly earned: Q.Rational;
  readonly points: number;
  readonly notMeasured: number;
}

const totalsOf = (
  checkpoints: ReadonlyArray<ReadCheckpoint>,
  measured: (checkpoint: ReadCheckpoint) => Measurement,
): CategoryTotals => {
  let earned = Q.zero;
  let points = 0;
  let notMeasured = 0;
  for (const checkpoint of checkpoints) {
    const state = measured(checkpoint);
    const value = checkpoint.rule.points ?? 0;
    if (state === "measured") {
      earned = Q.add(earned, earnedOf(checkpoint));
      points += value;
    } else if (state === "not_measured") {
      notMeasured += value;
    }
  }
  return { earned, points, notMeasured };
};

/** The category applies to the scan, before its checkpoints are counted. */
const categoryApplies = (
  spec: HeadlineVersion,
  rule: HeadlineCategoryRule,
  read: ReadonlyMap<string, ReadCheckpoint>,
  surfaces: ReadonlyArray<string>,
): boolean => {
  switch (rule.applicability) {
    case "always":
      return true;
    case "interfaces":
      return Arr.some(spec.interfaceSurfaces, (surface) => Arr.contains(surfaces, surface));
    case "interaction": {
      // The server HTML has content only when the content checkpoint is
      // measured and does not fail. A skip (not measured) is no evidence of
      // content, so it never counts better than a fail.
      const content = read.get(spec.interaction.contentId)?.status;
      return (
        (content === "pass" || content === "partial") &&
        Arr.some(spec.interaction.interactiveIds, (id) => {
          const checkpoint = read.get(id);
          return (
            checkpoint !== undefined && measurementOf(spec, checkpoint, surfaces) === "measured"
          );
        })
      );
    }
    default: {
      const exhaustive: never = rule.applicability;
      return exhaustive;
    }
  }
};

interface CategoryResult {
  readonly score: CategoryScore;
  readonly ratio: Q.Rational | null;
}

/** The evidence categories whose checker failed. */
const failedEvidence = (evidence: ReadEvidence): ReadonlySet<string> =>
  new Set(
    Arr.flatMap(evidence.diagnostics, (diagnostic) =>
      diagnostic.reason === "checker_failed" ? [diagnostic.category] : [],
    ),
  );

/** True when a checker that supplies a checkpoint of the category failed. */
const dependsOnFailed = (
  spec: HeadlineVersion,
  rule: HeadlineCategoryRule,
  failed: ReadonlySet<string>,
): boolean =>
  Arr.some(
    spec.checkpoints,
    (checkpoint) =>
      checkpoint.role === "headline" &&
      checkpoint.category === rule.id &&
      failed.has(checkpoint.evidence),
  );

const scoreCategory = (
  spec: HeadlineVersion,
  rule: HeadlineCategoryRule,
  read: ReadonlyMap<string, ReadCheckpoint>,
  surfaces: ReadonlyArray<string>,
  failed: ReadonlySet<string>,
): CategoryResult => {
  const base = {
    id: rule.id,
    weight: rule.weight,
    percentage: null,
    grade: null,
    score: null,
    max_score: null,
    not_measured_points: 0,
    unavailable_reason: null,
  };
  if (dependsOnFailed(spec, rule, failed)) {
    return {
      score: { ...base, state: "unavailable", unavailable_reason: "checker_failed" },
      ratio: null,
    };
  }
  if (!categoryApplies(spec, rule, read, surfaces)) {
    return { score: { ...base, state: "not_applicable" }, ratio: null };
  }
  const members = Arr.filter(
    [...read.values()],
    (checkpoint) => checkpoint.rule.role === "headline" && checkpoint.rule.category === rule.id,
  );
  const totals = totalsOf(members, (checkpoint) => measurementOf(spec, checkpoint, surfaces));
  const all = totals.points + totals.notMeasured;
  // Only a category that always applies has the limit. A conditional
  // category scores its measured points: its not-measured points leave the
  // denominator, so a timeout never counts worse than a fail.
  const overLimit =
    rule.applicability === "always" &&
    totals.notMeasured > 0 &&
    Q.compare(Q.fraction(totals.notMeasured, all), spec.notMeasuredLimit) > 0;
  if (overLimit) {
    return {
      score: {
        ...base,
        state: "unavailable",
        not_measured_points: totals.notMeasured,
        unavailable_reason: "not_measured",
      },
      ratio: null,
    };
  }
  if (totals.points === 0) {
    // A conditional category whose checks are all not measured is
    // unavailable: it leaves the sum without a score of 0.
    return {
      score: {
        ...base,
        state: totals.notMeasured > 0 ? "unavailable" : "not_applicable",
        not_measured_points: totals.notMeasured,
        unavailable_reason: totals.notMeasured > 0 ? "not_measured" : null,
      },
      ratio: null,
    };
  }
  const ratio = Q.divide(totals.earned, Q.integer(totals.points));
  const percentage = Q.percentage(ratio);
  return {
    score: {
      ...base,
      state: "scored",
      percentage,
      grade: gradeIn(spec.gradeBands, percentage),
      score: Q.roundHalfUp(totals.earned),
      max_score: totals.points,
      not_measured_points: totals.notMeasured,
    },
    ratio,
  };
};

/** The exact headline: the weighted mean of the category ratios, or `null`. */
const headlineRatio = (results: ReadonlyArray<CategoryResult>): Q.Rational | null => {
  let weighted = Q.zero;
  let weights = 0;
  for (const result of results) {
    if (result.ratio !== null) {
      weighted = Q.add(weighted, Q.multiply(result.ratio, Q.integer(result.score.weight)));
      weights += result.score.weight;
    }
  }
  return weights === 0 ? null : Q.divide(weighted, Q.integer(weights));
};

const gateReason = (spec: HeadlineVersion, gate: ReadCheckpoint): UnavailableReason =>
  (gate.reasonCode === null ? undefined : spec.gate.reasons.get(gate.reasonCode)) ?? "access_error";

const outcomeOf = (
  spec: HeadlineVersion,
  evidence: ReadEvidence,
  categories: ReadonlyArray<CategoryResult>,
): HeadlineScore["outcome"] => {
  const checkerFailed = Arr.some(
    evidence.diagnostics,
    (diagnostic) => diagnostic.reason === "checker_failed",
  );
  if (checkerFailed) {
    return { status: "incomplete", reason: "checker_failed" };
  }
  if (evidence.diagnostics.length > 0) {
    return { status: "incomplete", reason: "contract_violation" };
  }
  const gate = evidence.checkpoints.get(spec.gate.id);
  if (gate === undefined) {
    return { status: "incomplete", reason: "contract_violation" };
  }
  if (gate.status === "fail") {
    return { status: "not_measurable", reason: gateReason(spec, gate) };
  }
  if (gate.status === "skip") {
    // The gate needs a measured answer; a checker never skips it.
    return { status: "incomplete", reason: "contract_violation" };
  }
  // A category that always applies and is not measured leaves the scan
  // without a grade. A conditional category (Interaction, Agent interfaces)
  // that is not measured leaves the sum, as a category that does not apply.
  const blocking = Arr.some(
    categories,
    (category) =>
      category.score.state === "unavailable" &&
      Arr.some(
        spec.categories,
        (rule) => rule.id === category.score.id && rule.applicability === "always",
      ),
  );
  if (blocking) {
    return { status: "incomplete", reason: "not_measured" };
  }
  return headlineRatio(categories) === null
    ? { status: "incomplete", reason: "no_applicable_evidence" }
    : { status: "scored", reason: null };
};

const hasPoints = (rule: VersionCheckpoint): boolean =>
  rule.role === "headline" || rule.role === "bonus";

/** The share and the points of one checkpoint in the result. */
const scoredValues = (
  rule: VersionCheckpoint,
  checkpoint: ReadCheckpoint,
): Pick<CheckpointScore, "share" | "points" | "earned"> => {
  const share = checkpoint.share;
  if (!hasPoints(rule)) {
    return { share: share === null ? null : Q.toNumber(share), points: null, earned: null };
  }
  return {
    share: share === null ? null : Q.toNumber(share),
    points: rule.points,
    earned: share === null ? null : Q.roundHalfUp(earnedOf(checkpoint)),
  };
};

const checkpointScores = (
  spec: HeadlineVersion,
  read: ReadonlyMap<string, ReadCheckpoint>,
  surfaces: ReadonlyArray<string>,
  categories: ReadonlyArray<CategoryResult>,
): ReadonlyArray<CheckpointScore> => {
  const scored = new Set(
    Arr.flatMap(categories, (category) =>
      category.score.state === "scored" ? [category.score.id] : [],
    ),
  );
  return Arr.flatMap(spec.checkpoints, (rule): ReadonlyArray<CheckpointScore> => {
    const checkpoint = read.get(rule.id);
    if (checkpoint === undefined) {
      return [];
    }
    const measurement = measurementOf(spec, checkpoint, surfaces);
    const counted =
      rule.role !== "headline" || (rule.category !== null && scored.has(rule.category));
    return [
      {
        id: rule.id,
        role: rule.role,
        category: rule.category,
        status: checkpoint.status,
        measurement,
        ...scoredValues(rule, checkpoint),
        applicable: hasPoints(rule) && measurement === "measured" && counted,
      },
    ];
  });
};

const bonusOf = (
  spec: HeadlineVersion,
  read: ReadonlyMap<string, ReadCheckpoint>,
  surfaces: ReadonlyArray<string>,
  scored: boolean,
): HeadlineScore["bonus"] => {
  const members = Arr.filter([...read.values()], (checkpoint) => checkpoint.rule.role === "bonus");
  const totals = totalsOf(members, (checkpoint) => measurementOf(spec, checkpoint, surfaces));
  return {
    adoption_percentage:
      scored && totals.points > 0
        ? Q.percentage(Q.divide(totals.earned, Q.integer(totals.points)))
        : null,
    earned: Q.roundHalfUp(totals.earned),
    points: totals.points,
  };
};

const profileOf = (
  spec: HeadlineVersion,
  profile: ProfileId,
  read: ReadonlyMap<string, ReadCheckpoint>,
  surfaces: ReadonlyArray<string>,
  categories: ReadonlyArray<CategoryResult>,
  scored: boolean,
): HeadlineProfile => {
  if (!scored) {
    return { state: "unavailable", score: null, grade: null };
  }
  const ids = spec.profiles[profile];
  const scoredCategories = new Set(
    Arr.flatMap(categories, (category) =>
      category.score.state === "scored" ? [category.score.id] : [],
    ),
  );
  const required = spec.profileRequires[profile];
  if (required !== undefined && !scoredCategories.has(required)) {
    return { state: "not_applicable", score: null, grade: null };
  }
  const members = Arr.flatMap(ids, (id) => {
    const checkpoint = read.get(id);
    return checkpoint !== undefined &&
      checkpoint.rule.category !== null &&
      scoredCategories.has(checkpoint.rule.category)
      ? [checkpoint]
      : [];
  });
  const totals = totalsOf(members, (checkpoint) => measurementOf(spec, checkpoint, surfaces));
  if (totals.points === 0) {
    return { state: "not_applicable", score: null, grade: null };
  }
  const score = Q.percentage(Q.divide(totals.earned, Q.integer(totals.points)));
  return { state: "scored", score, grade: gradeIn(spec.gradeBands, score) };
};

/**
 * A scan without a headline has no category grade either: a scored category
 * becomes unavailable with the reason of the outcome.
 */
const withoutHeadline = (
  category: CategoryScore,
  outcome: HeadlineScore["outcome"],
): CategoryScore =>
  outcome.status === "scored" || category.state !== "scored"
    ? category
    : {
        ...category,
        state: "unavailable",
        percentage: null,
        grade: null,
        score: null,
        max_score: null,
        unavailable_reason: outcome.reason,
      };

/** Scores the evidence of a scan under a version of the 2027 generation. */
export const scoreHeadline = (
  spec: HeadlineVersion,
  input: EvidenceInput,
  surfaces: ReadonlyArray<string>,
): HeadlineScore => {
  const evidence = readEvidence(spec, input);
  const read = evidence.checkpoints;
  const failed = failedEvidence(evidence);
  const categories = Arr.map(spec.categories, (rule) =>
    scoreCategory(spec, rule, read, surfaces, failed),
  );
  const outcome = outcomeOf(spec, evidence, categories);
  const scored = outcome.status === "scored";
  const ratio = scored ? headlineRatio(categories) : null;
  const overall = ratio === null ? null : Q.percentage(ratio);
  return {
    methodology_version: spec.version,
    outcome,
    overall_score: overall,
    letter_grade: overall === null ? null : gradeIn(spec.gradeBands, overall),
    categories: Arr.map(categories, (category) => withoutHeadline(category.score, outcome)),
    checkpoints: checkpointScores(spec, read, surfaces, categories),
    bonus: bonusOf(spec, read, surfaces, scored),
    profiles: {
      ai_search_visibility: profileOf(
        spec,
        "ai_search_visibility",
        read,
        surfaces,
        categories,
        scored,
      ),
      browser_agent_usability: profileOf(
        spec,
        "browser_agent_usability",
        read,
        surfaces,
        categories,
        scored,
      ),
      api_tool_readiness: profileOf(spec, "api_tool_readiness", read, surfaces, categories, scored),
    },
    diagnostics: evidence.diagnostics,
    surfaces,
  };
};

/** The checkpoints of one category with one checkpoint at its full points. */
const raisedCategory = (category: unknown, checkpointId: string): unknown => {
  const list = isFields(category) ? valueOr(category, "checkpoints", []) : undefined;
  return isFields(category) && Arr.isArray(list)
    ? {
        ...category,
        checkpoints: Arr.map(list, (checkpoint) =>
          isFields(checkpoint) && checkpointIdOf(checkpoint) === checkpointId
            ? { ...checkpoint, status: "pass", score: valueOr(checkpoint, "max_score", 0) }
            : checkpoint,
        ),
      }
    : category;
};

/** The evidence with one checkpoint at its full points. */
const raisedEvidence = (input: EvidenceInput, checkpointId: string): EvidenceInput =>
  Arr.map(input, (category) => raisedCategory(category, checkpointId));

/**
 * The headline after one checkpoint reaches its full points, and the change.
 * `null` when the scan has no headline (rule 14) or when the checkpoint does
 * not count in a scored category.
 */
export const headlineImpact = (
  spec: HeadlineVersion,
  input: EvidenceInput,
  surfaces: ReadonlyArray<string>,
  checkpointId: string,
): {
  readonly score_before: number;
  readonly score_after: number;
  readonly score_delta: number;
} | null => {
  const before = scoreHeadline(spec, input, surfaces);
  const target = Arr.findFirst(before.checkpoints, (checkpoint) => checkpoint.id === checkpointId);
  if (
    before.overall_score === null ||
    target._tag === "None" ||
    target.value.role !== "headline" ||
    !target.value.applicable
  ) {
    return null;
  }
  const raised = raisedEvidence(input, checkpointId);
  const after = scoreHeadline(spec, raised, surfaces).overall_score;
  return after === null
    ? null
    : {
        score_before: before.overall_score,
        score_after: after,
        score_delta: after - before.overall_score,
      };
};

// ── The registry entry of a version ──────────────────────────────────────

const legacyRole = (role: CheckpointRole): ScoreRole => {
  switch (role) {
    case "gate":
    case "headline":
      return "core";
    case "bonus":
      return "bonus";
    case "informational":
    case "hygiene":
    case "usage_preference":
      return "informational";
    default: {
      const exhaustive: never = role;
      return exhaustive;
    }
  }
};

/** The checkpoint rule in the shape of `scoring.ts`, for the callers of the registry. */
const legacyRule = (checkpoint: VersionCheckpoint): CheckpointRule => ({
  category: checkpoint.evidence,
  score_role: legacyRole(checkpoint.role),
  applicability: checkpoint.requires.length === 0 ? "always" : "detected_surface",
  surfaces:
    checkpoint.requires.length === 0 ? ["website"] : Arr.dedupe(Arr.flatten(checkpoint.requires)),
  ...(checkpoint.points === null ? {} : { points: checkpoint.points }),
});

const roundedSum = (values: ReadonlyArray<number | null>): number =>
  Arr.reduce(values, 0, (total, value) => total + (value ?? 0));

/**
 * The `score_scan/2` output of a version of the 2027 generation. The
 * evidence categories have no weight and no grade; the headline categories
 * are in `headline`. `score_components` keeps its shape, so a consumer of the
 * stored document (monitoring, the ranking projection) reads the headline.
 */
const toMethodologyScore = (headline: HeadlineScore, input: EvidenceInput): MethodologyScore => {
  const failed = new Set(
    Arr.flatMap(headline.diagnostics, (diagnostic) =>
      diagnostic.reason === "checker_failed" ? [diagnostic.category] : [],
    ),
  );
  const categories = Arr.flatMap(input, (category): ReadonlyArray<ScoredCategory> => {
    if (!isFields(category)) {
      return [];
    }
    const normalized = normalizeCategory(category);
    const name = typeof normalized.category === "string" ? normalized.category : "";
    const available = !failed.has(name);
    return [
      {
        ...normalized,
        percentage: null,
        weight: 0,
        letter_grade: null,
        available,
        completeness: available ? "complete" : "incomplete",
      },
    ];
  });
  const scored = Arr.filter(headline.categories, (category) => category.state === "scored");
  const earned = roundedSum(Arr.map(scored, (category) => category.score));
  const maximum = roundedSum(Arr.map(scored, (category) => category.max_score));
  return {
    overall_score: headline.overall_score,
    letter_grade: headline.letter_grade,
    categories,
    score_components: {
      stable_core: {
        score: headline.overall_score,
        applicable_score: earned,
        applicable_max_score: maximum,
        applicable: maximum > 0,
        complete: headline.outcome.status === "scored",
        measured_categories: Arr.filter(
          headline.categories,
          (category) => category.state !== "unavailable",
        ).length,
        expected_categories: headline.categories.length,
        failed_categories: [...failed],
        missing_categories: Arr.flatMap(headline.diagnostics, (diagnostic) =>
          diagnostic.reason === "missing_category" ? [diagnostic.category] : [],
        ),
        duplicate_categories: Arr.flatMap(headline.diagnostics, (diagnostic) =>
          diagnostic.reason === "duplicate_category" ? [diagnostic.category] : [],
        ),
        unexpected_categories: Arr.flatMap(headline.diagnostics, (diagnostic) =>
          diagnostic.reason === "unexpected_category" ? [diagnostic.category] : [],
        ),
        invalid_checkpoints: Arr.map(headline.diagnostics, (diagnostic) => ({ ...diagnostic })),
        measured_coverage: { earned_points: earned, applicable_points: maximum },
      },
      emerging: {
        score: headline.bonus.adoption_percentage,
        applicable_score: headline.bonus.earned,
        applicable_max_score: headline.bonus.points,
        applicable: headline.bonus.points > 0,
      },
      informational: {
        score: null,
        applicable_score: 0,
        applicable_max_score: 0,
        applicable: false,
      },
    },
    headline,
  };
};

/**
 * The registry entry of a version of the 2027 generation: its data, its
 * checker rules and `scoreHeadline` as its `score_scan/2`.
 */
export const defineHeadlineMethodology = (
  spec: HeadlineVersion,
  checker: CheckerRules,
): MethodologyRules =>
  defineMethodology({
    version: spec.version,
    categories: Arr.map(spec.categories, (category) => ({
      id: category.id,
      weight: category.weight,
    })),
    gradeBands: spec.gradeBands,
    checkpoints: new Map(
      Arr.map(spec.checkpoints, (checkpoint) => [checkpoint.id, legacyRule(checkpoint)] as const),
    ),
    checker,
    scoreScan: (categories, surfaces) =>
      toMethodologyScore(scoreHeadline(spec, categories, surfaces), categories),
  });
