/**
 * The comparison that the app view shows, read from the result of
 * `compare_websites` or `get_comparison_results`. Each number is a field of
 * the result. This module computes no gap and no difference.
 */
import type { ToolResult } from "../bridge.ts";
import { type Fields, fieldsOf, integerOf, listOf, stringOf } from "../values.ts";
import { isSameSite } from "./address.ts";
import { type Failure, failureOf, noAnswer, type Report } from "./report.ts";
import type { Site } from "./state.ts";

export interface ComparedSite {
  readonly domain: string;
  readonly score: Report["score"];
  readonly methodology: string | null;
}

/** The score of both sites in one area, as whole percentages. */
interface AreaDelta {
  readonly id: string;
  readonly left: number;
  readonly right: number;
  /** The score of the right site minus the one of the left site. */
  readonly delta: number;
}

/** Why the server compares no numbers. */
type Obstacle = "methodology" | "version" | "score" | "checks";

export type Comparison = {
  readonly left: ComparedSite;
  readonly right: ComparedSite;
} & (
  | {
      readonly comparable: true;
      readonly winner: "left" | "right" | "tie";
      readonly gap: number;
      /** The largest difference comes first. */
      readonly areas: ReadonlyArray<AreaDelta>;
    }
  | { readonly comparable: false; readonly obstacle: Obstacle }
);

/** The scan of each site while the comparison waits. */
export type SideState = "running" | "ready" | "failed";
export type Sides = { readonly left: SideState; readonly right: SideState };

type CompareResult =
  | { readonly kind: "ready"; readonly comparison: Comparison }
  | { readonly kind: "running"; readonly sides: Sides }
  | { readonly kind: "not_found"; readonly sides: Sides }
  | Failure;

/** `null`: the server tells that the site has no score. `undefined`: the answer lacks the score or its grade. */
const scoreOf = (site: Fields): Report["score"] | undefined => {
  const value = integerOf(site["overall_score"]);
  const grade = stringOf(site["letter_grade"]);
  if (value !== null && grade !== null) {
    return { value, grade };
  }
  return site["overall_score"] === null ? null : undefined;
};

const siteOf = (value: unknown): ComparedSite | null => {
  const site = fieldsOf(value);
  const domain = stringOf(site["domain"]);
  const score = scoreOf(site);
  return domain === null || score === undefined
    ? null
    : { domain, score, methodology: stringOf(site["methodology_version"]) };
};

const areaOf = (item: unknown): ReadonlyArray<AreaDelta> => {
  const value = fieldsOf(item);
  const id = stringOf(value["id"]);
  const left = integerOf(value["left"]);
  const right = integerOf(value["right"]);
  const delta = integerOf(value["delta"]);
  return id === null || left === null || right === null || delta === null
    ? []
    : [{ id, left, right, delta }];
};

/** The reasons of the server. An unknown reason is no usable answer. */
const OBSTACLES: Readonly<Record<string, Obstacle>> = {
  methodology_changed: "methodology",
  methodology_unavailable: "version",
  score_unavailable: "score",
  evidence_unavailable: "checks",
};

const WINNERS = ["left", "right", "tie"] as const;

type Pair = { readonly left: ComparedSite; readonly right: ComparedSite };

/** Whether each area is valid and comes one time. Only the server knows which areas a methodology has. */
const isUsable = (areas: ReadonlyArray<AreaDelta>, count: number): boolean =>
  count > 0 && areas.length === count && new Set(areas.map(({ id }) => id)).size === count;

/** The numbers of a comparison. `null`: the answer lacks a part of them, or has no usable part. */
const numbersOf = (pair: Pair, content: Fields): Comparison | null => {
  const winner = WINNERS.find((side) => side === content["winner"]);
  const gap = integerOf(content["score_gap"]);
  const deltas = listOf(content["category_deltas"]);
  const areas = deltas.flatMap(areaOf);
  const isComplete =
    pair.left.score !== null && pair.right.score !== null && isUsable(areas, deltas.length);
  return winner === undefined || gap === null || !isComplete
    ? null
    : {
        ...pair,
        comparable: true,
        winner,
        gap,
        areas: areas.toSorted((before, after) => Math.abs(after.delta) - Math.abs(before.delta)),
      };
};

/** `null`: the answer lacks a part of a comparison. */
const comparisonOf = (content: Fields): Comparison | null => {
  const left = siteOf(content["left"]);
  const right = siteOf(content["right"]);
  if (left === null || right === null) {
    return null;
  }
  if (content["comparable"] === true) {
    return numbersOf({ left, right }, content);
  }
  if (content["comparable"] !== false) {
    return null;
  }
  const obstacle = OBSTACLES[stringOf(content["reason"]) ?? ""];
  return obstacle === undefined ? null : { left, right, comparable: false, obstacle };
};

const sideOf = (value: unknown): SideState => {
  const status = fieldsOf(value)["status"];
  return status === "completed"
    ? "ready"
    : status === "running" || status === "pending"
      ? "running"
      : "failed";
};

/** The result of `compare_websites` or `get_comparison_results`. */
const compareResultOf = (result: ToolResult): CompareResult => {
  if (result.isError) {
    return failureOf(result);
  }
  const content = fieldsOf(result.structuredContent);
  if (content["state"] === "running") {
    return {
      kind: "running",
      sides: { left: sideOf(content["left"]), right: sideOf(content["right"]) },
    };
  }
  if (content["state"] === "not_found") {
    return {
      kind: "not_found",
      sides: { left: sideOf(content["left"]), right: sideOf(content["right"]) },
    };
  }
  const comparison = content["state"] === "ready" ? comparisonOf(content) : null;
  return comparison === null ? noAnswer : { kind: "ready", comparison };
};

/** The result for these two sites. A result of other sites is no answer. */
export const compareResultFor = (
  sites: { readonly left: Site; readonly right: Site },
  result: ToolResult,
): CompareResult => {
  const content = fieldsOf(result.structuredContent);
  const isOther = (["left", "right"] as const).some((side) => {
    const answered = stringOf(fieldsOf(content[side])["domain"]);
    return answered !== null && !isSameSite(sites[side].domain, answered);
  });
  return isOther ? noAnswer : compareResultOf(result);
};
