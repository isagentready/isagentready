/**
 * The recent scans that can become the starting point of a policy, with
 * the checks that an owner can select. Port of
 * `Isagentready.Monitoring.RecommendedBaseline`. The page translates the
 * checkpoint names and the category ids.
 */
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import { Monitoring } from "@isagentready/db/Monitoring";
import type { ScanRow } from "@isagentready/db/Rows";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { Scanning } from "@isagentready/db/Scanning";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import type { NotFound } from "./Errors.ts";
import type { EvaluatedCheckpoint } from "./Evaluator.ts";
import {
  isDefaultPolicyCheckpoint,
  isStablePolicyCheckpoint,
  STABLE_CORE,
} from "./PolicyProfiles.ts";
import { loadScanEvidence } from "./ScanEvidence.ts";

const CANDIDATE_LIMIT = 20;
const OLD_SCAN_MS = 30 * 86_400_000;

/** One check that a policy can require. */
export interface CheckOption {
  readonly id: string;
  readonly name: string | null;
  readonly category: string | null;
  readonly minimumStatus: string;
  readonly selected: boolean;
  readonly eligible: boolean;
}

/** One possible starting point. */
export interface Recommendation {
  readonly scan: ScanRow;
  readonly profile: string;
  /** True for a scan older than 30 days. */
  readonly stale: boolean;
  readonly checks: ReadonlyArray<CheckOption>;
}

const sortValue = (part: string | undefined): number =>
  part !== undefined && /^\d+$/.test(part) ? Number(part) : 1_000_000;

const sign = (value: number): -1 | 0 | 1 => (value < 0 ? -1 : value > 0 ? 1 : 0);

const compareChecks = (left: CheckOption, right: CheckOption): -1 | 0 | 1 => {
  const [leftMajor, leftMinor] = Str.split(".")(left.id);
  const [rightMajor, rightMinor] = Str.split(".")(right.id);
  return (
    sign(sortValue(leftMajor) - sortValue(rightMajor)) ||
    sign(sortValue(leftMinor) - sortValue(rightMinor)) ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
};

/** The selectable checks of a scan. Port of `check_options/1`. */
export const checkOptions = (
  checkpoints: ReadonlyArray<EvaluatedCheckpoint>,
  methodologyVersion: string | null,
): ReadonlyArray<CheckOption> =>
  Arr.sort(
    Arr.flatMap(checkpoints, (checkpoint) => {
      const visible =
        (checkpoint.status === "pass" ||
          checkpoint.status === "partial" ||
          checkpoint.status === "fail") &&
        isStablePolicyCheckpoint(checkpoint.checkpointId, STABLE_CORE, methodologyVersion);
      const selectable = checkpoint.status === "pass" || checkpoint.status === "partial";
      return visible
        ? [
            {
              id: checkpoint.checkpointId,
              name: checkpoint.name,
              category: checkpoint.category ?? null,
              minimumStatus: checkpoint.status,
              selected:
                selectable &&
                isDefaultPolicyCheckpoint(checkpoint.checkpointId, methodologyVersion),
              eligible: selectable,
            },
          ]
        : [];
    }),
    compareChecks,
  );

/** The newest starting points of a website, newest first. Port of `eligible/2`. */
export const eligibleBaselines = (
  websiteId: string,
): Effect.Effect<
  ReadonlyArray<Recommendation>,
  QueryError | NotFound | ScanDocumentError,
  Monitoring | Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const now = yield* Clock.currentTimeMillis;
    const scans = yield* monitoring.baselineCandidates(
      websiteId,
      currentMethodologyVersion,
      CANDIDATE_LIMIT,
    );
    return yield* Effect.forEach(
      Arr.filter(scans, (scan) => scan.completed_at !== null),
      (scan) =>
        Effect.map(loadScanEvidence(scan.id), (evidence): Recommendation => ({
          scan,
          profile: STABLE_CORE,
          stale: now - (scan.completed_at ?? now) > OLD_SCAN_MS,
          checks: checkOptions(evidence.checkpoints, evidence.methodologyVersion),
        })),
    );
  });
