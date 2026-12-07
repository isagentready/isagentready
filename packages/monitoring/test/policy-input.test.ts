/**
 * The decisions of the policy validation, each with the input that changes
 * it. Port of the `validate_*` cases of `policy_evaluator_test.exs`, with
 * the cases that a mutation sample showed missing.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import type { EvaluatedScan } from "../src/Evaluator.ts";
import {
  decodePolicyParams,
  type PolicyBaseline,
  type PolicyParams,
  validatePolicy,
} from "../src/PolicyInput.ts";
import { isoMicros } from "../src/Values.ts";

const NOW = 1_786_622_400_000;
const DAY = 86_400_000;

const evidence = (
  checkpoints: ReadonlyArray<readonly [string, string]> = [
    ["1.1", "pass"],
    ["1.3", "pass"],
  ],
): EvaluatedScan => ({
  id: "baseline",
  status: "completed",
  methodologyVersion: "2026-10-30",
  overallScore: 80,
  scoreComponents: { stable_core: { score: 80 } },
  profileResults: {},
  checkpoints: Arr.map(checkpoints, ([checkpointId, status]) => ({
    checkpointId,
    status,
    name: null,
    why: null,
    recommendation: null,
  })),
});

const baseline = (checkpoints?: ReadonlyArray<readonly [string, string]>): PolicyBaseline => ({
  websiteId: "web",
  status: "completed",
  evidence: evidence(checkpoints),
});

const site = { websiteId: "web", status: "verified", ownershipExpiresAt: NOW + DAY };

const params = (fields: Partial<PolicyParams> = {}): PolicyParams => ({
  request_id: "9c1d2e3f-4a5b-4c6d-8e7f-a1b2c3d4e5f6",
  schema_version: "1",
  profile: "stable_core",
  baseline_scan_id: "baseline",
  required_checks: [{ id: "1.1", minimum_status: "pass" }],
  exceptions: [],
  ...fields,
});

const problems = (
  input: Partial<Parameters<typeof validatePolicy>[0]> & {
    readonly fields?: Partial<PolicyParams>;
  },
) => {
  const result = validatePolicy({
    params: params(input.fields),
    site: input.site ?? site,
    baseline: input.baseline === undefined ? baseline() : input.baseline,
    now: NOW,
  });
  return result.ok ? [] : Arr.map(result.problems, (item) => `${item.field}:${item.code}`);
};

const exception = (expiresAt: number, fields: Record<string, unknown> = {}) => ({
  checkpoint_id: "1.1",
  reason: "Approved",
  expires_at: isoMicros(expiresAt),
  ...fields,
});

describe("Policy fields", () => {
  it("accepts a complete request and stores its checks and exceptions", () => {
    const stored = exception(NOW + DAY, { extra: "dropped" });
    const result = validatePolicy({
      params: params({ exceptions: [stored] }),
      site,
      baseline: baseline(),
      now: NOW,
    });
    expect(result.ok ? [result.policy.requiredChecks, result.policy.exceptions] : []).toEqual([
      [{ id: "1.1", minimum_status: "pass" }],
      [{ checkpoint_id: "1.1", reason: "Approved", expires_at: isoMicros(NOW + DAY) }],
    ]);
  });

  it("refuses a request with a problem even when every other field is present", () => {
    expect(
      problems({ fields: { required_checks: [{ id: "1.1", minimum_status: "best" }] } }),
    ).toEqual(["required_checks:invalid_minimum_status"]);
    expect(problems({ fields: { baseline_scan_id: null } })).toEqual(["baseline_scan_id:required"]);
  });

  it("names each missing or invalid field", () => {
    expect(problems({ fields: { request_id: "not-a-uuid" } })).toEqual(["request_id:invalid"]);
    expect(problems({ fields: { schema_version: null } })).toEqual(["schema_version:required"]);
    expect(problems({ fields: { schema_version: "2" } })).toEqual(["schema_version:invalid"]);
    expect(problems({ fields: { profile: null } })).toContain("profile:required");
    expect(problems({ fields: { profile: "unknown" } })).toContain("profile:invalid");
  });

  it("refuses a site whose ownership expired, and a missing baseline", () => {
    expect(problems({ site: { ...site, ownershipExpiresAt: NOW - 1 } })).toEqual([
      "monitored_site_id:ownership_not_verified",
    ]);
    expect(problems({ site: { ...site, ownershipExpiresAt: NOW } })).toEqual([
      "monitored_site_id:ownership_not_verified",
    ]);
    expect(problems({ baseline: null })).toEqual(["baseline_scan_id:does_not_exist"]);
  });
});

describe("Required checks", () => {
  it("accepts two different checks and refuses a repeated one", () => {
    const two = [
      { id: "1.1", minimum_status: "pass" },
      { id: "1.3", minimum_status: "partial" },
    ];
    expect(problems({ fields: { required_checks: two } })).toEqual([]);
    expect(problems({ fields: { required_checks: [two[0] ?? {}, two[0] ?? {}] } })).toEqual([
      "required_checks:duplicate_ids",
    ]);
  });

  it("refuses a stable check that the baseline skipped", () => {
    expect(problems({ baseline: baseline([["1.1", "skip"]]) })).toEqual([
      "required_checks:not_stable",
    ]);
    expect(problems({ baseline: baseline([["1.1", "fail"]]) })).toEqual([]);
  });

  it("refuses more than 200 checks or exceptions before the validation", () => {
    const checks = Arr.makeBy(201, () => ({ id: "1.1", minimum_status: "pass" }));
    expect(Option.isNone(decodePolicyParams({ ...params(), required_checks: checks }))).toBe(true);
    expect(
      Option.isSome(decodePolicyParams({ ...params(), required_checks: Arr.take(checks, 200) })),
    ).toBe(true);
    const exceptions = Arr.makeBy(201, () => exception(NOW + DAY));
    expect(Option.isNone(decodePolicyParams({ ...params(), exceptions }))).toBe(true);
  });
});

describe("Exceptions", () => {
  it("accepts an expiry up to 90 days ahead only", () => {
    expect(problems({ fields: { exceptions: [exception(NOW + 30 * DAY)] } })).toEqual([]);
    expect(problems({ fields: { exceptions: [exception(NOW + 90 * DAY)] } })).toEqual([]);
    expect(problems({ fields: { exceptions: [exception(NOW + 90 * DAY + 1)] } })).toEqual([
      "exceptions:invalid_expiry",
    ]);
    expect(problems({ fields: { exceptions: [exception(NOW)] } })).toEqual([
      "exceptions:invalid_expiry",
    ]);
  });

  it("needs a required check, a reason and distinct checks", () => {
    expect(
      problems({ fields: { exceptions: [exception(NOW + DAY, { checkpoint_id: "1.3" })] } }),
    ).toEqual(["exceptions:not_required"]);
    expect(problems({ fields: { exceptions: [exception(NOW + DAY, { reason: null })] } })).toEqual([
      "exceptions:reason_required",
    ]);
    expect(problems({ fields: { exceptions: [exception(NOW + DAY, { reason: " " })] } })).toEqual([
      "exceptions:reason_required",
    ]);
    const two = [
      { id: "1.1", minimum_status: "pass" },
      { id: "1.3", minimum_status: "pass" },
    ];
    expect(
      problems({
        fields: {
          required_checks: two,
          exceptions: [exception(NOW + DAY), exception(NOW + DAY, { checkpoint_id: "1.3" })],
        },
      }),
    ).toEqual([]);
  });
});
