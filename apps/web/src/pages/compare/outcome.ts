import type {
  CheckpointPair,
  CheckpointSide,
  CompareResult,
  ProfileState,
  SideResult,
} from "@isagentready/rankings-page/compare-model";
import { latestPath, snapshotPath } from "../scan/paths.ts";

/** Which side has the higher number: `none` when a number is missing. */
export type Outcome = "a" | "b" | "tie" | "none";

const signs: Readonly<Record<string, Outcome>> = { "1": "a", "-1": "b", "0": "tie" };

export const outcome = (a: number | null, b: number | null): Outcome =>
  a === null || b === null ? "none" : (signs[String(Math.sign(a - b))] ?? "tie");

/** The score of a side; a comparable view always has one. */
export const points = (side: SideResult): number => side.score ?? 0;

export const scoreLead = (view: CompareResult): Outcome => outcome(points(view.a), points(view.b));

export const profileScore = (state: ProfileState): number | null =>
  state.kind === "score" ? state.score : null;

const statusShares: Readonly<Partial<Record<CheckpointSide["status"], number>>> = {
  pass: 1,
  partial: 0.5,
  fail: 0,
};

/** The part of the points that a checkpoint earned, or `null` when it was not measured. */
const earnedShare = (side: CheckpointSide | null): number | null => {
  const share = side === null ? undefined : statusShares[side.status];
  if (side === null || share === undefined) return null;
  return side.score === null || side.maxScore === null || side.maxScore === 0
    ? share
    : side.score / side.maxScore;
};

export const checkpointEdge = (pair: CheckpointPair): Outcome =>
  outcome(earnedShare(pair.a), earnedShare(pair.b));

/** A comparison of methodology 2027-01 has headline outcomes on both sides. */
export const isHeadline = (view: CompareResult): boolean =>
  view.a.outcome !== undefined && view.b.outcome !== undefined;

/**
 * The report of the compared scan. A later scan of the site does not change it. A side without
 * the id of its scan links to the latest report.
 */
export const reportPath = (locale: string, side: SideResult): string => {
  const domain = encodeURIComponent(side.domain);
  return side.scanId === undefined
    ? latestPath(locale, domain)
    : snapshotPath(locale, domain, side.scanId);
};

export const comparePath = (locale: string, a: string, b: string): string =>
  `/${locale}/compare/${encodeURIComponent(a)}/${encodeURIComponent(b)}`;
