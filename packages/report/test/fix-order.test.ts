import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { byExactImpact, byGain, byShownGain } from "../src/next/fix-order.ts";

interface TestIssue {
  readonly checkpoint_id: string;
  readonly potential_gain: number;
  readonly score_impact: {
    readonly score_before: number;
    readonly score_after: number;
    readonly score_delta: number;
    readonly exact_score_delta: number;
  } | null;
}

const issue = (
  checkpoint_id: string,
  potential_gain: number,
  impact: { readonly delta: number; readonly exact: number } | null = null,
): TestIssue => ({
  checkpoint_id,
  potential_gain,
  score_impact:
    impact === null
      ? null
      : {
          score_before: 60,
          score_after: 60 + impact.delta,
          score_delta: impact.delta,
          exact_score_delta: impact.exact,
        },
});

const idsOf = (issues: ReadonlyArray<TestIssue>): ReadonlyArray<string> =>
  Arr.map(issues, (entry) => entry.checkpoint_id);

describe("fix-order comparators", () => {
  it("byGain orders by potential_gain descending, then checkpoint_id ascending, ignoring score_impact", () => {
    const input = [
      issue("ia.zeta", 10, { delta: 20, exact: 20 }),
      issue("ia.alpha", 10, null),
      issue("ia.beta", 20, { delta: 1, exact: 1 }),
      issue("ia.gamma", 5, { delta: 30, exact: 30 }),
    ];

    expect(idsOf(Arr.sort(input, byGain))).toEqual(["ia.beta", "ia.alpha", "ia.zeta", "ia.gamma"]);
  });

  it("byExactImpact orders by exact_score_delta descending, then potential_gain descending, then checkpoint_id ascending", () => {
    const input = [
      issue("ia.zeta", 15, { delta: 4, exact: 4.1 }),
      issue("ia.beta", 10, { delta: 4, exact: 4.6 }),
      issue("ia.null-high", 20, null),
      issue("ia.zero-low", 5, { delta: 0, exact: 0 }),
      issue("ia.alpha", 15, { delta: 4, exact: 4.1 }),
    ];

    expect(idsOf(Arr.sort(input, byExactImpact))).toEqual([
      "ia.beta",
      "ia.alpha",
      "ia.zeta",
      "ia.null-high",
      "ia.zero-low",
    ]);
  });

  it("byShownGain orders by non-negative score_delta descending, then potential_gain descending, then checkpoint_id ascending", () => {
    const input = [
      issue("ia.higher-exact-lower-points", 10, { delta: 4, exact: 4.9 }),
      issue("ia.same-shown-higher-points", 20, { delta: 4, exact: 4.1 }),
      issue("ia.same-shown-tie-b", 10, { delta: 4, exact: 4.2 }),
      issue("ia.same-shown-tie-a", 10, { delta: 4, exact: 4.0 }),
      issue("ia.null-impact", 15, null),
      issue("ia.negative-impact", 25, { delta: -2, exact: 0 }),
    ];

    expect(idsOf(Arr.sort(input, byShownGain))).toEqual([
      "ia.same-shown-higher-points",
      "ia.higher-exact-lower-points",
      "ia.same-shown-tie-a",
      "ia.same-shown-tie-b",
      "ia.negative-impact",
      "ia.null-impact",
    ]);
  });
});
