/**
 * The `details` of a 422. Each expected text is the answer of the Phoenix
 * application for the same request (measured on the replay container).
 */
import { describe, expect, it } from "@effect/vitest";
import { InvalidInput } from "@isagentready/monitoring/Errors";
import { PolicyRejected } from "@isagentready/monitoring/Sites";
import { channelDetails, policyDetails } from "../src/monitoring/details.ts";

describe("the details of a refused channel", () => {
  it("writes inspect(changeset.errors) of Phoenix for each code", () => {
    const detail = (field: string, code: InvalidInput["code"], body: unknown = {}) =>
      channelDetails(new InvalidInput({ field, code }), body);
    expect(detail("kind", "invalid")).toBe(
      '[kind: {"is invalid", []}, kind: {"can\'t be blank", [validation: :required]}]',
    );
    expect(detail("target", "invalid_email")).toBe(
      '[target: {"must be a valid email address", []}]',
    );
    expect(detail("target", "invalid_url")).toBe('[target: {"must be a valid webhook URL", []}]');
    expect(detail("target", "not_allowed")).toBe('[target: {"is not allowed", []}]');
    expect(detail("target", "not_https")).toBe('[target: {"must use HTTPS", []}]');
    expect(detail("monitored_site_id", "ownership_not_verified")).toBe(
      '[monitored_site_id: {"ownership is not verified", []}]',
    );
    expect(detail("params", "invalid_params", { kind: "email" })).toBe(
      '[target: {"must be a valid email address", []}, target: {"can\'t be blank", [validation: :required]}]',
    );
    expect(detail("params", "invalid_params", { kind: "webhook", target: null })).toBe(
      '[target: {"must be a valid webhook URL", []}, target: {"can\'t be blank", [validation: :required]}]',
    );
  });
});

describe("the details of a refused policy", () => {
  it("writes traverse_errors of Phoenix, newest message first", () => {
    const missing = new PolicyRejected({
      problems: [
        { field: "schema_version", code: "required" },
        { field: "profile", code: "required" },
        { field: "baseline_scan_id", code: "does_not_exist" },
      ],
    });
    expect(policyDetails(missing)).toEqual({
      profile: ["can't be blank"],
      methodology_version: ["can't be blank"],
      baseline_scan_id: ["does not exist"],
      schema_version: ["can't be blank"],
    });
    const many = new PolicyRejected({
      problems: [
        { field: "schema_version", code: "invalid" },
        { field: "baseline_scan_id", code: "does_not_exist" },
        { field: "required_checks", code: "duplicate_ids" },
        { field: "required_checks", code: "not_stable" },
        { field: "required_checks", code: "not_stable" },
        { field: "exceptions", code: "not_required" },
        { field: "exceptions", code: "reason_required" },
      ],
    });
    expect(policyDetails(many)).toEqual({
      methodology_version: ["can't be blank"],
      baseline_scan_id: ["does not exist"],
      schema_version: ["is invalid"],
      required_checks: [
        "is not a stable checkpoint",
        "is not a stable checkpoint",
        "contains duplicate checkpoint ids",
      ],
      exceptions: ["requires a reason", "must reference a required check"],
    });
  });

  it("adds the profile rule when a found baseline meets a missing profile", () => {
    const rejected = new PolicyRejected({
      problems: [
        { field: "profile", code: "required" },
        { field: "monitored_site_id", code: "ownership_not_verified" },
        { field: "baseline_scan_id", code: "wrong_website" },
      ],
    });
    expect(policyDetails(rejected)).toEqual({
      profile: ["is invalid", "can't be blank"],
      monitored_site_id: ["ownership is not verified"],
      baseline_scan_id: ["must belong to the monitored website"],
    });
  });
});
