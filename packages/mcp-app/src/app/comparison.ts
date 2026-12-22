/**
 * The comparison that the app view shows, read from the result of
 * `compare_websites`. Each number is a field of the result. This module
 * computes no gap and no difference.
 */
import type { ToolResult } from "../bridge.ts";
import { type Fields, fieldsOf, integerOf, isFields, listOf, stringOf } from "../values.ts";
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
type Obstacle = "methodology" | "score" | "checks";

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
  | Failure;

const siteOf = (value: unknown): ComparedSite | null => {
  const site = fieldsOf(value);
  const domain = stringOf(site["domain"]);
  const score = integerOf(site["overall_score"]);
  const grade = stringOf(site["letter_grade"]);
  return domain === null
    ? null
    : {
        domain,
        score: score === null || grade === null ? null : { value: score, grade },
        methodology: stringOf(site["methodology_version"]),
      };
};

const areaOf = (value: Fields): ReadonlyArray<AreaDelta> => {
  const id = stringOf(value["id"]);
  const left = integerOf(value["left"]);
  const right = integerOf(value["right"]);
  const delta = integerOf(value["delta"]);
  return id === null || left === null || right === null || delta === null
    ? []
    : [{ id, left, right, delta }];
};

const OBSTACLES: Readonly<Record<string, Obstacle>> = {
  score_unavailable: "score",
  evidence_unavailable: "checks",
};

const WINNERS = ["left", "right", "tie"] as const;

/** `null`: the answer lacks a part of a comparison. */
const comparisonOf = (content: Fields): Comparison | null => {
  const left = siteOf(content["left"]);
  const right = siteOf(content["right"]);
  if (left === null || right === null) {
    return null;
  }
  if (content["comparable"] === false) {
    const obstacle = OBSTACLES[stringOf(content["reason"]) ?? ""] ?? "methodology";
    return { left, right, comparable: false, obstacle };
  }
  const winner = WINNERS.find((side) => side === content["winner"]);
  const gap = integerOf(content["score_gap"]);
  return content["comparable"] !== true || winner === undefined || gap === null
    ? null
    : {
        left,
        right,
        comparable: true,
        winner,
        gap,
        areas: listOf(content["category_deltas"])
          .filter(isFields)
          .flatMap(areaOf)
          .toSorted((before, after) => Math.abs(after.delta) - Math.abs(before.delta)),
      };
};

const sideOf = (value: unknown): SideState => {
  const status = fieldsOf(value)["status"];
  return status === "completed" ? "ready" : status === "failed" ? "failed" : "running";
};

/** The result of `compare_websites`. */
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
