/**
 * The API v1 shapes. Cases of `GET /api/v1/scan/:domain` in
 * `scan_controller_test.exs` that the report shape decides.
 */
import * as Arr from "effect/Array";
import * as Predicate from "effect/Predicate";
import { jsonSchemaOf } from "../src/json-schema.ts";
import { CheckpointDefinition, FixStep } from "../src/schema.ts";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import { describe, expect, it } from "@effect/vitest";
import { buildV1, legacyScan, type V1Options, type V1Report, type V1Timing } from "../src/v1.ts";
import type { ReportV4 } from "../src/next/report-v4.ts";
import { buildV4 } from "../src/v4.ts";
import { builder, catalog } from "./support/builder.ts";
import { catalogTexts } from "./support/texts.ts";
import { scan2027 } from "./support/scan-2027.ts";
import { category, checkpoint, contractScan, reportScan } from "./support/scans.ts";
import type { StoredScan } from "../src/stored-scan.ts";

const timing: V1Timing = {
  scan_duration_ms: 1200,
  started_at: "2026-08-24T09:59:58.000000Z",
  completed_at: "2026-08-24T10:00:00.000000Z",
};

const build = (scan: StoredScan, options: V1Options = {}): V1Report =>
  Result.getOrThrow(buildV1(builder, scan, "example.com", timing, options));

const checkpointsOf = (report: V1Report): ReadonlyArray<Fields> =>
  Arr.flatMap(report.categories, (entry) => entry.checkpoints);

type Fields = Readonly<Record<string, unknown>>;

const withId = (items: ReadonlyArray<Fields>, id: string): Fields | undefined =>
  Option.getOrUndefined(Arr.findFirst(items, (entry) => entry["id"] === id));

const twoCategoryScan = (): StoredScan =>
  reportScan({
    categories: [
      category({
        category: "security",
        weight: 15,
        max_score: 10,
        checkpoints: [
          checkpoint({
            checkpoint_id: "5.3",
            name: "HSTS",
            status: "fail",
            max_score: 10,
            details: "No HSTS header on %{host}.",
            details_bindings: { host: "example.com" },
            recommendation: "Add Strict-Transport-Security.",
            why: "",
            evidence_tier: "standard",
            score_role: "core",
          }),
        ],
      }),
      category({
        category: "discovery",
        weight: 30,
        max_score: 20,
        score: 15,
        checkpoints: [
          checkpoint({
            checkpoint_id: "1.1",
            name: "robots.txt present",
            status: "pass",
            score: 10,
            max_score: 10,
            details: "Found robots.txt.",
            evidence_tier: "standard",
            score_role: "core",
            profile_applicability: ["ai_search_visibility"],
          }),
          checkpoint({
            checkpoint_id: "1.2",
            name: "AI crawler directives",
            status: "partial",
            score: 5,
            max_score: 10,
            details: "GPTBot is blocked.",
            recommendation: "Allow GPTBot.",
            why: "AI crawlers read robots.txt.",
            code_example: "User-agent: GPTBot",
            evidence_tier: "standard",
            score_role: "core",
          }),
        ],
      }),
    ],
  });

describe("serialize_scan_report", () => {
  it("adds the canonical report without removing legacy fields", () => {
    const report = build(twoCategoryScan());
    expect(report["schema_version"]).toBe("3");
    expect(report["report_url"]).toBe("/en/scan/example.com");
    expect(report["scan_duration_ms"]).toBe(1200);
    expect(report["completed_at"]).toBe(timing.completed_at);
    expect(report["overall_score"]).toBe(70);
    for (const entry of report.categories) {
      expect(entry).toHaveProperty("category");
      expect(entry).toHaveProperty("id", entry.category);
      expect(entry).toHaveProperty("applicable");
    }
  });

  it("sorts the categories by weight and keeps the labels", () => {
    const report = build(twoCategoryScan());
    expect(Arr.map(report.categories, (entry) => entry.category)).toEqual([
      "discovery",
      "security",
    ]);
    expect(report.categories[0]?.["label"]).toBe("AI Content Discovery");
  });

  it("keeps the API-only fields of each checkpoint and the canonical nullable fields", () => {
    const checkpoints = checkpointsOf(build(twoCategoryScan()));
    const pass = withId(checkpoints, "1.1");
    expect(pass).toMatchObject({
      status: "pass",
      score: 10,
      evidence_tier: "standard",
      profile_applicability: ["ai_search_visibility"],
      recommendation: null,
      why: null,
    });
    expect(pass).not.toHaveProperty("code_example");
    const partial = withId(checkpoints, "1.2");
    expect(partial).toMatchObject({ code_example: "User-agent: GPTBot", why: expect.any(String) });
    const fail = withId(checkpoints, "5.3");
    expect(fail).toMatchObject({ checkpoint_id: "ia.hsts", legacy_id: "5.3" });
    expect(fail).not.toHaveProperty("contract");
  });

  it("interpolates the stored details of a legacy checkpoint", () => {
    const legacy = legacyScan(builder, twoCategoryScan(), "example.com", timing);
    const security = Option.getOrUndefined(
      Arr.findFirst(legacy.categories, (entry) => entry.category === "security"),
    );
    expect(security?.checkpoints[0]?.["details"]).toBe("No HSTS header on example.com.");
    expect(security?.checkpoints[0]).not.toHaveProperty("why");
  });

  it("keeps only fail and partial checkpoints after the merge for checkpoints=failing", () => {
    const report = build(twoCategoryScan(), { checkpoints: "failing" });
    expect(
      Arr.sort(
        Arr.dedupe(Arr.map(checkpointsOf(report), (entry) => String(entry["status"]))),
        Order.String,
      ),
    ).toEqual(["fail", "partial"]);
    expect(report["issues"]).toEqual(build(twoCategoryScan())["issues"]);
  });

  it("adds the definition and the outcome for include=contract", () => {
    const report = build(contractScan(), { includeContract: true });
    const robots = withId(checkpointsOf(report), "1.1");
    expect(robots?.["contract"]).toMatchObject({ id: "ia.robots-txt", status: "fail" });
    expect(robots?.["contract"]).not.toHaveProperty("i18n");
  });

  it("projects a historical null applicability of a profile as false", () => {
    const report = build(
      reportScan({
        profile_results: { ai_search_visibility: { score: 70, applicable: null } },
      }),
    );
    const profiles = report["profiles"];
    expect(profiles).toMatchObject({
      ai_search_visibility: { applicable: false, completeness: "complete" },
    });
  });

  describe("the profiles of a scan under 2027-01", () => {
    const profile_results = {
      ai_search_visibility: { state: "scored", score: 48, grade: "D" },
      browser_agent_usability: { state: "unavailable", score: null, grade: null },
      api_tool_readiness: { state: "not_applicable", score: null, grade: null },
    };
    const scan = reportScan({ methodology_version: "2027-01", profile_results });

    it("tell which profile applies, in the scan and in the rankings", () => {
      const expected = {
        ai_search_visibility: { score: 48, applicable: true, completeness: "complete" },
        browser_agent_usability: { score: null, applicable: false, completeness: "incomplete" },
        api_tool_readiness: { score: null, applicable: false, completeness: "not_applicable" },
        // The version has no commerce profile.
        agentic_commerce: { score: null, applicable: false, completeness: "not_applicable" },
      };
      expect(build(scan)["profiles"]).toMatchObject(expected);
      expect(legacyScan(builder, scan, "example.com", timing)["profiles"]).toMatchObject(expected);
    });

    it("have a grade of the bands of the version", () => {
      const grades = Arr.map([39, 40, 59, 60, 74, 75, 89, 90, 99], (score) => {
        const report = build(
          reportScan({
            methodology_version: "2027-01",
            profile_results: { ai_search_visibility: { state: "scored", score } },
          }),
        );
        const profiles = report["profiles"];
        return Predicate.hasProperty(profiles, "ai_search_visibility") &&
          Predicate.hasProperty(profiles.ai_search_visibility, "grade")
          ? profiles.ai_search_visibility.grade
          : undefined;
      });
      expect(grades).toEqual(["F", "D", "D", "C", "C", "B", "B", "A", "A"]);
    });

    it("make no claim for a profile without a stored result", () => {
      const missing = build(reportScan({ methodology_version: "2027-01", profile_results: {} }));
      expect(missing["profiles"]).toMatchObject({
        ai_search_visibility: { applicable: false, completeness: "incomplete" },
        agentic_commerce: { applicable: false, completeness: "not_applicable" },
      });
    });

    it("keep the applicability of a stored result without a state", () => {
      const stored = reportScan({
        methodology_version: "2027-01",
        profile_results: {
          ai_search_visibility: { score: 100, applicable: true, complete: true },
          api_tool_readiness: { score: null, applicable: false, complete: true },
        },
      });
      expect(legacyScan(builder, stored, "example.com", timing)["profiles"]).toMatchObject({
        ai_search_visibility: { score: 100, applicable: true, completeness: "complete" },
        api_tool_readiness: { score: null, applicable: false, completeness: "not_applicable" },
      });
    });

    it("do not change for a scan of an older version", () => {
      const older = reportScan({
        profile_results: {
          ai_search_visibility: { score: 48, applicable: true, complete: true },
          api_tool_readiness: { score: null, applicable: false, complete: true },
        },
      });
      expect(build(older)["profiles"]).toMatchObject({
        ai_search_visibility: { score: 48, grade: "C", applicable: true, completeness: "complete" },
        api_tool_readiness: { grade: null, applicable: false, completeness: "not_applicable" },
      });
    });
  });

  it("keeps the deprecated browser task list, always empty", () => {
    const report = build(reportScan());
    expect(report.browser_tasks).toEqual([]);
    expect(report["browser_journeys"]).toEqual({
      experimental: true,
      included_in_score: false,
      evidence: [],
    });
  });
});

describe("serialize_scan", () => {
  it("has no browser tasks and no v3 fields", () => {
    const legacy = legacyScan(builder, twoCategoryScan(), "example.com", timing);
    expect(legacy).not.toHaveProperty("browser_tasks");
    expect(legacy).not.toHaveProperty("schema_version");
  });

  it("uses the stored duration, then the time between start and completion, then zero", () => {
    const scan = twoCategoryScan();
    const duration = (value: V1Timing): unknown =>
      legacyScan(builder, scan, "example.com", value)["scan_duration_ms"];
    expect(duration(timing)).toBe(1200);
    expect(duration({ ...timing, scan_duration_ms: null })).toBe(2000);
    expect(duration({ ...timing, scan_duration_ms: -1, started_at: null })).toBe(0);
    expect(
      duration({ ...timing, scan_duration_ms: null, started_at: "2026-08-24T10:00:05.000000Z" }),
    ).toBe(0);
  });
});

describe("the applicability of a checkpoint under 2027-01", () => {
  const failedOpenApi = (surfaces: ReadonlyArray<string>): StoredScan => ({
    ...scan2027({ "4.5": { status: "fail" }, "1.3": { status: "fail" } }),
    surface_classification: { surfaces },
  });
  const reportV4 = (scan: StoredScan): ReportV4 =>
    Result.getOrThrow(buildV4(builder, { texts: catalogTexts, catalog }, scan, "example.com"));
  const openApi = (scan: StoredScan, options: V1Options = {}): Fields | undefined =>
    withId(checkpointsOf(build(scan, options)), "4.5");
  const issueIds = (scan: StoredScan): ReadonlyArray<unknown> => {
    const issues = build(scan)["issues"];
    return Arr.isArray(issues)
      ? Arr.map(issues, (issue) => (Predicate.hasProperty(issue, "id") ? issue.id : null))
      : [];
  };

  it("does not apply a check of an interface to a site without that interface", () => {
    const website = failedOpenApi(["website"]);
    expect(openApi(website)).toMatchObject({ status: "fail", applicable: false });
    expect(openApi(website, { includeContract: true })).toMatchObject({
      applicable: false,
      contract: { applicable: false },
    });
    expect(issueIds(website)).toEqual(["1.3"]);
  });

  it("applies the check to a site with that interface", () => {
    const api = failedOpenApi(["website", "api"]);
    expect(openApi(api)).toMatchObject({ status: "fail", applicable: true });
    expect(Arr.contains(issueIds(api), "4.5")).toBe(true);
  });

  it("corrects a scan whose stored report has the old value", () => {
    // The stored report of a scan with an API: the check applies, and it is an issue.
    const old: StoredScan = {
      ...failedOpenApi(["website"]),
      public_snapshot: Result.getOrThrow(
        builder.snapshotBundle(failedOpenApi(["website", "api"]), "example.com"),
      ),
    };
    expect(openApi(old)).toMatchObject({ status: "fail", applicable: false });
    // The checks and the issues are the same as without a stored report.
    const fresh = build(failedOpenApi(["website"]));
    expect(build(old).categories).toEqual(fresh.categories);
    expect(build(old)["issues"]).toEqual(fresh["issues"]);
    expect(build(old)["stage_summary"]).toEqual(fresh["stage_summary"]);
  });

  it("makes no claim about the interface checks when the access gate failed", () => {
    const blocked: StoredScan = {
      ...scan2027({ "1.8": { status: "fail" }, "4.5": { status: "fail" } }),
      surface_classification: { surfaces: ["website"] },
    };
    const known: StoredScan = {
      ...blocked,
      surface_classification: { surfaces: ["website", "api", "mcp", "auth"] },
    };
    const stored = (scan: StoredScan): StoredScan => ({
      ...scan,
      public_snapshot: Result.getOrThrow(builder.snapshotBundle(scan, "example.com")),
    });
    expect(build(blocked).categories).toEqual(build(known).categories);
    expect(build(stored(blocked)).categories).toEqual(build(stored(known)).categories);
  });

  it("counts the check as skipped in the stage summary of report 4.0, also in a stored one", () => {
    const website = failedOpenApi(["website"]);
    const fresh = reportV4(website).stage_summary;
    const applied = reportV4(failedOpenApi(["website", "api"])).stage_summary;
    expect(applied?.act.fail).toBe(1);
    expect(fresh?.act.fail).toBe(0);
    // The check stays in the summary: the total of the stage is the same.
    const total = (summary: typeof fresh): number =>
      summary === undefined
        ? 0
        : Arr.reduce(Rec.values(summary.act), 0, (sum, count) => sum + count);
    expect(total(applied)).toBeGreaterThan(1);
    expect(total(fresh)).toBe(total(applied));
    const old = Result.getOrThrow(
      builder.snapshotBundle(failedOpenApi(["website", "api"]), "example.com"),
    );
    expect(reportV4({ ...website, public_snapshot: old }).stage_summary).toEqual(fresh);
  });

  it("keeps the stored stage summary of report 4.0 when the access gate failed", () => {
    const blocked = scan2027({ "1.8": { status: "fail" }, "4.5": { status: "fail" } });
    const stored = Result.getOrThrow(builder.snapshotBundle(blocked, "example.com"));
    expect(reportV4({ ...blocked, public_snapshot: stored }).stage_summary).toEqual(
      reportV4(blocked).stage_summary,
    );
  });
});

describe("the order of a nullable enum (ContractSchema)", () => {
  it("keeps null first for the code language and last for the other enums, as Elixir", () => {
    const step = jsonSchemaOf(FixStep);
    const properties = Predicate.isObject(step["properties"]) ? step["properties"] : {};
    const language = properties["language"];
    expect(Predicate.isObject(language) ? language["enum"] : undefined).toEqual([
      null,
      "json",
      "html",
      "nginx",
      "text",
      "markdown",
      "xml",
      "javascript",
    ]);
    const definition = jsonSchemaOf(CheckpointDefinition);
    const fields = Predicate.isObject(definition["properties"]) ? definition["properties"] : {};
    const strength = fields["strength"];
    expect(Predicate.isObject(strength) ? strength["enum"] : undefined).toEqual([
      "MUST",
      "SHOULD",
      "MAY",
      null,
    ]);
  });
});
