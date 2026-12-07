/**
 * Review of report contract 4.0: proof cases. Each case states the expected
 * behaviour and fails on the code under review.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import type { StoredCategory, StoredScan } from "../src/stored-scan.ts";
import { buildV4 } from "../src/v4.ts";
import { builder, catalog } from "./support/builder.ts";
import { catalogTexts } from "./support/texts.ts";

const evidenceCategories = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
] as const;

type Override = {
  readonly status: "fail" | "partial" | "skip";
  readonly reason?: string;
  readonly details?: string;
};

/** The stored outcome of a checkpoint: a full pass, or the override with no score. */
const outcomeOf = (override: Override | undefined) =>
  override === undefined
    ? { status: "pass" as const, score: 10, max_score: 10, reason_code: null, details: "Details." }
    : {
        status: override.status,
        score: 0,
        max_score: override.status === "skip" ? 0 : 10,
        reason_code: override.reason ?? null,
        details: override.details ?? "Details.",
      };

/** A stored scan of 2027-01: each checkpoint passes, except the overrides. */
const scan2027 = (
  overrides: Readonly<Record<string, Override>> = {},
  extra: Partial<StoredScan> = {},
): StoredScan => ({
  id: "22222222-2222-4222-8222-222222222222",
  status: "completed",
  overall_score: null,
  letter_grade: null,
  methodology_version: "2027-01",
  completed_at: "2027-01-10T10:00:00.000000Z",
  surface_classification: { surfaces: ["website"] },
  categories: Arr.map(evidenceCategories, (name): StoredCategory => ({
    category: name,
    score: 0,
    max_score: 0,
    weight: 0,
    checkpoints: Arr.flatMap(version202701.checkpoints, (rule) =>
      rule.evidence === name
        ? [{ checkpoint_id: rule.id, name: rule.id, ...outcomeOf(overrides[rule.id]) }]
        : [],
    ),
  })),
  ...extra,
});

const build = (scan: StoredScan, locale: "en" | "nl" = "en") =>
  Result.getOrThrow(
    buildV4(builder, { texts: catalogTexts, catalog }, scan, "example.com", { locale }),
  );

describe("review: the panels of report contract 4.0", () => {
  it("shows the AI usage preferences of the scan in their panel", () => {
    const report = build(
      scan2027(
        {},
        {
          training_exposure: {
            checks: [
              { id: "te.2", name: "Training crawler blocking", status: "not_found", details: "x" },
              { id: "te.6", name: "Content-Usage preferences", status: "found", details: "x" },
              { id: "te.7", name: "Shared AI training token", status: "found", details: "x" },
              { id: "te.3", name: "TDMRep", status: "not_found", details: "x" },
              { id: "te.4", name: "ai.txt", status: "not_found", details: "x" },
            ],
            summary: "x",
          },
        },
      ),
    );
    const panel = Arr.findFirst(report.panels, (entry) => entry.id === "usage_preferences");
    expect(panel._tag === "Some" && panel.value.checkpoints.length).toBe(5);
    // A declared preference passes; a missing one is skip, not fail. No points.
    expect(
      panel._tag === "Some" &&
        Arr.map(panel.value.checkpoints, (checkpoint) => [
          checkpoint.checkpoint_id,
          checkpoint.status,
          checkpoint.max_score,
        ]),
    ).toEqual([
      ["ia.training-crawler-blocking", "skip", null],
      ["ia.content-usage", "pass", null],
      ["ia.ai-training-token", "pass", null],
      ["ia.tdmrep", "skip", null],
      ["ia.ai-txt", "skip", null],
    ]);
  });
});

describe("review: a scan without a headline in report contract 4.0", () => {
  it("gives no grade to a category of a not measurable scan", () => {
    const report = build(scan2027({ "1.8": { status: "fail", reason: "bot_access_challenge" } }));
    expect(report.outcome.status).toBe("not_measurable");
    expect(Arr.map(report.categories, (category) => [category.id, category.grade])).toEqual([
      ["access_discovery", null],
      ["readable_content", null],
      ["interaction", null],
      ["agent_interfaces", null],
    ]);
  });
});

describe("review: the texts of report contract 4.0", () => {
  it("gives the Dutch report the Dutch text of the gate reason", () => {
    const details =
      "The scanner did not receive the page, so the content-based checks have no page to read.";
    const report = build(
      scan2027({ "1.8": { status: "fail", reason: "page_unreachable", details } }),
      "nl",
    );
    expect(report.access_gate.checkpoint?.details).not.toBe(details);
  });

  it("gives the API and tool readiness profile no score without an interface", () => {
    const report = build(scan2027());
    expect(report.profiles.api_tool_readiness).toEqual({
      score: null,
      grade: null,
      state: "not_applicable",
    });
  });
});
