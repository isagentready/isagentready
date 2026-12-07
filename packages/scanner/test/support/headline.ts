/**
 * Evidence builders for the scoring of methodology `2027-01`: a complete set
 * of checker results with one entry per expected checkpoint, and a seeded
 * generator for the property tests.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import { checkpointTotals } from "../../src/checkpoint.ts";
import { evidenceCategories, type VersionCheckpoint } from "../../src/headline-scoring.ts";
import { version202701 } from "../../src/methodology-2027-01.ts";

interface EvidenceCheckpoint {
  readonly id: string;
  readonly status: "pass" | "partial" | "fail" | "skip";
  readonly score: number;
  readonly max_score: number;
  readonly reason_code: string | null;
}

interface EvidenceCategory {
  readonly [key: string]: unknown;
  readonly category: string;
  readonly score: number;
  readonly max_score: number;
  readonly checkpoints: ReadonlyArray<EvidenceCheckpoint>;
}

export const pass = (id: string, maximum = 10): EvidenceCheckpoint => ({
  id,
  status: "pass",
  score: maximum,
  max_score: maximum,
  reason_code: null,
});

export const fail = (id: string, maximum = 10, reason = "x_failed"): EvidenceCheckpoint => ({
  id,
  status: "fail",
  score: 0,
  max_score: maximum,
  reason_code: reason,
});

export const partial = (id: string, score: number, maximum: number): EvidenceCheckpoint => ({
  id,
  status: "partial",
  score,
  max_score: maximum,
  reason_code: "x_partial",
});

export const skip = (id: string, reason: string | null = null): EvidenceCheckpoint => ({
  id,
  status: "skip",
  score: 0,
  max_score: 0,
  reason_code: reason,
});

export const notMeasured = (id: string): EvidenceCheckpoint => skip(id, "not_measured_timeout");

const scoredCheckpoints: ReadonlyArray<VersionCheckpoint> = Arr.filter(
  version202701.checkpoints,
  (checkpoint) => checkpoint.evidence !== "training_exposure",
);

/**
 * Complete evidence of `2027-01`: each checkpoint passes, except the
 * overrides. A checkpoint id mapped to `undefined` is left out.
 */
export const evidence = (
  overrides: Readonly<Record<string, EvidenceCheckpoint | undefined>> = {},
): ReadonlyArray<EvidenceCategory> =>
  Arr.map(evidenceCategories, (category) => {
    const checkpoints = Arr.flatMap(scoredCheckpoints, (checkpoint) => {
      if (checkpoint.evidence !== category) {
        return [];
      }
      if (checkpoint.id in overrides) {
        const override = overrides[checkpoint.id];
        return override === undefined ? [] : [override];
      }
      return [pass(checkpoint.id)];
    });
    return { category, ...checkpointTotals(checkpoints), checkpoints };
  });

/** Every checkpoint id of the evidence. */
export const evidenceIds: ReadonlyArray<string> = Arr.map(
  scoredCheckpoints,
  (checkpoint) => checkpoint.id,
);

/** A seeded generator (mulberry32), so a failed property names its seed. */
export const seeded = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

/** A random checkpoint result. The gate never fails, so the scan has a headline. */
export const randomCheckpoint = (id: string, random: () => number): EvidenceCheckpoint => {
  const roll = random();
  const maximum = 1 + Math.floor(random() * 25);
  if (id === "1.8") {
    return pass(id, maximum);
  }
  if (roll < 0.35) {
    return pass(id, maximum);
  }
  if (roll < 0.6) {
    return fail(id, maximum);
  }
  if (roll < 0.85) {
    return partial(id, Math.floor(random() * maximum), maximum);
  }
  return roll < 0.95 ? skip(id) : notMeasured(id);
};

export const randomEvidence = (random: () => number): ReadonlyArray<EvidenceCategory> =>
  evidence(Rec.fromEntries(Arr.map(evidenceIds, (id) => [id, randomCheckpoint(id, random)])));

export const randomSurfaces = (random: () => number): ReadonlyArray<string> =>
  Arr.filter(
    ["website", "api", "auth", "mcp"],
    (surface) => surface === "website" || random() < 0.4,
  );
