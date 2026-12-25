import { describe, expect, it } from "@effect/vitest";
import { methodology202701, version202701 } from "../src/methodology-2027-01.ts";
import {
  headlineSpecOf,
  headlineVersions,
  isHeadlineVersion,
  versionGeneration,
} from "../src/version-generation.ts";

describe("versionGeneration", () => {
  it("lists 2027-01 in headlineVersions", () => {
    expect(headlineVersions).toEqual([version202701]);
  });

  it("returns headline generation and spec for 2027-01", () => {
    expect(versionGeneration(methodology202701)).toEqual({
      _tag: "headline",
      spec: version202701,
    });
    expect(headlineSpecOf(methodology202701)).toBe(version202701);
    expect(isHeadlineVersion(methodology202701)).toBe(true);
  });

  it("returns legacy generation for Elixir versions, null, undefined, and unknown strings", () => {
    for (const version of ["2026-10-30", "legacy", "", null, undefined]) {
      expect(versionGeneration(version)).toEqual({ _tag: "legacy" });
      expect(headlineSpecOf(version)).toBeUndefined();
      expect(isHeadlineVersion(version)).toBe(false);
    }
  });
});
