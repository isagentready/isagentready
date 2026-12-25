/**
 * The readiness profiles that a monitoring policy can follow. Port of
 * `Isagentready.Monitoring.PolicyProfiles`. The scanner profiles and the
 * checkpoint metadata come from `@isagentready/scanner/methodology`.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import {
  checkpoints,
  isStableCheckpoint,
  isStableEvidenceTier,
  type Profile,
  profileLabel,
  profiles,
  scannerCheckpointIds,
  storedProfile,
} from "@isagentready/scanner/methodology";
import type { CheckpointRole } from "@isagentready/scanner/headline-scoring";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import { isHeadlineVersion } from "@isagentready/scanner/version-generation";
import { fieldOf, isInteger } from "./Values.ts";

export const STABLE_CORE = "stable_core";

/** The stored score values of a scan that a profile reads. */
export interface ScoredScan {
  readonly overallScore: number | null;
  /** The `score_components` of the scan document. */
  readonly scoreComponents: unknown;
  /** The `profile_results` of the scan document. */
  readonly profileResults: unknown;
}

/** The policy profile names. Port of `names/0`. */
export const profileNames = (): ReadonlyArray<string> => [STABLE_CORE, ...profiles];

const scannerProfile = (name: string): Profile | undefined =>
  Option.getOrUndefined(Arr.findFirst(profiles, (profile) => profile === name));

/** The public label of a policy profile. Port of `label/1`. */
export const policyProfileLabel = (name: string): string => {
  if (name === STABLE_CORE) {
    return "Overall stable-core score";
  }
  const profile = scannerProfile(name);
  return profile === undefined ? name : profileLabel(profile);
};

const integerOr = (value: unknown, fallback: unknown): number | null => {
  if (isInteger(value)) {
    return value;
  }
  return isInteger(fallback) ? fallback : null;
};

/** The stored score that a policy profile selects. Port of `stored_score/2`. */
export const storedScore = (scan: ScoredScan, name: string): number | null => {
  if (name === STABLE_CORE) {
    return integerOr(
      fieldOf(fieldOf(scan.scoreComponents, STABLE_CORE), "score"),
      scan.overallScore,
    );
  }
  const profile = scannerProfile(name);
  return profile === undefined
    ? null
    : integerOr(fieldOf(storedProfile(scan.profileResults, profile), "score"), null);
};

/** The checkpoint ids of the roles of `2027-01`. */
const ids202701 = (roles: ReadonlyArray<CheckpointRole>): ReadonlySet<string> =>
  new Set(
    Arr.flatMap(version202701.checkpoints, ({ id, role }) =>
      Arr.contains(roles, role) ? [id] : [],
    ),
  );

/**
 * The checkpoint ids of each profile of `2027-01`. It has no
 * `agentic_commerce`. The overall score takes the checks that give the
 * score, the access gate and the hygiene checks. An owner can want an alert
 * when HTTPS fails, also when that does not change the score.
 */
const members202701: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ...Arr.map(Rec.toEntries(version202701.profiles), ([name, ids]) => [name, new Set(ids)] as const),
  [STABLE_CORE, ids202701(["headline", "gate", "hygiene"])] as const,
]);

const hygiene202701 = ids202701(["hygiene"]);

/**
 * True when a policy of the profile can require the checkpoint. Port of
 * `stable_checkpoint?/2`. The methodology of the baseline gives the members
 * of a profile: a check without a result in later scans always fails.
 */
export const isStablePolicyCheckpoint = (
  id: unknown,
  name: string,
  methodologyVersion: string | null,
): boolean => {
  if (isHeadlineVersion(methodologyVersion)) {
    return typeof id === "string" && members202701.get(name)?.has(id) === true;
  }
  if (name !== STABLE_CORE) {
    return isStableCheckpoint(id, name);
  }
  if (typeof id !== "string" || !Arr.contains(scannerCheckpointIds(), id)) {
    return false;
  }
  const metadata = checkpoints().get(id);
  return (
    metadata !== undefined &&
    metadata.score_role === "core" &&
    isStableEvidenceTier(metadata.evidence_tier)
  );
};

/** True when a new policy selects the check by default. A hygiene check of `2027-01` does not change the score. */
export const isDefaultPolicyCheckpoint = (id: string, methodologyVersion: string | null): boolean =>
  !isHeadlineVersion(methodologyVersion) || !hygiene202701.has(id);

/**
 * True when the profile applies to the scan. Port of `applicable?/2`. A scan
 * under `2027-01` stores a `state` for each profile, not `applicable`.
 */
export const isProfileApplicable = (scan: ScoredScan, name: string): boolean => {
  if (name === STABLE_CORE) {
    return storedScore(scan, STABLE_CORE) !== null;
  }
  const profile = scannerProfile(name);
  if (profile === undefined) {
    return false;
  }
  const stored = storedProfile(scan.profileResults, profile);
  return fieldOf(stored, "applicable") === true || fieldOf(stored, "state") === "scored";
};
