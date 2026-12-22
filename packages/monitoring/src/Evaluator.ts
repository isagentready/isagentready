/**
 * The comparison of a current scan with the baseline of a policy. Port of
 * `Isagentready.Monitoring.Evaluator`, plus the corrections of a rule inside
 * one methodology version. The function is pure: it takes the
 * policy, two scans and the evaluation time, and returns the stored result
 * object of the run. `test/evaluator-reference.test.ts` compares it with the
 * Elixir answers for generated inputs.
 */
import * as Arr from "effect/Array";
import { updatesBetween } from "@isagentready/scanner/methodology";
import {
  checkpointsCorrectedBetween,
  firstRuleRevision,
} from "@isagentready/scanner/rule-revisions";
import { type ScoredScan, storedScore } from "./PolicyProfiles.ts";
import { fieldOf, isInteger, isoMicros, parseIsoMicros, type JsonObject } from "./Values.ts";

const CRITICAL_PROFILE_DROP = 20;
const WARNING_PROFILE_DROP = 10;

const STATUS_RANK: Readonly<Record<string, number>> = {
  missing: -1,
  skip: 0,
  fail: 1,
  partial: 2,
  pass: 3,
};

/** One checkpoint of a scan, as the evaluator reads it. */
export interface EvaluatedCheckpoint {
  readonly checkpointId: string;
  /** The category of the checkpoint in the document. The evaluator does not read it. */
  readonly category?: string | undefined;
  readonly status: string;
  readonly name: string | null;
  readonly why: string | null;
  readonly recommendation: string | null;
}

/** A scan, as the evaluator reads it. */
export interface EvaluatedScan extends ScoredScan {
  readonly id: string;
  readonly status: "pending" | "running" | "completed" | "failed" | "canceled";
  readonly methodologyVersion: string | null;
  /** The revision of the rules of the version. A scan without one has the first rules. */
  readonly ruleRevision?: number | undefined;
  /** The checkpoints of every category, in document order. */
  readonly checkpoints: ReadonlyArray<EvaluatedCheckpoint>;
}

/** A policy, as the evaluator reads it. */
export interface EvaluatedPolicy {
  readonly id: string;
  readonly monitoredSiteId: string;
  readonly version: number;
  readonly schemaVersion: string;
  readonly profile: string;
  /** The stored `required_checks` array. */
  readonly requiredChecks: ReadonlyArray<unknown>;
  /** The stored `exceptions` array. */
  readonly exceptions: ReadonlyArray<unknown>;
}

/** The decision fields of a result. The full result object holds them too. */
export interface Evaluation {
  readonly conclusion: "success" | "failure" | "neutral" | "error";
  readonly severity: "none" | "info" | "warning" | "critical";
  readonly methodologyChanged: boolean;
  /** The result object that the run stores, without `run_id`. */
  readonly result: JsonObject;
}

const statusText = (value: unknown): string => (typeof value === "string" ? value : "missing");

const rank = (value: unknown): number => STATUS_RANK[statusText(value)] ?? -1;

const profileScore = (scan: EvaluatedScan, profile: string): number | null =>
  storedScore(scan, profile);

const scanProjection = (scan: EvaluatedScan, profile: string): JsonObject => ({
  scan_id: scan.id,
  methodology_version: scan.methodologyVersion,
  profile_score: profileScore(scan, profile),
});

const baseResult = (
  policy: EvaluatedPolicy,
  baseline: EvaluatedScan,
  current: EvaluatedScan,
  evaluatedAt: number,
): JsonObject => ({
  schema_version: policy.schemaVersion,
  site_id: policy.monitoredSiteId,
  policy: { id: policy.id, version: policy.version, profile: policy.profile },
  baseline: scanProjection(baseline, policy.profile),
  current: scanProjection(current, policy.profile),
  evaluated_at: isoMicros(evaluatedAt),
});

/** The status of each checkpoint id; a later duplicate wins, as `Map.new/2` does. */
const statusById = (scan: EvaluatedScan): ReadonlyMap<string, string> => {
  const map = new Map<string, string>();
  for (const checkpoint of scan.checkpoints) {
    map.set(checkpoint.checkpointId, checkpoint.status);
  }
  return map;
};

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

const changes = (
  baseline: ReadonlyMap<string, string>,
  current: ReadonlyMap<string, string>,
): ReadonlyArray<JsonObject> => {
  const ids = Arr.dedupe([...baseline.keys(), ...current.keys()]).sort(compareText);
  return Arr.flatMap(ids, (id) => {
    const before = baseline.get(id) ?? "missing";
    const after = current.get(id) ?? "missing";
    return before === after ? [] : [{ checkpoint_id: id, from: before, to: after }];
  });
};

const futureExpiry = (expiresAt: unknown, evaluatedAt: number): boolean => {
  const micros = parseIsoMicros(expiresAt ?? "");
  return micros !== undefined && micros > evaluatedAt * 1000;
};

const violation = (
  requirement: unknown,
  current: ReadonlyMap<string, string>,
  exceptions: ReadonlyArray<unknown>,
  evaluatedAt: number,
): JsonObject | null => {
  const id = fieldOf(requirement, "id");
  const minimum = fieldOf(requirement, "minimum_status");
  const currentStatus = (typeof id === "string" ? current.get(id) : undefined) ?? "missing";
  if (rank(currentStatus) >= rank(minimum)) {
    return null;
  }
  const exception = Arr.findFirst(
    exceptions,
    (candidate) =>
      fieldOf(candidate, "checkpoint_id") === id &&
      futureExpiry(fieldOf(candidate, "expires_at"), evaluatedAt),
  );
  const base = {
    checkpoint_id: id ?? null,
    minimum_status: minimum ?? null,
    current_status: currentStatus,
    excepted: exception._tag === "Some",
  };
  return exception._tag === "Some"
    ? { ...base, exception_expires_at: fieldOf(exception.value, "expires_at") ?? null }
    : base;
};

const isCriticalDrop = (delta: number | null): boolean =>
  delta !== null && delta <= -CRITICAL_PROFILE_DROP;
const isWarningDrop = (delta: number | null): boolean =>
  delta !== null && delta <= -WARNING_PROFILE_DROP;

const severityOf = (
  violations: ReadonlyArray<JsonObject>,
  unsuppressedChanges: ReadonlyArray<JsonObject>,
  delta: number | null,
): Evaluation["severity"] => {
  if (
    Arr.some(violations, (item) => rank(item["current_status"]) <= rank("fail")) ||
    isCriticalDrop(delta)
  ) {
    return "critical";
  }
  if (
    Arr.some(violations, (item) => item["current_status"] === "partial") ||
    isWarningDrop(delta)
  ) {
    return "warning";
  }
  const worsened = Arr.some(
    unsuppressedChanges,
    (change) => rank(change["to"]) < rank(change["from"]),
  );
  return worsened || (delta !== null && delta < 0) ? "info" : "none";
};

const checkpointIds = (scan: EvaluatedScan): ReadonlyArray<string> =>
  Arr.map(scan.checkpoints, (checkpoint) => checkpoint.checkpointId);

const projectPractice = (
  checkpoint: EvaluatedCheckpoint | undefined,
  change: "introduced" | "revised",
): ReadonlyArray<JsonObject> => {
  if (checkpoint === undefined) {
    return [];
  }
  if (checkpoint.status === "skip") {
    return [];
  }
  return [
    {
      checkpoint_id: checkpoint.checkpointId,
      change,
      name: checkpoint.name ?? `Checkpoint ${checkpoint.checkpointId}`,
      status: checkpoint.status,
      why: checkpoint.why,
      recommendation: checkpoint.recommendation,
    },
  ];
};

const needsAction = (practices: ReadonlyArray<JsonObject>): boolean =>
  Arr.some(
    practices,
    (practice) => practice["status"] === "fail" || practice["status"] === "partial",
  );

/** The update of a correction inside one methodology version. */
const correctedUpdate = (current: EvaluatedScan, ids: ReadonlySet<unknown>): JsonObject => {
  const practices = Arr.flatMap(current.checkpoints, (checkpoint) =>
    ids.has(checkpoint.checkpointId) ? projectPractice(checkpoint, "revised") : [],
  );
  return {
    action_required: needsAction(practices),
    from_version: current.methodologyVersion,
    to_version: current.methodologyVersion,
    practices,
    retired_checkpoint_ids: [],
  };
};

const standardsUpdate = (baseline: EvaluatedScan, current: EvaluatedScan): JsonObject => {
  const declared = updatesBetween(baseline.methodologyVersion, current.methodologyVersion);
  const currentById = new Map<string, EvaluatedCheckpoint>();
  for (const checkpoint of current.checkpoints) {
    currentById.set(checkpoint.checkpointId, checkpoint);
  }
  const baselineIds = new Set(checkpointIds(baseline));
  const introduced = Arr.isReadonlyArrayEmpty(declared.introduced)
    ? Arr.filter(checkpointIds(current), (id) => !baselineIds.has(id))
    : declared.introduced;
  const practices = [
    ...Arr.flatMap(introduced, (id) => projectPractice(currentById.get(id), "introduced")),
    ...Arr.flatMap(declared.revised, (id) => projectPractice(currentById.get(id), "revised")),
  ];
  return {
    action_required: needsAction(practices),
    from_version: baseline.methodologyVersion,
    to_version: current.methodologyVersion,
    practices,
    retired_checkpoint_ids: declared.retired,
  };
};

const failure = (
  policy: EvaluatedPolicy,
  baseline: EvaluatedScan,
  current: EvaluatedScan,
  evaluatedAt: number,
  extra: JsonObject,
): Evaluation => ({
  conclusion: "error",
  severity: "critical",
  methodologyChanged: false,
  result: {
    ...baseResult(policy, baseline, current, evaluatedAt),
    comparison: "scan_failed",
    ...extra,
    conclusion: "error",
    severity: "critical",
    methodology_changed: false,
    changes: [],
    violations: [],
  },
});

/** The neutral result of a scan with other rules than the baseline. */
const reviewNeeded = (
  policy: EvaluatedPolicy,
  baseline: EvaluatedScan,
  current: EvaluatedScan,
  evaluatedAt: number,
  update: JsonObject,
  changed: ReadonlyArray<JsonObject> = [],
): Evaluation => {
  const severity = update["action_required"] === true ? "warning" : "info";
  return {
    conclusion: "neutral",
    severity,
    methodologyChanged: true,
    result: {
      ...baseResult(policy, baseline, current, evaluatedAt),
      comparison: "methodology_changed",
      conclusion: "neutral",
      severity,
      methodology_changed: true,
      standards_update: update,
      changes: changed,
      violations: [],
    },
  };
};

/**
 * The required checks that lost their level after a correction of their rule.
 * The rule can be the cause, so they are no evidence of a worse site. A check
 * that was below its minimum in the baseline does not count.
 */
const lostToCorrection = (
  violations: ReadonlyArray<JsonObject>,
  corrected: ReadonlySet<unknown>,
  baseline: ReadonlyMap<string, string>,
): ReadonlySet<unknown> =>
  new Set(
    Arr.flatMap(violations, (item) => {
      const id = item["checkpoint_id"];
      return typeof id === "string" &&
        item["excepted"] !== true &&
        corrected.has(id) &&
        rank(baseline.get(id)) >= rank(item["minimum_status"])
        ? [id]
        : [];
    }),
  );

/** The checkpoints whose rule differs between two scans of one methodology version. */
const correctedChecks = (baseline: EvaluatedScan, current: EvaluatedScan): ReadonlySet<unknown> =>
  checkpointsCorrectedBetween(
    current.methodologyVersion,
    baseline.ruleRevision ?? firstRuleRevision,
    current.ruleRevision ?? firstRuleRevision,
  );

const scoreDelta = (
  baseline: EvaluatedScan,
  current: EvaluatedScan,
  profile: string,
): number | null => {
  const before = profileScore(baseline, profile);
  const after = profileScore(current, profile);
  return isInteger(before) && isInteger(after) ? after - before : null;
};

const comparable = (
  policy: EvaluatedPolicy,
  baseline: EvaluatedScan,
  current: EvaluatedScan,
  evaluatedAt: number,
): Evaluation => {
  const baselineStatuses = statusById(baseline);
  const currentStatuses = statusById(current);
  const allChanges = changes(baselineStatuses, currentStatuses);
  const belowMinimum = Arr.flatMap(policy.requiredChecks, (requirement) => {
    const found = violation(requirement, currentStatuses, policy.exceptions, evaluatedAt);
    return found === null ? [] : [found];
  });
  const corrected = correctedChecks(baseline, current);
  const lost = lostToCorrection(belowMinimum, corrected, baselineStatuses);
  const violations = Arr.filter(belowMinimum, (item) => !lost.has(item["checkpoint_id"]));
  const unsuppressed = Arr.filter(violations, (item) => item["excepted"] !== true);
  const exceptedIds = new Set(
    Arr.map(
      Arr.filter(violations, (item) => item["excepted"] === true),
      (item) => item["checkpoint_id"],
    ),
  );
  if (lost.size > 0 && Arr.isReadonlyArrayEmpty(unsuppressed)) {
    return reviewNeeded(
      policy,
      baseline,
      current,
      evaluatedAt,
      correctedUpdate(current, lost),
      allChanges,
    );
  }
  const unsuppressedChanges = Arr.filter(
    allChanges,
    ({ checkpoint_id: id }) => !exceptedIds.has(id) && !corrected.has(id),
  );
  const delta = scoreDelta(baseline, current, policy.profile);
  // A corrected check with another status also moves the score. The score then says nothing about the site.
  const scoreMoved = Arr.some(allChanges, ({ checkpoint_id: id }) => corrected.has(id));
  const severity = severityOf(unsuppressed, unsuppressedChanges, scoreMoved ? null : delta);
  const conclusion = Arr.isReadonlyArrayEmpty(unsuppressed) ? "success" : "failure";
  return {
    conclusion,
    severity,
    methodologyChanged: false,
    result: {
      ...baseResult(policy, baseline, current, evaluatedAt),
      comparison: "comparable",
      conclusion,
      severity,
      methodology_changed: false,
      profile_delta: delta,
      ...(lost.size > 0 ? { standards_update: correctedUpdate(current, lost) } : {}),
      changes: allChanges,
      violations,
    },
  };
};

/**
 * Evaluates the current scan against the baseline of the policy at
 * `evaluatedAt` (milliseconds). Port of `evaluate/4`.
 */
export const evaluate = (
  policy: EvaluatedPolicy,
  baseline: EvaluatedScan,
  current: EvaluatedScan,
  evaluatedAt: number,
): Evaluation => {
  if (current.status === "failed") {
    return failure(policy, baseline, current, evaluatedAt, {});
  }
  if (
    profileScore(baseline, policy.profile) === null ||
    profileScore(current, policy.profile) === null
  ) {
    return failure(policy, baseline, current, evaluatedAt, { reason: "score_unavailable" });
  }
  if (baseline.methodologyVersion !== current.methodologyVersion) {
    return reviewNeeded(policy, baseline, current, evaluatedAt, standardsUpdate(baseline, current));
  }
  return comparable(policy, baseline, current, evaluatedAt);
};
