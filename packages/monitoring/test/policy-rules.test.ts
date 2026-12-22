/** The refusals of a policy request and the profiles that a policy can follow. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { profiles } from "@isagentready/scanner/methodology";
import type { EvaluatedScan } from "../src/Evaluator.ts";
import { decodePolicyParams, type PolicyParams, validatePolicy } from "../src/PolicyInput.ts";
import {
  isProfileApplicable,
  isStablePolicyCheckpoint,
  policyProfileLabel,
  profileNames,
  storedScore,
} from "../src/PolicyProfiles.ts";
import { isoMicros } from "../src/Values.ts";
import { DAY } from "./fixtures.ts";

const NOW = 1_786_622_400_000;

const evidence: EvaluatedScan = {
  id: "baseline",
  status: "completed",
  methodologyVersion: "2026-10-30",
  overallScore: 80,
  scoreComponents: { stable_core: { score: 80 } },
  profileResults: {},
  checkpoints: [],
};

const site = { websiteId: "web", status: "verified", ownershipExpiresAt: NOW + DAY };
const baseline = { websiteId: "web", status: "completed" as const, evidence };

const params: PolicyParams = {
  request_id: "9c1d2e3f-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
  schema_version: "1",
  profile: "stable_core",
  baseline_scan_id: "baseline",
  required_checks: [{ id: "1.1", minimum_status: "pass" }],
};

const problems = (input: Partial<Parameters<typeof validatePolicy>[0]>) => {
  const result = validatePolicy({ params, site, baseline, now: NOW, ...input });
  return result.ok ? [] : Arr.map(result.problems, (item) => `${item.field}:${item.code}`);
};

describe("Policy refusals", () => {
  it("needs a completed baseline of the same website with a methodology and a score", () => {
    expect(problems({})).toEqual([]);
    expect(problems({ baseline: { ...baseline, websiteId: "other" } })).toEqual([
      "baseline_scan_id:wrong_website",
    ]);
    expect(problems({ baseline: { ...baseline, status: "failed" } })).toEqual([
      "baseline_scan_id:not_completed",
    ]);
    expect(
      problems({ baseline: { ...baseline, evidence: { ...evidence, methodologyVersion: null } } }),
    ).toEqual(["baseline_scan_id:missing_methodology"]);
    const unscored = { ...evidence, overallScore: null, scoreComponents: null };
    expect(problems({ baseline: { ...baseline, evidence: unscored } })).toEqual([
      "profile:profile_not_applicable",
    ]);
  });

  it("needs a verified site with an ownership date", () => {
    const refused = ["monitored_site_id:ownership_not_verified"];
    expect(problems({ site: { ...site, status: "paused" } })).toEqual(refused);
    expect(problems({ site: { ...site, ownershipExpiresAt: null } })).toEqual(refused);
  });

  it("refuses a request id with text around the UUID", () => {
    for (const id of [`x${params.request_id}`, `${params.request_id}x`]) {
      expect(problems({ params: { ...params, request_id: id } })).toEqual(["request_id:invalid"]);
    }
    const upper = Str.toUpperCase(params.request_id);
    expect(problems({ params: { ...params, request_id: upper } })).toEqual([]);
  });

  it("accepts each minimum status and refuses a check without one", () => {
    const status = (minimum_status: string | null) =>
      problems({ params: { ...params, required_checks: [{ id: "1.1", minimum_status }] } });
    expect(Arr.map(["pass", "partial", "fail"], status)).toEqual([[], [], []]);
    expect(status(null)).toEqual(["required_checks:invalid_minimum_status"]);
    const unknown = [{ id: "99.99", minimum_status: "pass" }];
    expect(problems({ params: { ...params, required_checks: unknown } })).toEqual([
      "required_checks:not_stable",
    ]);
  });

  it("refuses only the check that the baseline skipped, and only for the stable core", () => {
    const checkpoint = { name: null, why: null, recommendation: null };
    const skipped = {
      ...baseline,
      evidence: {
        ...evidence,
        profileResults: { ai_search_visibility: { applicable: true, score: 80 } },
        checkpoints: [
          { ...checkpoint, checkpointId: "1.1", status: "pass" },
          { ...checkpoint, checkpointId: "1.2", status: "skip" },
        ],
      },
    };
    const of = (profile: string, id: string) =>
      problems({
        baseline: skipped,
        params: { ...params, profile, required_checks: [{ id, minimum_status: "pass" }] },
      });
    expect(of("stable_core", "1.1")).toEqual([]);
    expect(of("stable_core", "1.2")).toEqual(["required_checks:not_stable"]);
    expect(of("ai_search_visibility", "1.2")).toEqual([]);
  });

  it("refuses two exceptions for one check and an exception without an expiry", () => {
    const exception = {
      checkpoint_id: "1.1",
      reason: "Approved",
      expires_at: isoMicros(NOW + DAY),
    };
    const of = (exceptions: PolicyParams["exceptions"]) =>
      problems({ params: { ...params, exceptions } });
    expect(of([exception, exception])).toEqual(["exceptions:duplicate_ids"]);
    for (const expires_at of [null, isoMicros(NOW), isoMicros(NOW - DAY)]) {
      expect(of([{ ...exception, expires_at }])).toEqual(["exceptions:invalid_expiry"]);
    }
    expect(of([{ reason: "Approved" }])).toEqual(["exceptions:not_required"]);
  });

  it("accepts a policy without checks and gives the stored form", () => {
    const result = validatePolicy({
      params: { ...params, required_checks: null, exceptions: null },
      site,
      baseline,
      now: NOW,
    });
    expect(result).toEqual({
      ok: true,
      policy: {
        requestId: params.request_id,
        profile: "stable_core",
        baselineScanId: "baseline",
        methodologyVersion: "2026-10-30",
        requiredChecks: [],
        exceptions: [],
      },
    });
  });

  it("bounds each text of the body", () => {
    const accepted = (fields: Record<string, unknown>) =>
      Option.isSome(decodePolicyParams({ ...params, ...fields }));
    expect([
      accepted({ profile: Str.repeat(64)("x") }),
      accepted({ profile: Str.repeat(65)("x") }),
      accepted({ exceptions: [{ reason: Str.repeat(1000)("x") }] }),
      accepted({ exceptions: [{ reason: Str.repeat(1001)("x") }] }),
      accepted({ request_id: undefined }),
    ]).toEqual([true, false, true, false, false]);
  });
});

describe("Policy profiles", () => {
  const profile = "api_tool_readiness";
  const scan = (result: unknown) => ({
    overallScore: 41,
    scoreComponents: { stable_core: { score: 72 } },
    profileResults: { [profile]: result },
  });

  it("lists the stable core first and gives a label for each profile", () => {
    expect(profileNames()).toEqual(["stable_core", ...profiles]);
    expect(Arr.map([...profileNames(), "unknown"], policyProfileLabel)).toEqual([
      "Overall stable-core score",
      "AI search visibility",
      "Browser agent usability",
      "API and tool readiness",
      "Agentic commerce",
      "unknown",
    ]);
  });

  it("reads the stable-core score, then the overall score", () => {
    expect(storedScore(scan({}), "stable_core")).toBe(72);
    expect(storedScore({ ...scan({}), scoreComponents: {} }, "stable_core")).toBe(41);
    expect(
      storedScore({ ...scan({}), scoreComponents: null, overallScore: null }, "stable_core"),
    ).toBeNull();
  });

  it("reads the score of a profile and never the overall score in its place", () => {
    expect(storedScore(scan({ score: 55 }), profile)).toBe(55);
    expect(storedScore(scan({}), profile)).toBeNull();
    expect(storedScore(scan({ score: 55 }), "unknown")).toBeNull();
  });

  it("applies a profile only when the scan says so", () => {
    expect(isProfileApplicable(scan({ applicable: true }), profile)).toBe(true);
    expect(isProfileApplicable(scan({ applicable: false }), profile)).toBe(false);
    expect(isProfileApplicable(scan({}), profile)).toBe(false);
    expect(isProfileApplicable(scan({ applicable: true }), "unknown")).toBe(false);
    expect(isProfileApplicable(scan({}), "stable_core")).toBe(true);
  });

  it("reads the profile state of a scan under 2027-01", () => {
    const stored = { score: 48, grade: "D" };
    expect(isProfileApplicable(scan({ ...stored, state: "scored" }), profile)).toBe(true);
    for (const state of ["not_applicable", "unavailable"]) {
      expect([state, isProfileApplicable(scan({ state, score: null }), profile)]).toEqual([
        state,
        false,
      ]);
    }
  });

  it("accepts the checks of the methodology of the baseline", () => {
    const required = (id: string, name: string, methodologyVersion: string) =>
      problems({
        params: { ...params, profile: name, required_checks: [{ id, minimum_status: "pass" }] },
        baseline: {
          ...baseline,
          evidence: {
            ...evidence,
            methodologyVersion,
            profileResults: { [name]: { score: 80, applicable: true, state: "scored" } },
          },
        },
      });
    const refused = ["required_checks:not_stable"];
    // 1.11 and 2.1 have no result in a scan under 2027-01.
    expect(required("1.11", "ai_search_visibility", "2026-10-30")).toEqual([]);
    expect(required("1.11", "ai_search_visibility", "2027-01")).toEqual(refused);
    expect(required("2.1", "stable_core", "2026-10-30")).toEqual([]);
    expect(required("2.1", "stable_core", "2027-01")).toEqual(refused);
    // The overall score takes the checks that give the score, the access gate and the hygiene checks.
    expect(required("ia.semantic-structure", "stable_core", "2027-01")).toEqual([]);
    expect(required("1.8", "stable_core", "2027-01")).toEqual([]);
    expect(required("5.1", "stable_core", "2027-01")).toEqual([]);
    // A bonus check and an informational check do not count.
    expect(required("1.4", "stable_core", "2027-01")).toEqual(refused);
    expect(required("4.1", "stable_core", "2027-01")).toEqual(refused);
    // 1.2 is new in the profile. The semantic structure is a new checkpoint.
    expect(required("1.2", "browser_agent_usability", "2026-10-30")).toEqual(refused);
    expect(required("1.2", "browser_agent_usability", "2027-01")).toEqual([]);
    expect(required("ia.semantic-structure", "browser_agent_usability", "2027-01")).toEqual([]);
  });

  it("refuses an unknown id in every profile", () => {
    for (const name of profileNames()) {
      for (const version of ["2026-10-30", "2027-01"]) {
        expect([name, isStablePolicyCheckpoint("99.99", name, version)]).toEqual([name, false]);
        expect([name, isStablePolicyCheckpoint(null, name, version)]).toEqual([name, false]);
      }
    }
    expect(isStablePolicyCheckpoint("1.1", "stable_core", "2026-10-30")).toBe(true);
    // A core check that another profile does not map, and a check that no scan gives any more.
    expect(isStablePolicyCheckpoint("3.1", "api_tool_readiness", "2026-10-30")).toBe(false);
    expect(isStablePolicyCheckpoint("2.5", "stable_core", "2026-10-30")).toBe(false);
  });
});
