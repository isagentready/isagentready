import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { CompositionCategory, SideResult } from "../src/compare-model.ts";

describe("the compare model", () => {
  const category: CompositionCategory = {
    id: "interaction",
    step: "act",
    label: "Interaction",
    weight: 15,
    state: "scored",
    unavailable_reason: null,
    percentage: 100,
    grade: "A",
    share: 17.6,
    points_lost: 0,
  };

  it("accepts a percentage from 0 to 100 only", () => {
    expect(Schema.is(CompositionCategory)(category)).toBe(true);
    expect(Schema.is(CompositionCategory)({ ...category, percentage: 101 })).toBe(false);
    expect(Schema.is(CompositionCategory)({ ...category, percentage: -1 })).toBe(false);
  });

  it("accepts a scan id in the UUID format only", () => {
    const side = {
      domain: "site.example",
      score: 90,
      grade: "A",
      methodologyVersion: "2027-01",
      waf: null,
      segments: [],
      stages: [],
    };
    const valid = (scanId: string): boolean => Schema.is(SideResult)({ ...side, scanId });
    expect(valid("0f8fad5b-d9cb-469f-a165-70867728950e")).toBe(true);
    expect(valid("/nl/methodology")).toBe(false);
    expect(valid("../../methodology")).toBe(false);
    expect(valid("0f8fad5b-d9cb-469f-a165-70867728950e#x")).toBe(false);
  });
});
