/** The private JSON of the monitoring API: the exact fields and the masked targets. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Record from "effect/Record";
import {
  maskTarget,
  serializeChannel,
  serializePolicy,
  serializeRun,
  serializeSite,
  statusPayload,
} from "../src/Serializer.ts";
import { emailChannel, run, site, snapshot } from "./dashboard-helpers.ts";

const at = (millis: string) => `1970-01-01T00:00:00.${millis}000Z`;

describe("Serializer", () => {
  it("masks an address to its first grapheme and a webhook to its host", () => {
    const email = (target: string) => maskTarget({ kind: "email", target });
    const webhook = (target: string) => maskTarget({ kind: "webhook", target });
    expect(email("owner@example.com")).toBe("o***@example.com");
    expect(email("e\u0301mile@example.com")).toBe("e\u0301***@example.com");
    expect(email("@example.com")).toBe("***@example.com");
    expect(email("no address")).toBe("***");
    expect(webhook("https://hooks.example/secret-path?key=1")).toBe("hooks.example");
    expect([webhook("not a url"), webhook("mailto:a")]).toEqual(["***", "***"]);
  });

  it("gives a site with its channels and no digest, challenge or address", () => {
    const channel = {
      id: "email",
      kind: "email",
      status: "verified",
      target: "o***@example.com",
      verified_at: at("001"),
    };
    expect(serializeChannel(emailChannel)).toEqual(channel);
    expect(serializeChannel({ ...emailChannel, verified_at: null })["verified_at"]).toBeNull();
    expect(serializeSite(site({ next_run_at: null }), "example.com", [emailChannel])).toEqual({
      id: "site",
      domain: "example.com",
      status: "verified",
      schedule: "daily",
      next_run_at: null,
      current_policy_version: 1,
      locale: "en",
      ownership_expires_at: at("100"),
      channels: [channel],
    });
  });

  it("gives the fields of a policy and a run", () => {
    const { policy } = snapshot();
    expect(policy === null ? null : serializePolicy(policy)).toEqual({
      id: "policy",
      version: 1,
      schema_version: "1",
      methodology_version: "2026-10-30",
      profile: "stable_core",
      baseline_scan_id: "baseline",
      required_checks: [{ id: "1.1", minimum_status: "pass" }],
      exceptions: [],
      created_at: at("000"),
    });
    expect(serializeRun(run("r"))).toEqual({
      id: "r",
      scan_id: "scan",
      policy_id: "policy",
      baseline_scan_id: "baseline",
      scheduled_for: at("010"),
      status: "evaluated",
      conclusion: "success",
      severity: "none",
      methodology_changed: false,
      result: {},
      evaluated_at: at("020"),
    });
  });

  it("adds the times of the run to its result and reads no result that is not an object", () => {
    const times = {
      run_id: "r",
      generated_at: at("099"),
      latest_run_at: at("015"),
      next_run_at: at("050"),
    };
    const status = (result: unknown) => statusPayload(run("r", { result }), site(), 99);
    expect(status({ conclusion: "failure", run_id: "other" })).toEqual({
      conclusion: "failure",
      ...times,
    });
    expect(Arr.map([null, "text", ["x"]], status)).toEqual([times, times, times]);
    expect(Record.keys(status(["x"]))).not.toContain("0");
  });
});
