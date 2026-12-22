import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { alertKind, mcpEventName, runAlertKey } from "../src/Alerts.ts";
import { type EvaluatedPolicy, type EvaluatedScan, evaluate } from "../src/Evaluator.ts";
import { parseIsoMicros } from "../src/Values.ts";

// Port of `test/isagentready/monitoring/policy_evaluator_test.exs` (pure cases).
const NOW = Date.UTC(2026, 7, 13, 12);

const policy = (overrides: Partial<EvaluatedPolicy> = {}): EvaluatedPolicy => ({
  id: "policy-1",
  monitoredSiteId: "site-1",
  version: 1,
  schemaVersion: "1",
  profile: "stable_core",
  requiredChecks: [{ id: "1.1", minimum_status: "pass" }],
  exceptions: [],
  ...overrides,
});

const scan = (
  id: string,
  status: EvaluatedScan["status"],
  score: number | null,
  checkpoints: ReadonlyArray<
    readonly [string, string, Partial<EvaluatedScan["checkpoints"][number]>?]
  >,
  extra: Partial<EvaluatedScan> = {},
): EvaluatedScan => ({
  id,
  status,
  methodologyVersion: "2026-10-30",
  overallScore: score,
  scoreComponents: null,
  profileResults: null,
  checkpoints: Arr.map(checkpoints, ([checkpointId, checkpointStatus, more]) => ({
    checkpointId,
    status: checkpointStatus,
    name: null,
    why: null,
    recommendation: null,
    ...more,
  })),
  ...extra,
});

/** Two scans of methodology `2027-01`: the baseline with the first rules, the current scan with the corrected rules. */
const corrected = (
  baseline: Parameters<typeof scan>[3],
  current: Parameters<typeof scan>[3],
  scores: readonly [number, number] = [90, 90],
): readonly [EvaluatedScan, EvaluatedScan] => [
  scan("baseline", "completed", scores[0], baseline, { methodologyVersion: "2027-01" }),
  scan("current", "completed", scores[1], current, {
    methodologyVersion: "2027-01",
    ruleRevision: 2,
  }),
];

const requires = (...ids: ReadonlyArray<string>): EvaluatedPolicy =>
  policy({ requiredChecks: Arr.map(ids, (id) => ({ id, minimum_status: "pass" })) });

describe("a corrected rule of the same methodology", () => {
  it("gives a neutral notice when the baseline has no revision and a corrected check no longer applies", () => {
    const [baseline, current] = corrected([["4.22", "pass"]], [["4.22", "skip"]], [90, 60]);
    const result = evaluate(requires("4.22"), baseline, current, NOW);
    expect(result).toMatchObject({
      conclusion: "neutral",
      severity: "info",
      methodologyChanged: true,
      result: {
        comparison: "methodology_changed",
        methodology_changed: true,
        standards_update: { action_required: false, practices: [], retired_checkpoint_ids: [] },
        changes: [{ checkpoint_id: "4.22", from: "pass", to: "skip" }],
        violations: [],
      },
    });
  });

  it("names a corrected check that needs work", () => {
    const [baseline, current] = corrected(
      [["3.12", "pass"]],
      [["3.12", "partial", { name: "Document title" }]],
    );
    const result = evaluate(requires("3.12"), baseline, current, NOW);
    expect(result).toMatchObject({
      conclusion: "neutral",
      severity: "warning",
      result: {
        standards_update: {
          action_required: true,
          practices: [
            { checkpoint_id: "3.12", change: "revised", name: "Document title", status: "partial" },
          ],
        },
      },
    });
  });

  it("keeps the regression of a check whose rule did not change", () => {
    const [baseline, current] = corrected(
      [
        ["4.22", "pass"],
        ["5.1", "pass"],
      ],
      [
        ["4.22", "skip"],
        ["5.1", "partial"],
      ],
      [90, 60],
    );
    const result = evaluate(requires("4.22", "5.1"), baseline, current, NOW);
    expect(result).toMatchObject({
      conclusion: "failure",
      // The corrected check and the score that it moves do not raise the severity.
      severity: "warning",
      methodologyChanged: false,
      result: {
        comparison: "comparable",
        profile_delta: -30,
        violations: [{ checkpoint_id: "5.1" }],
        standards_update: { action_required: false },
      },
    });
  });

  it("raises the severity after a score drop that no corrected check explains", () => {
    const [baseline, current] = corrected(
      [
        ["4.22", "pass"],
        ["5.3", "pass"],
      ],
      [
        ["4.22", "pass"],
        ["5.3", "partial"],
      ],
      [90, 60],
    );
    expect(evaluate(requires("5.3"), baseline, current, NOW)).toMatchObject({
      conclusion: "failure",
      severity: "critical",
    });
  });

  it("passes when the corrected check still has its level", () => {
    const [baseline, current] = corrected([["4.22", "pass"]], [["4.22", "pass"]]);
    const result = evaluate(requires("4.22"), baseline, current, NOW);
    expect(result).toMatchObject({ conclusion: "success", severity: "none" });
    expect(result.result).not.toHaveProperty("standards_update");
  });

  it("compares a baseline with a revision against a scan without one as other rules", () => {
    const [first, second] = corrected([["4.22", "pass"]], [["4.22", "skip"]]);
    const result = evaluate(
      requires("4.22"),
      { ...first, ruleRevision: 2 },
      { ...second, ruleRevision: undefined },
      NOW,
    );
    expect(result).toMatchObject({ conclusion: "neutral", methodologyChanged: true });
  });

  it("compares two scans without a revision as the same rules", () => {
    const [first, second] = corrected([["4.22", "pass"]], [["4.22", "skip"]]);
    const result = evaluate(requires("4.22"), first, { ...second, ruleRevision: undefined }, NOW);
    expect(result).toMatchObject({ conclusion: "failure", methodologyChanged: false });
  });

  it("reports a regression between two scans with the same rules", () => {
    const [baseline, current] = corrected([["4.22", "pass"]], [["4.22", "fail"]]);
    const result = evaluate(requires("4.22"), { ...baseline, ruleRevision: 2 }, current, NOW);
    expect(result).toMatchObject({ conclusion: "failure", methodologyChanged: false });
  });

  it("reports a corrected check that was below its minimum before the correction", () => {
    const [baseline, current] = corrected([["4.22", "fail"]], [["4.22", "skip"]]);
    expect(evaluate(requires("4.22"), baseline, current, NOW).conclusion).toBe("failure");
  });
});

describe("Evaluator", () => {
  it("evaluates a stable-core policy with the stored stable-core score", () => {
    const result = evaluate(
      policy(),
      scan("baseline", "completed", 84, [["1.1", "pass"]], {
        scoreComponents: { stable_core: { score: 81 } },
      }),
      scan("current", "completed", 72, [["1.1", "fail"]], {
        scoreComponents: { stable_core: { score: 69 } },
      }),
      NOW,
    );
    expect(result.conclusion).toBe("failure");
    expect(result.result["baseline"]).toMatchObject({ profile_score: 81 });
    expect(result.result["current"]).toMatchObject({ profile_score: 69 });
    expect(result.result["profile_delta"]).toBe(-12);
  });

  it("reports unavailable current evidence as a scan failure, not a regression", () => {
    const result = evaluate(
      policy(),
      scan("baseline", "completed", 84, [["1.1", "pass"]]),
      scan("current", "completed", null, [["1.1", "pass"]], {
        scoreComponents: { stable_core: { score: null, complete: false } },
      }),
      NOW,
    );
    expect(result.result).toMatchObject({
      comparison: "scan_failed",
      reason: "score_unavailable",
      conclusion: "error",
      severity: "critical",
      current: { profile_score: null },
    });
    expect(result.result).not.toHaveProperty("profile_delta");
  });

  it("refuses a comparable verdict without baseline evidence", () => {
    const result = evaluate(
      policy(),
      scan("baseline", "completed", null, [["1.1", "pass"]]),
      scan("current", "completed", 84, [["1.1", "pass"]]),
      NOW,
    );
    expect(result.result).toMatchObject({
      comparison: "scan_failed",
      reason: "score_unavailable",
      changes: [],
      violations: [],
    });
  });

  it("does not fall back to the overall score for an unavailable purpose profile", () => {
    const result = evaluate(
      policy({ profile: "api_tool_readiness" }),
      scan("baseline", "completed", 84, [["4.1", "pass"]], {
        profileResults: { api_tool_readiness: { applicable: true, score: 71 } },
      }),
      scan("current", "completed", 90, [["4.1", "pass"]], {
        profileResults: { api_tool_readiness: { applicable: true, score: null } },
      }),
      NOW,
    );
    expect(result.result).toMatchObject({
      reason: "score_unavailable",
      current: { profile_score: null },
    });
  });

  it("reports status regressions, missing checks and numeric drops deterministically", () => {
    const result = evaluate(
      policy({
        requiredChecks: [
          { id: "1.1", minimum_status: "pass" },
          { id: "1.3", minimum_status: "partial" },
        ],
      }),
      scan("baseline", "completed", 84, [
        ["1.1", "pass"],
        ["1.2", "partial"],
        ["1.3", "pass"],
      ]),
      scan("current", "completed", 72, [
        ["1.1", "partial"],
        ["1.2", "pass"],
      ]),
      NOW,
    );
    expect(result.result).toMatchObject({
      comparison: "comparable",
      conclusion: "failure",
      severity: "critical",
      profile_delta: -12,
      changes: [
        { checkpoint_id: "1.1", from: "pass", to: "partial" },
        { checkpoint_id: "1.2", from: "partial", to: "pass" },
        { checkpoint_id: "1.3", from: "pass", to: "missing" },
      ],
    });
  });

  it("suppresses a violation with an unexpired exception only", () => {
    const evaluated = (at: number) =>
      evaluate(
        policy({
          exceptions: [
            {
              checkpoint_id: "1.1",
              reason: "Approved migration",
              expires_at: "2026-08-14T12:00:00Z",
            },
          ],
        }),
        scan("baseline", "completed", 80, [["1.1", "pass"]]),
        scan("current", "completed", 80, [["1.1", "fail"]]),
        at,
      );
    const before = evaluated(NOW);
    expect([before.conclusion, before.severity]).toEqual(["success", "none"]);
    expect(before.result["violations"]).toEqual([
      {
        checkpoint_id: "1.1",
        minimum_status: "pass",
        current_status: "fail",
        excepted: true,
        exception_expires_at: "2026-08-14T12:00:00Z",
      },
    ]);
    expect(evaluated(NOW + 86_400_000 - 1).conclusion).toBe("success");
    expect(evaluated(NOW + 86_400_000).conclusion).toBe("failure");
    const after = evaluated(NOW + 86_401_000);
    expect([after.conclusion, after.severity]).toEqual(["failure", "critical"]);
  });

  it("names new practices of a methodology update without a regression", () => {
    const result = evaluate(
      policy(),
      scan("baseline", "completed", 80, [["1.1", "pass"]], { methodologyVersion: "2026-08-24" }),
      scan(
        "changed",
        "completed",
        60,
        [
          ["1.1", "pass"],
          [
            "1.13",
            "fail",
            {
              name: "Markdown response support",
              why: "AI agents can consume focused Markdown with less parsing.",
              recommendation: "Offer text/markdown through content negotiation.",
            },
          ],
        ],
        { methodologyVersion: "2026-08-25" },
      ),
      NOW,
    );
    expect(result).toMatchObject({
      conclusion: "neutral",
      severity: "warning",
      methodologyChanged: true,
    });
    expect(result.result).not.toHaveProperty("profile_delta");
    expect(result.result["standards_update"]).toEqual({
      action_required: true,
      from_version: "2026-08-24",
      to_version: "2026-08-25",
      retired_checkpoint_ids: [],
      practices: [
        {
          checkpoint_id: "1.13",
          change: "introduced",
          name: "Markdown response support",
          status: "fail",
          why: "AI agents can consume focused Markdown with less parsing.",
          recommendation: "Offer text/markdown through content negotiation.",
        },
      ],
    });
  });

  it("confirms a site that already follows new guidance", () => {
    const result = evaluate(
      policy(),
      scan("baseline", "completed", 80, [["1.1", "pass"]], { methodologyVersion: "2026-08-24" }),
      scan(
        "changed",
        "completed",
        80,
        [
          ["1.1", "pass"],
          ["1.13", "pass"],
        ],
        { methodologyVersion: "2026-08-25" },
      ),
      NOW,
    );
    expect(result.severity).toBe("info");
    expect(result.result["standards_update"]).toMatchObject({
      action_required: false,
      practices: [{ status: "pass", name: "Checkpoint 1.13" }],
    });
  });

  it("keeps a failed scan an error", () => {
    const result = evaluate(
      policy(),
      scan("baseline", "completed", 80, [["1.1", "pass"]]),
      scan("failed", "failed", null, []),
      NOW,
    );
    expect(result.result).toMatchObject({
      conclusion: "error",
      severity: "critical",
      comparison: "scan_failed",
    });
  });

  it("records the evaluation time with six fraction digits", () => {
    const result = evaluate(
      policy(),
      scan("baseline", "completed", 80, [["1.1", "pass"]]),
      scan("current", "completed", 80, [["1.1", "pass"]]),
      NOW + 123,
    );
    expect(result.result["evaluated_at"]).toBe("2026-08-13T12:00:00.123000Z");
  });

  it("rates a required check by its status and accepts one above its minimum", () => {
    const verdict = (minimum: string, status: string) => {
      const { conclusion, severity } = evaluate(
        policy({ requiredChecks: [{ id: "1.1", minimum_status: minimum }] }),
        scan("baseline", "completed", 80, [["1.1", minimum]]),
        scan("current", "completed", 80, [["1.1", status]]),
        NOW,
      );
      return [conclusion, severity];
    };
    expect(verdict("pass", "partial")).toEqual(["failure", "warning"]);
    expect(verdict("pass", "fail")).toEqual(["failure", "critical"]);
    expect(verdict("pass", "skip")).toEqual(["failure", "critical"]);
    expect(verdict("partial", "pass")).toEqual(["success", "none"]);
    expect(verdict("fail", "partial")).toEqual(["success", "none"]);
  });

  it("rates drops of 10 and 20 points and a worse optional check", () => {
    const severity = (baseline: number, current: number, from = "pass", to = "pass") =>
      evaluate(
        policy({ requiredChecks: [] }),
        scan("baseline", "completed", baseline, [["1.2", from]]),
        scan("current", "completed", current, [["1.2", to]]),
        NOW,
      ).severity;
    expect(severity(80, 60)).toBe("critical");
    expect(severity(80, 61)).toBe("warning");
    expect(severity(80, 70)).toBe("warning");
    expect(severity(80, 71)).toBe("info");
    expect(severity(80, 80, "pass", "partial")).toBe("info");
    expect(severity(80, 80, "partial", "pass")).toBe("none");
  });
});

describe("ISO 8601 parser", () => {
  it("reads the extended form with an offset", () => {
    expect(parseIsoMicros("2026-08-14T12:00:00Z")).toBe(Date.UTC(2026, 7, 14, 12) * 1000);
    expect(parseIsoMicros("2026-08-14 14:00:00.5+02:00")).toBe(
      Date.UTC(2026, 7, 14, 12) * 1000 + 500_000,
    );
    expect(parseIsoMicros("2024-02-29T00:00:00,1234567Z")).toBe(
      Date.UTC(2024, 1, 29) * 1000 + 123_456,
    );
  });

  it("refuses a date without an offset, an invalid date or a leap second", () => {
    for (const text of [
      "2026-08-14T12:00:00",
      "2026-02-30T00:00:00Z",
      "2026-08-14T23:59:60Z",
      "2026-08-14",
      "",
      5,
    ]) {
      expect(parseIsoMicros(text)).toBeUndefined();
    }
  });
});

describe("Alert rules", () => {
  const run = (
    conclusion: "success" | "failure" | "neutral" | "error",
    severity: "none" | "info" | "warning" | "critical" = "none",
    methodologyChanged = false,
  ) => ({ id: "r", conclusion, severity, methodology_changed: methodologyChanged });

  // Port of `alert_kind/2`.
  it("alerts on edges only", () => {
    expect(alertKind(null, run("failure", "warning"))).toBe("regression");
    expect(alertKind(null, run("success"))).toBeNull();
    expect(alertKind(run("success"), run("failure", "info"))).toBe("regression");
    expect(alertKind(run("failure", "warning"), run("success"))).toBe("recovery");
    expect(alertKind(run("failure", "warning"), run("failure", "warning"))).toBeNull();
    expect(alertKind(run("failure", "warning"), run("failure", "critical"))).toBe("regression");
    expect(alertKind(run("failure", "critical"), run("failure", "warning"))).toBeNull();
    expect(alertKind(run("failure", "critical"), run("error", "critical"))).toBeNull();
  });

  it("alerts on the first observation of a methodology change only", () => {
    expect(alertKind(run("success"), run("neutral", "info", true))).toBe("methodology_changed");
    expect(alertKind(run("neutral", "info", true), run("neutral", "info", true))).toBeNull();
    expect(alertKind(run("neutral", "info", true), run("failure", "critical"))).toBe("regression");
  });

  it("stays silent after a repeated success and after a neutral run", () => {
    expect(alertKind(null, run("neutral", "info", true))).toBe("methodology_changed");
    expect(alertKind(run("success"), run("success"))).toBeNull();
    expect(alertKind(run("neutral", "info"), run("success"))).toBeNull();
    expect(alertKind(run("failure", "info"), run("neutral", "warning"))).toBeNull();
    // A success can have a severity. The next failure is still the first one.
    expect(alertKind(run("success", "warning"), run("failure", "warning"))).toBe("regression");
  });

  it("names the MCP event and the idempotency key", () => {
    expect([
      mcpEventName("regression"),
      mcpEventName("recovery"),
      mcpEventName("ownership_lost"),
      mcpEventName("methodology_changed"),
    ]).toEqual(["monitoring.regression", "monitoring.recovery", null, null]);
    expect(runAlertKey("r1", "recovery")).toBe("run:r1:recovery");
  });
});
