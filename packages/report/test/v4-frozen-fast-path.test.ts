import { describe, expect, it } from "@effect/vitest";
import * as Result from "effect/Result";
import type { ReportBuilder } from "../src/build.ts";
import type { StoredScan } from "../src/stored-scan.ts";
import { buildV4 } from "../src/v4.ts";
import { builder, catalog } from "./support/builder.ts";
import { scan2027 } from "./support/scan-2027.ts";
import { catalogTexts } from "./support/texts.ts";

const dependencies = { texts: catalogTexts, catalog };

const spyBuilder = (): { readonly builder: ReportBuilder; readonly v3Calls: () => number } => {
  let calls = 0;
  return {
    v3Calls: () => calls,
    builder: {
      ...builder,
      buildV3: (scan, domain, options) => {
        calls += 1;
        return builder.buildV3(scan, domain, options);
      },
    },
  };
};

describe("buildV4 frozen snapshot fast path", () => {
  it("skips buildV3 when a valid frozen v4 snapshot is present", () => {
    const source = scan2027();
    const snapshot = Result.getOrThrow(builder.snapshotBundle(source, "example.com"));
    const stored: StoredScan = { ...source, public_snapshot: snapshot };
    const spy = spyBuilder();

    const report = Result.getOrThrow(
      buildV4(spy.builder, dependencies, stored, "example.com", { locale: "en" }),
    );
    const baseline = Result.getOrThrow(
      buildV4(builder, dependencies, source, "example.com", { locale: "en" }),
    );

    expect(spy.v3Calls()).toBe(0);
    expect(report).toEqual(baseline);
  });

  it("skips buildV3 for a frozen v4 snapshot with a failed access gate", () => {
    const source = scan2027({ "1.8": { status: "fail", reason: "bot_access_challenge" } });
    const snapshot = Result.getOrThrow(builder.snapshotBundle(source, "example.com"));
    const stored: StoredScan = { ...source, public_snapshot: snapshot };
    const spy = spyBuilder();

    const report = Result.getOrThrow(
      buildV4(spy.builder, dependencies, stored, "example.com", { locale: "en" }),
    );

    expect(spy.v3Calls()).toBe(0);
    expect(report.access_gate.passed).toBe(false);
  });

  it("matches buildV3 stage_summary when score_components marks a category unavailable", () => {
    const base = scan2027();
    const withViolation: StoredScan = {
      ...base,
      score_components: {
        stable_core: {
          invalid_checkpoints: [{ category: "semantics", reason: "missing_checkpoint_evidence" }],
        },
      },
    };
    const snapshot = Result.getOrThrow(builder.snapshotBundle(withViolation, "example.com"));
    const stored: StoredScan = { ...withViolation, public_snapshot: snapshot };
    const spy = spyBuilder();

    const report = Result.getOrThrow(
      buildV4(spy.builder, dependencies, stored, "example.com", { locale: "en" }),
    );
    const fresh = Result.getOrThrow(
      buildV4(builder, dependencies, withViolation, "example.com", { locale: "en" }),
    );

    expect(spy.v3Calls()).toBe(0);
    expect(report.stage_summary).toEqual(fresh.stage_summary);
  });

  it("falls back to buildV3 when the frozen snapshot belongs to another scan id", () => {
    const source = scan2027();
    const snapshot = Result.getOrThrow(builder.snapshotBundle(source, "example.com"));
    const other: StoredScan = {
      ...source,
      id: "33333333-3333-4333-8333-333333333333",
      public_snapshot: snapshot,
    };
    const spy = spyBuilder();

    Result.getOrThrow(buildV4(spy.builder, dependencies, other, "example.com", { locale: "en" }));
    expect(spy.v3Calls()).toBe(1);
  });
});
